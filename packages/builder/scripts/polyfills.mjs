// The table of the polyfills injected into the bundles run by Node.js (src/lib/polyfills/Features.ts): the features of
// ECMAScript the versions of Node.js gained after the oldest one the bundles run on (18.10), the modules implementing
// them (core-js; temporal-polyfill and @petamoriken/float16 for the two core-js has not), and the first version of each
// release line of Node.js having each.
//
// Run, in this order:
//   node scripts/polyfills.mjs diff > diff.json        (by Node.js 18.10: what each module of core-js adds there)
//   node scripts/polyfills.mjs probe diff.json > <version>.json   (by each version of Node.js: which of those it has)
//   node scripts/polyfills.mjs write diff.json index.json <version>.json...   (index.json: https://nodejs.org/dist/index.json)
// write prints the versions to probe next when a feature appears between two versions probed in a release line, else
// writes src/lib/polyfills/Features.ts. The versions of Node.js run in Docker:
//   docker run --rm -v <repo>:<repo> -w <repo>/packages/builder node:<version>-slim node scripts/polyfills.mjs ...
// The files of the current table are in scripts/polyfill-probes (diff.json, releases.json, probes/<version>.json): a new
// release of Node.js is probed, its file added, and the table written again.

import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import os from 'node:os'
import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {parse} from 'acorn'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const CORE_JS = path.dirname(require.resolve('core-js/package.json'))

/**
 * The objects whose own properties are compared: the globals, the static members and the prototypes of the global
 * constructors and namespaces, and the intrinsics no global names
 */
const SNAPSHOT = String.raw`
const intrinsics = () => {
    const typedArray = Object.getPrototypeOf(Uint8Array)
    const iterator = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))
    const asyncIterator = Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype)
    return {'%TypedArray%': typedArray, '%TypedArray%.prototype': typedArray.prototype, '%IteratorPrototype%': iterator, '%AsyncIteratorPrototype%': asyncIterator}
}
const keyName = key => typeof key === 'symbol' ? '[' + (key.description ?? '') + ']' : key
const snapshot = () => {
    const objects = {globalThis: globalThis, ...intrinsics()}
    for (const name of Object.getOwnPropertyNames(globalThis)) {
        const value = globalThis[name]
        if ((typeof value === 'function' || (typeof value === 'object' && value)) && value !== globalThis) {
            objects[name] = value
            if (typeof value === 'function' && value.prototype && typeof value.prototype === 'object') objects[name + '.prototype'] = value.prototype
        }
    }
    //Maps without prototype: a key named constructor or toString is not present unless the object has it
    const result = Object.create(null)
    for (const [name, object] of Object.entries(objects)) {
        result[name] = Object.create(null)
        for (const key of Reflect.ownKeys(object)) {
            const descriptor = Object.getOwnPropertyDescriptor(object, key)
            result[name][keyName(key)] = descriptor && 'value' in descriptor ? descriptor.value : descriptor?.get
        }
    }
    return result
}
`

/**
 * Run by the oldest Node.js: each module of core-js loaded in a process of its own, the properties it adds (as paths,
 * "Promise.withResolvers", "Array.prototype.toSorted", "%IteratorPrototype%.map", "globalThis.Iterator") and the ones it
 * replaces
 */
function diff() {
    const modules = readdirSync(path.join(CORE_JS, 'modules')).filter(file => /^(es|web)\..+\.js$/.test(file)).map(file => file.slice(0, -3)).sort()
    const script = SNAPSHOT + String.raw`
const [context, target] = [JSON.parse(process.argv[2]), process.argv[3]]
for (const file of context) require(file)
const before = snapshot()
require(target)
const after = snapshot()
const added = [], replaced = []
for (const [name, properties] of Object.entries(after)) {
    const old = before[name]
    if (!old && name !== 'globalThis') continue
    for (const [key, value] of Object.entries(properties)) {
        //The constructor of a prototype comes with the constructor itself (Iterator), which is compared
        if (key.includes('__core-js') || key === 'constructor') continue
        if (!(key in old)) added.push(name + '.' + key)
        else if (!Object.is(old[key], value)) replaced.push(name + '.' + key)
    }
}
process.stdout.write(JSON.stringify({added, replaced}))
`
    //A file, not -e: the globals of -e include the built-in modules
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'lakutata-polyfills-')), 'diff.cjs')
    writeFileSync(file, script)
    const run = (context, name) => JSON.parse(execFileSync(process.execPath, [file, JSON.stringify(context.map(moduleFile)), moduleFile(name)], {encoding: 'utf8'}))
    //Alone first: the modules adding properties to this version; then each module after the ones of those its entry loads
    //before it (the methods of Iterator need its constructor)
    const alone = new Set(modules.filter(name => run([], name).added.length))
    const entries = entryModules()
    const result = {node: process.versions.node, modules: {}}
    for (const name of modules) {
        const entry = entries.filter(list => list.includes(name)).sort((a, b) => a.length - b.length)[0] ?? [name]
        const context = entry.filter(other => other !== name && alone.has(other))
        const {added, replaced} = run(context, name)
        if (added.length) result.modules[name] = {context: context, added: added, replaced: replaced}
    }
    process.stdout.write(`${JSON.stringify(result, null, 1)}\n`)
}

/**
 * The file of a module of core-js
 * @param name
 */
function moduleFile(name) {
    return path.join(CORE_JS, 'modules', `${name}.js`)
}

/**
 * The modules each entry of core-js/es loads, in their order (its requires of ../../modules/*)
 */
function entryModules() {
    const lists = []
    const walk = directory => {
        for (const entry of readdirSync(directory, {withFileTypes: true})) {
            const at = path.join(directory, entry.name)
            if (entry.isDirectory()) walk(at)
            else if (entry.name.endsWith('.js')) {
                const list = []
                const visit = node => {
                    if (!node || typeof node.type !== 'string') return
                    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'require' && node.arguments[0]?.type === 'Literal') {
                        const match = /\/modules\/([^/]+)$/.exec(String(node.arguments[0].value))
                        if (match) list.push(match[1].replace(/\.js$/, ''))
                    }
                    for (const value of Object.values(node)) {
                        if (Array.isArray(value)) value.forEach(visit)
                        else if (value && typeof value === 'object') visit(value)
                    }
                }
                visit(parse(readFileSync(at, 'utf8'), {ecmaVersion: 'latest', sourceType: 'script'}))
                if (list.length) lists.push(list)
            }
        }
    }
    walk(path.join(CORE_JS, 'es'))
    return lists
}

/**
 * Run by a version of Node.js: which of the paths the modules add it has
 * @param diffFile
 */
function probe(diffFile) {
    const {modules} = JSON.parse(readFileSync(diffFile, 'utf8'))
    const paths = [...new Set([...Object.values(modules).flatMap(module => module.added), ...Object.values(OTHERS).flatMap(other => other.paths)])]
    const has = new Function('paths', SNAPSHOT + String.raw`
const all = snapshot()
return Object.fromEntries(paths.map(path => {
    //The key of a symbol is written [Symbol.name]
    const at = path.endsWith(']') ? path.lastIndexOf('.[') : path.lastIndexOf('.')
    const object = path.slice(0, at), key = path.slice(at + 1)
    return [path, !!all[object] && key in all[object]]
}))`)(paths)
    process.stdout.write(`${JSON.stringify({node: process.versions.node, has: has}, null, 1)}\n`)
}


/**
 * The features core-js has no module for: the packages implementing them, the properties they add
 */
const OTHERS = {
    'temporal': {module: 'temporal-polyfill', paths: ['globalThis.Temporal'], uses: ['toTemporalInstant']},
    'float16-array': {module: '@petamoriken/float16', paths: ['globalThis.Float16Array']}
}

/**
 * The replacements a module may make: setting the constructor of the prototype of the iterators to the Iterator it adds
 */
const ALLOWED_REPLACEMENTS = new Set(['%IteratorPrototype%.constructor'])

const versionOf = text => text.replace(/^v/, '').split('-')[0].split('.').map(Number)
const compare = (a, b) => {
    const x = versionOf(a), y = versionOf(b)
    for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
    return 0
}

/**
 * Write the table, or print the versions to probe first
 * @param diffFile
 * @param indexFile
 * @param probeFiles
 */
function write(diffFile, indexFile, probeFiles) {
    const diffed = JSON.parse(readFileSync(diffFile, 'utf8'))
    //The released versions of each line, from 18.10 (not the prereleases)
    const releases = JSON.parse(readFileSync(indexFile, 'utf8')).map(entry => entry.version.replace(/^v/, ''))
        .filter(v => /^\d+\.\d+\.\d+$/.test(v) && compare(v, '18.10.0') >= 0).sort(compare)
    const probes = probeFiles.map(file => JSON.parse(readFileSync(file, 'utf8'))).sort((a, b) => compare(a.node, b.node))
    //The paths of each feature: the ones of the iterators once (Iterator.prototype is the prototype of the iterators)
    const features = {}
    for (const [name, module] of Object.entries(diffed.modules)) {
        if (module.replaced.some(at => !ALLOWED_REPLACEMENTS.has(at))) continue
        const paths = module.added.filter(at => !(at.startsWith('Iterator.prototype.') && module.added.includes(`%IteratorPrototype%.${at.slice('Iterator.prototype.'.length)}`)))
        features[name] = {module: `core-js/modules/${name}.js`, context: module.context, paths: paths}
    }
    Object.assign(features, Object.fromEntries(Object.entries(OTHERS).map(([name, other]) => [name, {...other, context: []}])))
    const present = (probe, feature) => feature.paths.every(at => {
        const value = probe.has[at] ?? probe.has[at.replace(/^%IteratorPrototype%\./, 'Iterator.prototype.')]
        //A path the probe did not look for: probe that version again
        if (value === undefined) throw new Error(`The probe of Node.js ${probe.node} lacks ${at}: run probe again for it`)
        return value
    })
    const next = new Set()
    for (const feature of Object.values(features)) {
        feature.added = []
        const lines = [...new Set(probes.map(probe => versionOf(probe.node)[0]))]
        for (const line of lines) {
            const probed = probes.filter(probe => versionOf(probe.node)[0] === line)
            const first = probed.findIndex(probe => present(probe, feature))
            if (first < 0) continue
            if (probed.slice(first).some(probe => !present(probe, feature))) throw new Error(`${feature.module}: in ${line}, present in ${probed[first].node} but not in a later version`)
            //The release before the first version found having it, when it was not probed: probe the one between
            const lineReleases = releases.filter(v => versionOf(v)[0] === line)
            const at = lineReleases.indexOf(probed[first].node)
            const before = first > 0 ? lineReleases.indexOf(probed[first - 1].node) : -1
            if (first > 0 && at - before > 1) next.add(lineReleases[Math.floor((before + at) / 2)])
            else if (first === 0 && at > 0) next.add(lineReleases[Math.floor(at / 2)])
            feature.added.push(probed[first].node)
        }
    }
    //LAKUTATA_POLYFILLS_PROVISIONAL=1 writes the table from the versions probed so far
    if (next.size && process.env.LAKUTATA_POLYFILLS_PROVISIONAL !== '1') {
        process.stdout.write(`Probe these versions next: ${[...next].sort(compare).join(' ')}\n`)
        return
    }
    const table = {}
    for (const [name, feature] of Object.entries(features).sort(([a], [b]) => a.localeCompare(b))) {
        //A feature no version of Node.js has is left out: the polyfills give what a newer Node.js has
        if (!feature.added.length) continue
        //Its first line, and the older lines it was added to later
        const firstLine = feature.added.find(v => versionOf(v)[1] === 0 && versionOf(v)[2] === 0) ?? feature.added[feature.added.length - 1]
        const added = feature.added.filter(v => compare(v, firstLine) <= 0)
        table[name] = {module: feature.module, context: feature.context.filter(other => other in features), paths: feature.paths, added: added, ...feature.uses ? {uses: feature.uses} : {}}
    }
    for (const entry of Object.values(table)) entry.context = entry.context.filter(other => other in table)
    const source = `// Generated by scripts/polyfills.mjs from core-js ${require('core-js/package.json').version} and the probes of Node.js ${probes[0].node} to ${probes[probes.length - 1].node}: do not edit

/**
 * A feature of ECMAScript the polyfills give where a runtime lacks it
 */
export type Feature = {
    /**
     * The module implementing it: a module of core-js, or a package
     */
    module: string
    /**
     * The features loaded before it
     */
    context: string[]
    /**
     * The properties it adds: "Promise.withResolvers", "Array.prototype.toSorted", "%IteratorPrototype%.map",
     * "globalThis.Iterator", "Symbol.dispose", "%IteratorPrototype%.[Symbol.dispose]"
     */
    paths: string[]
    /**
     * The first versions of Node.js having it: of its first release line, and of the older lines it was added to later
     */
    added: string[]
    /**
     * The properties whose reads use it without naming what it adds (date.toTemporalInstant() uses Temporal)
     */
    uses?: string[]
}

/**
 * The features, by name (the name of their module of core-js)
 */
export const FEATURES: Record<string, Feature> = {
${Object.entries(table).map(([name, entry]) => `    '${name}': {\n${['module', 'context', 'paths', 'added', 'uses'].filter(key => entry[key]).map(key => `        ${key}: ${JSON.stringify(entry[key]).replace(/"/g, "'").replace(/','/g, "', '")}`).join(',\n')}\n    }`).join(',\n')}
}
`
    writeFileSync(path.join(HERE, '..', 'src', 'lib', 'polyfills', 'Features.ts'), source)
    process.stdout.write(`${Object.keys(table).length} features written\n`)
}

const [command, ...files] = process.argv.slice(2)
if (command === 'diff') diff()
else if (command === 'probe') probe(files[0])
else if (command === 'write') write(files[0], files[1], files.slice(2))
else {
    console.error('node scripts/polyfills.mjs diff | probe <diff.json> | write <diff.json> <index.json> <probe.json>...')
    process.exit(1)
}
