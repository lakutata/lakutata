/**
 * The block cipher SM4 (GB/T 32907-2016, of the Chinese commercial cryptography): blocks and keys of 16 bytes, 32
 * rounds; its rounds and its key schedule follow the standard and sm-crypto-v2 2.0.2 (MIT, see THIRD_PARTY_NOTICES.md)
 */

/**
 * The S-box of SM4
 */
const SBOX: Uint8Array = Uint8Array.from(Buffer.from(
    'd690e9fecce13db716b614c228fb2c052b679a762abe04c3aa441326498606999c4250f491ef987a33540b43edcfac62e4b31ca9c908e89580df94fa758f3fa6' +
    '4707a7fcf37317ba83593c19e6854fa8686b81b27164da8bf8eb0f4b70569d351e240e5e6358d1a225227c3b01217887d40046579fd327524c3602e7a0c4c89e' +
    'eabf8ad240c738b5a3f7f2cef96115a1e0ae5da49b341a55ad933230f58cb1e31df6e22e8266ca60c02923ab0d534e6fd5db3745defd8e2f03ff6a726d6c5b51' +
    '8d1baf92bbddbc7f11d95c411f105ad80ac13188a5cd7bbd2d74d012b8e5b4b08969974a0c96777e65b9f109c56ec68418f07dec3adc4d2079ee5f3ed7cb3948', 'hex'))

/**
 * The system parameter FK of the key schedule
 */
const FK: readonly number[] = [0xa3b1bac6, 0x56aa3350, 0x677d9197, 0xb27022dc]

/**
 * The fixed parameters CK of the key schedule: the bytes (4i + j) × 7 mod 256
 */
const CK: Uint32Array = Uint32Array.from({length: 32}, (_: unknown, i: number): number => (((28 * i) & 0xff) << 24 | ((28 * i + 7) & 0xff) << 16 | ((28 * i + 14) & 0xff) << 8 | ((28 * i + 21) & 0xff)) >>> 0)

/**
 * A word rotated left
 * @param x
 * @param n
 */
function rotl(x: number, n: number): number {
    return (x << n) | (x >>> (32 - n))
}

/**
 * The nonlinear substitution τ: the S-box on each byte of a word
 * @param a
 */
function tau(a: number): number {
    return (SBOX[a >>> 24] << 24) | (SBOX[(a >>> 16) & 0xff] << 16) | (SBOX[(a >>> 8) & 0xff] << 8) | SBOX[a & 0xff]
}

/**
 * The linear transform L of the rounds
 * @param b
 */
function l(b: number): number {
    return b ^ rotl(b, 2) ^ rotl(b, 10) ^ rotl(b, 18) ^ rotl(b, 24)
}

/**
 * The round function's T (τ then L) of each byte at its place: L is linear, so T(a) is the XOR of the four
 */
const T_TABLES: Int32Array[] = [24, 16, 8, 0].map((shift: number): Int32Array => Int32Array.from(SBOX, (value: number): number => l(value << shift)))
const [T0, T1, T2, T3] = T_TABLES

/**
 * The round function's T: τ then the linear transform L
 * @param a
 */
function t(a: number): number {
    return T0[a >>> 24] ^ T1[(a >>> 16) & 0xff] ^ T2[(a >>> 8) & 0xff] ^ T3[a & 0xff]
}

/**
 * The key schedule's T': τ then the linear transform L'
 * @param a
 */
function tPrime(a: number): number {
    const b: number = tau(a)
    return b ^ rotl(b, 13) ^ rotl(b, 23)
}

/**
 * SM4 under a key: the encryption or the decryption of blocks
 */
export class Sm4 {

    readonly #roundKeys: Int32Array

    /**
     * @param key 16 bytes
     * @param decrypt Whether the blocks are decrypted (the round keys in the reverse order)
     */
    constructor(key: Uint8Array, decrypt: boolean) {
        const view: DataView = new DataView(key.buffer, key.byteOffset, key.byteLength)
        let k0: number = view.getUint32(0) ^ FK[0], k1: number = view.getUint32(4) ^ FK[1], k2: number = view.getUint32(8) ^ FK[2], k3: number = view.getUint32(12) ^ FK[3]
        const roundKeys: Int32Array = new Int32Array(32)
        for (let i: number = 0; i < 32; i++) {
            const next: number = k0 ^ tPrime(k1 ^ k2 ^ k3 ^ CK[i])
            roundKeys[i] = next
            k0 = k1
            k1 = k2
            k2 = k3
            k3 = next
        }
        if (decrypt) roundKeys.reverse()
        this.#roundKeys = roundKeys
    }

    /**
     * Process a block of 16 bytes
     * @param input
     * @param inputOffset
     * @param output
     * @param outputOffset
     */
    public block(input: Uint8Array, inputOffset: number, output: Uint8Array, outputOffset: number): void {
        const rk: Int32Array = this.#roundKeys
        const word = (offset: number): number => (input[offset] << 24) | (input[offset + 1] << 16) | (input[offset + 2] << 8) | input[offset + 3]
        let x0: number = word(inputOffset), x1: number = word(inputOffset + 4), x2: number = word(inputOffset + 8), x3: number = word(inputOffset + 12)
        for (let i: number = 0; i < 32; i += 4) {
            x0 ^= t(x1 ^ x2 ^ x3 ^ rk[i])
            x1 ^= t(x2 ^ x3 ^ x0 ^ rk[i + 1])
            x2 ^= t(x3 ^ x0 ^ x1 ^ rk[i + 2])
            x3 ^= t(x0 ^ x1 ^ x2 ^ rk[i + 3])
        }
        //The output is the reverse of the last four words
        put(output, outputOffset, x3)
        put(output, outputOffset + 4, x2)
        put(output, outputOffset + 8, x1)
        put(output, outputOffset + 12, x0)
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
