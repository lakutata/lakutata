/**
 * The hash objects of the digests the runtime lacks (SM3, SHA-3, SHAKE, BLAKE2), as node:crypto has them: the state of a Hash and of an
 * Hmac, their update(), digest() and copy(), their stream, crypto.hash(), and PBKDF2 and HKDF with these digests; the
 * checks of their arguments are ported from lib/internal/crypto/hash.js, pbkdf2.js and hkdf.js of Node.js 24.11.1 (MIT,
 * see THIRD_PARTY_NOTICES.md), the rest from the Hash and Hmac of its src/crypto (a digest computed once, an Hmac whose
 * context is spent by its first digest)
 */
import {KeyObject} from 'node:crypto'
import {types} from 'node:util'
import {hmac} from '../../vendor/noble-hashes/hmac.js'
import {shake128, shake256} from '../../vendor/noble-hashes/sha3.js'
import {bytesOf, invalidArgType, invalidArgValue, nodeError, type NodeError, outOfRange, stringOption, validateInteger} from '../internal/NodeErrors.js'
import {normalizeEncoding, secretKeyBytes, stringBytes, viewBytes} from '../internal/Inputs.js'
import {type WorkerPool} from '../internal/WorkerPool.js'
import {argon2Pool} from '../argon2/Argon2Pool.js'
import {type DerivationAnswer} from '../argon2/Argon2Worker.js'
import {type JsDigest, XOF_DIGESTS} from './HashTable.js'
import {digestSize, type FixedDigest, HASHES, hkdfBytes, pbkdf2Bytes} from './Kdf.js'

/**
 * A running digest
 */
interface Digester {
    update(data: Uint8Array): unknown

    digest(): Uint8Array
}

/**
 * A running digest which may be copied
 */
type CopiedDigester = Digester & { clone(): Digester }

/**
 * A running XOF, which gives an output of the length it was made with
 * @param sponge The sponge of SHAKE
 * @param outputLength
 */
function xofDigester(sponge: ReturnType<typeof shake128.create>, outputLength: number): CopiedDigester & { sponge: ReturnType<typeof shake128.create> } {
    return {
        sponge: sponge,
        update: (data: Uint8Array): unknown => sponge.update(data),
        digest: (): Uint8Array => outputLength ? sponge.xof(outputLength) : new Uint8Array(0),
        clone: (): Digester => xofDigester(sponge.clone(), outputLength)
    }
}

/**
 * A running digest of a digest of the package: an XOF of the output length given (its default by default)
 * @param digest
 * @param outputLength
 */
function createDigester(digest: JsDigest, outputLength?: number): CopiedDigester {
    if (digest === 'shake128' || digest === 'shake256') return xofDigester((digest === 'shake128' ? shake128 : shake256).create(), outputLength ?? digestSize(digest))
    return HASHES[digest].create() as unknown as CopiedDigester
}

/**
 * The error of OpenSSL for an HMAC of an XOF, which has no code
 */
function xofHmacRefused(): Error {
    return new Error('error:00000000:lib(0)::reason(0)')
}

/**
 * The state of a Hash or an Hmac of the package
 */
export interface HashState {
    hmac: boolean
    digest: JsDigest
    digester: Digester
    /**
     * Whether digest() was called (kFinalized of Node.js)
     */
    finalized: boolean
    /**
     * The digest, once computed: a Hash gives it again, an Hmac gives nothing more
     */
    value?: Buffer
}

/**
 * ERR_CRYPTO_HASH_FINALIZED
 */
function hashFinalized(): NodeError {
    return nodeError(Error, 'ERR_CRYPTO_HASH_FINALIZED', 'Digest already called')
}

/**
 * The length of the output of a digest, which none of these lengthens (they are not XOFs)
 * @param digest
 * @param options
 */
function checkOutputLength(digest: JsDigest, options: unknown): number | undefined {
    const outputLength: unknown = typeof options === 'object' && options !== null ? (options as { outputLength?: unknown }).outputLength : undefined
    if (outputLength === undefined) return undefined
    validateInteger(outputLength, 'options.outputLength', 0, 4294967295)
    if (XOF_DIGESTS.has(digest)) return outputLength as number
    if (outputLength !== digestSize(digest)) throw nodeError(Error, 'ERR_OSSL_EVP_NOT_XOF_OR_INVALID_LENGTH', 'error:030000B2:digital envelope routines::not XOF or invalid length')
    return undefined
}

/**
 * Bytes in the encoding digest() gives them: a Buffer without one, or for an encoding Node.js does not know
 * @param bytes
 * @param outputEncoding
 */
function encoded(bytes: Buffer, outputEncoding: unknown): Buffer | string {
    if (!outputEncoding) return bytes
    const normalized: string | undefined = normalizeEncoding(String(outputEncoding))
    return normalized === undefined ? bytes : bytes.toString(normalized as BufferEncoding)
}

/**
 * The state of a new Hash (`crypto.createHash()`), its options checked
 * @param digest
 * @param options
 */
export function createHashState(digest: JsDigest, options: unknown): HashState {
    return {hmac: false, digest: digest, digester: createDigester(digest, checkOutputLength(digest, options)), finalized: false}
}

/**
 * The state of a new Hmac (`crypto.createHmac()`): its key read as Node.js reads a secret key
 * @param digest
 * @param key
 * @param options
 */
export function createHmacState(digest: JsDigest, key: unknown, options: unknown): HashState {
    const encoding: string | undefined = stringOption(options, 'encoding')
    const bytes: Uint8Array = secretKeyBytes(key, encoding)
    if (digest === 'shake128' || digest === 'shake256') throw xofHmacRefused()
    return {hmac: true, digest: digest, digester: hmac.create(HASHES[digest], bytes), finalized: false}
}

/**
 * `hash.update()` and `hmac.update()`
 * @param state
 * @param data
 * @param encoding
 */
export function updateHash(state: HashState, data: unknown, encoding: unknown): void {
    if (state.finalized) throw hashFinalized()
    let bytes: Uint8Array
    if (typeof data === 'string') {
        if (normalizeEncoding(encoding as string | undefined) === 'hex' && data.length % 2 !== 0) throw invalidArgValue('encoding', encoding, `is invalid for data of length ${data.length}`)
        bytes = stringBytes(data, encoding as string | undefined)
    } else if (ArrayBuffer.isView(data)) {
        bytes = viewBytes(data)
    } else {
        throw invalidArgType('data', 'of type string or an instance of Buffer, TypedArray, or DataView', data)
    }
    //Digested by the end of the stream: a Hash takes no more data, an Hmac nothing at all
    if (state.value) {
        if (state.hmac || bytes.length) throw nodeError(Error, 'ERR_CRYPTO_HASH_UPDATE_FAILED', 'Hash update failed')
        return
    }
    state.digester.update(bytes)
}

/**
 * The digest of the handle: computed once; an Hmac gives an empty one afterwards, its context spent
 * @param state
 */
function handleDigest(state: HashState): Buffer {
    if (state.value) return state.hmac ? Buffer.alloc(0) : state.value
    state.value = Buffer.from(state.digester.digest())
    return state.value
}

/**
 * `hash.digest()` and `hmac.digest()`
 * @param state
 * @param outputEncoding
 */
export function digestHash(state: HashState, outputEncoding: unknown): Buffer | string {
    if (state.finalized) {
        if (!state.hmac) throw hashFinalized()
        const empty: Buffer = Buffer.from('')
        return outputEncoding && outputEncoding !== 'buffer' ? empty.toString(outputEncoding as BufferEncoding) : empty
    }
    const value: Buffer = handleDigest(state)
    state.finalized = true
    return encoded(value, outputEncoding)
}

/**
 * `hash.copy()`
 * @param state
 * @param options
 */
export function copyHash(state: HashState, options: unknown): HashState {
    if (state.finalized) throw hashFinalized()
    const outputLength: number | undefined = checkOutputLength(state.digest, options)
    //An XOF copied gives the length of the options of the copy (its default without one)
    if (XOF_DIGESTS.has(state.digest)) return {hmac: false, digest: state.digest, digester: xofDigester((state.digester as ReturnType<typeof xofDigester>).sponge.clone(), outputLength ?? digestSize(state.digest)), finalized: false}
    return {hmac: false, digest: state.digest, digester: (state.digester as CopiedDigester).clone(), finalized: false}
}

/**
 * A chunk written to the stream of a Hash or an Hmac (its strings undecoded, with their encodings)
 * @param state
 * @param chunk
 * @param encoding
 */
export function writeHash(state: HashState, chunk: unknown, encoding: unknown): void {
    if (state.value) return
    state.digester.update(typeof chunk === 'string' ? stringBytes(chunk, encoding as string | undefined) : viewBytes(chunk as NodeJS.ArrayBufferView))
}

/**
 * The digest the stream of a Hash or an Hmac gives at its end
 * @param state
 */
export function flushHash(state: HashState): Buffer {
    return handleDigest(state)
}

/**
 * `crypto.hash()`: the digest of a string (UTF-8) or a view, in an encoding (hex by default) or as a Buffer
 * @param algorithm The name given (the errors name it)
 * @param digest
 * @param input
 * @param options The encoding, or `{outputEncoding, outputLength}`
 */
export function oneShotHash(algorithm: string, digest: JsDigest, input: unknown, options: unknown): Buffer | string {
    if (typeof input !== 'string' && !ArrayBuffer.isView(input)) throw invalidArgType('input', 'of type string or an instance of Buffer, TypedArray, or DataView', input)
    let outputEncoding: unknown
    let outputLength: unknown
    if (typeof options === 'string') {
        outputEncoding = options
    } else if (options !== undefined) {
        if (options === null || typeof options !== 'object' || Array.isArray(options)) throw invalidArgType('options', 'of type object', options)
        outputLength = (options as { outputLength?: unknown }).outputLength
        outputEncoding = (options as { outputEncoding?: unknown }).outputEncoding
    }
    outputEncoding ??= 'hex'
    let normalized: string | undefined = outputEncoding as string
    if (normalized !== 'hex') {
        if (typeof outputEncoding !== 'string') throw invalidArgType('outputEncoding', 'of type string', outputEncoding)
        normalized = normalizeEncoding(outputEncoding)
        if (normalized === undefined) {
            if (outputEncoding.toLowerCase() !== 'buffer') throw invalidArgValue('outputEncoding', outputEncoding)
            normalized = 'buffer'
        }
    }
    if (outputLength !== undefined) {
        validateInteger(outputLength, 'outputLength', 0, 4294967295)
        if (!XOF_DIGESTS.has(digest) && outputLength !== digestSize(digest)) throw new Error(`Output length ${outputLength} is invalid for ${algorithm}, which does not support XOF`)
    }
    const digester: Digester = createDigester(digest, outputLength as number | undefined)
    digester.update(typeof input === 'string' ? Buffer.from(input, 'utf8') : viewBytes(input))
    const value: Buffer = Buffer.from(digester.digest())
    return normalized === 'buffer' ? value : value.toString(normalized as BufferEncoding)
}

/**
 * The checks of PBKDF2 (check of lib/internal/crypto/pbkdf2.js): the digest first
 * @param args password, salt, iterations, keylen
 */
function pbkdf2Arguments([password, salt, iterations, keylen]: unknown[]): { password: Uint8Array, salt: Uint8Array, iterations: number, keylen: number } {
    return {
        password: Uint8Array.from(bytesOf(password, 'password')),
        salt: Uint8Array.from(bytesOf(salt, 'salt')),
        iterations: validateInteger(iterations, 'iterations', 1, 2147483647),
        keylen: validateInteger(keylen, 'keylen', 0, 2147483647)
    }
}

/**
 * `crypto.pbkdf2Sync()` with a digest of the package
 * @param digest
 * @param args The arguments of pbkdf2Sync
 */
export function pbkdf2Sync(digest: JsDigest, args: unknown[]): Buffer {
    const {password, salt, iterations, keylen} = pbkdf2Arguments(args)
    if (!keylen || XOF_DIGESTS.has(digest)) throw derivationFailed()
    return Buffer.from(pbkdf2Bytes(digest as FixedDigest, password, salt, iterations, keylen))
}

/**
 * The error of a job of Node.js whose derivation OpenSSL refused (PBKDF2 or HKDF of no bytes)
 */
function derivationFailed(): Error {
    return new Error('Deriving bits failed')
}

/**
 * `crypto.pbkdf2()` with a digest of the package: derived in a worker thread (as the thread pool of Node.js derives),
 * its callback called later
 * @param digest
 * @param args The arguments of pbkdf2
 */
export function pbkdf2(digest: JsDigest, args: unknown[]): void {
    const {password, salt, iterations, keylen} = pbkdf2Arguments(args)
    const callback: unknown = args[5]
    if (typeof callback !== 'function') throw invalidArgType('callback', 'of type function', callback)
    const workers: WorkerPool | undefined = argon2Pool()
    //No bytes, and the XOFs, whose HMAC OpenSSL refuses: the job fails
    const derivation: Promise<Uint8Array> = !keylen || XOF_DIGESTS.has(digest)
        ? new Promise((_resolve, reject): void => void setImmediate((): void => reject(derivationFailed())))
        : workers
        ? workers.run<DerivationAnswer>({kind: 'pbkdf2', digest: digest as FixedDigest, password: password, salt: salt, iterations: iterations, keylen: keylen}).then((answer: DerivationAnswer): Uint8Array => {
            if (answer.error) throw Object.assign(new Error(answer.error.message), {name: answer.error.name})
            return answer.key!
        })
        : new Promise((resolve): void => void setImmediate((): void => resolve(pbkdf2Bytes(digest as FixedDigest, password, salt, iterations, keylen))))
    derivation.then(
        (key: Uint8Array): void => process.nextTick(callback as (error: Error | null, key?: Buffer) => void, null, Buffer.from(key.buffer, key.byteOffset, key.byteLength)),
        (error: Error): void => process.nextTick(callback as (error: Error | null) => void, error)
    )
}

/**
 * The checks of HKDF (validateParameters of lib/internal/crypto/hkdf.js), the key read as prepareKey reads it
 * @param digest
 * @param args digest, key, salt, info, length
 */
function hkdfArguments(digest: JsDigest, [, key, salt, info, length]: unknown[]): { key: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number } {
    let keyBytes: Uint8Array
    const tag: unknown = key !== null && typeof key === 'object' ? (key as { [Symbol.toStringTag]?: unknown })[Symbol.toStringTag] : undefined
    if (key instanceof KeyObject || tag === 'KeyObject') {
        keyBytes = secretKeyBytes(key, undefined)
    } else if (typeof key === 'string' || ArrayBuffer.isView(key) || types.isAnyArrayBuffer(key)) {
        keyBytes = bytesOf(key, 'ikm')
    } else {
        throw invalidArgType('ikm', 'of type string or an instance of SecretKeyObject, ArrayBuffer, TypedArray, DataView, or Buffer', key)
    }
    const source = (value: unknown, name: string): Uint8Array => {
        if (typeof value === 'string' || ArrayBuffer.isView(value) || types.isAnyArrayBuffer(value)) return bytesOf(value, name)
        throw invalidArgType(name, 'of type string or an instance of ArrayBuffer, TypedArray, DataView, or Buffer', value)
    }
    const saltBytes: Uint8Array = source(salt, 'salt')
    const infoBytes: Uint8Array = source(info, 'info')
    const checkedLength: number = validateInteger(length, 'length', 0, 9007199254740991)
    if (infoBytes.byteLength > 1024) throw outOfRange('info', 'must not contain more than 1024 bytes', infoBytes.byteLength)
    //The job of Node.js: at most 255 blocks
    if (checkedLength > 255 * digestSize(digest)) throw nodeError(RangeError, 'ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length')
    return {key: Uint8Array.from(keyBytes), salt: Uint8Array.from(saltBytes), info: Uint8Array.from(infoBytes), length: checkedLength}
}

/**
 * `crypto.hkdfSync()` with a digest of the package: an ArrayBuffer, as Node.js gives it
 * @param digest
 * @param args The arguments of hkdfSync
 */
export function hkdfSync(digest: JsDigest, args: unknown[]): ArrayBuffer {
    const {key, salt, info, length} = hkdfArguments(digest, args)
    if (!length || XOF_DIGESTS.has(digest)) throw derivationFailed()
    return hkdfBytes(digest as FixedDigest, key, salt, info, length).buffer as ArrayBuffer
}

/**
 * `crypto.hkdf()` with a digest of the package: a few HMACs, given to the callback later
 * @param digest
 * @param args The arguments of hkdf
 */
export function hkdf(digest: JsDigest, args: unknown[]): void {
    const {key, salt, info, length} = hkdfArguments(digest, args)
    const callback: unknown = args[5]
    if (typeof callback !== 'function') throw invalidArgType('callback', 'of type function', callback)
    setImmediate((): void => length && !XOF_DIGESTS.has(digest) ? (callback as (error: Error | null, key?: ArrayBuffer) => void)(null, hkdfBytes(digest as FixedDigest, key, salt, info, length).buffer as ArrayBuffer) : (callback as (error: Error) => void)(derivationFailed()))
}
