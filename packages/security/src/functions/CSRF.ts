import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto'

/**
 * The label of the MAC of the tokens: a key used for other HMACs too gives them no token
 */
const LABEL: Buffer = Buffer.from('lakutata.csrf.v1')

/**
 * A token: its version, its random value and its MAC, both 32 bytes in base64url without padding
 */
const TOKEN: RegExp = /^v1\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/

/**
 * The smallest secret, in bytes
 */
const MIN_SECRET_BYTES: number = 16

/**
 * The bytes of a string (UTF-8) or of bytes
 * @param value
 */
function bytesOf(value: string | Uint8Array): Buffer {
    return typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value.buffer, value.byteOffset, value.byteLength)
}

/**
 * The secret, checked
 * @param secret
 */
function checkedSecret(secret: string | Uint8Array): Buffer {
    if (typeof secret !== 'string' && !(secret instanceof Uint8Array)) throw new TypeError('The secret of the CSRF tokens must be a string or bytes')
    const bytes: Buffer = bytesOf(secret)
    if (bytes.length < MIN_SECRET_BYTES) throw new RangeError(`The secret of the CSRF tokens must be ${MIN_SECRET_BYTES} bytes at least (generateSecret() gives 32 random bytes)`)
    return bytes
}

/**
 * The bytes of a session value, undefined when it is not one (not a string nor bytes, or empty)
 * @param session
 */
function sessionBytes(session: unknown): Buffer | undefined {
    if (typeof session !== 'string' && !(session instanceof Uint8Array)) return undefined
    const bytes: Buffer = bytesOf(session)
    return bytes.length ? bytes : undefined
}

/**
 * A field of the MAC: its length on 4 bytes, then its bytes (the input of the MAC read only one way)
 * @param bytes
 */
function field(bytes: Uint8Array): Buffer {
    const length: Buffer = Buffer.alloc(4)
    length.writeUInt32BE(bytes.length)
    return Buffer.concat([length, bytes])
}

/**
 * The MAC of a token: HMAC-SHA-256 of the label, the session value and the random value, each one prefixed by its length
 * @param secret
 * @param session
 * @param random
 */
function mac(secret: Buffer, session: Buffer, random: Buffer): Buffer {
    return createHmac('sha256', secret).update(field(LABEL)).update(field(session)).update(field(random)).digest()
}

/**
 * Generate a CSRF token, as the signed double-submit cookie pattern of OWASP makes them: a random value and its HMAC
 * bound to the session of the user. Give it to the client (in a cookie, or in the page), which sends it back in a
 * header or a form field of the requests that change something; {@link verifyCSRFToken} checks it with the same secret
 * and session value. The token holds no expiry: it stays valid for as long as the session, and a new session needs a new
 * token.
 * @param secret The secret of the tokens, kept on the server: a string (its UTF-8 bytes) or bytes, at least 16 bytes.
 * Use a random secret of 32 bytes, such as {@link generateSecret} returns, of its own (not the key of other HMACs).
 * @param session A value of the session of the user, changing with each sign-in: the session identifier kept on the
 * server, or a random value of the session. Not a value of the user (its identifier or its email), which does not change
 * between sessions. It is not in the token.
 * @returns The token: `v1.`, then the random value and the MAC (32 bytes each, base64url without padding), 89 characters.
 * @throws {TypeError} When the secret or the session value is neither a string nor bytes.
 * @throws {RangeError} When the secret is shorter than 16 bytes, or the session value empty.
 * @example
 * ```typescript
 * import {generateCSRFToken, verifyCSRFToken} from 'lakutata/security'
 *
 * declare const secret: string
 * declare const sessionId: string
 *
 * //Sent to the client with the page (or in a cookie the page reads)
 * const token: string = generateCSRFToken(secret, sessionId)
 * //Sent back in the X-CSRF-Token header of a request that changes something
 * console.log(verifyCSRFToken(token, secret, sessionId))
 * //true
 * ```
 */
export function generateCSRFToken(secret: string | Uint8Array, session: string | Uint8Array): string {
    const key: Buffer = checkedSecret(secret)
    if (typeof session !== 'string' && !(session instanceof Uint8Array)) throw new TypeError('The session value of a CSRF token must be a string or bytes')
    const value: Buffer | undefined = sessionBytes(session)
    if (!value) throw new RangeError('The session value of a CSRF token must not be empty')
    const random: Buffer = randomBytes(32)
    return `v1.${random.toString('base64url')}.${mac(key, value, random).toString('base64url')}`
}

/**
 * Check a CSRF token sent back by the client (read from a header or a form field of the request, never from the cookie
 * alone), against the secret and the session value it was generated with, in a time that does not depend on the token.
 * @param token The token, as {@link generateCSRFToken} gave it. Anything else (another type, another format, base64url
 * that is not canonical) gives `false`.
 * @param secret The secret the token was generated with.
 * @param session The value of the session of the request. A request without one (`undefined`, an empty value, a value
 * of another type) gives `false`.
 * @returns `true` when the token was generated with this secret for this session.
 * @throws {TypeError} When the secret is neither a string nor bytes.
 * @throws {RangeError} When the secret is shorter than 16 bytes.
 * @example
 * ```typescript
 * import {verifyCSRFToken} from 'lakutata/security'
 *
 * declare const request: { headers: Record<string, string | undefined>, sessionId: string }
 * declare const secret: string
 *
 * if (!verifyCSRFToken(request.headers['x-csrf-token'], secret, request.sessionId)) {
 *     throw new Error('The CSRF token is missing or not valid')
 * }
 * ```
 */
export function verifyCSRFToken(token: unknown, secret: string | Uint8Array, session: unknown): boolean {
    const key: Buffer = checkedSecret(secret)
    //The token and the session value come from the request: no session, no valid token
    const value: Buffer | undefined = sessionBytes(session)
    const match: RegExpExecArray | null = typeof token === 'string' ? TOKEN.exec(token) : null
    if (!value || !match) return false
    const random: Buffer = Buffer.from(match[1], 'base64url')
    const given: Buffer = Buffer.from(match[2], 'base64url')
    //One spelling of each value: 43 characters whose last one has unused bits only one way
    if (random.toString('base64url') !== match[1] || given.toString('base64url') !== match[2]) return false
    return timingSafeEqual(mac(key, value, random), given)
}
