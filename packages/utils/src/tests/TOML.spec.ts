import {describe, it} from 'node:test'
import assert from 'node:assert'
import {readFileSync} from 'node:fs'
import {TOML, TOMLDateTime} from '../lib/helpers/TOML.js'

/**
 * A case of toml-test (see data/README.md): its text (or its bytes, when they are not UTF-8), and the tagged values
 * of its JSON or whether it is invalid
 */
interface SuiteCase {
    id: string
    toml?: string
    base64?: string
    expected?: unknown
    invalid?: true
}

const suite: SuiteCase[] = JSON.parse(readFileSync(new URL('../../../src/tests/data/toml-test.json', import.meta.url), 'utf8'))

const KINDS: Record<string, string> = {'datetime': 'offset-date-time', 'datetime-local': 'local-date-time', 'date-local': 'local-date', 'time-local': 'local-time'}

/**
 * Whether a value read is the tagged value of toml-test (`{type: 'integer', value: '42'}`, tables and arrays of them)
 * @param actual
 * @param expected
 */
function matches(actual: unknown, expected: any): boolean {
    if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((item: unknown, index: number): boolean => matches(actual[index], item))
    if (expected && typeof expected.type === 'string' && typeof expected.value === 'string') {
        const value: string = expected.value
        switch (expected.type) {
            case 'integer':
                return (typeof actual === 'number' || typeof actual === 'bigint') && BigInt(actual) === BigInt(value)
            case 'float': {
                const number: number = /^[-+]?nan$/.test(value) ? NaN : value.endsWith('inf') ? (value.startsWith('-') ? -Infinity : Infinity) : Number(value)
                return typeof actual === 'number' && Object.is(actual, number)
            }
            case 'string':
                return actual === value
            case 'bool':
                return actual === (value === 'true')
            default: {
                if (!(actual instanceof TOMLDateTime)) return false
                const wanted: TOMLDateTime = new TOMLDateTime(value)
                //The same date or time, the trailing zeros of the fraction aside (.6 and .600)
                const trimmed = (dateTime: TOMLDateTime): string => dateTime.toString().replace(/(\.\d*?)0+(?=$|[Z+-])/, '$1').replace(/\.(?=$|[Z+-])/, '')
                return actual.kind === KINDS[expected.type] && trimmed(actual) === trimmed(wanted)
            }
        }
    }
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false
    const keys: string[] = Object.keys(expected)
    return keys.length === Object.keys(actual).length && keys.every((key: string): boolean => Object.prototype.hasOwnProperty.call(actual, key) && matches((actual as Record<string, unknown>)[key], expected[key]))
}

/**
 * Whether a tagged value holds an integer beyond the safe range of numbers
 * @param expected
 */
function holdsBigInteger(expected: any): boolean {
    if (expected && typeof expected === 'object') {
        if (expected.type === 'integer' && typeof expected.value === 'string') return !Number.isSafeInteger(Number(expected.value))
        return Object.values(expected).some(holdsBigInteger)
    }
    return false
}

describe('TOML', (): void => {
    describe('toml-test (TOML 1.1)', (): void => {
        it('reads every valid case into the values of its JSON and refuses every invalid case', (): void => {
            const failures: string[] = []
            for (const testCase of suite) {
                const input: string | Uint8Array = testCase.toml ?? Buffer.from(testCase.base64!, 'base64')
                if (testCase.invalid) {
                    try {
                        TOML.parse(input, {bigint: true})
                        failures.push(`${testCase.id}: accepted`)
                    } catch (error) {
                        if (!(error instanceof SyntaxError)) failures.push(`${testCase.id}: ${error}`)
                    }
                    continue
                }
                try {
                    if (!matches(TOML.parse(input, {bigint: true}), testCase.expected)) failures.push(`${testCase.id}: values differ`)
                    if (holdsBigInteger(testCase.expected)) assert.throws((): unknown => TOML.parse(input), SyntaxError)
                    else if (!matches(TOML.parse(input), testCase.expected)) failures.push(`${testCase.id}: values differ without bigint`)
                } catch (error) {
                    failures.push(`${testCase.id}: ${(error as Error).message}`)
                }
            }
            assert.strictEqual(suite.length, 720)
            assert.deepStrictEqual(failures, [])
        })
    })

    describe('parse', (): void => {
        it('gives plain objects, a __proto__ key as an own property', (): void => {
            const value: any = TOML.parse('__proto__ = 1\nconstructor = 2\na = {b = 1}\n[t]\nx = 1\n[[arr]]\ny = 2')
            assert.strictEqual(Object.getPrototypeOf(value), Object.prototype)
            assert.strictEqual(Object.getPrototypeOf(value.a), Object.prototype)
            assert.strictEqual(Object.getPrototypeOf(value.arr[0]), Object.prototype)
            assert.deepStrictEqual(Object.keys(value), ['__proto__', 'constructor', 'a', 't', 'arr'])
            assert.strictEqual(value.__proto__, 1)
        })

        it('reads the numbers of TOML: -0 as 0 for an integer, -0.0, inf and nan for floats', (): void => {
            const value: any = TOML.parse('a = -0\nb = -0.0\nc = +inf\nd = -inf\ne = -nan\nf = 1_000\ng = 0xDEAD_BEEF\nh = 0o755\ni = 0b1101\nj = 1e400\nk = 6.626e-34')
            assert.ok(Object.is(value.a, 0))
            assert.ok(Object.is(value.b, -0))
            assert.deepStrictEqual([value.c, value.d, value.e, value.f, value.g, value.h, value.i, value.j, value.k], [Infinity, -Infinity, NaN, 1000, 0xDEADBEEF, 0o755, 13, Infinity, 6.626e-34])
        })

        it('refuses integers beyond the safe range unless bigint is set, and then reads them up to 64 bits', (): void => {
            assert.throws((): unknown => TOML.parse('a = 9007199254740992'), SyntaxError)
            assert.strictEqual(TOML.parse('a = 9007199254740991').a, 9007199254740991)
            const value: any = TOML.parse('a = 9223372036854775807\nb = -9223372036854775808\nc = 0x7FFFFFFFFFFFFFFF\nd = 1', {bigint: true})
            assert.deepStrictEqual(value, {a: 9223372036854775807n, b: -9223372036854775808n, c: 9223372036854775807n, d: 1})
            assert.throws((): unknown => TOML.parse('a = 9223372036854775808', {bigint: true}), SyntaxError)
        })

        it('gives the dates and times as TOMLDateTime values that keep the offset and every digit', (): void => {
            const value: any = TOML.parse('a = 1979-05-27T00:32:00.999999999999-07:00\nb = 1979-05-27 07:32\nc = 1979-05-27\nd = 23:59:60\ne = 1979-05-27t07:32:00z')
            assert.ok(value.a instanceof TOMLDateTime)
            assert.deepStrictEqual([value.a.kind, value.a.offset, value.a.fraction, value.a.toString()], ['offset-date-time', '-07:00', '999999999999', '1979-05-27T00:32:00.999999999999-07:00'])
            assert.deepStrictEqual([value.b.kind, value.b.toString()], ['local-date-time', '1979-05-27T07:32:00'])
            assert.deepStrictEqual([value.c.kind, value.c.year, value.c.month, value.c.day], ['local-date', 1979, 5, 27])
            assert.deepStrictEqual([value.d.kind, value.d.second], ['local-time', 60])
            assert.strictEqual(value.e.toString(), '1979-05-27T07:32:00Z')
        })

        it('refuses dates and times that do not exist', (): void => {
            for (const text of ['2023-02-29', '1900-02-29', '1979-13-01', '1979-04-31', '24:00:00', '07:60:00', '07:00:61', '1979-05-27T07:32:00+24:00', '1979-05-27T07:32:00.Z']) {
                assert.throws((): unknown => TOML.parse(`a = ${text}`), SyntaxError, text)
            }
            assert.strictEqual(TOML.parse('a = 2024-02-29').a.toString(), '2024-02-29')
        })

        it('reads the bytes of UTF-8 text, refusing bytes that are not UTF-8', (): void => {
            assert.deepStrictEqual(TOML.parse(new TextEncoder().encode('a = "é"')), {a: 'é'})
            assert.throws((): unknown => TOML.parse(new Uint8Array([0x61, 0x20, 0x3D, 0x20, 0x22, 0xFF, 0x22])), SyntaxError)
            assert.strictEqual(TOML.parse('a = "x\ud800"').a, 'x\uFFFD')
        })

        it('gives the line and the column of an error', (): void => {
            assert.throws((): unknown => TOML.parse('a = 1\nb = = 2'), /line 2, column 5/)
            assert.throws((): unknown => TOML.parse('[a]\nb = 1\n[a]'), /redefine/)
        })
    })

    describe('TOMLDateTime', (): void => {
        it('reads a date or a time and writes it back as TOML writes it', (): void => {
            assert.strictEqual(new TOMLDateTime('1979-05-27 07:32Z').toString(), '1979-05-27T07:32:00Z')
            assert.strictEqual(new TOMLDateTime('07:32:00.500').toString(), '07:32:00.500')
            assert.strictEqual(JSON.stringify({a: new TOMLDateTime('1979-05-27')}), '{"a":"1979-05-27"}')
            assert.throws((): unknown => new TOMLDateTime('1979-05-27T07:32'.replace('T', 'X')), SyntaxError)
        })

        it('gives the Date of an offset date-time, and of the local kinds in the local time zone', (): void => {
            assert.strictEqual(new TOMLDateTime('1979-05-27T00:32:00.5-07:00').toDate().toISOString(), '1979-05-27T07:32:00.500Z')
            assert.strictEqual(new TOMLDateTime('0001-01-01T00:00:00Z').toDate().toISOString(), '0001-01-01T00:00:00.000Z')
            assert.strictEqual(new TOMLDateTime('1979-05-27T07:32:00').toDate().getTime(), new Date(1979, 4, 27, 7, 32).getTime())
            assert.strictEqual(new TOMLDateTime('1979-05-27').toDate().getTime(), new Date(1979, 4, 27).getTime())
            assert.throws((): unknown => new TOMLDateTime('07:32:00').toDate(), TypeError)
        })
    })

    describe('stringify', (): void => {
        const cases: [string, () => unknown, string][] = [
            ['a document with tables and arrays of tables', (): unknown => ({title: 'app', owner: {name: 'Tom', dob: new Date(Date.UTC(1979, 4, 27, 7, 32, 0, 500))}, servers: [{name: 'alpha', ip: '10.0.0.1'}, {name: 'beta', ports: [8001, 8002]}]}), 'title = "app"\n\n[owner]\nname = "Tom"\ndob = 1979-05-27T07:32:00.5Z\n\n[[servers]]\nname = "alpha"\nip = "10.0.0.1"\n\n[[servers]]\nname = "beta"\nports = [8001, 8002]\n'],
            ['keys that need quotes', (): unknown => ({'': 1, 'a b': 2, 'a.b': 3, 'é': 4, 'k"q': 5, '_-': 6}), '"" = 1\n"a b" = 2\n"a.b" = 3\n"é" = 4\n"k\\"q" = 5\n_- = 6\n'],
            ['strings with escapes', (): unknown => ({s: 'tab\tnewline\nquote"backslash\\', c: '\u0000\u001f\u007f\b\f\r', lone: '\ud800x', pair: '😀'}), 's = "tab\\tnewline\\nquote\\"backslash\\\\"\nc = "\\u0000\\u001f\\u007f\\b\\f\\r"\nlone = "\uFFFDx"\npair = "😀"\n'],
            ['numbers', (): unknown => ({i: 42, n: -17, z: 0, nz: -0, f: 1.5, big: 2 ** 53 + 2, huge: 1e21, tiny: 1e-7, nan: NaN, inf: Infinity, ninf: -Infinity}), 'i = 42\nn = -17\nz = 0\nnz = -0.0\nf = 1.5\nbig = 9007199254740994.0\nhuge = 1e+21\ntiny = 1e-7\nnan = nan\ninf = inf\nninf = -inf\n'],
            ['inline arrays and inline tables', (): unknown => ({mixed: [1, 'two', [3, 4], {five: 5}], empty: [], nested: [[{a: 1}], []]}), 'mixed = [1, "two", [3, 4], { five = 5 }]\nempty = []\nnested = [[{ a = 1 }], []]\n'],
            ['empty tables and tables reached first by a sub-table', (): unknown => ({a: {}, b: {c: {d: 1}}, e: {f: 1, g: {}}}), '[a]\n\n[b.c]\nd = 1\n\n[e]\nf = 1\n\n[e.g]\n'],
            ['values left out, and boxed primitives', (): unknown => ({u: undefined, f: () => 1, s: Symbol('x'), n: new Number(1), str: new String('x'), b: new Boolean(false)}), 'n = 1\nstr = "x"\nb = false\n'],
            ['a Map and a class instance as tables', (): unknown => ({m: new Map([[1, 2]]), d: new (class { x = 1 })()}), '[m]\n\n[d]\nx = 1\n']
        ]
        for (const [title, value, expected] of cases) {
            it(`writes ${title}`, (): void => {
                assert.strictEqual(TOML.stringify(value()), expected)
            })
        }

        it('writes TOMLDateTime values and bigint values', (): void => {
            assert.strictEqual(TOML.stringify({at: new TOMLDateTime('1979-05-27 00:32:00.123-07:00'), day: new TOMLDateTime('1979-05-27'), big: 9223372036854775807n}), 'at = 1979-05-27T00:32:00.123-07:00\nday = 1979-05-27\nbig = 9223372036854775807\n')
            assert.throws((): unknown => TOML.stringify({big: 2n ** 63n}), TypeError)
        })

        it('refuses what TOML cannot write', (): void => {
            assert.strictEqual(TOML.stringify(undefined), undefined)
            assert.throws((): unknown => TOML.stringify([1]), TypeError)
            assert.throws((): unknown => TOML.stringify(new Date(0)), TypeError)
            assert.throws((): unknown => TOML.stringify({a: null}), TypeError)
            assert.throws((): unknown => TOML.stringify({a: [1, null]}), TypeError)
            assert.throws((): unknown => TOML.stringify({a: [undefined]}), TypeError)
            assert.throws((): unknown => TOML.stringify({d: new Date(NaN)}), TypeError)
            assert.throws((): unknown => TOML.stringify({d: new Date(253402300800000)}), TypeError)
            const cyclic: any = {a: {}}
            cyclic.a.b = cyclic
            assert.throws((): unknown => TOML.stringify(cyclic), TypeError)
            assert.throws((): unknown => TOML.stringify({a: 1}, ((key: string, value: unknown): unknown => value) as any), TypeError)
        })

        it('writes documents read back as the same tables', (): void => {
            let seed: number = 20261227
            const random = (): number => {
                seed = (seed + 0x6D2B79F5) | 0
                let t: number = Math.imul(seed ^ (seed >>> 15), 1 | seed)
                t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296
            }
            const pick = <T>(values: T[]): T => values[Math.floor(random() * values.length)]
            const keys: string[] = ['a', 'b-c', 'd_e', '', 'x y', 'é', '1', 'a.b', 'k"q', '__proto__']
            const scalar = (): unknown => pick<() => unknown>([(): unknown => pick(['', 'x', 'a\tb\n', '"\\', 'é😀', '\u0000\u007f']), (): unknown => pick([0, -0, 1, -17, 1.5, 2 ** 53 + 2, 1e21, 1e-7, NaN, Infinity, -Infinity]), (): unknown => random() < 0.5, (): unknown => new TOMLDateTime(pick(['1979-05-27T00:32:00.999-07:00', '1979-05-27T07:32:00', '1979-05-27', '07:32:00']))])()
            const table = (depth: number): Record<string, unknown> => {
                const result: Record<string, unknown> = {}
                for (let count: number = Math.floor(random() * 4); count > 0; count--) {
                    const roll: number = random()
                    const value: unknown = depth > 2 || roll < 0.5 ? scalar() : roll < 0.65 ? table(depth + 1) : roll < 0.8 ? Array.from({length: 1 + Math.floor(random() * 2)}, (): unknown => table(depth + 1)) : Array.from({length: Math.floor(random() * 3)}, (): unknown => random() < 0.6 ? scalar() : random() < 0.5 ? table(depth + 1) : [scalar()])
                    Object.defineProperty(result, pick(keys), {value: value, writable: true, enumerable: true, configurable: true})
                }
                return result
            }
            for (let round: number = 0; round < 2000; round++) {
                const value: Record<string, unknown> = table(0)
                assert.deepStrictEqual(TOML.parse(TOML.stringify(value)!), value)
            }
        })
    })
})
