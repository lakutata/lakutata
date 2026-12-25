/**
 * The inputs of node:crypto read as Node.js reads them: the names of the encodings, the strings and views given to
 * update(), the secret keys (lib/internal/util.js, lib/internal/crypto/keys.js of Node.js 24.11.1, MIT, see
 * THIRD_PARTY_NOTICES.md)
 */
import {KeyObject} from 'node:crypto'
import {bytesOf, invalidArgType, nodeError} from './NodeErrors.js'

/**
 * The encoding Node.js normalizes a name to (normalizeEncoding of lib/internal/util.js), undefined for an unknown one
 * @param encoding
 */
export function normalizeEncoding(encoding: string | undefined): string | undefined {
    if (encoding === undefined || encoding === null || encoding === '') return 'utf8'
    switch (String(encoding).toLowerCase()) {
        case 'utf8':
        case 'utf-8':
            return 'utf8'
        case 'ucs2':
        case 'ucs-2':
        case 'utf16le':
        case 'utf-16le':
            return 'utf16le'
        case 'latin1':
        case 'binary':
            return 'latin1'
        case 'base64':
        case 'base64url':
        case 'hex':
        case 'ascii':
            return String(encoding).toLowerCase()
        default:
            return undefined
    }
}

/**
 * The bytes of a string given to update(): in its encoding, UTF-8 for an unknown one (as the CipherBase of Node.js
 * reads it)
 * @param data
 * @param encoding
 */
export function stringBytes(data: string, encoding: string | undefined): Buffer {
    const normalized: string | undefined = normalizeEncoding(encoding)
    return Buffer.from(data, (normalized ?? 'utf8') as BufferEncoding)
}

/**
 * The bytes of a view, without a copy
 * @param data
 */
export function viewBytes(data: ArrayBufferView): Uint8Array {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
}

/**
 * The bytes of a key, as prepareSecretKey of Node.js reads them: a string (in the encoding of the options), the bytes
 * of a view or a buffer, a secret KeyObject or CryptoKey
 * @param key
 * @param encoding
 */
export function secretKeyBytes(key: unknown, encoding: string | undefined): Uint8Array {
    const tag: unknown = key !== null && typeof key === 'object' ? (key as { [Symbol.toStringTag]?: unknown })[Symbol.toStringTag] : undefined
    if (key instanceof KeyObject || tag === 'KeyObject' || tag === 'CryptoKey') {
        const object: KeyObject = key instanceof KeyObject ? key : tag === 'KeyObject' ? key as KeyObject : KeyObject.from(key as Parameters<typeof KeyObject.from>[0])
        if (object.type !== 'secret') throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', `Invalid key object type ${object.type}, expected secret.`)
        return object.export()
    }
    if (typeof key === 'string' || ArrayBuffer.isView(key) || key instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && key instanceof SharedArrayBuffer)) return bytesOf(key, 'key', encoding)
    throw invalidArgType('key', 'of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, KeyObject, or CryptoKey', key)
}
