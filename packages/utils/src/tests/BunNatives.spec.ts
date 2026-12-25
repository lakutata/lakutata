import {describe, it} from 'node:test'
import assert from 'node:assert'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

/**
 * The version of the bun command, when installed
 */
const BUN: string | undefined = ((): string | undefined => {
    try {
        return execFileSync('bun', ['--version']).toString().trim()
    } catch {
        return undefined
    }
})()

/**
 * The Bun the builder pins (BUN_VERSION of its Executable.ts, in this repository): the natives are used in the
 * executables it compiles, so they are compared on it
 */
const PINNED: string | undefined = ((): string | undefined => {
    try {
        return readFileSync(fileURLToPath(new URL('../../../../builder/src/lib/Executable.ts', import.meta.url)), 'utf8').match(/BUN_VERSION: string = '([^']+)'/)?.[1]
    } catch {
        return undefined
    }
})()

/**
 * The comparison run by bun: the helpers (their implementations in JavaScript, as `bun run` is not an executable compiled
 * by the builder) against the natives of Bun they use in those executables, on a corpus; the cases which differ
 */
const SCRIPT: string = `
const u = await import(${JSON.stringify(fileURLToPath(new URL('../exports/Utils.js', import.meta.url)))})
const {isStrictRange, isStrictTest, isStrictVersion} = await import(${JSON.stringify(fileURLToPath(new URL('../lib/helpers/internal/StrictSemVer.js', import.meta.url)))})
const {isDeepStrictEqual} = await import('node:util')
let seed = 20261226
const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296 }
const pick = (items) => items[Math.floor(random() * items.length)]
const text = (length, alphabet) => Array.from({length}, () => pick(alphabet)).join('')
const bytes = (length) => Uint8Array.from({length}, () => Math.floor(random() * 256))
const outcome = (call) => { try { const value = call(); return typeof value === 'bigint' ? String(value) : value } catch { return 'error' } }
const differences = []
const compare = (name, cases, ours, bun) => { for (const input of cases) { const a = outcome(() => ours(input)), b = outcome(() => bun(input)); if (!isDeepStrictEqual(a, b)) differences.push(name + ' ' + JSON.stringify(String(input)).slice(0, 80)) } }
compare('escapeHTML', [...Array.from({length: 2000}, () => text(Math.floor(random() * 50), ['a', '&', '<', '>', '"', "'", '中', '😀', ' ', '\\u0000', '\\uD83D', '\\uDE00']))], u.escapeHTML, Bun.escapeHTML)
const data = [...Array.from({length: 300}, (_, length) => bytes(length)), ...Array.from({length: 10}, () => bytes(50000)), 'abc', '中文 😀', '', 'a\\uD83Db']
for (const seed of [0, 7, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF]) compare('xxHash32 ' + seed, data, (d) => u.xxHash32(d, seed), (d) => Bun.hash.xxHash32(d, seed))
for (const seed of [0n, 7n, 2n ** 32n, 2n ** 63n, 2n ** 64n - 1n, 2 ** 32 + 5]) compare('xxHash64 ' + seed, data, (d) => u.xxHash64(d, seed), (d) => Bun.hash.xxHash64(d, BigInt(seed)))
//SemVer: the versions and ranges the helpers give to Bun, those of the grammar of the gates and edge cases
const number = () => pick([0, 0, 1, 1, 2, 3, 10, Math.floor(random() * 5), 999999999999999])
const prerelease = () => random() < 0.35 ? '-' + Array.from({length: 1 + Math.floor(random() * 3)}, () => pick(['alpha', 'beta', 'rc', '0', '1', '2', '10', 'a1', '1a', '-', 'x', 'alpha-beta'])).join('.') : ''
const build = () => random() < 0.1 ? '+' + pick(['b', '1', 'build.5', '0a']) : ''
const version = () => [number(), number(), number()].join('.') + prerelease() + build()
const partial = () => { const length = pick([1, 2, 3, 3, 3]), from = random() < 0.25 ? Math.floor(random() * length) : length; return Array.from({length}, (_, index) => index < from ? String(number()) : pick(['x', 'X', '*'])).join('.') + (from === 3 ? prerelease() + build() : '') }
const comparator = () => pick(['', '', '=', '<', '<=', '>', '>=', '^', '^', '~', '~']) + partial()
const alternative = () => random() < 0.15 ? partial() + ' - ' + partial() : Array.from({length: 1 + Math.floor(random() * 3)}, comparator).join(' ')
const range = () => Array.from({length: 1 + Math.floor(random() * 2.4)}, alternative).join(' || ')
const large = [2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1, 10 ** 15 - 1].flatMap((n) => [n + '.0.0', '0.' + n + '.0', '0.0.' + n, '1.0.0-' + n, '1.0.0-' + (n - 1), '1.0.0-alpha.' + n])
const versions = ['1.2.3', '1.2.3-alpha', '1.2.3-alpha.1', '1.2.3-0', '1.2.3+build', '1.2.3-beta+b.1', '2.0.0', '0.0.1', '0.1.0', '999999999999999.0.0', '1.0.0-999999999999999', '1.0.0-alpha-beta', '1.0.0--', '1.0.0-0a', '1.0.0-' + 'a'.repeat(250), ...large, ...Array.from({length: 3000}, version)]
//The cores of the versions in the other versions and in the ranges, for the order of the prereleases
const coreOf = (v) => v.split(/[-+]/)[0]
const pairs = versions.map((v, index) => [v, random() < 0.5 ? coreOf(v) + prerelease() + build() : versions[(index * 7 + 3) % versions.length]])
const ranges = ['*', 'x', '1', '1.x', '1.2', '1.2.x', '1.2.3', '=1.2.3', '>=1.2.3 <2', '^0.0.3', '^0.0', '^0', '~1', '~0.2.3', '~1.2.3-beta', '1.2 - 2.3', '1.2.3 - 2', '>=1.2.3-alpha <1.2.3', '<2.0.0-0', '>=0.0.0-0', '>=1.0.0 <1.0.0', '1.2.3 2.0.0', '1.*', '>=*', '1.2.3-beta - 2.0.0', '1.0.3-rc.2 - 1.1.0', '>=1.0.0-' + (2 ** 32), ...Array.from({length: 3000}, range).filter((r) => r.length <= 256)]
const refused = ['x', '1.2', '01.2.3', 'v1.2.3', ' 1.2.3', '=1.2.3', '1.2.3-01', '1.2.3-alpha..1', '1.2.3+', '1.0.0-99999999999999999999', '9999999999999999.0.0', '1.0.0-' + 'a'.repeat(251)].filter(isStrictVersion)
    .concat(['latest', 'garbage', '!=1.2.3', '1.2.3 -2', '^01.2.3', '|| 1.2.3', '>=1.2.3 ||', '*.0.x', 'x.X.0', '1.x.3', '', '>=1.0.0 ' + '<2.0.0 '.repeat(40).trim()].filter(isStrictRange))
    .concat([['1.0.3-x', '1.0.3-rc.2 - 1.1.0 || >=*'], ['0.1.1-a1.beta', '<0.1.1-alpha-beta.alpha-beta || x.x.*']].filter(([v, r]) => isStrictTest(v, r)))
if (refused.length) differences.push('the gates take ' + JSON.stringify(refused))
if (!versions.every(isStrictVersion) || !ranges.every(isStrictRange)) differences.push('the gates refuse ' + JSON.stringify([...versions.filter((v) => !isStrictVersion(v)), ...ranges.filter((r) => !isStrictRange(r))].slice(0, 5)))
compare('SemVer.compare', pairs.filter(([a, b]) => isStrictVersion(a) && isStrictVersion(b)), ([a, b]) => u.SemVer.compare(a, b), ([a, b]) => Bun.semver.order(a, b))
const tests = versions.flatMap((v, index) => [[v, ranges[index % ranges.length]], [v, ranges[(index * 13 + 5) % ranges.length].replace(/\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?/, coreOf(v) + prerelease())]])
compare('SemVer.satisfies', tests.filter(([v, r]) => isStrictTest(v, r)), ([v, r]) => u.SemVer.satisfies(v, r), ([v, r]) => Bun.semver.satisfies(v, r))
//JSON5: the texts without a lone surrogate, Bun's errors given to the implementation in JavaScript
const texts = ['', ' ', '\\uFEFF{}', '{}', '[]', 'null', '1', '-0', '+1', '01', '1.', '.1', '.', '1e', '1e5', '0x', '0x1F', '-0x10', '0x1.5', 'Infinity', '-Infinity', '+Infinity', 'NaN', '-NaN', 'infinity', 'undefined', '"a"', "'a'", '"\\\\x41"', '"\\\\u0041"', '"\\\\u{41}"', '"\\\\0"', '"\\\\01"', '"\\\\1"', '"\\\\a"', '"\\\\\\n"', '"a\\nb"', '"\\u2028"', '"\\\\v\\\\f\\\\b"', '"unterminated', "'mixed\\"", '{a: 1,}', '{a: 1,,}', '{,}', '[,]', '[1,,2]', '[1 2]', '{a 1}', '{a: 1, a: 2}', '{$a: 1, _b: 2}', '{ä: 1}', '{\\\\u0061: 1}', '{1: 1}', '{a-b: 1}', '{true: 1, null: 2, Infinity: 3}', '{"__proto__": {"x": 1}}', '{__proto__: []}', '// c\\n1', '/* c */1', '1 /* c', '1 2', '[1] x', '\\v1\\f', '\\u00A01', '\\u20281', '\\u180E1', '\\u200B1', '[1e400]', '[12345678901234567890]', '[1_000]', '[0b1]', '["\\\\uD83D\\\\uDE00"]', '["\\\\uD83D"]', '['.repeat(100) + ']'.repeat(100), "{a: 'b\\\\\\nc'}", '0xd7B0F5bd5E79bBEE', '-0x7BbdffED17F1cdCFccc7', '0x1FFFFFFFFFFFFF', '0x20000000000001', '+0XFFFFFFFFFFFFFFFFFFFF', '1.7976931348623159e308', '5e-324', '2e-324', '9007199254740993', "{a: 1, 'b': [2,], c: 0x10, d: Infinity, /* c */ e: 'x', f: .5, g: +1, h: null}"]
compare('JSON5.parse', texts.filter((t) => t.isWellFormed()), (t) => u.JSON5.parse(t), (t) => { try { return Bun.JSON5.parse(t) } catch { return u.JSON5.parse(t) } })
console.log(JSON.stringify(differences))
`

describe('the natives of Bun the helpers use in the executables', (): void => {

    it('give what the implementations in JavaScript give, on a corpus', {skip: !BUN ? 'bun is not installed' : BUN !== PINNED && `compared on the Bun the builder pins (${PINNED}), bun is ${BUN}`}, (): void => {
        const differences: string[] = JSON.parse(execFileSync('bun', ['-e', SCRIPT], {maxBuffer: 1 << 24}).toString())
        assert.deepStrictEqual(differences, [])
    })
})
