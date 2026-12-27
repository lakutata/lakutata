/**
 * The program comparing, in an executable compiled by the builder, the helpers of utils which use the natives of Bun
 * there with the same helpers in JavaScript: the natives wrapped first to count their calls; the helpers loaded once
 * with the mark of the executables (the natives used), once without it (the JavaScript); a corpus of generated and
 * edge inputs given to both. It prints the inputs which differ, the calls of each native, and the calls made for inputs
 * the helpers keep to the JavaScript.
 * @param utilsEsm The ES module build of utils (its exports), loaded with the mark
 * @param utilsCjs The CommonJS build of utils (its exports), loaded without the mark
 */
export function utilsNativesProgram(utilsEsm: string, utilsCjs: string): string {
    return `const {isDeepStrictEqual} = require('node:util')
const counts = {}
if (globalThis.Bun) for (const [holder, name, label] of [[Bun, 'escapeHTML', 'escapeHTML'], [Bun.hash, 'xxHash32', 'xxHash32'], [Bun.hash, 'xxHash64', 'xxHash64'], [Bun.semver, 'order', 'order'], [Bun.semver, 'satisfies', 'satisfies'], [Bun.JSON5, 'parse', 'JSON5'], [Bun, 'randomUUIDv7', 'randomUUIDv7'], [Bun, 'which', 'which'], [Bun.YAML, 'parse', 'YAML.parse'], [Bun.YAML, 'stringify', 'YAML.stringify'], [Bun.TOML, 'parse', 'TOML.parse'], [Bun.TOML, 'stringify', 'TOML.stringify'], [Bun.XML, 'parse', 'XML.parse'], [Bun.XML, 'stringify', 'XML.stringify']]) {
    const original = holder[name]
    counts[label] = 0
    holder[name] = function (...parameters) { counts[label]++; return original.apply(this, parameters) }
}
const native = require(${JSON.stringify(utilsEsm)})
const mark = Symbol.for('lakutata.packaged'), packaged = globalThis[mark]
delete globalThis[mark]
const js = require(${JSON.stringify(utilsCjs)})
globalThis[mark] = packaged
let seed = 20261226
const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296 }
const pick = (items) => items[Math.floor(random() * items.length)]
const text = (length, alphabet) => Array.from({length}, () => pick(alphabet)).join('')
const bytes = (length) => Uint8Array.from({length}, () => Math.floor(random() * 256))
const outcome = (call) => { try { const value = call(); return typeof value === 'bigint' ? 'bigint ' + value : value } catch (error) { return 'error ' + error?.constructor?.name + ' ' + error?.message } }
const differences = []
const compare = (name, cases, call) => { for (const input of cases) { const a = outcome(() => call(native, input)), b = outcome(() => call(js, input)); if (!isDeepStrictEqual(a, b)) differences.push(name + ' ' + JSON.stringify(String(input)).slice(0, 80)) } }
compare('escapeHTML', Array.from({length: 2000}, () => text(Math.floor(random() * 50), ['a', '&', '<', '>', '"', "'", '\\u4e2d', '\\u{1F600}', ' ', '\\u0000', '\\uD83D', '\\uDE00'])), (u, t) => u.escapeHTML(t))
const data = [...Array.from({length: 300}, (_, length) => bytes(length)), ...Array.from({length: 10}, () => bytes(50000)), 'abc', '\\u4e2d\\u6587 \\u{1F600}', '', 'a\\uD83Db', 5]
for (const seed of [0, 7, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF, -1, 1.5]) compare('xxHash32 ' + seed, data, (u, d) => u.xxHash32(d, seed))
for (const seed of [0n, 7n, 2n ** 32n, 2n ** 63n, 2n ** 64n - 1n, 2n ** 64n, -1n, 2 ** 32 + 5, 1.5]) compare('xxHash64 ' + seed, data, (u, d) => u.xxHash64(d, seed))
const number = () => pick([0, 0, 1, 1, 2, 3, 10, Math.floor(random() * 5), 999999999999999, 4294967296])
const prerelease = () => random() < 0.35 ? '-' + Array.from({length: 1 + Math.floor(random() * 3)}, () => pick(['alpha', 'beta', 'rc', '0', '1', '2', '10', 'a1', '1a', '-', 'x', 'alpha-beta'])).join('.') : ''
const build = () => random() < 0.1 ? '+' + pick(['b', '1', 'build.5', '0a']) : ''
const version = () => [number(), number(), number()].join('.') + prerelease() + build()
const partial = () => { const length = pick([1, 2, 3, 3, 3]), from = random() < 0.25 ? Math.floor(random() * length) : length; return Array.from({length}, (_, index) => index < from ? String(number()) : pick(['x', 'X', '*'])).join('.') + (from === 3 ? prerelease() + build() : '') }
const comparator = () => pick(['', '', '=', '<', '<=', '>', '>=', '^', '^', '~', '~']) + partial()
const alternative = () => random() < 0.15 ? partial() + ' - ' + partial() : Array.from({length: 1 + Math.floor(random() * 3)}, comparator).join(' ')
const range = () => Array.from({length: 1 + Math.floor(random() * 2.4)}, alternative).join(' || ')
//The versions and ranges the helpers keep to the JavaScript, which Bun reads otherwise
const lenient = ['x', '1.2', '01.2.3', 'v1.2.3', ' 1.2.3', '=1.2.3', '1.2.3-01', '1.2.3-alpha..1', '1.2.3+', '1.0.0-99999999999999999999', '9999999999999999.0.0', '1.0.0-' + 'a'.repeat(251), '', '1.2.3.4']
const lenientRanges = ['latest', 'garbage', '!=1.2.3', '1.2.3 -2', '^01.2.3', '|| 1.2.3', '>=1.2.3 ||', '*.0.x', 'x.X.0', '1.x.3', '', '>=1.0.0 ' + '<2.0.0 '.repeat(40).trim(), '1.0.3-rc.2 - 1.1.0 || >=*']
const versions = ['1.2.3', '1.2.3-alpha', '1.0.3-x', '0.1.1-a1.beta', '1.0.0-' + 'a'.repeat(250), ...lenient, ...Array.from({length: 3000}, version)]
const coreOf = (v) => v.split(/[-+]/)[0]
const ranges = ['*', 'x', '1', '1.x', '^0.0.3', '~1.2.3-beta', '1.2 - 2.3', '>=1.2.3-alpha <1.2.3', '<2.0.0-0', ...lenientRanges, ...Array.from({length: 3000}, range)]
compare('SemVer.compare', versions.map((v, index) => [v, random() < 0.5 ? coreOf(v) + prerelease() + build() : versions[(index * 7 + 3) % versions.length]]), (u, [a, b]) => u.SemVer.compare(a, b))
const tests = versions.flatMap((v, index) => [[v, ranges[index % ranges.length]], [v, ranges[(index * 13 + 5) % ranges.length].replace(/\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?/, coreOf(v) + prerelease())]])
compare('SemVer.satisfies', tests, (u, [v, r]) => u.SemVer.satisfies(v, r))
compare('SemVer.satisfies includePrerelease', tests.slice(0, 500), (u, [v, r]) => u.SemVer.satisfies(v, r, {includePrerelease: true}))
const texts = ['', ' ', '\\uFEFF{}', '{}', 'null', '-0', '+1', '01', '1.', '.1', '1e', '0x', '0x1F', '-0x10', '0xd7B0F5bd5E79bBEE', '-0x7BbdffED17F1cdCFccc7', 'Infinity', '-NaN', '"\\\\x41"', '"\\\\u{41}"', '"\\\\01"', '"a\\nb"', '{a: 1,}', '{a: 1,,}', '[1 2]', '{a: 1, a: 2}', '{"__proto__": {"x": 1}}', '{__proto__: []}', '1 /* c', '[1e400]', '["\\\\uD83D"]', '["\\uD83D"]', '{a: "\\uDE00"}', '['.repeat(100) + ']'.repeat(100), "{a: 1, 'b': [2,], c: 0x10, d: Infinity, /* c */ e: 'x', f: .5, g: +1, h: null}"]
compare('JSON5.parse', texts, (u, t) => u.JSON5.parse(t))
compare('JSON5.parse reviver', texts, (u, t) => u.JSON5.parse(t, (k, v) => typeof v === 'number' ? v * 2 : v))
//(The TOMLDateTime values of the two builds of utils are of two classes: compared by their text)
//Values to write, generated: scalars with the characters writers quote or escape, objects, arrays, shared and circular
const scalar = () => pick([() => text(Math.floor(random() * 5), ['a', ' ', '\\t', '\\n', ':', '#', '-', '"', '&', '<', '>', 'y', '1', '.', '\\u00e9', '\\u{1F600}']), () => pick([0, -0, 1, -17, 1.5, 2 ** 53 + 2, 1e21, NaN, Infinity]), () => random() < 0.5, () => null, () => new Date(1e12 + Math.floor(random() * 1e9))])()
const value = (depth, pool) => { const roll = random(); if (depth > 3 || roll < 0.4) return random() < 0.05 && pool.length ? pick(pool) : scalar(); if (roll < 0.7) { const array = []; pool.push(array); for (let n = Math.floor(random() * 4); n > 0; n--) array.push(value(depth + 1, pool)); return array } const object = {}; pool.push(object); for (let n = Math.floor(random() * 4); n > 0; n--) object[pick(['a', 'b', 'c d', 'value', 'item0', 'e', '1'])] = value(depth + 1, pool); return object }
const values = Array.from({length: 1500}, () => value(0, []))
compare('YAML.stringify', values.map((v) => [v, pick([undefined, 2, '\\t'])]), (u, [v, space]) => u.YAML.stringify(v, null, space))
const yamlTexts = [...values.slice(0, 700).map((v) => js.YAML.stringify(v, null, 2)), ...values.slice(700, 1100).map((v) => js.YAML.stringify(v)), 'a: &x {b: 1}\\nc: {<<: *x, d: 2}', 'x: &x {a: 1, b: 2}\\ny: {b: 3, <<: *x}', '? [a, b]\\n: 1', 'a: !!int "3"\\nb: !!str 1\\nc: !foo x', '---\\na: 1\\n---\\nb: 2', 'a: 1\\na: 2', 'a: &a [*a]', 'a: [1, 2', 'a:\\n  b: 1\\n c: 2', '%YAML 1.2\\n---\\nk: v', 'k: "\\\\ud83d"', '', '# only a comment']
compare('YAML.parse', yamlTexts, (u, t) => u.YAML.parse(t))
const tables = Array.from({length: 1500}, () => { const pool = []; const table = value(1, pool); return table && typeof table === 'object' && !Array.isArray(table) && !(table instanceof Date) ? table : {k: table} })
compare('TOML.stringify', tables, (u, t) => u.TOML.stringify(t))
const element = (depth) => { const object = {}; for (let n = Math.floor(random() * 4); n > 0; n--) { const roll = random(); const key = roll < 0.25 ? '@' + pick(['k', 'x:z']) : roll < 0.35 ? '#text' : pick(['a', 'b', 'x:y']); object[key] = depth < 3 && random() < 0.4 ? element(depth + 1) : random() < 0.2 ? [scalar(), scalar()] : scalar() } return object }
const node = (depth) => ({name: pick(['a', 'b', 'x:y']), attributes: {k: scalar()}, children: Array.from({length: Math.floor(random() * 4)}, () => depth < 3 && random() < 0.4 ? node(depth + 1) : random() < 0.1 ? {comment: ' c '} : random() < 0.1 ? {target: 'pi', data: 'd'} : scalar())})
compare('XML.stringify', Array.from({length: 1500}, () => [random() < 0.5 ? {[pick(['r', 'x:y'])]: element(0)} : node(0), pick([undefined, 2, '\\t'])]), (u, [v, space]) => u.XML.stringify(v, null, space))
compare('XML.parse', [...Array.from({length: 300}, () => outcome(() => js.XML.stringify({r: element(0)}))).filter((t) => typeof t === 'string'), '<!DOCTYPE r [<!ENTITY e "<b>x</b>">]><r>&e;</r>', '<r><a>1</a><a>2</a>t</r>'], (u, t) => [u.XML.parse(t), u.XML.parse(t, {compact: false})])
compare('TOML.parse', tables.slice(0, 300).map((t) => outcome(() => js.TOML.stringify(t))).filter((t) => typeof t === 'string'), (u, t) => JSON.stringify(u.TOML.parse(t), (key, v) => typeof v === 'number' && !Number.isFinite(v) ? String(v) : Object.is(v, -0) ? '-0' : v))
//Calls the helpers keep to the JavaScript: no native is called
const before = JSON.stringify(counts)
outcome(() => native.YAML.parse('a: !<tag:yaml.org,2002:str> 1'))
outcome(() => native.YAML.parse('%TAG !e! tag:e.com:\\n---\\nx: !e!f 1'))
outcome(() => native.YAML.parseAll('a: 1'))
outcome(() => native.TOML.stringify({at: new native.TOMLDateTime('1979-05-27'), n: 1}))
outcome(() => native.TOML.stringify({big: 2n ** 60n}))
outcome(() => native.TOML.parse('a = 1'))
outcome(() => native.XML.parse('<r/>'))
for (const v of lenient) { outcome(() => native.SemVer.compare(v, '1.0.0')); outcome(() => native.SemVer.satisfies(v, '^1.0.0')) }
for (const r of lenientRanges) outcome(() => native.SemVer.satisfies('1.0.3-x', r))
outcome(() => native.SemVer.satisfies('1.2.3', '^1.0.0', {includePrerelease: true}))
outcome(() => native.JSON5.parse('["\\uD83D"]'))
outcome(() => native.JSON5.parse('{a: 1}', (k, v) => v))
native.UUID.v7()
native.which('sh')
const kept = before === JSON.stringify(counts)
console.log(JSON.stringify({differences, counts, kept}))
`
}
