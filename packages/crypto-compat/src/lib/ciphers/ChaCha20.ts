import {__TESTS} from '../../vendor/noble-ciphers/chacha.js'
import {poly1305} from '../../vendor/noble-ciphers/_poly1305.js'
import {timingSafeEqual} from 'node:crypto'
import {type CipherHandle, type CipherHandleOptions} from './CipherHandle.js'
import {AUTHENTICATION_FAILURE, cipherFailure, invalidAuthTag, invalidIV, invalidKeyLength, invalidState, UPDATE_FAILURE} from './CipherErrors.js'

/**
 * The block function of ChaCha20 (RFC 8439 §2.3), the one of @noble/ciphers (its unrolled core)
 */
const chachaCore = __TESTS.chachaCore

/**
 * The constant words of the state ("expand 32-byte k")
 */
const SIGMA: Uint32Array = Uint32Array.of(0x61707865, 0x3320646e, 0x79622d32, 0x6b206574)

/**
 * Whether the host is little-endian (the arm64 and x64 ones are)
 */
const LITTLE_ENDIAN: boolean = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1

/**
 * The 32-bit little-endian words of bytes
 * @param bytes
 */
function wordsOf(bytes: Uint8Array): Uint32Array {
    const view: DataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const words: Uint32Array = new Uint32Array(bytes.byteLength / 4)
    for (let index: number = 0; index < words.length; index++) words[index] = view.getUint32(index * 4, true)
    return words
}

/**
 * The key stream of ChaCha20, as OpenSSL runs it: a 32-bit block counter whose overflow carries into the first word of
 * the nonce (providers/implementations/ciphers/cipher_chacha20_hw.c), the stream going on across the calls
 */
export class ChaChaStream {

    readonly #key: Uint32Array

    readonly #nonce: Uint32Array

    #counter: number

    readonly #words: Uint32Array = new Uint32Array(16)

    readonly #block: Uint8Array = new Uint8Array(64)

    /**
     * The words of the block, written at once on a little-endian host (the words are little-endian)
     */
    readonly #blockWords: Uint32Array | undefined = LITTLE_ENDIAN ? new Uint32Array(this.#block.buffer) : undefined

    readonly #view: DataView = new DataView(this.#block.buffer)

    /**
     * The bytes of the current block used, 64 when the next one is needed
     */
    #used: number = 64

    /**
     * @param key 32 bytes
     * @param counter The first block counter
     * @param nonce 12 bytes
     */
    constructor(key: Uint8Array, counter: number, nonce: Uint8Array) {
        this.#key = wordsOf(key)
        this.#nonce = wordsOf(nonce)
        this.#counter = counter >>> 0
    }

    /**
     * The next block of the stream
     */
    #next(): void {
        chachaCore(SIGMA, this.#key, this.#nonce, this.#words, this.#counter)
        if (this.#blockWords) {
            this.#blockWords.set(this.#words)
        } else {
            for (let index: number = 0; index < 16; index++) this.#view.setUint32(index * 4, this.#words[index], true)
        }
        this.#counter = (this.#counter + 1) >>> 0
        if (this.#counter === 0) this.#nonce[0] = (this.#nonce[0] + 1) >>> 0
        this.#used = 0
    }

    /**
     * The data xored with the next bytes of the stream
     * @param data
     */
    public xor(data: Uint8Array): Buffer {
        const output: Buffer = Buffer.allocUnsafe(data.length)
        const block: Uint8Array = this.#block
        let index: number = 0
        //The rest of the current block, the full blocks, the start of the next one
        for (; this.#used < 64 && index < data.length; index++) output[index] = data[index] ^ block[this.#used++]
        while (data.length - index >= 64) {
            this.#next()
            for (let offset: number = 0; offset < 64; offset++) output[index + offset] = data[index + offset] ^ block[offset]
            index += 64
            this.#used = 64
        }
        if (index < data.length) {
            this.#next()
            for (; index < data.length; index++) output[index] = data[index] ^ block[this.#used++]
        }
        return output
    }
}

/**
 * Zero bytes, padding the input of Poly1305 to its blocks
 */
const ZEROS: Uint8Array = new Uint8Array(16)

/**
 * ChaCha20-Poly1305 (RFC 8439), as OpenSSL 3.5.10 runs it behind node:crypto: its output given by each update, the
 * additional data taken before the text (padded when the text starts, as OpenSSL pads it), the tag of 1 to 16 bytes
 * (16 by default)
 */
export class ChaCha20Poly1305 implements CipherHandle {

    readonly #decrypt: boolean

    readonly #key: Uint8Array

    readonly #nonce: Uint8Array

    readonly #tagLength: number

    #open: boolean = true

    #stream: ChaChaStream | undefined

    #mac: ReturnType<typeof poly1305.create> | undefined

    #aadLength: number = 0

    #textLength: number = 0

    /**
     * Whether additional data was given since the text (or from the start): padded before the text
     */
    #aadPending: boolean = false

    #expectedTag: Uint8Array | undefined

    #tag: Buffer | undefined

    /**
     * @param options
     */
    constructor(options: CipherHandleOptions) {
        //Checked as Node.js checks them: the IV, the tag length, then the key
        if (!options.iv || options.iv.length !== 12) throw invalidIV()
        const tagLength: number = options.authTagLength === -1 ? 16 : options.authTagLength
        if (tagLength < 1 || tagLength > 16) throw invalidAuthTag(`Invalid authentication tag length: ${tagLength}`)
        if (options.key.length !== 32) throw invalidKeyLength()
        this.#decrypt = options.decrypt
        this.#key = Uint8Array.from(options.key)
        this.#nonce = Uint8Array.from(options.iv)
        this.#tagLength = tagLength
    }

    /**
     * The key of Poly1305 (the first block of the stream) and the stream of the text (from the second block), at the
     * first operation
     */
    #start(): ReturnType<typeof poly1305.create> {
        if (!this.#mac) {
            const first: ChaChaStream = new ChaChaStream(this.#key, 0, this.#nonce)
            this.#mac = poly1305.create(first.xor(new Uint8Array(32)))
            this.#stream = new ChaChaStream(this.#key, 1, this.#nonce)
        }
        return this.#mac
    }

    /**
     * Pad the additional data given before the text
     * @param mac
     */
    #padAAD(mac: ReturnType<typeof poly1305.create>): void {
        if (!this.#aadPending) return
        const remainder: number = this.#aadLength % 16
        if (remainder) mac.update(ZEROS.subarray(0, 16 - remainder))
        this.#aadPending = false
    }

    public update(data: Uint8Array): Buffer {
        if (!this.#open) throw cipherFailure(UPDATE_FAILURE)
        if (!data.length) return Buffer.alloc(0)
        const mac: ReturnType<typeof poly1305.create> = this.#start()
        this.#padAAD(mac)
        const output: Buffer = this.#stream!.xor(data)
        mac.update(this.#decrypt ? data : output)
        this.#textLength += data.length
        return output
    }

    public final(): Buffer {
        if (!this.#open) throw invalidState()
        this.#open = false
        const mac: ReturnType<typeof poly1305.create> = this.#start()
        this.#padAAD(mac)
        const remainder: number = this.#textLength % 16
        if (remainder) mac.update(ZEROS.subarray(0, 16 - remainder))
        const lengths: Buffer = Buffer.alloc(16)
        lengths.writeBigUInt64LE(BigInt(this.#aadLength), 0)
        lengths.writeBigUInt64LE(BigInt(this.#textLength), 8)
        mac.update(lengths)
        const tag: Uint8Array = mac.digest().subarray(0, this.#tagLength)
        if (this.#decrypt) {
            if (!this.#expectedTag || !timingSafeEqual(tag, this.#expectedTag)) throw cipherFailure(AUTHENTICATION_FAILURE)
        } else {
            this.#tag = Buffer.from(tag)
        }
        return Buffer.alloc(0)
    }

    public setAAD(data: Uint8Array): boolean {
        if (!this.#open) return false
        if (!data.length) return true
        //Not after the text
        if (this.#textLength) return false
        this.#start().update(data)
        this.#aadLength += data.length
        this.#aadPending = true
        return true
    }

    public getAuthTag(): Buffer | undefined {
        return this.#tag ? Buffer.from(this.#tag) : undefined
    }

    public setAuthTag(tag: Uint8Array): boolean {
        if (!this.#open || !this.#decrypt || this.#expectedTag) return false
        if (tag.length !== this.#tagLength) throw invalidAuthTag(`Invalid authentication tag length: ${tag.length}`)
        this.#expectedTag = Uint8Array.from(tag)
        return true
    }

    public setAutoPadding(): boolean {
        return this.#open
    }
}

/**
 * ChaCha20 as OpenSSL names it: a 16-byte IV holding the 32-bit little-endian block counter then the 96-bit nonce, no
 * authentication
 */
export class ChaCha20 implements CipherHandle {

    readonly #stream: ChaChaStream

    #open: boolean = true

    /**
     * @param options
     */
    constructor(options: CipherHandleOptions) {
        if (!options.iv || options.iv.length !== 16) throw invalidIV()
        if (options.key.length !== 32) throw invalidKeyLength()
        const iv: Buffer = Buffer.from(options.iv.buffer, options.iv.byteOffset, options.iv.byteLength)
        this.#stream = new ChaChaStream(options.key, iv.readUInt32LE(0), iv.subarray(4))
    }

    public update(data: Uint8Array): Buffer {
        if (!this.#open) throw cipherFailure(UPDATE_FAILURE)
        return this.#stream.xor(data)
    }

    public final(): Buffer {
        if (!this.#open) throw invalidState()
        this.#open = false
        return Buffer.alloc(0)
    }

    public setAAD(): boolean {
        return false
    }

    public getAuthTag(): Buffer | undefined {
        return undefined
    }

    public setAuthTag(): boolean {
        return false
    }

    public setAutoPadding(): boolean {
        return this.#open
    }
}
