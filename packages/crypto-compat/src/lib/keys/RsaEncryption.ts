/**
 * RSAES-OAEP (RFC 8017, 7.1) with a digest the runtime lacks (SM3), on its RSA keys: the encoding in JavaScript, MGF1
 * on the same digest, the RSA operation native (`RSA_NO_PADDING`); the errors of OpenSSL
 */
import {nodeError, type NodeError} from '../internal/NodeErrors.js'
import {type SignatureNatives} from './Signatures.js'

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
    const labelHash: Buffer = hashOf(natives, digest, label)
    const hashLength: number = labelHash.length
    if (k < 2 * hashLength + 2) throw decodingError()
    const raw: Buffer = Buffer.from(natives.privateDecrypt({key: key, padding: natives.constants.RSA_NO_PADDING}, ciphertext))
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
