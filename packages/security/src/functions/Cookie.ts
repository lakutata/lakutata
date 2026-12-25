/**
 * Derived from cookie 2.0.2 (parseCookie and stringifySetCookie, MIT, see THIRD_PARTY_NOTICES.md)
 */

/**
 * A cookie name: a token of RFC 6265 (the visible ASCII characters but the separators `=` and `;`… as cookie checks them)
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
 * The options of {@link parseCookie}
 */
export interface CookieParseOptions {
    /**
     * The decoding of the values: `decodeURIComponent` by default, a value it cannot decode kept as it is. A function
     * returning `undefined` skips the cookie (a later one of the same name is taken).
     */
    decode?: (value: string) => string | undefined
}

/**
 * The attributes of a cookie set by {@link serializeCookie} (a `Set-Cookie` header)
 */
export interface CookieSerializeOptions {
    /**
     * The `Max-Age` attribute, in seconds, an integer (`0` or less deletes the cookie). When given with `expires`,
     * browsers take this one.
     */
    maxAge?: number
    /**
     * The `Expires` attribute, a date of the years 1601 to 9999; without it (and without `maxAge`) the cookie is deleted
     * when the browser closes.
     */
    expires?: Date
    /**
     * The `Domain` attribute: the cookie is sent to this domain and its subdomains; the host only without it.
     */
    domain?: string
    /**
     * The `Path` attribute: the cookie is sent to the paths under it.
     */
    path?: string
    /**
     * The `HttpOnly` attribute: the scripts of the page cannot read the cookie (`document.cookie`).
     */
    httpOnly?: boolean
    /**
     * The `Secure` attribute: the cookie is sent over HTTPS only.
     */
    secure?: boolean
    /**
     * The `Partitioned` attribute (CHIPS): the cookie is kept apart for each top-level site embedding the page.
     */
    partitioned?: boolean
    /**
     * The `Priority` attribute: `'low'`, `'medium'` (the default of browsers) or `'high'`.
     */
    priority?: 'low' | 'medium' | 'high'
    /**
     * The `SameSite` attribute: `'strict'` (or `true`), `'lax'` or `'none'` (which needs `secure`).
     */
    sameSite?: boolean | 'strict' | 'lax' | 'none'
    /**
     * The encoding of the value: by default `encodeURIComponent` for a value holding characters a cookie cannot hold
     * (spaces, `;`, `,`, `"`, `\`, `%`, the characters beyond ASCII), the value as it is otherwise.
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
 * Parse a `Cookie` request header into its cookies, by name, as the `cookie` package parses it: the pairs split on `;`,
 * the spaces and tabs around names and values removed, the values decoded (`decodeURIComponent`, a value it cannot
 * decode kept as it is), the first cookie of a name kept, the pairs without `=` ignored.
 * @param header The value of the header (`'session=abc; theme=dark'`).
 * @param options `decode`, the decoding of the values.
 * @returns The cookies, by name, in an object without prototype; empty for an empty header.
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
 * Write a `Set-Cookie` response header: the cookie and its attributes, as the `cookie` package writes them (its
 * stringifySetCookie), the name, the value once encoded, the domain, the path and the dates checked.
 * @param name The name of the cookie, a token of RFC 6265 (no space, `=`, `;`, `,`, `"`…).
 * @param value The value; `undefined` gives an empty value.
 * @param options The attributes (`maxAge`, `expires`, `domain`, `path`, `httpOnly`, `secure`, `partitioned`, `priority`,
 * `sameSite`) and `encode`, the encoding of the value.
 * @returns The value of the header.
 * @throws {TypeError} When the name, the encoded value, the domain, the path, `maxAge`, `expires`, `priority` or
 * `sameSite` is not valid (`cookie name is invalid: …`, the messages of the `cookie` package).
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
