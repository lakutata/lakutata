/**
 * Derived from index.js of string-width 8.3.0 and of wrap-ansi 8.1.0 (MIT, see THIRD_PARTY_NOTICES.md): the width
 * rules of string-width, with the classes of the code points from a table of Unicode 16.0 (internal/WidthTable.ts)
 * instead of the regular expressions of the runtime, and the wrapping of wrap-ansi, on graphemes and whole escape
 * sequences instead of code points
 */

import {EMOJI, EXTEND, MODIFIER_BASE, PICTOGRAPHIC, PREPEND, SPACING_MARK, WIDE, ZERO, widthClass} from './internal/WidthTable.js'

/**
 * The options of `wrapAnsi`, with the defaults of wrap-ansi.
 */
export type WrapAnsiOptions = {
    /**
     * Whether a word longer than the columns is broken across lines: with `false`, it overflows its line.
     * @default false
     */
    hard?: boolean | undefined
    /**
     * Whether the lines break between the words (at the spaces): with `false`, they break at the columns, inside the
     * words.
     * @default true
     */
    wordWrap?: boolean | undefined
    /**
     * Whether the spaces at the start and at the end of the lines are removed (and a line of spaces only becomes empty).
     * @default true
     */
    trim?: boolean | undefined
}

/**
 * A part of a text: an escape sequence, or a grapheme with its width (and the escape sequences found inside it, if any)
 */
interface Piece {
    text: string
    width: number
    escape: boolean
}

/**
 * The graphemes of a text, at their index
 */
type Graphemes = Iterable<{ segment: string, index: number }>

/**
 * A hyperlink opened by an OSC 8 sequence: the sequence, and the one closing it (of the same introducer and terminator)
 */
interface Link {
    open: string
    close: string
}

/**
 * The SGR attributes in effect, by the group of the attribute: the parameters opening it and the code closing it
 */
type Styles = Map<string, { open: string, close: string }>

const PRINTABLE_ASCII: RegExp = /^[\x20-\x7E]*$/

const ESCAPE_INTRODUCER: RegExp = /[\x1B\x9B\x9D]/

const ZWJ: number = 0x200D

const VS16: number = 0xFE0F

const KEYCAP: number = 0x20E3

/**
 * The code closing a style of wrap-ansi (the `codes` of ansi-styles 6.2.3): the only styles it carries to the next line
 */
const WRAP_CLOSE: Map<number, number> = new Map([
    [1, 22], [2, 22], [3, 23], [4, 24], [53, 55], [7, 27], [8, 28], [9, 29],
    ...[30, 31, 32, 33, 34, 35, 36, 37, 90, 91, 92, 93, 94, 95, 96, 97].map((code: number): [number, number] => [code, 39]),
    ...[40, 41, 42, 43, 44, 45, 46, 47, 100, 101, 102, 103, 104, 105, 106, 107].map((code: number): [number, number] => [code, 49])
])

/**
 * The SGR codes opening an attribute: its group and the code closing it
 */
const SGR_OPEN: Map<number, [string, number]> = new Map([
    [1, ['bold', 22]], [2, ['dim', 22]], [3, ['italic', 23]], [4, ['underline', 24]], [21, ['underline', 24]],
    [5, ['blink', 25]], [6, ['blink', 25]], [7, ['inverse', 27]], [8, ['hidden', 28]], [9, ['strike', 29]],
    [51, ['frame', 54]], [52, ['frame', 54]], [53, ['overline', 55]], [73, ['script', 75]], [74, ['script', 75]],
    [38, ['color', 39]], [48, ['background', 49]], [58, ['underlineColor', 59]],
    ...[30, 31, 32, 33, 34, 35, 36, 37, 90, 91, 92, 93, 94, 95, 96, 97].map((code: number): [number, [string, number]] => [code, ['color', 39]]),
    ...[40, 41, 42, 43, 44, 45, 46, 47, 100, 101, 102, 103, 104, 105, 106, 107].map((code: number): [number, [string, number]] => [code, ['background', 49]])
])

/**
 * The SGR codes closing attributes: their groups
 */
const SGR_CLOSE: Map<number, string[]> = new Map([
    [22, ['bold', 'dim']], [23, ['italic']], [24, ['underline']], [25, ['blink']], [27, ['inverse']], [28, ['hidden']],
    [29, ['strike']], [39, ['color']], [49, ['background']], [54, ['frame']], [55, ['overline']], [59, ['underlineColor']],
    [75, ['script']]
])

let segmenter: Intl.Segmenter | null | undefined

/**
 * The index after a control sequence (CSI) whose parameters start at an index: after its final byte, or before the
 * character interrupting it (a sequence cut short, of no width either), or at the end of the text
 * @param text
 * @param index
 */
function controlSequenceEnd(text: string, index: number): number {
    while (index < text.length && text.charCodeAt(index) >= 0x30 && text.charCodeAt(index) <= 0x3F) index++
    while (index < text.length && text.charCodeAt(index) >= 0x20 && text.charCodeAt(index) <= 0x2F) index++
    return index < text.length && text.charCodeAt(index) >= 0x40 && text.charCodeAt(index) <= 0x7E ? index + 1 : index
}

/**
 * The index after a control string (OSC, DCS, SOS, PM, APC) whose payload starts at an index: after its terminator
 * (BEL, ESC \ or ST), or at an ESC or an OSC which aborts it (as the terminals do), or at the end of the text
 * @param text
 * @param index
 */
function controlStringEnd(text: string, index: number): number {
    for (; index < text.length; index++) {
        const code: number = text.charCodeAt(index)
        if (code === 0x07 || code === 0x9C) return index + 1
        if (code === 0x1B) return text.charCodeAt(index + 1) === 0x5C ? index + 2 : index
        if (code === 0x9D) return index
    }
    return index
}

/**
 * The index after the escape sequence starting at an index of a text, or -1 when none starts there
 * @param text
 * @param index
 */
function escapeEnd(text: string, index: number): number {
    const code: number = text.charCodeAt(index)
    if (code === 0x9B) return controlSequenceEnd(text, index + 1)
    if (code === 0x9D) return controlStringEnd(text, index + 1)
    if (code !== 0x1B) return -1
    const next: number = text.charCodeAt(index + 1)
    //ESC [ starts a CSI; ESC ], ESC P, ESC X, ESC ^ and ESC _ a control string
    if (next === 0x5B) return controlSequenceEnd(text, index + 2)
    if (next === 0x5D || next === 0x50 || next === 0x58 || next === 0x5E || next === 0x5F) return controlStringEnd(text, index + 2)
    //Any other escape sequence: intermediate bytes, then a final byte
    let end: number = index + 1
    while (end < text.length && text.charCodeAt(end) >= 0x20 && text.charCodeAt(end) <= 0x2F) end++
    return end < text.length && text.charCodeAt(end) >= 0x30 && text.charCodeAt(end) <= 0x7E ? end + 1 : -1
}

/**
 * Call a function with each escape sequence of a text
 * @param text
 * @param callback
 */
function forEachEscape(text: string, callback: (escape: string) => void): void {
    if (!ESCAPE_INTRODUCER.test(text)) return
    for (let index: number = 0; index < text.length; index++) {
        const end: number = escapeEnd(text, index)
        if (end < 0) continue
        callback(text.slice(index, end))
        index = end - 1
    }
}

/**
 * The text without its escape sequences, and the escape sequences with the index of the text they were at
 * @param text
 */
function splitEscapes(text: string): { visible: string, escapes: { at: number, text: string }[] } {
    const escapes: { at: number, text: string }[] = []
    if (!ESCAPE_INTRODUCER.test(text)) return {visible: text, escapes: escapes}
    let visible: string = ''
    let start: number = 0
    for (let index: number = 0; index < text.length; index++) {
        const end: number = escapeEnd(text, index)
        if (end < 0) continue
        visible += text.slice(start, index)
        escapes.push({at: visible.length, text: text.slice(index, end)})
        start = end
        index = end - 1
    }
    return {visible: visible + text.slice(start), escapes: escapes}
}

/**
 * The words of a text: its parts between the spaces, the spaces inside the escape sequences left as they are
 * @param text
 */
function splitSpaces(text: string): string[] {
    if (!ESCAPE_INTRODUCER.test(text)) return text.split(' ')
    const words: string[] = []
    let start: number = 0
    for (let index: number = 0; index < text.length; index++) {
        const end: number = escapeEnd(text, index)
        if (end >= 0) {
            index = end - 1
        } else if (text.charCodeAt(index) === 0x20) {
            words.push(text.slice(start, index))
            start = index + 1
        }
    }
    words.push(text.slice(start))
    return words
}

/**
 * The Hangul_Syllable_Type of a code point: L, V, T, LV, LVT, or none (the ranges are checked against the Unicode data
 * by scripts/unicode/width-table.mjs)
 * @param codePoint
 */
function hangulType(codePoint: number): string {
    if ((codePoint >= 0x1100 && codePoint <= 0x115F) || (codePoint >= 0xA960 && codePoint <= 0xA97C)) return 'L'
    if ((codePoint >= 0x1160 && codePoint <= 0x11A7) || (codePoint >= 0xD7B0 && codePoint <= 0xD7C6)) return 'V'
    if ((codePoint >= 0x11A8 && codePoint <= 0x11FF) || (codePoint >= 0xD7CB && codePoint <= 0xD7FB)) return 'T'
    if (codePoint >= 0xAC00 && codePoint <= 0xD7A3) return (codePoint - 0xAC00) % 28 ? 'LVT' : 'LV'
    return ''
}

/**
 * The Grapheme_Cluster_Break of a code point among L, V, T, LV and LVT: its Hangul_Syllable_Type, and V for the
 * Kirat Rai vowel signs which join each other
 * @param codePoint
 */
const conjoiningType = (codePoint: number): string => codePoint === 0x16D63 || (codePoint >= 0x16D67 && codePoint <= 0x16D6A) ? 'V' : hangulType(codePoint)

const isRegionalIndicator = (codePoint: number): boolean => codePoint >= 0x1F1E6 && codePoint <= 0x1F1FF

const isEmojiModifier = (codePoint: number): boolean => codePoint >= 0x1F3FB && codePoint <= 0x1F3FF

const isKeycapBase = (codePoint: number): boolean => codePoint === 0x23 || codePoint === 0x2A || (codePoint >= 0x30 && codePoint <= 0x39)

/**
 * The graphemes of a text without Intl.Segmenter: code point by code point, with the extending code points (the
 * combining marks, the variation selectors, the tags, the emoji modifiers…), the spacing marks and the joiners attached
 * to the code point before them, the prepended ones to the code point after them, the pictographs after a ZWJ to the
 * sequence they join, the regional indicators by pairs and the Hangul jamo by syllables; a control, a line or paragraph
 * separator, or another code point of no width (but those) stands alone. The Indic conjuncts (consonants joined by a
 * virama) are left apart
 * @param text
 */
function* fallbackGraphemes(text: string): Generator<{ segment: string, index: number }> {
    let start: number = 0
    let previous: number = -1
    let previousControl: boolean = true
    let previousPrepend: boolean = false
    let regionalIndicators: number = 0
    //After a pictograph and its extending code points (pictograph), and after a ZWJ there (joining)
    let pictograph: boolean = false
    let joining: boolean = false
    for (let index: number = 0; index < text.length;) {
        const codePoint: number = text.codePointAt(index) as number
        const classes: number = widthClass(codePoint)
        const previousHangul: string = conjoiningType(previous)
        const hangul: string = conjoiningType(codePoint)
        const extending: boolean = !!(classes & EXTEND)
        const control: boolean = (!!(classes & ZERO) && !extending && !(classes & PREPEND) && codePoint !== ZWJ) || codePoint === 0x2028 || codePoint === 0x2029
        const attached: boolean = !previousControl && !control && (
            extending
            || previousPrepend
            || !!(classes & SPACING_MARK)
            || codePoint === ZWJ
            || (joining && !!(classes & PICTOGRAPHIC))
            || (isRegionalIndicator(codePoint) && regionalIndicators % 2 === 1 && isRegionalIndicator(previous))
            || (previousHangul === 'L' && hangul !== '' && hangul !== 'T')
            || ((previousHangul === 'V' || previousHangul === 'LV') && (hangul === 'V' || hangul === 'T'))
            || ((previousHangul === 'T' || previousHangul === 'LVT') && hangul === 'T')
        )
        if (index > start && !attached) {
            yield {segment: text.slice(start, index), index: start}
            start = index
            regionalIndicators = 0
        }
        if (isRegionalIndicator(codePoint)) regionalIndicators++
        joining = codePoint === ZWJ && pictograph
        pictograph = !!(classes & PICTOGRAPHIC) || (pictograph && extending)
        previous = codePoint
        previousControl = control
        previousPrepend = !!(classes & PREPEND)
        index += codePoint > 0xFFFF ? 2 : 1
    }
    if (text.length > start) yield {segment: text.slice(start), index: start}
}

/**
 * The graphemes of a text: by Intl.Segmenter when the runtime has it
 * @param text
 */
function graphemes(text: string): Graphemes {
    if (segmenter === undefined) segmenter = typeof Intl === 'object' && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity: 'grapheme'}) : null
    return segmenter ? segmenter.segment(text) : fallbackGraphemes(text)
}

/**
 * The width of a visible code point by its classes
 * @param classes
 */
const columnsOf = (classes: number): number => classes & WIDE ? 2 : 1

/**
 * Whether a grapheme, from its first visible code point, is an emoji of two columns: a keycap, a flag (a pair of
 * regional indicators), an emoji in emoji presentation (VS16), an emoji modifier sequence, or a ZWJ sequence of
 * pictographs (the single code points of emoji presentation are East_Asian_Width W)
 * @param codePoints
 * @param classes
 * @param base
 */
function isEmojiSequence(codePoints: number[], classes: number[], base: number): boolean {
    const first: number = codePoints[base]
    const second: number | undefined = codePoints[base + 1]
    if (second === undefined) return false
    if (isKeycapBase(first)) return second === KEYCAP || (second === VS16 && codePoints[base + 2] === KEYCAP)
    if (isRegionalIndicator(first)) return isRegionalIndicator(second)
    if (second === VS16 && classes[base] & EMOJI) return true
    if (isEmojiModifier(second) && classes[base] & MODIFIER_BASE) return true
    if (!codePoints.includes(ZWJ, base)) return false
    let pictographs: number = 0
    for (let index: number = base; index < codePoints.length; index++) if (classes[index] & PICTOGRAPHIC) pictographs++
    return pictographs >= 2
}

/**
 * The width of a grapheme beginning with Hangul jamo: two columns for each L V or L V T syllable, the other jamo and
 * the code points after them by their own width; undefined for a grapheme not beginning with a jamo
 * @param codePoints
 * @param classes
 * @param base
 */
function hangulWidth(codePoints: number[], classes: number[], base: number): number | undefined {
    const visible: number[] = []
    for (let index: number = base; index < codePoints.length; index++) if (!(classes[index] & ZERO)) visible.push(index)
    const type = (position: number): string => position < visible.length ? hangulType(codePoints[visible[position]]) : ''
    const isJamo = (position: number): boolean => type(position) === 'L' || type(position) === 'V' || type(position) === 'T'
    if (!isJamo(0)) return undefined
    let width: number = 0
    for (let position: number = 0; position < visible.length; position++) {
        if (!isJamo(position)) {
            for (; position < visible.length; position++) width += columnsOf(classes[visible[position]])
            return width
        }
        if (type(position) === 'L' && type(position + 1) === 'V') {
            width += 2
            position += type(position + 2) === 'T' ? 2 : 1
            continue
        }
        width += columnsOf(classes[visible[position]])
    }
    return width
}

/**
 * The width of a grapheme: 0 when it has nothing visible (default ignorable code points, controls, formats,
 * nonspacing and enclosing marks, surrogates), 2 for an emoji, else the width of its first visible code point (2 for
 * East_Asian_Width W and F), plus that of the spacing marks and of the halfwidth and fullwidth forms after it
 * @param segment
 */
function graphemeWidth(segment: string): number {
    const first: number = segment.codePointAt(0) as number
    if (segment.length === 1 || (segment.length === 2 && first > 0xFFFF)) {
        const classes: number = widthClass(first)
        return classes & ZERO ? 0 : columnsOf(classes)
    }
    const codePoints: number[] = []
    const classes: number[] = []
    for (const character of segment) {
        const codePoint: number = character.codePointAt(0) as number
        codePoints.push(codePoint)
        classes.push(widthClass(codePoint))
    }
    let base: number = 0
    while (base < codePoints.length && classes[base] & ZERO) base++
    if (base === codePoints.length) return 0
    if (isEmojiSequence(codePoints, classes, base)) return 2
    const hangul: number | undefined = hangulWidth(codePoints, classes, base)
    if (hangul !== undefined) return hangul
    let width: number = columnsOf(classes[base])
    for (let index: number = base + 1; index < codePoints.length; index++) {
        if (classes[index] & SPACING_MARK || (codePoints[index] >= 0xFF00 && codePoints[index] <= 0xFFEF)) width += columnsOf(classes[index])
    }
    return width
}

/**
 * The escape sequences and the graphemes of a text, in order. The graphemes are those of the text without its escape
 * sequences: an escape sequence inside a grapheme stays inside it
 * @param text
 */
function piecesOf(text: string): Piece[] {
    const {visible, escapes} = splitEscapes(text)
    const pieces: Piece[] = []
    let next: number = 0
    for (const {segment, index} of graphemes(visible)) {
        const end: number = index + segment.length
        while (next < escapes.length && escapes[next].at <= index) pieces.push({text: escapes[next++].text, width: 0, escape: true})
        let raw: string = segment
        if (next < escapes.length && escapes[next].at < end) {
            raw = ''
            let from: number = index
            for (; next < escapes.length && escapes[next].at < end; next++) {
                raw += visible.slice(from, escapes[next].at) + escapes[next].text
                from = escapes[next].at
            }
            raw += visible.slice(from, end)
        }
        pieces.push({text: raw, width: graphemeWidth(segment), escape: false})
    }
    for (; next < escapes.length; next++) pieces.push({text: escapes[next].text, width: 0, escape: true})
    return pieces
}

/**
 * The parameters of an SGR sequence (CSI … m without private or intermediate bytes), or undefined for another sequence
 * @param escape
 */
function sgrParameters(escape: string): string | undefined {
    const match: RegExpExecArray | null = /^(?:\x1B\[|\x9B)([\d;:]*)m$/.exec(escape)
    return match ? match[1] : undefined
}

/**
 * The hyperlink an OSC 8 sequence opens (undefined when it closes one), or null for another sequence
 * @param escape
 */
function hyperlink(escape: string): Link | undefined | null {
    const match: RegExpExecArray | null = /^(\x1B\]|\x9D)8;([^;]*);(.*?)(\x07|\x1B\\|\x9C)$/s.exec(escape)
    if (!match) return null
    return match[3] ? {open: escape, close: `${match[1]}8;;${match[4]}`} : undefined
}

/**
 * Apply the parameters of an SGR sequence to the attributes in effect
 * @param styles
 * @param parameters
 */
function applySgr(styles: Styles, parameters: string): void {
    const list: string[] = parameters.split(';')
    for (let index: number = 0; index < list.length; index++) {
        const parameter: string = list[index]
        const code: number = parameter === '' ? 0 : parseInt(parameter, 10)
        if (code === 0) {
            styles.clear()
            continue
        }
        const closed: string[] | undefined = SGR_CLOSE.get(code)
        if (closed) {
            closed.forEach((group: string): boolean => styles.delete(group))
            continue
        }
        const opened: [string, number] | undefined = SGR_OPEN.get(code)
        if (!opened) continue
        let open: string = parameter
        //38, 48 and 58 take a color after them: 5;n or 2;r;g;b (unless given with colons, in the same parameter)
        if ((code === 38 || code === 48 || code === 58) && !parameter.includes(':')) {
            const count: number = list[index + 1] === '5' ? 3 : list[index + 1] === '2' ? 5 : 1
            open = list.slice(index, index + count).join(';')
            index += count - 1
        }
        styles.delete(opened[0])
        styles.set(opened[0], {open: open, close: String(opened[1])})
    }
}

/**
 * Get the display width of a text in a terminal: the number of columns it takes.
 *
 * The East Asian wide and fullwidth characters (CJK, Hangul, fullwidth forms) take two columns, the ambiguous ones
 * one; the combining marks, the zero-width characters (ZWSP, ZWNJ, ZWJ, BOM, the variation selectors and the other
 * default ignorable code points), the control characters (tab included) and the ANSI escape sequences (SGR styles,
 * OSC 8 hyperlinks ended by BEL or ESC \) take none. An emoji takes two columns, whether a single emoji or a
 * sequence: a ZWJ sequence, a keycap, a flag, a skin tone modifier sequence, an emoji in emoji presentation (VS16).
 *
 * The text is measured by graphemes (as the terminals draw it): by `Intl.Segmenter` when the runtime has it, else by a
 * simpler segmentation keeping the combining marks, the emoji sequences and the Hangul syllables together. The
 * classes of the characters come from a table of Unicode 16.0, the same on every runtime: only an emoji sequence newer
 * than the Unicode data of the runtime may be split into its parts by `Intl.Segmenter` (and an Indic conjunct, one
 * grapheme since Unicode 15.1, is two before it and without `Intl.Segmenter`).
 * @param text The text to measure; it may contain ANSI escape sequences.
 * @returns The number of columns.
 * @example
 * ```typescript
 * import {stringWidth} from 'lakutata/utils'
 *
 * console.log(stringWidth('abc'))
 * //3
 * console.log(stringWidth('古池や'))
 * //6
 * console.log(stringWidth('\x1b[31mred\x1b[39m'))
 * //3
 * console.log(stringWidth('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'))
 * //2
 * ```
 */
export function stringWidth(text: string): number {
    if (typeof text !== 'string' || !text) return 0
    if (PRINTABLE_ASCII.test(text)) return text.length
    const {visible} = splitEscapes(text)
    if (PRINTABLE_ASCII.test(visible)) return visible.length
    let width: number = 0
    for (const {segment} of graphemes(visible)) width += graphemeWidth(segment)
    return width
}

/**
 * Wrap a long word across lines (on graphemes, the escape sequences kept whole)
 * @param rows
 * @param word
 * @param columns
 */
function wrapWord(rows: string[], word: string, columns: number): void {
    const pieces: Piece[] = piecesOf(word)
    let visible: number = stringWidth(rows[rows.length - 1])
    pieces.forEach((piece: Piece, index: number): void => {
        if (piece.escape) {
            rows[rows.length - 1] += piece.text
            return
        }
        if (visible + piece.width <= columns) {
            rows[rows.length - 1] += piece.text
        } else {
            rows.push(piece.text)
            visible = 0
        }
        visible += piece.width
        if (visible === columns && index < pieces.length - 1) {
            rows.push('')
            visible = 0
        }
    })
    //The last row may hold escape sequences only
    if (!visible && rows[rows.length - 1].length > 0 && rows.length > 1) rows[rows.length - 2] += rows.pop()
}

/**
 * Remove the spaces at the end of a row, the escape sequences after them kept
 * @param row
 */
function trimRowEnd(row: string): string {
    const words: string[] = splitSpaces(row)
    let last: number = words.length
    while (last > 0 && stringWidth(words[last - 1]) === 0) last--
    if (last === words.length) return row
    return words.slice(0, last).join(' ') + words.slice(last).join('')
}

/**
 * Join the rows of a line, the style (the last single SGR code, as wrap-ansi tracks it) and the hyperlink in effect
 * closed at the end of a row and opened again at the start of the next one
 * @param rows
 */
function joinRows(rows: string[]): string {
    let code: number | undefined
    let link: Link | undefined
    const close = (): string => (link ? link.close : '') + (code && WRAP_CLOSE.has(code) ? `\x1B[${WRAP_CLOSE.get(code)}m` : '')
    const reopen = (): string => (code && WRAP_CLOSE.has(code) ? `\x1B[${code}m` : '') + (link ? link.open : '')
    let output: string = ''
    rows.forEach((row: string, index: number): void => {
        //After a line break: an empty row before another closes again, as wrap-ansi does
        if (index > 0) output += '\n' + (row === '' && index < rows.length - 1 ? close() : reopen())
        if (!row) return
        output += row
        forEachEscape(row, (escape: string): void => {
            const parameters: string | undefined = sgrParameters(escape)
            if (parameters !== undefined) {
                if (/^\d*$/.test(parameters)) {
                    const value: number = parameters ? Number(parameters) : 0
                    code = value === 39 ? undefined : value
                }
                return
            }
            const opened: Link | undefined | null = hyperlink(escape)
            if (opened !== null) link = opened
        })
        if (index < rows.length - 1) output += close()
    })
    return output
}

/**
 * Wrap a line (without line breaks)
 * @param line
 * @param columns
 * @param options
 */
function wrapLine(line: string, columns: number, options: WrapAnsiOptions): string {
    if (options.trim !== false && line.trim() === '') return ''
    const words: string[] = splitSpaces(line)
    const lengths: number[] = words.map((word: string): number => stringWidth(word))
    let rows: string[] = ['']
    for (let index: number = 0; index < words.length; index++) {
        const word: string = words[index]
        if (options.trim !== false) rows[rows.length - 1] = rows[rows.length - 1].trimStart()
        let rowLength: number = stringWidth(rows[rows.length - 1])
        if (index !== 0) {
            if (rowLength >= columns && (options.wordWrap === false || options.trim === false)) {
                //A new word on a full row: a new row
                rows.push('')
                rowLength = 0
            }
            if (rowLength > 0 || options.trim === false) {
                rows[rows.length - 1] += ' '
                rowLength++
            }
        }
        //Hard wrapping: no row longer than the columns
        if (options.hard && lengths[index] > columns) {
            const remainingColumns: number = columns - rowLength
            const breaksStartingThisLine: number = 1 + Math.floor((lengths[index] - remainingColumns - 1) / columns)
            const breaksStartingNextLine: number = Math.floor((lengths[index] - 1) / columns)
            if (breaksStartingNextLine < breaksStartingThisLine) rows.push('')
            wrapWord(rows, word, columns)
            continue
        }
        if (rowLength + lengths[index] > columns && rowLength > 0 && lengths[index] > 0) {
            if (options.wordWrap === false && rowLength < columns) {
                wrapWord(rows, word, columns)
                continue
            }
            rows.push('')
        }
        if (rowLength + lengths[index] > columns && options.wordWrap === false) {
            wrapWord(rows, word, columns)
            continue
        }
        rows[rows.length - 1] += word
    }
    if (options.trim !== false) rows = rows.map((row: string): string => trimRowEnd(row))
    return joinRows(rows)
}

/**
 * Wrap a text to a number of columns, by display width (as `stringWidth` measures it), with the semantics and the
 * defaults of wrap-ansi: the lines break between the words, a word longer than the columns overflows its line (unless
 * `hard`), and the spaces around the lines are trimmed. The ANSI style in effect at the end of a line (the last SGR
 * code of a single parameter, such as `\x1b[31m`) and the OSC 8 hyperlink are closed there and opened again on the
 * next line.
 *
 * Like wrap-ansi, the text is first normalized to NFC, and `\r\n` becomes `\n`; each line of the text is wrapped on its
 * own. A long word is broken between graphemes, never inside an emoji sequence or an escape sequence.
 * @param text The text to wrap; it may contain line breaks and ANSI escape sequences.
 * @param columns The number of columns of the lines.
 * @param options Whether a long word is broken (`hard`), whether the lines break between the words (`wordWrap`), and
 * whether the spaces around the lines are removed (`trim`).
 * @returns The wrapped text, its lines separated by `\n`.
 * @example
 * ```typescript
 * import {wrapAnsi} from 'lakutata/utils'
 *
 * console.log(JSON.stringify(wrapAnsi('The quick brown fox', 10)))
 * //"The quick\nbrown fox"
 * console.log(JSON.stringify(wrapAnsi('\x1b[31mred text\x1b[39m', 4)))
 * //"\u001b[31mred\u001b[39m\n\u001b[31mtext\u001b[39m"
 * console.log(JSON.stringify(wrapAnsi('abcdefgh', 3, {hard: true})))
 * //"abc\ndef\ngh"
 * ```
 */
export function wrapAnsi(text: string, columns: number, options: WrapAnsiOptions = {}): string {
    return String(text)
        .normalize()
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line: string): string => wrapLine(line, columns, options))
        .join('\n')
}

/**
 * A column of a slice: from the end when negative, 0 for NaN
 * @param value
 * @param total
 */
function sliceColumn(value: number, total: number): number {
    const column: number = Number.isNaN(value) ? 0 : Math.trunc(value)
    return column < 0 ? Math.max(0, total + column) : column
}

/**
 * Slice a text by display columns (as `stringWidth` measures them), like slice-ansi: the characters from the column
 * `start` to the column `end` (excluded). A wide character the slice would cut in half is left out, at either end. The
 * ANSI styles (SGR) and the OSC 8 hyperlink in effect at the start of the slice are opened at its start, and those in
 * effect at its end are closed there; the other escape sequences are kept inside the slice only.
 *
 * Negative columns count from the end of the text, as with `String.prototype.slice`.
 * @param text The text to slice; it may contain ANSI escape sequences.
 * @param start The first column of the slice.
 * @param end The column after the slice; the end of the text when left out.
 * @returns The slice, with its styles opened and closed; an empty string when it has no character.
 * @example
 * ```typescript
 * import {sliceAnsi} from 'lakutata/utils'
 *
 * console.log(sliceAnsi('hello world', 6))
 * //world
 * console.log(sliceAnsi('古池や', 2, 4))
 * //池
 * console.log(JSON.stringify(sliceAnsi('\x1b[1m\x1b[31mbold red\x1b[39m\x1b[22m', 5)))
 * //"\u001b[1m\u001b[31mred\u001b[39m\u001b[22m"
 * ```
 */
export function sliceAnsi(text: string, start: number, end?: number): string {
    const pieces: Piece[] = piecesOf(String(text))
    const total: number = pieces.reduce((sum: number, piece: Piece): number => sum + piece.width, 0)
    const from: number = sliceColumn(start, total)
    const to: number = end === undefined ? Infinity : sliceColumn(end, total)
    const styles: Styles = new Map()
    let link: Link | undefined
    const track = (escape: string): void => {
        const parameters: string | undefined = sgrParameters(escape)
        if (parameters !== undefined) return applySgr(styles, parameters)
        const opened: Link | undefined | null = hyperlink(escape)
        if (opened !== null) link = opened
    }
    let column: number = 0
    let output: string = ''
    let started: boolean = false
    for (const piece of pieces) {
        if (column >= to) break
        if (piece.escape) {
            if (started) output += piece.text
            track(piece.text)
            continue
        }
        const included: boolean = column >= from && (piece.width ? column + piece.width <= to : column < to)
        if (!included && column >= from) break
        if (included && !started) {
            started = true
            styles.forEach(({open}: { open: string }): void => {
                output += `\x1B[${open}m`
            })
            if (link) output += link.open
        }
        if (included) output += piece.text
        forEachEscape(piece.text, track)
        column += piece.width
    }
    if (!started) return ''
    if (link) output += link.close
    const closes: string[] = [...styles.values()].map(({close}: { close: string }): string => `\x1B[${close}m`).reverse()
    return output + [...new Set(closes)].join('')
}
