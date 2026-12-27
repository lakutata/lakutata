import {describe, it} from 'node:test'
import assert from 'node:assert'
import {createHash} from 'node:crypto'
import {readdirSync, readFileSync} from 'node:fs'
import {YAML} from '../lib/helpers/YAML.js'

/**
 * A case of the yaml-test-suite (data branch, see data/README.md): its text, and the values of its documents (its
 * in.json) or whether it is an error
 */
interface SuiteCase {
    id: string
    yaml: string
    documents?: unknown[]
    error?: true
}

const suite: SuiteCase[] = JSON.parse(readFileSync(new URL('../../../src/tests/data/yaml-test-suite.json', import.meta.url), 'utf8'))

/**
 * A pseudo random generator with a seed (mulberry32)
 * @param seed
 */
function seededRandom(seed: number): () => number {
    return (): number => {
        seed = (seed + 0x6D2B79F5) | 0
        let t: number = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/**
 * A text whose aliases expand into 10 to the power of a number of nodes
 * @param levels
 */
function aliasChain(levels: number): string {
    let text: string = 'l0: &l0 [x, x, x, x, x, x, x, x, x, x]\n'
    for (let level: number = 1; level < levels; level++) text += `l${level}: &l${level} [${Array(10).fill(`*l${level - 1}`).join(', ')}]\n`
    return text
}

describe('YAML', (): void => {
    it('reads the syntax with the sources of yaml 2.9.1 as they are published', (): void => {
        const vendor: URL = new URL('../../../src/vendor/yaml/', import.meta.url)
        const listed: Map<string, string> = new Map([...readFileSync(new URL('README.md', vendor), 'utf8').matchAll(/^\| `([^`]+\.ts)` \| `([0-9a-f]{64})` \|$/gm)].map((match: RegExpMatchArray): [string, string] => [match[1], match[2]]))
        const files: string[] = (readdirSync(vendor, {recursive: true}) as string[]).map((file: string): string => file.split('\\').join('/')).filter((file: string): boolean => file.endsWith('.ts')).sort()
        assert.deepStrictEqual(files, [...listed.keys()].sort())
        for (const file of files) assert.strictEqual(createHash('sha256').update(readFileSync(new URL(file, vendor))).digest('hex'), listed.get(file), file)
    })

    describe('The yaml-test-suite', (): void => {
        it('reads every valid case into the values of its JSON and refuses every invalid case', (): void => {
            const failures: string[] = []
            for (const testCase of suite) {
                if (testCase.error) {
                    try {
                        YAML.parse(testCase.yaml)
                        failures.push(`${testCase.id}: accepted`)
                    } catch (error) {
                        if (!(error instanceof SyntaxError)) failures.push(`${testCase.id}: ${error}`)
                    }
                    continue
                }
                const documents: unknown[] = testCase.documents!
                try {
                    assert.deepStrictEqual(YAML.parseAll(testCase.yaml), documents)
                    assert.deepStrictEqual(YAML.parse(testCase.yaml), documents.length === 0 ? null : documents.length === 1 ? documents[0] : documents)
                } catch (error) {
                    failures.push(`${testCase.id}: ${(error as Error).message.split('\n')[0]}`)
                }
            }
            assert.strictEqual(suite.length, 373)
            assert.deepStrictEqual(failures, [])
        })
    })

    describe('parse', (): void => {
        it('resolves plain scalars by the core schema, and leaves the words of YAML 1.1 strings', (): void => {
            assert.deepStrictEqual(YAML.parse('a: ~\nb: Null\nc: TRUE\nd: False\ne: yes\nf: on\ng: 010\nh: 0x1F\ni: 0o17\nj: +12\nk: .5\nl: 1.\nm: 1e3\nn: -.inf\no: .NaN\np: 1_000\nq: 0b101\nr: 2001-12-14\ns:'),
                {a: null, b: null, c: true, d: false, e: 'yes', f: 'on', g: 10, h: 31, i: 15, j: 12, k: 0.5, l: 1, m: 1000, n: -Infinity, o: NaN, p: '1_000', q: '0b101', r: '2001-12-14', s: null})
        })

        it('reads signed hexadecimal and octal integers, and leaves those above 64 bits strings', (): void => {
            const value: any = YAML.parse('a: -0x10\nb: +0o7\nc: -0x0\nd: 0X1F\ne: 0xFFFFFFFFFFFFFFFF\nf: 0x10000000000000000\ng: -0o')
            assert.deepStrictEqual(value, {a: -16, b: 7, c: -0, d: '0X1F', e: 2 ** 64, f: '0x10000000000000000', g: '-0o'})
            assert.ok(Object.is(value.c, -0))
        })

        it('keeps a value of a specific tag only when the scalar resolves to its type', (): void => {
            assert.deepStrictEqual(YAML.parse('a: !!int "3"\nb: !!bool yes\nc: !!float 1\nd: !!null x\ne: !!str null\nf: !int 3\ng: ! 1\nh: !!binary aGVsbG8=\ni: !foo {k: 1}\nj: !!set {x, y}\nk: !!str\nl: !!int'),
                {a: '3', b: 'yes', c: 1, d: 'x', e: 'null', f: 3, g: '1', h: 'aGVsbG8=', i: {k: 1}, j: {x: null, y: null}, k: '', l: null})
        })

        it('merges with <<: the keys the mapping has win, the merged ones added last first', (): void => {
            const order = (text: string): [string, unknown][] => Object.entries(YAML.parse(text).y)
            assert.deepStrictEqual(order('x: &x {a: 1, b: 2}\ny: {b: 3, <<: *x}'), [['b', 3], ['a', 1]])
            assert.deepStrictEqual(order('x: &x {a: 1, b: 2}\nz: &z {b: 9, d: 4}\ny: {<<: [*x, *z], c: 1}'), [['b', 2], ['a', 1], ['d', 4], ['c', 1]])
            assert.deepStrictEqual(order('x: &x {a: 1}\nz: &z {d: 4}\ny: {<<: *x, <<: *z}'), [['a', 1], ['d', 4]])
            assert.deepStrictEqual(order('x: &x {a: 1}\ny: {\'<<\': *x}'), [['a', 1]])
            assert.deepStrictEqual(order('y: {<<: 1}'), [['<<', 1]])
            assert.deepStrictEqual(order('y: {<<: [{a: 1}, {a: 2, b: 2}], b: 3}'), [['a', 1], ['b', 3]])
            assert.deepStrictEqual(order('y: {<<: [1, {a: 1}]}'), [['a', 1]])
        })

        it('makes keys property names as JavaScript converts them, the last of the same name winning', (): void => {
            assert.deepStrictEqual(Object.keys(YAML.parse('? {a: 1}\n: v\n? [[a, b], c]\n: w\n? 2.50\n: x\n? 0x10\n: y\n~: z\ntrue: t')), ['16', '[object Object]', 'a,b,c', '2.5', 'null', 'true'])
            assert.deepStrictEqual(Object.entries(YAML.parse('a: 1\n"a": 2\nb: 3\na: 4')), [['a', 4], ['b', 3]])
            const value: any = YAML.parse('__proto__: 1\nconstructor: 2')
            assert.strictEqual(Object.getPrototypeOf(value), Object.prototype)
            assert.deepStrictEqual(Object.keys(value), ['__proto__', 'constructor'])
            assert.strictEqual(value.__proto__, 1)
        })

        it('gives the object of the anchor for its aliases, cyclic ones included', (): void => {
            const shared: any = YAML.parse('a: &x [1]\nb: *x\nc: &y {k: 1}\nd: *y')
            assert.strictEqual(shared.a, shared.b)
            assert.strictEqual(shared.c, shared.d)
            const cyclic: any = YAML.parse('a: &a [*a]\nb: &b {self: *b}')
            assert.strictEqual(cyclic.a[0], cyclic.a)
            assert.strictEqual(cyclic.b.self, cyclic.b)
            assert.throws((): unknown => YAML.parse('a: *nope'), SyntaxError)
            assert.throws((): unknown => YAML.parse('a: &a {<<: *a}'), SyntaxError)
        })

        it('refuses aliases expanding into more than 16,777,216 nodes', (): void => {
            assert.strictEqual(YAML.parse(aliasChain(7)).l6.length, 10)
            assert.throws((): unknown => YAML.parse(aliasChain(8)), /Excessive aliasing/)
        })

        it('gives the values of the documents, an array for several, null for none', (): void => {
            assert.strictEqual(YAML.parse(''), null)
            assert.strictEqual(YAML.parse('# only a comment\n'), null)
            assert.strictEqual(YAML.parse('---\n'), null)
            assert.deepStrictEqual(YAML.parse('---\na: 1\n---\nb: 2\n'), [{a: 1}, {b: 2}])
            assert.deepStrictEqual(YAML.parseAll(''), [])
            assert.deepStrictEqual(YAML.parseAll('- 1\n- 2\n'), [[1, 2]])
            assert.deepStrictEqual(YAML.parseAll('a\n...\n# none\n...\nb\n'), ['a', 'b'])
        })

        it('reads the escapes of surrogate pairs, refuses half a pair, and reads a lone surrogate of the text as U+FFFD', (): void => {
            assert.strictEqual(YAML.parse('a: "\\ud83d\\ude00\\U0001F600"').a, '\u{1F600}\u{1F600}')
            assert.throws((): unknown => YAML.parse('a: "x\\ud83dy"'), SyntaxError)
            assert.throws((): unknown => YAML.parse('a: "\\U0000d800"'), SyntaxError)
            assert.strictEqual(YAML.parse('a: x\ud83dy').a, 'x\uFFFDy')
        })

        it('reads the bytes of UTF-8 text', (): void => {
            assert.deepStrictEqual(YAML.parse(new TextEncoder().encode('a: é')), {a: 'é'})
            assert.deepStrictEqual(YAML.parseAll(Buffer.from('a: 1\n---\nb: 2')), [{a: 1}, {b: 2}])
        })

        it('throws a SyntaxError for invalid YAML', (): void => {
            assert.throws((): unknown => YAML.parse('a:\n  b: 1\n c: 2'), SyntaxError)
            assert.throws((): unknown => YAML.parse('a: [1, 2'), SyntaxError)
            assert.throws((): unknown => YAML.parse('%YAML 1.2\n%YAML 1.2\n---\n'), SyntaxError)
        })
    })

    describe('stringify', (): void => {
        const cases: [string, () => unknown, number | string | undefined, string][] = [
        ['a mapping in block style', (): unknown => ({name: 'app', ports: [80, 443], tls: null}), 2, 'name: app\nports:\n  - 80\n  - 443\ntls: null'],
        ['the same mapping in flow style', (): unknown => ({name: 'app', ports: [80, 443], tls: null}), undefined, '{name: app,ports: [80,443],tls: null}'],
        ['strings that would be read as something else, quoted', (): unknown => ({a: 'yes', b: 'on', c: '1e3', d: '0x1F', e: '-x', f: 'a: b', g: 'a #b', h: '', i: 'é中😀', j: ' lead', k: 'tail '}), 2, 'a: "yes"\nb: "on"\nc: "1e3"\nd: "0x1F"\ne: "-x"\nf: "a: b"\ng: "a #b"\nh: ""\ni: é中😀\nj: " lead"\nk: "tail "'],
        ['control characters and line breaks, escaped', (): unknown => ({s: 'line1\nline2\ttab', z: '\u0000\u0007\u001b\u007f\u0085\u00a0\u2028'}), 2, 's: "line1\\nline2\\ttab"\nz: "\\0\\a\\e\\x7f\\N\\_\\L"'],
        ['numbers, -0, NaN and the infinities', (): unknown => ({n: [0, -0, 1.5, -2147483649, 1e21, NaN, Infinity, -Infinity]}), 2, '"n":\n  - 0\n  - -0\n  - 1.5\n  - -2147483649\n  - 1e+21\n  - .nan\n  - .inf\n  - -.inf'],
        ['nested sequences and empty collections', (): unknown => ([[1, [2, 3]], {a: [], b: {}}, [], {}]), 2, '- - 1\n  - - 2\n    - 3\n- a: []\n  b: {}\n- []\n- {}'],
        ['a string as the indentation', (): unknown => ({a: [{b: 1, c: [2]}, {d: {e: 'f'}}]}), '\t', 'a:\n\t- b: 1\n\t  c:\n\t\t  - 2\n\t- d:\n\t\t  e: f'],
        ['a value met three times: an anchor and two aliases', (): unknown => ((() => { const s = [1, 2]; return {first: s, second: s, third: s} })()), 2, 'first:\n  &first\n  - 1\n  - 2\nsecond:\n  *first\nthird:\n  *first'],
        ['a cyclic object: the root anchor', (): unknown => ((() => { const o: any = {k: 1}; o.self = o; return o })()), 2, '&root\nk: 1\nself:\n  *root'],
        ['a cyclic array in flow style', (): unknown => ((() => { const a: any[] = [1]; a.push(a); return [a, a] })()), undefined, '[&item0 [1,*item0],*item0]'],
        ['anchor names from property names, generated when unsafe', (): unknown => ((() => { const v = {x: 1}; return {'my key': v, other: v, value: [v], root: {r: 1}, rootAgain: null} })()), 2, 'my key:\n  &value0\n  x: 1\nother:\n  *value0\nvalue:\n  - *value0\nroot:\n  r: 1\nrootAgain: null'],
        ['undefined, functions and symbols left out', (): unknown => ({u: undefined, f: () => 1, s: Symbol('x'), arr: [undefined, 1, () => 2]}), 2, 'arr:\n  - 1'],
        ['boxed primitives, Date and Map', (): unknown => ({boxed: new Number(5), str: new String('true'), bool: new Boolean(false), date: new Date(0), map: new Map([[1, 2]])}), 2, 'boxed: 5\nstr: "true"\nbool: false\ndate: {}\nmap: {}'],
        ['a plain string', (): unknown => ('plain'), undefined, 'plain'],
        ['a string that reads as a number, quoted', (): unknown => ('123'), undefined, '"123"'],
        ['null', (): unknown => (null), 2, 'null'],
        ['an empty array', (): unknown => ([]), 2, '[]'],
        ['an empty object', (): unknown => ({}), 2, '{}']
        ]
        for (const [title, value, space, expected] of cases) {
            it(`writes ${title}`, (): void => {
                assert.strictEqual(YAML.stringify(value(), null, space), expected)
            })
        }

        it('gives undefined for a value without YAML form, and refuses a replacer and bigint values', (): void => {
            assert.strictEqual(YAML.stringify(undefined), undefined)
            assert.strictEqual(YAML.stringify((): number => 1), undefined)
            assert.throws((): unknown => YAML.stringify({a: 1}, ((key: string, value: unknown): unknown => value) as any), TypeError)
            assert.throws((): unknown => YAML.stringify({a: 1n}), TypeError)
        })

        it('writes text read back as the same value, in block and in flow style', (): void => {
            const random: () => number = seededRandom(20261227)
            const pick = <T>(values: T[]): T => values[Math.floor(random() * values.length)]
            const strings: string[] = ['', 'a', 'yes', 'No', 'null', '~', '1', '-1', '0x1F', '1e3', '.inf', 'a: b', 'a #b', '- x', '---', '...', ' x', 'x ', 'é中😀', 'a\nb', '\t', '"', '\'', '\\', '\u0085', '\u2028', 'value0', 'item1']
            const generate = (depth: number, pool: object[]): unknown => {
                const roll: number = random()
                if (depth > 3 || roll < 0.4) return pick<() => unknown>([(): unknown => pick(strings), (): unknown => pick([0, -0, 1, -2.5, 1e21, NaN, Infinity, -Infinity]), (): unknown => random() < 0.5, (): unknown => null, (): unknown => pool.length ? pick(pool) : 1])()
                if (roll < 0.7) {
                    const array: unknown[] = []
                    pool.push(array)
                    for (let index: number = Math.floor(random() * 4); index > 0; index--) array.push(generate(depth + 1, pool))
                    return array
                }
                const object: Record<string, unknown> = {}
                pool.push(object)
                for (let index: number = Math.floor(random() * 4); index > 0; index--) object[pick(strings)] = generate(depth + 1, pool)
                return object
            }
            for (let round: number = 0; round < 2000; round++) {
                const value: unknown = generate(0, [])
                assert.deepStrictEqual(YAML.parse(YAML.stringify(value, null, 2)!), value)
                assert.deepStrictEqual(YAML.parse(YAML.stringify(value)!), value)
            }
        })
    })
})
