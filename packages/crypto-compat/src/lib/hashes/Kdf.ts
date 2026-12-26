/**
 * PBKDF2 (RFC 8018) and HKDF (RFC 5869) on the digests of the package (SM3, SHA-3, BLAKE2, SHA-512/t; not on the XOFs, whose HMAC
 * OpenSSL refuses), with the HMAC of @noble/hashes: the bytes only, the arguments checked by their callers
 */
import {blake2b, blake2s} from '../../vendor/noble-hashes/blake2.js'
import {hmac} from '../../vendor/noble-hashes/hmac.js'
import {sha512_224, sha512_256} from '../../vendor/noble-hashes/sha2.js'
import {sha3_224, sha3_256, sha3_384, sha3_512} from '../../vendor/noble-hashes/sha3.js'
import {type CHash} from '../../vendor/noble-hashes/utils.js'
import {type JsDigest} from './HashTable.js'
import {sm3} from './Sm3.js'

/**
 * The digests of fixed length, which HMAC takes
 */
export type FixedDigest = Exclude<JsDigest, 'shake128' | 'shake256'>

/**
 * The hashes of the digests of fixed length
 */
export const HASHES: Readonly<Record<FixedDigest, CHash>> = {
    'sm3': sm3, 'sha3-224': sha3_224, 'sha3-256': sha3_256, 'sha3-384': sha3_384, 'sha3-512': sha3_512,
    'blake2b512': blake2b as unknown as CHash, 'blake2s256': blake2s as unknown as CHash, 'sha512-224': sha512_224, 'sha512-256': sha512_256
}

/**
 * The length of the output of a digest (the default length of an XOF, as OpenSSL gives it)
 * @param digest
 */
export function digestSize(digest: JsDigest): number {
    if (digest === 'shake128') return 16
    if (digest === 'shake256') return 32
    return HASHES[digest].outputLen
}

/**
 * PBKDF2 with HMAC on a digest: the HMAC of the password computed once, each block from its copy
 * @param digest
 * @param password
 * @param salt
 * @param iterations At least 1
 * @param keylen
 */
export function pbkdf2Bytes(digest: FixedDigest, password: Uint8Array, salt: Uint8Array, iterations: number, keylen: number): Uint8Array {
    const hash: CHash = HASHES[digest]
    const output: Uint8Array = new Uint8Array(keylen)
    const keyed = hmac.create(hash, password)
    const salted = keyed._cloneInto().update(salt)
    const size: number = hash.outputLen
    const counter: Uint8Array = new Uint8Array(4)
    const u: Uint8Array = new Uint8Array(size)
    for (let block: number = 1, offset: number = 0; offset < keylen; block++, offset += size) {
        new DataView(counter.buffer).setUint32(0, block, false)
        salted._cloneInto().update(counter).digestInto(u)
        const t: Uint8Array = Uint8Array.from(u)
        for (let round: number = 1; round < iterations; round++) {
            keyed._cloneInto().update(u).digestInto(u)
            for (let i: number = 0; i < size; i++) t[i] ^= u[i]
        }
        output.set(t.subarray(0, Math.min(size, keylen - offset)), offset)
    }
    return output
}

/**
 * HKDF with a digest: the extraction then the expansion
 * @param digest
 * @param key
 * @param salt An empty salt is the zeros of the length of the digest
 * @param info
 * @param length At most 255 times the length of the digest
 */
export function hkdfBytes(digest: FixedDigest, key: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array {
    const hash: CHash = HASHES[digest]
    const size: number = hash.outputLen
    const prk: Uint8Array = hmac(hash, salt.length ? salt : new Uint8Array(size), key)
    const output: Uint8Array = new Uint8Array(length)
    let previous: Uint8Array = new Uint8Array(0)
    for (let block: number = 1, offset: number = 0; offset < length; block++, offset += size) {
        previous = hmac.create(hash, prk).update(previous).update(info).update(Uint8Array.of(block)).digest()
        output.set(previous.subarray(0, Math.min(size, length - offset)), offset)
    }
    return output
}
