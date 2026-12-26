/**
 * The signatures of the keys the runtime lacks, as node:crypto makes and checks them with OpenSSL: Ed448 (RFC 8032,
 * with a context), ECDSA on secp256k1 and the brainpool curves (DER or IEEE P1363), RSASSA-PSS (EMSA-PSS of RFC 8017 in
 * JavaScript on the native RSA operation, with the restrictions of the key)
 */
import {nodeError, type NodeError} from '../internal/NodeErrors.js'
import {dsaKeyOf, dsaSignatureLength} from './Dsa.js'
import {invert, mod} from '../../vendor/noble-curves/abstract/modular.js'
import {identifiedDigest, jsDigest, XOF_DIGESTS} from '../hashes/HashTable.js'
import {ed448, nistCurve, WEIERSTRASS} from './Curves.js'
import {bitsOf, readOnly, sequenceOf, TAG} from './Der.js'
import {CURVES, digestName, type JsCurve, type KeyMaterial, rsaNumbers, rsaPkcs8, rsaSpki} from './KeyFormats.js'
import {type KeyEncryptionNatives} from './KeyEncryption.js'

/**
 * The natives of the runtime the signatures use: its digests, its random bytes, its raw RSA operation
 */
export interface SignatureNatives extends KeyEncryptionNatives {
    createPrivateKey(input: { key: Uint8Array, format: 'der', type: 'pkcs8' }): unknown

    createPublicKey(input: { key: Uint8Array, format: 'der', type: 'spki' }): unknown

    privateDecrypt(key: { key: unknown, padding: number }, data: Uint8Array): Uint8Array

    publicEncrypt(key: { key: unknown, padding: number }, data: Uint8Array): Uint8Array

    constants: { RSA_NO_PADDING: number, RSA_PKCS1_PSS_PADDING: number }
}

/**
 * The options of a signature, read from the key argument as Node.js reads them
 */
export interface SignatureOptions {
    padding?: number
    saltLength?: number
    dsaEncoding: 'der' | 'ieee-p1363'
    context?: Uint8Array
}

/**
 * The salt lengths of OpenSSL with a meaning: the length of the digest; the largest when signing, any when checking;
 * the largest; the length of the digest at most the largest when signing, any when checking
 */
const SALT_DIGEST: number = -1
const SALT_AUTO: number = -2
const SALT_MAX: number = -3
const SALT_AUTO_DIGEST_MAX: number = -4

/**
 * The error of OpenSSL for a salt length it does not take
 */
function invalidSaltLength(): NodeError {
    return openssl('ERR_OSSL_INVALID_SALT_LENGTH', 'error:1C800070:Provider routines::invalid salt length')
}

/**
 * The error of OpenSSL for a salt length below the one of the restrictions of the key
 */
function saltTooSmall(): NodeError {
    return openssl('ERR_OSSL_PSS_SALTLEN_TOO_SMALL', 'error:1C8000AC:Provider routines::pss saltlen too small')
}

/**
 * An OpenSSL error, as Node.js gives it
 * @param code
 * @param message
 */
function openssl(code: string, message: string): NodeError {
    return nodeError(Error, code, message)
}

/**
 * The error of OpenSSL for an operation the type of key cannot do
 */
function notSupportedForKeyType(): NodeError {
    return openssl('ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'error:03000096:digital envelope routines::operation not supported for this keytype')
}

/**
 * The length of a digest of the runtime, or the error of Node.js for a name it does not know
 * @param natives
 * @param name
 */
export function digestLength(natives: KeyEncryptionNatives, name: string): number {
    try {
        return natives.createHash(name).update(new Uint8Array(0)).digest().length
    } catch {
        throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_DIGEST', `Invalid digest: ${name}`)
    }
}

/**
 * The digest of data
 * @param natives
 * @param name
 * @param data
 */
function digestOf(natives: KeyEncryptionNatives, name: string, data: Uint8Array): Uint8Array {
    return natives.createHash(name).update(data).digest()
}

/**
 * MGF1 (RFC 8017, B.2.1)
 * @param natives
 * @param digest
 * @param seed
 * @param length
 */
function mgf1(natives: KeyEncryptionNatives, digest: string, seed: Uint8Array, length: number): Uint8Array {
    const blocks: Uint8Array[] = []
    let total: number = 0
    for (let counter: number = 0; total < length; counter++) {
        const block: Uint8Array = digestOf(natives, digest, Buffer.concat([seed, Uint8Array.of(counter >>> 24, (counter >>> 16) & 0xFF, (counter >>> 8) & 0xFF, counter & 0xFF)]))
        blocks.push(block)
        total += block.length
    }
    return Buffer.concat(blocks).subarray(0, length)
}

/**
 * The native RSA keys of the RSA-PSS keys (read once)
 */
const RSA_KEYS: WeakMap<KeyMaterial, { private?: unknown, public?: unknown }> = new WeakMap()

/**
 * The native RSA key of an RSA-PSS key (its rsaEncryption form, which the runtime reads)
 * @param natives
 * @param material
 * @param type
 */
function rsaKey(natives: SignatureNatives, material: KeyMaterial, type: 'private' | 'public'): unknown {
    let keys: { private?: unknown, public?: unknown } | undefined = RSA_KEYS.get(material)
    if (!keys) RSA_KEYS.set(material, keys = {})
    if (type === 'private') return keys.private ??= natives.createPrivateKey({key: rsaPkcs8(material), format: 'der', type: 'pkcs8'})
    return keys.public ??= natives.createPublicKey({key: rsaSpki(material), format: 'der', type: 'spki'})
}

/**
 * The bits of the modulus of an RSA key
 * @param material
 */
function modulusBits(material: KeyMaterial): number {
    const {modulus} = rsaNumbers(material)
    return modulus.length * 8 - Math.clz32(modulus[0]) + 24
}

/**
 * The digest and the MGF1 digest of an RSA-PSS signature, checked against the restrictions of the key
 * @param material
 * @param algorithm
 */
function pssDigests(material: KeyMaterial, algorithm: string | null | undefined): { digest: string, mask: string } {
    if (material.pss?.unencodable) throw openssl('ERR_OSSL_INVALID_DIGEST', 'error:1C80007A:Provider routines::invalid digest')
    if (!material.pss) {
        const digest: string = algorithm ?? 'sha256'
        return {digest: digest, mask: digest}
    }
    //Any name OpenSSL takes for the digest of the key (RSA-SHA256, sha2-256…)
    if (algorithm != null && digestName(algorithm) !== material.pss.hashAlgorithm) throw openssl('ERR_OSSL_DIGEST_NOT_ALLOWED', 'error:1C8000AE:Provider routines::digest not allowed')
    return {digest: material.pss.hashAlgorithm, mask: material.pss.mgf1HashAlgorithm}
}

/**
 * The padding of an RSA-PSS signature: PSS only
 * @param natives
 * @param padding
 */
function checkPssPadding(natives: SignatureNatives, padding: number | undefined): void {
    if (padding !== undefined && padding !== natives.constants.RSA_PKCS1_PSS_PADDING) throw openssl('ERR_OSSL_ILLEGAL_OR_UNSUPPORTED_PADDING_MODE', 'error:1C8000A5:Provider routines::illegal or unsupported padding mode')
}

/**
 * The salt length of an RSA-PSS signature made: the one asked (or the key's, or the length of the digest), the
 * special values of OpenSSL resolved, checked against the restrictions of the key and the size of the key
 * @param material
 * @param saltLength
 * @param hashLength
 * @param emLength
 */
function signingSaltLength(material: KeyMaterial, saltLength: number | undefined, hashLength: number, emLength: number): number {
    const largest: number = emLength - hashLength - 2
    //By default the key's, or the length of the digest at most the largest
    let length: number = saltLength ?? (material.pss ? material.pss.saltLength : SALT_AUTO_DIGEST_MAX)
    if (length < SALT_AUTO_DIGEST_MAX) throw invalidSaltLength()
    //A restricted key takes no automatic length
    if (material.pss && (length === SALT_AUTO || length === SALT_AUTO_DIGEST_MAX)) throw invalidSaltLength()
    //The largest is not checked against the key's (OpenSSL resolves it after its check)
    const checked: boolean = length !== SALT_MAX
    if (length === SALT_DIGEST) length = hashLength
    else if (length === SALT_AUTO || length === SALT_MAX) length = largest
    else if (length === SALT_AUTO_DIGEST_MAX) length = Math.min(hashLength, largest)
    if (checked && material.pss && length < material.pss.saltLength) throw saltTooSmall()
    if (length > largest) throw openssl('ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE', 'error:0200006E:rsa routines::data too large for key size')
    return length
}

/**
 * Sign the digest of a message with an RSA-PSS key: EMSA-PSS-ENCODE, then the native RSA operation
 * @param natives
 * @param material
 * @param algorithm
 * @param hash The digest of the message, of the digest of the signature
 * @param options
 */
function pssSign(natives: SignatureNatives, material: KeyMaterial, digests: { digest: string, mask: string }, hash: Uint8Array, options: SignatureOptions): Buffer {
    checkPssPadding(natives, options.padding)
    const bits: number = modulusBits(material) - 1
    const emLength: number = Math.ceil(bits / 8)
    const hashLength: number = hash.length
    if (emLength < hashLength + 2) throw openssl('ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE', 'error:0200006E:rsa routines::data too large for key size')
    const saltLength: number = signingSaltLength(material, options.saltLength, hashLength, emLength)
    const salt: Uint8Array = natives.randomBytes(saltLength)
    const h: Uint8Array = digestOf(natives, digests.digest, Buffer.concat([new Uint8Array(8), hash, salt]))
    const db: Uint8Array = new Uint8Array(emLength - hashLength - 1)
    db[db.length - saltLength - 1] = 1
    db.set(salt, db.length - saltLength)
    const mask: Uint8Array = mgf1(natives, digests.mask, h, db.length)
    for (let index: number = 0; index < db.length; index++) db[index] ^= mask[index]
    db[0] &= 0xFF >>> (8 * emLength - bits)
    const em: Uint8Array = Buffer.concat([db, h, Uint8Array.of(0xBC)])
    const size: number = Math.ceil(modulusBits(material) / 8)
    const block: Uint8Array = Buffer.concat([new Uint8Array(size - em.length), em])
    return Buffer.from(natives.privateDecrypt({key: rsaKey(natives, material, 'private'), padding: natives.constants.RSA_NO_PADDING}, block))
}

/**
 * Check an RSA-PSS signature of the digest of a message: the native RSA operation, then EMSA-PSS-VERIFY with the salt
 * length asked (or the key's), or any length (RSA_PSS_SALTLEN_AUTO) not shorter than the key's
 * @param natives
 * @param material
 * @param digests
 * @param hash
 * @param signature
 * @param options
 */
function pssVerify(natives: SignatureNatives, material: KeyMaterial, digests: { digest: string, mask: string }, hash: Uint8Array, signature: Uint8Array, options: SignatureOptions): boolean {
    checkPssPadding(natives, options.padding)
    const hashLength: number = hash.length
    const bits: number = modulusBits(material) - 1
    const emLength: number = Math.ceil(bits / 8)
    //By default the key's, or any length; undefined for any
    let expected: number | undefined = options.saltLength ?? material.pss?.saltLength ?? SALT_AUTO
    if (expected < SALT_AUTO_DIGEST_MAX) throw invalidSaltLength()
    //The largest is not checked against the key's, as when signing
    const checked: boolean = expected !== SALT_MAX
    if (expected === SALT_DIGEST) expected = hashLength
    else if (expected === SALT_MAX) expected = emLength - hashLength - 2
    else if (expected === SALT_AUTO || expected === SALT_AUTO_DIGEST_MAX) expected = undefined
    if (checked && material.pss && expected !== undefined && expected < material.pss.saltLength) throw saltTooSmall()
    const size: number = Math.ceil(modulusBits(material) / 8)
    //A shorter signature is the same number, as OpenSSL reads it for PSS (not for PKCS #1 v1.5)
    if (signature.length > size) return false
    let block: Uint8Array
    try {
        block = natives.publicEncrypt({key: rsaKey(natives, material, 'public'), padding: natives.constants.RSA_NO_PADDING}, Buffer.concat([new Uint8Array(size - signature.length), signature]))
    } catch {
        return false
    }
    const em: Uint8Array = block.subarray(block.length - emLength)
    if (block.length - emLength && block[0] !== 0) return false
    if (emLength < hashLength + 2 || em[emLength - 1] !== 0xBC) return false
    const db: Uint8Array = new Uint8Array(em.subarray(0, emLength - hashLength - 1))
    const h: Uint8Array = em.subarray(emLength - hashLength - 1, emLength - 1)
    if (db[0] & ~(0xFF >>> (8 * emLength - bits))) return false
    const mask: Uint8Array = mgf1(natives, digests.mask, h, db.length)
    for (let index: number = 0; index < db.length; index++) db[index] ^= mask[index]
    db[0] &= 0xFF >>> (8 * emLength - bits)
    let separator: number = 0
    while (separator < db.length && db[separator] === 0) separator++
    if (separator === db.length || db[separator] !== 1) return false
    const salt: Uint8Array = db.subarray(separator + 1)
    if (expected !== undefined && salt.length !== expected) return false
    if (expected === undefined && material.pss && salt.length < material.pss.saltLength) return false
    const recomputed: Uint8Array = digestOf(natives, digests.digest, Buffer.concat([new Uint8Array(8), hash, salt]))
    return Buffer.compare(Buffer.from(recomputed), Buffer.from(h)) === 0
}

/**
 * The curve of noble of an EC key
 * @param material
 */
function curveOf(material: KeyMaterial): (typeof WEIERSTRASS)[JsCurve] {
    return WEIERSTRASS[material.curve as JsCurve]
}

/**
 * The digest of a key of OpenSSL's type SM2: SM3 only (null for SM3)
 * @param algorithm
 */
function checkSm2Digest(algorithm: string | null | undefined): void {
    if (algorithm != null && jsDigest(algorithm) !== 'sm3') throw openssl('ERR_OSSL_INVALID_DIGEST', 'error:1C80007A:Provider routines::invalid digest')
}

/**
 * The identity Z of a public key of SM2 (GB/T 32918.2-2016, 5.5), with the empty identifier OpenSSL takes by default:
 * SM3 of the length of the identifier in bits, the identifier, the parameters a, b, the base point and the key
 * @param natives
 * @param material
 */
function sm2Identity(natives: KeyEncryptionNatives, material: KeyMaterial): Uint8Array {
    const curve = WEIERSTRASS.SM2
    const bytes = (value: bigint): Buffer => Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
    const {a, b, Gx, Gy} = curve.Point.CURVE()
    const point = curve.Point.fromBytes(material.publicKey).toAffine()
    return digestOf(natives, 'sm3', Buffer.concat([Buffer.alloc(2), bytes(a), bytes(b), bytes(Gx), bytes(Gy), bytes(point.x), bytes(point.y)]))
}

/**
 * The SM2 signature of a digest e (GB/T 32918.2-2016, 6.1), in DER as OpenSSL writes it
 * @param natives
 * @param material
 * @param e
 */
function sm2Sign(natives: SignatureNatives, material: KeyMaterial, e: Uint8Array): Buffer {
    const curve = WEIERSTRASS.SM2
    const n: bigint = curve.Point.Fn.ORDER
    const d: bigint = BigInt(`0x${Buffer.from(material.privateKey!).toString('hex')}`)
    const digest: bigint = BigInt(`0x${Buffer.from(e).toString('hex') || '0'}`)
    while (true) {
        const k: bigint = mod(BigInt(`0x${Buffer.from(natives.randomBytes(48)).toString('hex')}`), n - BigInt(1)) + BigInt(1)
        const x: bigint = curve.Point.BASE.multiply(k).toAffine().x
        const r: bigint = mod(digest + x, n)
        if (r === BigInt(0) || r + k === n) continue
        const s: bigint = mod(invert(BigInt(1) + d, n) * (k - r * d), n)
        if (s === BigInt(0)) continue
        return Buffer.from(new curve.Signature(r, s).toBytes('der'))
    }
}

/**
 * Check the SM2 signature of a digest e (GB/T 32918.2-2016, 7.1): DER, false for one which is not a signature
 * @param material
 * @param e
 * @param signature
 */
function sm2Verify(material: KeyMaterial, e: Uint8Array, signature: Uint8Array): boolean {
    const curve = WEIERSTRASS.SM2
    const n: bigint = curve.Point.Fn.ORDER
    try {
        const {r, s} = curve.Signature.fromBytes(signature, 'der')
        const t: bigint = mod(r + s, n)
        if (t === BigInt(0)) return false
        const point = curve.Point.BASE.multiply(s).add(curve.Point.fromBytes(material.publicKey).multiply(t))
        if (point.is0()) return false
        return mod(BigInt(`0x${Buffer.from(e).toString('hex') || '0'}`) + point.toAffine().x, n) === r
    } catch {
        return false
    }
}

/**
 * The length of a context, at most 255 bytes, checked by Node.js for every type of key when the job is created (an
 * error thrown at once, even with a callback)
 * @param options
 */
function checkContextLength(options: SignatureOptions): void {
    if (options.context && options.context.length > 255) throw nodeError(RangeError, 'ERR_OUT_OF_RANGE', 'context string must be at most 255 bytes')
}

/**
 * Sign data, as `crypto.sign()` does with OpenSSL (its arguments checked by the caller)
 * @param natives
 * @param algorithm The digest; null for Ed448, SHA-256 for EC and RSA-PSS without one
 * @param data
 * @param material A private key
 * @param options
 */
export function signData(natives: SignatureNatives, algorithm: string | null | undefined, data: Uint8Array, material: KeyMaterial, options: SignatureOptions): Buffer {
    if (algorithm != null) digestLength(natives, algorithm)
    checkContextLength(options)
    if (material.kind !== 'ed448' && options.context?.length) throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Context parameter is unsupported')
    if (material.kind === 'x448') throw notSupportedForKeyType()
    if (material.kind === 'ed448') {
        //A digest is refused, unless a context is given (OpenSSL then signs the message, its digest ignored)
        if (algorithm != null && !options.context?.length) throw openssl('ERR_OSSL_INVALID_DIGEST', 'error:1C80007A:Provider routines::invalid digest')
        return Buffer.from(ed448.sign(data, material.privateKey!, options.context ? {context: options.context} : {}))
    }
    //A key of OpenSSL's type SM2: SM3 of its identity and the message
    if (material.sm2) {
        checkSm2Digest(algorithm)
        return sm2Sign(natives, material, digestOf(natives, 'sm3', Buffer.concat([sm2Identity(natives, material), data])))
    }
    if (material.kind === 'ec') {
        if (algorithm != null) checkSignatureDigest('ec', signatureDigest(algorithm), true)
        return signDigest(natives, material, digestOf(natives, algorithm ?? 'sha256', data), options)
    }
    const digests = pssDigests(material, algorithm)
    checkSignatureDigest('rsa', signatureDigest(digests.digest), true)
    return pssSign(natives, material, digests, digestOf(natives, digests.digest, data), options)
}

/**
 * Sign a digest (of `sign.sign()`, which hashed the data), with an EC or an RSA-PSS key
 * @param natives
 * @param material
 * @param hash
 * @param options
 * @param algorithm The digest, for an RSA-PSS key
 */
export function signDigest(natives: SignatureNatives, material: KeyMaterial, hash: Uint8Array, options: SignatureOptions, algorithm?: string): Buffer {
    //A key of OpenSSL's type SM2 signs the digest of a Sign object as it is (no identity), in DER whatever the encoding
    if (material.sm2) {
        checkSm2Digest(algorithm)
        return sm2Sign(natives, material, hash)
    }
    if (material.kind === 'ec') {
        //Hedged with random bytes of the runtime (RFC 6979, 3.6)
        const signature: Uint8Array = curveOf(material).sign(hash, material.privateKey!, {prehash: false, extraEntropy: natives.randomBytes(32), format: options.dsaEncoding === 'der' ? 'der' : 'compact'})
        return Buffer.from(signature)
    }
    if (material.kind === 'rsa-pss') {
        const digests = pssDigests(material, algorithm)
        checkPssPadding(natives, options.padding)
        checkSignatureDigest('rsa', signatureDigest(digests.digest), false)
        return pssSign(natives, material, digests, hash, options)
    }
    //The Sign objects: Ed448 signs messages only, X448 does not sign
    if (material.kind === 'x448') throw notSupportedForKeyType()
    throw nodeError(Error, 'ERR_CRYPTO_UNSUPPORTED_OPERATION', 'Unsupported crypto operation')
}

/**
 * Check a signature, as `crypto.verify()` does with OpenSSL: `false` for a signature which does not match or is not
 * one
 * @param natives
 * @param algorithm
 * @param data
 * @param material A public key, or a private key (its public key)
 * @param signature
 * @param options
 */
export function verifyData(natives: SignatureNatives, algorithm: string | null | undefined, data: Uint8Array, material: KeyMaterial, signature: Uint8Array, options: SignatureOptions): boolean {
    if (algorithm != null) digestLength(natives, algorithm)
    checkContextLength(options)
    if (material.kind !== 'ed448' && options.context?.length) throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Context parameter is unsupported')
    if (material.kind === 'x448') throw notSupportedForKeyType()
    if (material.kind === 'ed448') {
        if (algorithm != null && !options.context?.length) throw openssl('ERR_OSSL_INVALID_DIGEST', 'error:1C80007A:Provider routines::invalid digest')
        if (signature.length !== 114) return false
        try {
            return ed448.verify(signature, data, material.publicKey, {context: options.context ?? new Uint8Array(0), zip215: false})
        } catch {
            return false
        }
    }
    if (material.sm2) {
        checkSm2Digest(algorithm)
        return sm2Verify(material, digestOf(natives, 'sm3', Buffer.concat([sm2Identity(natives, material), data])), signature)
    }
    if (material.kind === 'ec') {
        if (algorithm != null) checkSignatureDigest('ec', signatureDigest(algorithm), true)
        return verifyDigest(natives, material, digestOf(natives, algorithm ?? 'sha256', data), signature, options, undefined, true)
    }
    const digests = pssDigests(material, algorithm)
    checkSignatureDigest('rsa', signatureDigest(digests.digest), true)
    return pssVerify(natives, material, digests, digestOf(natives, digests.digest, data), signature, options)
}

/**
 * Check the signature of a digest (of `verify.verify()`), with an EC or an RSA-PSS key
 * @param natives
 * @param material
 * @param hash
 * @param signature
 * @param options
 * @param algorithm The digest, for an RSA-PSS key
 * @param oneShot Whether crypto.verify() checks it (an IEEE P1363 signature of another length is then false, not an
 * error)
 */
export function verifyDigest(natives: SignatureNatives, material: KeyMaterial, hash: Uint8Array, signature: Uint8Array, options: SignatureOptions, algorithm?: string, oneShot: boolean = false): boolean {
    //A Verify object of another digest than SM3: false, as OpenSSL gives it
    if (material.sm2) return (algorithm == null || jsDigest(algorithm) === 'sm3') && sm2Verify(material, hash, signature)
    if (material.kind === 'ec') {
        const size: number = CURVES[material.curve as JsCurve].size
        if (options.dsaEncoding === 'ieee-p1363' && signature.length !== size * 2) return malformedSignature(!oneShot)
        try {
            //OpenSSL takes the signatures with a high S too
            return curveOf(material).verify(signature, hash, material.publicKey, {prehash: false, lowS: false, format: options.dsaEncoding === 'der' ? 'der' : 'compact'})
        } catch {
            return false
        }
    }
    if (material.kind === 'rsa-pss') {
        let digests: { digest: string, mask: string }
        try {
            digests = pssDigests(material, algorithm)
        } catch {
            //A Verify object of another digest than the key's: false, as OpenSSL gives it
            return false
        }
        return pssVerify(natives, material, digests, hash, signature, options)
    }
    if (material.kind === 'x448') throw notSupportedForKeyType()
    throw nodeError(Error, 'ERR_CRYPTO_UNSUPPORTED_OPERATION', 'Unsupported crypto operation')
}

/**
 * A key of the runtime, signing with a digest it lacks (SM3): what the signatures read of it
 */
export interface NativeSigningKey {
    type: string
    asymmetricKeyType?: string
    asymmetricKeyDetails?: { namedCurve?: string, modulusLength?: number }

    export(options: object): unknown
}

/**
 * An IEEE P1363 signature of another length than the curve's: false for crypto.verify(), the error of a Verify object
 * (ConvertSignatureToDER of Node.js)
 * @param fromVerifyObject
 */
function malformedSignature(fromVerifyObject: boolean): false {
    if (fromVerifyObject) throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Malformed signature')
    return false
}

/**
 * The sizes of the curves of NIST of the runtime in bytes, by their names in Node.js
 */
const NIST_SIZES: Record<string, number> = {secp224r1: 28, prime256v1: 32, secp384r1: 48, secp521r1: 66}

/**
 * Refuse an IEEE P1363 signature of another length than the curve's as a Verify object refuses it, before its digest
 * is final (ConvertSignatureToDER of Node.js): with an EC key of the package (not of OpenSSL's type SM2, which takes
 * DER only), or of the runtime on a curve of NIST
 * @param material A key of the package
 * @param key Or a key of the runtime
 * @param signature
 * @param options
 */
export function checkVerifyObjectSignature(material: KeyMaterial | undefined, key: NativeSigningKey | undefined, signature: Uint8Array, options: SignatureOptions): void {
    if (options.dsaEncoding !== 'ieee-p1363') return
    let size: number | undefined
    if (material) size = material.kind === 'ec' && !material.sm2 ? CURVES[material.curve as JsCurve].size : undefined
    else if (key?.asymmetricKeyType === 'ec') size = NIST_SIZES[key.asymmetricKeyDetails?.namedCurve ?? '']
    else if (key?.asymmetricKeyType === 'dsa') size = dsaSignatureLength(dsaKeyOf(key)) / 2
    if (size !== undefined && signature.length !== size * 2) malformedSignature(true)
}

/**
 * The DigestInfo of each digest RSASSA-PKCS1-v1_5 takes (PKCS #1, 9.2), before the digest: its algorithm with NULL
 * parameters, as OpenSSL writes it (read off the signatures of Node.js)
 */
const DIGEST_INFOS: ReadonlyMap<string, Buffer> = new Map(([
    ['md5', '3020300c06082a864886f70d020505000410'], ['sha1', '3021300906052b0e03021a05000414'],
    ['sha224', '302d300d06096086480165030402040500041c'], ['sha256', '3031300d060960864801650304020105000420'],
    ['sha384', '3041300d060960864801650304020205000430'], ['sha512', '3051300d060960864801650304020305000440'],
    ['sha512-224', '302d300d06096086480165030402050500041c'], ['sha512-256', '3031300d060960864801650304020605000420'],
    ['sha3-224', '302d300d06096086480165030402070500041c'], ['sha3-256', '3031300d060960864801650304020805000420'],
    ['sha3-384', '3041300d060960864801650304020905000430'], ['sha3-512', '3051300d060960864801650304020a05000440'],
    ['ripemd160', '3021300906052b2403020105000414'], ['sm3', '3030300c06082a811ccf5501837805000420'],
    //MD5-SHA1 (of TLS 1.1 and earlier): its 36 bytes alone, without a DigestInfo
    ['md5-sha1', '']
] as const).map(([name, hex]): [string, Buffer] => [name, Buffer.from(hex, 'hex')]))

/**
 * The digest a name OpenSSL takes stands for, in the names of DIGEST_INFOS: RSA-SHA256, sha256WithRSAEncryption,
 * 2.16.840.1.101.3.4.2.1, RSA-SHA3-256, ssl3-md5…
 * @param name
 */
export function signatureDigest(name: string): string {
    const digest: string | undefined = jsDigest(name) ?? identifiedDigest(name)
    if (digest) return digest
    const lower: string = name.toLowerCase().replace(/^ssl3-/, '').replace(/withrsa(encryption)?$/, '').replace(/^rsa-/, '')
    if (lower === 'ripemd' || lower === 'rmd160' || lower === 'ripemd-160') return 'ripemd160'
    return digestName(lower)
}

/**
 * The refusal of OpenSSL of a digest for a type of key, as Node.js gives it: RSA (either padding) takes no BLAKE2 and
 * no XOF, EC no XOF in one shot (a Sign object of an XOF fails before, on its digest)
 * @param type The type of the key: rsa (an RSA-PSS key too), ec
 * @param digest The name of the digest (signatureDigest)
 * @param oneShot Whether crypto.sign() or crypto.verify() signs or checks
 */
export function checkSignatureDigest(type: 'rsa' | 'ec', digest: string, oneShot: boolean): void {
    const xof: boolean = XOF_DIGESTS.has(digest as never)
    if (type === 'rsa' && (xof || digest === 'blake2b512' || digest === 'blake2s256')) throw digestNotAllowed()
    if (type === 'ec' && xof && oneShot) throw openssl('ERR_OSSL_INVALID_DIGEST', 'error:1C80007A:Provider routines::invalid digest')
}

/**
 * The material of the native RSA keys signing here (with a digest the runtime refuses), the native key kept with it (no
 * import again)
 */
const NATIVE_RSA: WeakMap<object, KeyMaterial> = new WeakMap()

/**
 * The material of a native RSA key: RSAPrivateKey or RSAPublicKey, with the native key for its operations
 * @param natives
 * @param key
 */
function nativeRsaMaterial(natives: SignatureNatives, key: NativeSigningKey): KeyMaterial {
    let material: KeyMaterial | undefined = NATIVE_RSA.get(key)
    if (material) return material
    const publicKey: NativeSigningKey = key.type === 'private' ? natives.createPublicKey(key as never) as NativeSigningKey : key
    material = {kind: 'rsa-pss', type: key.type as 'private' | 'public', publicKey: new Uint8Array(publicKey.export({type: 'pkcs1', format: 'der'}) as Buffer)}
    if (key.type === 'private') material.privateKey = new Uint8Array(key.export({type: 'pkcs1', format: 'der'}) as Buffer)
    RSA_KEYS.set(material, key.type === 'private' ? {private: key} : {public: key})
    NATIVE_RSA.set(key, material)
    return material
}

/**
 * The encoded message of a signature of RSASSA-PKCS1-v1_5 (EMSA-PKCS1-v1_5)
 * @param digest The name of the digest (signatureDigest), one of DIGEST_INFOS
 * @param hash
 * @param length The length of the modulus in bytes
 */
function pkcs1Encoded(digest: string, hash: Uint8Array, length: number): Buffer {
    const prefix: Buffer | undefined = DIGEST_INFOS.get(digest)
    if (!prefix) throw digestNotAllowed()
    const digestInfo: Buffer = Buffer.concat([prefix, hash])
    if (length < digestInfo.length + 11) throw openssl('ERR_OSSL_RSA_DIGEST_TOO_BIG_FOR_RSA_KEY', 'error:02000070:rsa routines::digest too big for rsa key')
    const encoded: Buffer = Buffer.alloc(length, 0xff)
    encoded[0] = 0
    encoded[1] = 1
    encoded[length - digestInfo.length - 1] = 0
    digestInfo.copy(encoded, length - digestInfo.length)
    return encoded
}

/**
 * The padding of an RSA signature of a native key signed here, as OpenSSL checks it: PKCS #1 v1.5 or PSS
 * @param natives
 * @param padding
 * @param digest The digest of X9.31 (signatureDigest), one of X931_HASH_IDS: refused without
 */
function rsaPadding(natives: SignatureNatives, padding: number | undefined, digest?: string): 'pkcs1' | 'pss' | 'x931' {
    if (padding === undefined || padding === 1) return 'pkcs1'
    if (padding === natives.constants.RSA_PKCS1_PSS_PADDING) return 'pss'
    if (padding === natives.constants.RSA_NO_PADDING) throw openssl('ERR_OSSL_INVALID_PADDING_MODE', 'error:1C8000A8:Provider routines::invalid padding mode')
    //X9.31 takes SHA-1, SHA-256, SHA-384 and SHA-512 only
    if (padding === 5) {
        if (digest === undefined || !X931_HASH_IDS.has(digest)) throw openssl('ERR_OSSL_INVALID_X931_DIGEST', 'error:1C8000AA:Provider routines::invalid x931 digest')
        return 'x931'
    }
    throw openssl('ERR_OSSL_ILLEGAL_OR_UNSUPPORTED_PADDING_MODE', 'error:1C8000A5:Provider routines::illegal or unsupported padding mode')
}

/**
 * The identifiers of the digests X9.31 takes (the byte after the digest: RSA_X931_hash_id of OpenSSL)
 */
const X931_HASH_IDS: ReadonlyMap<string, number> = new Map([['sha1', 0x33], ['sha256', 0x34], ['sha384', 0x36], ['sha512', 0x35]])

/**
 * The modulus of an RSA key of the material
 * @param material
 */
function modulusOf(material: KeyMaterial): bigint {
    return BigInt(`0x${Buffer.from(rsaNumbers(material).modulus).toString('hex')}`)
}

/**
 * A number in bytes of a length, big-endian
 * @param value
 * @param length
 */
function bytesOfNumber(value: bigint, length: number): Buffer {
    return Buffer.from(value.toString(16).padStart(length * 2, '0'), 'hex')
}

/**
 * The encoded message of a signature of X9.31 (RSA_padding_add_X931 of OpenSSL): 6B BB…BB BA, the digest, the
 * identifier of the digest, CC
 * @param digest
 * @param hash
 * @param length
 */
function x931Encoded(digest: string, hash: Uint8Array, length: number): Buffer {
    const padding: number = length - hash.length - 3
    if (padding < 0) throw openssl('ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE', 'error:0200006E:rsa routines::data too large for key size')
    const head: Buffer = padding === 0 ? Buffer.of(0x6a) : Buffer.concat([Buffer.of(0x6b), Buffer.alloc(padding - 1, 0xbb), Buffer.of(0xba)])
    return Buffer.concat([head, hash, Buffer.of(X931_HASH_IDS.get(digest)!, 0xcc)])
}

/**
 * Sign with X9.31: the RSA operation native on the encoded message, the smaller of the result and its complement to the
 * modulus (rsa_ossl_private_encrypt of OpenSSL)
 * @param natives
 * @param key
 * @param material
 * @param digest
 * @param hash
 */
function x931Sign(natives: SignatureNatives, key: NativeSigningKey, material: KeyMaterial, digest: string, hash: Uint8Array): Buffer {
    const length: number = Math.ceil(modulusBits(material) / 8)
    const s: bigint = BigInt(`0x${Buffer.from(natives.privateDecrypt({key: key, padding: natives.constants.RSA_NO_PADDING}, x931Encoded(digest, hash, length)) as Uint8Array).toString('hex')}`)
    const complement: bigint = modulusOf(material) - s
    return bytesOfNumber(s > complement ? complement : s, length)
}

/**
 * Check a signature of X9.31: the RSA operation native, the result taken as its complement to the modulus unless it
 * ends in 0xC (rsa_ossl_public_decrypt of OpenSSL), then its encoding
 * @param natives
 * @param material
 * @param digest
 * @param hash
 * @param signature
 */
function x931Verify(natives: SignatureNatives, material: KeyMaterial, digest: string, hash: Uint8Array, signature: Uint8Array): boolean {
    const length: number = Math.ceil(modulusBits(material) / 8)
    if (signature.length !== length) return false
    let opened: bigint
    try {
        opened = BigInt(`0x${Buffer.from(natives.publicEncrypt({key: rsaKey(natives, material, 'public'), padding: natives.constants.RSA_NO_PADDING}, signature)).toString('hex')}`)
    } catch {
        return false
    }
    if ((opened & BigInt(0xf)) !== BigInt(12)) opened = modulusOf(material) - opened
    return Buffer.compare(bytesOfNumber(opened, length), x931Encoded(digest, hash, length)) === 0
}

/**
 * The scalar or the point of a native EC key on a curve of NIST, read from its encodings (SEC 1, SubjectPublicKeyInfo:
 * the runtime exports no JWK of some of them)
 * @param natives
 * @param key
 */
function nativeEcKey(natives: SignatureNatives, key: NativeSigningKey): { scalar?: Uint8Array, point: Uint8Array } {
    const publicKey: NativeSigningKey = key.type === 'private' ? natives.createPublicKey(key as never) as NativeSigningKey : key
    const [, bits] = sequenceOf(readOnly(publicKey.export({type: 'spki', format: 'der'}) as Uint8Array, TAG.SEQUENCE), [TAG.SEQUENCE, TAG.BIT_STRING])
    const point: Uint8Array = bitsOf(bits.content)
    if (key.type !== 'private') return {point: point}
    const [, scalar] = sequenceOf(readOnly(key.export({type: 'sec1', format: 'der'}) as Uint8Array, TAG.SEQUENCE), [TAG.INTEGER, TAG.OCTET_STRING, undefined, undefined], 2)
    return {scalar: scalar.content, point: point}
}

/**
 * The error of OpenSSL for a native key whose type signs no digest: Ed25519 one-shot (its message only), or a Sign object
 * @param oneShot
 */
function nativeKeyRefusesDigest(oneShot: boolean): NodeError {
    return oneShot ? openssl('ERR_OSSL_INVALID_DIGEST', 'error:1C80007A:Provider routines::invalid digest') : nodeError(Error, 'ERR_CRYPTO_UNSUPPORTED_OPERATION', 'Unsupported crypto operation')
}

/**
 * Sign the digest of a message with a native key of the runtime, on a digest it lacks or refuses for its type: RSA
 * (PKCS #1 v1.5 or PSS, the RSA operation native), ECDSA on its curves of NIST; the errors of OpenSSL for the digests
 * Node.js refuses and for the other types
 * @param natives
 * @param key A private key
 * @param hash
 * @param options
 * @param oneShot Whether crypto.sign() signs (not a Sign object)
 * @param algorithm The digest, as given (SM3 by default)
 */
export function nativeSignDigest(natives: SignatureNatives, key: NativeSigningKey, hash: Uint8Array, options: SignatureOptions, oneShot: boolean, algorithm: string = 'sm3'): Buffer {
    const digest: string = signatureDigest(algorithm)
    switch (key.asymmetricKeyType) {
        case 'rsa': {
            //The digest checked before the padding in one shot; by a Sign object, after a padding OpenSSL refuses when it
            //is set (an unknown one, X9.31 on these digests) and before one it refuses when it signs (none)
            if (oneShot || options.padding === natives.constants.RSA_NO_PADDING) checkSignatureDigest('rsa', digest, oneShot)
            //X9.31 in one shot only: a Sign object of OpenSSL refuses it on every digest
            const padding: 'pkcs1' | 'pss' | 'x931' = rsaPadding(natives, options.padding, oneShot ? digest : undefined)
            if (!oneShot) checkSignatureDigest('rsa', digest, false)
            const material: KeyMaterial = nativeRsaMaterial(natives, key)
            if (padding === 'pss') return pssSign(natives, material, {digest: digest, mask: digest}, hash, options)
            if (padding === 'x931') return x931Sign(natives, key, material, digest, hash)
            const length: number = Math.ceil(modulusBits(material) / 8)
            return Buffer.from(natives.privateDecrypt({key: key, padding: natives.constants.RSA_NO_PADDING}, pkcs1Encoded(digest, hash, length)) as Uint8Array)
        }
        case 'ec': {
            checkSignatureDigest('ec', digest, oneShot)
            const curve = nistCurve(key.asymmetricKeyDetails?.namedCurve)
            if (!curve) throw notSupportedForKeyType()
            const {scalar} = nativeEcKey(natives, key)
            return Buffer.from(curve.sign(hash, scalar!, {prehash: false, extraEntropy: natives.randomBytes(32), format: options.dsaEncoding === 'der' ? 'der' : 'compact'}))
        }
        case 'ed25519':
            throw nativeKeyRefusesDigest(oneShot)
        case 'dsa':
            //DSA takes SHA-1, SHA-2 and SHA-3 alone
            throw digestNotAllowed()
        default:
            throw notSupportedForKeyType()
    }
}

/**
 * The error of OpenSSL for a digest a type of key does not take
 */
function digestNotAllowed(): Error {
    return nodeError(Error, 'ERR_OSSL_DIGEST_NOT_ALLOWED', 'error:1C8000AE:Provider routines::digest not allowed')
}

/**
 * Check a signature of the digest of a message with a native key of the runtime (see nativeSignDigest)
 * @param natives
 * @param key A public key, or a private key (its public key)
 * @param hash
 * @param signature
 * @param options
 * @param oneShot
 * @param algorithm The digest, as given (SM3 by default)
 */
export function nativeVerifyDigest(natives: SignatureNatives, key: NativeSigningKey, hash: Uint8Array, signature: Uint8Array, options: SignatureOptions, oneShot: boolean, algorithm: string = 'sm3'): boolean {
    const digest: string = signatureDigest(algorithm)
    switch (key.asymmetricKeyType) {
        case 'rsa': {
            if (oneShot) checkSignatureDigest('rsa', digest, true)
            const material: KeyMaterial = nativeRsaMaterial(natives, key)
            let padding: 'pkcs1' | 'pss' | 'x931'
            try {
                padding = rsaPadding(natives, options.padding, oneShot ? digest : undefined)
            } catch (error) {
                //A Verify object gives false for a padding OpenSSL refuses
                if (!oneShot) return false
                throw error
            }
            if (!oneShot) checkSignatureDigest('rsa', digest, false)
            if (padding === 'pss') return pssVerify(natives, material, {digest: digest, mask: digest}, hash, signature, options)
            if (padding === 'x931') return x931Verify(natives, material, digest, hash, signature)
            const length: number = Math.ceil(modulusBits(material) / 8)
            if (signature.length !== length) return false
            let encoded: Uint8Array
            try {
                encoded = natives.publicEncrypt({key: rsaKey(natives, material, 'public'), padding: natives.constants.RSA_NO_PADDING}, signature)
            } catch {
                return false
            }
            return Buffer.compare(Buffer.from(encoded), pkcs1Encoded(digest, hash, length)) === 0
        }
        case 'ec': {
            checkSignatureDigest('ec', digest, oneShot)
            const curve = nistCurve(key.asymmetricKeyDetails?.namedCurve)
            if (!curve) throw notSupportedForKeyType()
            const {point} = nativeEcKey(natives, key)
            const size: number = (point.length - 1) / 2
            if (options.dsaEncoding === 'ieee-p1363' && signature.length !== size * 2) return malformedSignature(!oneShot)
            try {
                return curve.verify(signature, hash, point, {prehash: false, lowS: false, format: options.dsaEncoding === 'der' ? 'der' : 'compact'})
            } catch {
                return false
            }
        }
        case 'ed25519':
            throw nativeKeyRefusesDigest(oneShot)
        case 'dsa':
            if (!oneShot) return false
            throw digestNotAllowed()
        default:
            throw notSupportedForKeyType()
    }
}
