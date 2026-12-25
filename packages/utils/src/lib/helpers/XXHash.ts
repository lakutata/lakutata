import {type ChecksumInput} from './CRC32.js'

const P32_1: number = 0x9E3779B1
const P32_2: number = 0x85EBCA77
const P32_3: number = 0xC2B2AE3D
const P32_4: number = 0x27D4EB2F
const P32_5: number = 0x165667B1

const P64_1: bigint = 0x9E3779B185EBCA87n
const P64_2: bigint = 0xC2B2AE3D27D4EB4Fn
const P64_3: bigint = 0x165667B19E3779F9n
const P64_4: bigint = 0x85EBCA77C2B2AE63n
const P64_5: bigint = 0x27D4EB2F165667C5n

/**
 * The bytes of the data
 * @param data
 */
function bytesOf(data: ChecksumInput): Uint8Array {
    if (typeof data === 'string') return Buffer.from(data, 'utf8')
    if (data instanceof Uint8Array) return data
    throw new TypeError('The data of a hash must be a string or a Uint8Array (a Buffer)')
}

/**
 * A 32-bit value rotated left
 * @param value
 * @param bits
 */
function rotl32(value: number, bits: number): number {
    return ((value << bits) | (value >>> (32 - bits))) >>> 0
}

/**
 * A 32-bit lane of the stripes
 * @param accumulator
 * @param lane
 */
function round32(accumulator: number, lane: number): number {
    return Math.imul(rotl32((accumulator + Math.imul(lane, P32_2)) >>> 0, 13), P32_1) >>> 0
}

/**
 * Compute the 32-bit xxHash (XXH32) of data: a fast non-cryptographic hash for cache keys, sharding and checksums, the
 * same value as the reference implementation and other libraries give.
 * @param data The data: a string is read as UTF-8.
 * @param seed The seed, an unsigned 32-bit integer (0 by default): different seeds give unrelated hashes.
 * @returns The hash, an unsigned 32-bit integer.
 * @example
 * ```typescript
 * import {xxHash32} from 'lakutata/utils'
 *
 * console.log(xxHash32('abc').toString(16)) //32d153ff
 * ```
 */
export function xxHash32(data: ChecksumInput, seed: number = 0): number {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xFFFFFFFF) throw new RangeError('The seed of xxHash32 must be an integer from 0 to 0xFFFFFFFF')
    const bytes: Uint8Array = bytesOf(data)
    const view: DataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const length: number = bytes.length
    let offset: number = 0
    let accumulator: number
    if (length >= 16) {
        let v1: number = (seed + P32_1 + P32_2) >>> 0
        let v2: number = (seed + P32_2) >>> 0
        let v3: number = seed >>> 0
        let v4: number = (seed - P32_1) >>> 0
        for (; offset <= length - 16; offset += 16) {
            v1 = round32(v1, view.getUint32(offset, true))
            v2 = round32(v2, view.getUint32(offset + 4, true))
            v3 = round32(v3, view.getUint32(offset + 8, true))
            v4 = round32(v4, view.getUint32(offset + 12, true))
        }
        accumulator = (rotl32(v1, 1) + rotl32(v2, 7) + rotl32(v3, 12) + rotl32(v4, 18)) >>> 0
    } else {
        accumulator = (seed + P32_5) >>> 0
    }
    accumulator = (accumulator + length) >>> 0
    for (; offset <= length - 4; offset += 4) accumulator = Math.imul(rotl32((accumulator + Math.imul(view.getUint32(offset, true), P32_3)) >>> 0, 17), P32_4) >>> 0
    for (; offset < length; offset++) accumulator = Math.imul(rotl32((accumulator + Math.imul(bytes[offset], P32_5)) >>> 0, 11), P32_1) >>> 0
    accumulator ^= accumulator >>> 15
    accumulator = Math.imul(accumulator, P32_2)
    accumulator ^= accumulator >>> 13
    accumulator = Math.imul(accumulator, P32_3)
    accumulator ^= accumulator >>> 16
    return accumulator >>> 0
}

/**
 * A 64-bit value modulo 2^64
 * @param value
 */
function u64(value: bigint): bigint {
    return BigInt.asUintN(64, value)
}

/**
 * A 64-bit value rotated left
 * @param value
 * @param bits
 */
function rotl64(value: bigint, bits: bigint): bigint {
    return u64((value << bits) | (value >> (64n - bits)))
}

/**
 * A 64-bit lane of the stripes
 * @param accumulator
 * @param lane
 */
function round64(accumulator: bigint, lane: bigint): bigint {
    return u64(rotl64(u64(accumulator + u64(lane * P64_2)), 31n) * P64_1)
}

/**
 * An accumulator of the stripes merged into the hash
 * @param hash
 * @param accumulator
 */
function merge64(hash: bigint, accumulator: bigint): bigint {
    return u64(u64((hash ^ round64(0n, accumulator)) * P64_1) + P64_4)
}

/**
 * Compute the 64-bit xxHash (XXH64) of data: a fast non-cryptographic hash for cache keys, sharding and checksums, the
 * same value as the reference implementation and other libraries give.
 * @param data The data: a string is read as UTF-8.
 * @param seed The seed, an unsigned 64-bit integer as a `bigint` or a safe integer (0 by default).
 * @returns The hash, an unsigned 64-bit integer as a `bigint`.
 * @example
 * ```typescript
 * import {xxHash64} from 'lakutata/utils'
 *
 * console.log(xxHash64('abc').toString(16)) //44bc2cf5ad770999
 * ```
 */
export function xxHash64(data: ChecksumInput, seed: bigint | number = 0n): bigint {
    if (typeof seed === 'number' && (!Number.isSafeInteger(seed) || seed < 0)) throw new RangeError('The seed of xxHash64 must be a non-negative safe integer or a bigint')
    if (typeof seed === 'bigint' && (seed < 0n || seed > 0xFFFFFFFFFFFFFFFFn)) throw new RangeError('The seed of xxHash64 must be from 0 to 2^64 - 1')
    const start: bigint = BigInt(seed)
    const bytes: Uint8Array = bytesOf(data)
    const view: DataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const length: number = bytes.length
    let offset: number = 0
    let hash: bigint
    if (length >= 32) {
        let v1: bigint = u64(start + P64_1 + P64_2)
        let v2: bigint = u64(start + P64_2)
        let v3: bigint = start
        let v4: bigint = u64(start - P64_1)
        for (; offset <= length - 32; offset += 32) {
            v1 = round64(v1, view.getBigUint64(offset, true))
            v2 = round64(v2, view.getBigUint64(offset + 8, true))
            v3 = round64(v3, view.getBigUint64(offset + 16, true))
            v4 = round64(v4, view.getBigUint64(offset + 24, true))
        }
        hash = u64(rotl64(v1, 1n) + rotl64(v2, 7n) + rotl64(v3, 12n) + rotl64(v4, 18n))
        hash = merge64(hash, v1)
        hash = merge64(hash, v2)
        hash = merge64(hash, v3)
        hash = merge64(hash, v4)
    } else {
        hash = u64(start + P64_5)
    }
    hash = u64(hash + BigInt(length))
    for (; offset <= length - 8; offset += 8) {
        hash ^= round64(0n, view.getBigUint64(offset, true))
        hash = u64(u64(rotl64(hash, 27n) * P64_1) + P64_4)
    }
    if (offset <= length - 4) {
        hash ^= u64(BigInt(view.getUint32(offset, true)) * P64_1)
        hash = u64(u64(rotl64(hash, 23n) * P64_2) + P64_3)
        offset += 4
    }
    for (; offset < length; offset++) {
        hash ^= u64(BigInt(bytes[offset]) * P64_5)
        hash = u64(rotl64(hash, 11n) * P64_1)
    }
    hash ^= hash >> 33n
    hash = u64(hash * P64_2)
    hash ^= hash >> 29n
    hash = u64(hash * P64_3)
    hash ^= hash >> 32n
    return hash
}
