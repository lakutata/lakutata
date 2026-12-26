/**
 * The digests the package implements (SM3, SHA-3, SHAKE, BLAKE2, SHA-512/224 and SHA-512/256), by the names node:crypto
 * takes for them: what the patch of node:crypto routes to them without loading them
 */

/**
 * A digest of the package
 */
export type JsDigest = 'sm3' | 'sha3-224' | 'sha3-256' | 'sha3-384' | 'sha3-512' | 'shake128' | 'shake256' | 'blake2b512' | 'blake2s256' | 'sha512-224' | 'sha512-256'

/**
 * The digests whose output has any length (XOFs), 16 and 32 bytes by default
 */
export const XOF_DIGESTS: ReadonlySet<JsDigest> = new Set<JsDigest>(['shake128', 'shake256'])

/**
 * The names of the digests in lower case, as OpenSSL takes them (in any case, or as their object identifiers)
 */
const NAMES: ReadonlyMap<string, JsDigest> = new Map<string, JsDigest>([
    ['sm3', 'sm3'], ['rsa-sm3', 'sm3'], ['sm3withrsaencryption', 'sm3'], ['1.2.156.10197.1.401', 'sm3'],
    ...([[224, 7], [256, 8], [384, 9], [512, 10]] as const).flatMap(([bits, arc]): [string, JsDigest][] => [
        [`sha3-${bits}`, `sha3-${bits}`], [`rsa-sha3-${bits}`, `sha3-${bits}`], [`id-rsassa-pkcs1-v1_5-with-sha3-${bits}`, `sha3-${bits}`], [`2.16.840.1.101.3.4.2.${arc}`, `sha3-${bits}`]
    ]),
    ['shake128', 'shake128'], ['shake-128', 'shake128'], ['2.16.840.1.101.3.4.2.11', 'shake128'],
    ['shake256', 'shake256'], ['shake-256', 'shake256'], ['2.16.840.1.101.3.4.2.12', 'shake256'],
    ['blake2b512', 'blake2b512'], ['blake2b-512', 'blake2b512'], ['1.3.6.1.4.1.1722.12.2.1.16', 'blake2b512'],
    ['blake2s256', 'blake2s256'], ['blake2s-256', 'blake2s256'], ['1.3.6.1.4.1.1722.12.2.2.8', 'blake2s256'],
    ...([[224, 5], [256, 6]] as const).flatMap(([bits, arc]): [string, JsDigest][] => [
        [`sha512-${bits}`, `sha512-${bits}`], [`rsa-sha512/${bits}`, `sha512-${bits}`], [`sha512-${bits}withrsaencryption`, `sha512-${bits}`], [`2.16.840.1.101.3.4.2.${arc}`, `sha512-${bits}`]
    ])
])

/**
 * The names of each digest as node:crypto lists them (its getHashes())
 */
export const DIGEST_NAMES: Readonly<Record<JsDigest, readonly string[]>> = {
    'sm3': ['RSA-SM3', 'sm3', 'sm3WithRSAEncryption'],
    'sha3-224': ['RSA-SHA3-224', 'id-rsassa-pkcs1-v1_5-with-sha3-224', 'sha3-224'],
    'sha3-256': ['RSA-SHA3-256', 'id-rsassa-pkcs1-v1_5-with-sha3-256', 'sha3-256'],
    'sha3-384': ['RSA-SHA3-384', 'id-rsassa-pkcs1-v1_5-with-sha3-384', 'sha3-384'],
    'sha3-512': ['RSA-SHA3-512', 'id-rsassa-pkcs1-v1_5-with-sha3-512', 'sha3-512'],
    'shake128': ['shake128'],
    'shake256': ['shake256'],
    'blake2b512': ['blake2b512'],
    'blake2s256': ['blake2s256'],
    'sha512-224': ['RSA-SHA512/224', 'sha512-224', 'sha512-224WithRSAEncryption'],
    'sha512-256': ['RSA-SHA512/256', 'sha512-256', 'sha512-256WithRSAEncryption']
}

/**
 * The object identifiers of the digests OpenSSL takes as their names, and the names of their digests (those of the
 * package by NAMES)
 */
const IDENTIFIERS: ReadonlyMap<string, string> = new Map([
    ['1.2.840.113549.2.5', 'md5'], ['1.3.14.3.2.26', 'sha1'], ['2.16.840.1.101.3.4.2.4', 'sha224'], ['2.16.840.1.101.3.4.2.1', 'sha256'],
    ['2.16.840.1.101.3.4.2.2', 'sha384'], ['2.16.840.1.101.3.4.2.3', 'sha512'], ['1.3.36.3.2.1', 'ripemd160']
])

/**
 * The other names OpenSSL takes for the digests (its names of SHA-2, SHA-1, MD5 and RIPEMD-160, in any case), and the
 * names of their digests, which every runtime takes (BoringSSL takes none of them)
 */
const ALIASES: ReadonlyMap<string, string> = new Map([
    ['sha-1', 'sha1'], ['ssl3-sha1', 'sha1'], ['rsa-sha1-2', 'sha1'], ['ssl3-md5', 'md5'], ['ripemd-160', 'ripemd160'], ['ripemd', 'ripemd160'], ['rmd160', 'ripemd160'],
    ['rsa-ripemd160', 'ripemd160'], ['ripemd160withrsa', 'ripemd160'],
    ...(['224', '256'] as const).flatMap((bits: string): [string, string][] => [[`rsa-sha512/${bits}`, `sha512-${bits}`], [`sha512-${bits}withrsaencryption`, `sha512-${bits}`]]),
    ...(['224', '256', '384', '512'] as const).flatMap((bits: string): [string, string][] => [[`sha2-${bits}`, `sha${bits}`], [`sha-${bits}`, `sha${bits}`]]),
    ...(['224', '256'] as const).flatMap((bits: string): [string, string][] => [[`sha2-512/${bits}`, `sha512-${bits}`], [`sha-512/${bits}`, `sha512-${bits}`]])
])

/**
 * The names node:crypto lists for the digests of the runtimes (its getHashes()), the package's apart (DIGEST_NAMES)
 */
export const RUNTIME_DIGEST_NAMES: readonly string[] = [
    'RSA-MD5', 'md5', 'md5WithRSAEncryption', 'ssl3-md5', 'md5-sha1', 'RSA-RIPEMD160', 'ripemd', 'ripemd160', 'ripemd160WithRSA', 'rmd160',
    'RSA-SHA1', 'RSA-SHA1-2', 'sha1', 'sha1WithRSAEncryption', 'ssl3-sha1', 'RSA-SHA224', 'sha224', 'sha224WithRSAEncryption',
    'RSA-SHA256', 'sha256', 'sha256WithRSAEncryption', 'RSA-SHA384', 'sha384', 'sha384WithRSAEncryption', 'RSA-SHA512', 'sha512', 'sha512WithRSAEncryption',
    //Those of SHA-512/224 and SHA-512/256 where the runtime has them, which it may not list by these names
    'RSA-SHA512/224', 'sha512-224', 'sha512-224WithRSAEncryption', 'RSA-SHA512/256', 'sha512-256', 'sha512-256WithRSAEncryption'
]

/**
 * The name every runtime takes for a digest OpenSSL takes by another name (SHA-256, SHA2-256) or by its object
 * identifier; undefined for another value
 * @param name
 */
export function canonicalDigest(name: unknown): string | undefined {
    return identifiedDigest(name) ?? (typeof name === 'string' ? ALIASES.get(name.toLowerCase()) : undefined)
}

/**
 * The name of the digest an object identifier stands for (any digest OpenSSL takes by it), undefined for another value
 * @param name
 */
export function identifiedDigest(name: unknown): string | undefined {
    if (typeof name !== 'string' || !/^\d+(\.\d+)+$/.test(name)) return undefined
    return IDENTIFIERS.get(name) ?? NAMES.get(name)
}

/**
 * The digest of the package a name stands for, undefined for another name or value
 * @param name
 */
export function jsDigest(name: unknown): JsDigest | undefined {
    if (typeof name !== 'string') return undefined
    const lower: string = name.toLowerCase()
    //By the other names of OpenSSL too (SHA2-512/224)
    return NAMES.get(lower) ?? NAMES.get(ALIASES.get(lower) ?? '')
}

/**
 * The digest of the package a name stands for, when the runtime lacks it: the runtime has a digest when its
 * getHashes() lists the digest's name, or when it creates the digest (its other names and object identifiers are
 * taken alike)
 * @param name
 * @param runtimeHas Whether the runtime has a digest: the names of its getHashes() in lower case, or a check
 */
export function lackedDigest(name: unknown, runtimeHas: ReadonlySet<string> | ((digest: JsDigest) => boolean)): JsDigest | undefined {
    const digest: JsDigest | undefined = jsDigest(name)
    if (digest === undefined) return undefined
    return (typeof runtimeHas === 'function' ? runtimeHas(digest) : runtimeHas.has(digest)) ? undefined : digest
}

/**
 * The digest the signatures and the encryptions of the keys compute here when the runtime lacks it
 * @param name
 * @param runtimeHas Whether the runtime has a digest: the names of its getHashes() in lower case, or a check
 */
export function lackedKeyDigest(name: unknown, runtimeHas: ReadonlySet<string> | ((digest: JsDigest) => boolean)): JsDigest | undefined {
    return lackedDigest(name, runtimeHas)
}
