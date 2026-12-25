/**
 * Derived from lib/util.js (styleText), lib/internal/util/colors.js, lib/internal/tty.js and lib/internal/errors.js of
 * Node.js 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md), with the hexadecimal colors of Node.js 24.16
 */
import {inspect} from 'node:util'

/**
 * A format for {@link styleText}: a name in Node.js's `util.inspect.colors` (a modifier, a foreground color or a
 * background color, aliases included), `'none'` (no style), or a hexadecimal foreground color, `'#rgb'` or
 * `'#rrggbb'`.
 */
export type StyleTextFormat =
    | 'reset' | 'bold' | 'dim' | 'faint' | 'italic' | 'underline' | 'blink' | 'inverse' | 'swapColors' | 'swapcolors'
    | 'hidden' | 'conceal' | 'strikethrough' | 'strikeThrough' | 'crossedout' | 'crossedOut' | 'doubleunderline'
    | 'doubleUnderline' | 'framed' | 'overlined'
    | 'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white' | 'gray' | 'grey' | 'blackBright'
    | 'redBright' | 'greenBright' | 'yellowBright' | 'blueBright' | 'magentaBright' | 'cyanBright' | 'whiteBright'
    | 'bgBlack' | 'bgRed' | 'bgGreen' | 'bgYellow' | 'bgBlue' | 'bgMagenta' | 'bgCyan' | 'bgWhite' | 'bgGray' | 'bgGrey'
    | 'bgBlackBright' | 'bgRedBright' | 'bgGreenBright' | 'bgYellowBright' | 'bgBlueBright' | 'bgMagentaBright'
    | 'bgCyanBright' | 'bgWhiteBright'
    | 'none'
    | `#${string}`

/**
 * Options for {@link styleText}.
 */
export interface StyleTextOptions {
    /**
     * Whether to style the text only when `stream` supports colors (`true` by default); `false` always styles it.
     */
    validateStream?: boolean
    /**
     * The stream whose color support is checked when `validateStream` is `true`: a Node.js stream or a web stream
     * (`process.stdout` by default).
     */
    stream?: NodeJS.WritableStream | NodeJS.ReadableStream | WritableStream | ReadableStream
}

//The codes which open and close a style
type StyleCodes = readonly [number | string, number]

//The formats of util.inspect.colors of Node.js 24.11, in its order; its aliases are added below, not enumerable as
//there: the error of an unknown format lists the enumerable names only
const STYLES: Readonly<Record<string, StyleCodes | undefined>> = Object.assign(Object.create(null) as Record<string, StyleCodes>, {
    reset: [0, 0], bold: [1, 22], dim: [2, 22], italic: [3, 23], underline: [4, 24], blink: [5, 25], inverse: [7, 27],
    hidden: [8, 28], strikethrough: [9, 29], doubleunderline: [21, 24], black: [30, 39], red: [31, 39],
    green: [32, 39], yellow: [33, 39], blue: [34, 39], magenta: [35, 39], cyan: [36, 39], white: [37, 39],
    bgBlack: [40, 49], bgRed: [41, 49], bgGreen: [42, 49], bgYellow: [43, 49], bgBlue: [44, 49], bgMagenta: [45, 49],
    bgCyan: [46, 49], bgWhite: [47, 49], framed: [51, 54], overlined: [53, 55], gray: [90, 39], redBright: [91, 39],
    greenBright: [92, 39], yellowBright: [93, 39], blueBright: [94, 39], magentaBright: [95, 39], cyanBright: [96, 39],
    whiteBright: [97, 39], bgGray: [100, 49], bgRedBright: [101, 49], bgGreenBright: [102, 49],
    bgYellowBright: [103, 49], bgBlueBright: [104, 49], bgMagentaBright: [105, 49], bgCyanBright: [106, 49],
    bgWhiteBright: [107, 49]
} satisfies Record<string, StyleCodes>)
for (const [alias, name] of [['grey', 'gray'], ['blackBright', 'gray'], ['bgGrey', 'bgGray'], ['bgBlackBright', 'bgGray'],
    ['faint', 'dim'], ['crossedout', 'strikethrough'], ['strikeThrough', 'strikethrough'], ['crossedOut', 'strikethrough'],
    ['conceal', 'hidden'], ['swapColors', 'inverse'], ['swapcolors', 'inverse'], ['doubleUnderline', 'doubleunderline']]) {
    Object.defineProperty(STYLES, alias, {value: STYLES[name], enumerable: false})
}

//A hexadecimal foreground color: #rgb or #rrggbb
const HEX_COLOR: RegExp = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

/**
 * An error of Node.js: a TypeError with its code, after its name in its stack and its string
 * @param code
 * @param message
 */
function nodeError(code: string, message: string): TypeError & { code: string } {
    const error: TypeError & { code?: string } = new TypeError(message)
    Error.captureStackTrace(error, styleText)
    //The stack is written when it is read first: it is read while the name holds the code
    error.name = `TypeError [${code}]`
    void error.stack
    delete (error as { name?: string }).name
    error.code = code
    Object.defineProperty(error, 'toString', {
        value(this: Error): string {
            return `${this.name} [${code}]: ${this.message}`
        },
        writable: true,
        configurable: true
    })
    return error as TypeError & { code: string }
}

/**
 * How Node.js describes a value received instead of the type expected
 * @param value
 */
function describeReceived(value: unknown): string {
    if (value === null) return 'null'
    if (value === undefined) return 'undefined'
    switch (typeof value) {
        case 'bigint':
            return `type bigint (${value}n)`
        case 'number':
            return Object.is(value, -0) ? 'type number (-0)' : `type number (${value})`
        case 'boolean':
            return `type boolean (${value})`
        case 'symbol':
            return `type symbol (${String(value)})`
        case 'function':
            return `function ${value.name}`
        case 'object':
            if (value.constructor && 'name' in value.constructor) return `an instance of ${value.constructor.name}`
            return inspect(value, {depth: -1})
        case 'string': {
            const text: string = value.length > 28 ? `${value.slice(0, 25)}...` : value
            return text.includes('\'') ? `type string (${JSON.stringify(text)})` : `type string ('${text}')`
        }
        default: {
            const text: string = inspect(value, {colors: false})
            return `type ${typeof value} (${text.length > 28 ? `${text.slice(0, 25)}...` : text})`
        }
    }
}

/**
 * The ERR_INVALID_ARG_TYPE error of Node.js
 * @param name
 * @param expected
 * @param value
 */
function invalidArgType(name: string, expected: string, value: unknown): TypeError {
    return nodeError('ERR_INVALID_ARG_TYPE', `The "${name}" ${name.includes('.') ? 'property' : 'argument'} must be ${expected}. Received ${describeReceived(value)}`)
}

/**
 * The ERR_INVALID_ARG_VALUE error of Node.js for a format
 * @param value
 * @param reason
 */
function invalidFormat(value: unknown, reason: string): TypeError {
    const inspected: string = inspect(value)
    return nodeError('ERR_INVALID_ARG_VALUE', `The argument 'format' ${reason}. Received ${inspected.length > 128 ? `${inspected.slice(0, 128)}...` : inspected}`)
}

/**
 * Whether a value is a stream of Node.js, as Node.js checks it
 * @param value
 */
function isNodeStream(value: any): boolean {
    return !!value && !!(value._readableState || value._writableState
        || (typeof value.write === 'function' && typeof value.on === 'function')
        || (typeof value.pipe === 'function' && typeof value.on === 'function'))
}

/**
 * Whether a value is a web stream (readable or writable) which is not a stream of Node.js, as Node.js checks it
 * @param value
 */
function isWebStream(value: any): boolean {
    if (!value || isNodeStream(value)) return false
    return (typeof value.pipeThrough === 'function' && typeof value.getReader === 'function' && typeof value.cancel === 'function')
        || (typeof value.getWriter === 'function' && typeof value.abort === 'function')
}

/**
 * Whether the text is styled for a stream, as Node.js decides it: by FORCE_COLOR when it is set, otherwise when the
 * stream is a terminal of more than 2 colors (by its getColorDepth(), which reads NO_COLOR, NODE_DISABLE_COLORS and
 * TERM for a terminal of Node.js)
 * @param stream
 */
function shouldColorize(stream: any): boolean {
    const force: string | undefined = process.env.FORCE_COLOR
    if (force !== undefined) return force === '' || force === '1' || force === 'true' || force === '2' || force === '3'
    return !!stream?.isTTY && (typeof stream.getColorDepth === 'function' ? stream.getColorDepth() > 2 : true)
}

/**
 * The text with the closing code of a style reopening it, but at its end: the style of an outer call goes on after a
 * nested styled text (dim and bold share their closing code, which is kept before they reopen)
 * @param text
 * @param codes
 */
function reopen(text: string, codes: StyleCodes): string {
    const opening: string = `\u001b[${codes[0]}m`
    const closing: string = `\u001b[${codes[1]}m`
    const replacement: string = codes[0] === 1 || codes[0] === 2 ? closing + opening : opening
    let result: string = ''
    let last: number = 0
    let index: number = text.indexOf(closing)
    while (index !== -1 && index + closing.length < text.length) {
        result += text.slice(last, index) + replacement
        last = index + closing.length
        index = text.indexOf(closing, last)
    }
    return result + text.slice(last)
}

/**
 * Style text for a terminal as Node.js 24.11's `util.styleText` does, on Node.js 18.10 and later and on Bun: the text
 * is wrapped in the escape sequences of the formats, applied from left to right. Styled text may be nested in another
 * call (`styleText('red', 'a ' + styleText('blue', 'b') + ' c')`): the outer style resumes after it, as in Node.js.
 * Hexadecimal foreground colors (`'#ff8800'`, `'#f80'`), which `util.styleText` accepts from Node.js 24.16 and 26.1,
 * are accepted too and written as 24-bit colors.
 *
 * With `validateStream` (the default), the text is returned unstyled unless `stream` supports colors. When
 * `FORCE_COLOR` is set, only the values `''`, `'1'`, `'true'`, `'2'` and `'3'` style it (whatever the stream);
 * otherwise the stream must be a terminal (`isTTY`) and, when it has `getColorDepth()` (a Node.js terminal, which
 * reads `NO_COLOR`, `NODE_DISABLE_COLORS` and `TERM=dumb`), support more than 2 colors.
 *
 * Two things differ from Node.js: the formats are those of `util.inspect.colors` in Node.js 24.11, so a format added
 * to `util.inspect.colors` at run time is not recognized; and no warning is emitted when `FORCE_COLOR` overrides
 * `NO_COLOR` or `NODE_DISABLE_COLORS` (Node.js emits one, once per process).
 * @param format A format, or an array of formats: a name in `util.inspect.colors` (a modifier such as `'bold'`,
 * `'italic'` or `'underline'`, a foreground color such as `'red'` or `'redBright'`, a background color such as
 * `'bgRed'`, or an alias such as `'grey'`), `'none'` (no style) or a hexadecimal foreground color.
 * @param text The text to style.
 * @param options Whether to check the stream (`validateStream`, `true` by default) and the stream to check (`stream`,
 * `process.stdout` by default).
 * @returns The styled text, or the text itself when the stream does not support colors.
 * @throws {TypeError} With the code `ERR_INVALID_ARG_VALUE` when a format is unknown (or a hexadecimal color is
 * invalid), with the code `ERR_INVALID_ARG_TYPE` when `text` is not a string, `validateStream` is not a boolean or
 * `stream` is not a stream (checked only with `validateStream`), with the same messages as Node.js.
 * @example
 * ```typescript
 * import {styleText} from 'lakutata/utils'
 *
 * console.log(styleText(['bold', 'green'], 'Success'))
 * console.log(JSON.stringify(styleText('red', 'Error', {validateStream: false})))
 * //"\u001b[31mError\u001b[39m"
 * console.log(JSON.stringify(styleText('#ff8800', `a ${styleText('bold', 'b', {validateStream: false})} c`, {validateStream: false})))
 * //"\u001b[38;2;255;136;0ma \u001b[1mb\u001b[22m c\u001b[39m"
 * ```
 */
export function styleText(format: StyleTextFormat | readonly StyleTextFormat[], text: string, {validateStream = true, stream = process.stdout}: StyleTextOptions = {}): string {
    if (typeof text !== 'string') throw invalidArgType('text', 'of type string', text)
    if (typeof validateStream !== 'boolean') throw invalidArgType('options.validateStream', 'of type boolean', validateStream)
    let skipColorize: boolean = false
    if (validateStream) {
        if (!isWebStream(stream) && !isNodeStream(stream)) {
            throw invalidArgType('stream', 'an instance of ReadableStream, WritableStream, or Stream', stream)
        }
        skipColorize = !shouldColorize(stream)
    }
    const formats: readonly unknown[] = Array.isArray(format) ? format : [format]
    let opening: string = ''
    let closing: string = ''
    let styled: string = text
    for (const key of formats) {
        if (key === 'none') continue
        let codes: StyleCodes | undefined
        if (typeof key === 'string' && HEX_COLOR.test(key)) {
            const digits: string = key.length === 4 ? key.slice(1).replace(/./g, '$&$&') : key.slice(1)
            codes = [`38;2;${parseInt(digits.slice(0, 2), 16)};${parseInt(digits.slice(2, 4), 16)};${parseInt(digits.slice(4), 16)}`, 39]
        } else {
            codes = STYLES[key as string]
            if (codes === undefined) {
                if (typeof key === 'string' && key[0] === '#') throw invalidFormat(key, 'must be a valid hex color (#RGB or #RRGGBB)')
                throw invalidFormat(key, `must be one of: ${Object.keys(STYLES).map((name: string): string => `'${name}'`).join(', ')}`)
            }
        }
        if (skipColorize) continue
        opening += `\u001b[${codes[0]}m`
        closing = `\u001b[${codes[1]}m${closing}`
        styled = reopen(styled, codes)
    }
    return skipColorize ? text : `${opening}${styled}${closing}`
}
