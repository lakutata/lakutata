/**
 * AES-XTS (IEEE Std 1619), as OpenSSL runs it behind node:crypto: the mode follows CRYPTO_xts128_encrypt of
 * crypto/modes/xts128.c of OpenSSL, the checks the XTS provider of providers/implementations/ciphers/cipher_aes_xts.c
 * (Apache License 2.0, see THIRD_PARTY_NOTICES.md). The AES blocks are those of the runtime's ECB.
 */
import {timingSafeEqual} from 'node:crypto'
import {type CipherHandle, type CipherHandleOptions} from './CipherHandle.js'
import {cipherFailure, FINAL_FAILURE, invalidIV, invalidKeyLength, invalidState, opensslError, UPDATE_FAILURE} from './CipherErrors.js'
import {AesBlocks} from './AesOcb.js'

/**
 * The size of the blocks
 */
const BLOCK: number = 16

/**
 * The largest data unit: 2^20 blocks (IEEE Std 1619-2018)
 */
const MAX_UNIT: number = (1 << 20) * BLOCK

/**
 * A tweak multiplied by alpha in GF(2^128), little endian
 * @param tweak
 */
function nextTweak(tweak: Uint8Array): void {
    const carry: number = tweak[15] >> 7
    for (let i: number = 15; i > 0; i--) tweak[i] = ((tweak[i] << 1) | (tweak[i - 1] >> 7)) & 0xff
    tweak[0] = ((tweak[0] << 1) & 0xff) ^ (carry ? 0x87 : 0)
}

/**
 * AES-XTS behind the CipherBase of Node.js from 24.24: a key of two AES keys (an encryption refuses two equal halves),
 * an IV of 16 bytes (the tweak of the data unit); a single update (a failed one does not count), a data unit of 16 bytes
 * to 2^20 blocks, its last partial block by ciphertext stealing; the final gives nothing, and fails without the update
 */
export class AesXts implements CipherHandle {

    readonly #decrypt: boolean
    readonly #data: AesBlocks
    readonly #tweakCipher: AesBlocks
    readonly #iv: Uint8Array
    #open: boolean = true
    #updated: boolean = false

    /**
     * @param options
     * @param keyLength The length of the key of the variant (32, 64)
     */
    constructor(options: CipherHandleOptions, keyLength: number) {
        if (!options.iv || options.iv.length !== BLOCK) throw invalidIV()
        if (options.key.length !== keyLength) throw invalidKeyLength()
        const half: number = keyLength / 2
        const key1: Uint8Array = options.key.subarray(0, half)
        const key2: Uint8Array = options.key.subarray(half)
        if (!options.decrypt && timingSafeEqual(key1, key2)) throw opensslError('ERR_OSSL_XTS_DUPLICATED_KEYS', 'error:1C800095:Provider routines::xts duplicated keys')
        this.#decrypt = options.decrypt
        this.#data = new AesBlocks(Uint8Array.from(key1), options.decrypt)
        this.#tweakCipher = new AesBlocks(Uint8Array.from(key2), false)
        this.#iv = Uint8Array.from(options.iv)
    }

    /**
     * Blocks under their tweaks: each one masked, its AES, masked again
     * @param input
     * @param tweaks
     */
    #blocks(input: Uint8Array, tweaks: Uint8Array): Buffer {
        const masked: Uint8Array = new Uint8Array(input.length)
        for (let i: number = 0; i < input.length; i++) masked[i] = input[i] ^ tweaks[i]
        const output: Buffer = this.#data.run(masked)
        for (let i: number = 0; i < output.length; i++) output[i] ^= tweaks[i]
        return output
    }

    /**
     * A data unit (CRYPTO_xts128_encrypt)
     * @param data
     */
    #unit(data: Uint8Array): Buffer {
        const tweak: Uint8Array = Uint8Array.from(this.#tweakCipher.run(this.#iv))
        const rest: number = data.length % BLOCK
        //A decryption with a partial block keeps the last whole block for the stealing
        const whole: number = data.length - rest - (this.#decrypt && rest ? BLOCK : 0)
        const tweaks: Uint8Array = new Uint8Array(whole)
        for (let at: number = 0; at < whole; at += BLOCK) {
            tweaks.set(tweak, at)
            nextTweak(tweak)
        }
        const output: Buffer = Buffer.alloc(data.length)
        output.set(this.#blocks(data.subarray(0, whole), tweaks))
        if (!rest) return output
        const tail: number = data.length - rest
        if (!this.#decrypt) {
            //The last whole block's output gives the stolen bytes; the partial block with the rest of it, under the next
            //tweak, takes its place
            const last: Uint8Array = Uint8Array.from(output.subarray(whole - BLOCK, whole))
            const block: Uint8Array = Uint8Array.from(last)
            block.set(data.subarray(tail))
            output.set(last.subarray(0, rest), tail)
            output.set(this.#blocks(block, tweak), whole - BLOCK)
            return output
        }
        //The last whole block under the next tweak, then the stolen block under this one
        const current: Uint8Array = Uint8Array.from(tweak)
        nextTweak(tweak)
        const scratch: Uint8Array = Uint8Array.from(this.#blocks(data.subarray(whole, whole + BLOCK), tweak))
        const block: Uint8Array = Uint8Array.from(scratch)
        block.set(data.subarray(tail))
        output.set(scratch.subarray(0, rest), tail)
        output.set(this.#blocks(block, current), whole)
        return output
    }

    public update(data: Uint8Array): Buffer {
        if (!this.#open || this.#updated || data.length < BLOCK || data.length > MAX_UNIT) throw cipherFailure(UPDATE_FAILURE)
        const output: Buffer = this.#unit(data)
        this.#updated = true
        return output
    }

    public final(): Buffer {
        if (!this.#open) throw invalidState()
        this.#open = false
        if (!this.#updated) throw cipherFailure(FINAL_FAILURE)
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
