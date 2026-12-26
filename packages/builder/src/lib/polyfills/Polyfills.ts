import {execFile} from 'node:child_process'
import {existsSync, readFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {FEATURES, type Feature} from './Features.js'
import {type BuiltinUsage} from './Usage.js'

/**
 * The runtime a bundle runs on, as the polyfills see it: a version of Node.js, whose features the table gives, or the
 * features a runtime was found to lack when its program was run (Electron, Bun)
 */
export type PolyfillTarget = { node: string } | { lacking: Set<string> }

const version = (text: string): number[] => text.replace(/^v/, '').split('-')[0].split('.').map(Number)

/**
 * Whether a version of Node.js has a feature added in the versions given: one of its release line at or before it,
 * else every listed line older than its own (a feature backported to an older line is not in the lines released before)
 * @param added
 * @param target
 */
export function nodeHas(added: string[], target: string): boolean {
    if (!added.length) return false
    const wanted: number[] = version(target)
    const compare = (a: number[], b: number[]): number => {
        for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0)
        return 0
    }
    const versions: number[][] = added.map(version)
    if (versions.some((v: number[]): boolean => v[0] === wanted[0] && compare(v, wanted) <= 0)) return true
    return Math.max(...versions.map((v: number[]): number => v[0])) < wanted[0]
}

/**
 * The object and the key of a path: "Promise.withResolvers", "%IteratorPrototype%.[Symbol.dispose]" (the key of a symbol)
 * @param at
 */
function splitPath(at: string): [string, string] {
    const dot: number = at.endsWith(']') ? at.lastIndexOf('.[') : at.lastIndexOf('.')
    return [at.slice(0, dot), at.slice(dot + 1)]
}

/**
 * Whether the code uses a feature: one of the properties it adds is read
 * @param feature
 * @param usage
 */
function used(feature: Feature, usage: BuiltinUsage): boolean {
    //The properties whose reads use it without naming what it adds: date.toTemporalInstant() uses Temporal
    if (feature.uses?.some((name: string): boolean => usage.properties.has(name))) return true
    const named = (name: string): boolean => usage.globals.has(name) || usage.properties.has(name)
    return feature.paths.some((at: string): boolean => {
        const [owner, key] = splitPath(at)
        //A global read through another object counts too: global.Temporal, const {Temporal} = globalThis
        if (owner === 'globalThis') return named(key)
        //Symbol.dispose read, or the property keyed by it
        if (key.startsWith('[')) return usage.properties.has(key) || usage.statics.has(key.slice(1, -1))
        //A method of the prototypes: read of any object (the tree does not tell the receivers)
        if (owner.endsWith('.prototype') || owner.startsWith('%')) return usage.properties.has(key)
        //A static member: read of any object while its owner is named (const P = Promise; P.withResolvers()); not
        //x.constructor.method()
        return usage.properties.has(key) && named(owner)
    })
}

/**
 * The features to inject: the ones the code uses that the target lacks, after the ones they need first
 * @param usage
 * @param target
 */
export function neededFeatures(usage: BuiltinUsage, target: PolyfillTarget): string[] {
    const lacks = (name: string): boolean => 'node' in target ? !nodeHas(FEATURES[name].added, target.node) : target.lacking.has(name)
    const needed: string[] = []
    const add = (name: string): void => {
        if (needed.includes(name) || !lacks(name)) return
        for (const first of FEATURES[name].context) add(first)
        needed.push(name)
    }
    for (const [name, feature] of Object.entries(FEATURES)) if (usage.everything || used(feature, usage)) add(name)
    return needed
}

/**
 * The code of an expression telling whether a runtime has a feature: whether it has every property the feature adds
 * @param feature
 */
function presentCode(feature: Feature): string {
    const objectCode = (owner: string): string => {
        if (owner === 'globalThis') return 'globalThis'
        if (owner === '%TypedArray%') return 'Object.getPrototypeOf(Uint8Array)'
        if (owner === '%TypedArray%.prototype') return 'Object.getPrototypeOf(Uint8Array).prototype'
        if (owner === '%IteratorPrototype%') return 'Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))'
        if (owner === '%AsyncIteratorPrototype%') return 'Object.getPrototypeOf(Object.getPrototypeOf(async function*(){}).prototype)'
        const [name, prototype] = owner.split('.')
        return prototype ? `(globalThis.${name}||{}).prototype` : `globalThis.${name}`
    }
    return feature.paths.map((at: string): string => {
        const [owner, key] = splitPath(at)
        //The keys are names: single quotes, which the command lines of Windows pass as they are (probeCode)
        return `has(${objectCode(owner)},${key.startsWith('[') ? key.slice(1, -1) : `'${key}'`})`
    }).join('&&')
}

/**
 * The code loading a feature where the runtime lacks it
 * @param name
 */
function loadCode(name: string): string {
    const feature: Feature = FEATURES[name]
    const condition: string = `!(${presentCode(feature)})`
    //Temporal, Date.prototype.toTemporalInstant, and the Intl.DateTimeFormat of temporal-polyfill, which formats the
    //Temporal objects too and the dates as the runtime's (the one replacement of the polyfills, where Temporal is added);
    //temporal-polyfill reads Intl when it loads: a runtime without Intl keeps its lack of Temporal
    if (feature.module === 'temporal-polyfill') return `if(${condition}&&typeof Intl==='object'){var temporal=require('temporal-polyfill'),define=function(o,k,v){Object.defineProperty(o,k,{value:v,writable:true,configurable:true})};` +
        'define(globalThis,\'Temporal\',temporal.Temporal);define(Intl,\'DateTimeFormat\',temporal.Intl.DateTimeFormat);if(!has(Date.prototype,\'toTemporalInstant\'))define(Date.prototype,\'toTemporalInstant\',temporal.toTemporalInstant)}'
    if (feature.module === '@petamoriken/float16') return `if(${condition})Object.defineProperty(globalThis,'Float16Array',{value:require('@petamoriken/float16').Float16Array,writable:true,configurable:true});`
    return `if(${condition})require(${JSON.stringify(feature.module)});`
}

/**
 * The polyfills of the features, as the code run first by a bundle: a function run at once, each feature loaded only
 * where the runtime lacks it (a native implementation is never replaced), followed by the licenses of the code it holds
 * @param build The build function of esbuild.
 * @param features The features, in their order.
 * @param syntax The version of Node.js whose syntax the code is written in, or esnext.
 */
export async function polyfillPrelude(build: typeof import('esbuild').build, features: string[], syntax: string): Promise<string> {
    if (!features.length) return ''
    const contents: string = 'var has=function(o,k){return o!=null&&k!==undefined&&k in Object(o)};' + features.map(loadCode).join('\n')
    const result = await build({
        stdin: {contents: contents, resolveDir: path.dirname(fileURLToPath(import.meta.url)), sourcefile: 'lakutata-polyfills.js', loader: 'js'},
        bundle: true,
        write: false,
        platform: 'node',
        format: 'iife',
        target: syntax,
        minify: true,
        legalComments: 'none',
        metafile: true,
        logLevel: 'silent'
    })
    return `${result.outputFiles[0].text.trimEnd()}\n${licenseComment(Object.keys(result.metafile.inputs))}\n`
}

/**
 * The licenses of the packages whose code the polyfills hold
 * @param inputs The files of the polyfills, as esbuild gives them (from the working directory).
 */
function licenseComment(inputs: string[]): string {
    const packages: Map<string, string> = new Map()
    for (const input of inputs) {
        //Its package: the last directory of node_modules holding it ("/" separated on every system)
        const file: string = path.resolve(input).split(path.sep).join('/')
        const match: RegExpExecArray | null = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(file)
        if (match) packages.set(match[2], match[1])
    }
    const texts: string[] = [...packages].sort(([a], [b]): number => a.localeCompare(b)).map(([name, directory]): string => {
        const file: string | undefined = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'license'].map((base: string): string => path.join(directory, base)).find((at: string): boolean => existsSync(at))
        const text: string = file ? readFileSync(file, 'utf8').trim() : `${JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')).license ?? 'its license'} (the package has no license file)`
        return `${name}:\n${text}`
    })
    return `/*! The polyfills of the built-in objects the runtime lacks, injected by @lakutata/builder.\n${texts.join('\n\n').replace(/\*\//g, '* /')}\n*/`
}

/**
 * The code run by a program to tell the features it lacks, and its version of Node.js, as JSON
 */
export function probeCode(): string {
    //Without double quotes: the code is an argument of the command line
    const checks: string = Object.entries(FEATURES).map(([name, feature]): string => `['${name}',function(){return ${presentCode(feature)}}]`).join(',')
    return `var has=function(o,k){return o!=null&&k!==undefined&&k in Object(o)};var lacking=[${checks}].filter(function(c){try{return!c[1]()}catch(e){return true}}).map(function(c){return c[0]});` +
        'process.stdout.write(JSON.stringify({node:process.versions.node,lacking:lacking}))'
}

/**
 * Run a program as Node.js to tell the features it lacks, and the version of Node.js it reports
 * @param program The program: Electron (run as Node.js), Bun.
 * @param env Its environment (ELECTRON_RUN_AS_NODE).
 */
export async function probeRuntime(program: string, env: NodeJS.ProcessEnv = process.env): Promise<{ node: string, lacking: Set<string> }> {
    //In its own directory: not in the project's, whose .env and bunfig.toml Bun would read
    const {stdout} = await promisify(execFile)(program, ['-e', probeCode()], {cwd: path.dirname(program), env: env, encoding: 'utf8', maxBuffer: 1 << 20})
    const result: { node: string, lacking: string[] } = JSON.parse(stdout)
    return {node: result.node, lacking: new Set(result.lacking)}
}
