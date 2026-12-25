import {after, before, describe, it} from 'node:test'
import assert from 'node:assert'
import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {build} from 'esbuild'
import {keepNeededNames} from '../lib/Names.js'

/**
 * The modules of the names: two classes and two functions of one name in one scope (esbuild renames one), classes and
 * functions named by where they are written, and ones with names of their own
 */
const FILES: Record<string, string> = {
    'a/Store.mjs': 'export class Store { kind = \'a\' }\nexport function declared() {}\n',
    'b/Store.mjs': 'export class Store { kind = \'b\' }\nexport function declared() {}\n',
    'shapes.mjs': `export class Store { kind = 'c' }
export const Anonymous = class {}
export const Named = class Inner {}
export function declared() {}
export const arrow = () => 1
export const holder = {method() {}, field: function () {}, arrow: () => 2}
export const withDefault = (callback = () => 3) => callback
export class WithStatic { static created = class {} }
export let assigned
assigned = function () {}
export const Derived = class extends Error {}
`,
    'main.mjs': `import {Store as StoreA, declared as declaredA} from './a/Store.mjs'
import {Store as StoreB, declared as declaredB} from './b/Store.mjs'
import * as shapes from './shapes.mjs'
class Store { kind = 'main' }
console.log(JSON.stringify([StoreA.name, StoreB.name, declaredA.name, declaredB.name, Store.name, new StoreB().constructor.name, shapes.Store.name,
    shapes.Anonymous.name, shapes.Named.name, shapes.declared.name, shapes.arrow.name, shapes.holder.method.name, shapes.holder.field.name,
    shapes.holder.arrow.name, shapes.withDefault().name, shapes.WithStatic.created.name, shapes.assigned.name, shapes.Derived.name]))
`
}

describe('The names of the bundles compiled by Bun', (): void => {

    let work: string

    before((): void => {
        work = mkdtempSync(path.join(tmpdir(), 'lakutata-names-'))
        for (const [file, content] of Object.entries(FILES)) {
            mkdirSync(path.dirname(path.join(work, file)), {recursive: true})
            writeFileSync(path.join(work, file), content)
        }
    })

    after((): void => rmSync(work, {recursive: true, force: true}))

    it('keeps only the names esbuild renamed: the classes and the functions have the names they have unbundled', async (): Promise<void> => {
        const expected: string = execFileSync(process.execPath, [path.join(work, 'main.mjs')]).toString().trim()
        const result = await build({entryPoints: [path.join(work, 'main.mjs')], bundle: true, platform: 'node', format: 'cjs', keepNames: true, write: false, logLevel: 'silent'})
        const bundled: string = result.outputFiles[0].text
        const kept: string = keepNeededNames(bundled, 'main.cjs')
        writeFileSync(path.join(work, 'kept.cjs'), kept)
        assert.strictEqual(execFileSync(process.execPath, [path.join(work, 'kept.cjs')]).toString().trim(), expected)
        //Fewer names set, the renamed ones kept
        const count = (code: string): number => code.split('__name(').length - 1
        assert.ok(count(kept) < count(bundled), `${count(kept)} of ${count(bundled)}`)
        assert.ok(count(kept) > 1, 'the renamed classes and functions keep their names')
        //Without the names, esbuild's renames show
        const plain = await build({entryPoints: [path.join(work, 'main.mjs')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent'})
        writeFileSync(path.join(work, 'plain.cjs'), plain.outputFiles[0].text)
        assert.notStrictEqual(execFileSync(process.execPath, [path.join(work, 'plain.cjs')]).toString().trim(), expected)
    })

    it('leaves the bundles without names as they are', (): void => {
        const source: string = 'var x = class {};\nconsole.log(x.name);\n'
        assert.strictEqual(keepNeededNames(source, 'plain.cjs'), source)
    })
})
