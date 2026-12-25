import {describe, it} from 'node:test'
import assert from 'node:assert'
import {Readable} from 'node:stream'
import JSON5ref from 'json5'
import json5util from 'json5/lib/util.js'
import {JSON5} from '../lib/helpers/JSON5.js'
import {JSONC} from '../lib/helpers/JSONC.js'
import {JSONL, type JSONLParser} from '../lib/helpers/JSONL.js'
import {isIdentifierPart, isIdentifierStart} from '../lib/helpers/internal/JSONText.js'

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

const random: () => number = seededRandom(20261225)

const pick = <T>(values: T[]): T => values[Math.floor(random() * values.length)]

const integer = (max: number): number => Math.floor(random() * max)

const char = (codePoint: number): string => String.fromCodePoint(codePoint)

//The characters written by code point: the sources stay ASCII
const NBSP: string = char(0xA0)
const BOM: string = char(0xFEFF)
const LS: string = char(0x2028)
const PS: string = char(0x2029)
const ZWNJ: string = char(0x200C)
const ZWJ: string = char(0x200D)
const E_ACUTE: string = char(0xE9)
const HAN: string = char(0x4E2D)
const EMOJI: string = char(0x1F600)
const MATH_A: string = char(0x1D468)
const LONE_HIGH: string = String.fromCharCode(0xD83D)
const LONE_LOW: string = String.fromCharCode(0xDE00)
//Letters of Unicode 11 (Georgian Mtavruli, Armenian), unknown to json5
const MTAVRULI: string = char(0x1C90)
const ARMENIAN: string = char(0x560)

/**
 * The value, or the error (its name, its message, its line and column), of a function
 * @param fn
 */
function outcomeOf(fn: () => unknown): { value?: unknown, error?: string } {
    try {
        return {value: fn()}
    } catch (error) {
        const failure: Error & { lineNumber?: number, columnNumber?: number } = error as Error
        return {error: `${failure.name}: ${failure.message} (${failure.lineNumber}:${failure.columnNumber})`}
    }
}

/**
 * Call json5 without its warning about the line and paragraph separators in strings
 * @param fn
 */
function quietly<T>(fn: () => T): T {
    const warn: typeof console.warn = console.warn
    console.warn = (): void => undefined
    try {
        return fn()
    } finally {
        console.warn = warn
    }
}

const referenceParse = (text: string, reviver?: (this: any, key: string, value: any) => any): unknown => quietly((): unknown => JSON5ref.parse(text, reviver))

/**
 * The white space and the comments of JSON5
 */
const SPACES: string[] = [' ', '  ', '\t', '\n', '\r\n', '\r', '\v', '\f', NBSP, BOM, LS, PS, char(0x3000), char(0x1680), char(0x2000), char(0x205F),
    '//c\n', '// x\r\n', `//${EMOJI}${LS}`, `// ${PS}`, '/* c */', '/**/', '/***/', '/* * / ** */', '/*\n * a\r\n */', `/*${EMOJI}*/`]

const space = (): string => random() < 0.5 ? '' : pick(SPACES) + (random() < 0.2 ? pick(SPACES) : '')

/**
 * Identifiers: ASCII, letters of each category (Ll, Lo, Lm, Lt, Nl, out of the BMP), marks, digits and connectors
 * after the first character, words of the literals
 */
const IDENTIFIERS: string[] = ['a', 'abc', '$', '_', '$x_1', 'A0', `caf${E_ACUTE}`, HAN + HAN, MATH_A, `x${char(0x301)}`, `x${char(0x663)}`,
    `a${char(0x203F)}b`, `a${ZWNJ}b`, `a${ZWJ}`, char(0x2B0), char(0x1C5), char(0x216B), `${char(0x3B1)}${char(0x3B2)}`, 'null', 'true',
    'Infinity', 'NaN', '__proto__', 'constructor']

/**
 * The digits of a number, without a leading zero
 */
const digits = (): string => String(integer(10) ? integer(100000) : integer(10))

/**
 * A number of JSON5: the forms of the specification, a sign or not
 */
function numberText(): string {
    const sign: string = pick(['', '', '-', '+'])
    const exponent = (): string => random() < 0.5 ? '' : `${pick(['e', 'E'])}${pick(['', '+', '-'])}${integer(400)}`
    switch (integer(9)) {
        case 0:
            return sign + digits()
        case 1:
            return `${sign}0`
        case 2: {
            const hex: string = integer(0x1000000).toString(16)
            return `${sign}${pick(['0x', '0X'])}${random() < 0.5 ? hex : hex.toUpperCase()}`
        }
        case 3:
            return `${sign}.${integer(100000)}${exponent()}`
        case 4:
            return `${sign}${digits()}.${exponent()}`
        case 5:
            return `${sign}${digits()}.${integer(1000000)}${exponent()}`
        case 6:
            return sign + pick(['Infinity', 'NaN'])
        case 7:
            return sign + digits() + exponent()
        default:
            return sign + pick(['0.0', '0e0', '0.5', '.0', '0.', '1e400', `0x${'F'.repeat(20)}`, '9007199254740993', '5e-324', '0.1e-400', '0E+0'])
    }
}

/**
 * The parts of a string of JSON5: characters (a quote added by stringText), escapes, line continuations
 */
const STRING_CHARACTERS: string[] = ['a', 'Z', ' ', '7', '\t', '\0', '\x01', '\x7f', NBSP, E_ACUTE, HAN, EMOJI, MATH_A, LONE_HIGH, LONE_LOW, BOM, LS, PS, '/', '*', '{',
    ']', ':', ',']
const STRING_ESCAPES: string[] = ["\\'", '\\"', '\\\\', '\\/', '\\b', '\\f', '\\n', '\\r', '\\t', '\\v', '\\0', '\\x41', '\\xe9', '\\u00e9',
    '\\u4E2D', '\\uD83D\\uDE00', '\\uD800', '\\udc00', '\\a', '\\q', `\\${E_ACUTE}`, `\\${EMOJI}`, '\\\n', '\\\r\n', '\\\r', `\\${LS}`, `\\${PS}`]

/**
 * A string of JSON5, in single or double quotes
 */
function stringText(): string {
    const quote: string = pick(['"', "'"])
    let text: string = quote
    for (let index: number = integer(8); index > 0; index--) {
        switch (integer(3)) {
            case 0:
                text += quote === '"' ? "'" : '"'
                break
            case 1:
                text += pick(STRING_ESCAPES)
                break
            default:
                text += pick(STRING_CHARACTERS)
        }
    }
    return text + quote
}

/**
 * A property name of JSON5: a string, an identifier, an identifier with characters written as escapes
 */
function keyText(): string {
    switch (integer(4)) {
        case 0:
            return stringText()
        case 1:
            return Array.from(pick(IDENTIFIERS)).map((c: string): string => random() < 0.4 && c.length === 1 ? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}` : c).join('')
        default:
            return pick(IDENTIFIERS)
    }
}

/**
 * A value of JSON5, written with white space, comments and trailing commas
 * @param depth
 */
function valueText(depth: number): string {
    switch (integer(depth > 3 ? 4 : 6)) {
        case 0:
            return pick(['null', 'true', 'false'])
        case 1:
        case 2:
            return numberText()
        case 3:
            return stringText()
        case 4: {
            const elements: string[] = []
            for (let index: number = integer(5); index > 0; index--) elements.push(space() + valueText(depth + 1) + space())
            return `[${elements.join(',')}${elements.length && random() < 0.4 ? `,${space()}` : space()}]`
        }
        default: {
            const members: string[] = []
            for (let index: number = integer(5); index > 0; index--) members.push(`${space()}${keyText()}${space()}:${space()}${valueText(depth + 1)}${space()}`)
            return `{${members.join(',')}${members.length && random() < 0.4 ? `,${space()}` : space()}}`
        }
    }
}

const documentText = (): string => space() + valueText(0) + space()

/**
 * The characters inserted by the mutations: punctuation, the starts of the tokens, line ends, white space and
 * characters out of the BMP
 */
const MUTATIONS: string[] = ['{', '}', '[', ']', ':', ',', '"', "'", '\\', '/', '*', '\n', '\r', '\r\n', ' ', '0', '1', '.', 'e', 'x', 'X', '+', '-', 'a', 'u',
    'I', 'N', 'n', 't', '$', LS, BOM, NBSP, EMOJI, MATH_A, '\0', ZWNJ, MTAVRULI, char(0x301), '\v']

/**
 * A text with one character deleted (a code unit: it may split a surrogate pair), inserted or replaced
 * @param text
 * @param characters
 */
function mutate(text: string, characters: string[]): string {
    const index: number = integer(text.length + 1)
    switch (integer(3)) {
        case 0:
            return text.slice(0, index) + text.slice(index + 1)
        case 1:
            return text.slice(0, index) + pick(characters) + text.slice(index)
        default:
            return text.slice(0, index) + pick(characters) + text.slice(index + 1)
    }
}

/**
 * A reviver using its holder, removing properties and changing values
 * @param key
 * @param value
 */
function reviver(this: any, key: string, value: any): any {
    if (key === 'a' || key === '1') return undefined
    if (typeof value === 'number') return value * 2
    if (typeof value === 'string' && Array.isArray(this)) return `${value}!`
    return value
}

/**
 * The characters of the strings written: quotes, escapes, control characters, `\0` before a digit, the separators,
 * surrogates alone and in pairs
 */
const CHARACTERS: string[] = ['a', 'b', 'Z', '0', '7', ' ', "'", "'", '"', '"', '\\', '/', '\b', '\f', '\n', '\r', '\t', '\v', '\0', '\x01', '\x1f', '\x7f', NBSP, E_ACUTE,
    HAN, LS, PS, BOM, EMOJI, LONE_HIGH, LONE_LOW, '$', '{', '*']

const randomString = (): string => Array.from({length: integer(9)}, (): string => pick(CHARACTERS)).join('')

/**
 * The property names written: identifiers and the names json5 quotes (not identifiers, letters it does not know, a
 * character out of the BMP after the first)
 */
const KEYS: string[] = [...IDENTIFIERS, '', 'a b', 'a-b', '1a', '0', '10', '-1', "it's", 'say "x"', 'a\nb', 'tab\t', `${BOM}x`, `x${BOM}`, MTAVRULI, ARMENIAN,
    `a${MATH_A}`, MATH_A + MATH_A, `${MATH_A}x`, `${MATH_A}-`, `${MATH_A} `, `${EMOJI}a`, LONE_HIGH, `${LONE_LOW}a`, 'drop', `a${LS}`]

const NUMBERS: number[] = [0, -0, 1, -1, 0.5, -0.5, 1e21, 1e-7, 123456789, 2 ** 53, -(2 ** 53), Number.MAX_VALUE, Number.MIN_VALUE, NaN, Infinity, -Infinity, 0.1 + 0.2]

/**
 * The values without a JSON5 form or with one of their own
 */
class Point {
    public x: number = 1

    public y: number = 2
}
const EXOTICS: (() => any)[] = [
    (): undefined => undefined,
    (): () => number => (): number => 1,
    (): symbol => Symbol('s'),
    (): bigint => 10n,
    (): Date => new Date(integer(2e12)),
    (): Number => new Number(-0),
    (): String => new String(randomString()),
    (): Boolean => new Boolean(false),
    (): object => ({toJSON5: (key: string): string => `json5:${key}`, toJSON: (): string => 'json'}),
    (): object => ({toJSON: (key: string): unknown => [key]}),
    (): Map<number, number> => new Map([[1, 2]]),
    (): unknown[] => new Array(3),
    (): object => Object.assign(Object.create(null), {p: 1}),
    (): Point => new Point(),
    (): unknown[] => [undefined, (): number => 1, Symbol('e')],
    (): object => ({u: undefined, f: (): number => 1, s: Symbol('p'), n: 1})
]

/**
 * A value to write: every kind of value, nested
 * @param depth
 * @param exotic Whether values without a JSON form (and with their own) are in
 */
function randomValue(depth: number, exotic: boolean): any {
    switch (integer(depth > 3 ? 5 : 7)) {
        case 0:
            return pick([null, true, false])
        case 1:
            return random() < 0.5 ? pick(NUMBERS) : (random() - 0.5) * 10 ** integer(30)
        case 2:
        case 3:
            return randomString()
        case 4:
            return exotic ? pick(EXOTICS)() : randomString()
        case 5:
            return Array.from({length: integer(5)}, (): any => randomValue(depth + 1, exotic))
        default: {
            const object: Record<string, any> = {}
            for (let index: number = integer(5); index > 0; index--) {
                //An own property, __proto__ included
                Object.defineProperty(object, random() < 0.8 ? pick(KEYS) : randomString(), {value: randomValue(depth + 1, exotic), writable: true, enumerable: true, configurable: true})
            }
            return object
        }
    }
}

const SPACINGS: any[] = [undefined, 0, 1, 2, 4, 10, 11, 2.7, -3, NaN, '', '\t', '  ', 'abcdefghijkl', new Number(3), new String('--')]

const QUOTES: ('"' | "'" | undefined)[] = [undefined, undefined, '"', "'"]

/**
 * A replacer using its holder, removing properties and changing values
 * @param key
 * @param value
 */
function replacerFunction(this: any, key: string, value: any): any {
    if (key === 'drop') return undefined
    if (typeof value === 'number' && value > 1000) return String(value)
    if (Array.isArray(this) && key === '0') return {first: value}
    return value
}

const REPLACERS: any[] = [undefined, null, replacerFunction, ['a', 'b', 0, new String('$'), new Number(10), 'a', {}, '_'], []]

describe('JSON5', (): void => {

    it('parses the examples of the specification as json5', (): void => {
        const examples: string[] = [
            `// JSON5 example\n{\n  // comments\n  unquoted: 'and you can quote me on that',\n  singleQuotes: 'I can use "double quotes" here',\n  lineBreaks: "Look, Mom! \\\nNo \\\\n's!",\n  hexadecimal: 0xdecaf,\n  leadingDecimalPoint: .8675309, andTrailing: 8675309.,\n  positiveSign: +1,\n  trailingComma: 'in objects', andIn: ['arrays',],\n  "backwardsCompatible": "with JSON",\n}`,
            `{\n  image: {\n    width: 800, height: 600, 'aspect-ratio': '16:9',\n    thumbnail: 'http://www.example.com/image/481989943', ids: [116, 943, 234, 38793,],\n  },\n}`,
            `["I can use 'single quotes' here", 'Look, Mom! \\\r\nNo \\\\n\\'s!', "\\A\\C\\/\\D\\C", '\\u00C5', '\\x41']`,
            '[123, 1.5e3, -1.5e-3, 0xC8, 0x0, -0x0, .5, +.5, -.5, 5., +5., Infinity, -Infinity, +Infinity, NaN, -NaN, +1, -0, 1e400, -1e400]',
            `{unquoted: 1, 'single quotes': 2, "double quotes": 3, ${char(0x3086)}: 4, \\u00C5ngstr\\u00F6m: 5, $_: 6, _$: 7, a\\u0062c: 8, ${MATH_A}x: 9, }`,
            `/* a comment */ [1 /* inside */, 2 // to the end\n, 3]${LS}// last`,
            `${BOM}${NBSP}\v\f${char(0x3000)} {} ${PS}`,
            '{a: 1, b: 2, a: 3}',
            '{__proto__: {x: 1}, "constructor": 2}',
            '[[], {}, [[]], {a: {}}, [{}, []]]',
            '"\\0"', "'\\x00\\x7f\\xff'", '"\\uD83D\\uDE00\\uD800"', 'null', 'true', 'false', '0', '"str"',
            `'${LS}${PS}'`
        ]
        for (const example of examples) {
            const outcome: { value?: unknown, error?: string } = outcomeOf((): unknown => JSON5.parse(example))
            assert.deepStrictEqual(outcome, outcomeOf((): unknown => referenceParse(example)), example)
            assert.strictEqual(outcome.error, undefined, example)
        }
        assert.deepStrictEqual(JSON5.parse('[0xdecaf, .5, 5., +1, -0, -0x0, Infinity, -Infinity]'), [0xdecaf, 0.5, 5, 1, -0, -0, Infinity, -Infinity])
        assert.ok(Number.isNaN(JSON5.parse('-NaN')))
        assert.strictEqual(JSON5.parse('"a\\\nb\\\r\nc\\\rd"'), 'abcd')
        assert.deepStrictEqual(Object.keys(JSON5.parse('{a: 1, b: 2, a: 3}')), ['a', 'b'])
    })

    it('rounds the hexadecimal numbers above 2^53 exactly, as their literals', (): void => {
        //JavaScriptCore (Bun) rounds Number('0x…') of more than 13 digits inexactly
        assert.deepStrictEqual(JSON5.parse('[0xd7B0F5bd5E79bBEE, -0x7BbdffED17F1cdCFccc7, +0X1FFFFFFFFFFFFF, 0x20000000000001, 0xFFFFFFFFFFFFFFFFFFFF]'),
            [0xd7B0F5bd5E79bBEEn, -0x7BbdffED17F1cdCFccc7n, 0x1FFFFFFFFFFFFFn, 0x20000000000001n, 0xFFFFFFFFFFFFFFFFFFFFn].map(Number))
    })

    it('defines __proto__ as an own property', (): void => {
        const value: any = JSON5.parse('{__proto__: {polluted: true}, "a": 1}')
        assert.strictEqual(Object.getPrototypeOf(value), Object.prototype)
        assert.ok(Object.hasOwn(value, '__proto__'))
        assert.deepStrictEqual(value.__proto__, {polluted: true})
        assert.strictEqual(({} as any).polluted, undefined)
    })

    it('throws the errors of json5', (): void => {
        const invalid: string[] = ['', ' ', '// only a comment', '/* open', '/', '/x', '[', '{', '{a', '{a:', '{a:1', '{a:1,', '[1', '[1,', '[1 2]', '{a 1}', '{,}', '[,]', '[1,,]',
            '{1: 2}', '{a-b: 1}', '{"a" 1}', '{a: b}', '01', '00', '0x', '0xg', '1e', '1e+', '.', '.e1', '+', '-', '- 1', '+-1', '1.2.3', 'nul', 'tru', 'fals', 'Infinit', 'NaNa',
            'undefined', '"abc', "'abc", '"a\nb"', '"a\rb"', '"\\01"', '"\\1"', '"\\9"', '"\\x4"', '"\\u12"', '"\\u12G4"', '{\\u0030: 1}', '{a\\u002D: 1}', '{\\x41: 1}', '{\\u00: 1}',
            '[1] [2]', '1 2', '{} x', '[1]]', '{a: 1}}', `{${MTAVRULI}: 1}`, `{a${ARMENIAN}: 1}`, `[${EMOJI}]`, `[1,\r\n${EMOJI}]`, `\n\n  ${EMOJI}`, `"${LONE_HIGH}\n"`,
            `{${LONE_LOW}: 1}`, '{"a": 1\r\n "b": 2}', '\x00', '[\t\x1f]', `[${char(0x180E)}]`, `[${char(0x200B)}1]`, '"\\', "'\\", '[/', '[//', '[/*', '[/* *', '{a\\']
        for (const text of invalid) {
            const outcome: { value?: unknown, error?: string } = outcomeOf((): unknown => JSON5.parse(text))
            assert.deepStrictEqual(outcome, outcomeOf((): unknown => referenceParse(text)), JSON.stringify(text))
            assert.match(outcome.error ?? '', /^SyntaxError: JSON5: invalid (character|end of input|identifier character)/, JSON.stringify(text))
        }
        const error: any = outcomeOf((): unknown => JSON5.parse('{\n  a: 1,\n  b: x\n}'))
        assert.strictEqual(error.error, "SyntaxError: JSON5: invalid character 'x' at 3:6 (3:6)")
    })

    it('parses a generated corpus of JSON5 texts as json5', (): void => {
        let valid: number = 0
        for (let run: number = 0; run < 4000; run++) {
            const text: string = documentText()
            const outcome: { value?: unknown, error?: string } = outcomeOf((): unknown => JSON5.parse(text))
            assert.deepStrictEqual(outcome, outcomeOf((): unknown => referenceParse(text)), JSON.stringify(text))
            if (outcome.error === undefined) {
                valid++
                assert.deepStrictEqual(outcomeOf((): unknown => JSON5.parse(text, reviver)), outcomeOf((): unknown => referenceParse(text, reviver)), JSON.stringify(text))
            }
        }
        //The invalid ones: a \0 escape before a digit
        assert.ok(valid > 3600, `${valid} valid texts`)
    })

    it('throws the errors of json5 on mutated texts', (): void => {
        let invalid: number = 0
        for (let run: number = 0; run < 3000; run++) {
            let text: string = documentText()
            for (let mutation: number = 1 + integer(2); mutation > 0; mutation--) text = mutate(text, MUTATIONS)
            const outcome: { value?: unknown, error?: string } = outcomeOf((): unknown => JSON5.parse(text))
            assert.deepStrictEqual(outcome, outcomeOf((): unknown => referenceParse(text)), JSON.stringify(text))
            if (outcome.error !== undefined) invalid++
        }
        assert.ok(invalid > 1500, `${invalid} invalid texts`)
    })

    it('reads the identifiers as json5 does, at every code point', (): void => {
        for (let codePoint: number = 0; codePoint <= 0x10FFFF; codePoint++) {
            const c: string = char(codePoint)
            if (isIdentifierStart(codePoint) !== json5util.isIdStartChar(c)) assert.fail(`start U+${codePoint.toString(16)}`)
            if (isIdentifierPart(codePoint) !== json5util.isIdContinueChar(c)) assert.fail(`part U+${codePoint.toString(16)}`)
        }
        //The names of each code point written, a plane at a time
        for (let plane: number = 0; plane <= 0x10; plane++) {
            const names: Record<string, number> = {}
            for (let codePoint: number = plane * 0x10000; codePoint < (plane + 1) * 0x10000; codePoint++) names[char(codePoint)] = 1
            assert.strictEqual(JSON5.stringify(names), JSON5ref.stringify(names), `plane ${plane}`)
        }
        //The names parsed, around the bounds of the ranges and at random code points
        const codePoints: Set<number> = new Set()
        for (let codePoint: number = 1; codePoint <= 0x10FFFF; codePoint++) {
            if (isIdentifierPart(codePoint) !== isIdentifierPart(codePoint - 1) || isIdentifierStart(codePoint) !== isIdentifierStart(codePoint - 1)) {
                codePoints.add(codePoint - 1).add(codePoint)
            }
        }
        for (let index: number = 0; index < 3000; index++) codePoints.add(integer(0x110000))
        for (const codePoint of codePoints) {
            const c: string = char(codePoint)
            const escaped: string = codePoint <= 0xFFFF ? `\\u${codePoint.toString(16).padStart(4, '0')}` : c
            for (const text of [`{${c}:1}`, `{a${c}:1}`, `{${escaped}:1}`, `{a${escaped}b:1}`]) {
                assert.deepStrictEqual(outcomeOf((): unknown => JSON5.parse(text)), outcomeOf((): unknown => referenceParse(text)), JSON.stringify(text))
            }
        }
    })

    it('stringifies as json5', (): void => {
        for (let run: number = 0; run < 2500; run++) {
            const value: any = randomValue(0, true)
            for (let combination: number = 0; combination < 4; combination++) {
                const spacing: any = pick(SPACINGS)
                const quote: '"' | "'" | undefined = pick(QUOTES)
                const replacer: any = pick(REPLACERS)
                const expected: { value?: any, error?: string } = outcomeOf((): unknown => quote ? JSON5ref.stringify(value, {replacer: replacer, space: spacing, quote: quote}) : (JSON5ref.stringify as any)(value, replacer, spacing))
                const outcome: { value?: any, error?: string } = outcomeOf((): unknown => JSON5.stringify(value, replacer, spacing, quote ? {quote: quote} : undefined))
                assert.deepStrictEqual(outcome, expected)
                if (typeof outcome.value === 'string') assert.deepStrictEqual(outcomeOf((): unknown => JSON5.parse(outcome.value)), outcomeOf((): unknown => referenceParse(expected.value)), outcome.value)
            }
        }
    })

    it('chooses the quotes as json5', (): void => {
        assert.strictEqual(JSON5.stringify('a'), "'a'")
        assert.strictEqual(JSON5.stringify("it's"), `"it's"`)
        assert.strictEqual(JSON5.stringify(`'"`), `'\\'"'`)
        assert.strictEqual(JSON5.stringify(`''"`), `"''\\""`)
        assert.strictEqual(JSON5.stringify("it's", null, 0, {quote: "'"}), "'it\\'s'")
        assert.strictEqual(JSON5.stringify({'a b': 'c'}, null, 0, {quote: '"'}), '{"a b":"c"}')
        assert.strictEqual(JSON5.stringify('\0' + '1\0a'), "'\\x001\\0a'")
        assert.strictEqual(JSON5.stringify(`${LS}${PS}`), `'\\u2028\\u2029'`)
        assert.strictEqual(JSON5.stringify([-0, NaN, -Infinity, 10n, undefined]), '[0,NaN,-Infinity,null,null]')
        assert.strictEqual(JSON5.stringify(undefined), undefined)
        assert.strictEqual(JSON5.stringify((): number => 1), undefined)
    })

    it('throws on circular structures as json5', (): void => {
        const object: any = {a: [1]}
        object.a.push(object)
        assert.deepStrictEqual(outcomeOf((): unknown => JSON5.stringify(object)), outcomeOf((): unknown => JSON5ref.stringify(object)))
        assert.throws((): unknown => JSON5.stringify(object), {name: 'TypeError', message: 'Converting circular structure to JSON5'})
        const shared: object = {x: 1}
        assert.strictEqual(JSON5.stringify([shared, shared]), '[{x:1},{x:1}]')
    })

    it('parses deep nestings without recursion', (): void => {
        const depth: number = 100000
        let value: any = JSON5.parse('['.repeat(depth) + ']'.repeat(depth))
        let levels: number = 1
        while (value.length) {
            value = value[0]
            levels++
        }
        assert.strictEqual(levels, depth)
    })
})

/**
 * A value of JSON: strings holding the comment and comma marks, numbers JSON writes with an exponent
 * @param depth
 */
function jsonValue(depth: number): any {
    switch (integer(depth > 3 ? 4 : 6)) {
        case 0:
            return pick([null, true, false])
        case 1:
            return pick([0, -1, 1.5, 0.1, 1e21, 5e-324, 1.7976931348623157e308, -2.5e-7, 123456789012]) * (random() < 0.5 ? 1 : -1)
        case 2:
            return pick(['//', '/*', '*/', ',]', ',}', '/* c */', '// c\n', '"', '\\', '\n', LS, EMOJI, LONE_HIGH, '']) + randomString()
        case 3:
            return randomString()
        case 4:
            return Array.from({length: integer(5)}, (): any => jsonValue(depth + 1))
        default: {
            const object: Record<string, any> = {}
            for (let index: number = integer(5); index > 0; index--) object[pick(['a', 'b', '1', '__proto__', '//', '/*x*/', ',]', '', 'drop'])] = jsonValue(depth + 1)
            return object
        }
    }
}

const JSONC_SPACES: string[] = [' ', '\n', '\r\n', '\t', '//c\n', '// , ] } /* "\r', '/* c */', '/**/', '/* // */', '/*\n*/', '/* , ] */', `/*${EMOJI}*/`]

const jsoncSpace = (): string => random() < 0.5 ? '' : pick(JSONC_SPACES)

/**
 * A JSONC text of a value: comments and white space between its tokens, trailing commas
 * @param value
 */
function jsoncText(value: any): string {
    if (Array.isArray(value)) {
        const elements: string[] = value.map((element: any): string => jsoncSpace() + jsoncText(element) + jsoncSpace())
        return `[${elements.join(',')}${elements.length && random() < 0.5 ? `,${jsoncSpace()}` : jsoncSpace()}]`
    }
    if (value !== null && typeof value === 'object') {
        const members: string[] = Object.keys(value).map((key: string): string => `${jsoncSpace()}${JSON.stringify(key)}${jsoncSpace()}:${jsoncSpace()}${jsoncText(value[key])}${jsoncSpace()}`)
        return `{${members.join(',')}${members.length && random() < 0.5 ? `,${jsoncSpace()}` : jsoncSpace()}}`
    }
    return JSON.stringify(value)
}

/**
 * The value of a JSONC text by another way: the comments replaced by a space, the trailing commas removed, the result
 * parsed by JSON.parse
 * @param text
 */
function jsoncOracle(text: string): unknown {
    //A leading BOM is skipped, as TypeScript skips it in a tsconfig.json
    if (text.startsWith(BOM)) text = text.slice(1)
    let plain: string = ''
    for (let index: number = 0; index < text.length;) {
        const c: string = text[index]
        if (c === '"') {
            let end: number = index + 1
            while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1
            plain += text.slice(index, end + 1)
            index = end + 1
        } else if (text.startsWith('//', index)) {
            index += 2
            while (index < text.length && text[index] !== '\n' && text[index] !== '\r') index++
            plain += ' '
        } else if (text.startsWith('/*', index)) {
            const end: number = text.indexOf('*/', index + 2)
            if (end < 0) throw new SyntaxError('An open comment')
            plain += ' '
            index = end + 2
        } else {
            plain += c
            index++
        }
    }
    let json: string = ''
    let last: string = ''
    for (let index: number = 0; index < plain.length;) {
        const c: string = plain[index]
        if (c === '"') {
            let end: number = index + 1
            while (end < plain.length && plain[end] !== '"') end += plain[end] === '\\' ? 2 : 1
            json += plain.slice(index, end + 1)
            last = '"'
            index = end + 1
            continue
        }
        if (c === ',' && !'[{,:'.includes(last)) {
            let next: number = index + 1
            while (' \t\n\r'.includes(plain[next] ?? 'x')) next++
            if (plain[next] === ']' || plain[next] === '}') {
                index++
                continue
            }
        }
        if (!' \t\n\r'.includes(c)) last = c
        json += c
        index++
    }
    return JSON.parse(json)
}

/**
 * The value of a function, or whether it threw
 * @param fn
 */
function acceptance(fn: () => unknown): { value?: unknown, threw?: boolean } {
    try {
        return {value: fn()}
    } catch {
        return {threw: true}
    }
}

describe('JSONC', (): void => {

    it('parses JSON as JSON.parse', (): void => {
        for (let run: number = 0; run < 1500; run++) {
            const value: any = jsonValue(0)
            const text: string = JSON.stringify(value, null, pick([undefined, 2, '\t']))
            assert.deepStrictEqual(JSONC.parse(text), JSON.parse(text), text)
            assert.deepStrictEqual(JSONC.parse(text, reviver), JSON.parse(text, reviver), text)
        }
    })

    it('parses JSON with comments and trailing commas as JSON.parse the JSON', (): void => {
        for (let run: number = 0; run < 3000; run++) {
            const value: any = jsonValue(0)
            const text: string = jsoncSpace() + jsoncText(value) + jsoncSpace()
            const json: string = JSON.stringify(value)
            assert.deepStrictEqual(JSONC.parse(text), JSON.parse(json), text)
            assert.deepStrictEqual(JSONC.parse(text, reviver), JSON.parse(json, reviver), text)
            assert.deepStrictEqual(acceptance((): unknown => JSONC.parse(text)), acceptance((): unknown => jsoncOracle(text)), text)
        }
    })

    it('accepts and rejects mutated texts as JSON.parse without the comments and trailing commas', (): void => {
        const characters: string[] = ['/', '*', ',', ']', '}', '[', '{', '"', ':', '\n', '\r', ' ', '0', '1', '-', '.', 'e', 'E', '+', '\\', 'u', 't', 'n', "'", 'a', BOM, '\v', NBSP, LS,
            EMOJI, '\x01']
        let rejected: number = 0
        for (let run: number = 0; run < 5000; run++) {
            let text: string = jsoncSpace() + jsoncText(jsonValue(0)) + jsoncSpace()
            for (let mutation: number = 1 + integer(2); mutation > 0; mutation--) text = mutate(text, characters)
            const outcome: { value?: unknown, threw?: boolean } = acceptance((): unknown => JSONC.parse(text))
            assert.deepStrictEqual(outcome, acceptance((): unknown => jsoncOracle(text)), JSON.stringify(text))
            if (outcome.threw) {
                rejected++
                assert.throws((): unknown => JSONC.parse(text), (error: any): boolean => /^JSONC: invalid (character '.+'|end of input) at \d+:\d+$/s.test(error.message) && error.lineNumber > 0 && error instanceof SyntaxError)
            }
        }
        assert.ok(rejected > 2000, `${rejected} rejected texts`)
    })

    it('skips a leading BOM, as TypeScript in a tsconfig.json', (): void => {
        assert.deepStrictEqual(JSONC.parse(`${BOM}{"compilerOptions": {"strict": true,},}`), {compilerOptions: {strict: true}})
    })

    it('rejects the syntax of JSON5', (): void => {
        const json5Only: string[] = ['{a: 1}', "{'a': 1}", "'x'", '0x10', '+1', '.5', '5.', 'Infinity', '-Infinity', 'NaN', '"\\x41"', '"\\v"', "\"\\'\"", '"a\\\nb"', '"\\0"',
            '"\\a"', '[1,,]', '[,]', '{,}', '\v1', '\f1', `${NBSP}1`, `${BOM}${BOM}1`, `1${BOM}`, `${LS}1`, `// x${LS}1`, '01', '-01', '1.e3', '"\t"', '{$a: 1}']
        for (const text of json5Only) {
            assert.throws((): unknown => JSONC.parse(text), (error: any): boolean => error instanceof SyntaxError && error.message.startsWith('JSONC: '), JSON.stringify(text))
            if (!['[1,,]', '[,]', '{,}', '01', '-01'].includes(text)) assert.doesNotThrow((): unknown => quietly((): unknown => JSON5.parse(text)), text)
        }
    })

    it('names the position of the errors', (): void => {
        const errors: [string, string][] = [
            ['{"a": 1,, }', "JSONC: invalid character ',' at 1:9"],
            ['[1, 2', 'JSONC: invalid end of input at 1:6'],
            ['/* open', 'JSONC: invalid end of input at 1:8'],
            ['{\n  "a": tru\n}', "JSONC: invalid character '\\n' at 3:0"],
            ['{\r\n  "a": 1\r\n  "b": 2\r\n}', `JSONC: invalid character '\\"' at 3:3`],
            [`["${EMOJI}", x]`, "JSONC: invalid character 'x' at 1:8"],
            ["{'a': 1}", "JSONC: invalid character '\\'' at 1:2"],
            ['"\\x41"', "JSONC: invalid character 'x' at 1:3"],
            ['"a\tb"', "JSONC: invalid character '\\t' at 1:3"],
            ['[1] // done\n2', "JSONC: invalid character '2' at 2:1"]
        ]
        for (const [text, message] of errors) {
            assert.throws((): unknown => JSONC.parse(text), (error: any): boolean => {
                assert.strictEqual(error.message, message)
                assert.strictEqual(`${error.lineNumber}:${error.columnNumber}`, message.slice(message.lastIndexOf(' ') + 1))
                return error instanceof SyntaxError
            }, JSON.stringify(text))
        }
    })

    it('reads tsconfig files', (): void => {
        const tsconfig: string = '{\n  // The base\n  "extends": "./tsconfig.base.json",\n  "compilerOptions": {\n    /* Output */\n    "outDir": "dist", // here\n    "paths": {"@/*": ["src/*"],},\n  },\n  "include": ["src/**/*.ts",],\n}\n'
        assert.deepStrictEqual(JSONC.parse(tsconfig), {extends: './tsconfig.base.json', compilerOptions: {outDir: 'dist', paths: {'@/*': ['src/*']}}, include: ['src/**/*.ts']})
        const value: any = JSONC.parse('{"__proto__": {"polluted": true}}')
        assert.strictEqual(Object.getPrototypeOf(value), Object.prototype)
        assert.ok(Object.hasOwn(value, '__proto__'))
        assert.deepStrictEqual(JSONC.parse('{"__proto__": 1}'), JSON.parse('{"__proto__": 1}'))
    })
})

/**
 * The values of the JSON Lines corpus: characters of 1 to 4 bytes in UTF-8, the separators, escapes
 */
const LINES_VALUES: unknown[] = [{a: 1}, [1, 'two', null], `caf${E_ACUTE} ${HAN}${EMOJI}`, {text: `a${LS}b${PS}c\nd`}, 0, -1.5e-7, true, null, '', {[`${HAN}${E_ACUTE}`]: [EMOJI, {}]}, `${char(0x10FFFF)}${char(0x7FF)}${char(0x800)}`]

/**
 * The JSON Lines text of the corpus: LF and CRLF lines, blank lines, no newline at the end
 */
const LINES_TEXT: string = `${JSON.stringify(LINES_VALUES[0])}\n${JSON.stringify(LINES_VALUES[1])}\r\n\n  \t\r\n${LINES_VALUES.slice(2, -1).map((value: unknown): string => JSON.stringify(value)).join('\r\n')}\n\n${JSON.stringify(LINES_VALUES.at(-1))}`

/**
 * The values of a text pushed in chunks, and the values each chunk returned
 * @param chunks
 */
function pushed(chunks: (string | Uint8Array)[]): { values: unknown[], returned: unknown[][] } {
    const parser: JSONLParser = JSONL.parser()
    const returned: unknown[][] = chunks.map((chunk: string | Uint8Array): unknown[] => parser.push(chunk))
    returned.push(parser.end())
    return {values: returned.flat(), returned: returned}
}

/**
 * Collect the values of an async iterable
 * @param iterable
 */
async function collect(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
    const values: unknown[] = []
    for await (const value of iterable) values.push(value)
    return values
}

/**
 * A web stream of chunks
 * @param chunks
 * @param onCancel
 */
function webStream(chunks: (string | Uint8Array)[], onCancel?: () => void): ReadableStream<string | Uint8Array> {
    let index: number = 0
    return new ReadableStream<string | Uint8Array>({
        pull(controller: ReadableStreamDefaultController<string | Uint8Array>): void {
            if (index < chunks.length) {
                controller.enqueue(chunks[index++])
            } else {
                controller.close()
            }
        },
        cancel(): void {
            onCancel?.()
        }
    })
}

describe('JSONL', (): void => {

    it('parses lines', (): void => {
        assert.deepStrictEqual(JSONL.parse(LINES_TEXT), LINES_VALUES)
        assert.deepStrictEqual(JSONL.parse('{"a":1}\n[2]\n'), [{a: 1}, [2]])
        assert.deepStrictEqual(JSONL.parse('1\r\n2\r\n'), [1, 2])
        assert.deepStrictEqual(JSONL.parse('\n\n1\n \t \n\r\n2'), [1, 2])
        assert.deepStrictEqual(JSONL.parse(''), [])
        assert.deepStrictEqual(JSONL.parse('\n\r\n  \n'), [])
        assert.deepStrictEqual(JSONL.parse(`${BOM}{"a":1}\n`), [{a: 1}])
        assert.deepStrictEqual(JSONL.parse(`"a${LS}b"\n"c${PS}"`), [`a${LS}b`, `c${PS}`])
        assert.deepStrictEqual(JSONL.parse('{"a":1,"b":[2,3]}\n4', reviver), [JSON.parse('{"a":1,"b":[2,3]}', reviver), 8])
    })

    it('names the invalid line', (): void => {
        for (const [text, line] of [['1\n2\n{x}\n3', 3], ['\n\n\r\n[', 4], [`1\n${BOM}2`, 2], ['1\n2\r3\n', 2], [`"a${LS}\nb"`, 1], ['{}{}', 1], ['1\n\v', 2]] as [string, number][]) {
            assert.throws((): unknown => JSONL.parse(text), (error: any): boolean => {
                assert.ok(error.message.startsWith(`JSONL: invalid JSON at line ${line}: `), error.message)
                assert.strictEqual(error.lineNumber, line)
                assert.ok(error.cause instanceof SyntaxError)
                return error instanceof SyntaxError
            }, JSON.stringify(text))
        }
    })

    it('stringifies one value per line', (): void => {
        assert.strictEqual(JSONL.stringify([1, 'a', {b: 2}, null, [1]]), '1\n"a"\n{"b":2}\nnull\n[1]\n')
        assert.strictEqual(JSONL.stringify([]), '')
        assert.strictEqual(JSONL.stringify(new Set(['x', 'y'])), '"x"\n"y"\n')
        assert.strictEqual(JSONL.stringify((function* (): Generator<number> {
            yield 1
            yield 2
        })()), '1\n2\n')
        assert.strictEqual(JSONL.stringify([{a: 1, b: 2, c: 3}], ['a', 'c']), '{"a":1,"c":3}\n')
        assert.strictEqual(JSONL.stringify([{drop: 1, n: 5000}, [7]], replacerFunction), '{"n":"5000"}\n[{"first":7}]\n')
        assert.strictEqual(JSONL.stringify([{text: 'a\nb'}, `${LS}`]), `{"text":"a\\nb"}\n"${LS}"\n`)
        assert.throws((): unknown => JSONL.stringify([1, undefined]), {name: 'TypeError', message: 'JSONL: the value at index 1 has no JSON form'})
        assert.throws((): unknown => JSONL.stringify([(): number => 1]), {name: 'TypeError', message: 'JSONL: the value at index 0 has no JSON form'})
        assert.throws((): unknown => JSONL.stringify([{drop: 1}], (key: string, value: any): any => key === '' ? undefined : value), {name: 'TypeError'})
        assert.throws((): unknown => JSONL.stringify([1n]), TypeError)
        for (let run: number = 0; run < 500; run++) {
            const values: unknown[] = Array.from({length: integer(6)}, (): unknown => jsonValue(0))
            const text: string = JSONL.stringify(values)
            assert.strictEqual(text, values.map((value: unknown): string => `${JSON.stringify(value)}\n`).join(''))
            assert.deepStrictEqual(JSONL.parse(text), JSON.parse(`[${values.map((value: unknown): string => JSON.stringify(value)).join(',')}]`))
        }
    })

    it('parses chunks split at every byte and at every code unit', (): void => {
        const bytes: Uint8Array = new TextEncoder().encode(LINES_TEXT)
        for (let offset: number = 0; offset <= bytes.length; offset++) {
            const {values, returned}: { values: unknown[], returned: unknown[][] } = pushed([bytes.subarray(0, offset), bytes.subarray(offset)])
            assert.deepStrictEqual(values, LINES_VALUES, `offset ${offset}`)
            //The first chunk returns the values of the lines it ends
            const ended: number = bytes.subarray(0, offset).lastIndexOf(0x0A)
            assert.deepStrictEqual(returned[0], JSONL.parse(new TextDecoder().decode(bytes.subarray(0, ended + 1))), `offset ${offset}`)
        }
        for (let run: number = 0; run < 300; run++) {
            const cuts: number[] = [integer(bytes.length + 1), integer(bytes.length + 1), integer(bytes.length + 1)].sort((a: number, b: number): number => a - b)
            const chunks: Uint8Array[] = [bytes.subarray(0, cuts[0]), bytes.subarray(cuts[0], cuts[1]), bytes.subarray(cuts[1], cuts[2]), bytes.subarray(cuts[2])]
            assert.deepStrictEqual(pushed(chunks).values, LINES_VALUES, cuts.join())
        }
        assert.deepStrictEqual(pushed(Array.from(bytes, (byte: number): Uint8Array => Uint8Array.of(byte))).values, LINES_VALUES)
        for (let offset: number = 0; offset <= LINES_TEXT.length; offset++) {
            assert.deepStrictEqual(pushed([LINES_TEXT.slice(0, offset), LINES_TEXT.slice(offset)]).values, LINES_VALUES, `offset ${offset}`)
        }
        assert.deepStrictEqual(pushed(Array.from(LINES_TEXT)).values, LINES_VALUES)
        //A byte order mark split, skipped as in a string
        const marked: Uint8Array = new Uint8Array([0xEF, 0xBB, 0xBF, ...new TextEncoder().encode('[1]\n2')])
        for (let offset: number = 0; offset <= marked.length; offset++) assert.deepStrictEqual(pushed([marked.subarray(0, offset), marked.subarray(offset)]).values, [[1], 2])
        assert.deepStrictEqual(pushed([BOM, '1']).values, [1])
        //Bytes which are not UTF-8: replacement characters
        assert.deepStrictEqual(pushed([new Uint8Array([0x22, 0xE4, 0xB8]), new Uint8Array([0x22, 0x0A])]).values, [String.fromCharCode(0xFFFD)])
        assert.deepStrictEqual(pushed([new Uint8Array([0x22, 0x61, 0xE4]), new Uint8Array([0x22])]).values, [`a${String.fromCharCode(0xFFFD)}`])
        assert.throws((): unknown => pushed([new Uint8Array([0x31, 0xE4])]), /^SyntaxError: JSONL: invalid JSON at line 1: /)
    })

    it('gives the values before an invalid line with its error, and reads the lines after it on the next push', (): void => {
        const parser: JSONLParser = JSONL.parser()
        assert.throws((): unknown => parser.push('1\nx\n3\n'), (error: any): boolean => /^JSONL: invalid JSON at line 2: /.test(error.message) && JSON.stringify(error.values) === '[1]')
        assert.deepStrictEqual(parser.push('4\n'), [3, 4])
        assert.deepStrictEqual(parser.end(), [])
    })

    it('reads Node.js streams, web streams and async iterables', async (): Promise<void> => {
        const bytes: Uint8Array = new TextEncoder().encode(LINES_TEXT)
        const chunks: Uint8Array[] = []
        for (let offset: number = 0; offset < bytes.length; offset += 7) chunks.push(bytes.subarray(offset, offset + 7))
        assert.deepStrictEqual(await collect(JSONL.read(Readable.from(chunks.map((chunk: Uint8Array): Buffer => Buffer.from(chunk))))), LINES_VALUES)
        const decoded: Readable = Readable.from(chunks.map((chunk: Uint8Array): Buffer => Buffer.from(chunk)), {objectMode: false})
        decoded.setEncoding('utf8')
        assert.deepStrictEqual(await collect(JSONL.read(decoded)), LINES_VALUES)
        assert.deepStrictEqual(await collect(JSONL.read(webStream(chunks))), LINES_VALUES)
        assert.deepStrictEqual(await collect(JSONL.read(webStream(Array.from(LINES_TEXT)))), LINES_VALUES)
        assert.deepStrictEqual(await collect(JSONL.read((async function* (): AsyncGenerator<string | Uint8Array> {
            for (const chunk of chunks) yield chunk
        })())), LINES_VALUES)
        assert.deepStrictEqual(await collect(JSONL.read(webStream(['{"a":2}\n[3]'], undefined), reviver)), [{}, [6]])
        assert.deepStrictEqual(await collect(JSONL.read(webStream([]))), [])
    })

    it('stops the source when the reading stops', async (): Promise<void> => {
        let cancelled: boolean = false
        const stream: ReadableStream<string | Uint8Array> = webStream(['1\n2\n', '3\n', '4\n'], (): void => {
            cancelled = true
        })
        for await (const value of JSONL.read(stream)) {
            if (value === 2) break
        }
        assert.ok(cancelled)
        assert.strictEqual(stream.locked, false)
        const readable: Readable = Readable.from(['1\n2\n', '3\n'])
        for await (const value of JSONL.read(readable)) {
            if (value === 1) break
        }
        assert.ok(readable.destroyed)
        //An invalid line: the values before it, then its error (the stream not ended yet)
        const values: unknown[] = []
        cancelled = false
        await assert.rejects(async (): Promise<void> => {
            for await (const value of JSONL.read(webStream(['1\n2\nx\n', '4\n', '5\n'], (): void => {
                cancelled = true
            }))) values.push(value)
        }, /^SyntaxError: JSONL: invalid JSON at line 3: /)
        assert.deepStrictEqual(values, [1, 2])
        assert.ok(cancelled)
        //A stream failing: its error
        const failing: ReadableStream<string> = new ReadableStream<string>({
            pull(controller: ReadableStreamDefaultController<string>): void {
                controller.error(new Error('broken'))
            }
        })
        await assert.rejects(collect(JSONL.read(failing)), {message: 'broken'})
    })
})
