/**
 * The GCM mode is derived from crypto/modes/gcm128.c and providers/implementations/ciphers/ciphercommon_gcm.c of
 * OpenSSL (Apache License 2.0, see THIRD_PARTY_NOTICES.md)
 */
import {timingSafeEqual} from 'node:crypto'
import {type CipherHandle, type CipherHandleOptions} from './CipherHandle.js'
import {type BlockFunction} from './BlockModes.js'
import {AUTHENTICATION_FAILURE, cipherFailure, invalidAuthTag, invalidIV, invalidKeyLength, invalidState, UPDATE_FAILURE} from './CipherErrors.js'

/**
 * The longest IV of the provider of OpenSSL
 */
const MAX_IV: number = 128

/**
 * The longest message (2^36 - 32 bytes) and additional data (2^61 bytes) of GCM
 */
const MAX_MESSAGE: number = 2 ** 36 - 32
const MAX_AAD: number = 2 ** 61

/**
 * The tag lengths Node.js takes for GCM (NIST SP 800-38D: 4, 8, and 12 to 16 bytes)
 * @param length
 */
function validTagLength(length: number): boolean {
    return length === 4 || length === 8 || (length >= 12 && length <= 16)
}

/**
 * Whether the deprecation of the short tags of a decryption without an authTagLength was emitted: once in a process,
 * as Node.js emits it
 */
let shortTagWarned: boolean = false

/**
 * The reduction of the 8 bits a multiplication by x^8 shifts out of an element (its 4 words, the first the most
 * significant): the 16 high bits of the first word
 */
const REDUCTION: Uint32Array = Uint32Array.from({length: 256}, (_: unknown, low: number): number => {
    //The element of the low byte alone, multiplied by x eight times (a shift to the right, R = 0xe1 || 0^120 XORed in
    //for each bit shifted out)
    let value: bigint = BigInt(low)
    for (let i: number = 0; i < 8; i++) value = (value >> 1n) ^ (value & 1n ? 0xe1n << 120n : 0n)
    return Number(value >> 96n)
})

/**
 * GHASH under a hash key H: the multiplication of an element by H in GF(2^128), with a table of the products of H by
 * each byte (its bits the first 8 coefficients)
 */
class Ghash {

    readonly #table: Uint32Array = new Uint32Array(256 * 4)

    /**
     * @param h The hash key, 16 bytes
     */
    constructor(h: Uint8Array) {
        const table: Uint32Array = this.#table
        const view: DataView = new DataView(h.buffer, h.byteOffset, 16)
        //H for the coefficient x^0 (the bit 0x80), then H times x, x^2, ... for the lower bits
        let v0: number = view.getUint32(0), v1: number = view.getUint32(4), v2: number = view.getUint32(8), v3: number = view.getUint32(12)
        for (let bit: number = 0x80; bit; bit >>= 1) {
            table.set([v0, v1, v2, v3], bit * 4)
            const carry: number = v3 & 1
            v3 = ((v3 >>> 1) | (v2 << 31)) >>> 0
            v2 = ((v2 >>> 1) | (v1 << 31)) >>> 0
            v1 = ((v1 >>> 1) | (v0 << 31)) >>> 0
            v0 = ((v0 >>> 1) ^ (carry ? 0xe1000000 : 0)) >>> 0
        }
        for (let byte: number = 1; byte < 256; byte++) {
            const high: number = 1 << (31 - Math.clz32(byte))
            if (high === byte) continue
            for (let i: number = 0; i < 4; i++) table[byte * 4 + i] = table[high * 4 + i] ^ table[(byte ^ high) * 4 + i]
        }
    }

    /**
     * An element multiplied by H, in place: Horner's rule on its bytes from the last one (z times x^8, then the
     * product of the byte)
     * @param x 16 bytes
     */
    public multiply(x: Uint8Array): void {
        const table: Uint32Array = this.#table
        let index: number = x[15] * 4
        let z0: number = table[index], z1: number = table[index + 1], z2: number = table[index + 2], z3: number = table[index + 3]
        for (let i: number = 14; i >= 0; i--) {
            const low: number = z3 & 0xff
            z3 = (z3 >>> 8) | (z2 << 24)
            z2 = (z2 >>> 8) | (z1 << 24)
            z1 = (z1 >>> 8) | (z0 << 24)
            z0 = (z0 >>> 8) ^ REDUCTION[low]
            index = x[i] * 4
            z0 ^= table[index]
            z1 ^= table[index + 1]
            z2 ^= table[index + 2]
            z3 ^= table[index + 3]
        }
        put(x, 0, z0)
        put(x, 4, z1)
        put(x, 8, z2)
        put(x, 12, z3)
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

/**
 * The GCM mode of OpenSSL (crypto/modes/gcm128.c): the counter Yi (its last 32 bits counting, modulo 2^32), the
 * accumulator Xi of GHASH, the lengths, the partial blocks of the additional data (ares) and of the message (mres)
 */
class Gcm128 {

    readonly #cipher: BlockFunction

    readonly #ghash: Ghash

    readonly #yi: Uint8Array = new Uint8Array(16)

    readonly #xi: Uint8Array = new Uint8Array(16)

    readonly #ek0: Uint8Array = new Uint8Array(16)

    readonly #eki: Uint8Array = new Uint8Array(16)

    #aadLength: number = 0

    #messageLength: number = 0

    #ares: number = 0

    #mres: number = 0

    /**
     * CRYPTO_gcm128_init: the hash key H, the block of zeros encrypted
     * @param cipher The block cipher, encrypting
     */
    constructor(cipher: BlockFunction) {
        this.#cipher = cipher
        const h: Uint8Array = new Uint8Array(16)
        cipher.block(h, 0, h, 0)
        this.#ghash = new Ghash(h)
    }

    /**
     * CRYPTO_gcm128_setiv: the first counter block, from an IV of 12 bytes (IV || 0^31 || 1) or of GHASH of another
     * IV and its length in bits
     * @param iv
     */
    setiv(iv: Uint8Array): void {
        this.#aadLength = 0
        this.#messageLength = 0
        this.#ares = 0
        this.#mres = 0
        const yi: Uint8Array = this.#yi
        if (iv.length === 12) {
            yi.fill(0)
            yi.set(iv)
            yi[15] = 1
        } else {
            const xi: Uint8Array = this.#xi
            xi.fill(0)
            for (let offset: number = 0; offset < iv.length; offset += 16) {
                const end: number = Math.min(offset + 16, iv.length)
                for (let i: number = offset; i < end; i++) xi[i - offset] ^= iv[i]
                this.#ghash.multiply(xi)
            }
            const bits: number = iv.length * 8
            xi[12] ^= (bits >>> 24) & 0xff
            xi[13] ^= (bits >>> 16) & 0xff
            xi[14] ^= (bits >>> 8) & 0xff
            xi[15] ^= bits & 0xff
            this.#ghash.multiply(xi)
            yi.set(xi)
        }
        this.#xi.fill(0)
        this.#cipher.block(yi, 0, this.#ek0, 0)
        this.#increase()
    }

    /**
     * The counter of Yi increased, modulo 2^32
     */
    #increase(): void {
        const yi: Uint8Array = this.#yi
        for (let i: number = 15; i >= 12; i--) if (++yi[i] & 0xff) break
    }

    /**
     * CRYPTO_gcm128_aad: -2 once the message started, -1 for too much additional data
     * @param aad
     */
    aad(aad: Uint8Array): number {
        if (this.#messageLength) return -2
        if (this.#aadLength + aad.length > MAX_AAD) return -1
        this.#aadLength += aad.length
        const xi: Uint8Array = this.#xi
        let n: number = this.#ares
        for (const byte of aad) {
            xi[n] ^= byte
            n = (n + 1) % 16
            if (!n) this.#ghash.multiply(xi)
        }
        this.#ares = n
        return 0
    }

    /**
     * CRYPTO_gcm128_encrypt and CRYPTO_gcm128_decrypt: undefined for too long a message
     * @param input
     * @param decrypt
     */
    crypt(input: Uint8Array, decrypt: boolean): Buffer | undefined {
        if (this.#messageLength + input.length > MAX_MESSAGE) return undefined
        this.#messageLength += input.length
        const xi: Uint8Array = this.#xi
        //The first part of the message ends GHASH of the additional data
        if (this.#ares) {
            this.#ghash.multiply(xi)
            this.#ares = 0
        }
        const eki: Uint8Array = this.#eki
        const output: Buffer = Buffer.alloc(input.length)
        let n: number = this.#mres
        for (let i: number = 0; i < input.length; i++) {
            if (!n) {
                this.#cipher.block(this.#yi, 0, eki, 0)
                this.#increase()
            }
            const byte: number = input[i] ^ eki[n]
            output[i] = byte
            xi[n] ^= decrypt ? input[i] : byte
            n = (n + 1) % 16
            if (!n) this.#ghash.multiply(xi)
        }
        this.#mres = n
        return output
    }

    /**
     * CRYPTO_gcm128_tag: the tag of 16 bytes (the last partial block, the lengths in bits, then EK0)
     */
    tag(): Buffer {
        const xi: Uint8Array = this.#xi
        if (this.#mres || this.#ares) this.#ghash.multiply(xi)
        const lengths: DataView = new DataView(new ArrayBuffer(16))
        lengths.setBigUint64(0, BigInt(this.#aadLength) * 8n)
        lengths.setBigUint64(8, BigInt(this.#messageLength) * 8n)
        for (let i: number = 0; i < 16; i++) xi[i] ^= lengths.getUint8(i)
        this.#ghash.multiply(xi)
        for (let i: number = 0; i < 16; i++) xi[i] ^= this.#ek0[i]
        return Buffer.from(xi)
    }
}

/**
 * GCM (NIST SP 800-38D) of a block cipher of 16-byte blocks (ARIA) as node:crypto runs it on OpenSSL 3: the GCM mode of
 * OpenSSL ({@link Gcm128}), its provider (providers/implementations/ciphers/ciphercommon_gcm.c) and the CipherBase of
 * Node.js. An IV of 1 to 128 bytes; the additional data before the message; the message in any updates. An encryption
 * gives its tag of 16 bytes (or of its authTagLength); a decryption takes its tag before its end (4, 8, or 12 to 16
 * bytes, the length of its authTagLength when one is given), and its final throws when it does not match.
 */
export class GcmCipher implements CipherHandle {

    readonly #decrypt: boolean

    readonly #gcm: Gcm128

    readonly #iv: Uint8Array

    //The CipherBase of Node.js

    #open: boolean = true

    #tagLength: number

    #tag: Buffer | undefined

    //The provider of OpenSSL

    #ivSet: boolean = false

    #expectedTag: Uint8Array | undefined

    /**
     * @param options
     * @param keyLength The length of the key of the variant (16, 24, 32)
     * @param cipher The block cipher under a key, encrypting
     */
    constructor(options: CipherHandleOptions, keyLength: number, cipher: (key: Uint8Array) => BlockFunction) {
        //Checked as Node.js checks them: the IV, the tag length, then the key
        if (!options.iv || !options.iv.length || options.iv.length > MAX_IV) throw invalidIV()
        if (options.authTagLength !== -1 && !validTagLength(options.authTagLength)) throw invalidAuthTag(`Invalid authentication tag length: ${options.authTagLength}`)
        if (options.key.length !== keyLength) throw invalidKeyLength()
        this.#decrypt = options.decrypt
        this.#tagLength = options.authTagLength
        this.#iv = Uint8Array.from(options.iv)
        this.#gcm = new Gcm128(cipher(Uint8Array.from(options.key)))
    }

    /**
     * The IV given to the mode before its first data (gcm_cipher_internal)
     */
    #start(): void {
        if (this.#ivSet) return
        this.#gcm.setiv(this.#iv)
        this.#ivSet = true
    }

    public update(data: Uint8Array): Buffer {
        if (!this.#open) throw cipherFailure(UPDATE_FAILURE)
        //EVP_CipherUpdate takes no empty input to the provider
        if (!data.length) return Buffer.alloc(0)
        this.#start()
        const output: Buffer | undefined = this.#gcm.crypt(data, this.#decrypt)
        if (!output) throw cipherFailure(UPDATE_FAILURE)
        return output
    }

    public final(): Buffer {
        if (!this.#open) throw invalidState()
        this.#open = false
        this.#start()
        //A decryption without its tag, or with another one, is not authenticated
        if (this.#decrypt) {
            const expected: Uint8Array | undefined = this.#expectedTag
            const tag: Buffer = this.#gcm.tag()
            if (!expected || !timingSafeEqual(tag.subarray(0, expected.length), expected)) throw cipherFailure(AUTHENTICATION_FAILURE)
            return Buffer.alloc(0)
        }
        this.#tag = this.#gcm.tag().subarray(0, this.#tagLength === -1 ? 16 : this.#tagLength)
        return Buffer.alloc(0)
    }

    public setAAD(data: Uint8Array): boolean {
        if (!this.#open) return false
        if (!data.length) return true
        this.#start()
        return this.#gcm.aad(data) === 0
    }

    public getAuthTag(): Buffer | undefined {
        return this.#tag ? Buffer.from(this.#tag) : undefined
    }

    public setAuthTag(tag: Uint8Array): boolean {
        if (!this.#open || !this.#decrypt || this.#expectedTag) return false
        if (!((this.#tagLength === -1 || this.#tagLength === tag.length) && validTagLength(tag.length))) throw invalidAuthTag(`Invalid authentication tag length: ${tag.length}`)
        if (this.#tagLength === -1 && tag.length !== 16 && !shortTagWarned) {
            shortTagWarned = true
            process.emitWarning('Using AES-GCM authentication tags of less than 128 bits without specifying the authTagLength option when initializing decryption is deprecated.', 'DeprecationWarning', 'DEP0182')
        }
        this.#tagLength = tag.length
        this.#expectedTag = Uint8Array.from(tag)
        return true
    }

    public setAutoPadding(): boolean {
        return this.#open
    }
}
