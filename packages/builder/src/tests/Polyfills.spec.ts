import {after, before, describe, it} from 'node:test'
import assert from 'node:assert'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {bundleProject} from '../lib/Bundle.js'
import {builderBun} from '../lib/Executable.js'
import {FEATURES} from '../lib/polyfills/Features.js'
import {neededFeatures, nodeHas, probeCode, probeRuntime} from '../lib/polyfills/Polyfills.js'
import {BuiltinUsage} from '../lib/polyfills/Usage.js'

const DOCKER: boolean = process.env.LAKUTATA_DOCKER === '1'

/**
 * The program of the tests: the built-in objects Node.js gained after 18.10, each used once, its results printed
 */
const PROGRAM: string = `const out = {}
async function main() {
    out.toSorted = [3, 1, 2].toSorted().join()
    out.toReversed = [1, 2, 3].toReversed().join()
    out.with = [1, 2, 3].with(0, 9).join()
    out.toSpliced = [1, 2, 3].toSpliced(1, 1).join()
    out.typedToSorted = Array.from(new Uint8Array([3, 1, 2]).toSorted()).join()
    out.groupBy = JSON.stringify(Object.groupBy([1, 2, 3, 4], x => x % 2 ? 'odd' : 'even'))
    out.mapGroupBy = [...Map.groupBy([1, 2, 3], x => x % 2)].map(([k, v]) => k + ':' + v).join(';')
    const {promise, resolve} = Promise.withResolvers()
    resolve('resolved')
    out.withResolvers = await promise
    out.try = await Promise.try(() => 'tried')
    out.fromAsync = (await Array.fromAsync([1, Promise.resolve(2)])).join()
    out.union = [...new Set([1, 2]).union(new Set([2, 3]))].join()
    out.intersection = [...new Set([1, 2]).intersection(new Set([2, 3]))].join()
    out.iterator = [...[1, 2, 3].values().map(x => x * 2).filter(x => x > 2)].join()
    out.iteratorFrom = Iterator.from([1, 2]).toArray().join()
    out.wellFormed = 'a\\uD800'.isWellFormed() + ' ' + 'a\\uD800'.toWellFormed().length
    out.transfer = new ArrayBuffer(8).transfer(4).byteLength
    out.escape = RegExp.escape('a.b')
    out.isError = Error.isError(new Error('e'))
    out.concat = Iterator.concat([1], [2]).toArray().join()
    out.f16round = Math.f16round(1.337)
    out.float16 = new Float16Array([1.5, 2.25]).join()
    out.base64 = new Uint8Array([1, 2, 3]).toBase64() + ' ' + Uint8Array.fromBase64('AQID').join()
    out.hex = new Uint8Array([255]).toHex() + ' ' + Uint8Array.fromHex('ff')[0]
    out.getOrInsert = new Map().getOrInsert('a', 1)
    out.rawJSON = JSON.isRawJSON(JSON.rawJSON('1'))
    out.disposableStack = (() => { const stack = new DisposableStack(); let disposed = 0; stack.defer(() => disposed++); stack.dispose(); return disposed })()
    out.suppressed = new SuppressedError(new Error('a'), new Error('b'), 'both').message
    {
        using resource = {[Symbol.dispose]() { out.using = 'disposed' }}
    }
    out.temporal = Temporal.PlainDate.from('2026-12-26').add({days: 6}).toString()
    out.dateTimeFormat = new Intl.DateTimeFormat('en-US', {timeZone: 'UTC'}).format(Temporal.PlainDate.from('2026-12-26')) + ' ' + new Intl.DateTimeFormat('en-US', {timeZone: 'UTC'}).format(new Date(0))
    out.canParse = URL.canParse('https://example.com')
    out.parse = URL.parse('https://example.com/a').pathname
    out.size = new URLSearchParams('a=1&b=2').size
    console.log(JSON.stringify(out))
}
main()
`

/**
 * What the program prints
 */
const EXPECTED: Record<string, unknown> = {
    toSorted: '1,2,3', toReversed: '3,2,1', with: '9,2,3', toSpliced: '1,3', typedToSorted: '1,2,3',
    groupBy: '{"odd":[1,3],"even":[2,4]}', mapGroupBy: '1:1,3;0:2', withResolvers: 'resolved', try: 'tried', fromAsync: '1,2',
    union: '1,2,3', intersection: '2', iterator: '4,6', iteratorFrom: '1,2', wellFormed: 'false 2', transfer: 4,
    escape: '\\x61\\.b', isError: true, concat: '1,2', f16round: 1.3369140625, float16: '1.5,2.25', base64: 'AQID 1,2,3',
    hex: 'ff 255', getOrInsert: 1, rawJSON: true, disposableStack: 1, suppressed: 'both', using: 'disposed',
    temporal: '2027-01-01', dateTimeFormat: '12/26/2026 1/1/1970', canParse: true, parse: '/a', size: 2
}

/**
 * Run by node -e: the bundle read from the standard input run as a module, the own properties of the globals, of their
 * static members and of their prototypes (and of the intrinsics of the iterators and of the typed arrays) compared before
 * and after it starts; the ones replaced printed first
 */
const SNAPSHOT_RUN: string = `const objects = () => {
    const typed = Object.getPrototypeOf(Uint8Array)
    const all = {globalThis: globalThis, typedArray: typed, typedArrayPrototype: typed.prototype, iterator: Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))}
    for (const name of Object.getOwnPropertyNames(globalThis)) {
        const value = globalThis[name]
        if ((typeof value === 'function' || (typeof value === 'object' && value)) && value !== globalThis) {
            all[name] = value
            if (typeof value === 'function' && value.prototype && typeof value.prototype === 'object') all[name + '.prototype'] = value.prototype
        }
    }
    return all
}
const snapshot = () => {
    const result = new Map()
    for (const [name, object] of Object.entries(objects())) for (const key of Reflect.ownKeys(object)) {
        const descriptor = Object.getOwnPropertyDescriptor(object, key)
        result.set(name + '.' + String(key), descriptor && ('value' in descriptor ? descriptor.value : descriptor.get))
    }
    return result
}
const before = snapshot()
const Module = require('node:module')
const application = new Module('/application/main.cjs')
application.filename = '/application/main.cjs'
application._compile(require('node:fs').readFileSync(0, 'utf8'), '/application/main.cjs')
const after = snapshot()
console.log(JSON.stringify([...before].filter(([key, value]) => !Object.is(after.get(key), value)).map(([key]) => key)))`

describe('The polyfills of the built-in objects the runtime lacks', (): void => {
    let project: string
    const write = (file: string, content: string): void => {
        mkdirSync(path.dirname(path.join(project, file)), {recursive: true})
        writeFileSync(path.join(project, file), content)
    }

    before((): void => {
        project = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-polyfills-'))
        write('package.json', JSON.stringify({name: 'polyfilled', version: '1.0.0', main: 'build/main.js'}))
        write('build/main.js', PROGRAM)
    })

    after((): void => rmSync(project, {recursive: true, force: true}))

    it('reads the globals, the static members and the properties a code uses, by its scopes', (): void => {
        const usage: BuiltinUsage = new BuiltinUsage()
        usage.add(`Temporal.Now; globalThis.Iterator; Promise.withResolvers(); const {try: attempt} = Promise
x.toSorted(); x['union'](); x[Symbol.dispose]()
function f(Uint8Array) { return Uint8Array.fromBase64 }
{ const Map = 1; Map.groupBy }
class C { toHex() {} static fromHex = 1 }
try {} catch (RegExp) { RegExp.escape }
for (const Error of []) Error.isError
for (const {groupBy} of []) groupBy`, 'code.js')
        assert.deepStrictEqual([...usage.globals].filter((name: string): boolean => /^[A-Z]/.test(name)).sort(), ['Iterator', 'Promise', 'Symbol', 'Temporal'])
        assert.deepStrictEqual([...usage.statics].filter((name: string): boolean => /^([A-Z]|globalThis)/.test(name)).sort(), ['Promise.try', 'Promise.withResolvers', 'Symbol.dispose', 'Temporal.Now', 'globalThis.Iterator'])
        for (const name of ['toSorted', 'union', '[Symbol.dispose]', 'fromBase64', 'groupBy']) assert.ok(usage.properties.has(name), name)
        //The names a class defines are not reads
        for (const name of ['toHex', 'fromHex']) assert.ok(!usage.properties.has(name), name)
        const module: BuiltinUsage = new BuiltinUsage()
        module.add('import {Temporal} from \'temporal-polyfill\'\nexport const today = Temporal.Now.plainDateISO()', 'module.mjs')
        assert.ok(!module.globals.has('Temporal'))
    })

    it('gives the features a version of Node.js lacks, after the ones they need', (): void => {
        const usage: BuiltinUsage = new BuiltinUsage()
        usage.add('[1].values().map(x => x)\n[2].toSorted()', 'code.js')
        const old: string[] = neededFeatures(usage, {node: '18.10.0'})
        assert.ok(old.includes('es.array.to-sorted'))
        assert.ok(old.indexOf('es.iterator.constructor') < old.indexOf('es.iterator.map') && old.includes('es.iterator.constructor'))
        assert.deepStrictEqual(neededFeatures(usage, {node: '26.0.0'}), [])
        assert.deepStrictEqual(neededFeatures(usage, {lacking: new Set(['es.iterator.map'])}), ['es.iterator.map'])
        //The globals and the statics read through another object
        for (const [code, feature] of [['global.Temporal.Now', 'temporal'], ['const {Temporal} = globalThis', 'temporal'], ['window.Float16Array', 'float16-array'],
            ['const P = Promise\nP.withResolvers()', 'es.promise.with-resolvers'], ['const {escape} = RegExp', 'es.regexp.escape'],
            ['new Date().toTemporalInstant()', 'temporal']]) {
            const other: BuiltinUsage = new BuiltinUsage()
            other.add(code, 'code.js')
            assert.ok(neededFeatures(other, {node: '18.10.0'}).includes(feature), code)
        }
        //A static member of another object: not the one of a global not named (Iterator.from, URL.parse, Iterator.concat)
        const others: BuiltinUsage = new BuiltinUsage()
        others.add('Array.from([1]); JSON.parse(\'1\'); [1].concat([2]); Buffer.from(\'a\')', 'code.js')
        for (const feature of ['es.iterator.from', 'web.url.parse', 'es.iterator.concat']) assert.ok(!neededFeatures(others, {node: '18.10.0'}).includes(feature), feature)
        //A feature added to an older release line later: in its version and after, not before
        assert.ok(nodeHas(FEATURES['web.url.can-parse'].added, '18.17.0') && !nodeHas(FEATURES['web.url.can-parse'].added, '18.16.1') && nodeHas(FEATURES['web.url.can-parse'].added, '20.0.0'))
        for (const [name, feature] of Object.entries(FEATURES)) {
            assert.ok(feature.added.length, name)
            for (const first of feature.context) assert.ok(first in FEATURES, `${name}: ${first}`)
        }
    })

    it('injects what Node.js 18.10 lacks at the start of the bundle, and nothing for a version having it', async (): Promise<void> => {
        const old = await bundleProject({project: project, outfile: path.join(project, 'dist', 'old.cjs'), node: '18.10'})
        for (const name of ['es.array.to-sorted', 'es.iterator.map', 'es.promise.with-resolvers', 'es.symbol.dispose', 'temporal', 'float16-array', 'web.url.can-parse']) assert.ok(old.polyfills.includes(name), name)
        const code: string = readFileSync(old.outfile, 'utf8')
        assert.match(code, /^\(\(\)=>\{/)
        assert.match(code, /injected by @lakutata\/builder/)
        //Run by the Node.js running the tests: its native implementations, the polyfills of the others
        assert.deepStrictEqual(JSON.parse(execFileSync(process.execPath, [old.outfile], {cwd: tmpdir()}).toString()), EXPECTED)
        const recent = await bundleProject({project: project, outfile: path.join(project, 'dist', 'recent.cjs'), node: '26.15.1'})
        const lackedByRecent: string[] = Object.entries(FEATURES).filter(([, feature]): boolean => !nodeHas(feature.added, '26.15.1')).map(([name]): string => name)
        assert.deepStrictEqual(recent.polyfills.filter((name: string): boolean => !lackedByRecent.includes(name)), [])
    })

    it('runs the bundle on Node.js 18.10 as newer versions run the program', {skip: !DOCKER && 'LAKUTATA_DOCKER=1 runs it in a container of Node.js 18.10'}, async (): Promise<void> => {
        const old = await bundleProject({project: project, outfile: path.join(project, 'dist', 'docker.cjs'), node: '18.10'})
        const output: string = execFileSync('docker', ['run', '--rm', '-i', 'node:18.10.0-slim', 'node', '-'], {input: readFileSync(old.outfile)}).toString()
        assert.deepStrictEqual(JSON.parse(output), EXPECTED)
    })

    it('replaces no native implementation of the versions having part of the features (Node.js 20.0, 22.0), but Intl.DateTimeFormat with Temporal', {skip: !DOCKER && 'LAKUTATA_DOCKER=1 runs it in containers'}, async (): Promise<void> => {
        const old = await bundleProject({project: project, outfile: path.join(project, 'dist', 'mixed.cjs'), node: '18.10'})
        for (const image of ['node:20.0.0-slim', 'node:22.0.0-slim']) {
            const output: string = execFileSync('docker', ['run', '--rm', '-i', image, 'node', '-e', SNAPSHOT_RUN], {input: readFileSync(old.outfile)}).toString()
            const [replaced, printed] = output.trim().split('\n')
            //Where Temporal is added: its Intl.DateTimeFormat, which formats the dates as the runtime's
            assert.deepStrictEqual(JSON.parse(replaced), ['Intl.DateTimeFormat'], image)
            assert.deepStrictEqual(JSON.parse(printed), EXPECTED, image)
        }
    })

    it('leaves the native implementations of the runtime as they are', async (): Promise<void> => {
        write('build/natives.js', 'console.log(JSON.stringify([Array.prototype.toSorted === globalThis.natives[0], Promise.withResolvers === globalThis.natives[1], Set.prototype.union === globalThis.natives[2]]))')
        const bundle = await bundleProject({project: project, entry: 'build/natives.js', outfile: path.join(project, 'dist', 'natives.cjs'), node: '18.10'})
        assert.ok(bundle.polyfills.includes('es.array.to-sorted') && bundle.polyfills.includes('es.set.union.v2'))
        const preload: string = path.join(project, 'preload.cjs')
        writeFileSync(preload, 'globalThis.natives = [Array.prototype.toSorted, Promise.withResolvers, Set.prototype.union]')
        assert.deepStrictEqual(JSON.parse(execFileSync(process.execPath, ['--require', preload, bundle.outfile], {cwd: tmpdir()}).toString()), [true, true, true])
    })

    it('injects nothing for a global the code declares itself', async (): Promise<void> => {
        write('build/declared.js', 'const Temporal = {Now: {instant: () => \'own\'}}\nfunction sorted(list) { return list.slice().sort() }\nconsole.log(Temporal.Now.instant(), sorted([2, 1]).join())')
        const bundle = await bundleProject({project: project, entry: 'build/declared.js', outfile: path.join(project, 'dist', 'declared.cjs'), node: '18.10'})
        assert.deepStrictEqual(bundle.polyfills, [])
        assert.doesNotMatch(readFileSync(bundle.outfile, 'utf8'), /injected by @lakutata\/builder/)
    })

    it('injects into the scripts of the workers too', async (): Promise<void> => {
        write('build/worker.js', 'const {parentPort} = require(\'node:worker_threads\')\nparentPort.postMessage([3, 1, 2].toSorted().join())')
        write('build/starter.js', 'const {Worker} = require(\'node:worker_threads\')\nconst path = require(\'node:path\')\nnew Worker(path.join(__dirname, \'worker.js\')).on(\'message\', message => { console.log(message); process.exit(0) })')
        const bundle = await bundleProject({project: project, entry: 'build/starter.js', outfile: path.join(project, 'dist', 'starter.cjs'), node: '18.10'})
        assert.deepStrictEqual(bundle.workers.length, 1)
        assert.ok(bundle.polyfills.includes('es.array.to-sorted'))
        const worker = bundle.native?.files.find((file): boolean => file.path.endsWith('.js') && !!file.content)
        assert.ok(worker?.content?.toString().startsWith('(()=>{'), 'the script of the worker starts with the polyfills')
        assert.strictEqual(execFileSync(process.execPath, [bundle.outfile], {cwd: tmpdir()}).toString().trim(), '1,2,3')
    })

    it('tells what Bun and Electron lack by running them', async (t): Promise<void> => {
        //An argument of the command line, on Windows too: short, without double quotes
        assert.ok(probeCode().length < 32000 && !probeCode().includes('"'))
        const bun = await builderBun().catch((): undefined => undefined)
        if (bun) {
            const found = await probeRuntime(bun.command)
            assert.match(found.node, /^\d+\.\d+\.\d+$/)
            for (const name of found.lacking) assert.ok(name in FEATURES, name)
        }
        let electron: string | undefined
        try {
            const directory: string = path.dirname(createRequire(import.meta.url).resolve('electron/package.json'))
            electron = path.join(directory, 'dist', readFileSync(path.join(directory, 'path.txt'), 'utf8'))
        } catch {
            electron = undefined
        }
        if (electron && existsSync(electron)) {
            const found = await probeRuntime(electron, {...process.env, ELECTRON_RUN_AS_NODE: '1'})
            assert.match(found.node, /^\d+\.\d+\.\d+$/)
            //Its V8 is the one of Chromium, ahead of the Node.js it reports: it lacks no more than that version
            for (const name of found.lacking) assert.ok(!nodeHas(FEATURES[name].added, found.node), name)
        }
        if (!bun && !electron) t.skip('neither the Bun of the builder nor Electron is installed')
    })
})
