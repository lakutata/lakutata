import {bytesOf, compat} from '../lib/Keys.js'

/**
 * The digests of {@link hash}
 */
export type HashAlgorithm = 'sha256' | 'sha384' | 'sha512' | 'sha3-256' | 'sha3-384' | 'sha3-512' | 'blake2b512' | 'blake2s256' | 'sm3'

/**
 * The digests, checked
 */
const ALGORITHMS: ReadonlySet<string> = new Set(['sha256', 'sha384', 'sha512', 'sha3-256', 'sha3-384', 'sha3-512', 'blake2b512', 'blake2s256', 'sm3'])

/**
 * The digest of data, in every runtime (Node.js, Bun, Electron; SHA-3, BLAKE2 and SM3 where the runtime lacks them).
 * A digest is not a password hash ({@link PasswordHash}) nor a signature ({@link hmac}, {@link sign}).
 * @param data The data: a string (its UTF-8 bytes) or bytes.
 * @param algorithm The digest: `'sha256'` (the default), `'sha384'`, `'sha512'`, `'sha3-256'`, `'sha3-384'`,
 * `'sha3-512'`, `'blake2b512'`, `'blake2s256'` or `'sm3'`.
 * @param encoding The encoding of the digest: `'hex'` (the default), `'base64'`, `'base64url'`, or `'buffer'` for its
 * bytes.
 * @returns The digest.
 * @throws {TypeError} When the algorithm or the encoding is not one of these.
 * @example
 * ```typescript
 * import {hash} from 'lakutata/security'
 *
 * console.log(hash('abc', 'sm3'))
 * //66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0
 * ```
 */
export function hash(data: string | Uint8Array, algorithm?: HashAlgorithm, encoding?: 'hex' | 'base64' | 'base64url'): string
export function hash(data: string | Uint8Array, algorithm: HashAlgorithm, encoding: 'buffer'): Buffer
export function hash(data: string | Uint8Array, algorithm: HashAlgorithm = 'sha256', encoding: 'hex' | 'base64' | 'base64url' | 'buffer' = 'hex'): string | Buffer {
    if (!ALGORITHMS.has(algorithm)) throw new TypeError(`Unknown digest: ${String(algorithm)}`)
    if (!['hex', 'base64', 'base64url', 'buffer'].includes(encoding)) throw new TypeError(`Unknown encoding: ${String(encoding)}`)
    const digest: Buffer = compat().createHash(algorithm).update(bytesOf(data)).digest()
    return encoding === 'buffer' ? digest : digest.toString(encoding)
}
