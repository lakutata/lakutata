/**
 * Derived from lib/parse.js and lib/unicode.js of json5 2.2.3 (MIT, see THIRD_PARTY_NOTICES.md): the parser shared by
 * JSON5 and JSONC, and the tables of the identifier characters of json5 (Unicode 10), encoded as ranges
 */
/**
 * The code points from U+0080 which start an identifier in JSON5, as json5 2.2.3 reads them: the letters (Lu, Ll, Lt,
 * Lm, Lo) and the letter numbers (Nl) of Unicode 10.0, the categories of ECMAScript 5.1. Each range is written as the
 * distance from the end of the previous one (U+007F before the first) and its length less one, in base 36; generated
 * from the tables of json5, so that a key written unquoted is one json5 reads.
 */
const ID_START: string = '17 0 b 0 5 0 6 m 2 u 2 cp 5 b f 4 8 0 2 0 3m 4 2 1 3 3 2 0 7 0 2 2 2 0 2 j 2 2a 2 3u 9 4l 2 11 3 0 8 12 21 q ' +
    '6 2 1a 16 10 1 2 2q 2 0 g 1 8 1 b 2 3 0 h 0 2 t u 2g c 0 p w a 1 5 0 6 l 5 0 a 0 4 0 o o 8 a 1i k 2 7 1z 1h ' +
    '4 0 j 0 8 9 g f 5 7 3 1 3 l 2 6 2 0 4 3 4 0 h 0 e 1 2 2 f 1 b 0 9 5 5 1 3 l 2 6 2 1 2 1 2 1 w 3 2 0 k 2 h 8 ' +
    '2 2 2 l 2 6 2 1 2 4 4 0 j 0 g 1 o 0 c 7 3 1 3 l 2 6 2 1 2 4 4 0 v 1 2 2 g 0 i 0 2 5 4 2 2 3 4 1 2 0 2 1 4 1 ' +
    '4 2 4 b n 0 1h 7 2 2 2 m 2 f 4 0 r 2 6 1 v 0 5 7 2 2 2 m 2 9 2 4 4 0 x 0 2 1 g 1 j 7 2 2 2 14 3 0 h 0 6 2 9 ' +
    '2 p 5 6 h 4 n 2 8 2 0 3 6 1n 1b 2 1 d 6 1n 1 2 0 3 1 2 0 3 0 7 3 2 6 2 2 2 0 2 0 3 1 2 3 2 1 a 0 3 4 2 0 m 3 ' +
    'x 0 1s 7 2 z s 4 38 16 l 0 h 5 5 3 4 0 4 1 8 2 5 c d 0 i 11 2 0 6 0 3 16 2 98 2 3 3 6 2 0 2 3 3 14 2 3 3 w 2 ' +
    '3 3 6 2 0 2 3 3 e 2 1k 2 3 3 1u 12 f h 2d 3 5 4 h7 3 g 2 p 6 22 4 a 8 c 2 3 f h f h f c 2 2 g 1f 10 0 5 0 1w ' +
    '2f 9 4 3 x 2 0 6 1x b u 1e t 3 4 c 17 5 p 1j m a 1g 2b 0 2m 1a i 6 1k t e 1 b 17 r z 16 2 b z 3 8 2p 3 2 3 4 ' +
    '1 a 5b 1t 7p 3 5 3 11 3 5 3 7 2 0 2 0 2 0 2 u 3 1g 2 6 2 0 4 2 2 6 4 3 3 5 5 c 6 2 2 6 39 0 e 0 h c 2u 0 5 0 ' +
    '3 9 2 0 4 4 7 0 2 0 2 0 2 3 2 a 3 3 6 4 5 0 i 14 22g 1a 2 1a 2 3o 7 3 4 1 d 11 2 0 6 0 3 1j 8 0 h m a 6 2 6 ' +
    '2 6 2 6 2 6 2 6 2 6 2 6 29 0 d2 2 q 8 8 4 3 4 5 2d 7 2 2 2h 2 3 6 15 3 2l i q 1i f e9 52t 23 g6i m wc 1w 19 ' +
    '3 7g 4 f b 1 l 1a h u 3 27 14 8 3 2u 3 z 2 7 1s a 2 2 2 3 2 m u 1f f 1d 1r 5 4 0 2 0 d r b m q s 8 1a t 0 h ' +
    '4 2 9 b 4 2 14 o 2 2 7 l m 4 0 4 1d 2 0 4 1 3 4 3 0 2 0 p 2 3 a 8 2 d 5 3 5 3 5 a 6 2 6 2 16 2 9 b 36 u 8mb ' +
    'd m 5 1c 6it a5 3 2x 13 6 d 4 6 0 2 9 2 c 2 4 2 0 2 1 2 1 2 2z y a2 j 1r 3 1h 15 b 39 4 2 3q 11 p 7 p c 2g 4 ' +
    '5 3 5 3 5 3 2 10 b 2 p 2 i 2 1 2 e 3 d z 3e 1y 1g 7g s 4 1c 1c v e t 6 11 b t 3 z 5 7 2 4 17 4d j z 5 z 5 13 ' +
    '9 1f 4d 8m a l b 7 49 5 3 0 2 17 2 1 4 0 3 m b m a u 1u i 2 1 b l b p 1z 1j 7 1 1t 0 g 3 2 2 2 q 19 s 4 s 10 ' +
    '7 2 r s 1h b l b i e h 33 20 1k 1e e 1e lt 1g 24 18 x o r z 16 y 4 0 d 1b f 3 m 0 2 0 10 h 2 o 2d 6 2 0 2 3 ' +
    '2 e 2 9 8 1a 13 7 3 1 3 l 2 6 2 1 2 4 4 0 j 0 d 4 4f 1g j 3 1i 1b l 1 2 0 55 1a 16 3 11 1b l 0 1o 16 2e p av ' +
    '1r w 0 75 0 b 13 8 0 m 0 c 13 3 3 1j 1k 7c 8 2 10 i 0 1e t 35 6 2 1 2 11 m 0 je pl 2v 32 i 5f 24d tq 34i g6 ' +
    '6nu fs 8 u 36 t j 1b h 3 w k 6 i oh 1w c 0 1v c 1t 1 v 4q4 k ky 7bi 7y 2a az 1s5 2y 6 c 4 8 8 9 4mf 2c 2 1y ' +
    '2 1 3 0 3 1 3 3 2 b 2 0 2 6 2 1s 2 3 3 7 2 6 2 r 2 3 2 4 2 0 4 6 2 9f 3 o 2 o 2 u 2 o 2 u 2 o 2 u 2 o 2 u 2 ' +
    'o 2 7 379 5g 1o 1v xp 3 2 q 2 1 2 0 3 0 2 9 2 3 2 0 2 0 7 0 5 0 2 0 2 0 2 2 2 1 2 0 3 0 2 0 2 0 2 0 2 0 2 1 ' +
    '2 0 3 3 2 6 2 3 2 3 2 0 2 9 2 g 6 2 2 4 2 g 3et wye 16 378 c 65 3 4g1 f 5rk 2e8 f1'

/**
 * The code points from U+0080 which continue an identifier, as json5 2.2.3 reads them: the ones of ID_START, the marks
 * (Mn, Mc), the decimal digits (Nd), the connector punctuation (Pc) of Unicode 10.0, the zero width non-joiner and
 * joiner; written as ID_START
 */
const ID_PART: string = '17 0 b 0 5 0 6 m 2 u 2 cp 5 b f 4 8 0 2 0 i 38 2 1 3 3 2 0 7 0 2 2 2 0 2 j 2 2a 2 3u 2 4 3 4l 2 11 3 0 8 12 ' +
    'a 18 2 0 2 1 2 1 2 0 9 q 6 2 u a 6 21 5 2t 2 7 3 9 2 i 3 0 h 1m 3 2s f 1h 5 0 6 19 j r 5 a 1i k 2 7 n d 2 3k ' +
    '3 9 2 i 2 7 3 1 3 l 2 6 2 0 4 3 3 8 3 1 3 3 9 0 5 1 2 4 3 b b 0 5 2 2 5 5 1 3 l 2 6 2 1 2 1 2 1 3 0 2 4 5 1 ' +
    '3 2 4 0 8 3 2 0 8 f c 2 2 8 2 2 2 l 2 6 2 1 2 4 3 9 2 2 2 2 3 0 g 3 3 9 a 6 2 2 2 7 3 1 3 l 2 6 2 1 2 4 3 8 ' +
    '3 1 3 2 9 1 5 1 2 4 3 9 2 0 h 1 2 5 4 2 2 3 4 1 2 0 2 1 4 1 4 2 4 b 5 4 4 2 2 3 3 0 7 0 f 9 h 3 2 7 2 2 2 m ' +
    '2 f 4 7 2 2 2 3 8 1 2 2 6 3 3 9 h 3 2 7 2 2 2 m 2 9 2 4 3 8 2 2 2 3 8 1 8 0 2 3 3 9 2 1 e 3 2 7 2 2 2 1e 2 2 ' +
    '2 4 6 3 8 4 3 9 b 5 3 1 2 h 4 n 2 8 2 0 3 6 4 0 5 5 2 0 2 7 7 9 3 1 e 1l 6 e 2 9 14 1 2 0 3 1 2 0 3 0 7 3 2 ' +
    '6 2 2 2 0 2 0 3 1 2 c 2 2 3 4 2 0 2 5 3 9 3 3 x 0 o 1 7 9 c 0 2 0 2 0 5 9 2 z 5 j 2 h 2 z a 0 1m 21 7 25 3 ' +
    '11 2 0 6 0 3 16 2 98 2 3 3 6 2 0 2 3 3 14 2 3 3 w 2 3 3 6 2 0 2 3 3 e 2 1k 2 3 3 1u 3 2 x f h 2d 3 5 4 h7 3 ' +
    'g 2 p 6 22 4 a 8 c 2 6 c k c j d c 2 2 2 1 d 2b 4 0 5 1 3 9 y 2 3 9 7 2f 9 16 6 1x b u 2 b 5 b b 13 3 4 c 17 ' +
    '5 p 7 9 13 r 5 1q 2 s 3 a 7 9 e 0 9 d 1v 23 5 9 i 8 d 37 d 1j 9 9 4 1c 3 8 20 2 2 11 7 6x 2 7u 3 5 3 11 3 5 ' +
    '3 7 2 0 2 0 2 0 2 u 3 1g 2 6 2 0 4 2 2 6 4 3 3 5 5 c 6 2 2 6 g 1 1e 1 k 0 t 0 e 0 h c 1g c 5 0 4 b i 0 5 0 3 ' +
    '9 2 0 4 4 7 0 2 0 2 0 2 3 2 a 3 3 6 4 5 0 i 14 22g 1a 2 1a 2 3o 7 8 d 11 2 0 6 0 3 1j 8 0 g n a 6 2 6 2 6 2 ' +
    '6 2 6 2 6 2 6 2 6 2 v 1c 0 d2 2 q e 2 4 3 4 5 2d 3 1 3 2 2 2h 2 3 6 15 3 2l i q 1i f e9 52t 23 g6i m wc 1w ' +
    '19 3 7g 4 r l 1b 5 9 2 36 12 8 3 2u 3 z 2 7 1s 1c p 1f d 1x b 9 7 n 4 0 2 0 3 19 3 z d s 4 1s f a 7 u 2 1i a ' +
    'd 3 9 7 m 4 20 p 2 3 f 3 4 b 5 3 5 3 5 a 6 2 6 2 16 2 9 b 3e 2 1 3 9 7 8mb d m 5 1c 6it a5 3 2x 13 6 d 4 6 b ' +
    '2 c 2 4 2 0 2 1 2 1 2 2z y a2 j 1r 3 1h 15 b 5 f h f 4 1 p 2 x 4 2 3q k 9 8 p 5 0 2 p c 2g 4 5 3 5 3 5 3 2 ' +
    '10 b 2 p 2 i 2 1 2 e 3 d z 3e 1y 1g 3t 0 3n s 4 1c g 0 w v e t 6 16 6 t 3 z 5 7 2 4 17 4d 3 9 7 z 5 z 5 13 9 ' +
    '1f 4d 8m a l b 7 49 5 3 0 2 17 2 1 4 0 3 m b m a u 1u i 2 1 b l b p 1z 1j 7 1 1t 3 2 1 6 7 2 2 2 q 5 2 5 0 x ' +
    's 4 s 10 7 2 t q 1h b l b i e h 33 20 1k 1e e 1e lq 1y w 9 g 1n m o 8 9 7 1g 2 9 h z 3 0 a 1w 6 2 4 a 2 0 10 ' +
    'h 2 10 7 0 1u 6 2 0 2 3 2 e 2 9 8 1m 6 9 7 3 2 7 3 1 3 l 2 6 2 1 2 4 3 8 3 1 3 2 3 0 7 0 6 6 3 6 4 4 3w 22 6 ' +
    '9 13 1x 2 0 9 9 4n 1h 3 8 o 5 z 1s 4 0 c 9 13 1j 9 9 1j p 4 e 5 9 9z 21 m 0 75 1q 9 0 9 1f 3 j 13 1k 7c 8 2 ' +
    '18 2 8 g 9 p t 3 l 2 d 22 6 2 1 2 17 4 0 2 1 2 8 9 9 iv pl 2v 32 i 5f 24d tq 34i g6 6nu fs 8 u 2 9 2v t 3 4 ' +
    'c 1i a 3 d 9 a k 6 i oh 1w c 1a h g 1t 1 v 4q4 k ky 7bi 7y 2a az 1s5 2y 6 c 4 8 8 9 4 1 43r 4 4 5 9 7 3 6 v ' +
    '3 45 2 cc 2c 2 1y 2 1 3 0 3 1 3 3 2 b 2 0 2 6 2 1s 2 3 3 7 2 6 2 r 2 3 2 4 2 0 4 6 2 9f 3 o 2 o 2 u 2 o 2 u ' +
    '2 o 2 u 2 o 2 u 2 o 2 7 3 1d e9 1i 5 1d 9 0 f 0 n 4 2 e 11t 6 2 g 3 6 2 1 2 4 1jq 5g c 6 16 22 6 9 x3 3 2 q ' +
    '2 1 2 0 3 0 2 9 2 3 2 0 2 0 7 0 5 0 2 0 2 0 2 2 2 1 2 0 3 0 2 0 2 0 2 0 2 0 2 1 2 0 3 3 2 6 2 3 2 3 2 0 2 9 ' +
    '2 g 6 2 2 4 2 g 3et wye 16 378 c 65 3 4g1 f 5rk 2e8 f1 fhlv 6n'

/**
 * The ranges of ID_START and ID_PART, decoded when first used: the first and the last code point of each range
 */
let idStartRanges: number[] | undefined
let idPartRanges: number[] | undefined

/**
 * Decode the ranges of a table
 * @param table
 */
function decodeRanges(table: string): number[] {
    const numbers: string[] = table.split(' ')
    const ranges: number[] = []
    let end: number = 0x7F
    for (let index: number = 0; index < numbers.length; index += 2) {
        const start: number = end + parseInt(numbers[index], 36)
        end = start + parseInt(numbers[index + 1], 36)
        ranges.push(start, end)
    }
    return ranges
}

/**
 * Whether a code point is in one of the ranges (a binary search)
 * @param ranges
 * @param codePoint
 */
function inRanges(ranges: number[], codePoint: number): boolean {
    let low: number = 0
    let high: number = ranges.length / 2 - 1
    while (low <= high) {
        const middle: number = (low + high) >> 1
        if (codePoint < ranges[middle * 2]) {
            high = middle - 1
        } else if (codePoint > ranges[middle * 2 + 1]) {
            low = middle + 1
        } else {
            return true
        }
    }
    return false
}

/**
 * Whether a code point may start a JSON5 identifier: an ASCII letter, `$`, `_` or a letter of ID_START
 * @param codePoint
 */
export function isIdentifierStart(codePoint: number): boolean {
    if (codePoint < 0x80) return (codePoint >= 0x61 && codePoint <= 0x7A) || (codePoint >= 0x41 && codePoint <= 0x5A) || codePoint === 0x24 || codePoint === 0x5F
    return inRanges(idStartRanges ??= decodeRanges(ID_START), codePoint)
}

/**
 * Whether a code point may continue a JSON5 identifier: the ones starting it, the ASCII digits and the code points of
 * ID_PART
 * @param codePoint
 */
export function isIdentifierPart(codePoint: number): boolean {
    if (codePoint < 0x80) return isIdentifierStart(codePoint) || isDigit(codePoint)
    return inRanges(idPartRanges ??= decodeRanges(ID_PART), codePoint)
}

/**
 * Whether a character code is a space separator (Unicode category Zs) other than the space and the no-break space
 * @param code
 */
export function isSpaceSeparator(code: number): boolean {
    return code === 0x1680 || (code >= 0x2000 && code <= 0x200A) || code === 0x202F || code === 0x205F || code === 0x3000
}

/**
 * Whether a character code is a decimal digit (`NaN`, past the end of a text, is not)
 * @param code
 */
export function isDigit(code: number): boolean {
    return code >= 0x30 && code <= 0x39
}

/**
 * Whether a character code is a hexadecimal digit
 * @param code
 */
export function isHexDigit(code: number): boolean {
    return (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66)
}

/**
 * A character as an error message shows it: escaped as in a string
 * @param c
 */
function formatChar(c: string): string {
    switch (c) {
        case "'":
            return "\\'"
        case '"':
            return '\\"'
        case '\\':
            return '\\\\'
        case '\b':
            return '\\b'
        case '\f':
            return '\\f'
        case '\n':
            return '\\n'
        case '\r':
            return '\\r'
        case '\t':
            return '\\t'
        case '\v':
            return '\\v'
        case '\0':
            return '\\0'
    }
    const code: number = c.charCodeAt(0)
    if (code === 0x2028 || code === 0x2029) return `\\u${code.toString(16)}`
    if (code < 0x20) return `\\x${code.toString(16).padStart(2, '0')}`
    return c
}

/**
 * What the next token may be
 */
const enum State {
    //A value: the document, or the value of a property
    Value,
    //A value or the end of an array
    ArrayValue,
    //A property name or the end of an object
    Name,
    //The colon after a property name
    Colon,
    //A comma or the end of an array
    AfterArrayValue,
    //A comma or the end of an object
    AfterProperty,
    //The end of the text
    End
}

/**
 * The state after a value, in the innermost array or object of the stack
 * @param stack
 */
function stateAfter(stack: object[]): State {
    if (!stack.length) return State.End
    return Array.isArray(stack[stack.length - 1]) ? State.AfterArrayValue : State.AfterProperty
}

/**
 * The parser of a JSON dialect with comments and trailing commas (JSON5, JSONC), as json5 2.2.3 reads a text: the
 * characters with their line (only `\n` starts one) and column (in UTF-16 code units, the one of the character read
 * when an error is thrown), the comments, the arrays and the objects built without recursion, their properties
 * defined as own properties (a `__proto__` key included). The dialects read the white space, the property names and
 * the primitive values.
 */
export abstract class JSONTextParser {

    protected readonly source: string

    protected pos: number = 0

    protected line: number = 1

    protected column: number = 0

    /**
     * Constructor
     * @param dialect The name of the dialect, which starts the error messages
     * @param text
     */
    protected constructor(protected readonly dialect: string, text: string) {
        this.source = text
    }

    /**
     * Whether a character code is white space
     * @param code
     */
    protected abstract isSpace(code: number): boolean

    /**
     * Whether a character code ends a line comment
     * @param code
     */
    protected abstract endsLineComment(code: number): boolean

    /**
     * Read a property name, starting at its first character (not `}`)
     * @param c
     */
    protected abstract readName(c: string): string

    /**
     * Read a value other than an array or an object, starting at its first character
     * @param c
     */
    protected abstract readPrimitive(c: string): any

    /**
     * Parse the text: one value, with white space and comments around
     */
    public parse(): any {
        const stack: any[] = []
        let state: State = State.Value
        let key: string = ''
        let root: any
        for (;;) {
            this.skipSpace()
            const c: string | undefined = this.peek()
            if (c === undefined) {
                this.read()
                if (state === State.End) return root
                throw this.invalidEOF()
            }
            switch (state) {
                case State.Name:
                    if (c === '}') {
                        this.read()
                        stack.pop()
                        state = stateAfter(stack)
                    } else {
                        key = this.readName(c)
                        state = State.Colon
                    }
                    break
                case State.Colon:
                    this.read()
                    if (c !== ':') throw this.invalidChar(c)
                    state = State.Value
                    break
                case State.AfterArrayValue:
                case State.AfterProperty:
                    this.read()
                    if (c === ',') {
                        state = state === State.AfterArrayValue ? State.ArrayValue : State.Name
                    } else if (c === (state === State.AfterArrayValue ? ']' : '}')) {
                        stack.pop()
                        state = stateAfter(stack)
                    } else {
                        throw this.invalidChar(c)
                    }
                    break
                case State.End:
                    throw this.invalidChar(this.read())
                default: {
                    if (state === State.ArrayValue && c === ']') {
                        this.read()
                        stack.pop()
                        state = stateAfter(stack)
                        break
                    }
                    let value: any
                    if (c === '{' || c === '[') {
                        this.read()
                        value = c === '{' ? {} : []
                    } else {
                        value = this.readPrimitive(c)
                    }
                    const parent: any = stack[stack.length - 1]
                    if (parent === undefined) {
                        root = value
                    } else if (Array.isArray(parent)) {
                        parent.push(value)
                    } else {
                        Object.defineProperty(parent, key, {value: value, writable: true, enumerable: true, configurable: true})
                    }
                    if (value !== null && typeof value === 'object') {
                        stack.push(value)
                        state = Array.isArray(value) ? State.ArrayValue : State.Name
                    } else {
                        state = stateAfter(stack)
                    }
                }
            }
        }
    }

    /**
     * The character at the position (a surrogate pair as one), `undefined` at the end of the text
     */
    protected peek(): string | undefined {
        if (this.pos >= this.source.length) return undefined
        const code: number = this.source.charCodeAt(this.pos)
        return code >= 0xD800 && code <= 0xDBFF ? String.fromCodePoint(this.source.codePointAt(this.pos)!) : this.source[this.pos]
    }

    /**
     * Read the character at the position, moving the line and the column (the column also moves at the end of the
     * text, where `undefined` is returned)
     */
    protected read(): string | undefined {
        const c: string | undefined = this.peek()
        if (c === '\n') {
            this.line++
            this.column = 0
        } else {
            this.column += c === undefined ? 1 : c.length
        }
        if (c !== undefined) this.pos += c.length
        return c
    }

    /**
     * Read a word (`true`, `null`…), whose first character is the one at the position
     * @param word
     * @param value The value returned
     */
    protected literal<T>(word: string, value: T): T {
        this.read()
        for (let index: number = 1; index < word.length; index++) {
            if (this.peek() !== word[index]) throw this.invalidChar(this.read())
            this.read()
        }
        return value
    }

    /**
     * Read the decimal digits at the position, if any
     */
    protected skipDigits(): void {
        while (isDigit(this.source.charCodeAt(this.pos))) {
            this.pos++
            this.column++
        }
    }

    /**
     * Read one decimal digit or more
     */
    protected readDigits(): void {
        if (!isDigit(this.source.charCodeAt(this.pos))) throw this.invalidChar(this.read())
        this.skipDigits()
    }

    /**
     * Read the hexadecimal digits of an escape (`\x`, `\u`)
     * @param length The number of digits
     * @returns The character
     */
    protected hexEscape(length: number): string {
        const start: number = this.pos
        for (let index: number = 0; index < length; index++) {
            if (!isHexDigit(this.source.charCodeAt(this.pos))) throw this.invalidChar(this.read())
            this.pos++
            this.column++
        }
        return String.fromCodePoint(parseInt(this.source.slice(start, this.pos), 16))
    }

    /**
     * The error of the character read last (the end of the text when `undefined`)
     * @param c
     */
    protected invalidChar(c: string | undefined): SyntaxError {
        if (c === undefined) return this.invalidEOF()
        return this.syntaxError(`${this.dialect}: invalid character '${formatChar(c)}' at ${this.line}:${this.column}`)
    }

    /**
     * The error of a text ending too early
     */
    protected invalidEOF(): SyntaxError {
        return this.syntaxError(`${this.dialect}: invalid end of input at ${this.line}:${this.column}`)
    }

    /**
     * A syntax error, with the line and the column as its `lineNumber` and `columnNumber`
     * @param message
     */
    protected syntaxError(message: string): SyntaxError {
        return Object.assign(new SyntaxError(message), {lineNumber: this.line, columnNumber: this.column})
    }

    /**
     * Skip the white space and the comments
     */
    private skipSpace(): void {
        for (;;) {
            const code: number = this.source.charCodeAt(this.pos)
            if (this.isSpace(code)) {
                this.pos++
                if (code === 0x0A) {
                    this.line++
                    this.column = 0
                } else {
                    this.column++
                }
            } else if (code === 0x2F) {
                this.read()
                this.skipComment()
            } else {
                return
            }
        }
    }

    /**
     * Skip a comment, after its slash
     */
    private skipComment(): void {
        const c: string | undefined = this.read()
        if (c === '*') {
            for (;;) {
                const next: string | undefined = this.read()
                if (next === undefined) throw this.invalidEOF()
                if (next === '*' && this.peek() === '/') {
                    this.read()
                    return
                }
            }
        }
        if (c !== '/') throw this.invalidChar(c)
        while (this.pos < this.source.length) {
            const code: number = this.source.charCodeAt(this.pos)
            this.read()
            if (this.endsLineComment(code)) return
        }
    }
}
