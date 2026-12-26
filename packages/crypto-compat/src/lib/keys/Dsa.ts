/**
 * DSA (FIPS 186-4) with the keys of the runtime, where the runtime reads and writes them but neither generates nor signs
 * with them (Bun): their generation as the default provider of OpenSSL 3 generates them (the sizes and the errors of
 * providers/implementations/keymgmt/dsa_kmgmt.c and crypto/ffc/ffc_params_generate.c; the primes from the runtime's own
 * generation of primes), and the signatures of a digest, as crypto/dsa/dsa_ossl.c of OpenSSL makes and checks them, with
 * the digests of providers/implementations/signature/dsa_sig.c (Apache License 2.0, see THIRD_PARTY_NOTICES.md)
 */
import {bitString, DerError, integer, octetString, oid, oidText, readOnly, sequence, sequenceOf, TAG, unsignedOf} from './Der.js'
import {nodeError} from '../internal/NodeErrors.js'

/**
 * A key of the runtime, as the signatures use it
 */
export interface DsaRuntimeKey {
    type: string
    asymmetricKeyType?: string

    export(options: object): unknown
}

/**
 * The natives of DSA: the runtime's primes, keys, digests, random bytes and checks of signatures
 */
export interface DsaNatives {
    generatePrimeSync(size: number, options: { add?: bigint, rem?: bigint, bigint: true }): bigint

    generatePrime(size: number, options: { add?: bigint, rem?: bigint, bigint: true }, callback: (error: Error | null, prime: bigint) => void): void

    createPrivateKey(input: { key: Uint8Array, format: 'der', type: 'pkcs8' }): unknown

    createPublicKey(input: { key: Uint8Array, format: 'der', type: 'spki' }): unknown

    createHash(algorithm: string): { update(data: Uint8Array): { digest(): Uint8Array } }

    randomBytes(size: number): Uint8Array

    verify(algorithm: string, data: Uint8Array, key: { key: Uint8Array, format: 'der', type: 'spki' }, signature: Uint8Array): boolean

    sign(algorithm: string, data: Uint8Array, key: { key: Uint8Array, format: 'der', type: 'pkcs8' }): Uint8Array

    /**
     * The export of a key object of the runtime, as the patch gives it (a private key encrypted with a cipher the runtime
     * lacks)
     */
    exportKey?(key: unknown, options: object): unknown
}

/**
 * The object identifier of DSA keys (1.2.840.10040.4.1)
 */
const DSA_IDENTIFIER: string = '1.2.840.10040.4.1'

/**
 * A DSA key (1024 and 160 bits) and its signature of SHA-256 of `lakutata`: whether the runtime checks DSA signatures
 */
const PROBE_KEY: string = 'MIIBtzCCASsGByqGSM44BAEwggEeAoGBANVv181r9/wO+nFb8dEqD7C+uR++4633pYjatNbPpv9Vf4v97eUuTFlyylksbrMLSr6RHWwyb/nMWgJA' +
    '9s7M1SJkSXbaERIiMtzjdr6siV7wlI9PYXCWFDZElTfeiDujAPFUcD/kxhhR6X3jQ4QHUxXHt5W5fdqCiWb7eH6Dd5Q3AhUA5hSDulom8xuJbqoB' +
    'vDrHnhVhNzUCgYAwGfr3/ZMEmJI5XsHCERnL+qKGqfWa+IbIsbp8jFu9UP1iuqcRAqXE+up5VY9oLqhz5dw69mXP1cbiC4GWntGKB3Arw0kZcjPI' +
    'DBmTUBS0RBVamKjZTp12WgUBpPdzXUPuSDNz2R2vjIv5AndUxyYMhi97XYVFpr4pa7DFaTbSlQOBhQACgYEAv1bkrm1H4g+hE7SjHZ1Jm609BaB4' +
    'Iq+qWFZnAKnlqapQijQyHbybjknaQD8dqB2r8GdFO1yLCLdKNuz4VnTr9tkrY5uNeCnG+6alVFVS+AmtP/pzjwrA6Nn8NTxgzp96x7ru/qDKUJDI' +
    'mwCYzkaG6l2H1bkBq8+Ss9WTd9aym/U='
const PROBE_SIGNATURE: string = 'MC0CFBp5no9rDBWPxWbbXbVgzSD+XeqWAhUA4Zj3OZFFRfQc5+WiB0rU2M5+pTU='

/**
 * A private key of DSA of the probe of the signatures (1024 bits, a subprime of 160), PKCS #8 in DER
 */
const PROBE_PRIVATE_KEY: string = 'MIIBSgIBADCCASsGByqGSM44BAEwggEeAoGBANR6NorWxaT/IBwxuN7t3DB0j2xNhQezBhtQj//7f8/bkjaB7Y917ffrajVx46swf5tZuWPYb+/fwjy1IS2/31kufhBEKjQ9ZvhlMOxEKYdF0sIpfsqdOsfn1/Gg0/2YBajQj9H7V/GD+qCPVzXGo6uxs5FbdRnUpkvHHj1cPSqZAhUA17BngNatHX2gd8nZc7geyPOL228CgYBNKi0ZpeaNxfGyvhydujefzNAiYPZG3GGe0aUr5a3IGeQxi4bNj8s7mg3hZE0wzENdwW0Yb0p9PGwXiGj32VYG+bJW83QFkl5Bezeu0SdQoK9lRS4OcHQlMwjC3lir7gciIO25DIMVCExfEoOUJ3g9eu7j3SjesipKLTn6yCB8vAQWAhQTkeaTmEKwhEHc/2ZFw15FFjGJGA=='

/**
 * Whether the runtime signs and checks with DSA keys (Bun reads its keys and signs and checks nothing with them;
 * Electron checks their signatures and makes none)
 * @param natives
 */
export function runtimeHasDsa(natives: DsaNatives): boolean {
    try {
        if (!natives.verify('sha256', Buffer.from('lakutata'), {key: Buffer.from(PROBE_KEY, 'base64'), format: 'der', type: 'spki'}, Buffer.from(PROBE_SIGNATURE, 'base64'))) return false
        natives.sign('sha256', Buffer.from('lakutata'), {key: Buffer.from(PROBE_PRIVATE_KEY, 'base64'), format: 'der', type: 'pkcs8'})
        return true
    } catch {
        return false
    }
}

/**
 * The error of OpenSSL's provider for the sizes it does not generate (a prime under 512 bits in FIPS 186-2, a
 * subprime of no digest's size): its keymgmt failed without an error of its own
 */
function keymgmtFailure(): Error {
    return new Error('error:030000E9:digital envelope routines::provider keymgmt failure')
}

/**
 * The error of OpenSSL for a domain too small for a key (a prime under 1024 bits)
 */
function badFfcParameters(): Error {
    return new Error('error:05000072:dsa routines::bad ffc parameters')
}

/**
 * The sizes of the domain of a generation, as the default provider of OpenSSL 3 takes them: the subprime of 224 bits
 * by default (0: 160 bits, or 256 for a prime of 2048 bits or more) and of the size of a digest (160, 224, 256 bits); a
 * prime under 2048 bits by FIPS 186-2 (of 512 bits at least, rounded up to a multiple of 64), larger ones by FIPS 186-4;
 * a prime of 1024 bits at least for a key
 * @param modulusLength
 * @param divisorLength -1 when not given
 * @throws {Error} The errors of OpenSSL, without a code
 */
export function dsaSizes(modulusLength: number, divisorLength: number): { L: number, N: number } {
    const N: number = divisorLength === -1 ? 224 : divisorLength === 0 ? (modulusLength >= 2048 ? 256 : 160) : divisorLength
    if (N !== 160 && N !== 224 && N !== 256) throw keymgmtFailure()
    let L: number = modulusLength
    if (L < 2048) {
        if (L < 512) throw keymgmtFailure()
        L = Math.ceil(L / 64) * 64
    }
    if (L < 1024) throw badFfcParameters()
    return {L: L, N: N}
}

/**
 * The bytes of a positive integer, big-endian
 * @param value
 * @param length The length to pad to
 */
function bytesOf(value: bigint, length: number = 0): Uint8Array {
    let hex: string = value.toString(16)
    if (hex.length & 1) hex = `0${hex}`
    return Buffer.from(hex.padStart(length * 2, '0'), 'hex')
}

/**
 * A positive integer of bytes, big-endian
 * @param bytes
 */
function valueOf(bytes: Uint8Array): bigint {
    return bytes.length ? BigInt(`0x${Buffer.from(bytes).toString('hex')}`) : 0n
}

/**
 * The length of an integer in bits
 * @param value
 */
function bitLength(value: bigint): number {
    return value ? value.toString(2).length : 0
}

/**
 * The power of a base modulo a number
 * @param base
 * @param exponent
 * @param modulus
 */
function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
    let result: bigint = 1n
    base %= modulus
    for (; exponent > 0n; exponent >>= 1n) {
        if (exponent & 1n) result = result * base % modulus
        base = base * base % modulus
    }
    return result
}

/**
 * The inverse of a number modulo a prime (Fermat's little theorem)
 * @param value
 * @param prime
 */
function modInverse(value: bigint, prime: bigint): bigint {
    return modPow(value, prime - 2n, prime)
}

/**
 * A random integer from 1 to an upper bound, exclusive (bits of its length, until one is below)
 * @param natives
 * @param bound
 */
function randomBelow(natives: DsaNatives, bound: bigint): bigint {
    const bits: number = bitLength(bound)
    const bytes: number = Math.ceil(bits / 8)
    const mask: bigint = (1n << BigInt(bits)) - 1n
    for (; ;) {
        const candidate: bigint = valueOf(natives.randomBytes(bytes)) & mask
        if (candidate > 0n && candidate < bound) return candidate
    }
}

/**
 * A domain and a key pair of DSA
 */
export interface DsaKey {
    p: bigint
    q: bigint
    g: bigint
    y: bigint
    x?: bigint
}

/**
 * The domain and the keys from the primes: the generator from h = 2 up (OpenSSL's unverifiable generator of FIPS 186-4
 * A.2.1), a private key below q, its public key
 * @param natives
 * @param p
 * @param q
 */
function keyOf(natives: DsaNatives, p: bigint, q: bigint): DsaKey {
    const exponent: bigint = (p - 1n) / q
    let g: bigint = 1n
    for (let h: bigint = 2n; g === 1n; h++) g = modPow(h, exponent, p)
    const x: bigint = randomBelow(natives, q)
    return {p: p, q: q, g: g, x: x, y: modPow(g, x, p)}
}

/**
 * The parameters of a DSA key (Dss-Parms) and its AlgorithmIdentifier
 * @param key
 */
function algorithmOf(key: DsaKey): Uint8Array {
    return sequence(oid(DSA_IDENTIFIER), sequence(integer(bytesOf(key.p)), integer(bytesOf(key.q)), integer(bytesOf(key.g))))
}

/**
 * The PrivateKeyInfo and the SubjectPublicKeyInfo of a key
 * @param key
 */
export function dsaKeyDer(key: DsaKey): { pkcs8: Uint8Array, spki: Uint8Array } {
    const algorithm: Uint8Array = algorithmOf(key)
    return {
        pkcs8: sequence(integer(0), algorithm, octetString(integer(bytesOf(key.x!)))),
        spki: sequence(algorithm, bitString(integer(bytesOf(key.y))))
    }
}

/**
 * The key objects of the runtime of a key
 * @param natives
 * @param key
 */
function keyObjects(natives: DsaNatives, key: DsaKey): { publicKey: unknown, privateKey: unknown } {
    const {pkcs8, spki} = dsaKeyDer(key)
    return {publicKey: natives.createPublicKey({key: spki, format: 'der', type: 'spki'}), privateKey: natives.createPrivateKey({key: pkcs8, format: 'der', type: 'pkcs8'})}
}

/**
 * Generate a DSA key pair of the runtime: its primes from the runtime (q of N bits, p of L bits with p = 1 modulo 2q)
 * @param natives
 * @param modulusLength
 * @param divisorLength -1 when not given
 * @throws {Error} The errors of OpenSSL for the sizes it does not take
 */
export function generateDsaKeyPairSync(natives: DsaNatives, modulusLength: number, divisorLength: number): { publicKey: unknown, privateKey: unknown } {
    const {L, N} = dsaSizes(modulusLength, divisorLength)
    const q: bigint = natives.generatePrimeSync(N, {bigint: true})
    const p: bigint = natives.generatePrimeSync(L, {add: 2n * q, rem: 1n, bigint: true})
    return keyObjects(natives, keyOf(natives, p, q))
}

/**
 * Generate a DSA key pair of the runtime, its primes by the asynchronous generation of the runtime
 * @param natives
 * @param modulusLength
 * @param divisorLength -1 when not given
 * @param callback Given the pair, or the error of OpenSSL for the sizes
 */
export function generateDsaKeyPair(natives: DsaNatives, modulusLength: number, divisorLength: number, callback: (error: Error | null, pair?: { publicKey: unknown, privateKey: unknown }) => void): void {
    let sizes: { L: number, N: number }
    try {
        sizes = dsaSizes(modulusLength, divisorLength)
    } catch (error) {
        setImmediate((): void => callback(error as Error))
        return
    }
    natives.generatePrime(sizes.N, {bigint: true}, (error: Error | null, q: bigint): void => {
        if (error) return callback(error)
        natives.generatePrime(sizes.L, {add: 2n * q, rem: 1n, bigint: true}, (failure: Error | null, p: bigint): void => {
            if (failure) return callback(failure)
            let pair: { publicKey: unknown, privateKey: unknown }
            try {
                pair = keyObjects(natives, keyOf(natives, p, q))
            } catch (problem) {
                return callback(problem as Error)
            }
            callback(null, pair)
        })
    })
}

/**
 * The domains and the keys of the key objects of the runtime, read once
 */
const KEYS: WeakMap<object, DsaKey> = new WeakMap()

/**
 * The domain and the key of a key of the runtime: from its PrivateKeyInfo (the public key derived), or its
 * SubjectPublicKeyInfo
 * @param key
 */
export function dsaKeyOf(key: DsaRuntimeKey): DsaKey {
    let read: DsaKey | undefined = KEYS.get(key)
    if (read) return read
    const isPrivate: boolean = key.type === 'private'
    const der: Uint8Array = key.export({type: isPrivate ? 'pkcs8' : 'spki', format: 'der'}) as Uint8Array
    const fields = sequenceOf(readOnly(der, TAG.SEQUENCE), isPrivate ? [TAG.INTEGER, TAG.SEQUENCE, TAG.OCTET_STRING, undefined] : [TAG.SEQUENCE, TAG.BIT_STRING], isPrivate ? 3 : 2)
    const algorithm = fields[isPrivate ? 1 : 0]
    const [identifier, parameters] = sequenceOf(algorithm, [TAG.OID, TAG.SEQUENCE])
    if (oidText(identifier.content) !== DSA_IDENTIFIER) throw new DerError('Not a DSA key')
    const [p, q, g] = sequenceOf(parameters, [TAG.INTEGER, TAG.INTEGER, TAG.INTEGER]).map((field): bigint => valueOf(unsignedOf(field.content)))
    if (isPrivate) {
        const x: bigint = valueOf(unsignedOf(readOnly(fields[2].content, TAG.INTEGER).content))
        read = {p: p, q: q, g: g, x: x, y: modPow(g, x, p)}
    } else {
        const bits: Uint8Array = fields[1].content
        if (bits[0] !== 0) throw new DerError('Unexpected DER bit string')
        read = {p: p, q: q, g: g, y: valueOf(unsignedOf(readOnly(bits.subarray(1), TAG.INTEGER).content))}
    }
    KEYS.set(key, read)
    return read
}

/**
 * The digests a DSA signature takes in OpenSSL (its approved digests): SHA-1, SHA-2, SHA-3; known by their digests of
 * nothing, so that any of their names is
 */
const DSA_DIGESTS: readonly string[] = ['sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha512-224', 'sha512-256', 'sha3-224', 'sha3-256', 'sha3-384', 'sha3-512']
let dsaDigests: Set<string> | undefined

/**
 * The digest of nothing of a digest, in hex
 * @param natives
 * @param algorithm
 */
function emptyDigest(natives: DsaNatives, algorithm: string): string {
    return Buffer.from(natives.createHash(algorithm).update(new Uint8Array(0)).digest()).toString('hex')
}

/**
 * The digests named, whether OpenSSL takes them for DSA
 */
const DIGEST_CHECKS: Map<string, boolean> = new Map()

/**
 * Check that a digest is one a DSA signature takes, before the digest is made, as the provider of OpenSSL checks it
 * @param natives
 * @param algorithm A name the runtime's hashes take
 * @throws {Error} The error of OpenSSL for another digest
 */
export function checkDsaDigest(natives: DsaNatives, algorithm: string): void {
    let allowed: boolean | undefined = DIGEST_CHECKS.get(algorithm)
    if (allowed === undefined) {
        dsaDigests ??= new Set(DSA_DIGESTS.map((name: string): string => emptyDigest(natives, name)))
        allowed = dsaDigests.has(emptyDigest(natives, algorithm))
        DIGEST_CHECKS.set(algorithm, allowed)
    }
    if (!allowed) throw nodeError(Error, 'ERR_OSSL_DIGEST_NOT_ALLOWED', 'error:1C8000AE:Provider routines::digest not allowed')
}

/**
 * The integer of a digest, its leftmost bytes as many as those of q (FIPS 186-3, 4.2; the subprimes are of whole bytes)
 * @param hash
 * @param q
 */
function digestValue(hash: Uint8Array, q: bigint): bigint {
    return valueOf(hash.subarray(0, Math.min(hash.length, Math.ceil(bitLength(q) / 8))))
}

/**
 * Sign a digest with a DSA private key (dsa_do_sign of OpenSSL): r = (g^k mod p) mod q, s = k^-1 (z + x r) mod q for a
 * random k, again when either is 0; DER (Dss-Sig-Value) or IEEE P1363 (r and s of the length of q)
 * @param natives
 * @param key
 * @param hash
 * @param encoding
 */
export function dsaSignDigest(natives: DsaNatives, key: DsaKey, hash: Uint8Array, encoding: 'der' | 'ieee-p1363'): Buffer {
    const {p, q, g, x} = key
    const z: bigint = digestValue(hash, q)
    for (; ;) {
        const k: bigint = randomBelow(natives, q)
        const r: bigint = modPow(g, k, p) % q
        if (!r) continue
        const s: bigint = modInverse(k, q) * (z + x! * r) % q
        if (!s) continue
        const size: number = Math.ceil(bitLength(q) / 8)
        return Buffer.from(encoding === 'ieee-p1363' ? Buffer.concat([bytesOf(r, size), bytesOf(s, size)]) : sequence(integer(bytesOf(r)), integer(bytesOf(s))))
    }
}

/**
 * The r and s of a signature: IEEE P1363 of the length of q, or DER as OpenSSL reads it (a Dss-Sig-Value which encodes
 * again into the same bytes); undefined for another
 * @param signature
 * @param size The length of q in bytes
 * @param encoding
 */
function signatureValues(signature: Uint8Array, size: number, encoding: 'der' | 'ieee-p1363'): [bigint, bigint] | undefined {
    if (encoding === 'ieee-p1363') return signature.length === size * 2 ? [valueOf(signature.subarray(0, size)), valueOf(signature.subarray(size))] : undefined
    try {
        const [r, s] = sequenceOf(readOnly(signature, TAG.SEQUENCE), [TAG.INTEGER, TAG.INTEGER])
        const values: [bigint, bigint] = [valueOf(unsignedOf(r.content)), valueOf(unsignedOf(s.content))]
        return Buffer.from(sequence(integer(bytesOf(values[0])), integer(bytesOf(values[1])))).equals(Buffer.from(signature)) ? values : undefined
    } catch {
        return undefined
    }
}

/**
 * Check a signature of a digest with a DSA key (dsa_do_verify of OpenSSL): false for a subprime of another size than
 * 160, 224 or 256 bits, a prime of more than 10000 bits, a signature which is not one, or r or s outside 1 to q - 1
 * @param key
 * @param hash
 * @param signature
 * @param encoding
 */
export function dsaVerifyDigest(key: DsaKey, hash: Uint8Array, signature: Uint8Array, encoding: 'der' | 'ieee-p1363'): boolean {
    const {p, q, g, y} = key
    const bits: number = bitLength(q)
    if ((bits !== 160 && bits !== 224 && bits !== 256) || bitLength(p) > 10000) return false
    const values: [bigint, bigint] | undefined = signatureValues(signature, Math.ceil(bits / 8), encoding)
    if (!values) return false
    const [r, s] = values
    if (r <= 0n || r >= q || s <= 0n || s >= q) return false
    const w: bigint = modInverse(s, q)
    const u1: bigint = digestValue(hash, q) * w % q
    const u2: bigint = r * w % q
    return modPow(g, u1, p) * modPow(y, u2, p) % p % q === r
}

/**
 * The length of the signatures of IEEE P1363 of a DSA key: r and s of the length of q
 * @param key
 */
export function dsaSignatureLength(key: DsaKey): number {
    return Math.ceil(bitLength(key.q) / 8) * 2
}
