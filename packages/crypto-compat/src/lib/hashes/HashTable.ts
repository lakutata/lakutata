/**
 * The digests the package implements (SM3), by the names node:crypto takes for them: what the patch of node:crypto
 * routes to them without loading them
 */

/**
 * A digest of the package
 */
export type JsDigest = 'sm3'

/**
 * The names of the digests in lower case, as OpenSSL takes them (in any case, or as their object identifiers)
 */
const NAMES: ReadonlyMap<string, JsDigest> = new Map([
    ['sm3', 'sm3'], ['rsa-sm3', 'sm3'], ['sm3withrsaencryption', 'sm3'], ['1.2.156.10197.1.401', 'sm3']
])

/**
 * The names of the digests as node:crypto lists them (its getHashes())
 */
export const DIGEST_NAMES: readonly string[] = ['RSA-SM3', 'sm3', 'sm3WithRSAEncryption']

/**
 * The digest of the package a name stands for, undefined for another name or value
 * @param name
 */
export function jsDigest(name: unknown): JsDigest | undefined {
    return typeof name === 'string' ? NAMES.get(name.toLowerCase()) : undefined
}
