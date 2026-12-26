/**
 * stringWidth and wrapAnsi against string-width 5.1.2 and wrap-ansi 8.1.0, sliceAnsi against its rules. The ansi-regex
 * of their strip-ansi is 6.4.0 (overrides of the package.json at the root): 6.5 and later read other escapes. stringWidth
 * follows the rules of string-width 8 (Unicode 16.0 data, graphemes): a grapheme takes the width of its first visible
 * code point, plus that of its spacing marks (Mc, and the Thai and Lao AM) and of its halfwidth and fullwidth forms, and
 * an emoji grapheme 2, where string-width 5.1.2 (eastasianwidth 0.2.0 and emoji-regex 9.2.2) adds up every code point.
 * So it measures otherwise than 5.1.2 in these cases, each in DEVIATIONS:
 * - the default ignorable code points (ZWSP U+200B, ZWNJ, ZWJ, the marks of direction, WJ, BOM, the soft hyphen, the
 *   variation selectors, the tags, the Hangul fillers, unassigned ones) take no column: 5.1.2 gives them 1 (2 for
 *   U+115F and U+3164, wide in its data); Bun.stringWidth gives ZWSP 0 too
 * - the combining marks out of U+0300–036F (Mn, Me: Cyrillic, Hebrew, Arabic, Indic, Thai, U+1AB0, U+1DC0, U+20D0,
 *   U+FE20, the kana voiced marks U+3099–309A) take no column: 5.1.2 only skips U+0300–036F
 * - the lone surrogates take no column (not characters)
 * - the format characters which are not default ignorable (U+0600–0605, U+06DD, U+FFF9–FFFB, U+110BD…) take no column
 * - the characters East_Asian_Width W in Unicode 16.0 but not in the data of 5.1.2 (Tangut, Khitan, Nüshu, kana
 *   extensions, counting rods, the trigrams and digrams of Unicode 16.0, the emoji of Unicode 13 and later) take 2
 *   columns, and the Hangul jamo vowels and final consonants U+11A3–11A7, U+11FA–11FF, U+D7B0–D7FB (N in Unicode 16.0)
 *   one
 * - a Hangul syllable of jamo (L V or L V T), or a syllable with jamo after it, takes 2 columns, as the syllable block
 *   it draws: 5.1.2 adds the jamo up
 * - a prepended letter (the Malayalam dot reph U+0D4E…) and the letter after it are one grapheme, of the width of the
 *   first
 * - a lone regional indicator takes 1 column (East_Asian_Width N, no emoji alone), a pair of them 2, even when it is no
 *   flag (one grapheme, as Bun counts it): 5.1.2 gives 2 to each
 * - the emoji of text presentation by default which are modifier bases (☝ ⛹ ✌ ✍ 🏋 🏌 🕴 🕵 🖐), alone, take 1
 *   column (as ☺): 2 with VS16 or a modifier
 * - VS15 (text presentation) adds no column (default ignorable)
 * - the ZWJ sequences newer than emoji-regex 9.2.2 (🫱🏻‍🫲🏼, 🐦‍🔥, 🙂‍↔️…) and the ZWJ sequences without VS16 take 2
 *   columns: 5.1.2 adds their parts up
 * - an emoji modifier after a character which is no modifier base belongs to its grapheme and adds no column (as
 *   string-width 8 measures it; Bun.stringWidth adds 2)
 * - an Indic conjunct (consonant, virama, consonant) is one grapheme on the runtimes of Unicode 15.1 and later (one
 *   column, its first consonant): its width follows the Intl.Segmenter of the runtime
 * - the escape sequences are read as ECMA-48 writes them, ansi-regex knowing a part of them only: a control sequence
 *   (CSI) of any parameter bytes 0x30–0x3F, intermediate bytes 0x20–0x2F and final byte 0x40–0x7E (\x1b[5d, \x1b[4X,
 *   \x1b[5 q, \x1b[<0;10;20M, \x1b[>4;2m), another escape sequence of intermediate bytes and a final byte 0x30–0x7E
 *   (\x1b%G, \x1b\\), a control string (DCS, APC, PM, SOS, OSC) up to its terminator, take no column; a control string
 *   left unterminated runs to the end of the text, and a control sequence cut short ends before the character
 *   interrupting it
 * wrapAnsi carries the algorithm of wrap-ansi 8.1.0 over, with these differences, each in WRAP_DEVIATIONS:
 * - the widths are those of stringWidth (the deviations above)
 * - a long word is broken between graphemes (never inside an emoji sequence, a combining sequence or a halfwidth
 *   katakana with its voiced mark), not between code points
 * - an OSC 8 hyperlink ended by ESC \ is carried to the next line (closed and opened again with ESC \), and so is a
 *   hyperlink with parameters (id=…): wrap-ansi only knows the ones of no parameter ended by BEL
 * - an escape sequence is kept whole: the spaces inside it (the title of an OSC 0) do not split it into words, and a
 *   control sequence which is no SGR (\x1b[2K) does not hide the text after it up to an m
 * - the style carried to the next line is that of the last SGR of a single code (\x1b[m, without parameter, resets it):
 *   the other escape sequences (\x1b[38;5;123m, \x1b[1;31m, \x1b[2K) leave it as it is, where wrap-ansi reads the next
 *   SGR of a single code of the text, after them, instead
 * - a BEL after an OSC 8 hyperlink on the same line is no part of its URI: wrap-ansi takes the URI up to the last BEL
 *   of the line (the random texts of the wrapping have no BEL for that)
 */

import {describe, it} from 'node:test'
import assert from 'node:assert'
import stringWidthRef from 'string-width'
import wrapAnsiRef from 'wrap-ansi'
import {sliceAnsi, stringWidth, wrapAnsi, type WrapAnsiOptions} from '../lib/helpers/StringWidth.js'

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

const segmenter: Intl.Segmenter = new Intl.Segmenter(undefined, {granularity: 'grapheme'})

const graphemesOf = (text: string): string[] => Array.from(segmenter.segment(text), ({segment}: { segment: string }): string => segment)

/**
 * The texts string-width 5.1.2 measures as stringWidth does, by kind
 */
const AGREEING: Record<string, string[]> = {
    ascii: ['a', 'Z', '0', '~', '{', 'hello', 'x=1;', 'path/to/file.ts'],
    cjk: ['中', '文', '古池や', '漢字', 'ひらがな', 'カタカナ', '〆', '々', '\u{20BB7}'],
    hangul: ['한', '글', '한국어', '\uD7A3'],
    fullwidth: ['Ａ', 'ｚ', '１', '！', '\u3000', '￥'],
    halfwidth: ['ｱ', 'ｶﾞ', 'ﾊﾟ', '｡', '\uFFE8'],
    ambiguous: ['¡', '§', '±', '×', 'α', 'Ω', 'а', '①', '→', '○', '…', '•', '℃', '\uE000'],
    boxDrawing: ['─', '│', '┌', '┐', '└', '┘', '├', '┼', '═', '║', '╔', '╝', '█', '░', '▒'],
    combining: ['e\u0301', 'n\u0303', 'a\u0300\u0301', 'o\u0308', 'Z\u036F'],
    spacingMarks: ['\u0915\u093F', '\u0915\u093E', '\u0928\u0940', '\u0E01\u0E33', '\u0E81\u0EB3'],
    controls: ['\t', '\r', '\x07', '\x00', '\x7F', '\x85', '\x9F'],
    emoji: ['\u{1F600}', '\u{1F44D}', '\u{1F680}', '\u2705', '\u2B50', '\u231A', '\u{1F9D1}'],
    skinTones: ['\u{1F44D}\u{1F3FB}', '\u{1F44B}\u{1F3FD}', '\u{1F9D1}\u{1F3FF}', '\u261D\u{1F3FB}'],
    zwj: [
        '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', '\u{1F469}\u200D\u{1F4BB}', '\u{1F3F3}\uFE0F\u200D\u{1F308}',
        '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}', '\u{1F9D1}\u200D\u{1F91D}\u200D\u{1F9D1}',
        '\u{1F468}\u200D\u2764\uFE0F\u200D\u{1F468}', '\u2764\uFE0F\u200D\u{1F525}'
    ],
    flags: ['\u{1F1FA}\u{1F1F8}', '\u{1F1EF}\u{1F1F5}', '\u{1F1E8}\u{1F1F3}', '\u{1F1E9}\u{1F1EA}', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}'],
    keycaps: ['#\uFE0F\u20E3', '1\uFE0F\u20E3', '*\uFE0F\u20E3', '#\u20E3'],
    textPresentation: ['\u263A', '\u2764', '\u00A9', '\u00AE', '\u2122', '\u2600'],
    emojiPresentation: ['\u263A\uFE0F', '\u2764\uFE0F', '\u00A9\uFE0F', '\u2122\uFE0F', '\u2600\uFE0F'],
    mixed: ['Hello, 世界!', 'naïve café', '日本語テキスト', 'A中B', '\u{1F642} ok', '한글 text', 'Ｆｕｌｌ']
}

const AGREEING_TOKENS: string[] = Object.values(AGREEING).flat()

/**
 * The SGR codes of a single parameter (the styles wrap-ansi carries to the next line) and the OSC 8 hyperlinks ended by
 * BEL without parameters (the hyperlinks it carries)
 */
const STYLES: string[] = ['\x1b[31m', '\x1b[39m', '\x1b[1m', '\x1b[22m', '\x1b[4m', '\x1b[24m', '\x1b[42m', '\x1b[49m', '\x1b[0m', '\x1b[93m', '\x1b[3m', '\x1b[23m']

const LINKS: string[] = ['\x1b]8;;https://example.com/a\x07', '\x1b]8;;\x07']

/**
 * Other escape sequences string-width strips as stringWidth does
 */
const OTHER_ESCAPES: string[] = ['\x1b[38;5;123m', '\x1b[48;2;10;20;30m', '\x1b[1;31m', '\x1b[2K', '\x1b[1A', '\x1b]8;;https://example.com/b\x1b\\', '\x1b]8;;\x1b\\']

/**
 * Control sequences cut short, measured alike: up to the character interrupting them, or to the end of the text
 */
const CUT_SHORT: string[] = ['\x1b[31\u4E2D', '\x1b[31', '\x1b[1;31\u4E2D']

/**
 * The texts stringWidth measures otherwise than string-width 5.1.2: the width of stringWidth, and why
 */
const DEVIATIONS: { text: string, width: number, reason: string }[] = [
    ...['\u200B', '\u200C', '\u200D', '\u200E', '\u2060', '\uFEFF', '\u00AD', '\uFE00', '\uFE0F', '\u{E0100}', '\u{E0061}', '\u115F', '\u3164', '\u180B', '\u2065'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 0, reason: 'a default ignorable code point'})),
    {text: 'a\u200Bb', width: 2, reason: 'ZWSP is default ignorable'},
    ...['\u0483', '\u05B4', '\u064E', '\u094D', '\u0E31', '\u1AB0', '\u1DC0', '\u20D0', '\u20DD', '\u20E3', '\uFE20', '\u3099', '\u302A'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 0, reason: 'a combining mark out of U+0300-036F'})),
    {text: 'a\u0483', width: 1, reason: 'a combining mark out of U+0300-036F'},
    {text: '\u05E9\u05B4', width: 1, reason: 'a Hebrew point'},
    {text: '\u0628\u064E', width: 1, reason: 'an Arabic vowel mark'},
    {text: '\u0E01\u0E31', width: 1, reason: 'a Thai vowel mark'},
    {text: '\u0915\u094D', width: 1, reason: 'a virama'},
    {text: 'x\u20DD', width: 1, reason: 'an enclosing mark'},
    {text: '\u304B\u3099', width: 2, reason: 'a kana voiced mark, wide in the data of 5.1.2'},
    {text: '\uD83D', width: 0, reason: 'a lone surrogate'},
    {text: 'a\uDC00', width: 1, reason: 'a lone surrogate'},
    ...['\u0600', '\u06DD', '\uFFF9', '\u{110BD}'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 0, reason: 'a format character'})),
    {text: '\u0600\u0661', width: 1, reason: 'a format character (prepended to the digit)'},
    ...['\u{17000}', '\u312E', '\u31BB', '\u{16FE0}', '\u{1D360}', '\u2630', '\u268A', '\u2FFC', '\u31E4', '\u{1AFF0}', '\u{16FF0}', '\u{1F6DC}', '\u{1FAE8}', '\u{1F979}'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 2, reason: 'East_Asian_Width W in Unicode 16.0'})),
    ...['\u11A3', '\u11FA', '\uD7B0', '\uD7CB'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 1, reason: 'East_Asian_Width N in Unicode 16.0'})),
    {text: '\u1100\u1161', width: 2, reason: 'a Hangul syllable of jamo (L V)'},
    {text: '\u1100\u1161\u11A8', width: 2, reason: 'a Hangul syllable of jamo (L V T)'},
    {text: '\uAC00\u11A8', width: 2, reason: 'a Hangul syllable with a final jamo after it'},
    {text: '\uAC00\u1161', width: 2, reason: 'a Hangul syllable with a vowel jamo after it'},
    {text: '\u0D4E\u0D15', width: 1, reason: 'a prepended letter and the letter after it'},
    {text: '\u1112\u1161\u11AB\u1100\u1173\u11AF', width: 4, reason: 'Hangul syllables of jamo (NFD)'},
    {text: '\u{1F1E6}', width: 1, reason: 'a lone regional indicator'},
    {text: '\u{1F1E6}\u{1F1E6}', width: 2, reason: 'a pair of regional indicators which is no flag'},
    {text: '\u{1F1FA}\u{1F1F8}\u{1F1E6}', width: 3, reason: 'a flag and a lone regional indicator'},
    ...['\u261D', '\u26F9', '\u270C', '\u270D', '\u{1F3CB}', '\u{1F3CC}', '\u{1F574}', '\u{1F575}', '\u{1F590}'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 1, reason: 'an emoji modifier base of text presentation by default'})),
    {text: '\u231A\uFE0E', width: 2, reason: 'VS15 is default ignorable'},
    {text: '\u2764\uFE0E', width: 1, reason: 'VS15 is default ignorable'},
    {text: '\u{1F426}\u200D\u{1F525}', width: 2, reason: 'a ZWJ sequence of Emoji 15.1'},
    {text: '\u{1F642}\u200D\u2194\uFE0F', width: 2, reason: 'a ZWJ sequence of Emoji 15.1'},
    {text: '\u{1FAF1}\u{1F3FB}\u200D\u{1FAF2}\u{1F3FC}', width: 2, reason: 'a ZWJ sequence of Emoji 14.0'},
    {text: '\u2764\u200D\u{1F525}', width: 2, reason: 'a ZWJ sequence without VS16'},
    {text: 'a\u{1F3FB}', width: 1, reason: 'an emoji modifier after no modifier base'},
    {text: '\u263A\u{1F3FB}', width: 1, reason: 'an emoji modifier after no modifier base'},
    {text: '\x1b]8;;https://example.com', width: 0, reason: 'an unterminated OSC'},
    {text: '\x9D8;;https://example.com', width: 0, reason: 'an unterminated OSC of 8 bits'},
    {text: '\x1b]ab', width: 0, reason: 'an unterminated OSC'},
    {text: '\x1bPab', width: 0, reason: 'an unterminated DCS'},
    {text: '\x1bP1$r\x1b\\', width: 0, reason: 'a DCS'},
    {text: '\x1b_payload\x1b\\', width: 0, reason: 'an APC'},
    {text: '\x1b[<0;10;20M', width: 0, reason: 'a CSI of parameter bytes < and ;'},
    {text: '\x1b[>4;2m', width: 0, reason: 'a CSI of the parameter byte >'},
    {text: '\x1b[=1cab', width: 2, reason: 'a CSI of the parameter byte ='},
    {text: '\x1b[12345mab', width: 2, reason: 'a CSI of a parameter of 5 digits'},
    ...['\x1b[5dab', '\x1b[4Xab', '\x1b[2bab', '\x1b[5@ab', '\x9B5dab'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 2, reason: 'a CSI of a final byte ansi-regex does not know'})),
    ...['\x1b[5 qab', '\x1b[!pab'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 2, reason: 'a CSI of an intermediate byte'})),
    ...['\x1b%Gab', '\x1b Fab', '\x1b\\ab'].map((text: string): { text: string, width: number, reason: string } => ({text: text, width: 2, reason: 'an escape sequence of an intermediate or final byte ansi-regex does not know'})),
    {text: '\x1b[\u4E2D', width: 2, reason: 'a CSI cut short by a character'},
    {text: '\x1b[1;', width: 0, reason: 'a CSI cut short by the end of the text'}
]

/**
 * The outputs of wrapAnsi which are not those of wrap-ansi 8.1.0: the arguments, the output of wrapAnsi, and why
 */
const WRAP_DEVIATIONS: { text: string, columns: number, options: WrapAnsiOptions, expected: string, reason: string }[] = [
    {text: 'a\u200Bb c', columns: 4, options: {}, expected: 'a\u200Bb c', reason: 'ZWSP is default ignorable'},
    {text: '\u261D b', columns: 3, options: {}, expected: '\u261D b', reason: 'an emoji modifier base of text presentation by default'},
    {text: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', columns: 3, options: {hard: true}, expected: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\n\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', reason: 'a long word is broken between graphemes'},
    {text: 'ab\u{1F1FA}\u{1F1F8}', columns: 3, options: {hard: true}, expected: 'ab\n\u{1F1FA}\u{1F1F8}', reason: 'a long word is broken between graphemes'},
    {text: 'a\uFF76\uFF9E', columns: 2, options: {hard: true}, expected: 'a\n\uFF76\uFF9E', reason: 'a long word is broken between graphemes'},
    {text: 'abcdq\u0301f', columns: 5, options: {wordWrap: false}, expected: 'abcdq\u0301\nf', reason: 'a long word is broken between graphemes'},
    {text: '\x1b]8;;https://example.com\x1b\\foo bar\x1b]8;;\x1b\\', columns: 3, options: {}, expected: '\x1b]8;;https://example.com\x1b\\foo\x1b]8;;\x1b\\\n\x1b]8;;https://example.com\x1b\\bar\x1b]8;;\x1b\\', reason: 'a hyperlink ended by ESC \\'},
    {text: '\x1b]8;id=1;https://example.com\x07foo bar\x1b]8;;\x07', columns: 3, options: {}, expected: '\x1b]8;id=1;https://example.com\x07foo\x1b]8;;\x07\n\x1b]8;id=1;https://example.com\x07bar\x1b]8;;\x07', reason: 'a hyperlink with parameters'},
    {text: '\x1b]0;a title\x07foo bar', columns: 3, options: {}, expected: '\x1b]0;a title\x07foo\nbar', reason: 'the spaces inside an escape sequence'},
    {text: 'ab\x1b[2Kcdefgh', columns: 3, options: {hard: true}, expected: 'ab\x1b[2Kc\ndef\ngh', reason: 'a control sequence which is no SGR'},
    {text: '\x1b[31mfoo\x1b[m bar \x1b[32mbaz\x1b[39m', columns: 3, options: {}, expected: '\x1b[31mfoo\x1b[m\nbar\n\x1b[32mbaz\x1b[39m', reason: 'a reset without parameter'},
    {text: '\x1b[38;5;123mfoo bar \x1b[31mbaz', columns: 3, options: {}, expected: '\x1b[38;5;123mfoo\nbar\n\x1b[31mbaz', reason: 'an SGR of several parameters'},
    {text: '\x1b]8;;https://example.com\x07a\x07b cd\x1b]8;;\x07', columns: 3, options: {}, expected: '\x1b]8;;https://example.com\x07a\x07b\x1b]8;;\x07\n\x1b]8;;https://example.com\x07cd\x1b]8;;\x07', reason: 'a BEL after a hyperlink'}
]

/**
 * Whether a text holds the introducer of an escape sequence (ESC, CSI or OSC of 8 bits)
 * @param text
 */
const hasEscape = (text: string): boolean => /[\x1b\x9b\x9d]/.test(text)

/**
 * A random text of tokens, escape sequences between them now and then, separated by nothing or by spaces
 * @param tokens
 * @param escapes
 * @param separators
 */
function randomText(tokens: string[], escapes: string[], separators: string[] = ['', ' ', ' ', '  ']): string {
    let text: string = ''
    const count: number = 1 + Math.floor(random() * 14)
    for (let index: number = 0; index < count; index++) {
        if (escapes.length && random() < 0.3) text += pick(escapes)
        text += pick(tokens) + pick(separators)
    }
    return text
}

/**
 * The SGR attributes and the hyperlink of a cell of the terminal (sliceAnsi checked against them)
 */
interface Cell {
    text: string
    width: number
    style: string
}

const ESCAPE_SEQUENCE: RegExp = /\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

/**
 * The graphemes of a text with the SGR attributes (of a simple model) and the hyperlink in effect at each: the escape
 * sequences of the texts of the slices only come between their graphemes
 * @param text
 */
function cellsOf(text: string): { cells: Cell[], end: string } {
    const attributes: Map<string, string> = new Map()
    let link: string = ''
    const groups: [RegExp, string][] = [[/^[12]$/, 'intensity'], [/^3$/, 'italic'], [/^4$/, 'underline'], [/^(3[0-8]|9[0-7])$/, 'color'], [/^(4[0-8]|10[0-7])$/, 'background']]
    const closing: Record<string, string[]> = {22: ['intensity1', 'intensity2'], 23: ['italic'], 24: ['underline'], 39: ['color'], 49: ['background']}
    const style = (): string => JSON.stringify([[...attributes.entries()].sort(), link])
    const cells: Cell[] = []
    const run = (part: string): void => graphemesOf(part).forEach((segment: string): void => {
        cells.push({text: segment, width: stringWidth(segment), style: style()})
    })
    let last: number = 0
    for (const match of text.matchAll(ESCAPE_SEQUENCE)) {
        run(text.slice(last, match.index))
        last = (match.index as number) + match[0].length
        const sgr: RegExpExecArray | null = /^\x1b\[([\d;]*)m$/.exec(match[0])
        const osc: RegExpExecArray | null = /^\x1b\]8;[^;]*;([^\x07\x1b]*)/.exec(match[0])
        if (osc) link = osc[1]
        if (!sgr) continue
        const parameters: string[] = sgr[1].split(';')
        for (let index: number = 0; index < parameters.length; index++) {
            const parameter: string = parameters[index]
            if (parameter === '' || parameter === '0') {
                attributes.clear()
            } else if (closing[parameter]) {
                closing[parameter].forEach((key: string): boolean => attributes.delete(key))
            } else {
                const group: [RegExp, string] | undefined = groups.find(([pattern]: [RegExp, string]): boolean => pattern.test(parameter))
                if (!group) continue
                let value: string = parameter
                if (parameter === '38' || parameter === '48') {
                    const count: number = parameters[index + 1] === '5' ? 3 : 5
                    value = parameters.slice(index, index + count).join(';')
                    index += count - 1
                }
                attributes.set(group[1] === 'intensity' ? `intensity${parameter}` : group[1], value)
            }
        }
    }
    run(text.slice(last))
    return {cells: cells, end: style()}
}

/**
 * Whether a text forms graphemes of its own next to any other: nothing joins it to the text before or after it
 * @param text
 */
function standsAlone(text: string): boolean {
    const own: string[] = graphemesOf(text)
    return ['a', '\u1100', '\u1161', '\u{1F1E6}', '\u{1F468}\u200D', '\u0915\u094D'].every((other: string): boolean => {
        const others: string[] = graphemesOf(other)
        return JSON.stringify(graphemesOf(other + text)) === JSON.stringify([...others, ...own])
            && JSON.stringify(graphemesOf(text + other)) === JSON.stringify([...own, ...others])
    })
}

/**
 * Another instance of the module, which found no Intl.Segmenter at its first measure
 */
async function withoutSegmenter(): Promise<typeof import('../lib/helpers/StringWidth.js')> {
    const descriptor: PropertyDescriptor = Object.getOwnPropertyDescriptor(Intl, 'Segmenter') as PropertyDescriptor
    const specifier: string = new URL('../lib/helpers/StringWidth.js?without-segmenter', import.meta.url).href
    Reflect.deleteProperty(Intl, 'Segmenter')
    try {
        const instance: typeof import('../lib/helpers/StringWidth.js') = await import(specifier)
        instance.stringWidth('\u00E9')
        return instance
    } finally {
        Object.defineProperty(Intl, 'Segmenter', descriptor)
    }
}

describe('stringWidth', (): void => {

    it('measures as string-width 5.1.2 the texts both measure alike', (): void => {
        for (const text of [...AGREEING_TOKENS, ...STYLES, ...LINKS, ...OTHER_ESCAPES, ...CUT_SHORT]) assert.strictEqual(stringWidth(text), stringWidthRef(text), JSON.stringify(text))
        assert.strictEqual(stringWidth(''), 0)
    })

    it('measures as string-width 5.1.2 random texts of them', (): void => {
        for (let run: number = 0; run < 5000; run++) {
            const text: string = randomText(AGREEING_TOKENS, [...STYLES, ...LINKS, ...OTHER_ESCAPES])
            assert.strictEqual(stringWidth(text), stringWidthRef(text), JSON.stringify(text))
        }
    })

    it('measures otherwise than string-width 5.1.2 where it follows Unicode 16.0 and the graphemes', (): void => {
        for (const {text, width, reason} of DEVIATIONS) {
            assert.strictEqual(stringWidth(text), width, `${JSON.stringify(text)}: ${reason}`)
            assert.notStrictEqual(stringWidthRef(text), width, `${JSON.stringify(text)}: ${reason}, measured alike by string-width 5.1.2`)
        }
        //An Indic conjunct: one grapheme of one column on the runtimes of Unicode 15.1 (GB9c), else two
        const conjunct: string = '\u0915\u094D\u0937'
        assert.strictEqual(stringWidth(conjunct), graphemesOf(conjunct).length)
        assert.strictEqual(stringWidthRef(conjunct), 3)
    })

    it('measures the texts mixing them by their parts', (): void => {
        const tokens: string[] = [...AGREEING_TOKENS, ...DEVIATIONS.map(({text}: { text: string }): string => text)].filter((token: string): boolean => !hasEscape(token) && standsAlone(token))
        for (let run: number = 0; run < 2000; run++) {
            const parts: string[] = Array.from({length: 1 + Math.floor(random() * 8)}, (): string => pick(tokens))
            const escapes: string[] = parts.map((): string => random() < 0.3 ? pick([...STYLES, ...LINKS, ...OTHER_ESCAPES]) : '')
            const text: string = parts.map((part: string, index: number): string => escapes[index] + part).join('')
            const expected: number = parts.reduce((sum: number, part: string): number => sum + stringWidth(part), 0)
            assert.strictEqual(stringWidth(text), expected, JSON.stringify(text))
        }
    })

    it('measures the same without Intl.Segmenter', async (): Promise<void> => {
        //The segmenter of this module is created at its first measure of a text which is not printable ASCII
        stringWidth('\u00E9')
        const fallback: typeof import('../lib/helpers/StringWidth.js') = await withoutSegmenter()
        const conjunct: string = '\u0915\u094D\u0937'
        assert.strictEqual(fallback.stringWidth(conjunct), 2)
        //Without the conjuncts (GB9c), which the segmentation without Intl.Segmenter does not join: the texts of a virama
        const tokens: string[] = [...AGREEING_TOKENS, ...DEVIATIONS.map(({text}: { text: string }): string => text)].filter((token: string): boolean => !token.includes('\u094D'))
        for (const text of tokens) assert.strictEqual(fallback.stringWidth(text), stringWidth(text), JSON.stringify(text))
        for (let run: number = 0; run < 3000; run++) {
            const text: string = randomText(tokens, [...STYLES, ...LINKS, ...OTHER_ESCAPES])
            assert.strictEqual(fallback.stringWidth(text), stringWidth(text), JSON.stringify(text))
            const start: number = Math.floor(random() * 12)
            const end: number = start + Math.floor(random() * 12)
            assert.strictEqual(fallback.sliceAnsi(text, start, end), sliceAnsi(text, start, end), JSON.stringify([text, start, end]))
            const columns: number = 2 + Math.floor(random() * 10)
            assert.strictEqual(fallback.wrapAnsi(text, columns, {hard: true}), wrapAnsi(text, columns, {hard: true}), JSON.stringify([text, columns]))
        }
    })
})

describe('wrapAnsi', (): void => {

    //No BEL: wrap-ansi takes the URI of a hyperlink up to the last BEL of the line
    const wrapTokens: string[] = AGREEING_TOKENS.filter((token: string): boolean => token !== '\x07')

    const optionSets: WrapAnsiOptions[] = [{}, {trim: false}, {hard: true}, {hard: true, trim: false}, {wordWrap: false}, {wordWrap: false, trim: false}, {hard: true, wordWrap: false}]

    it('wraps as wrap-ansi 8.1.0 between the words', (): void => {
        //No long word is broken: the words may hold graphemes of several code points
        for (let run: number = 0; run < 3000; run++) {
            const lines: string[] = Array.from({length: 1 + Math.floor(random() * 3)}, (): string => randomText(wrapTokens, [...STYLES, ...LINKS]))
            const text: string = lines.join(pick(['\n', '\r\n']))
            const columns: number = 1 + Math.floor(random() * 24)
            const options: WrapAnsiOptions = pick([{}, {trim: false}])
            assert.strictEqual(wrapAnsi(text, columns, options), wrapAnsiRef(text, columns, options), JSON.stringify([text, columns, options]))
        }
    })

    it('wraps as wrap-ansi 8.1.0 inside the words', (): void => {
        //The graphemes of one code point (after NFC), as wrap-ansi breaks the words between code points
        const tokens: string[] = wrapTokens.filter((token: string): boolean => graphemesOf(token.normalize()).every((segment: string): boolean => [...segment].length === 1))
        for (let run: number = 0; run < 5000; run++) {
            const lines: string[] = Array.from({length: 1 + Math.floor(random() * 3)}, (): string => randomText(tokens, [...STYLES, ...LINKS]))
            const text: string = lines.join('\n')
            const columns: number = 2 + Math.floor(random() * 23)
            const options: WrapAnsiOptions = pick(optionSets)
            assert.strictEqual(wrapAnsi(text, columns, options), wrapAnsiRef(text, columns, options), JSON.stringify([text, columns, options]))
        }
    })

    it('wraps otherwise than wrap-ansi 8.1.0 where it measures, breaks and reads the escape sequences otherwise', (): void => {
        for (const {text, columns, options, expected, reason} of WRAP_DEVIATIONS) {
            assert.strictEqual(wrapAnsi(text, columns, options), expected, `${JSON.stringify(text)}: ${reason}`)
            assert.notStrictEqual(wrapAnsiRef(text, columns, options), expected, `${JSON.stringify(text)}: ${reason}, wrapped alike by wrap-ansi 8.1.0`)
        }
    })

    it('keeps the hard wrapped lines in their columns', (): void => {
        const tokens: string[] = [...AGREEING_TOKENS, ...DEVIATIONS.map(({text}: { text: string }): string => text)].filter((token: string): boolean => !hasEscape(token) && standsAlone(token))
        for (let run: number = 0; run < 2000; run++) {
            const text: string = randomText(tokens, [...STYLES, ...LINKS, ...OTHER_ESCAPES])
            const columns: number = 2 + Math.floor(random() * 20)
            const wrapped: string = wrapAnsi(text, columns, {hard: true})
            wrapped.split('\n').forEach((line: string): void => assert.ok(stringWidth(line) <= columns, JSON.stringify([text, columns, line])))
            //Nothing but spaces lost
            const visible = (value: string): string => graphemesOf(value.replace(ESCAPE_SEQUENCE, '')).filter((segment: string): boolean => segment.trim() !== '').join('')
            assert.strictEqual(visible(wrapped), visible(text.normalize()), JSON.stringify([text, columns]))
        }
    })
})

describe('sliceAnsi', (): void => {

    it('slices by columns', (): void => {
        assert.strictEqual(sliceAnsi('hello world', 6), 'world')
        assert.strictEqual(sliceAnsi('hello world', 0, 5), 'hello')
        assert.strictEqual(sliceAnsi('hello world', -5), 'world')
        assert.strictEqual(sliceAnsi('hello world', -5, -2), 'wor')
        assert.strictEqual(sliceAnsi('hello', 3, 2), '')
        assert.strictEqual(sliceAnsi('hello', 9), '')
        assert.strictEqual(sliceAnsi('', 0), '')
        assert.strictEqual(sliceAnsi('古池や', 2, 4), '池')
        assert.strictEqual(sliceAnsi('a\u{1F468}\u200D\u{1F469}\u200D\u{1F467}b', 1, 3), '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}')
        assert.strictEqual(sliceAnsi('e\u0301x', 0, 1), 'e\u0301')
    })

    it('leaves out a wide character it would cut', (): void => {
        assert.strictEqual(sliceAnsi('a古b', 0, 2), 'a')
        assert.strictEqual(sliceAnsi('a古b', 2), 'b')
        assert.strictEqual(sliceAnsi('a古b', 1, 2), '')
        assert.strictEqual(sliceAnsi('a古b', 1, 3), '古')
        assert.strictEqual(sliceAnsi('古池や', 1, 5), '池')
    })

    it('keeps the zero-width characters at the start of the slice, not at its end', (): void => {
        assert.strictEqual(sliceAnsi('ab\u200Bc', 0, 2), 'ab')
        assert.strictEqual(sliceAnsi('ab\u200Bc', 2), '\u200Bc')
        assert.strictEqual(sliceAnsi('ab\u200B', 0), 'ab\u200B')
        assert.strictEqual(sliceAnsi('ab\u200B', 0, 5), 'ab\u200B')
    })

    it('opens the styles and the hyperlink in effect, and closes them at the end', (): void => {
        assert.strictEqual(sliceAnsi('\x1b[31mabc\x1b[39mdef', 1, 4), '\x1b[31mbc\x1b[39md')
        assert.strictEqual(sliceAnsi('\x1b[1m\x1b[31mbold red\x1b[39m\x1b[22m', 5), '\x1b[1m\x1b[31mred\x1b[39m\x1b[22m')
        assert.strictEqual(sliceAnsi('\x1b[1;31mabc\x1b[0m', 1, 2), '\x1b[1m\x1b[31mb\x1b[39m\x1b[22m')
        assert.strictEqual(sliceAnsi('\x1b[38;5;123mabc', 1), '\x1b[38;5;123mbc\x1b[39m')
        assert.strictEqual(sliceAnsi('\x1b[1m\x1b[2mab', 1), '\x1b[1m\x1b[2mb\x1b[22m')
        assert.strictEqual(sliceAnsi('\x1b]8;;https://example.com\x07link\x1b]8;;\x07 after', 2, 6), '\x1b]8;;https://example.com\x07nk\x1b]8;;\x07 a')
        assert.strictEqual(sliceAnsi('\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\', 1, 3), '\x1b]8;;https://example.com\x1b\\in\x1b]8;;\x1b\\')
        assert.strictEqual(sliceAnsi('\x1b[2Kab\x1b[1Acd', 1, 3), 'b\x1b[1Ac')
        assert.strictEqual(sliceAnsi('\x1b[31mabc', 5), '')
    })

    it('keeps the graphemes in their columns, with their styles, the styles closed at the end', (): void => {
        const tokens: string[] = [...AGREEING_TOKENS, ...DEVIATIONS.map(({text}: { text: string }): string => text)].filter((token: string): boolean => !hasEscape(token) && standsAlone(token))
        for (let run: number = 0; run < 5000; run++) {
            const text: string = randomText(tokens, [...STYLES, ...LINKS, '\x1b[38;5;123m', '\x1b[48;2;10;20;30m', '\x1b[1;31m', '\x1b[2K'])
            const total: number = stringWidth(text)
            const start: number = Math.floor(random() * (total + 2))
            const end: number | undefined = random() < 0.2 ? undefined : start + Math.floor(random() * (total + 2 - start))
            const slice: string = sliceAnsi(text, start, end)
            let column: number = 0
            const expected: Cell[] = cellsOf(text).cells.filter((cell: Cell): boolean => {
                const included: boolean = column >= start && (end === undefined || (cell.width ? column + cell.width <= end : column < end))
                column += cell.width
                return included
            })
            const {cells, end: after} = cellsOf(slice)
            const describeCells = (list: Cell[]): string[] => list.map(({text, style}: Cell): string => `${JSON.stringify(text)} ${style}`)
            assert.deepStrictEqual(describeCells(cells), describeCells(expected), JSON.stringify([text, start, end]))
            assert.strictEqual(after, JSON.stringify([[], '']), JSON.stringify([text, start, end, slice]))
            assert.ok(end === undefined || stringWidth(slice) <= end - start)
            //The negative columns count from the end
            if (start < total) assert.strictEqual(sliceAnsi(text, start - total, end), slice)
            if (end !== undefined && end > 0 && end < total) assert.strictEqual(sliceAnsi(text, start, end - total), slice)
        }
    })
})
