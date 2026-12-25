import {describe, it} from 'node:test'
import assert from 'node:assert'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

/**
 * The bun command, when installed
 */
const BUN: string | undefined = ((): string | undefined => {
    try {
        execFileSync('bun', ['--version'], {stdio: 'ignore'})
        return 'bun'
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
const {isStrictRange, isStrictVersion} = await import(${JSON.stringify(fileURLToPath(new URL('../lib/helpers/internal/StrictSemVer.js', import.meta.url)))})
const {isDeepStrictEqual} = await import('node:util')
let seed = 20261226
const random = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296 }
const pick = (items) => items[Math.floor(random() * items.length)]
const text = (length, alphabet) => Array.from({length}, () => pick(alphabet)).join('')
const bytes = (length) => Uint8Array.from({length}, () => Math.floor(random() * 256))
const outcome = (call) => { try { const value = call(); return typeof value === 'bigint' ? String(value) : value } catch { return 'error' } }
const differences = []
const compare = (name, cases, ours, bun) => { for (const input of cases) { const a = outcome(() => ours(input)), b = outcome(() => bun(input)); if (!isDeepStrictEqual(a, b)) differences.push(name + ' ' + JSON.stringify(String(input)).slice(0, 80)) } }
compare('escapeHTML', [...Array.from({length: 2000}, () => text(Math.floor(random() * 50), ['a', '&', '<', '>', '"', "'", '中', '😀', ' ', '\\u0000', '\\uD83D', '\\uDE00']))], u.escapeHTML, Bun.escapeHTML)
const data = [...Array.from({length: 300}, (_, length) => bytes(length)), ...Array.from({length: 10}, () => bytes(50000)), 'abc', '中文 😀', '', 'a\\uD83Db']
compare('xxHash32', data, (d) => u.xxHash32(d, 7), (d) => Bun.hash.xxHash32(d, 7))
compare('xxHash64', data, (d) => u.xxHash64(d, 7n), (d) => Bun.hash.xxHash64(d, 7n))
//SemVer: the versions and ranges the helpers give to Bun, those of the grammar of the gates and edge cases
const number = () => pick([0, 0, 1, 1, 2, 3, 10, Math.floor(random() * 5), 999999999999999])
const prerelease = () => random() < 0.35 ? '-' + Array.from({length: 1 + Math.floor(random() * 3)}, () => pick(['alpha', 'beta', 'rc', '0', '1', '2', '10', 'a1', '1a', '-', 'x', 'alpha-beta'])).join('.') : ''
const build = () => random() < 0.1 ? '+' + pick(['b', '1', 'build.5', '0a']) : ''
const version = () => [number(), number(), number()].join('.') + prerelease() + build()
const partial = () => { const length = pick([1, 2, 3, 3, 3]), from = random() < 0.25 ? Math.floor(random() * length) : length; return Array.from({length}, (_, index) => index < from ? String(number()) : pick(['x', 'X', '*'])).join('.') + (from === 3 ? prerelease() + build() : '') }
const comparator = () => pick(['', '', '=', '<', '<=', '>', '>=', '^', '^', '~', '~']) + partial()
const alternative = () => random() < 0.15 ? partial() + ' - ' + partial() : Array.from({length: 1 + Math.floor(random() * 3)}, comparator).join(' ')
const range = () => Array.from({length: 1 + Math.floor(random() * 2.4)}, alternative).join(' || ')
const versions = ['1.2.3', '1.2.3-alpha', '1.2.3-alpha.1', '1.2.3-0', '1.2.3+build', '1.2.3-beta+b.1', '2.0.0', '0.0.1', '0.1.0', '999999999999999.0.0', '1.0.0-999999999999999', '1.0.0-alpha-beta', '1.0.0--', '1.0.0-0a', ...Array.from({length: 3000}, version)]
const ranges = ['*', 'x', '1', '1.x', '1.2', '1.2.x', '1.2.3', '=1.2.3', '>=1.2.3 <2', '^0.0.3', '^0.0', '^0', '~1', '~0.2.3', '~1.2.3-beta', '1.2 - 2.3', '1.2.3 - 2', '>=1.2.3-alpha <1.2.3', '<2.0.0-0', '>=0.0.0-0', '>=1.0.0 <1.0.0', '1.2.3 2.0.0', '1.*', '>=*', '1.2.3-beta - 2.0.0', ...Array.from({length: 3000}, range)]
const refused = ['x', '1.2', '01.2.3', 'v1.2.3', ' 1.2.3', '=1.2.3', '1.2.3-01', '1.2.3-alpha..1', '1.2.3+', '1.0.0-99999999999999999999', '9999999999999999.0.0'].filter(isStrictVersion).concat(['latest', 'garbage', '!=1.2.3', '1.2.3 -2', '^01.2.3', '|| 1.2.3', '>=1.2.3 ||', '*.0.x', 'x.X.0', '1.x.3', ''].filter(isStrictRange))
if (refused.length) differences.push('the gates take ' + JSON.stringify(refused))
if (!versions.every(isStrictVersion) || !ranges.every(isStrictRange)) differences.push('the gates refuse ' + JSON.stringify([...versions.filter((v) => !isStrictVersion(v)), ...ranges.filter((r) => !isStrictRange(r))].slice(0, 5)))
compare('SemVer.compare', versions.map((v, index) => [v, versions[(index * 7 + 3) % versions.length]]), ([a, b]) => u.SemVer.compare(a, b), ([a, b]) => Bun.semver.order(a, b))
compare('SemVer.satisfies', versions.flatMap((v, index) => [[v, ranges[index % ranges.length]], [v, ranges[(index * 13 + 5) % ranges.length]]]), ([v, r]) => u.SemVer.satisfies(v, r), ([v, r]) => Bun.semver.satisfies(v, r))
//JSON5: the texts without a lone surrogate, Bun's errors given to the implementation in JavaScript
const texts = ['', ' ', '\\uFEFF{}', '{}', '[]', 'null', '1', '-0', '+1', '01', '1.', '.1', '.', '1e', '1e5', '0x', '0x1F', '-0x10', '0x1.5', 'Infinity', '-Infinity', '+Infinity', 'NaN', '-NaN', 'infinity', 'undefined', '"a"', "'a'", '"\\\\x41"', '"\\\\u0041"', '"\\\\u{41}"', '"\\\\0"', '"\\\\01"', '"\\\\1"', '"\\\\a"', '"\\\\\\n"', '"a\\nb"', '"\\u2028"', '"\\\\v\\\\f\\\\b"', '"unterminated', "'mixed\\"", '{a: 1,}', '{a: 1,,}', '{,}', '[,]', '[1,,2]', '[1 2]', '{a 1}', '{a: 1, a: 2}', '{$a: 1, _b: 2}', '{ä: 1}', '{\\\\u0061: 1}', '{1: 1}', '{a-b: 1}', '{true: 1, null: 2, Infinity: 3}', '{"__proto__": {"x": 1}}', '{__proto__: []}', '// c\\n1', '/* c */1', '1 /* c', '1 2', '[1] x', '\\v1\\f', '\\u00A01', '\\u20281', '\\u180E1', '\\u200B1', '[1e400]', '[12345678901234567890]', '[1_000]', '[0b1]', '["\\\\uD83D\\\\uDE00"]', '["\\\\uD83D"]', '['.repeat(100) + ']'.repeat(100), "{a: 'b\\\\\\nc'}", "{a: 1, 'b': [2,], c: 0x10, d: Infinity, /* c */ e: 'x', f: .5, g: +1, h: null}"]
compare('JSON5.parse', texts.filter((t) => t.isWellFormed()), (t) => u.JSON5.parse(t), (t) => { try { return Bun.JSON5.parse(t) } catch { return u.JSON5.parse(t) } })
const ours = Array.from({length: 2000}, () => u.UUID.v7()), theirs = Array.from({length: 2000}, () => Bun.randomUUIDv7())
const v7 = (ids) => ids.every((id, index) => /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) && (!index || ids[index - 1] < id))
if (!v7(ours) || !v7(theirs)) differences.push('UUID.v7')
console.log(JSON.stringify(differences))
`

describe('the natives of Bun the helpers use in the executables', (): void => {

    it('give what the implementations in JavaScript give, on a corpus', {skip: !BUN && 'bun is not installed'}, (): void => {
        const differences: string[] = JSON.parse(execFileSync(BUN!, ['-e', SCRIPT], {maxBuffer: 1 << 24}).toString())
        assert.deepStrictEqual(differences, [])
    })
})
