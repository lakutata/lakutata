/**
 * AES-OCB (RFC 7253), as OpenSSL runs it behind node:crypto: the mode follows crypto/modes/ocb128.c of OpenSSL, its
 * buffering the OCB provider of providers/implementations/ciphers/cipher_aes_ocb.c (Apache License 2.0, see
 * THIRD_PARTY_NOTICES.md), its checks the CipherBase of Node.js. The AES blocks are those of the runtime's ECB.
 */
import {createCipheriv, createDecipheriv, timingSafeEqual, type Cipher, type Decipher} from 'node:crypto'
import {type CipherHandle, type CipherHandleOptions} from './CipherHandle.js'
import {AUTHENTICATION_FAILURE, cipherFailure, invalidAuthTag, invalidIV, invalidKeyLength, UPDATE_FAILURE, invalidState} from './CipherErrors.js'

/**
 * The size of the blocks
 */
const BLOCK: number = 16

/**
 * A block doubled in GF(2^128) (RFC 7253, 2)
 * @param block
 */
function doubled(block: Uint8Array): Uint8Array {
    const output: Uint8Array = new Uint8Array(BLOCK)
    for (let i: number = 0; i < BLOCK; i++) output[i] = ((block[i] << 1) | (i < BLOCK - 1 ? block[i + 1] >> 7 : 0)) & 0xff
    if (block[0] & 0x80) output[BLOCK - 1] ^= 0x87
    return output
}

/**
 * The number of trailing zero bits of a positive integer
 * @param value
 */
function trailingZeros(value: number): number {
    let count: number = 0
    while (!(value & 1)) {
        value >>>= 1
        count++
    }
    return count
}

/**
 * An AES of the runtime's ECB, encrypting or decrypting many blocks at once
 */
export class AesBlocks {

    readonly #cipher: Cipher | Decipher

    /**
     * @param key
     * @param decrypt
     */
    constructor(key: Uint8Array, decrypt: boolean) {
        const name: string = `aes-${key.length * 8}-ecb`
        this.#cipher = decrypt ? createDecipheriv(name, key, null) : createCipheriv(name, key, null)
        this.#cipher.setAutoPadding(false)
    }

    public run(blocks: Uint8Array): Buffer {
        return this.#cipher.update(blocks)
    }
}

/**
 * The OCB of OpenSSL (OCB128_CONTEXT): its keys, its offsets, its checksum and its sum, the blocks of the data and of
 * the additional data counted apart
 */
class Ocb128 {

    readonly #encrypt: AesBlocks
    readonly #decrypt: AesBlocks | undefined
    readonly #lStar: Uint8Array
    readonly #lDollar: Uint8Array
    readonly #l: Uint8Array[]
    #offset: Uint8Array = new Uint8Array(BLOCK)
    #checksum: Uint8Array = new Uint8Array(BLOCK)
    #aadOffset: Uint8Array = new Uint8Array(BLOCK)
    #sum: Uint8Array = new Uint8Array(BLOCK)
    #blocks: number = 0
    #aadBlocks: number = 0

    /**
     * @param key
     * @param decrypt
     */
    constructor(key: Uint8Array, decrypt: boolean) {
        this.#encrypt = new AesBlocks(key, false)
        this.#decrypt = decrypt ? new AesBlocks(key, true) : undefined
        this.#lStar = this.#encrypt.run(new Uint8Array(BLOCK))
        this.#lDollar = doubled(this.#lStar)
        this.#l = [doubled(this.#lDollar)]
    }

    /**
     * L_i, doubled from L_0 as far as needed
     * @param index
     */
    #lOf(index: number): Uint8Array {
        while (this.#l.length <= index) this.#l.push(doubled(this.#l[this.#l.length - 1]))
        return this.#l[index]
    }

    /**
     * The nonce, the session reset (CRYPTO_ocb128_setiv): false when OpenSSL refuses the lengths
     * @param iv
     * @param tagLength
     */
    public setiv(iv: Uint8Array, tagLength: number): boolean {
        if (iv.length > 15 || iv.length < 1 || tagLength > 16 || tagLength < 1) return false
        this.#offset = new Uint8Array(BLOCK)
        this.#checksum = new Uint8Array(BLOCK)
        this.#aadOffset = new Uint8Array(BLOCK)
        this.#sum = new Uint8Array(BLOCK)
        this.#blocks = 0
        this.#aadBlocks = 0
        const nonce: Uint8Array = new Uint8Array(BLOCK)
        nonce[0] = ((tagLength * 8) % 128) << 1
        nonce.set(iv, BLOCK - iv.length)
        nonce[15 - iv.length] |= 1
        const top: Uint8Array = Uint8Array.from(nonce)
        top[15] &= 0xc0
        const ktop: Buffer = this.#encrypt.run(top)
        const stretch: Uint8Array = new Uint8Array(24)
        stretch.set(ktop)
        for (let i: number = 0; i < 8; i++) stretch[16 + i] = ktop[i] ^ ktop[i + 1]
        const bottom: number = nonce[15] & 0x3f
        const byte: number = bottom >> 3
        const shift: number = bottom & 7
        for (let i: number = 0; i < BLOCK; i++) this.#offset[i] = ((stretch[byte + i] << shift) | (shift ? stretch[byte + i + 1] >> (8 - shift) : 0)) & 0xff
        return true
    }

    /**
     * Additional data (CRYPTO_ocb128_aad): its whole blocks, then a partial one when it ends there
     * @param data
     */
    public aad(data: Uint8Array): void {
        const whole: number = data.length - (data.length % BLOCK)
        if (whole) {
            const input: Uint8Array = new Uint8Array(whole)
            for (let at: number = 0; at < whole; at += BLOCK) {
                const offset: Uint8Array = this.#aadOffset
                const l: Uint8Array = this.#lOf(trailingZeros(++this.#aadBlocks))
                for (let i: number = 0; i < BLOCK; i++) {
                    offset[i] ^= l[i]
                    input[at + i] = data[at + i] ^ offset[i]
                }
            }
            const output: Buffer = this.#encrypt.run(input)
            for (let at: number = 0; at < whole; at += BLOCK) for (let i: number = 0; i < BLOCK; i++) this.#sum[i] ^= output[at + i]
        }
        const rest: number = data.length - whole
        if (!rest) return
        const input: Uint8Array = new Uint8Array(BLOCK)
        for (let i: number = 0; i < BLOCK; i++) this.#aadOffset[i] ^= this.#lStar[i]
        input.set(data.subarray(whole))
        input[rest] = 0x80
        for (let i: number = 0; i < BLOCK; i++) input[i] ^= this.#aadOffset[i]
        const output: Buffer = this.#encrypt.run(input)
        for (let i: number = 0; i < BLOCK; i++) this.#sum[i] ^= output[i]
    }

    /**
     * Encrypt or decrypt data (CRYPTO_ocb128_encrypt and _decrypt): its whole blocks, then a partial one when it ends
     * there
     * @param data
     * @param decrypt
     */
    public process(data: Uint8Array, decrypt: boolean): Buffer {
        const output: Buffer = Buffer.alloc(data.length)
        const whole: number = data.length - (data.length % BLOCK)
        if (whole) {
            const input: Uint8Array = new Uint8Array(whole)
            const offsets: Uint8Array = new Uint8Array(whole)
            for (let at: number = 0; at < whole; at += BLOCK) {
                const offset: Uint8Array = this.#offset
                const l: Uint8Array = this.#lOf(trailingZeros(++this.#blocks))
                for (let i: number = 0; i < BLOCK; i++) {
                    offset[i] ^= l[i]
                    offsets[at + i] = offset[i]
                    input[at + i] = data[at + i] ^ offset[i]
                }
            }
            const blocks: Buffer = (decrypt ? this.#decrypt! : this.#encrypt).run(input)
            for (let at: number = 0; at < whole; at++) output[at] = blocks[at] ^ offsets[at]
            const plaintext: Uint8Array = decrypt ? output : data
            for (let at: number = 0; at < whole; at += BLOCK) for (let i: number = 0; i < BLOCK; i++) this.#checksum[i] ^= plaintext[at + i]
        }
        const rest: number = data.length - whole
        if (!rest) return output
        for (let i: number = 0; i < BLOCK; i++) this.#offset[i] ^= this.#lStar[i]
        const pad: Buffer = this.#encrypt.run(this.#offset)
        for (let i: number = 0; i < rest; i++) output[whole + i] = data[whole + i] ^ pad[i]
        const plaintext: Uint8Array = decrypt ? output : data
        for (let i: number = 0; i < rest; i++) this.#checksum[i] ^= plaintext[whole + i]
        this.#checksum[rest] ^= 0x80
        return output
    }

    /**
     * The tag (ocb_finish of OpenSSL): the checksum, the offset and L_$ encrypted, then the sum of the additional data
     * @param length
     */
    public tag(length: number): Buffer {
        const input: Uint8Array = new Uint8Array(BLOCK)
        for (let i: number = 0; i < BLOCK; i++) input[i] = this.#checksum[i] ^ this.#offset[i] ^ this.#lDollar[i]
        const tag: Buffer = this.#encrypt.run(input)
        for (let i: number = 0; i < BLOCK; i++) tag[i] ^= this.#sum[i]
        return tag.subarray(0, length)
    }
}

/**
 * AES-OCB behind the CipherBase of Node.js: an IV of 1 to 15 bytes, the tag length required (16 at most); the data and
 * the additional data held by blocks of 16 bytes, their last partial blocks taken by the final; a decryption gives its
 * plaintext as it goes, and its final throws when the tag does not match
 */
export class AesOcb implements CipherHandle {

    readonly #decrypt: boolean
    readonly #tagLength: number
    readonly #iv: Uint8Array
    readonly #ocb: Ocb128

    //The CipherBase of Node.js

    #open: boolean = true
    #tagState: 'unknown' | 'known' | 'passed' = 'unknown'
    #expectedTag: Uint8Array | undefined
    #tag: Buffer | undefined

    //The provider of OpenSSL

    #ivState: 'buffered' | 'copied' | 'finished' = 'buffered'
    readonly #dataBuffer: Uint8Array = new Uint8Array(BLOCK)
    #dataBuffered: number = 0
    readonly #aadBuffer: Uint8Array = new Uint8Array(BLOCK)
    #aadBuffered: number = 0
    #providerTag: Uint8Array = new Uint8Array(BLOCK)

    /**
     * @param options
     * @param keyLength The length of the key of the variant (16, 24, 32)
     */
    constructor(options: CipherHandleOptions, keyLength: number) {
        //Checked as Node.js checks them: the IV, its length, the tag length, then the key
        if (!options.iv || options.iv.length > 15) throw invalidIV()
        if (options.authTagLength === -1) throw invalidAuthTag(`authTagLength required for ${options.name}`)
        if (options.authTagLength > 16) throw invalidAuthTag(`Invalid authentication tag length: ${options.authTagLength}`)
        if (options.key.length !== keyLength) throw invalidKeyLength()
        this.#decrypt = options.decrypt
        this.#tagLength = options.authTagLength
        this.#iv = Uint8Array.from(options.iv)
        this.#ocb = new Ocb128(Uint8Array.from(options.key), options.decrypt)
    }

    /**
     * The IV set when the first data comes (update_iv of the provider): false when OpenSSL refuses it
     */
    #updateIv(): boolean {
        if (this.#ivState === 'finished') return false
        if (this.#ivState === 'buffered') {
            if (!this.#ocb.setiv(this.#iv, this.#tagLength)) return false
            this.#ivState = 'copied'
        }
        return true
    }

    /**
     * Data or additional data by blocks (aes_ocb_block_update_internal): a partial block held, the whole ones processed
     * @param data
     * @param aad
     */
    #blockUpdate(data: Uint8Array, aad: boolean): Buffer {
        const buffer: Uint8Array = aad ? this.#aadBuffer : this.#dataBuffer
        let buffered: number = aad ? this.#aadBuffered : this.#dataBuffered
        const process = (bytes: Uint8Array): Buffer => {
            if (aad) {
                this.#ocb.aad(bytes)
                return Buffer.alloc(0)
            }
            return this.#ocb.process(bytes, this.#decrypt)
        }
        const outputs: Buffer[] = []
        let offset: number = 0
        if (buffered) {
            const taken: number = Math.min(BLOCK - buffered, data.length)
            buffer.set(data.subarray(0, taken), buffered)
            buffered += taken
            offset = taken
            if (buffered === BLOCK) {
                outputs.push(process(Uint8Array.from(buffer)))
                buffered = 0
            }
        }
        const whole: number = (data.length - offset) - ((data.length - offset) % BLOCK)
        if (whole) {
            outputs.push(process(data.subarray(offset, offset + whole)))
            offset += whole
        }
        if (offset < data.length) {
            buffer.set(data.subarray(offset), buffered)
            buffered += data.length - offset
        }
        if (aad) this.#aadBuffered = buffered
        else this.#dataBuffered = buffered
        return Buffer.concat(outputs)
    }

    /**
     * The tag given to OpenSSL (MaybePassAuthTagToOpenSSL of Node.js)
     */
    #passTag(): void {
        if (this.#tagState !== 'known') return
        this.#providerTag = this.#expectedTag!
        this.#tagState = 'passed'
    }

    public update(data: Uint8Array): Buffer {
        if (!this.#open) throw cipherFailure(UPDATE_FAILURE)
        if (this.#decrypt) this.#passTag()
        if (!this.#updateIv()) throw cipherFailure(UPDATE_FAILURE)
        return data.length ? this.#blockUpdate(data, false) : Buffer.alloc(0)
    }

    public final(): Buffer {
        if (!this.#open) throw invalidState()
        this.#open = false
        if (this.#decrypt) this.#passTag()
        if (!this.#updateIv()) throw cipherFailure(AUTHENTICATION_FAILURE)
        const output: Buffer = this.#dataBuffered ? this.#ocb.process(this.#dataBuffer.subarray(0, this.#dataBuffered), this.#decrypt) : Buffer.alloc(0)
        if (this.#aadBuffered) this.#ocb.aad(this.#aadBuffer.subarray(0, this.#aadBuffered))
        this.#dataBuffered = 0
        this.#aadBuffered = 0
        const tag: Buffer = this.#ocb.tag(this.#tagLength)
        this.#ivState = 'finished'
        if (this.#decrypt) {
            if (!this.#tagLength || !timingSafeEqual(tag, Buffer.from(this.#providerTag.subarray(0, this.#tagLength)))) throw cipherFailure(AUTHENTICATION_FAILURE)
        } else {
            this.#tag = tag
        }
        return output
    }

    public setAAD(data: Uint8Array): boolean {
        if (!this.#open || !this.#updateIv()) return false
        if (data.length) this.#blockUpdate(data, true)
        return true
    }

    public getAuthTag(): Buffer | undefined {
        return this.#tag && this.#tagLength ? Buffer.from(this.#tag) : undefined
    }

    public setAuthTag(tag: Uint8Array): boolean {
        if (!this.#open || !this.#decrypt || this.#tagState !== 'unknown') return false
        if (tag.length !== this.#tagLength) throw invalidAuthTag(`Invalid authentication tag length: ${tag.length}`)
        this.#expectedTag = Uint8Array.from(tag)
        this.#tagState = 'known'
        return true
    }

    public setAutoPadding(): boolean {
        return this.#open
    }
}
