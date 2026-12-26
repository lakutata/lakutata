/**
 * RSAES-OAEP (RFC 8017, 7.1) with a digest the runtime lacks (SM3), on its RSA keys: the encoding in JavaScript, MGF1
 * on the same digest, the RSA operation native (`RSA_NO_PADDING`); the errors of OpenSSL. The decryption of
 * RSAES-PKCS1-v1_5 with the implicit rejection of OpenSSL 3.2 and later (crypto/rsa/rsa_pk1.c and rsa_ossl.c, Apache
 * License 2.0, see THIRD_PARTY_NOTICES.md), where the runtime refuses it.
 */
import {nodeError, type NodeError} from '../internal/NodeErrors.js'
import {type SignatureNatives} from './Signatures.js'
import {readOnly, sequenceOf, TAG} from './Der.js'
import {jsDigest, XOF_DIGESTS} from '../hashes/HashTable.js'

/**
 * The error of OpenSSL for data longer than OAEP takes
 */
function dataTooLarge(): NodeError {
    return nodeError(Error, 'ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE', 'error:0200006E:rsa routines::data too large for key size')
}

/**
 * The error of OpenSSL for a ciphertext which is not an OAEP encoding
 */
function decodingError(): NodeError {
    return nodeError(Error, 'ERR_OSSL_RSA_OAEP_DECODING_ERROR', 'error:02000079:rsa routines::oaep decoding error')
}

/**
 * A digest of the runtime's hashes (the digests of the package patched in)
 * @param natives
 * @param digest
 * @param parts
 */
function hashOf(natives: SignatureNatives, digest: string, ...parts: Uint8Array[]): Buffer {
    const hash = natives.createHash(digest) as { update(data: Uint8Array): unknown, digest(): Buffer }
    for (const part of parts) hash.update(part)
    return hash.digest()
}

/**
 * MGF1 (RFC 8017, B.2.1)
 * @param natives
 * @param digest
 * @param seed
 * @param length
 */
function mgf1(natives: SignatureNatives, digest: string, seed: Uint8Array, length: number): Buffer {
    const blocks: Buffer[] = []
    for (let counter: number = 0, produced: number = 0; produced < length; counter++) {
        const block: Buffer = hashOf(natives, digest, seed, Uint8Array.of(counter >>> 24, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff))
        blocks.push(block)
        produced += block.length
    }
    return Buffer.concat(blocks).subarray(0, length)
}

/**
 * The length of the modulus of an RSA key in bytes
 * @param key
 */
function modulusLength(key: { asymmetricKeyDetails?: { modulusLength?: number } }): number {
    return Math.ceil((key.asymmetricKeyDetails?.modulusLength ?? 0) / 8)
}

/**
 * Encrypt with RSAES-OAEP: `crypto.publicEncrypt()` with an `oaepHash` the runtime lacks
 * @param natives
 * @param key A native RSA key (public, or private)
 * @param data
 * @param label
 * @param digest
 */
export function oaepEncrypt(natives: SignatureNatives, key: { asymmetricKeyDetails?: { modulusLength?: number } }, data: Uint8Array, label: Uint8Array, digest: string): Buffer {
    //An XOF: OpenSSL's digest of no length
    if (XOF_DIGESTS.has(jsDigest(digest) as never)) throw nodeError(Error, 'ERR_OSSL_RSA_INVALID_LENGTH', 'error:020000B5:rsa routines::invalid length')
    const k: number = modulusLength(key)
    const labelHash: Buffer = hashOf(natives, digest, label)
    const hashLength: number = labelHash.length
    if (data.length > k - 2 * hashLength - 2) throw dataTooLarge()
    const db: Buffer = Buffer.concat([labelHash, Buffer.alloc(k - data.length - 2 * hashLength - 2), Buffer.of(1), data])
    const seed: Buffer = Buffer.from(natives.randomBytes(hashLength))
    const dbMask: Buffer = mgf1(natives, digest, seed, db.length)
    const maskedDb: Buffer = Buffer.from(db.map((byte: number, index: number): number => byte ^ dbMask[index]))
    const seedMask: Buffer = mgf1(natives, digest, maskedDb, hashLength)
    const maskedSeed: Buffer = Buffer.from(seed.map((byte: number, index: number): number => byte ^ seedMask[index]))
    return Buffer.from(natives.publicEncrypt({key: key, padding: natives.constants.RSA_NO_PADDING}, Buffer.concat([Buffer.of(0), maskedSeed, maskedDb])))
}

/**
 * Decrypt with RSAES-OAEP: `crypto.privateDecrypt()` with an `oaepHash` the runtime lacks
 * @param natives
 * @param key A native private RSA key
 * @param ciphertext
 * @param label
 * @param digest
 */
export function oaepDecrypt(natives: SignatureNatives, key: { asymmetricKeyDetails?: { modulusLength?: number } }, ciphertext: Uint8Array, label: Uint8Array, digest: string): Buffer {
    const k: number = modulusLength(key)
    //The RSA operation first, as OpenSSL does (a ciphertext above the modulus is refused there), then the padding: of
    //an XOF, OpenSSL's error without a code
    const raw: Buffer = Buffer.from(natives.privateDecrypt({key: key, padding: natives.constants.RSA_NO_PADDING}, ciphertext))
    if (XOF_DIGESTS.has(jsDigest(digest) as never)) throw new Error('error:00000000:lib(0)::reason(0)')
    const labelHash: Buffer = hashOf(natives, digest, label)
    const hashLength: number = labelHash.length
    if (k < 2 * hashLength + 2) throw decodingError()
    const encoded: Buffer = Buffer.concat([Buffer.alloc(Math.max(0, k - raw.length)), raw])
    const maskedSeed: Buffer = encoded.subarray(1, 1 + hashLength)
    const maskedDb: Buffer = encoded.subarray(1 + hashLength)
    const seedMask: Buffer = mgf1(natives, digest, maskedDb, hashLength)
    const seed: Buffer = Buffer.from(maskedSeed.map((byte: number, index: number): number => byte ^ seedMask[index]))
    const dbMask: Buffer = mgf1(natives, digest, seed, maskedDb.length)
    const db: Buffer = Buffer.from(maskedDb.map((byte: number, index: number): number => byte ^ dbMask[index]))
    //The checks in constant time as far as JavaScript goes: one verdict at the end
    let valid: number = encoded[0] === 0 ? 1 : 0
    for (let i: number = 0; i < hashLength; i++) valid &= db[i] === labelHash[i] ? 1 : 0
    let separator: number = -1
    for (let i: number = hashLength; i < db.length; i++) {
        if (separator < 0 && db[i] === 1) separator = i
        else if (separator < 0 && db[i] !== 0) valid = 0
    }
    if (!valid || separator < 0) throw decodingError()
    return db.subarray(separator + 1)
}

/**
 * HMAC-SHA256 (RFC 2104) of the runtime's SHA-256
 * @param natives
 * @param key 32 bytes
 * @param parts
 */
function hmacSha256(natives: SignatureNatives, key: Uint8Array, ...parts: Uint8Array[]): Buffer {
    const block: Buffer = Buffer.alloc(64)
    block.set(key)
    const pad = (value: number): Buffer => Buffer.from(block.map((byte: number): number => byte ^ value))
    return hashOf(natives, 'sha256', pad(0x5c), hashOf(natives, 'sha256', pad(0x36), ...parts))
}

/**
 * The pseudo-random function of the implicit rejection (ossl_rsa_prf of OpenSSL): HMAC-SHA256 of a counter, a label
 * and the length in bits, on the key derivation key
 * @param natives
 * @param kdk
 * @param label
 * @param length In bytes
 */
function rejectionPrf(natives: SignatureNatives, kdk: Uint8Array, label: string, length: number): Buffer {
    const bits: Buffer = Buffer.from([(length * 8 >> 8) & 0xff, length * 8 & 0xff])
    const blocks: Buffer[] = []
    for (let position: number = 0, counter: number = 0; position < length; position += 32, counter++) {
        blocks.push(hmacSha256(natives, kdk, Buffer.from([counter >> 8 & 0xff, counter & 0xff]), Buffer.from(label, 'latin1'), bits))
    }
    return Buffer.concat(blocks).subarray(0, length)
}

/**
 * The errors of OpenSSL for a ciphertext longer than the modulus, for an empty one, and for one of a value not below
 * the modulus
 */
function dataTooSmall(): NodeError {
    return nodeError(Error, 'ERR_OSSL_RSA_DATA_TOO_SMALL', 'error:0200006F:rsa routines::data too small')
}

function dataGreaterThanModulusLength(): NodeError {
    return nodeError(Error, 'ERR_OSSL_RSA_DATA_GREATER_THAN_MOD_LEN', 'error:0200006C:rsa routines::data greater than mod len')
}

function dataTooLargeForModulus(): NodeError {
    return nodeError(Error, 'ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_MODULUS', 'error:02000084:rsa routines::data too large for modulus')
}

/**
 * Decrypt with RSAES-PKCS1-v1_5 and the implicit rejection of OpenSSL (rsa_ossl_private_decrypt and
 * ossl_rsa_padding_check_PKCS1_type_2): `crypto.privateDecrypt()` with `RSA_PKCS1_PADDING`. A ciphertext which is no
 * encryption gives a message derived from the private exponent and the ciphertext (the same each time), not an error.
 * @param natives
 * @param key A native RSA private key
 * @param ciphertext
 */
export function pkcs1Decrypt(natives: SignatureNatives, key: { export(options: object): unknown, asymmetricKeyDetails?: { modulusLength?: number } }, ciphertext: Uint8Array): Buffer {
    const [, n, , d] = sequenceOf(readOnly(new Uint8Array(key.export({type: 'pkcs1', format: 'der'}) as Uint8Array), TAG.SEQUENCE), [TAG.INTEGER, TAG.INTEGER, TAG.INTEGER, TAG.INTEGER, TAG.INTEGER, TAG.INTEGER, TAG.INTEGER, TAG.INTEGER, TAG.INTEGER, undefined], 9)
    const modulus: Buffer = Buffer.from(n.content[0] === 0 ? n.content.subarray(1) : n.content)
    const num: number = modulus.length
    if (ciphertext.length > num) throw dataGreaterThanModulusLength()
    if (ciphertext.length < 1) throw dataTooSmall()
    const padded: Buffer = Buffer.concat([Buffer.alloc(num - ciphertext.length), ciphertext])
    if (Buffer.compare(padded, modulus) >= 0) throw dataTooLargeForModulus()
    const raw: Buffer = Buffer.from(natives.privateDecrypt({key: key, padding: natives.constants.RSA_NO_PADDING}, padded))
    const from: Buffer = Buffer.concat([Buffer.alloc(Math.max(0, num - raw.length)), raw])
    //The key derivation key (derive_kdk): HMAC-SHA256 keyed by SHA-256 of d, of the ciphertext
    const exponent: Buffer = Buffer.from(d.content[0] === 0 ? d.content.subarray(1) : d.content)
    const kdk: Buffer = hmacSha256(natives, hashOf(natives, 'sha256', Buffer.concat([Buffer.alloc(num - exponent.length), exponent])), padded)
    //The synthetic message and its length: the last of 128 candidates below the largest
    const synthetic: Buffer = rejectionPrf(natives, kdk, 'message', num)
    const candidates: Buffer = rejectionPrf(natives, kdk, 'length', 256)
    const maxSeparator: number = num - 2 - 8
    let mask: number = maxSeparator
    mask |= mask >> 1
    mask |= mask >> 2
    mask |= mask >> 4
    mask |= mask >> 8
    let syntheticLength: number = 0
    for (let i: number = 0; i < 256; i += 2) {
        const candidate: number = ((candidates[i] << 8) | candidates[i + 1]) & mask
        syntheticLength = candidate < maxSeparator ? candidate : syntheticLength
    }
    //The padding: 00 02, at least 8 bytes not zero, then a zero; one verdict at the end
    let good: number = (from[0] === 0 ? 1 : 0) & (from[1] === 2 ? 1 : 0)
    let zeroIndex: number = 0
    let found: number = 0
    for (let i: number = 2; i < num; i++) {
        const isZero: number = from[i] === 0 ? 1 : 0
        zeroIndex = !found && isZero ? i : zeroIndex
        found |= isZero
    }
    good &= zeroIndex >= 10 ? 1 : 0
    const start: number = good ? zeroIndex + 1 : num - syntheticLength
    return Buffer.from((good ? from : synthetic).subarray(start))
}
