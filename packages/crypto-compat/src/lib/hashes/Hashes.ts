/**
 * The hash objects of the digests the runtime lacks (SM3), as node:crypto has them: the state of a Hash and of an
 * Hmac, their update(), digest() and copy(), their stream, and crypto.hash(); the checks of their arguments are ported
 * from lib/internal/crypto/hash.js of Node.js 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md), the rest from the Hash and
 * Hmac of its src/crypto (a digest computed once, an Hmac whose context is spent by its first digest)
 */
import {hmac} from '../../vendor/noble-hashes/hmac.js'
import {invalidArgType, invalidArgValue, nodeError, type NodeError, stringOption, validateInteger} from '../internal/NodeErrors.js'
import {normalizeEncoding, secretKeyBytes, stringBytes, viewBytes} from '../internal/Inputs.js'
import {type JsDigest} from './HashTable.js'
import {sm3} from './Sm3.js'

/**
 * A running digest
 */
interface Digester {
    update(data: Uint8Array): unknown

    digest(): Uint8Array
}

/**
 * The digests: their running digests, their HMACs, the length of their outputs
 */
const DIGESTS: Record<JsDigest, { create(): Digester & { clone(): Digester }, hmac(key: Uint8Array): Digester, outputLength: number }> = {
    sm3: {create: () => sm3.create(), hmac: (key: Uint8Array): Digester => hmac.create(sm3, key), outputLength: 32}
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
function checkOutputLength(digest: JsDigest, options: unknown): void {
    const outputLength: unknown = typeof options === 'object' && options !== null ? (options as { outputLength?: unknown }).outputLength : undefined
    if (outputLength === undefined) return
    validateInteger(outputLength, 'options.outputLength', 0, 4294967295)
    if (outputLength !== DIGESTS[digest].outputLength) throw nodeError(Error, 'ERR_OSSL_EVP_NOT_XOF_OR_INVALID_LENGTH', 'error:030000B2:digital envelope routines::not XOF or invalid length')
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
    checkOutputLength(digest, options)
    return {hmac: false, digest: digest, digester: DIGESTS[digest].create(), finalized: false}
}

/**
 * The state of a new Hmac (`crypto.createHmac()`): its key read as Node.js reads a secret key
 * @param digest
 * @param key
 * @param options
 */
export function createHmacState(digest: JsDigest, key: unknown, options: unknown): HashState {
    const encoding: string | undefined = stringOption(options, 'encoding')
    return {hmac: true, digest: digest, digester: DIGESTS[digest].hmac(secretKeyBytes(key, encoding)), finalized: false}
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
    checkOutputLength(state.digest, options)
    return {hmac: false, digest: state.digest, digester: (state.digester as Digester & { clone(): Digester }).clone(), finalized: false}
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
        if (outputLength !== DIGESTS[digest].outputLength) throw new Error(`Output length ${outputLength} is invalid for ${algorithm}, which does not support XOF`)
    }
    const digester: Digester = DIGESTS[digest].create()
    digester.update(typeof input === 'string' ? Buffer.from(input, 'utf8') : viewBytes(input))
    const value: Buffer = Buffer.from(digester.digest())
    return normalized === 'buffer' ? value : value.toString(normalized as BufferEncoding)
}
