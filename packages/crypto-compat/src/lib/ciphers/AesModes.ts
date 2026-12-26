/**
 * The CCM mode is derived from crypto/modes/ccm128.c and providers/implementations/ciphers/ciphercommon_ccm.c of
 * OpenSSL (Apache License 2.0, see THIRD_PARTY_NOTICES.md)
 */
import {createCipheriv, createDecipheriv, timingSafeEqual, type Cipher, type Decipher} from 'node:crypto'
import {type CipherHandle, type CipherHandleOptions} from './CipherHandle.js'
import {type BlockFunction} from './BlockModes.js'
import {
    AUTHENTICATION_FAILURE,
    cipherFailure,
    FINAL_FAILURE,
    invalidAuthTag,
    invalidIV,
    invalidKeyLength,
    invalidMessageLength,
    invalidState,
    missingArgs,
    opensslError,
    UPDATE_FAILURE
} from './CipherErrors.js'

/**
 * The name of the AES of a key, for the native modes the ones here are built on (ECB, CBC, CTR: every runtime has them,
 * in constant time)
 * @param key
 */
function aes(key: Uint8Array): string {
    return `aes-${key.length * 8}`
}

/**
 * AES on the runtime's ECB, one block at a time: the block function of the modes OpenSSL has and some runtimes lack
 * (CFB1, CFB8, CFB with a 192-bit key)
 */
export class NativeAesBlock {

    readonly #cipher: Cipher

    /**
     * @param key
     */
    constructor(key: Uint8Array) {
        this.#cipher = createCipheriv(`${aes(key)}-ecb`, key, null)
        this.#cipher.setAutoPadding(false)
    }

    public block(input: Uint8Array, inputOffset: number, output: Uint8Array, outputOffset: number): void {
        output.set(this.#cipher.update(input.subarray(inputOffset, inputOffset + 16)), outputOffset)
    }
}

/**
 * The output of a native cipher of AES, without padding
 * @param cipher
 * @param data
 */
function run(cipher: Cipher | Decipher, data: Uint8Array): Buffer {
    cipher.setAutoPadding(false)
    return Buffer.concat([cipher.update(data), cipher.final()])
}

/**
 * The largest message of AES-CCM by its IV length, as Node.js limits it: min(INT_MAX, 2^(8 × (15 - ivLength)) - 1)
 * @param ivLength
 */
function ccmMaxMessage(ivLength: number): number {
    if (ivLength === 13) return 65535
    if (ivLength === 12) return 16777215
    return 2147483647
}

/**
 * The blocks of a cipher the CCM mode is built on: a block encrypted, the last block of a CBC from an IV (the CBC-MAC),
 * whole blocks XORed with the key stream of a counter (CTR)
 */
export interface CcmBlocks {
    encrypt(block: Uint8Array): Buffer

    cbcMac(iv: Uint8Array, data: Uint8Array): Buffer

    ctr(counter: Uint8Array, data: Uint8Array): Buffer
}

/**
 * The blocks of the native AES: ECB for one block, CBC and CTR for the whole blocks of a message (every runtime has
 * them, in constant time)
 */
export class NativeAesCcmBlocks implements CcmBlocks {

    readonly #key: Uint8Array

    readonly #ecb: Cipher

    /**
     * @param key
     */
    constructor(key: Uint8Array) {
        this.#key = key
        this.#ecb = createCipheriv(`${aes(key)}-ecb`, key, null)
        this.#ecb.setAutoPadding(false)
    }

    public encrypt(block: Uint8Array): Buffer {
        return this.#ecb.update(block)
    }

    public cbcMac(iv: Uint8Array, data: Uint8Array): Buffer {
        const cbc: Buffer = run(createCipheriv(`${aes(this.#key)}-cbc`, this.#key, iv), data)
        return Buffer.from(cbc.subarray(cbc.length - 16))
    }

    public ctr(counter: Uint8Array, data: Uint8Array): Buffer {
        return run(createCipheriv(`${aes(this.#key)}-ctr`, this.#key, counter), data)
    }
}

/**
 * The blocks of a block cipher of the package (ARIA), one at a time
 */
export class FunctionCcmBlocks implements CcmBlocks {

    readonly #cipher: BlockFunction

    /**
     * @param cipher The block cipher, encrypting
     */
    constructor(cipher: BlockFunction) {
        this.#cipher = cipher
    }

    public encrypt(block: Uint8Array): Buffer {
        const output: Buffer = Buffer.alloc(16)
        this.#cipher.block(block, 0, output, 0)
        return output
    }

    public cbcMac(iv: Uint8Array, data: Uint8Array): Buffer {
        const mac: Buffer = Buffer.from(iv)
        for (let offset: number = 0; offset < data.length; offset += 16) {
            for (let i: number = 0; i < 16; i++) mac[i] ^= data[offset + i]
            this.#cipher.block(mac, 0, mac, 0)
        }
        return mac
    }

    public ctr(counter: Uint8Array, data: Uint8Array): Buffer {
        const block: Buffer = Buffer.from(counter)
        const stream: Buffer = Buffer.alloc(16)
        const output: Buffer = Buffer.alloc(data.length)
        for (let offset: number = 0; offset < data.length; offset += 16) {
            this.#cipher.block(block, 0, stream, 0)
            for (let i: number = 0; i < 16; i++) output[offset + i] = data[offset + i] ^ stream[i]
            for (let j: number = 15; j >= 0; j--) if (++block[j] & 0xff) break
        }
        return output
    }
}

/**
 * The CCM mode of OpenSSL (crypto/modes/ccm128.c): its two registers, the nonce (the flags, the nonce, the length or
 * the counter) and the CBC-MAC, changed as OpenSSL changes them, so that every sequence of calls gives what OpenSSL
 * gives. The blocks are those of the cipher ({@link CcmBlocks}).
 */
class Ccm128 {

    readonly nonce: Buffer = Buffer.alloc(16)

    cmac: Buffer = Buffer.alloc(16)

    readonly #blocks: CcmBlocks

    /**
     * @param blocks
     * @param m The tag length
     * @param l The length of the length field (15 - nonce length)
     */
    constructor(blocks: CcmBlocks, m: number, l: number) {
        this.#blocks = blocks
        this.nonce[0] = ((l - 1) & 7) | ((((m - 2) / 2) & 7) << 3)
    }

    /**
     * A block encrypted
     * @param block
     */
    #block(block: Uint8Array): Buffer {
        return this.#blocks.encrypt(block)
    }

    /**
     * CRYPTO_ccm128_setiv: the nonce and the message length in the nonce register
     * @param nonce
     * @param length
     */
    setiv(nonce: Uint8Array, length: number): number {
        const L: number = this.nonce[0] & 7
        if (nonce.length < 14 - L) return -1
        if (L >= 3) {
            this.nonce.writeUInt32BE(Math.floor(length / 2 ** 32) >>> 0, 8)
        } else {
            this.nonce.fill(0, 8, 12)
        }
        this.nonce.writeUInt32BE(length >>> 0, 12)
        this.nonce[0] &= ~0x40
        this.nonce.set(nonce.subarray(0, 14 - L), 1)
        return 0
    }

    /**
     * CRYPTO_ccm128_aad: the additional data in the CBC-MAC, from the first block (B0, its Adata flag set)
     * @param aad
     */
    aad(aad: Uint8Array): void {
        if (!aad.length) return
        this.nonce[0] |= 0x40
        this.cmac = this.#block(this.nonce)
        let i: number
        if (aad.length < 0x10000 - 0x100) {
            this.cmac[0] ^= (aad.length >>> 8) & 0xff
            this.cmac[1] ^= aad.length & 0xff
            i = 2
        } else {
            this.cmac[0] ^= 0xff
            this.cmac[1] ^= 0xfe
            this.cmac[2] ^= (aad.length >>> 24) & 0xff
            this.cmac[3] ^= (aad.length >>> 16) & 0xff
            this.cmac[4] ^= (aad.length >>> 8) & 0xff
            this.cmac[5] ^= aad.length & 0xff
            i = 6
        }
        let offset: number = 0
        do {
            for (; i < 16 && offset < aad.length; ++i, ++offset) this.cmac[i] ^= aad[offset]
            this.cmac = this.#block(this.cmac)
            i = 0
        } while (offset < aad.length)
    }

    /**
     * The length the nonce register holds, the register turned into the counter block A_1, as both
     * CRYPTO_ccm128_encrypt and CRYPTO_ccm128_decrypt do first
     */
    #start(): { flags0: number, L: number, length: number } {
        const flags0: number = this.nonce[0]
        if (!(flags0 & 0x40)) this.cmac = this.#block(this.nonce)
        const L: number = flags0 & 7
        this.nonce[0] = L
        let length: number = 0
        for (let i: number = 15 - L; i < 16; ++i) {
            length = length * 256 + this.nonce[i]
            this.nonce[i] = 0
        }
        this.nonce[15] = 1
        return {flags0: flags0, L: L, length: length}
    }

    /**
     * The counter block increased by blocks (ctr64_inc: the last 8 bytes, big-endian)
     * @param blocks
     */
    #increase(blocks: number): void {
        this.nonce.writeBigUInt64BE((this.nonce.readBigUInt64BE(8) + BigInt(blocks)) & 0xffffffffffffffffn, 8)
    }

    /**
     * The end of a message: the CBC-MAC encrypted by A_0, the flags back
     * @param flags0
     * @param L
     */
    #end(flags0: number, L: number): void {
        for (let i: number = 15 - L; i < 16; ++i) this.nonce[i] = 0
        const s0: Buffer = this.#block(this.nonce)
        for (let i: number = 0; i < 16; i++) this.cmac[i] ^= s0[i]
        this.nonce[0] = flags0
    }

    /**
     * The CBC-MAC of full blocks, from the current one (a CBC whose IV is the CBC-MAC)
     * @param data
     */
    #mac(data: Uint8Array): void {
        this.cmac = this.#blocks.cbcMac(this.cmac, data)
    }

    /**
     * The full blocks xored with the key stream from the counter block (a CTR)
     * @param data
     */
    #ctr(data: Uint8Array): Buffer {
        const output: Buffer = this.#blocks.ctr(this.nonce, data)
        this.#increase(data.length / 16)
        return output
    }

    /**
     * CRYPTO_ccm128_encrypt: -1 when the length differs from the one of the nonce register
     * @param input
     */
    encrypt(input: Uint8Array): Buffer | -1 {
        const {flags0, L, length} = this.#start()
        if (length !== input.length) return -1
        const full: number = input.length - input.length % 16
        const output: Buffer = Buffer.alloc(input.length)
        if (full) {
            this.#mac(input.subarray(0, full))
            this.#ctr(input.subarray(0, full)).copy(output, 0)
        }
        if (full < input.length) {
            for (let i: number = 0; i < input.length - full; ++i) this.cmac[i] ^= input[full + i]
            this.cmac = this.#block(this.cmac)
            const scratch: Buffer = this.#block(this.nonce)
            for (let i: number = 0; i < input.length - full; ++i) output[full + i] = scratch[i] ^ input[full + i]
        }
        this.#end(flags0, L)
        return output
    }

    /**
     * CRYPTO_ccm128_decrypt: -1 when the length differs from the one of the nonce register
     * @param input
     */
    decrypt(input: Uint8Array): Buffer | -1 {
        const {flags0, L, length} = this.#start()
        if (length !== input.length) return -1
        const full: number = input.length - input.length % 16
        const output: Buffer = Buffer.alloc(input.length)
        if (full) {
            this.#ctr(input.subarray(0, full)).copy(output, 0)
            this.#mac(output.subarray(0, full))
        }
        if (full < input.length) {
            const scratch: Buffer = this.#block(this.nonce)
            for (let i: number = 0; i < input.length - full; ++i) this.cmac[i] ^= (output[full + i] = scratch[i] ^ input[full + i])
            this.cmac = this.#block(this.cmac)
        }
        this.#end(flags0, L)
        return output
    }

    /**
     * CRYPTO_ccm128_tag: the tag when its length is the one the flags give, undefined otherwise
     * @param length
     */
    tag(length: number): Buffer | undefined {
        const M: number = ((this.nonce[0] >> 3) & 7) * 2 + 2
        return length === M ? Buffer.from(this.cmac.subarray(0, M)) : undefined
    }
}

/**
 * CCM (RFC 3610, NIST SP 800-38C) of AES and ARIA as node:crypto runs it from Node.js 24.24 (OpenSSL 3.5.10): the CCM
 * mode of OpenSSL ({@link Ccm128}), its provider (providers/implementations/ciphers/ciphercommon_ccm.c) and the
 * CipherBase of Node.js. The message is taken in one update, its length given with the additional data (setAAD's
 * plaintextLength), the tag of 4 to 16 bytes (an even number) required; an encryption without the update encrypts an
 * empty message at its final. A decryption takes a single update and gives its plaintext only when the tag matches;
 * otherwise its update gives nothing and its final throws, as it does without the tag or the update.
 */
export class CcmCipher implements CipherHandle {

    readonly #decrypt: boolean

    readonly #tagLength: number

    readonly #maxMessage: number

    readonly #ccm: Ccm128

    readonly #nonce: Uint8Array

    //The CipherBase of Node.js

    #open: boolean = true

    #pendingAuthFailure: boolean = false

    /**
     * Whether the decryption was given its update (a single one, failed or not)
     */
    #updated: boolean = false

    #tagState: 'unknown' | 'known' | 'passed' = 'unknown'

    #expectedTag: Uint8Array | undefined

    #tag: Buffer | undefined

    //The provider of OpenSSL

    #ivSet: boolean = true

    #lenSet: boolean = false

    #tagSet: boolean = false

    #providerTag: Uint8Array | undefined

    /**
     * @param options
     * @param keyLength The length of the key of the variant (16, 24, 32)
     * @param blocks The blocks of the cipher under a key
     */
    constructor(options: CipherHandleOptions, keyLength: number, blocks: (key: Uint8Array) => CcmBlocks) {
        //Checked as Node.js checks them: the IV, the tag length, then the key
        if (!options.iv || options.iv.length < 7 || options.iv.length > 13) throw invalidIV()
        if (options.authTagLength === -1) throw invalidAuthTag(`authTagLength required for ${options.name}`)
        const tagLength: number = options.authTagLength
        if (tagLength < 4 || tagLength > 16 || tagLength % 2) throw invalidAuthTag(`Invalid authentication tag length: ${tagLength}`)
        if (options.key.length !== keyLength) throw invalidKeyLength()
        this.#decrypt = options.decrypt
        this.#tagLength = tagLength
        this.#maxMessage = ccmMaxMessage(options.iv.length)
        this.#nonce = Uint8Array.from(options.iv)
        this.#ccm = new Ccm128(blocks(Uint8Array.from(options.key)), tagLength, 15 - options.iv.length)
    }

    /**
     * The tag given to OpenSSL before the data (MaybePassAuthTagToOpenSSL of Node.js)
     */
    #passTag(): void {
        if (this.#tagState !== 'known') return
        this.#providerTag = this.#expectedTag
        this.#tagSet = true
        this.#tagState = 'passed'
    }

    /**
     * The message length set (the provider called without data): false when it is refused
     * @param length
     */
    #setLength(length: number): boolean {
        if (!this.#ivSet) return false
        if (this.#ccm.setiv(this.#nonce, length)) return false
        this.#lenSet = true
        return true
    }

    /**
     * The message (the provider called with data and output): undefined when it is refused or not authenticated
     * @param data
     */
    #payload(data: Uint8Array): Buffer | undefined {
        if (!this.#ivSet) return undefined
        if (!this.#lenSet && !this.#setLength(data.length)) return undefined
        if (!this.#decrypt) {
            const output: Buffer | -1 = this.#ccm.encrypt(data)
            if (output === -1) return undefined
            this.#tagSet = true
            return output
        }
        if (!this.#tagSet) return undefined
        const output: Buffer | -1 = this.#ccm.decrypt(data)
        const tag: Buffer | undefined = output === -1 ? undefined : this.#ccm.tag(this.#tagLength)
        if (output === -1 || !tag || !this.#providerTag || !timingSafeEqual(tag, this.#providerTag)) return undefined
        this.#ivSet = false
        this.#tagSet = false
        this.#lenSet = false
        return output
    }

    public update(data: Uint8Array): Buffer {
        if (!this.#open) throw cipherFailure(UPDATE_FAILURE)
        if (data.length > this.#maxMessage) throw invalidMessageLength()
        if (this.#decrypt && this.#updated) throw cipherFailure(UPDATE_FAILURE)
        this.#updated = true
        if (this.#decrypt) this.#passTag()
        const output: Buffer | undefined = this.#payload(data)
        if (output) return output
        //A failure of the decryption is remembered, and thrown by the final
        if (this.#decrypt) {
            this.#pendingAuthFailure = true
            return Buffer.alloc(0)
        }
        throw cipherFailure(UPDATE_FAILURE)
    }

    public final(): Buffer {
        if (!this.#open) throw invalidState()
        this.#open = false
        if (this.#decrypt) {
            if (this.#tagState === 'unknown' || !this.#updated || this.#pendingAuthFailure) throw cipherFailure(AUTHENTICATION_FAILURE)
            return Buffer.alloc(0)
        }
        //The message not given: an empty one, encrypted by the final of the provider (refused where another length was
        //set)
        if (this.#ivSet && !this.#tagSet && !this.#payload(new Uint8Array(0))) throw cipherFailure(AUTHENTICATION_FAILURE)
        if (!this.#tagSet) throw opensslError('ERR_OSSL_TAG_NOT_SET', 'error:1C800077:Provider routines::tag not set')
        const tag: Buffer | undefined = this.#ccm.tag(this.#tagLength)
        this.#tagSet = false
        this.#ivSet = false
        this.#lenSet = false
        if (!tag) throw cipherFailure(AUTHENTICATION_FAILURE)
        this.#tag = tag
        return Buffer.alloc(0)
    }

    public setAAD(data: Uint8Array, plaintextLength: number): boolean {
        if (!this.#open) return false
        if (plaintextLength < 0) throw missingArgs('options.plaintextLength required for CCM mode with AAD')
        if (plaintextLength > this.#maxMessage) throw invalidMessageLength()
        if (this.#decrypt) this.#passTag()
        if (!this.#setLength(plaintextLength)) return false
        this.#ccm.aad(data)
        return true
    }

    public getAuthTag(): Buffer | undefined {
        return this.#tag ? Buffer.from(this.#tag) : undefined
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

/**
 * AES key wrap, with padding (RFC 5649) or without (RFC 3394), as node:crypto runs it from Node.js 24.24: a single
 * update wraps (or unwraps) the data (an empty one counts, a failed one does not), the end comes after it; the IV is 8
 * bytes without padding (`a6a6a6a6a6a6a6a6` by RFC 3394), 4 with it (`a65959a6` by RFC 5649). Built on the blocks of a
 * native AES-ECB.
 */
export class AesKeyWrap implements CipherHandle {

    readonly #decrypt: boolean

    readonly #key: Uint8Array

    readonly #iv: Uint8Array

    readonly #padded: boolean

    #open: boolean = true

    /**
     * Whether the update was given: there is a single one
     */
    #updated: boolean = false

    /**
     * @param options
     * @param padded
     * @param keyLength
     */
    constructor(options: CipherHandleOptions, padded: boolean, keyLength: number) {
        if (!options.iv || options.iv.length !== (padded ? 4 : 8)) throw invalidIV()
        if (options.key.length !== keyLength) throw invalidKeyLength()
        this.#decrypt = options.decrypt
        this.#key = Uint8Array.from(options.key)
        this.#iv = Uint8Array.from(options.iv)
        this.#padded = padded
    }

    /**
     * The W function of RFC 3394 §2.2.1 (the wrapping of n 64-bit blocks under the integrity check value A)
     * @param check
     * @param data
     */
    #wrap(check: Uint8Array, data: Uint8Array): Buffer {
        const n: number = data.length / 8
        const block: Buffer = Buffer.alloc(16)
        const a: Buffer = Buffer.from(check)
        const r: Buffer = Buffer.from(data)
        const cipher: Cipher = createCipheriv(`${aes(this.#key)}-ecb`, this.#key, null)
        cipher.setAutoPadding(false)
        for (let j: number = 0; j < 6; j++) {
            for (let i: number = 0; i < n; i++) {
                a.copy(block, 0)
                r.copy(block, 8, i * 8, i * 8 + 8)
                const b: Buffer = cipher.update(block)
                b.copy(a, 0, 0, 8)
                a.writeBigUInt64BE(a.readBigUInt64BE(0) ^ BigInt(n * j + i + 1), 0)
                b.copy(r, i * 8, 8, 16)
            }
        }
        return Buffer.concat([a, r])
    }

    /**
     * The inverse of W (RFC 3394 §2.2.2): the integrity check value and the blocks
     * @param data
     */
    #unwrap(data: Uint8Array): { check: Buffer, plaintext: Buffer } {
        const n: number = data.length / 8 - 1
        const block: Buffer = Buffer.alloc(16)
        const a: Buffer = Buffer.from(data.subarray(0, 8))
        const r: Buffer = Buffer.from(data.subarray(8))
        const decipher: Decipher = createDecipheriv(`${aes(this.#key)}-ecb`, this.#key, null)
        decipher.setAutoPadding(false)
        for (let j: number = 5; j >= 0; j--) {
            for (let i: number = n - 1; i >= 0; i--) {
                a.writeBigUInt64BE(a.readBigUInt64BE(0) ^ BigInt(n * j + i + 1), 0)
                a.copy(block, 0)
                r.copy(block, 8, i * 8, i * 8 + 8)
                const b: Buffer = decipher.update(block)
                b.copy(a, 0, 0, 8)
                b.copy(r, i * 8, 8, 16)
            }
        }
        return {check: a, plaintext: r}
    }

    public update(data: Uint8Array): Buffer {
        if (!this.#open || this.#updated) throw cipherFailure(UPDATE_FAILURE)
        const output: Buffer = this.#wrapOrUnwrap(data)
        this.#updated = true
        return output
    }

    /**
     * The output of the update
     * @param data
     */
    #wrapOrUnwrap(data: Uint8Array): Buffer {
        if (!data.length) return Buffer.alloc(0)
        if (this.#padded) return this.#decrypt ? this.#unwrapPadded(data) : this.#wrapPadded(data)
        if (this.#decrypt) {
            if (data.length % 8 || data.length < 24) throw cipherFailure(UPDATE_FAILURE)
            const {check, plaintext} = this.#unwrap(data)
            if (!timingSafeEqual(check, this.#iv)) throw cipherFailure(UPDATE_FAILURE)
            return plaintext
        }
        if (data.length % 8 || data.length < 16) throw cipherFailure(UPDATE_FAILURE)
        return this.#wrap(this.#iv, data)
    }

    /**
     * The wrapping with padding (RFC 5649 §4.1): the alternative IV (the IV, then the message length), the data padded to
     * 8 bytes; a single block is encrypted as it is
     * @param data
     */
    #wrapPadded(data: Uint8Array): Buffer {
        const check: Buffer = Buffer.alloc(8)
        check.set(this.#iv, 0)
        check.writeUInt32BE(data.length, 4)
        const padded: Buffer = Buffer.concat([data, Buffer.alloc((8 - data.length % 8) % 8)])
        if (padded.length === 8) return run(createCipheriv(`${aes(this.#key)}-ecb`, this.#key, null), Buffer.concat([check, padded]))
        return this.#wrap(check, padded)
    }

    /**
     * The unwrapping with padding (RFC 5649 §4.2): the alternative IV checked (its IV, a length within the last block),
     * the padding zeros
     * @param data
     */
    #unwrapPadded(data: Uint8Array): Buffer {
        if (data.length % 8 || data.length < 16) throw cipherFailure(UPDATE_FAILURE)
        let check: Buffer
        let plaintext: Buffer
        if (data.length === 16) {
            const block: Buffer = run(createDecipheriv(`${aes(this.#key)}-ecb`, this.#key, null), data)
            check = block.subarray(0, 8)
            plaintext = block.subarray(8)
        } else {
            ({check, plaintext} = this.#unwrap(data))
        }
        const length: number = check.readUInt32BE(4)
        let valid: boolean = timingSafeEqual(check.subarray(0, 4), this.#iv) && length > plaintext.length - 8 && length <= plaintext.length
        if (valid) for (let index: number = length; index < plaintext.length; index++) valid = valid && plaintext[index] === 0
        if (!valid) throw cipherFailure(UPDATE_FAILURE)
        return Buffer.from(plaintext.subarray(0, length))
    }

    public final(): Buffer {
        if (!this.#open) throw invalidState()
        this.#open = false
        //The end without the update: OpenSSL has nothing to give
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
