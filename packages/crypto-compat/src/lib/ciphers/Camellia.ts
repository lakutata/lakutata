/**
 * The block cipher Camellia (RFC 3713, of NTT and Mitsubishi Electric): blocks of 16 bytes, keys of 16, 24 or 32
 * bytes, 18 or 24 rounds of a Feistel network with the FL and FLINV functions every 6 rounds; its S-boxes, its key
 * schedule and its rounds follow RFC 3713
 */

/**
 * SBOX1 of RFC 3713 §2.4.1; SBOX2, SBOX3 and SBOX4 are made of it
 */
const SBOX1: Uint8Array = Uint8Array.from(Buffer.from(
    '70822cecb327c0e5e4855735ea0cae4123ef6b934519a521ed0e4f4e1d6592bd86b8af8f7ceb1fce3e30dc5f5ec50b1aa6e139cad5475d3dd9015ad651566c4d' +
    '8b0d9a66fbccb02d74122b20f0b18499df4ccbc2347e76056db7a931d11704d714583a61de1b111c320f9c165318f222fe44cfb2c3b57a912408e8a860fc6950' +
    'aad0a07da1896297545b1e95e0ff64d210c40048a3f775db8a03e6da093fdd94875c8302cd4a90337367f6f39d7fbfe2529bd826c837c63b81966f4b13be632e' +
    'e979a78c9f6ebc8e29f5f9b62ffdb4597898066ae74671bad425ab4288a28dfa7207b955f8eeac0a36492a683c38f1a44028d37bbbc943c115e3adf477c7809e', 'hex'))

/**
 * A byte rotated to the left
 * @param x
 * @param bits
 */
function rotl8(x: number, bits: number): number {
    return ((x << bits) | (x >>> (8 - bits))) & 0xff
}

const SBOX2: Uint8Array = SBOX1.map((x: number): number => rotl8(x, 1))
const SBOX3: Uint8Array = SBOX1.map((x: number): number => rotl8(x, 7))
const SBOX4: Uint8Array = Uint8Array.from({length: 256}, (_: unknown, x: number): number => SBOX1[rotl8(x, 1)])

/**
 * The constants Σ1 to Σ6 of the key schedule
 */
const SIGMA: readonly bigint[] = [0xA09E667F3BCC908Bn, 0xB67AE8584CAA73B2n, 0xC6EF372FE94F82BEn, 0x54FF53A5F1D36F1Cn, 0x10E527FADE682D1Dn, 0xB05688C2B3E6C1FDn]

const MASK64: bigint = (1n << 64n) - 1n
const MASK128: bigint = (1n << 128n) - 1n

/**
 * A word rotated to the left
 * @param x
 * @param bits
 */
function rotl32(x: number, bits: number): number {
    return ((x << bits) | (x >>> (32 - bits))) >>> 0
}

/**
 * The F-function on the halves of 64 bits (its S-boxes, then its P-function), into out[0] and out[1]
 * @param hi
 * @param lo
 * @param keyHi
 * @param keyLo
 * @param out
 */
function f(hi: number, lo: number, keyHi: number, keyLo: number, out: Uint32Array): void {
    const x1: number = (hi ^ keyHi) >>> 0
    const x2: number = (lo ^ keyLo) >>> 0
    const t1: number = SBOX1[x1 >>> 24]
    const t2: number = SBOX2[(x1 >>> 16) & 0xff]
    const t3: number = SBOX3[(x1 >>> 8) & 0xff]
    const t4: number = SBOX4[x1 & 0xff]
    const t5: number = SBOX2[x2 >>> 24]
    const t6: number = SBOX3[(x2 >>> 16) & 0xff]
    const t7: number = SBOX4[(x2 >>> 8) & 0xff]
    const t8: number = SBOX1[x2 & 0xff]
    const y1: number = t1 ^ t3 ^ t4 ^ t6 ^ t7 ^ t8
    const y2: number = t1 ^ t2 ^ t4 ^ t5 ^ t7 ^ t8
    const y3: number = t1 ^ t2 ^ t3 ^ t5 ^ t6 ^ t8
    const y4: number = t2 ^ t3 ^ t4 ^ t5 ^ t6 ^ t7
    const y5: number = t1 ^ t2 ^ t6 ^ t7 ^ t8
    const y6: number = t2 ^ t3 ^ t5 ^ t7 ^ t8
    const y7: number = t3 ^ t4 ^ t5 ^ t6 ^ t8
    const y8: number = t1 ^ t4 ^ t5 ^ t6 ^ t7
    out[0] = (y1 << 24) | (y2 << 16) | (y3 << 8) | y4
    out[1] = (y5 << 24) | (y6 << 16) | (y7 << 8) | y8
}

/**
 * The F-function on a value of 64 bits (of the key schedule)
 * @param x
 * @param key
 */
function fBig(x: bigint, key: bigint): bigint {
    const out: Uint32Array = new Uint32Array(2)
    f(Number(x >> 32n), Number(x & 0xffffffffn), Number(key >> 32n), Number(key & 0xffffffffn), out)
    return BigInt(out[0]) << 32n | BigInt(out[1])
}

/**
 * A rotation of 128 bits to the left
 * @param value
 * @param bits
 */
function rotl128(value: bigint, bits: number): bigint {
    return bits ? (value << BigInt(bits) | value >> BigInt(128 - bits)) & MASK128 : value
}

/**
 * A subkey of 64 bits: the left or the right half of a value of 128 bits rotated, as two words
 * @param value
 * @param bits
 * @param left
 */
function half(value: bigint, bits: number, left: boolean): [number, number] {
    const rotated: bigint = rotl128(value, bits)
    const word: bigint = left ? rotated >> 64n : rotated & MASK64
    return [Number(word >> 32n), Number(word & 0xffffffffn)]
}

/**
 * The subkeys: kw1 to kw4, k1 to k18 (or k24), ke1 to ke4 (or ke6), each as two words
 */
interface Subkeys {
    kw: [number, number][]
    k: [number, number][]
    ke: [number, number][]
}

/**
 * The key schedule of RFC 3713 §2.2
 * @param key
 */
function subkeys(key: Uint8Array): Subkeys {
    let value: bigint = 0n
    for (const byte of key) value = value << 8n | BigInt(byte)
    let kl: bigint
    let kr: bigint
    if (key.length === 16) {
        kl = value
        kr = 0n
    } else if (key.length === 24) {
        kl = value >> 64n
        kr = (value & MASK64) << 64n | (~value & MASK64)
    } else {
        kl = value >> 128n
        kr = value & MASK128
    }
    let d1: bigint = (kl ^ kr) >> 64n
    let d2: bigint = (kl ^ kr) & MASK64
    d2 ^= fBig(d1, SIGMA[0])
    d1 ^= fBig(d2, SIGMA[1])
    d1 ^= kl >> 64n
    d2 ^= kl & MASK64
    d2 ^= fBig(d1, SIGMA[2])
    d1 ^= fBig(d2, SIGMA[3])
    const ka: bigint = d1 << 64n | d2
    d1 = (ka ^ kr) >> 64n
    d2 = (ka ^ kr) & MASK64
    d2 ^= fBig(d1, SIGMA[4])
    d1 ^= fBig(d2, SIGMA[5])
    const kb: bigint = d1 << 64n | d2
    //The rotations of the halves, in pairs (the left half, then the right one)
    const pairs = (list: [bigint, number][]): [number, number][] => list.flatMap(([source, bits]): [number, number][] => [half(source, bits, true), half(source, bits, false)])
    if (key.length === 16) {
        const k: [number, number][] = pairs([[ka, 0], [kl, 15], [ka, 15], [kl, 45]])
        //k9 is the left half of KA <<< 45, k10 the right half of KL <<< 60
        k.push(half(ka, 45, true), half(kl, 60, false))
        k.push(...pairs([[ka, 60], [kl, 94], [ka, 94], [kl, 111]]))
        return {kw: [...pairs([[kl, 0]]), ...pairs([[ka, 111]])], k: k, ke: pairs([[ka, 30], [kl, 77]])}
    }
    const k: [number, number][] = pairs([[kb, 0], [kr, 15], [ka, 15], [kb, 30], [kl, 45], [ka, 45], [kr, 60], [kb, 60], [kl, 77], [kr, 94], [ka, 94], [kl, 111]])
    return {kw: [...pairs([[kl, 0]]), ...pairs([[kb, 111]])], k: k, ke: pairs([[kr, 30], [kl, 60], [ka, 77]])}
}

/**
 * Camellia under a key: the encryption or the decryption of blocks
 */
export class Camellia {

    readonly #keys: Subkeys

    readonly #out: Uint32Array = new Uint32Array(2)

    /**
     * @param key 16, 24 or 32 bytes
     * @param decrypt Whether the blocks are decrypted (the subkeys in the reverse order, kw1 and kw2 swapped with kw3
     * and kw4)
     */
    constructor(key: Uint8Array, decrypt: boolean) {
        const keys: Subkeys = subkeys(key)
        this.#keys = decrypt ? {kw: [keys.kw[2], keys.kw[3], keys.kw[0], keys.kw[1]], k: [...keys.k].reverse(), ke: [...keys.ke].reverse()} : keys
    }

    /**
     * Process a block of 16 bytes
     * @param input
     * @param inputOffset
     * @param output
     * @param outputOffset
     */
    public block(input: Uint8Array, inputOffset: number, output: Uint8Array, outputOffset: number): void {
        const {kw, k, ke} = this.#keys
        const out: Uint32Array = this.#out
        const word = (offset: number): number => ((input[offset] << 24) | (input[offset + 1] << 16) | (input[offset + 2] << 8) | input[offset + 3]) >>> 0
        //The halves D1 and D2, prewhitened
        let d1h: number = word(inputOffset) ^ kw[0][0], d1l: number = word(inputOffset + 4) ^ kw[0][1]
        let d2h: number = word(inputOffset + 8) ^ kw[1][0], d2l: number = word(inputOffset + 12) ^ kw[1][1]
        for (let r: number = 0; r < k.length; r += 2) {
            //FL on D1 and FLINV on D2 after every 6 rounds
            if (r && r % 6 === 0) {
                const [k1, k2] = ke[r / 3 - 2]
                d1l = (d1l ^ rotl32((d1h & k1) >>> 0, 1)) >>> 0
                d1h = (d1h ^ (d1l | k2)) >>> 0
                const [j1, j2] = ke[r / 3 - 1]
                d2h = (d2h ^ (d2l | j2)) >>> 0
                d2l = (d2l ^ rotl32((d2h & j1) >>> 0, 1)) >>> 0
            }
            f(d1h, d1l, k[r][0], k[r][1], out)
            d2h = (d2h ^ out[0]) >>> 0
            d2l = (d2l ^ out[1]) >>> 0
            f(d2h, d2l, k[r + 1][0], k[r + 1][1], out)
            d1h = (d1h ^ out[0]) >>> 0
            d1l = (d1l ^ out[1]) >>> 0
        }
        //Postwhitened: C = D2 || D1
        put(output, outputOffset, d2h ^ kw[2][0])
        put(output, outputOffset + 4, d2l ^ kw[2][1])
        put(output, outputOffset + 8, d1h ^ kw[3][0])
        put(output, outputOffset + 12, d1l ^ kw[3][1])
    }
}

/**
 * Write a word big-endian
 * @param output
 * @param offset
 * @param value
 */
function put(output: Uint8Array, offset: number, value: number): void {
    output[offset] = value >>> 24
    output[offset + 1] = (value >>> 16) & 0xff
    output[offset + 2] = (value >>> 8) & 0xff
    output[offset + 3] = value & 0xff
}
