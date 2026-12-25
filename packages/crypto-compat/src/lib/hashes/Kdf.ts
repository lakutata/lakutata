/**
 * PBKDF2 (RFC 8018) and HKDF (RFC 5869) on the digests of the package (SM3), with the HMAC of @noble/hashes: the
 * bytes only, the arguments checked by their callers
 */
import {hmac} from '../../vendor/noble-hashes/hmac.js'
import {type CHash} from '../../vendor/noble-hashes/utils.js'
import {type JsDigest} from './HashTable.js'
import {sm3} from './Sm3.js'

/**
 * The hashes of the digests
 */
const HASHES: Record<JsDigest, CHash> = {sm3: sm3}

/**
 * The length of the output of a digest
 * @param digest
 */
export function digestSize(digest: JsDigest): number {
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
export function pbkdf2Bytes(digest: JsDigest, password: Uint8Array, salt: Uint8Array, iterations: number, keylen: number): Uint8Array {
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
export function hkdfBytes(digest: JsDigest, key: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array {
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
