import {execFile} from 'node:child_process'
import {existsSync, readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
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
    return feature.paths.some((at: string): boolean => {
        const [owner, key] = splitPath(at)
        if (owner === 'globalThis') return usage.globals.has(key)
        //Symbol.dispose read, or the property keyed by it
        if (key.startsWith('[')) return usage.properties.has(key) || usage.statics.has(key.slice(1, -1))
        if (owner.endsWith('.prototype') || owner === '%IteratorPrototype%' || owner === '%AsyncIteratorPrototype%') return usage.properties.has(key)
        return usage.statics.has(`${owner}.${key}`)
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
        return `has(${objectCode(owner)},${key.startsWith('[') ? key.slice(1, -1) : JSON.stringify(key)})`
    }).join('&&')
}

/**
 * The code loading a feature where the runtime lacks it
 * @param name
 */
function loadCode(name: string): string {
    const feature: Feature = FEATURES[name]
    const condition: string = `!(${presentCode(feature)})`
    //temporal-polyfill reads Intl when it loads: a runtime without Intl keeps its lack of Temporal
    if (feature.module === 'temporal-polyfill/global') return `if(${condition}&&typeof Intl==='object')require(${JSON.stringify(feature.module)});`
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
        logLevel: 'silent'
    })
    return `${result.outputFiles[0].text.trimEnd()}\n${licenseComment(features)}\n`
}

/**
 * The licenses of the packages whose code the polyfills hold
 * @param features
 */
function licenseComment(features: string[]): string {
    const require: NodeJS.Require = createRequire(import.meta.url)
    const packages: string[] = [...new Set(features.map((name: string): string => FEATURES[name].module.startsWith('core-js/') ? 'core-js' : FEATURES[name].module.replace(/\/global$/, '')))]
    const texts: string[] = packages.map((name: string): string => {
        //The directory of the package: above the file it resolves to (its exports may not give its package.json)
        let directory: string = path.dirname(require.resolve(name))
        while (!existsSync(path.join(directory, 'package.json')) || JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')).name !== name) {
            if (path.dirname(directory) === directory) throw new Error(`The directory of ${name} is not found`)
            directory = path.dirname(directory)
        }
        return `${name}:\n${readFileSync(path.join(directory, 'LICENSE'), 'utf8').trim()}`
    })
    return `/*! The polyfills of the built-in objects the runtime lacks, injected by @lakutata/builder.\n${texts.join('\n\n').replace(/\*\//g, '* /')}\n*/`
}

/**
 * The code run by a program to tell the features it lacks, and its version of Node.js, as JSON
 */
export function probeCode(): string {
    const checks: string = Object.entries(FEATURES).map(([name, feature]): string => `[${JSON.stringify(name)},function(){return ${presentCode(feature)}}]`).join(',')
    return `var has=function(o,k){return o!=null&&k!==undefined&&k in Object(o)};var lacking=[${checks}].filter(function(c){try{return!c[1]()}catch(e){return true}}).map(function(c){return c[0]});` +
        'process.stdout.write(JSON.stringify({node:process.versions.node,lacking:lacking}))'
}

/**
 * Run a program as Node.js to tell the features it lacks, and the version of Node.js it reports
 * @param program The program: Electron (run as Node.js), Bun.
 * @param env Its environment (ELECTRON_RUN_AS_NODE).
 */
export async function probeRuntime(program: string, env: NodeJS.ProcessEnv = process.env): Promise<{ node: string, lacking: Set<string> }> {
    const {stdout} = await promisify(execFile)(program, ['-e', probeCode()], {env: env, encoding: 'utf8', maxBuffer: 1 << 20})
    const result: { node: string, lacking: string[] } = JSON.parse(stdout)
    return {node: result.node, lacking: new Set(result.lacking)}
}
