import {after, before, describe, it} from 'node:test'
import assert from 'node:assert'
import {spawnSync} from 'node:child_process'
import {chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {deepMatch} from '../lib/helpers/DeepMatch.js'
import {which} from '../lib/helpers/Which.js'

describe('The matching of a subset', (): void => {

    it('matches the fields of objects at every depth, and the arrays element by element', (): void => {
        const cases: [string, unknown, unknown, boolean][] = [
            ['subset of an object', {a: 1}, {a: 1, b: 2}, true],
            ['superset', {a: 1, b: 2}, {a: 1}, false],
            ['nested subset', {a: {b: 1}}, {a: {b: 1, c: 2}}, true],
            ['undefined, the key missing', {a: undefined}, {}, false],
            ['undefined, the key present', {a: undefined}, {a: undefined}, true],
            ['empty subset', {}, {a: 1}, true],
            ['the same array', [1, 2], [1, 2], true],
            ['a shorter array', [1], [1, 2], false],
            ['arrays of subsets', [{a: 1}], [{a: 1, b: 2}], true],
            ['the order of an array', [2, 1], [1, 2], false],
            ['an object against an array', {length: 2}, [1, 2], true],
            ['an array against an object', [], {}, false],
            ['a symbol key', {[Symbol.for('s')]: 1}, {[Symbol.for('s')]: 1}, true],
            ['a symbol key missing', {[Symbol.for('s')]: 1}, {}, false],
            ['an inherited field', {toString: Object.prototype.toString}, {}, true],
            ['an array in an object', {a: [1]}, {a: [1, 2]}, false],
            ['class instances', new (class A { x: number = 1 })(), {x: 1, y: 2}, true]
        ]
        for (const [name, subset, value, expected] of cases) assert.strictEqual(deepMatch(subset, value), expected, name)
    })

    it('compares the primitives, the dates, the expressions, the typed arrays, the maps and the sets by their contents', (): void => {
        const cases: [string, unknown, unknown, boolean][] = [
            ['numbers', 1, 1, true], ['different numbers', 1, 2, false], ['NaN', NaN, NaN, true], ['zeros', 0, -0, true], ['null', null, null, true],
            ['null and an object', null, {}, false], ['a string and a String', 'a', new String('a'), false], ['bigints', 1n, 1n, true],
            ['the same time', new Date(1), new Date(1), true], ['another time', new Date(1), new Date(2), false], ['a date and a number', new Date(1), 1, false],
            ['the same expression', /a/g, /a/g, true], ['other flags', /a/g, /a/i, false],
            ['the same bytes', new Uint8Array([1, 2]), new Uint8Array([1, 2]), true], ['fewer bytes', new Uint8Array([1]), new Uint8Array([1, 2]), false],
            ['another typed array', new Uint8Array([1]), new Int8Array([1]), false], ['a typed array and an array', new Uint8Array([1]), [1], false],
            ['a map subset', new Map([[1, {a: 1}]]), new Map<number, unknown>([[1, {a: 1, b: 2}], [3, 4]]), true], ['a map key missing', new Map([[5, 1]]), new Map([[1, 1]]), false],
            ['a set subset', new Set([1]), new Set([1, 2]), true], ['a set element missing', new Set([3]), new Set([1, 2]), false],
            ['a set of objects', new Set([{a: 1}]), new Set([{a: 1, b: 2}]), true],
            ['the same function', Math.max, Math.max, true], ['another function', (): number => 1, (): number => 1, false]
        ]
        for (const [name, subset, value, expected] of cases) assert.strictEqual(deepMatch(subset, value), expected, name)
    })

    it('compares again a pair which did not match as a candidate of a set', (): void => {
        const expected: object = {a: 1}
        const other: object = {a: 2}
        assert.strictEqual(deepMatch({s: new Set([expected]), d: expected}, {s: new Set([other, {a: 1}]), d: other}), false)
        assert.strictEqual(deepMatch({s: new Set([expected]), d: expected}, {s: new Set([other, {a: 1}]), d: {a: 1}}), true)
    })

    it('stops at circular references', (): void => {
        const subset: Record<string, unknown> = {name: 'a'}
        subset.self = subset
        const value: Record<string, unknown> = {name: 'a', extra: true}
        value.self = value
        assert.strictEqual(deepMatch(subset, value), true)
        const other: Record<string, unknown> = {name: 'b'}
        other.self = other
        assert.strictEqual(deepMatch(subset, other), false)
    })
})

describe('The finding of a program', {skip: process.platform === 'win32' && 'the executable bits of POSIX'}, (): void => {

    let root: string

    before((): void => {
        root = realpathSync(mkdtempSync(path.join(tmpdir(), 'lakutata-which-')))
        const program = (file: string, executable: boolean = true): void => {
            mkdirSync(path.dirname(path.join(root, file)), {recursive: true})
            writeFileSync(path.join(root, file), '#!/bin/sh\n')
            chmodSync(path.join(root, file), executable ? 0o755 : 0o644)
        }
        program('bin1/tool')
        program('bin2/tool')
        program('bin2/noexec', false)
        mkdirSync(path.join(root, 'bin2', 'dirtool'))
        symlinkSync('../bin1/tool', path.join(root, 'bin2', 'linked'))
        program('work/rel/rtool')
        program('work/local')
    })

    after((): void => rmSync(root, {recursive: true, force: true}))

    it('finds the first executable file in the directories of PATH, as Bun.which does', (): void => {
        const at = (file: string): string => path.join(root, file)
        const work: string = at('work')
        assert.strictEqual(which('tool', {PATH: `${at('bin1')}:${at('bin2')}`}), at('bin1/tool'))
        assert.strictEqual(which('tool', {PATH: `${at('nope')}:${at('bin2')}`}), at('bin2/tool'))
        assert.strictEqual(which('noexec', {PATH: at('bin2')}), null)
        assert.strictEqual(which('dirtool', {PATH: at('bin2')}), null)
        assert.strictEqual(which('linked', {PATH: at('bin2')}), at('bin2/linked'))
        assert.strictEqual(which('rtool', {PATH: 'rel', cwd: work}), at('work/rel/rtool'))
        assert.strictEqual(which('local', {PATH: `:${at('bin1')}`, cwd: work}), null)
        assert.strictEqual(which('./local', {PATH: '', cwd: work}), at('work/local'))
        assert.strictEqual(which('rel/rtool', {PATH: '', cwd: work}), at('work/rel/rtool'))
        assert.strictEqual(which(at('bin1/tool'), {PATH: ''}), at('bin1/tool'))
        assert.strictEqual(which(at('bin2/noexec'), {PATH: ''}), null)
        assert.strictEqual(which('nothing-here', {PATH: at('bin1')}), null)
        assert.strictEqual(which('', {PATH: at('bin1')}), null)
        //The PATH of the process by default
        assert.ok(which('sh')?.endsWith('/sh'))
    })
})

describe('The finding of a program on Windows', {skip: process.platform !== 'win32' && 'the extensions of PATHEXT, on Windows'}, (): void => {

    const PATHEXT: string = '.COM;.EXE;.BAT;.CMD'
    let root: string
    let bin1: string
    let bin2: string

    /**
     * The paths of Windows are compared without their case: a file is found by the case of the extension of PATHEXT
     * @param actual
     * @param expected
     * @param message
     */
    function samePath(actual: string | null, expected: string | null, message: string): void {
        assert.strictEqual(actual?.toLowerCase() ?? null, expected?.toLowerCase() ?? null, message)
    }

    before((): void => {
        root = realpathSync(mkdtempSync(path.join(tmpdir(), 'lakutata-which-win-')))
        bin1 = path.join(root, 'bin1')
        bin2 = path.join(root, 'bin2')
        for (const file of ['bin1/tool.exe', 'bin1/tool.cmd', 'bin1/script.bat', 'bin1/plain', 'bin1/data.txt', 'bin2/tool.com']) {
            mkdirSync(path.dirname(path.join(root, file)), {recursive: true})
            writeFileSync(path.join(root, file), '')
        }
        mkdirSync(path.join(bin2, 'dirtool.exe'))
    })

    after((): void => rmSync(root, {recursive: true, force: true}))

    it('tries the extensions of PATHEXT in each directory of PATH in turn, the command itself first when it has one of them', (): void => {
        samePath(which('tool', {PATH: `${bin1};${bin2}`, PATHEXT}), path.join(bin1, 'tool.exe'), 'the first directory, its first extension of PATHEXT')
        samePath(which('tool', {PATH: `${bin2};${bin1}`, PATHEXT}), path.join(bin2, 'tool.com'), 'the directories in their order before the extensions')
        samePath(which('tool.cmd', {PATH: bin1, PATHEXT}), path.join(bin1, 'tool.cmd'), 'a command with an extension of PATHEXT')
        samePath(which('TOOL.CMD', {PATH: bin1, PATHEXT}), path.join(bin1, 'tool.cmd'), 'the extensions without their case')
        samePath(which('tool', {PATH: bin1, PATHEXT: '.CMD'}), path.join(bin1, 'tool.cmd'), 'the PATHEXT given')
        samePath(which('script', {PATH: bin1, PATHEXT}), path.join(bin1, 'script.bat'), 'a batch file')
        samePath(which('plain', {PATH: bin1, PATHEXT}), null, 'a file without an extension of PATHEXT')
        samePath(which('data.txt', {PATH: bin1, PATHEXT}), null, 'an extension out of PATHEXT')
        samePath(which('dirtool', {PATH: bin2, PATHEXT}), null, 'a directory')
        samePath(which('tool', {PATH: `;${bin1}`, PATHEXT}), path.join(bin1, 'tool.exe'), 'the empty entries of PATH skipped')
        samePath(which('tool', {PATH: 'bin1', cwd: root, PATHEXT}), path.join(bin1, 'tool.exe'), 'a relative directory of PATH')
        samePath(which('bin1\\tool', {PATH: '', cwd: root, PATHEXT}), path.join(bin1, 'tool.exe'), 'a command with a path of Windows')
        samePath(which('bin1/tool', {PATH: '', cwd: root, PATHEXT}), path.join(bin1, 'tool.exe'), 'a command with a path written with slashes')
        samePath(which(path.join(bin1, 'tool.cmd'), {PATH: ''}), path.join(bin1, 'tool.cmd'), 'an absolute path')
        //The PATH and the PATHEXT of the process by default
        assert.ok(which('cmd')?.toLowerCase().endsWith('\\cmd.exe'))
    })

    //Not where a directory has a .COM file and a later one an .EXE, .CMD or .BAT: Bun.which reads no PATHEXT, it tries
    //.exe, .cmd and .bat in every directory before .com; nor for the relative directories of PATH, which it resolves
    //from the directory of the process on Windows, not from cwd (src/which of Bun)
    it('finds the programs Bun.which finds, under the PATHEXT of the process', {skip: spawnSync('bun', ['--version']).status !== 0 && 'no bun on the PATH'}, (): void => {
        const cases: [string, {PATH: string, cwd?: string}][] = [
            ['tool', {PATH: `${bin1};${bin2}`}], ['tool', {PATH: bin2}], ['tool.cmd', {PATH: bin1}], ['script', {PATH: bin1}],
            ['plain', {PATH: bin1}], ['data.txt', {PATH: bin1}], ['dirtool', {PATH: bin2}], ['nothing', {PATH: bin1}]
        ]
        const script: string = 'console.log(JSON.stringify(JSON.parse(process.env.CASES).map(([command, options]) => Bun.which(command, options))))'
        const result = spawnSync('bun', ['-e', script], {encoding: 'utf8', env: {...process.env, CASES: JSON.stringify(cases)}})
        assert.strictEqual(result.status, 0, result.stderr)
        const found: (string | null)[] = JSON.parse(result.stdout)
        cases.forEach(([command, options], index: number): void => samePath(which(command, options), found[index] === null ? null : path.normalize(found[index]), `${command} ${JSON.stringify(options)}`))
    })
})
