/**
 * The cipher objects follow lib/internal/crypto/cipher.js of Node.js 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md)
 */
import {KeyObject, type webcrypto} from 'node:crypto'
import {Transform, type TransformCallback, type TransformOptions} from 'node:stream'
import {StringDecoder} from 'node:string_decoder'
import {bytesOf, invalidArgType, invalidArgValue, nodeError, stringOption, uintOption} from '../internal/NodeErrors.js'
import {normalizeEncoding, secretKeyBytes, stringBytes, viewBytes} from '../internal/Inputs.js'
import {type CipherHandle, type CipherHandleOptions} from './CipherHandle.js'
import {invalidState, unknownCipher} from './CipherErrors.js'
import {ChaCha20, ChaCha20Poly1305} from './ChaCha20.js'
import {AesKeyWrap, CcmCipher, FunctionCcmBlocks, NativeAesBlock, NativeAesCcmBlocks} from './AesModes.js'
import {AesOcb} from './AesOcb.js'
import {AesXts} from './AesXts.js'
import {type BlockFunction, type BlockMode, BlockModeCipher} from './BlockModes.js'
import {GcmCipher} from './Gcm.js'
import {Sm4} from './Sm4.js'
import {Aria} from './Aria.js'
import {Camellia} from './Camellia.js'
import {type BlockAlgorithm, checkedInfo, CIPHER_NAMES, cipherEntry, type CipherEntry, type CompatCipherInfo} from './CipherTable.js'

export type {CompatCipherInfo} from './CipherTable.js'

/**
 * The block ciphers under a key, for an encryption or a decryption (AES on the runtime's ECB, which encrypts only:
 * the modes of AES here use the encryption alone)
 */
const BLOCK_CIPHERS: Record<BlockAlgorithm, (key: Uint8Array, decrypt: boolean) => BlockFunction> = {
    aes: (key: Uint8Array): BlockFunction => new NativeAesBlock(key),
    aria: (key: Uint8Array, decrypt: boolean): BlockFunction => new Aria(key, decrypt),
    camellia: (key: Uint8Array, decrypt: boolean): BlockFunction => new Camellia(key, decrypt),
    sm4: (key: Uint8Array, decrypt: boolean): BlockFunction => new Sm4(key, decrypt)
}

/**
 * The handle of a cipher of a kind
 * @param entry
 * @param options
 */
function handleOf(entry: CipherEntry, options: CipherHandleOptions): CipherHandle {
    const algorithm: BlockAlgorithm = entry.algorithm ?? 'aes'
    switch (entry.kind) {
        case 'chacha20-poly1305':
            return new ChaCha20Poly1305(options)
        case 'chacha20':
            return new ChaCha20(options)
        case 'ccm':
            return new CcmCipher(options, entry.info.keyLength, algorithm === 'aes' ? (key: Uint8Array): NativeAesCcmBlocks => new NativeAesCcmBlocks(key) : (key: Uint8Array): FunctionCcmBlocks => new FunctionCcmBlocks(BLOCK_CIPHERS[algorithm](key, false)))
        case 'gcm':
            return new GcmCipher(options, entry.info.keyLength, (key: Uint8Array): BlockFunction => BLOCK_CIPHERS[algorithm](key, false))
        case 'ocb':
            return new AesOcb(options, entry.info.keyLength)
        case 'xts':
            return new AesXts(options, entry.info.keyLength)
        case 'block':
            return new BlockModeCipher(options, entry.blockMode ?? entry.info.mode as BlockMode, entry.info.keyLength, BLOCK_CIPHERS[algorithm])
        default:
            return new AesKeyWrap(options, entry.kind === 'wrap-pad', entry.info.keyLength)
    }
}

/**
 * The handle of a cipher object
 */
const HANDLE: unique symbol = Symbol('handle')

/**
 * The string decoder of the output, as getDecoder of Node.js gives it: one encoding for the whole output
 * @param decoder
 * @param encoding
 */
function decoderOf(decoder: StringDecoder | null, encoding: string): StringDecoder {
    const normalized: string | undefined = normalizeEncoding(encoding)
    const current: StringDecoder = decoder ?? new StringDecoder(encoding as BufferEncoding)
    if ((current as unknown as { encoding: string }).encoding !== normalized) {
        if (normalized === undefined) throw nodeError(TypeError, 'ERR_UNKNOWN_ENCODING', `Unknown encoding: ${encoding}`)
        throw nodeError(Error, 'ERR_INTERNAL_ASSERTION', 'Cannot change encoding\nThis is caused by either a bug in Node.js or incorrect usage of Node.js internals.\nPlease open an issue with this stack trace at https://github.com/nodejs/node/issues\n')
    }
    return current
}

/**
 * The base of the cipher objects, as the Cipheriv and Decipheriv of Node.js (lib/internal/crypto/cipher.js): a
 * transform stream, its update() and final() giving the output as Buffers or in an encoding
 */
abstract class CompatCipherBase extends Transform {

    readonly [HANDLE]: CipherHandle

    #decoder: StringDecoder | null = null

    /**
     * @param handle
     * @param options
     */
    protected constructor(handle: CipherHandle, options?: TransformOptions) {
        super(options)
        this[HANDLE] = handle
    }

    public _transform(chunk: Buffer | string, encoding: BufferEncoding, callback: TransformCallback): void {
        this.push(this[HANDLE].update(typeof chunk === 'string' ? stringBytes(chunk, encoding) : viewBytes(chunk)))
        callback()
    }

    public _flush(callback: TransformCallback): void {
        try {
            this.push(this[HANDLE].final())
        } catch (error: unknown) {
            callback(error as Error)
            return
        }
        callback()
    }

    /**
     * Encrypt or decrypt data, as `cipher.update()` in node:crypto does.
     * @param data The data: a string is read in `inputEncoding` (UTF-8 by default).
     * @param inputEncoding The encoding of a string.
     * @param outputEncoding The encoding of the output; without it, the output is a `Buffer`.
     * @returns The output so far.
     */
    public update(data: string | NodeJS.ArrayBufferView, inputEncoding?: BufferEncoding, outputEncoding?: BufferEncoding): Buffer | string {
        let bytes: Uint8Array
        if (typeof data === 'string') {
            if (normalizeEncoding(inputEncoding) === 'hex' && data.length % 2 !== 0) throw invalidArgValue('encoding', inputEncoding, `is invalid for data of length ${data.length}`)
            bytes = stringBytes(data, inputEncoding)
        } else if (ArrayBuffer.isView(data)) {
            bytes = viewBytes(data)
        } else {
            throw invalidArgType('data', 'of type string or an instance of Buffer, TypedArray, or DataView', data)
        }
        const output: Buffer = this[HANDLE].update(bytes)
        if (outputEncoding && outputEncoding !== ('buffer' as BufferEncoding)) {
            this.#decoder = decoderOf(this.#decoder, outputEncoding)
            return this.#decoder.write(output)
        }
        return output
    }

    /**
     * End the encryption or decryption, as `cipher.final()` in node:crypto does.
     * @param outputEncoding The encoding of the output; without it, the output is a `Buffer`.
     * @returns The rest of the output.
     */
    public final(outputEncoding?: BufferEncoding): Buffer | string {
        const output: Buffer = this[HANDLE].final()
        if (outputEncoding && outputEncoding !== ('buffer' as BufferEncoding)) {
            this.#decoder = decoderOf(this.#decoder, outputEncoding)
            return this.#decoder.end(output)
        }
        return output
    }

    /**
     * Turn padding on or off, as `cipher.setAutoPadding()` in node:crypto does.
     * @param autoPadding
     * @returns The cipher.
     */
    public setAutoPadding(autoPadding?: boolean): this {
        if (!this[HANDLE].setAutoPadding(!!autoPadding)) throw invalidState('setAutoPadding')
        return this
    }

    /**
     * Set the additional authenticated data, as `cipher.setAAD()` in node:crypto does.
     * @param buffer The data: a string is read in `options.encoding`.
     * @param options `plaintextLength` (required by CCM), `encoding`.
     * @returns The cipher.
     */
    public setAAD(buffer: string | ArrayBuffer | NodeJS.ArrayBufferView, options?: { plaintextLength?: number, encoding?: string }): this {
        const encoding: string | undefined = stringOption(options, 'encoding')
        const plaintextLength: number = uintOption(options, 'plaintextLength')
        if (!this[HANDLE].setAAD(bytesOf(buffer, 'aadbuf', encoding), plaintextLength)) throw invalidState('setAAD')
        return this
    }
}

/**
 * A cipher implemented by the package, like node:crypto's Cipheriv: a transform stream that encrypts what is written
 * to it, with `update()`, `final()`, `setAAD()`, `getAuthTag()` and `setAutoPadding()`. Created by
 * {@link createCipheriv}.
 * @example
 * ```typescript
 * import {randomBytes} from 'node:crypto'
 * import {createCipheriv, Cipheriv} from '@lakutata/crypto-compat'
 *
 * const cipher: Cipheriv = createCipheriv('chacha20-poly1305', randomBytes(32), randomBytes(12))
 * const ciphertext: Buffer = Buffer.concat([cipher.update('message') as Buffer, cipher.final() as Buffer])
 * console.log(ciphertext.length, cipher.getAuthTag().length)
 * //7 16
 * ```
 */
export class Cipheriv extends CompatCipherBase {

    /**
     * @param handle
     * @param options
     */
    public constructor(handle: CipherHandle, options?: TransformOptions) {
        super(handle, options)
    }

    /**
     * Return the authentication tag of an authenticated encryption once it has ended, as `cipher.getAuthTag()` in
     * node:crypto does.
     * @returns The tag.
     */
    public getAuthTag(): Buffer {
        const tag: Buffer | undefined = this[HANDLE].getAuthTag()
        if (tag === undefined) throw invalidState('getAuthTag')
        return tag
    }
}

/**
 * A decipher implemented by the package, like node:crypto's Decipheriv: a transform stream that decrypts what is
 * written to it, with `update()`, `final()`, `setAAD()`, `setAuthTag()` and `setAutoPadding()`. Created by
 * {@link createDecipheriv}.
 * @example
 * ```typescript
 * import {createReadStream, createWriteStream} from 'node:fs'
 * import {pipeline} from 'node:stream/promises'
 * import {createDecipheriv, Decipheriv} from '@lakutata/crypto-compat'
 *
 * declare const key: Buffer, nonce: Buffer, tag: Buffer
 *
 * //A file encrypted with ChaCha20-Poly1305, decrypted as a stream: the pipeline rejects when the tag does not match
 * const decipher: Decipheriv = createDecipheriv('chacha20-poly1305', key, nonce)
 * decipher.setAuthTag(tag)
 * await pipeline(createReadStream('backup.bin'), decipher, createWriteStream('backup.tar'))
 * ```
 */
export class Decipheriv extends CompatCipherBase {

    /**
     * @param handle
     * @param options
     */
    public constructor(handle: CipherHandle, options?: TransformOptions) {
        super(handle, options)
    }

    /**
     * Set the authentication tag of an authenticated decryption, as `decipher.setAuthTag()` in node:crypto does.
     * @param buffer The tag: a string is read in `encoding`.
     * @param encoding The encoding of a string tag (`'hex'`, `'base64'`…), UTF-8 by default.
     * @returns The decipher.
     */
    public setAuthTag(buffer: string | ArrayBuffer | NodeJS.ArrayBufferView, encoding?: BufferEncoding): this {
        if (!this[HANDLE].setAuthTag(bytesOf(buffer, 'buffer', encoding))) throw invalidState('setAuthTag')
        return this
    }
}

/**
 * The cipher object of a name, as createCipheriv and createDecipheriv of Node.js check their arguments
 * @param decrypt
 * @param algorithm
 * @param key
 * @param iv
 * @param options
 */
function create(decrypt: boolean, algorithm: unknown, key: unknown, iv: unknown, options: unknown): Cipheriv | Decipheriv {
    if (typeof algorithm !== 'string') throw invalidArgType('cipher', 'of type string', algorithm)
    const encoding: string | undefined = stringOption(options, 'encoding')
    const keyBytes: Uint8Array = secretKeyBytes(key, encoding)
    const ivBytes: Uint8Array | null = iv === null ? null : bytesOf(iv, 'iv')
    const authTagLength: number = uintOption(options, 'authTagLength')
    const entry: CipherEntry | undefined = cipherEntry(algorithm)
    if (!entry) throw unknownCipher()
    const handle: CipherHandle = handleOf(entry, {name: algorithm, decrypt: decrypt, key: keyBytes, iv: ivBytes && ivBytes.length ? ivBytes : null, authTagLength: authTagLength})
    return decrypt ? new Decipheriv(handle, options as TransformOptions) : new Cipheriv(handle, options as TransformOptions)
}

/**
 * Create a cipher implemented by the package, with the same arguments, behaviour and errors as `crypto.createCipheriv`
 * in Node.js 24: ChaCha20-Poly1305, ChaCha20, AES in the CCM, OCB, XTS, CFB, CFB1 and CFB8 modes, AES key wrap with
 * and without padding, SM4, ARIA and Camellia in the ECB, CBC, CFB, OFB and CTR modes (ARIA and Camellia also in CFB1
 * and CFB8), ARIA-GCM and ARIA-CCM. The AES modes run on the runtime's native AES; SM4, ARIA and Camellia run in
 * JavaScript.
 * @param algorithm A name returned by {@link getCiphers} (case-insensitive), or the cipher's object identifier.
 * @param key The key: a `Buffer`, a typed array, a `DataView`, an `ArrayBuffer`, a string (read in `options.encoding`),
 * or a secret `KeyObject` or `CryptoKey`.
 * @param iv The initialization vector: `null` (or an empty buffer) for the ECB modes, which take none; the other
 * ciphers require one: 7 to 13 bytes for CCM, 1 to 15 for OCB, 1 to 128 for GCM, the length {@link getCipherInfo}
 * gives for the others (16 bytes for XTS, its tweak).
 * @param options `authTagLength` (required by CCM and OCB, 16 by default for ChaCha20-Poly1305 and GCM), `encoding`,
 * and the options of a transform stream.
 * @returns The cipher, a transform stream.
 * @throws {Error} With a Node.js error code: `ERR_CRYPTO_UNKNOWN_CIPHER` for a name the package does not implement,
 * `ERR_CRYPTO_INVALID_IV`, `ERR_CRYPTO_INVALID_KEYLEN`, `ERR_CRYPTO_INVALID_AUTH_TAG`, `ERR_INVALID_ARG_TYPE`,
 * `ERR_INVALID_ARG_VALUE` (an invalid `authTagLength`).
 * @example
 * ```typescript
 * import {createCipheriv} from '@lakutata/crypto-compat'
 *
 * //SM4 in CBC: the example of GB/T 32907-2016 as its first block, padded as OpenSSL pads
 * const key: Buffer = Buffer.from('0123456789abcdeffedcba9876543210', 'hex')
 * const sm4 = createCipheriv('sm4-cbc', key, Buffer.alloc(16))
 * console.log(Buffer.concat([sm4.update(key) as Buffer, sm4.final() as Buffer]).subarray(0, 16).toString('hex'))
 * //681edf34d206965e86b3e94f536e4246
 * ```
 * @example
 * ```typescript
 * import {randomBytes} from 'node:crypto'
 * import {createCipheriv, createDecipheriv} from '@lakutata/crypto-compat'
 *
 * const key: Buffer = randomBytes(32)
 * const nonce: Buffer = randomBytes(12)
 * const cipher = createCipheriv('chacha20-poly1305', key, nonce)
 * cipher.setAAD(Buffer.from('header'))
 * const ciphertext: Buffer = Buffer.concat([cipher.update('secret message') as Buffer, cipher.final() as Buffer])
 * const decipher = createDecipheriv('chacha20-poly1305', key, nonce)
 * decipher.setAAD(Buffer.from('header'))
 * decipher.setAuthTag(cipher.getAuthTag())
 * console.log(Buffer.concat([decipher.update(ciphertext) as Buffer, decipher.final() as Buffer]).toString())
 * //secret message
 * ```
 * @example
 * ```typescript
 * import {createCipheriv} from '@lakutata/crypto-compat'
 *
 * //Camellia with a 128-bit key: the example of RFC 3713, a single block without padding
 * const key: Buffer = Buffer.from('0123456789abcdeffedcba9876543210', 'hex')
 * const camellia = createCipheriv('camellia-128-ecb', key, null).setAutoPadding(false)
 * console.log((camellia.update(key) as Buffer).toString('hex'))
 * //67673138549669730857065648eabe43
 * ```
 */
export function createCipheriv(algorithm: string, key: string | ArrayBuffer | NodeJS.ArrayBufferView | KeyObject | webcrypto.CryptoKey, iv: string | ArrayBuffer | NodeJS.ArrayBufferView | null, options?: TransformOptions & { authTagLength?: number, encoding?: string }): Cipheriv {
    return create(false, algorithm, key, iv, options) as Cipheriv
}

/**
 * Create a decipher implemented by the package, with the same arguments, behaviour and errors as
 * `crypto.createDecipheriv` in Node.js 24; see {@link createCipheriv}. An authenticated decryption returns its
 * plaintext as it goes (ChaCha20-Poly1305, OCB, GCM) or once the tag matches (CCM), and its `final()` throws when the
 * tag does not match.
 * @param algorithm A name returned by {@link getCiphers} (case-insensitive), or the cipher's object identifier.
 * @param key The key, as {@link createCipheriv} takes it.
 * @param iv The initialization vector, as {@link createCipheriv} takes it.
 * @param options `authTagLength` (required by CCM and OCB, 16 by default for ChaCha20-Poly1305; without it, GCM takes
 * tags of 4, 8, or 12 to 16 bytes in `setAuthTag()`), `encoding`, and the options of a transform stream.
 * @returns The decipher, a transform stream.
 * @throws {Error} With a Node.js error code, as {@link createCipheriv} does.
 * @example
 * ```typescript
 * import {createDecipheriv} from '@lakutata/crypto-compat'
 *
 * //A key wrapped by AES key wrap (RFC 3394), unwrapped under its key-encryption key
 * const kek: Buffer = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex')
 * const wrapped: Buffer = Buffer.from('1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5', 'hex')
 * const decipher = createDecipheriv('id-aes128-wrap', kek, Buffer.from('a6a6a6a6a6a6a6a6', 'hex'))
 * console.log((decipher.update(wrapped) as Buffer).toString('hex'))
 * //00112233445566778899aabbccddeeff
 * ```
 */
export function createDecipheriv(algorithm: string, key: string | ArrayBuffer | NodeJS.ArrayBufferView | KeyObject | webcrypto.CryptoKey, iv: string | ArrayBuffer | NodeJS.ArrayBufferView | null, options?: TransformOptions & { authTagLength?: number, encoding?: string }): Decipheriv {
    return create(true, algorithm, key, iv, options) as Decipheriv
}

/**
 * The names of the ciphers the package implements, sorted, as `crypto.getCiphers()` in Node.js lists them.
 * @returns The names.
 * @example
 * ```typescript
 * import {getCiphers} from '@lakutata/crypto-compat'
 *
 * console.log(getCiphers().includes('chacha20-poly1305'))
 * //true
 * ```
 */
export function getCiphers(): string[] {
    return [...CIPHER_NAMES]
}

/**
 * Whether the package implements a cipher (the name is case-insensitive).
 * @param name The name of the cipher, or its object identifier.
 * @returns Whether {@link createCipheriv} can create it.
 * @example
 * ```typescript
 * import {hasCipher} from '@lakutata/crypto-compat'
 *
 * console.log(hasCipher('AES-128-CCM'), hasCipher('aes-128-gcm'))
 * //true false
 * ```
 */
export function hasCipher(name: string): boolean {
    return typeof name === 'string' && !!cipherEntry(name)
}

/**
 * Information about a cipher implemented by the package, with the same arguments and results as
 * `crypto.getCipherInfo` in Node.js: undefined for any other cipher, or for a key or IV length the cipher does not
 * accept.
 * @param nameOrNid The cipher's name (case-insensitive) or numeric identifier.
 * @param options `keyLength` and `ivLength` to check (CCM takes IVs of 7 to 13 bytes, OCB of 1 to 15, GCM of any
 * length).
 * @returns The information, or undefined.
 * @throws {TypeError} When an argument has the wrong type.
 * @example
 * ```typescript
 * import {getCipherInfo} from '@lakutata/crypto-compat'
 *
 * console.log(getCipherInfo('aes-256-ccm', {ivLength: 13}))
 * //{mode: 'ccm', name: 'id-aes256-ccm', nid: 902, blockSize: 1, ivLength: 13, keyLength: 32}
 * ```
 */
export function getCipherInfo(nameOrNid: string | number, options?: { keyLength?: number, ivLength?: number }): CompatCipherInfo | undefined {
    if (typeof nameOrNid !== 'string' && typeof nameOrNid !== 'number') throw invalidArgType('nameOrNid', 'of type string or number', nameOrNid)
    let keyLength: number | undefined
    let ivLength: number | undefined
    if (options !== undefined) {
        if (typeof options !== 'object' || options === null) throw invalidArgType('options', 'of type object', options)
        ;({keyLength, ivLength} = options)
        for (const [name, value] of [['options.keyLength', keyLength], ['options.ivLength', ivLength]] as const) {
            if (value !== undefined && (typeof value !== 'number' || !Number.isInteger(value) || value < -(2 ** 31) || value >= 2 ** 31)) throw invalidArgType(name, 'of type number', value)
        }
    }
    const entry: CipherEntry | undefined = cipherEntry(nameOrNid)
    return entry ? checkedInfo(entry, keyLength, ivLength) : undefined
}
