/**
 * The block cipher ARIA (RFC 5794, the standard KS X 1213 of Korea): blocks of 16 bytes, keys of 16, 24 or 32 bytes,
 * 12, 14 or 16 rounds; its S-boxes, its key schedule and its rounds follow RFC 5794
 */

/**
 * The S-boxes SB1 and SB2 of RFC 5794 §2.4.2; SB3 and SB4 are their inverses
 */
const SB1: Uint8Array = Uint8Array.from(Buffer.from(
    '637c777bf26b6fc53001672bfed7ab76ca82c97dfa5947f0add4a2af9ca472c0b7fd9326363ff7cc34a5e5f171d8311504c723c31896059a071280e2eb27b275' +
    '09832c1a1b6e5aa0523bd6b329e32f8453d100ed20fcb15b6acbbe394a4c58cfd0efaafb434d338545f9027f503c9fa851a3408f929d38f5bcb6da2110fff3d2' +
    'cd0c13ec5f974417c4a77e3d645d197360814fdc222a908846eeb814de5e0bdbe0323a0a4906245cc2d3ac629195e479e7c8376d8dd54ea96c56f4ea657aae08' +
    'ba78252e1ca6b4c6e8dd741f4bbd8b8a703eb5664803f60e613557b986c11d9ee1f8981169d98e949b1e87e9ce5528df8ca1890dbfe6426841992d0fb054bb16', 'hex'))
const SB2: Uint8Array = Uint8Array.from(Buffer.from(
    'e24e54fc94c24acc620d6a463c4d8bd15efa64cbb497be2bbc772e03d31959c11d06416b55f09969ea9c18ae63dfe7bb007366fb964c85e43a0945aa0fee10eb' +
    '2d7ff429accfad918d78c895f92fcecd087a88385c832a2847dbb8c793a41253ff870e3136215848018e377432cae9b1b7ab0cd7c4564226079860d9b6b91140' +
    'ec208cbda0c984044923f14f501f13dcd8c09e57e3c37b653b028f3ee82592e515ddfd17a9bfd49a7ec53967fe769d43a7e1d0f568f21b347005a38ad57986a8' +
    '30c6514b1ea627f635d26e2416825fdae675a2ef2cb21c9f5d6f800a72449b6c900b5b337d5a52f361a1f7b0d63f7c6ded14e0a53d22b3f889de711aafbab581', 'hex'))

/**
 * The inverse of an S-box
 * @param box
 */
function inverse(box: Uint8Array): Uint8Array {
    const inverted: Uint8Array = new Uint8Array(256)
    for (let i: number = 0; i < 256; i++) inverted[box[i]] = i
    return inverted
}

const SB3: Uint8Array = inverse(SB1)
const SB4: Uint8Array = inverse(SB2)

/**
 * The substitution layers: SL1 of the odd rounds (SB1, SB2, SB3, SB4 on the bytes in turn), SL2 of the even rounds
 * and of the last one (SB3, SB4, SB1, SB2)
 */
const SL1: readonly Uint8Array[] = [SB1, SB2, SB3, SB4]
const SL2: readonly Uint8Array[] = [SB3, SB4, SB1, SB2]

/**
 * The constants of the key schedule, from the fractional part of 1/π
 */
const C: readonly bigint[] = [0x517cc1b727220a94fe13abe8fa9a6ee0n, 0x6db14acc9e21c820ff28b1d5ef5de2b0n, 0xdb92371d2126e9700324977504e8c90en]

/**
 * The diffusion layer A of RFC 5794 §2.4.3, an involution: y = A(x)
 * @param x
 * @param y Another array than x
 */
function diffuse(x: Uint8Array, y: Uint8Array): void {
    const x0: number = x[0], x1: number = x[1], x2: number = x[2], x3: number = x[3], x4: number = x[4], x5: number = x[5], x6: number = x[6], x7: number = x[7]
    const x8: number = x[8], x9: number = x[9], x10: number = x[10], x11: number = x[11], x12: number = x[12], x13: number = x[13], x14: number = x[14], x15: number = x[15]
    y[0] = x3 ^ x4 ^ x6 ^ x8 ^ x9 ^ x13 ^ x14
    y[1] = x2 ^ x5 ^ x7 ^ x8 ^ x9 ^ x12 ^ x15
    y[2] = x1 ^ x4 ^ x6 ^ x10 ^ x11 ^ x12 ^ x15
    y[3] = x0 ^ x5 ^ x7 ^ x10 ^ x11 ^ x13 ^ x14
    y[4] = x0 ^ x2 ^ x5 ^ x8 ^ x11 ^ x14 ^ x15
    y[5] = x1 ^ x3 ^ x4 ^ x9 ^ x10 ^ x14 ^ x15
    y[6] = x0 ^ x2 ^ x7 ^ x9 ^ x10 ^ x12 ^ x13
    y[7] = x1 ^ x3 ^ x6 ^ x8 ^ x11 ^ x12 ^ x13
    y[8] = x0 ^ x1 ^ x4 ^ x7 ^ x10 ^ x13 ^ x15
    y[9] = x0 ^ x1 ^ x5 ^ x6 ^ x11 ^ x12 ^ x14
    y[10] = x2 ^ x3 ^ x5 ^ x6 ^ x8 ^ x13 ^ x15
    y[11] = x2 ^ x3 ^ x4 ^ x7 ^ x9 ^ x12 ^ x14
    y[12] = x1 ^ x2 ^ x6 ^ x7 ^ x9 ^ x11 ^ x12
    y[13] = x0 ^ x3 ^ x6 ^ x7 ^ x8 ^ x10 ^ x13
    y[14] = x0 ^ x3 ^ x4 ^ x5 ^ x9 ^ x11 ^ x14
    y[15] = x1 ^ x2 ^ x4 ^ x5 ^ x8 ^ x10 ^ x15
}

/**
 * A substitution layer in place, after the round key XORed in
 * @param x
 * @param key
 * @param layer
 */
function substitute(x: Uint8Array, key: Uint8Array, layer: readonly Uint8Array[]): void {
    for (let i: number = 0; i < 16; i++) x[i] = layer[i & 3][x[i] ^ key[i]]
}

/**
 * A round but the last one: the round key XORed in, the substitution layer (its S-boxes a, b, c, d on the bytes in
 * turn), the diffusion layer, into y
 * @param x
 * @param key
 * @param a
 * @param b
 * @param c
 * @param d
 * @param y Another array than x
 */
function roundOf(x: Uint8Array, key: Uint8Array, a: Uint8Array, b: Uint8Array, c: Uint8Array, d: Uint8Array, y: Uint8Array): void {
    const s0: number = a[x[0] ^ key[0]], s1: number = b[x[1] ^ key[1]], s2: number = c[x[2] ^ key[2]], s3: number = d[x[3] ^ key[3]]
    const s4: number = a[x[4] ^ key[4]], s5: number = b[x[5] ^ key[5]], s6: number = c[x[6] ^ key[6]], s7: number = d[x[7] ^ key[7]]
    const s8: number = a[x[8] ^ key[8]], s9: number = b[x[9] ^ key[9]], s10: number = c[x[10] ^ key[10]], s11: number = d[x[11] ^ key[11]]
    const s12: number = a[x[12] ^ key[12]], s13: number = b[x[13] ^ key[13]], s14: number = c[x[14] ^ key[14]], s15: number = d[x[15] ^ key[15]]
    y[0] = s3 ^ s4 ^ s6 ^ s8 ^ s9 ^ s13 ^ s14
    y[1] = s2 ^ s5 ^ s7 ^ s8 ^ s9 ^ s12 ^ s15
    y[2] = s1 ^ s4 ^ s6 ^ s10 ^ s11 ^ s12 ^ s15
    y[3] = s0 ^ s5 ^ s7 ^ s10 ^ s11 ^ s13 ^ s14
    y[4] = s0 ^ s2 ^ s5 ^ s8 ^ s11 ^ s14 ^ s15
    y[5] = s1 ^ s3 ^ s4 ^ s9 ^ s10 ^ s14 ^ s15
    y[6] = s0 ^ s2 ^ s7 ^ s9 ^ s10 ^ s12 ^ s13
    y[7] = s1 ^ s3 ^ s6 ^ s8 ^ s11 ^ s12 ^ s13
    y[8] = s0 ^ s1 ^ s4 ^ s7 ^ s10 ^ s13 ^ s15
    y[9] = s0 ^ s1 ^ s5 ^ s6 ^ s11 ^ s12 ^ s14
    y[10] = s2 ^ s3 ^ s5 ^ s6 ^ s8 ^ s13 ^ s15
    y[11] = s2 ^ s3 ^ s4 ^ s7 ^ s9 ^ s12 ^ s14
    y[12] = s1 ^ s2 ^ s6 ^ s7 ^ s9 ^ s11 ^ s12
    y[13] = s0 ^ s3 ^ s6 ^ s7 ^ s8 ^ s10 ^ s13
    y[14] = s0 ^ s3 ^ s4 ^ s5 ^ s9 ^ s11 ^ s14
    y[15] = s1 ^ s2 ^ s4 ^ s5 ^ s8 ^ s10 ^ s15
}

/**
 * A value of 128 bits from 16 bytes, and back
 * @param bytes
 */
function valueOf(bytes: Uint8Array): bigint {
    let value: bigint = 0n
    for (const byte of bytes) value = value << 8n | BigInt(byte)
    return value
}

function bytesOf(value: bigint): Uint8Array {
    const bytes: Uint8Array = new Uint8Array(16)
    for (let i: number = 15; i >= 0; i--, value >>= 8n) bytes[i] = Number(value & 0xffn)
    return bytes
}

const MASK: bigint = (1n << 128n) - 1n

/**
 * A rotation of 128 bits to the right
 * @param value
 * @param bits
 */
function rotr(value: bigint, bits: number): bigint {
    return (value >> BigInt(bits) | value << BigInt(128 - bits)) & MASK
}

/**
 * The round function of the odd rounds (FO), or of the even ones (FE): A(SL(d ^ key))
 * @param d
 * @param key
 * @param odd
 */
function round(d: bigint, key: bigint, odd: boolean): bigint {
    const x: Uint8Array = bytesOf(d)
    substitute(x, bytesOf(key), odd ? SL1 : SL2)
    const y: Uint8Array = new Uint8Array(16)
    diffuse(x, y)
    return valueOf(y)
}

/**
 * ARIA under a key: the encryption or the decryption of blocks
 */
export class Aria {

    readonly #keys: Uint8Array[]

    readonly #state: Uint8Array = new Uint8Array(16)

    readonly #diffused: Uint8Array = new Uint8Array(16)

    /**
     * @param key 16, 24 or 32 bytes
     * @param decrypt Whether the blocks are decrypted (the round keys of the decryption)
     */
    constructor(key: Uint8Array, decrypt: boolean) {
        //KL || KR is the key padded with zeros to 256 bits; the constants in the order of its length
        const padded: Uint8Array = new Uint8Array(32)
        padded.set(key)
        const kl: bigint = valueOf(padded.subarray(0, 16))
        const kr: bigint = valueOf(padded.subarray(16))
        const first: number = (key.length - 16) / 8
        const [ck1, ck2, ck3] = [C[first], C[(first + 1) % 3], C[(first + 2) % 3]]
        const w0: bigint = kl
        const w1: bigint = round(w0, ck1, true) ^ kr
        const w2: bigint = round(w1, ck2, false) ^ w0
        const w3: bigint = round(w2, ck3, true) ^ w1
        const w: bigint[] = [w0, w1, w2, w3]
        //ek(4j + i + 1) = W(i) ^ (W(i + 1) >>> r(j)), the fourth W(3) ^ (W(0) >>> r(j)); then ek17
        const keys: bigint[] = []
        for (const bits of [19, 31, 128 - 61, 128 - 31]) {
            for (let i: number = 0; i < 4; i++) keys.push(w[i] ^ rotr(w[(i + 1) % 4], bits))
        }
        keys.push(w0 ^ rotr(w1, 128 - 19))
        const rounds: number = 12 + (key.length - 16) / 4
        const encryption: Uint8Array[] = keys.slice(0, rounds + 1).map(bytesOf)
        if (!decrypt) {
            this.#keys = encryption
            return
        }
        //dk1 = ek(n + 1), dk(i) = A(ek(n + 2 - i)), dk(n + 1) = ek1
        this.#keys = encryption.map((_: Uint8Array, index: number): Uint8Array => {
            const source: Uint8Array = encryption[rounds - index]
            if (index === 0 || index === rounds) return source
            const diffused: Uint8Array = new Uint8Array(16)
            diffuse(source, diffused)
            return diffused
        })
    }

    /**
     * Process a block of 16 bytes
     * @param input
     * @param inputOffset
     * @param output
     * @param outputOffset
     */
    public block(input: Uint8Array, inputOffset: number, output: Uint8Array, outputOffset: number): void {
        const keys: Uint8Array[] = this.#keys
        let x: Uint8Array = this.#state
        let y: Uint8Array = this.#diffused
        const last: number = keys.length - 2
        x.set(input.subarray(inputOffset, inputOffset + 16))
        for (let r: number = 0; r < last; r++) {
            if (r & 1) {
                roundOf(x, keys[r], SB3, SB4, SB1, SB2, y)
            } else {
                roundOf(x, keys[r], SB1, SB2, SB3, SB4, y)
            }
            const swap: Uint8Array = x
            x = y
            y = swap
        }
        //The last round: SL2, then the last key
        substitute(x, keys[last], SL2)
        const final: Uint8Array = keys[last + 1]
        for (let i: number = 0; i < 16; i++) output[outputOffset + i] = x[i] ^ final[i]
    }
}
