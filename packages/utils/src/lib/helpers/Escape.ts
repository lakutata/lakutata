import {escapeRegExpText} from './internal/EscapeRegExp.js'
import {compiledBun} from './internal/BunNative.js'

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
    if (compiledBun) return compiledBun.escapeHTML(value)
    return HTML_SPECIAL.test(value) ? value.replace(HTML_SPECIALS, (character: string): string => HTML_REFERENCES[character]) : value
}

/**
 * The RegExp.escape of the runtime (Node.js 24 and later, Bun), the same escapes as the one in JavaScript
 */
const nativeEscape: ((text: string) => string) | undefined = typeof (RegExp as { escape?: unknown }).escape === 'function' ? (RegExp as unknown as { escape: (text: string) => string }).escape : undefined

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
    return nativeEscape ? nativeEscape(text) : escapeRegExpText(text)
}
