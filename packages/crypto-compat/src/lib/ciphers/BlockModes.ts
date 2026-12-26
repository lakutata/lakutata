/**
 * The modes of a block cipher of 16-byte blocks (SM4, ARIA, Camellia in JavaScript, AES on the runtime's ECB), as
 * OpenSSL runs them under node:crypto: ECB and CBC with their padding (ossl_cipher_generic_block_update and _final of
 * providers/implementations/ciphers/ciphercommon.c of OpenSSL 3: a decryption with padding holds its last block back
 * until the end), and CFB (128-bit feedback), CFB1 and CFB8 (1-bit and 8-bit feedback, on each bit or byte), OFB and
 * CTR (a 128-bit counter) as streams (CRYPTO_cfb128_encrypt, CRYPTO_cfb128_1_encrypt, CRYPTO_cfb128_8_encrypt,
 * CRYPTO_ofb128_encrypt, CRYPTO_ctr128_encrypt; Apache License 2.0, see THIRD_PARTY_NOTICES.md)
 */
import {type CipherHandle, type CipherHandleOptions} from './CipherHandle.js'
import {cipherFailure, invalidIV, invalidKeyLength, invalidState, opensslError, UPDATE_FAILURE} from './CipherErrors.js'

/**
 * A mode
 */
export type BlockMode = 'ecb' | 'cbc' | 'cfb' | 'cfb1' | 'cfb8' | 'ofb' | 'ctr'

/**
 * A block cipher of 16-byte blocks under a key
 */
export interface BlockFunction {
    block(input: Uint8Array, inputOffset: number, output: Uint8Array, outputOffset: number): void
}

/**
 * The size of the blocks
 */
const BLOCK: number = 16

/**
 * A cipher in one of the modes
 */
export class BlockModeCipher implements CipherHandle {

    readonly #mode: BlockMode
    readonly #decrypt: boolean
    readonly #cipher: BlockFunction
    /**
     * The chaining value (CBC), the feedback register (CFB, OFB) or the counter (CTR)
     */
    readonly #register: Uint8Array = new Uint8Array(BLOCK)
    /**
     * The partial block (ECB, CBC) or the keystream (CTR)
     */
    readonly #buffer: Uint8Array = new Uint8Array(BLOCK)
    /**
     * The bytes of the partial block (ECB, CBC), or the position in the register or the keystream (the num of OpenSSL)
     */
    #used: number = 0
    #padding: boolean = true
    #open: boolean = true

    /**
     * @param options
     * @param mode
     * @param keyLength
     * @param cipher The block cipher, for an encryption or a decryption (the stream modes always encrypt the register)
     */
    constructor(options: CipherHandleOptions, mode: BlockMode, keyLength: number, cipher: (key: Uint8Array, decrypt: boolean) => BlockFunction) {
        if (mode === 'ecb' ? options.iv !== null : !options.iv || options.iv.length !== BLOCK) throw invalidIV()
        if (options.key.length !== keyLength) throw invalidKeyLength()
        this.#mode = mode
        this.#decrypt = options.decrypt
        this.#cipher = cipher(options.key, options.decrypt && (mode === 'ecb' || mode === 'cbc'))
        if (options.iv) this.#register.set(options.iv)
    }

    /**
     * Process whole blocks
     * @param input
     * @param inputOffset
     * @param length A multiple of the block size
     * @param output
     * @param outputOffset
     */
    #blocks(input: Uint8Array, inputOffset: number, length: number, output: Uint8Array, outputOffset: number): void {
        const register: Uint8Array = this.#register
        for (let offset: number = 0; offset < length; offset += BLOCK) {
            const from: number = inputOffset + offset
            const to: number = outputOffset + offset
            if (this.#mode === 'ecb') {
                this.#cipher.block(input, from, output, to)
            } else if (this.#decrypt) {
                //The ciphertext kept first: the output may be the input
                const ciphertext: Uint8Array = input.slice(from, from + BLOCK)
                this.#cipher.block(input, from, output, to)
                for (let i: number = 0; i < BLOCK; i++) output[to + i] ^= register[i]
                register.set(ciphertext)
            } else {
                for (let i: number = 0; i < BLOCK; i++) register[i] ^= input[from + i]
                this.#cipher.block(register, 0, output, to)
                register.set(output.subarray(to, to + BLOCK))
            }
        }
    }

    /**
     * The update of ECB and CBC (ossl_cipher_generic_block_update)
     * @param data
     */
    #blockUpdate(data: Uint8Array): Buffer {
        const buffer: Uint8Array = this.#buffer
        let offset: number = 0
        let remaining: number = data.length
        const output: Buffer = Buffer.alloc(this.#used + remaining + BLOCK)
        let written: number = 0
        let nextBlocks: number
        if (this.#used) {
            const taken: number = Math.min(BLOCK - this.#used, remaining)
            buffer.set(data.subarray(0, taken), this.#used)
            this.#used += taken
            offset += taken
            remaining -= taken
        }
        nextBlocks = remaining & ~(BLOCK - 1)
        //A decryption with padding holds a full block back when the input ends there
        if (this.#used === BLOCK && (!this.#decrypt || remaining > 0 || !this.#padding)) {
            this.#blocks(buffer, 0, BLOCK, output, 0)
            this.#used = 0
            written = BLOCK
        }
        if (nextBlocks > 0 && this.#decrypt && this.#padding && nextBlocks === remaining) nextBlocks -= BLOCK
        if (nextBlocks > 0) {
            this.#blocks(data, offset, nextBlocks, output, written)
            written += nextBlocks
            offset += nextBlocks
            remaining -= nextBlocks
        }
        if (remaining) {
            buffer.set(data.subarray(offset, offset + remaining), this.#used)
            this.#used += remaining
        }
        return output.subarray(0, written)
    }

    /**
     * The final of ECB and CBC (ossl_cipher_generic_block_final)
     */
    #blockFinal(): Buffer {
        const buffer: Uint8Array = this.#buffer
        if (!this.#decrypt) {
            if (this.#padding) {
                buffer.fill(BLOCK - this.#used, this.#used)
            } else if (this.#used === 0) {
                return Buffer.alloc(0)
            } else {
                throw wrongFinalBlockLength()
            }
            const output: Buffer = Buffer.alloc(BLOCK)
            this.#blocks(buffer, 0, BLOCK, output, 0)
            this.#used = 0
            return output
        }
        if (this.#used !== BLOCK) {
            if (this.#used === 0 && !this.#padding) return Buffer.alloc(0)
            throw wrongFinalBlockLength()
        }
        const output: Buffer = Buffer.alloc(BLOCK)
        this.#blocks(buffer, 0, BLOCK, output, 0)
        this.#used = 0
        if (!this.#padding) return output
        const pad: number = output[BLOCK - 1]
        if (pad === 0 || pad > BLOCK) throw badDecrypt()
        for (let i: number = BLOCK - pad; i < BLOCK; i++) if (output[i] !== pad) throw badDecrypt()
        return output.subarray(0, BLOCK - pad)
    }

    /**
     * The feedback of CFB1 and CFB8 (cfbr_encrypt_block of OpenSSL): the register encrypted, the input against its first
     * bits, then the register shifted left by these bits with the ciphertext appended
     * @param input The bits, the most significant first (a byte, or 0x80 or 0 for a bit)
     * @param bits 8 or 1
     */
    #feedback(input: number, bits: number): number {
        const register: Uint8Array = this.#register
        const previous: Uint8Array = this.#buffer
        previous.set(register)
        this.#cipher.block(register, 0, register, 0)
        const output: number = input ^ register[0]
        const ciphertext: number = this.#decrypt ? input : output
        if (bits === 8) {
            register.set(previous.subarray(1))
            register[15] = ciphertext
        } else {
            for (let n: number = 0; n < 15; n++) register[n] = ((previous[n] << 1) | (previous[n + 1] >> 7)) & 0xff
            register[15] = ((previous[15] << 1) | (ciphertext >> 7)) & 0xff
        }
        return output
    }

    /**
     * CFB1 and CFB8 (CRYPTO_cfb128_1_encrypt, CRYPTO_cfb128_8_encrypt): each byte, or each bit of each byte (the most
     * significant first)
     * @param data
     */
    #shiftUpdate(data: Uint8Array): Buffer {
        const output: Buffer = Buffer.alloc(data.length)
        for (let i: number = 0; i < data.length; i++) {
            if (this.#mode === 'cfb8') {
                output[i] = this.#feedback(data[i], 8)
                continue
            }
            let byte: number = 0
            for (let bit: number = 7; bit >= 0; bit--) byte |= (this.#feedback(data[i] & (1 << bit) ? 0x80 : 0, 1) & 0x80) >> (7 - bit)
            output[i] = byte
        }
        return output
    }

    /**
     * The stream modes: each byte against the register or the keystream, at the position of the num of OpenSSL
     * @param data
     */
    #streamUpdate(data: Uint8Array): Buffer {
        if (this.#mode === 'cfb1' || this.#mode === 'cfb8') return this.#shiftUpdate(data)
        const output: Buffer = Buffer.alloc(data.length)
        const register: Uint8Array = this.#register
        const keystream: Uint8Array = this.#buffer
        for (let i: number = 0; i < data.length; i++) {
            const n: number = this.#used
            //Whole blocks at once, at the start of a block
            if (n === 0 && data.length - i >= BLOCK) {
                this.#streamBlock(data, i, output)
                i += BLOCK - 1
                continue
            }
            if (this.#mode === 'ctr') {
                if (n === 0) {
                    this.#cipher.block(register, 0, keystream, 0)
                    for (let j: number = BLOCK - 1; j >= 0; j--) if (++register[j] & 0xff) break
                }
                output[i] = data[i] ^ keystream[n]
            } else {
                if (n === 0) this.#cipher.block(register, 0, register, 0)
                const input: number = data[i]
                output[i] = input ^ register[n]
                //CFB feeds the ciphertext back; OFB keeps its keystream
                if (this.#mode === 'cfb') register[n] = this.#decrypt ? input : output[i]
            }
            this.#used = (n + 1) % BLOCK
        }
        return output
    }

    /**
     * A whole block of a stream mode, at the start of a block of the register or the keystream
     * @param data
     * @param offset
     * @param output
     */
    #streamBlock(data: Uint8Array, offset: number, output: Uint8Array): void {
        const register: Uint8Array = this.#register
        if (this.#mode === 'ctr') {
            const keystream: Uint8Array = this.#buffer
            this.#cipher.block(register, 0, keystream, 0)
            for (let j: number = BLOCK - 1; j >= 0; j--) if (++register[j] & 0xff) break
            for (let j: number = 0; j < BLOCK; j++) output[offset + j] = data[offset + j] ^ keystream[j]
            return
        }
        this.#cipher.block(register, 0, register, 0)
        for (let j: number = 0; j < BLOCK; j++) {
            const input: number = data[offset + j]
            output[offset + j] = input ^ register[j]
            if (this.#mode === 'cfb') register[j] = this.#decrypt ? input : output[offset + j]
        }
    }

    public update(data: Uint8Array): Buffer {
        const block: boolean = this.#mode === 'ecb' || this.#mode === 'cbc'
        //After its end, node:crypto refuses the data (with a stale error of OpenSSL's queue when one is left there)
        if (!this.#open) throw cipherFailure(UPDATE_FAILURE)
        return block ? this.#blockUpdate(data) : this.#streamUpdate(data)
    }

    public final(): Buffer {
        if (!this.#open) throw invalidState()
        this.#open = false
        return this.#mode === 'ecb' || this.#mode === 'cbc' ? this.#blockFinal() : Buffer.alloc(0)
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

    public setAutoPadding(padding: boolean): boolean {
        if (!this.#open) return false
        this.#padding = padding
        return true
    }
}

/**
 * The error of OpenSSL for a padding which is not one
 */
function badDecrypt(): Error {
    return opensslError('ERR_OSSL_BAD_DECRYPT', 'error:1C800064:Provider routines::bad decrypt')
}

/**
 * The error of OpenSSL for a final block which is not whole
 */
function wrongFinalBlockLength(): Error {
    return opensslError('ERR_OSSL_WRONG_FINAL_BLOCK_LENGTH', 'error:1C80006B:Provider routines::wrong final block length')
}
