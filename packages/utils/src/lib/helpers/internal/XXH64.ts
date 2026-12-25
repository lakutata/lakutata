/**
 * XXH64 on 32-bit halves (the high and the low words of each 64-bit value), without BigInt: the arithmetic of the
 * reference implementation modulo 2^64. The results of the operations are left in RH and RL.
 */

let RH: number = 0
let RL: number = 0

const P1H: number = 0x9E3779B1
const P1L: number = 0x85EBCA87
const P2H: number = 0xC2B2AE3D
const P2L: number = 0x27D4EB4F
const P3H: number = 0x165667B1
const P3L: number = 0x9E3779F9
const P4H: number = 0x85EBCA77
const P4L: number = 0xC2B2AE63
const P5H: number = 0x27D4EB2F
const P5L: number = 0x165667C5

/**
 * (ah:al) × (bh:bl) modulo 2^64
 * @param ah
 * @param al
 * @param bh
 * @param bl
 */
function mul(ah: number, al: number, bh: number, bl: number): void {
    //The high word of the product of the low words, from their 16-bit halves; its low word is the one of Math.imul
    const a0: number = al & 0xFFFF
    const a1: number = al >>> 16
    const b0: number = bl & 0xFFFF
    const b1: number = bl >>> 16
    const p01: number = a0 * b1
    const p10: number = a1 * b0
    const carry: number = (((a0 * b0) >>> 16) + (p01 & 0xFFFF) + (p10 & 0xFFFF)) >>> 16
    RL = Math.imul(al, bl) >>> 0
    RH = (a1 * b1 + (p01 >>> 16) + (p10 >>> 16) + carry + Math.imul(ah, bl) + Math.imul(al, bh)) >>> 0
}

/**
 * (ah:al) + (bh:bl) modulo 2^64
 * @param ah
 * @param al
 * @param bh
 * @param bl
 */
function add(ah: number, al: number, bh: number, bl: number): void {
    const low: number = al + bl
    RL = low >>> 0
    RH = (ah + bh + (low > 0xFFFFFFFF ? 1 : 0)) >>> 0
}

/**
 * (h:l) rotated left by bits (1 to 63)
 * @param h
 * @param l
 * @param bits
 */
function rotl(h: number, l: number, bits: number): void {
    if (bits >= 32) {
        const swapped: number = h
        h = l
        l = swapped
        bits -= 32
    }
    if (!bits) {
        RH = h >>> 0
        RL = l >>> 0
        return
    }
    RH = ((h << bits) | (l >>> (32 - bits))) >>> 0
    RL = ((l << bits) | (h >>> (32 - bits))) >>> 0
}

/**
 * A lane of the stripes: (acc + lane × P2) rotated by 31, × P1
 * @param ah
 * @param al
 * @param lh
 * @param ll
 */
function round(ah: number, al: number, lh: number, ll: number): void {
    mul(lh, ll, P2H, P2L)
    add(ah, al, RH, RL)
    rotl(RH, RL, 31)
    mul(RH, RL, P1H, P1L)
}

/**
 * The XXH64 of bytes
 * @param bytes
 * @param seedHigh The high word of the seed
 * @param seedLow The low word of the seed
 */
export function xxh64(bytes: Uint8Array, seedHigh: number, seedLow: number): bigint {
    const view: DataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const length: number = bytes.length
    let offset: number = 0
    let hh: number
    let hl: number
    if (length >= 32) {
        add(seedHigh, seedLow, P1H, P1L)
        add(RH, RL, P2H, P2L)
        let v1h: number = RH, v1l: number = RL
        add(seedHigh, seedLow, P2H, P2L)
        let v2h: number = RH, v2l: number = RL
        let v3h: number = seedHigh, v3l: number = seedLow
        //seed - P1: seed + (2^64 - P1)
        add(seedHigh, seedLow, ~P1H >>> 0, ~P1L >>> 0)
        add(RH, RL, 0, 1)
        let v4h: number = RH, v4l: number = RL
        for (; offset <= length - 32; offset += 32) {
            round(v1h, v1l, view.getUint32(offset + 4, true), view.getUint32(offset, true))
            v1h = RH
            v1l = RL
            round(v2h, v2l, view.getUint32(offset + 12, true), view.getUint32(offset + 8, true))
            v2h = RH
            v2l = RL
            round(v3h, v3l, view.getUint32(offset + 20, true), view.getUint32(offset + 16, true))
            v3h = RH
            v3l = RL
            round(v4h, v4l, view.getUint32(offset + 28, true), view.getUint32(offset + 24, true))
            v4h = RH
            v4l = RL
        }
        rotl(v1h, v1l, 1)
        hh = RH
        hl = RL
        rotl(v2h, v2l, 7)
        add(hh, hl, RH, RL)
        hh = RH
        hl = RL
        rotl(v3h, v3l, 12)
        add(hh, hl, RH, RL)
        hh = RH
        hl = RL
        rotl(v4h, v4l, 18)
        add(hh, hl, RH, RL)
        hh = RH
        hl = RL
        for (const [vh, vl] of [[v1h, v1l], [v2h, v2l], [v3h, v3l], [v4h, v4l]]) {
            //merge: (hash ^ round(0, v)) × P1 + P4
            round(0, 0, vh, vl)
            mul((hh ^ RH) >>> 0, (hl ^ RL) >>> 0, P1H, P1L)
            add(RH, RL, P4H, P4L)
            hh = RH
            hl = RL
        }
    } else {
        add(seedHigh, seedLow, P5H, P5L)
        hh = RH
        hl = RL
    }
    add(hh, hl, Math.floor(length / 4294967296), length >>> 0)
    hh = RH
    hl = RL
    for (; offset <= length - 8; offset += 8) {
        round(0, 0, view.getUint32(offset + 4, true), view.getUint32(offset, true))
        rotl((hh ^ RH) >>> 0, (hl ^ RL) >>> 0, 27)
        mul(RH, RL, P1H, P1L)
        add(RH, RL, P4H, P4L)
        hh = RH
        hl = RL
    }
    if (offset <= length - 4) {
        mul(0, view.getUint32(offset, true), P1H, P1L)
        rotl((hh ^ RH) >>> 0, (hl ^ RL) >>> 0, 23)
        mul(RH, RL, P2H, P2L)
        add(RH, RL, P3H, P3L)
        hh = RH
        hl = RL
        offset += 4
    }
    for (; offset < length; offset++) {
        mul(0, bytes[offset], P5H, P5L)
        rotl((hh ^ RH) >>> 0, (hl ^ RL) >>> 0, 11)
        mul(RH, RL, P1H, P1L)
        hh = RH
        hl = RL
    }
    //The avalanche: h ^= h >> 33, × P2, h ^= h >> 29, × P3, h ^= h >> 32
    hl = (hl ^ (hh >>> 1)) >>> 0
    mul(hh, hl, P2H, P2L)
    hh = RH
    hl = RL
    hl = (hl ^ ((hl >>> 29) | (hh << 3))) >>> 0
    hh = (hh ^ (hh >>> 29)) >>> 0
    mul(hh, hl, P3H, P3L)
    hh = RH
    hl = RL
    hl = (hl ^ hh) >>> 0
    return (BigInt(hh) << 32n) | BigInt(hl)
}
