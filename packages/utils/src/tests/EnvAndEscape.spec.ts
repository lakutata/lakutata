import {describe, it} from 'node:test'
import assert from 'node:assert'
import util from 'node:util'
import escapeHtmlReference from 'escape-html'
import {parseEnv} from '../lib/helpers/ParseEnv.js'
import {escapeHTML, escapeRegExp} from '../lib/helpers/Escape.js'
import {escapeRegExpText} from '../lib/helpers/internal/EscapeRegExp.js'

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

const random: () => number = seededRandom(20261226)

const pick = <T>(values: T[]): T => values[Math.floor(random() * values.length)]

/**
 * A random text of characters of every kind: ASCII, Latin-1, CJK, emoji, white spaces, lone surrogates
 * @param length
 */
function randomText(length: number): string {
    const pieces: string[] = ['a', 'Z', '0', '9', '_', '&', '<', '>', '"', '\'', '\\', '^', '$', '.', '*', '+', '?', '(', ')', '[', ']', '{', '}', '|', '/',
        ',', '-', '=', '#', '!', '%', ':', ';', '@', '~', '`', ' ', '\t', '\n', '\r', '\v', '\f', '\u00a0', '\u2028', '\u3000', '\ufeff', 'é', '中', '😀', '\ud800', '\udfff']
    return Array.from({length: length}, (): string => pick(pieces)).join('')
}

const nativeParseEnv: ((content: string) => Record<string, string>) | undefined = (util as unknown as { parseEnv?: (content: string) => Record<string, string> }).parseEnv
const nativeEscape: ((text: string) => string) | undefined = (RegExp as unknown as { escape?: (text: string) => string }).escape

describe('The parsing of the environment files', (): void => {

    it('parses the lines, the quotes, the comments and export as Node.js', (): void => {
        assert.deepStrictEqual(parseEnv('B=1\nA=2\nexport  C = x # c\nD="a\\nb"\nE=\'multi\nline\'\nF=\r\nH=h\n=bad\n   \n#c\nI="open\nJ=j'),
            {A: '2', B: '1', C: 'x', D: 'a\nb', E: 'multi\nline', F: '', H: 'h', I: '"open', J: 'j'})
        assert.deepStrictEqual(parseEnv('KEY=`back\ntick` trailing ignored\nK2=\'single\\n\'\n'), {K2: 'single\\n', KEY: 'back\ntick'})
        assert.deepStrictEqual(parseEnv('A=1\nA=2'), {A: '2'})
        assert.deepStrictEqual(parseEnv('A=x=y=z'), {A: 'x=y=z'})
        assert.deepStrictEqual(parseEnv(''), {})
        assert.deepStrictEqual(Object.keys(parseEnv('b=1\nB=2\na=3\n中=4\n')), ['B', 'a', 'b', '中'])
    })

    it('has the corrections Node.js made after 24.11: spaces after an empty value, indented comments, export with an empty value', (): void => {
        //Node.js 24.11 gives the next line to G
        assert.deepStrictEqual(parseEnv('G=   \nH=h'), {G: '', H: 'h'})
        assert.deepStrictEqual(parseEnv('   # indented comment\nA=1'), {A: '1'})
        assert.deepStrictEqual(parseEnv('export KEY=\nNEXT=n'), {KEY: '', NEXT: 'n'})
    })

    it('gives what util.parseEnv of Node.js 24 gives, on random files without the lines it parsed differently', {skip: (!nativeParseEnv || !process.versions.node.startsWith('24.')) && 'compared with util.parseEnv of Node.js 24'}, (): void => {
        const names: string[] = ['A', 'B', 'PORT', 'export K', 'export  L', 'M N', 'π']
        const values: string[] = ['', 'v', ' v ', 'v # c', '"q"', '"q\\nr"', '\'s\'', '`t`', '"multi\nline"', '\'open', '"open', 'a=b', '#notcomment', 'x\ty', 'é中😀']
        for (let round: number = 0; round < 3000; round++) {
            const lines: string[] = []
            for (let line: number = 0; line < 1 + Math.floor(random() * 8); line++) {
                const kind: number = random()
                if (kind < 0.08) lines.push('# comment')
                else if (kind < 0.12) lines.push('')
                else if (kind < 0.15) lines.push('not a pair')
                else lines.push(`${pick(['', ' '])}${pick(names)}${pick(['', ' '])}=${pick(['', ' '])}${pick(values)}`)
            }
            const content: string = lines.join(pick(['\n', '\r\n']))
            //Leave out what Node.js 24.11 parsed differently: an empty value followed by spaces, indented comments, export with an empty value
            if (/=[ \t]+(\r?\n|$)/.test(content) || /(^|\n)[ \t]+#/.test(content) || /export\s+[^=\n]*=\s*(\r?\n|$)/.test(content)) continue
            assert.deepStrictEqual({...parseEnv(content)}, {...nativeParseEnv!(content)}, JSON.stringify(content))
        }
    })

    it('refuses a content which is not a string', (): void => {
        assert.throws((): unknown => parseEnv(undefined as unknown as string), TypeError)
    })
})

describe('The escapes of HTML and of regular expressions', (): void => {

    it('escapes the five special characters of HTML', (): void => {
        assert.strictEqual(escapeHTML('<a href="x">Tom & Jerry\'s</a>'), '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#x27;s&lt;/a&gt;')
        assert.strictEqual(escapeHTML('plain 中文'), 'plain 中文')
        assert.strictEqual(escapeHTML(''), '')
        assert.strictEqual(escapeHTML(42 as unknown as string), '42')
        for (let round: number = 0; round < 2000; round++) {
            const text: string = randomText(Math.floor(random() * 40))
            //escape-html writes the apostrophe &#39;
            assert.strictEqual(escapeHTML(text), escapeHtmlReference(text).replace(/&#39;/g, '&#x27;'))
        }
    })

    it('gives what RegExp.escape gives, for every character of the BMP and random texts', {skip: !nativeEscape && 'compared with RegExp.escape (Node.js 24)'}, (): void => {
        for (let code: number = 0; code <= 0xFFFF; code++) {
            const character: string = String.fromCharCode(code)
            //The one in JavaScript (escapeRegExp uses the native one where there is one)
            assert.strictEqual(escapeRegExpText(character), nativeEscape!(character), `U+${code.toString(16)}`)
            assert.strictEqual(escapeRegExpText(`-${character}`), nativeEscape!(`-${character}`), `-U+${code.toString(16)}`)
        }
        for (let round: number = 0; round < 3000; round++) {
            const text: string = randomText(Math.floor(random() * 30))
            assert.strictEqual(escapeRegExpText(text), nativeEscape!(text), JSON.stringify(text))
            assert.strictEqual(escapeRegExp(text), nativeEscape!(text), JSON.stringify(text))
        }
    })

    it('makes regular expressions matching the text literally, with and without the u and v flags', (): void => {
        const flags: string[] = ['', 'u']
        try {
            new RegExp('a', 'v')
            flags.push('v')
        } catch {
            //The v flag: Node.js 20 and later
        }
        for (let round: number = 0; round < 2000; round++) {
            //Without lone surrogates: the u and v flags match code points
            const text: string = randomText(Math.floor(random() * 30)).replace(/[\ud800-\udfff]/g, 'x')
            for (const flag of flags) {
                //The function, native where the runtime has RegExp.escape, and the one in JavaScript
                for (const escape of [escapeRegExp, escapeRegExpText]) {
                    const expression: RegExp = new RegExp(`^${escape(text)}$`, flag)
                    assert.ok(expression.test(text), `${JSON.stringify(text)} /${flag}`)
                    if (text.length) assert.ok(!expression.test(`${text}!`), `${JSON.stringify(text)} /${flag}`)
                }
            }
        }
        assert.throws((): unknown => escapeRegExp(1 as unknown as string), TypeError)
    })
})
