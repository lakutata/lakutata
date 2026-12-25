/**
 * The characters HTML escapes, and their character references
 */
const HTML_REFERENCES: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#x27;'}

const HTML_SPECIAL: RegExp = /[&<>"']/

const HTML_SPECIALS: RegExp = /[&<>"']/g

/**
 * Escape a text for HTML: `&`, `<`, `>`, `"` and `'` become `&amp;`, `&lt;`, `&gt;`, `&quot;` and `&#x27;`, so that the
 * text can be put in the content of an element or in the value of a quoted attribute. The other characters are kept.
 * @param text The text to escape; another value is converted to a string first.
 * @returns The escaped text.
 * @example
 * ```typescript
 * import {escapeHTML} from 'lakutata/utils'
 *
 * console.log(escapeHTML('<a href="x">Tom & Jerry\'s</a>'))
 * //&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#x27;s&lt;/a&gt;
 * ```
 */
export function escapeHTML(text: string): string {
    const value: string = typeof text === 'string' ? text : String(text)
    return HTML_SPECIAL.test(value) ? value.replace(HTML_SPECIALS, (character: string): string => HTML_REFERENCES[character]) : value
}

/**
 * The characters a regular expression gives a meaning (escaped with a backslash)
 */
const SYNTAX_CHARACTERS: string = '^$\\.*+?()[]{}|/'

/**
 * The control characters escaped by their letters
 */
const CONTROL_ESCAPES: Record<number, string> = {0x09: 't', 0x0A: 'n', 0x0B: 'v', 0x0C: 'f', 0x0D: 'r'}

/**
 * The other punctuators escaped by their code: they have a meaning in some contexts (the `v` flag, the character
 * classes) or would join the escape before them
 */
const OTHER_PUNCTUATORS: string = ',-=<>#&!%:;@~\'`"'

/**
 * Whether a code point is a white space or a line terminator of ECMAScript
 * @param codePoint
 */
function isWhiteSpaceOrLineTerminator(codePoint: number): boolean {
    return codePoint === 0x09 || codePoint === 0x0B || codePoint === 0x0C || codePoint === 0x20 || codePoint === 0xA0 || codePoint === 0xFEFF ||
        codePoint === 0x1680 || (codePoint >= 0x2000 && codePoint <= 0x200A) || codePoint === 0x202F || codePoint === 0x205F || codePoint === 0x3000 ||
        codePoint === 0x0A || codePoint === 0x0D || codePoint === 0x2028 || codePoint === 0x2029
}

/**
 * The escape of a code point by its code
 * @param codePoint
 */
function hexEscape(codePoint: number): string {
    if (codePoint <= 0xFF) return `\\x${codePoint.toString(16).padStart(2, '0')}`
    return String.fromCodePoint(codePoint).split('').map((unit: string): string => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')
}

/**
 * Escape a text so that a regular expression made from it matches the text literally, as `RegExp.escape` (ECMAScript
 * 2025) does: the syntax characters are escaped with a backslash, a leading digit or ASCII letter and the other
 * punctuators, white spaces and lone surrogates by their codes. The result works in any regular expression, with or
 * without the `u` and `v` flags.
 * @param text The text to escape.
 * @returns The escaped text.
 * @throws {TypeError} When `text` is not a string.
 * @example
 * ```typescript
 * import {escapeRegExp} from 'lakutata/utils'
 *
 * const price: RegExp = new RegExp(escapeRegExp('$5.00 (tax)'))
 * console.log(price.test('Total: $5.00 (tax)'), price.test('Total: $5x00 (tax)'))
 * //true false
 * ```
 */
export function escapeRegExp(text: string): string {
    if (typeof text !== 'string') throw new TypeError('The text to escape must be a string')
    let escaped: string = ''
    for (const character of text) {
        const codePoint: number = character.codePointAt(0)!
        //A leading digit or ASCII letter would join an escape before it (\0, \x, \c, \u)
        if (!escaped.length && /[0-9A-Za-z]/.test(character)) {
            escaped += hexEscape(codePoint)
            continue
        }
        if (SYNTAX_CHARACTERS.includes(character)) escaped += `\\${character}`
        else if (CONTROL_ESCAPES[codePoint]) escaped += `\\${CONTROL_ESCAPES[codePoint]}`
        else if (OTHER_PUNCTUATORS.includes(character) || isWhiteSpaceOrLineTerminator(codePoint) || (codePoint >= 0xD800 && codePoint <= 0xDFFF)) escaped += hexEscape(codePoint)
        else escaped += character
    }
    return escaped
}
