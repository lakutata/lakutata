import {type KeyObject} from 'node:crypto'
import {sm2Sign, sm2Verify} from '@lakutata/crypto-compat/sm2'
import {bytesOf, compat, curveOf, generatePair, type KeyInput, type KeyPair, privateKeyOf, publicKeyOf} from '../lib/Keys.js'

/**
 * The algorithms of the signatures: Ed25519 (the default), Ed448, ECDSA on the curves of NIST, secp256k1 and brainpool,
 * RSA with PSS, and SM2 (with the identifier of the signer, GB/T 32918.2)
 */
export type SigningAlgorithm = 'ed25519' | 'ed448' | 'ecdsa-p256' | 'ecdsa-p384' | 'ecdsa-p521' | 'ecdsa-secp256k1' |
    'ecdsa-brainpoolP256r1' | 'ecdsa-brainpoolP384r1' | 'ecdsa-brainpoolP512r1' | 'rsa-pss' | 'sm2'

/**
 * The key types of the algorithms and their options of generation
 */
const GENERATIONS: Readonly<Record<SigningAlgorithm, [string, object]>> = {
    'ed25519': ['ed25519', {}],
    'ed448': ['ed448', {}],
    'ecdsa-p256': ['ec', {namedCurve: 'P-256'}],
    'ecdsa-p384': ['ec', {namedCurve: 'P-384'}],
    'ecdsa-p521': ['ec', {namedCurve: 'P-521'}],
    'ecdsa-secp256k1': ['ec', {namedCurve: 'secp256k1'}],
    'ecdsa-brainpoolP256r1': ['ec', {namedCurve: 'brainpoolP256r1'}],
    'ecdsa-brainpoolP384r1': ['ec', {namedCurve: 'brainpoolP384r1'}],
    'ecdsa-brainpoolP512r1': ['ec', {namedCurve: 'brainpoolP512r1'}],
    //An RSA key of 3072 bits, which signs with PSS
    'rsa-pss': ['rsa', {modulusLength: 3072}],
    'sm2': ['ec', {namedCurve: 'SM2'}]
}

/**
 * The digests of ECDSA by the curves (Node.js names the NIST curves prime256v1, secp384r1, secp521r1), and the
 * lengths of their numbers in bytes
 */
const CURVES: Readonly<Record<string, [string, number]>> = {
    'prime256v1': ['sha256', 32], 'P-256': ['sha256', 32], 'secp384r1': ['sha384', 48], 'P-384': ['sha384', 48],
    'secp521r1': ['sha512', 66], 'P-521': ['sha512', 66], 'secp256k1': ['sha256', 32],
    'brainpoolP256r1': ['sha256', 32], 'brainpoolP384r1': ['sha384', 48], 'brainpoolP512r1': ['sha512', 64]
}

/**
 * The salt of PSS: the length of SHA-256
 */
const PSS_SALT_LENGTH: number = 32

/**
 * The options of the signatures
 */
export interface SignatureOptions {
    /**
     * The passphrase of an encrypted private key.
     */
    passphrase?: string
    /**
     * The identifier of the signer of SM2: a string (its UTF-8 bytes) or bytes, `1234567812345678` by default. Other
     * algorithms ignore it.
     */
    userId?: string | Uint8Array
}

/**
 * How a key signs: its algorithm of node:crypto and its options, or SM2
 * @param key
 */
function schemeOf(key: KeyObject): { kind: 'eddsa', length: number } | { kind: 'ecdsa', digest: string, size: number } | { kind: 'rsa' } | { kind: 'sm2' } {
    switch (key.asymmetricKeyType) {
        case 'ed25519':
            return {kind: 'eddsa', length: 64}
        case 'ed448':
            return {kind: 'eddsa', length: 114}
        case 'rsa':
        case 'rsa-pss':
            return {kind: 'rsa'}
        case 'ec':
        case undefined: {
            const curve: string | undefined = curveOf(key)
            if (curve === 'SM2') return {kind: 'sm2'}
            const scheme: [string, number] | undefined = curve === undefined ? undefined : CURVES[curve]
            if (scheme) return {kind: 'ecdsa', digest: scheme[0], size: scheme[1]}
            throw new TypeError(`The keys of the curve ${String(curve)} do not sign here`)
        }
        default:
            throw new TypeError(`The keys of the type ${key.asymmetricKeyType} do not sign`)
    }
}

/**
 * Generate a key pair for signatures, off the main thread, in every runtime (Node.js, Bun, Electron).
 * @param algorithm The algorithm: `'ed25519'` (the default), `'ed448'`, `'ecdsa-p256'`, `'ecdsa-p384'`,
 * `'ecdsa-p521'`, `'ecdsa-secp256k1'`, `'ecdsa-brainpoolP256r1'`, `'ecdsa-brainpoolP384r1'`, `'ecdsa-brainpoolP512r1'`,
 * `'rsa-pss'` (an RSA key of 3072 bits, which signs with PSS) or `'sm2'` (whose keys also encrypt with
 * {@link encryptBySM2} and exchange keys with {@link exchangeKeysBySM2}).
 * @param options `passphrase`: encrypts the private key (PKCS #8 with PBES2, AES-256-CBC; SM4-CBC for SM2).
 * @returns The key pair, PEM: the public key (SPKI) and the private key (PKCS #8).
 * @throws {TypeError} When the algorithm is not one of these.
 * @example
 * ```typescript
 * import {generateSigningKeys, sign, verifySignature} from 'lakutata/security'
 *
 * const {publicKey, privateKey} = await generateSigningKeys('ed25519')
 * const signature: string = sign('an order', privateKey)
 * console.log(verifySignature('an order', signature, publicKey))
 * //true
 * ```
 */
export function generateSigningKeys(algorithm: SigningAlgorithm = 'ed25519', options?: { passphrase?: string }): Promise<KeyPair> {
    const generation: [string, object] | undefined = Object.hasOwn(GENERATIONS, algorithm) ? GENERATIONS[algorithm] : undefined
    if (!generation) return Promise.reject(new TypeError(`Unknown signing algorithm: ${String(algorithm)}`))
    return generatePair(generation[0], generation[1], options?.passphrase)
}

/**
 * Sign data with a private key: the algorithm is the one of the key (EdDSA; ECDSA on SHA-256, SHA-384 or SHA-512 by
 * the size of its curve, in DER; RSA with PSS on SHA-256 and a salt of 32 bytes; SM2 with the identifier of the signer
 * and SM3, in DER), in every runtime.
 * @param data The data: a string (its UTF-8 bytes) or bytes.
 * @param privateKey The private key: PEM, DER (PKCS #8), a JWK or a key object.
 * @param options `passphrase` of an encrypted private key, `userId` of SM2.
 * @returns The signature, base64url encoded without padding.
 * @throws {TypeError} When the key is not a private key that signs.
 * @example
 * ```typescript
 * import {generateSigningKeys, sign, verifySignature} from 'lakutata/security'
 *
 * //SM2, where a project requires the Chinese commercial cryptography: the identifier of the signer is part of it
 * const {publicKey, privateKey} = await generateSigningKeys('sm2')
 * const signature: string = sign('an order', privateKey, {userId: 'alice@example.com'})
 * console.log(verifySignature('an order', signature, publicKey, {userId: 'alice@example.com'}))
 * //true
 * ```
 */
export function sign(data: string | Uint8Array, privateKey: KeyInput, options?: SignatureOptions): string {
    const bytes: Buffer = bytesOf(data)
    const key: KeyObject = privateKeyOf(privateKey, options?.passphrase)
    const scheme = schemeOf(key)
    switch (scheme.kind) {
        case 'eddsa':
            return compat().sign(null, bytes, key).toString('base64url')
        case 'ecdsa':
            return compat().sign(scheme.digest, bytes, key).toString('base64url')
        case 'rsa':
            return compat().sign('sha256', bytes, {key: key, padding: compat().constants.RSA_PKCS1_PSS_PADDING, saltLength: PSS_SALT_LENGTH}).toString('base64url')
        default:
            return sm2Sign(bytes, key, {userId: options?.userId}).toString('base64url')
    }
}

/**
 * Whether bytes are a signature of ECDSA in strict DER: a sequence of two positive integers in their shortest form, of
 * the size of the curve at most
 * @param signature
 * @param size
 */
function isDerSignature(signature: Buffer, size: number): boolean {
    const integerEnd = (offset: number): number => {
        if (signature[offset] !== 0x02) return -1
        const length: number = signature[offset + 1]
        //Short lengths only (the numbers are smaller than 128 bytes), not empty, positive, shortest
        if (length === undefined || length & 0x80 || length === 0 || length > size + 1) return -1
        const first: number = signature[offset + 2]
        if (first & 0x80 || (first === 0 && length > 1 && !(signature[offset + 3] & 0x80))) return -1
        return offset + 2 + length
    }
    if (signature.length < 8 || signature[0] !== 0x30) return false
    const header: number = signature[1] & 0x80 ? 2 + (signature[1] & 0x7f) : 2
    if (header === 3 && signature[2] < 0x80) return false
    const length: number = header === 2 ? signature[1] : signature[2]
    if (header > 3 || header + length !== signature.length) return false
    const second: number = integerEnd(header)
    return second > 0 && integerEnd(second) === signature.length
}

/**
 * Check a signature made by {@link sign}: false for a signature of other data, of another key, or for a value which is
 * not a signature (its length and encoding are checked before the key checks it).
 * @param data The data: a string (its UTF-8 bytes) or bytes.
 * @param signature The signature, base64url as {@link sign} returns it.
 * @param publicKey The public key (or the private key): PEM, DER (SPKI or PKCS #8), a JWK or a key object.
 * @param options `userId` of SM2 (`1234567812345678` by default), `passphrase` of an encrypted private key.
 * @returns Whether the signature is valid.
 * @throws {TypeError} When the key is not a key that signs.
 * @example
 * ```typescript
 * import {generateSigningKeys, sign, verifySignature} from 'lakutata/security'
 *
 * const {publicKey, privateKey} = await generateSigningKeys('ecdsa-p256')
 * const signature: string = sign('an order', privateKey)
 * console.log(verifySignature('another order', signature, publicKey))
 * //false
 * ```
 */
export function verifySignature(data: string | Uint8Array, signature: string, publicKey: KeyInput, options?: SignatureOptions): boolean {
    const bytes: Buffer = bytesOf(data)
    if (typeof signature !== 'string') throw new TypeError('The signature must be a string (base64url)')
    const signatureBytes: Buffer = Buffer.from(signature, 'base64url')
    const key: KeyObject = publicKeyOf(publicKey, options?.passphrase)
    const scheme = schemeOf(key)
    switch (scheme.kind) {
        case 'eddsa':
            return signatureBytes.length === scheme.length && compat().verify(null, bytes, key, signatureBytes)
        case 'ecdsa':
            return isDerSignature(signatureBytes, scheme.size) && compat().verify(scheme.digest, bytes, key, signatureBytes)
        case 'rsa': {
            const modulus: number = Math.ceil(((key.asymmetricKeyDetails as { modulusLength?: number } | undefined)?.modulusLength ?? 0) / 8)
            return signatureBytes.length === modulus && compat().verify('sha256', bytes, {key: key, padding: compat().constants.RSA_PKCS1_PSS_PADDING, saltLength: PSS_SALT_LENGTH}, signatureBytes)
        }
        default:
            return sm2Verify(bytes, signatureBytes, key, {userId: options?.userId})
    }
}
