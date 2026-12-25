/**
 * XXH64 on BigInt, the first implementation of utils: the reference of the tests of the one on 32-bit halves
 */

const P64_1: bigint = 0x9E3779B185EBCA87n
const P64_2: bigint = 0xC2B2AE3D27D4EB4Fn
const P64_3: bigint = 0x165667B19E3779F9n
const P64_4: bigint = 0x85EBCA77C2B2AE63n
const P64_5: bigint = 0x27D4EB2F165667C5n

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

export function xxHash64Reference(data: Uint8Array, seed: bigint | number = 0n): bigint {
    if (typeof seed === 'number' && (!Number.isSafeInteger(seed) || seed < 0)) throw new RangeError('The seed of xxHash64 must be a non-negative safe integer or a bigint')
    if (typeof seed === 'bigint' && (seed < 0n || seed > 0xFFFFFFFFFFFFFFFFn)) throw new RangeError('The seed of xxHash64 must be from 0 to 2^64 - 1')
    const start: bigint = BigInt(seed)
    const bytes: Uint8Array = data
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
