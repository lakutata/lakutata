import {after, before, describe, it} from 'node:test'
import assert from 'node:assert'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {buildExecutable, bundleProject} from '../index.js'
import {builderBun} from '../lib/Executable.js'

/**
 * Whether the Bun of the builder is installed and runs (its package for this platform, an optional dependency)
 */
const BUN: boolean = await builderBun().then((): boolean => true, (): boolean => false)

function hasBun(): boolean {
    return BUN
}

/**
 * Write the files of a project
 * @param project
 * @param files
 */
function writeProject(project: string, files: Record<string, string>): void {
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(project, file)), {recursive: true})
        writeFileSync(path.join(project, file), content)
    }
}

/**
 * Run a bundle without the node_modules of its project: what it prints
 * @param project
 * @param bundle
 */
function runWithoutPackages(project: string, bundle: string): string {
    renameSync(path.join(project, 'node_modules'), path.join(project, 'node_modules.off'))
    try {
        return execFileSync(process.execPath, [bundle], {cwd: tmpdir(), timeout: 60000}).toString().trim()
    } finally {
        renameSync(path.join(project, 'node_modules.off'), path.join(project, 'node_modules'))
    }
}

describe('The dependencies of a bundle', (): void => {

    let work: string

    before((): void => {
        work = mkdtempSync(path.join(tmpdir(), 'lakutata-dependencies-'))
    })

    after((): void => rmSync(work, {recursive: true, force: true}))

    it('leaves out the optional dependencies not installed: they throw when they are loaded, as without the bundle', async (): Promise<void> => {
        const project: string = path.join(work, 'optional')
        writeProject(project, {
            'package.json': JSON.stringify({name: 'optional', version: '1.0.0', main: 'build/index.js'}),
            'build/index.js': `const {load} = require('store')
Promise.all([load('fakepg'), load('missingpkg')]).then((results) => console.log(results.join(' | ')))
`,
            //A package loading its drivers (its optional peer dependencies) by their names, as tsc writes import('pg')
            'node_modules/store/package.json': JSON.stringify({
                name: 'store', version: '1.0.0', main: 'index.js',
                peerDependencies: {fakepg: '*', missingpkg: '*'},
                peerDependenciesMeta: {fakepg: {optional: true}, missingpkg: {optional: true}}
            }),
            'node_modules/store/index.js': `const importStar = (m) => m && m.__esModule ? m : {default: m, ...m}
const DRIVERS = {
    fakepg: () => Promise.resolve().then(() => importStar(require('fakepg'))),
    missingpkg: () => Promise.resolve().then(() => importStar(require('missingpkg')))
}
exports.load = async (name) => {
    try {
        const driver = await DRIVERS[name]()
        return driver.tag ?? driver.default.tag
    } catch (error) {
        return 'missing ' + error.code
    }
}
`,
            'node_modules/fakepg/package.json': JSON.stringify({name: 'fakepg', version: '1.0.0', main: 'index.js'}),
            'node_modules/fakepg/index.js': 'exports.tag = \'fakepg bundled\'\n'
        })
        const result = await bundleProject({project: project})
        assert.strictEqual(runWithoutPackages(project, result.outfile), 'fakepg bundled | missing MODULE_NOT_FOUND')
    })

    it('leaves the modules of Bun out (bun:sqlite): node throws when it loads them, the executables compiled by Bun have them', async (): Promise<void> => {
        const project: string = path.join(work, 'bun-modules')
        writeProject(project, {
            'package.json': JSON.stringify({name: 'bun-modules', version: '1.0.0', main: 'build/index.js'}),
            'build/index.js': `let loaded
try {
    loaded = typeof require('bun:sqlite').Database
} catch {
    loaded = 'thrown'
}
console.log((process.versions.bun ? 'bun ' : 'node ') + loaded)
`
        })
        const result = await bundleProject({project: project})
        assert.strictEqual(execFileSync(process.execPath, [result.outfile], {cwd: tmpdir(), timeout: 60000}).toString().trim(), 'node thrown')
        if (!hasBun()) return
        const compiled = await buildExecutable({project: project, outdir: path.join(project, 'compiled')})
        assert.strictEqual(execFileSync(compiled.file, [], {cwd: tmpdir(), env: {PATH: ''}, timeout: 60000}).toString().trim(), 'bun function')
    })

    it('bundles the modules of the globs of the application, registered by the modules giving them, run from anywhere', async (): Promise<void> => {
        const project: string = path.join(work, 'globs')
        writeProject(project, {
            'package.json': JSON.stringify({name: 'globs', version: '1.0.0', main: 'build/index.js'}),
            //The forms of the globs: from the working directory (plain, @runtime), from the directory of the module, one
            //matching nothing; a text which is not a glob, a glob of an alias of the application
            'build/index.js': `const path = require('node:path')
const table = () => globalThis[Symbol.for('lakutata.globs')] || {}
const names = (key) => (table()[key] || []).map((load) => Object.values(load()).filter((value) => typeof value === 'function').map((value) => value.name).join(',')).sort().join(' ')
const plain = './build/plugins/*.js'
const runtime = '@runtime/build/esm/*.mjs'
const fromModule = path.join(__dirname, 'more', '*.js')
const empty = './build/empty/*.js'
const cron = '*/5 * * * *'
const aliased = '@app/build/plugins/*.js'
console.log([names('build/plugins/*.js'), names('build/esm/*.mjs'), names(fromModule), fromModule, JSON.stringify(table()['build/empty/*.js']), Object.keys(table()).length].join(' | '))
`,
            'build/plugins/a.js': 'exports.A = class A {}\n',
            'build/plugins/b.js': 'module.exports = class B {}\n',
            'build/esm/c.mjs': 'export class C {}\n',
            'build/more/d.js': 'exports.D = class D {}\n'
        })
        const expected: string = 'A B | C | D | build/more/*.js | [] | 4'
        const result = await bundleProject({project: project})
        assert.ok(result.warnings.some((warning: string): boolean => /build\/index\.js:9: the glob "@app\/build\/plugins\/\*\.js" is given with an alias of the application/.test(warning)), result.warnings.join('\n'))
        //The modules matched are in the bundle: the sources of the application moved away
        renameSync(path.join(project, 'build'), path.join(project, 'build.off'))
        try {
            assert.strictEqual(execFileSync(process.execPath, [result.outfile], {cwd: tmpdir(), timeout: 60000}).toString().trim(), expected)
        } finally {
            renameSync(path.join(project, 'build.off'), path.join(project, 'build'))
        }
        if (!hasBun()) return
        const compiled = await buildExecutable({project: project, outdir: path.join(project, 'compiled')})
        renameSync(path.join(project, 'build'), path.join(project, 'build.off'))
        try {
            assert.strictEqual(execFileSync(compiled.file, [], {cwd: tmpdir(), env: {PATH: ''}, timeout: 60000}).toString().trim(), expected)
        } finally {
            renameSync(path.join(project, 'build.off'), path.join(project, 'build'))
        }
    })

    it('bundles what the requires of the ES modules load (createRequire(import.meta.url)), whatever their names', async (): Promise<void> => {
        const project: string = path.join(work, 'module-require')
        writeProject(project, {
            'package.json': JSON.stringify({name: 'module-require', version: '1.0.0', type: 'module', main: 'build/index.js'}),
            'build/index.js': `import {createRequire} from 'node:module'
const require = createRequire(import.meta.url)
const load = createRequire(import.meta.url), other = 1
console.log([require('dep-a'), load('dep-b'), createRequire(import.meta.url)('dep-c'), other].join(' '))
`,
            'node_modules/dep-a/package.json': JSON.stringify({name: 'dep-a', version: '1.0.0', main: 'index.js'}),
            'node_modules/dep-a/index.js': 'module.exports = \'a\'\n',
            'node_modules/dep-b/package.json': JSON.stringify({name: 'dep-b', version: '1.0.0', main: 'index.js'}),
            'node_modules/dep-b/index.js': 'module.exports = \'b\'\n',
            'node_modules/dep-c/package.json': JSON.stringify({name: 'dep-c', version: '1.0.0', main: 'index.js'}),
            'node_modules/dep-c/index.js': 'module.exports = \'c\'\n'
        })
        const result = await bundleProject({project: project})
        assert.strictEqual(runWithoutPackages(project, result.outfile), 'a b c 1')
    })

    it('rewrites by their syntax trees the modules of a syntax its parser does not know (the decorators of JavaScript), lowered by esbuild', async (): Promise<void> => {
        const project: string = path.join(work, 'decorators')
        writeProject(project, {
            'package.json': JSON.stringify({name: 'decorators', version: '1.0.0', type: 'module', main: 'build/index.js'}),
            'build/index.js': `import {createRequire} from 'node:module'
const require = createRequire(import.meta.url)
function tag(value, context) {
    context.addInitializer(function () {
        this.tagged = context.name
    })
}
class Thing {
    @tag method() {}
}
console.log([require('dep-a'), new Thing().tagged].join(' '))
`,
            'node_modules/dep-a/package.json': JSON.stringify({name: 'dep-a', version: '1.0.0', main: 'index.js'}),
            'node_modules/dep-a/index.js': 'module.exports = \'a\'\n'
        })
        const result = await bundleProject({project: project})
        assert.strictEqual(runWithoutPackages(project, result.outfile), 'a method')
    })

    it('refuses to compile the computed requires of the files of a package by their syntax trees: their arguments, not their lines', async (): Promise<void> => {
        const tree = (loader: string): Record<string, string> => ({
            'package.json': JSON.stringify({name: 'computed', version: '1.0.0', main: 'build/index.js'}),
            'build/index.js': 'console.log(typeof require(\'wrapper\').load)\n',
            //A package without addons whose dependency has some: its computed requires of its own files are refused
            'node_modules/wrapper/package.json': JSON.stringify({name: 'wrapper', version: '1.0.0', main: 'index.js', dependencies: {'native-dep': '*'}}),
            'node_modules/wrapper/index.js': `const path = require('path')\nexports.load = (name) => ${loader}\n`,
            'node_modules/native-dep/package.json': JSON.stringify({name: 'native-dep', version: '1.0.0', main: 'index.js'}),
            'node_modules/native-dep/index.js': 'module.exports = require(\'./build/Release/native.node\')\n',
            'node_modules/native-dep/build/Release/native.node': 'not loaded'
        })
        const options = (project: string) => ({project: project, compile: true, executable: true, native: 'directory' as const, directories: {native: path.join(project, 'out', 'native'), resources: path.join(project, 'out', 'resources')}})
        //A package named at run time, the place of the module only named after it on the line: not a file of the package
        const byName: string = path.join(work, 'computed-name')
        writeProject(byName, tree('[require(name), __dirname][0]'))
        await bundleProject(options(byName))
        //A file of the package by a path from the module
        const byPath: string = path.join(work, 'computed-path')
        writeProject(byPath, tree('require(path.join(__dirname, \'lib\', name))'))
        await assert.rejects(bundleProject(options(byPath)), /wrapper: index\.js:2 loads a module by a path known at run time only \(require\(path\.join\(__dirname, 'lib', name\)\)\)/)
        //The same, with a directory of the resources declared as code: its modules are its own
        const declared = (loader: string): Record<string, string> => {
            const files: Record<string, string> = tree(loader)
            return {...files, 'package.json': JSON.stringify({...JSON.parse(files['package.json']), lakutata: {resources: [{from: 'server', to: 'server', code: true}]}}), 'server/index.js': 'exports.load = (name) => require(name)\n'}
        }
        const byNameDeclared: string = path.join(work, 'computed-name-declared')
        writeProject(byNameDeclared, declared('[require(name), __dirname][0]'))
        await bundleProject(options(byNameDeclared))
        const byPathDeclared: string = path.join(work, 'computed-path-declared')
        writeProject(byPathDeclared, declared('require(path.join(__dirname, \'lib\', name))'))
        await assert.rejects(bundleProject(options(byPathDeclared)), /wrapper: index\.js:2 loads a module by a path known at run time only \(require\(path\.join\(__dirname, 'lib', name\)\)\)/)
    })

    it('compiles the scripts of a directory of the resources declared as code into the executable, resolved on its copy as node resolves them', async (): Promise<void> => {
        const project: string = path.join(work, 'declared')
        //The server of a framework built into a directory, entered by the application with createRequire and by an absolute
        //path (in a module imported by the entry), which loads its modules by paths known at run time only
        const index: string = `const fs = require('fs')
const path = require('path')
const vm = require('vm')
const {pathToFileURL} = require('url')
//Data: read and evaluated, not required
const manifest = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'manifest.js'), 'utf8'))
const load = (name) => require(path.join(__dirname, 'chunks', name + '.js'))
const byName = (name) => require('framework/chunks/' + name)
const code = (run) => {
    try {
        run()
    } catch (error) {
        return error.code
    }
}
exports.addon = () => require('fake-addon')
exports.run = async () => {
    const runtimeRequire = typeof require === 'function' ? require : null
    return {
        manifest: manifest.page,
        chunk: load('a').value,
        pattern: byName('b').value,
        internal: require('#inter' + 'nal').value,
        resolved: path.relative(__dirname, require.resolve('./chunks/a')).split(path.sep).join('/'),
        paths: path.relative(__dirname, require.resolve('./chunks/b', {paths: [__dirname]})).split(path.sep).join('/'),
        dirname: __dirname.split(path.sep).slice(-4).join('/'),
        json: require(path.join(__dirname, '..', 'data')).answer,
        esm: (await import(pathToFileURL(path.join(__dirname, 'esm.mjs')).href)).where,
        commonjs: typeof (await import(pathToFileURL(path.join(__dirname, 'chunks', 'a.js')).href)).default,
        optional: code(() => require('optional-' + 'thing')),
        outside: code(() => require('outside')),
        absent: code(() => require(path.join(__dirname, 'absent.js'))),
        self: require('framework/package.json').name,
        value: runtimeRequire(path.join(__dirname, 'chunks', 'a.js')).value,
        linked: require('lin' + 'ked').value
    }
}
`
        writeProject(project, {
            'package.json': JSON.stringify({name: 'declared', version: '1.0.0', type: 'module', main: 'build/index.js', lakutata: {resources: [{from: 'server', to: 'srv', code: true}]}}),
            'build/early.js': `import {createRequire} from 'node:module'
import path from 'node:path'
const require = createRequire(import.meta.url)
const resources = globalThis[Symbol.for('lakutata.packaged')]?.resources()
export const early = resources ? require(path.join(resources, 'srv', 'early.js')).name : 'not packed'
`,
            'build/index.js': `import {early} from './early.js'
import {createRequire} from 'node:module'
import path from 'node:path'
const require = createRequire(path.join(globalThis[Symbol.for('lakutata.packaged')].resources(), 'srv', 'package.json'))
require('framework').run().then((results) => console.log(JSON.stringify({early: early, ...results})))
`,
            //A package of the project the directory is in, not in the directory
            'node_modules/outside/package.json': JSON.stringify({name: 'outside', version: '1.0.0', main: 'index.js'}),
            'node_modules/outside/index.js': 'module.exports = \'outside\'\n',
            'server/package.json': JSON.stringify({name: 'srv', private: true}),
            'server/early.js': 'exports.name = \'early\'\n',
            'server/node_modules/framework/package.json': JSON.stringify({
                name: 'framework',
                version: '1.0.0',
                exports: {'.': {import: './lib/index.mjs', require: './lib/index.js'}, './chunks/*': './lib/chunks/*.js', './package.json': './package.json'},
                imports: {'#internal': {node: './lib/internal.js', default: './lib/browser.js'}}
            }),
            'server/node_modules/framework/manifest.js': '({page: \'manifest page\'})\n',
            'server/node_modules/framework/data.json': JSON.stringify({answer: 42}),
            'server/node_modules/framework/lib/index.js': index,
            'server/node_modules/framework/lib/index.mjs': 'export const run = () => \'the import condition\'\n',
            'server/node_modules/framework/lib/internal.js': 'exports.value = \'internal node\'\n',
            'server/node_modules/framework/lib/browser.js': 'exports.value = \'internal browser\'\n',
            'server/node_modules/framework/lib/chunks/a.js': 'exports.value = \'a\'\n',
            'server/node_modules/framework/lib/chunks/b.js': 'exports.value = \'b\'\n',
            'server/node_modules/framework/lib/esm.mjs': 'export const where = import.meta.url.split(\'/\').slice(-5, -1).join(\'/\')\n',
            //A package of addons of the directory: its addon is loaded from the copy, not put into the native tree
            'server/node_modules/fake-addon/package.json': JSON.stringify({name: 'fake-addon', version: '1.0.0', main: 'index.js'}),
            'server/node_modules/fake-addon/index.js': 'module.exports = require(\'./build/Release/fake.node\')\n',
            'server/node_modules/fake-addon/build/Release/fake.node': 'not loaded',
            //A package linked into the node_modules of the directory, as pnpm links them
            'server/node_modules/.store/linked@1.0.0/node_modules/linked/package.json': JSON.stringify({name: 'linked', version: '1.0.0', main: 'index.js'}),
            'server/node_modules/.store/linked@1.0.0/node_modules/linked/index.js': 'exports.value = \'linked\'\n'
        })
        symlinkSync(path.join(project, 'server', 'node_modules', '.store', 'linked@1.0.0', 'node_modules', 'linked'), path.join(project, 'server', 'node_modules', 'linked'), 'junction')
        const expected: string = JSON.stringify({
            early: 'early', manifest: 'manifest page', chunk: 'a', pattern: 'b', internal: 'internal node', resolved: 'chunks/a.js', paths: 'chunks/b.js', dirname: 'srv/node_modules/framework/lib',
            json: 42, esm: 'srv/node_modules/framework/lib', commonjs: 'object', optional: 'MODULE_NOT_FOUND', outside: 'MODULE_NOT_FOUND', absent: 'MODULE_NOT_FOUND', self: 'framework', value: 'a',
            linked: 'linked'
        })
        //Bundled for node, out of the project: the directory is loaded from its copy by node itself
        const bundled = await bundleProject({project: project, outfile: path.join(work, 'declared-node', 'main.cjs')})
        assert.strictEqual(bundled.code, undefined)
        assert.strictEqual(execFileSync(process.execPath, [bundled.outfile], {cwd: tmpdir(), timeout: 60000}).toString().trim(), expected)
        if (!hasBun()) return
        const compiled = await buildExecutable({project: project, outdir: path.join(project, 'compiled')})
        assert.deepStrictEqual(compiled.code, ['srv'])
        assert.deepStrictEqual(compiled.native, [])
        //Moved elsewhere, the scripts of the copy replaced (its data kept): they are not loaded from the disk
        const moved: string = path.join(work, 'declared-moved')
        renameSync(compiled.directory, moved)
        const copy: string = path.join(moved, 'resources', 'srv')
        //Walked without the recursive option of readdirSync (Node.js 18.17, 20.1)
        const filesOf = (directory: string, at: string = ''): string[] => readdirSync(path.join(directory, at), {withFileTypes: true})
            .flatMap((entry): string[] => entry.isDirectory() ? filesOf(directory, path.join(at, entry.name)) : entry.isFile() ? [path.join(at, entry.name)] : [])
        const scripts: string[] = filesOf(copy).filter((file: string): boolean => /\.(c|m)?js$/.test(file) && path.basename(file) !== 'manifest.js')
        assert.strictEqual(scripts.length, 11, scripts.join(', '))
        for (const script of scripts) writeFileSync(path.join(copy, script), `throw new Error('loaded from the disk: ${script.split(path.sep).join('/')}')\n`)
        assert.ok(!existsSync(path.join(moved, 'native', 'node_modules', 'fake-addon')))
        assert.strictEqual(execFileSync(path.join(moved, path.basename(compiled.file)), [], {cwd: tmpdir(), env: {PATH: ''}, timeout: 60000}).toString().trim(), expected)
    })

    it('refuses to compile the requires of a module of a directory declared as code declaring a require of its own', async (): Promise<void> => {
        const project: string = path.join(work, 'declared-require')
        writeProject(project, {
            'package.json': JSON.stringify({name: 'declared-require', version: '1.0.0', main: 'build/index.js', lakutata: {resources: [{from: 'server', to: 'server', code: true}]}}),
            'build/index.js': 'console.log(\'started\')\n',
            'server/index.js': 'const wrap = (require) => require\nexports.load = (name) => [wrap(null), require(name)]\n'
        })
        await assert.rejects(bundleProject({project: project, compile: true, executable: true}), /server[\\/]index\.js:2: loads a module by a path known at run time only in a module declaring a require of its own/)
    })

    it('fails on the packages not installed which are not optional', async (): Promise<void> => {
        const project: string = path.join(work, 'required')
        writeProject(project, {
            'package.json': JSON.stringify({name: 'required', version: '1.0.0', main: 'build/index.js'}),
            'build/index.js': 'require(\'notinstalled\')\n'
        })
        await assert.rejects(bundleProject({project: project}), /Could not resolve "notinstalled"/)
    })

    it('bundles the packages built on the framework with the application, their native dependencies in the tree', async (): Promise<void> => {
        const project: string = path.join(work, 'framework')
        writeProject(project, {
            'package.json': JSON.stringify({name: 'framework', version: '1.0.0', main: 'build/index.js'}),
            'build/index.js': 'const component = require(\'component\')\nconsole.log(component.name, component.driver())\n',
            //A package built on the framework (one copy of its classes with the application), loading a native package
            'node_modules/component/package.json': JSON.stringify({name: 'component', version: '1.0.0', main: 'index.js', dependencies: {'@lakutata/core': '*', 'addon': '*'}}),
            'node_modules/component/index.js': 'exports.name = \'component\'\nexports.driver = () => require(\'addon\').name\n',
            'node_modules/addon/package.json': JSON.stringify({name: 'addon', version: '1.0.0', main: 'index.js'}),
            'node_modules/addon/index.js': 'exports.name = \'addon\'\n',
            'node_modules/addon/build/Release/addon.node': 'not loaded'
        })
        const result = await bundleProject({project: project})
        assert.deepStrictEqual(result.native?.modules, ['addon'])
        assert.strictEqual(runWithoutPackages(project, result.outfile), 'component addon')
    })

    it('bundles the packages built on the framework holding addons: one copy of the framework, their addons shipped or told', async (): Promise<void> => {
        const project: string = path.join(work, 'device')
        const platform: string = `${process.platform}-${process.arch}`
        writeProject(project, {
            'package.json': JSON.stringify({name: 'device', version: '1.0.0', main: 'build/index.js'}),
            'build/index.js': `const {Component} = require('@lakutata/core')
const device = require('device')
const probe = require('probe')
const shadow = require('shadow')
require('legacy')
Promise.all([import('capture'), import('sensor')]).then(([capture, sensor]) => console.log(Component === device.Component, Component === capture.Component, device.prebuilt(), '|', capture.binding, '|', probe.binding, probe.names, '|', shadow.given, shadow.declared, '|', sensor.prebuilt()))
`,
            'node_modules/@lakutata/core/package.json': JSON.stringify({name: '@lakutata/core', version: '1.0.0', main: 'index.js'}),
            'node_modules/@lakutata/core/index.js': 'exports.Component = class Component {}\n',
            //Its addons loaded by a path from its module (one by platform) and by a require
            'node_modules/device/package.json': JSON.stringify({name: 'device', version: '1.0.0', main: 'index.js', peerDependencies: {'@lakutata/core': '*'}}),
            'node_modules/device/index.js': `const path = require('node:path')
exports.Component = require('@lakutata/core').Component
exports.prebuilt = () => require('node:fs').readFileSync(path.join(__dirname, 'prebuilds', \`\${process.platform}-\${process.arch}\`, 'addon.node'), 'utf8')
exports.built = () => require('./build/Release/addon.node')
`,
            [`node_modules/device/prebuilds/${platform}/addon.node`]: 'prebuilt addon',
            'node_modules/device/build/Release/addon.node': 'built addon',
            //An addon package of lakutata add (its addon found by node-gyp-build from the directory of the package), built on
            //the framework
            'node_modules/capture/package.json': JSON.stringify({name: 'capture', version: '1.0.0', type: 'module', main: 'dist/index.js', dependencies: {'@lakutata/core': '*', 'node-gyp-build': '*'}}),
            'node_modules/capture/dist/index.js': `import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
export {Component} from '@lakutata/core'
export const binding = createRequire(import.meta.url)('node-gyp-build')(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
`,
            'node_modules/capture/build/Release/capture.node': 'capture addon',
            'node_modules/capture/build/Makefile': 'built by node-gyp',
            //node-gyp-build given the directory of the module itself, a property of the same name beside
            'node_modules/probe/package.json': JSON.stringify({name: 'probe', version: '1.0.0', main: 'index.js', dependencies: {'@lakutata/core': '*', 'node-gyp-build': '*'}}),
            'node_modules/probe/index.js': 'const names = {__dirname: \'a property\'}\nexports.binding = require(\'node-gyp-build\')(__dirname)\nexports.names = [names.__dirname, Object.keys({__dirname}).join()].join(\' \')\n',
            'node_modules/probe/build/Release/probe.node': 'probe addon',
            //An ES module finding its addon by a URL from its module, one by platform
            'node_modules/sensor/package.json': JSON.stringify({name: 'sensor', version: '1.0.0', type: 'module', main: 'dist/esm/index.js', peerDependencies: {'@lakutata/core': '*'}}),
            'node_modules/sensor/dist/esm/index.js': `import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const target = \`\${process.platform}-\${process.arch}\`
export const prebuilt = () => readFileSync(fileURLToPath(new URL(\`../../prebuilds/\${target}/sensor.node\`, import.meta.url)), 'utf8')
`,
            [`node_modules/sensor/prebuilds/${platform}/sensor.node`]: 'sensor addon',
            //A __dirname of its own (a parameter, a variable): not the directory of the module
            'node_modules/shadow/package.json': JSON.stringify({name: 'shadow', version: '1.0.0', main: 'index.js', dependencies: {'@lakutata/core': '*'}}),
            'node_modules/shadow/index.js': 'exports.given = ((__dirname) => __dirname)(\'a parameter\')\nexports.declared = (() => {\n    const {__dirname} = {__dirname: \'a variable\'}\n    return __dirname\n})()\nexports.built = () => require(\'./build/Release/shadow.node\')\n',
            'node_modules/shadow/build/Release/shadow.node': 'shadow addon',
            //Reads the addon instead of loading it (it is not one): the manifest of the directory, then build/Release
            'node_modules/node-gyp-build/package.json': JSON.stringify({name: 'node-gyp-build', version: '1.0.0', main: 'index.js'}),
            'node_modules/node-gyp-build/index.js': `const fs = require('node:fs'), path = require('node:path')
module.exports = (directory) => fs.readFileSync(path.join(directory, 'build', 'Release', JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')).name + '.node'), 'utf8')
`,
            //Its addon found from its manifest, resolved by its name: the bundler cannot follow it
            'node_modules/legacy/package.json': JSON.stringify({name: 'legacy', version: '1.0.0', main: 'index.js', dependencies: {'@lakutata/core': '*'}}),
            'node_modules/legacy/index.js': 'exports.load = () => require(require.resolve(\'legacy/package.json\').replace(\'package.json\', \'build/Release/legacy.node\'))\n',
            'node_modules/legacy/build/Release/legacy.node': 'legacy addon'
        })
        const result = await bundleProject({project: project})
        const files: string[] = result.native!.files.map((file): string => file.path)
        assert.deepStrictEqual(result.native!.modules, [])
        for (const file of [`node_modules/device/prebuilds/${platform}/addon.node`, 'node_modules/capture/build/Release/capture.node', 'node_modules/capture/package.json', `node_modules/sensor/prebuilds/${platform}/sensor.node`]) {
            assert.ok(files.includes(`.lakutata/files/${file}`), `${file}: ${files.join(', ')}`)
        }
        assert.ok(files.some((file: string): boolean => /^\.lakutata\/addons\/[0-9a-f]+-addon\.node$/.test(file)), files.join(', '))
        assert.ok(!files.some((file: string): boolean => file.includes('@lakutata/core') || file.endsWith('.js') || file.endsWith('Makefile')), files.join(', '))
        assert.deepStrictEqual(result.warnings.filter((warning: string): boolean => warning.startsWith('legacy: its native addon (build/Release/legacy.node) is not shipped')).length, 1, result.warnings.join('\n'))
        assert.ok(!result.warnings.some((warning: string): boolean => /^(device|capture|probe|shadow|sensor):/.test(warning)), result.warnings.join('\n'))
        assert.strictEqual(runWithoutPackages(project, result.outfile), 'true true prebuilt addon | capture addon | probe addon a property __dirname | a parameter a variable | sensor addon')
    })

    it('ships the files of the packages of addons, without their sources and what built them (node-gyp, CMake, cargo)', async (): Promise<void> => {
        const project: string = path.join(work, 'built')
        const shipped: string[] = ['index.js', 'data/table.json', 'build/Release/addon.node', 'build/Release/libshared.dylib']
        const unused: string[] = ['cpp/binding.cc', 'deps/lib/libfixed.a', 'target/release/libaddon.dylib', 'build/Makefile', 'build/addon.target.mk', 'build/config.gypi',
            'build/Release/.deps/Release/addon.node.d', 'build/Release/obj.target/addon/cpp/binding.o', 'build/CMakeFiles/addon.dir/flags.make', 'build/CMakeCache.txt', 'build/build.ninja']
        writeProject(project, {
            'package.json': JSON.stringify({name: 'built', version: '1.0.0', main: 'build/index.js'}),
            'build/index.js': 'console.log(require(\'addon\').name)\n',
            'node_modules/addon/package.json': JSON.stringify({name: 'addon', version: '1.0.0', main: 'index.js'}),
            'node_modules/addon/Cargo.toml': '[package]\nname = "addon"\n',
            ...Object.fromEntries([...shipped, ...unused].filter((file: string): boolean => file !== 'index.js').map((file: string): [string, string] => [`node_modules/addon/${file}`, 'built'])),
            'node_modules/addon/index.js': 'exports.name = \'addon\'\n'
        })
        const result = await bundleProject({project: project})
        const files: string[] = result.native!.files.map((file): string => file.path)
        for (const file of shipped) assert.ok(files.includes(`node_modules/addon/${file}`), file)
        for (const file of unused) assert.ok(!files.includes(`node_modules/addon/${file}`), file)
        assert.strictEqual(runWithoutPackages(project, result.outfile), 'addon')
    })
})
