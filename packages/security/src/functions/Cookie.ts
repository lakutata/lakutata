/**
 * Derived from cookie 2.0.2 (parseCookie and stringifySetCookie, MIT, see THIRD_PARTY_NOTICES.md)
 */

/**
 * A cookie name, as the cookie package checks it: visible ASCII characters other than `;` and `=`
 */
const NAME: RegExp = /^[\u0021-\u003A\u003C\u003E-\u007E]+$/

/**
 * A cookie value once encoded: the cookie-octets of RFC 6265 and the double quotes
 */
const VALUE: RegExp = /^[\u0021-\u003A\u003C-\u007E]*$/

/**
 * The characters a value is encoded for (with encodeURIComponent) by default
 */
const OCTET_INVALID: RegExp = /[\u0000-\u0020\u007F-\uFFFF",;\\%]/

/**
 * A domain: labels of letters, digits and hyphens, a leading dot allowed
 */
const DOMAIN: RegExp = /^([.]?[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i

/**
 * A path: the visible ASCII characters and the space, but `;`
 */
const PATH: RegExp = /^[\u0020-\u003A\u003D-\u007E]*$/

/**
 * Options for {@link parseCookie}
 */
export interface CookieParseOptions {
    /**
     * Decodes the values: `decodeURIComponent` by default (a value it cannot decode is kept as is). A function
     * returning `undefined` skips the cookie (a later cookie with the same name is used instead).
     */
    decode?: (value: string) => string | undefined
}

/**
 * The attributes of a cookie set by {@link serializeCookie} (a `Set-Cookie` header)
 */
export interface CookieSerializeOptions {
    /**
     * The `Max-Age` attribute: an integer number of seconds (`0` or less deletes the cookie). When `expires` is also
     * given, browsers use this one.
     */
    maxAge?: number
    /**
     * The `Expires` attribute: a date in the years 1601 to 9999. Without it (and without `maxAge`), the cookie is
     * deleted when the browser closes.
     */
    expires?: Date
    /**
     * The `Domain` attribute: the cookie is sent to this domain and its subdomains; without it, to the host only.
     */
    domain?: string
    /**
     * The `Path` attribute: the cookie is sent to the paths under it.
     */
    path?: string
    /**
     * The `HttpOnly` attribute: page scripts cannot read the cookie (`document.cookie`).
     */
    httpOnly?: boolean
    /**
     * The `Secure` attribute: the cookie is sent over HTTPS only.
     */
    secure?: boolean
    /**
     * The `Partitioned` attribute (CHIPS): the cookie is stored separately for each top-level site that
     * embeds the page.
     */
    partitioned?: boolean
    /**
     * The `Priority` attribute: `'low'`, `'medium'` (the browser default) or `'high'`.
     */
    priority?: 'low' | 'medium' | 'high'
    /**
     * The `SameSite` attribute: `'strict'` (or `true`), `'lax'` or `'none'` (which needs `secure`).
     */
    sameSite?: boolean | 'strict' | 'lax' | 'none'
    /**
     * Encodes the value. By default, a value containing characters that need encoding (spaces, `;`, `,`, `"`, `\`,
     * `%`, control characters, characters beyond ASCII) is encoded with `encodeURIComponent`, and any other value is
     * left as is.
     */
    encode?: (value: string) => string
}

/**
 * A value of a header between two indexes, without its spaces and tabs at both ends
 * @param header
 * @param start
 * @param end
 */
function slice(header: string, start: number, end: number): string {
    let from: number = start
    let to: number = end
    while (from < to && (header.charCodeAt(from) === 32 || header.charCodeAt(from) === 9)) from++
    while (to > from && (header.charCodeAt(to - 1) === 32 || header.charCodeAt(to - 1) === 9)) to--
    return header.slice(from, to)
}

/**
 * The default decoding of the values
 * @param value
 */
function decode(value: string): string {
    if (!value.includes('%')) return value
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

/**
 * The default encoding of the values
 * @param value
 */
function encode(value: string): string {
    return OCTET_INVALID.test(value) ? encodeURIComponent(value) : value
}

/**
 * Parse a `Cookie` request header into its cookies, keyed by name, the way the `cookie` package parses it: pairs are
 * split on `;`, spaces and tabs around names and values are removed, values are decoded (`decodeURIComponent`; a
 * value it cannot decode is kept as is), the first cookie with a given name is kept, and pairs without `=` are
 * ignored.
 * @param header The header value (`'session=abc; theme=dark'`).
 * @param options `decode`, the function that decodes the values.
 * @returns The cookies, keyed by name, in an object without a prototype; empty for an empty header.
 * @throws {TypeError} When the header is not a string.
 * @example
 * ```typescript
 * import {parseCookie} from 'lakutata/security'
 *
 * const cookies: Record<string, string | undefined> = parseCookie('session=abc123; theme=dark%20blue')
 * console.log(cookies.session, cookies.theme)
 * //abc123 dark blue
 * ```
 */
export function parseCookie(header: string, options?: CookieParseOptions): Record<string, string | undefined> {
    const cookies: Record<string, string | undefined> = Object.create(null)
    if (typeof header !== 'string') throw new TypeError('The Cookie header must be a string')
    const length: number = header.length
    if (length < 2) return cookies
    const decoding: (value: string) => string | undefined = options?.decode ?? decode
    let index: number = 0
    do {
        const equals: number = header.indexOf('=', index) === -1 ? length : header.indexOf('=', index)
        if (equals === length) break
        const end: number = header.indexOf(';', index) === -1 ? length : header.indexOf(';', index)
        //A pair without "=": the next one starts after its ";"
        if (equals > end) {
            index = header.lastIndexOf(';', equals - 1) + 1
            continue
        }
        const name: string = slice(header, index, equals)
        if (cookies[name] === undefined) cookies[name] = decoding(slice(header, equals + 1, end))
        index = end + 1
    } while (index < length)
    return cookies
}

/**
 * Write a `Set-Cookie` response header with the cookie and its attributes, the way the `cookie` package writes it
 * (its stringifySetCookie), checking the name, the encoded value, the domain, the path and the dates.
 * @param name The cookie name: visible ASCII characters other than `;` and `=` (the same check as the `cookie` package).
 * @param value The value; `undefined` gives an empty value.
 * @param options The attributes (`maxAge`, `expires`, `domain`, `path`, `httpOnly`, `secure`, `partitioned`,
 * `priority`, `sameSite`) and `encode`, the function that encodes the value.
 * @returns The header value.
 * @throws {TypeError} When the name, the encoded value, the domain, the path, `maxAge`, `expires`, `priority` or
 * `sameSite` is not valid (with the messages of the `cookie` package, such as `cookie name is invalid: …`).
 * @example
 * ```typescript
 * import {serializeCookie} from 'lakutata/security'
 *
 * const header: string = serializeCookie('session', 'abc123', {httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 3600})
 * console.log(header)
 * //session=abc123; Max-Age=3600; Path=/; HttpOnly; Secure; SameSite=Lax
 * ```
 */
export function serializeCookie(name: string, value: string | undefined, options: CookieSerializeOptions = {}): string {
    const encoding: (value: string) => string = options.encode ?? encode
    if (!NAME.test(name)) throw new TypeError(`cookie name is invalid: ${name}`)
    const encoded: string = value === undefined || value === null ? '' : encoding(value)
    if (encoding !== encode && !VALUE.test(encoded)) throw new TypeError(`cookie value is invalid: ${value}`)
    let header: string = `${name}=${encoded}`
    if (options.maxAge !== undefined) {
        if (!Number.isSafeInteger(options.maxAge)) throw new TypeError(`cookie maxAge is invalid: ${options.maxAge}`)
        header += `; Max-Age=${options.maxAge}`
    }
    if (options.domain) {
        if (!DOMAIN.test(options.domain)) throw new TypeError(`cookie domain is invalid: ${options.domain}`)
        header += `; Domain=${options.domain}`
    }
    if (options.path) {
        if (!PATH.test(options.path)) throw new TypeError(`cookie path is invalid: ${options.path}`)
        header += `; Path=${options.path}`
    }
    if (options.expires) {
        const year: number = options.expires.getUTCFullYear()
        if (!(year >= 1601 && year <= 9999)) throw new TypeError(`cookie expires is invalid: ${options.expires}`)
        header += `; Expires=${options.expires.toUTCString()}`
    }
    if (options.httpOnly) header += '; HttpOnly'
    if (options.secure) header += '; Secure'
    if (options.partitioned) header += '; Partitioned'
    if (options.priority) {
        const priority: string | undefined = typeof options.priority === 'string' ? options.priority.toLowerCase() : undefined
        if (priority === 'low') header += '; Priority=Low'
        else if (priority === 'medium') header += '; Priority=Medium'
        else if (priority === 'high') header += '; Priority=High'
        else throw new TypeError(`cookie priority is invalid: ${options.priority}`)
    }
    if (options.sameSite) {
        const sameSite: unknown = typeof options.sameSite === 'string' ? options.sameSite.toLowerCase() : options.sameSite
        if (sameSite === true || sameSite === 'strict') header += '; SameSite=Strict'
        else if (sameSite === 'lax') header += '; SameSite=Lax'
        else if (sameSite === 'none') header += '; SameSite=None'
        else throw new TypeError(`cookie sameSite is invalid: ${options.sameSite}`)
    }
    return header
}
