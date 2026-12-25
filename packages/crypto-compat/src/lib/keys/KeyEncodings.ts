/**
 * The options of the encodings of the keys checked as Node.js checks them: ported from parseKeyFormat, parseKeyType,
 * parseKeyFormatAndType and parseKeyEncoding of lib/internal/crypto/keys.js of Node.js 24.11.1 (MIT, see
 * THIRD_PARTY_NOTICES.md), with their errors
 */
import {invalidArgType, invalidArgValue, nodeError, type NodeError} from '../internal/NodeErrors.js'

/**
 * The formats of the keys
 */
export type KeyFormat = 'pem' | 'der' | 'jwk'

/**
 * The encodings of the keys
 */
export type KeyEncodingType = 'pkcs1' | 'spki' | 'pkcs8' | 'sec1'

/**
 * An encoding, parsed: its format, its type, and for a private key its encryption
 */
export interface KeyEncoding {
    format: KeyFormat
    type?: KeyEncodingType
    cipher?: string
    passphrase?: Uint8Array
}

/**
 * ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS of Node.js
 * @param encoding
 * @param reason
 */
export function incompatibleKeyOptions(encoding: string, reason: string): NodeError {
    return nodeError(Error, 'ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS', `The selected key encoding ${encoding} ${reason}.`)
}

/**
 * The name of an option, in the errors
 * @param name
 * @param objName
 */
function option(name: string, objName: string | undefined): string {
    return objName === undefined ? `options.${name}` : `options.${objName}.${name}`
}

/**
 * Whether a value is a string or bytes
 * @param value
 */
export function isStringOrBuffer(value: unknown): value is string | ArrayBuffer | ArrayBufferView {
    return typeof value === 'string' || ArrayBuffer.isView(value) || value instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && value instanceof SharedArrayBuffer)
}

/**
 * The bytes of a string (in an encoding, UTF-8 by default) or of bytes
 * @param value
 * @param encoding
 */
export function bytesOfInput(value: string | ArrayBuffer | ArrayBufferView, encoding?: string): Uint8Array {
    if (typeof value === 'string') return new Uint8Array(Buffer.from(value, (encoding ?? 'utf8') as BufferEncoding))
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    return new Uint8Array(value)
}

/**
 * The format of an encoding
 * @param format
 * @param defaultFormat
 * @param optionName
 */
function parseKeyFormat(format: unknown, defaultFormat: KeyFormat | undefined, optionName: string): KeyFormat {
    if (format === undefined && defaultFormat !== undefined) return defaultFormat
    if (format === 'pem' || format === 'der' || format === 'jwk') return format
    throw invalidArgValue(optionName, format)
}

/**
 * The type of an encoding
 * @param type
 * @param required
 * @param keyType The type of the key exported, undefined for a key read
 * @param isPublic
 * @param optionName
 */
function parseKeyType(type: unknown, required: boolean, keyType: string | undefined, isPublic: boolean | undefined, optionName: string): KeyEncodingType | undefined {
    if (type === undefined && !required) return undefined
    if (type === 'pkcs1') {
        if (keyType !== undefined && keyType !== 'rsa') throw incompatibleKeyOptions(type, 'can only be used for RSA keys')
        return type
    }
    if (type === 'spki' && isPublic !== false) return type
    if (type === 'pkcs8' && isPublic !== true) return type
    if (type === 'sec1' && isPublic !== true) {
        if (keyType !== undefined && keyType !== 'ec') throw incompatibleKeyOptions(type, 'can only be used for EC keys')
        return type
    }
    throw invalidArgValue(optionName, type)
}

/**
 * An encoding, checked
 * @param encoding The options
 * @param keyType The type of the key exported, undefined for a key read
 * @param isPublic Whether the key is public (true), private (false), or either (undefined)
 * @param objName The name of the options in the errors (`publicKeyEncoding`), undefined for `options`
 */
export function parseKeyEncoding(encoding: unknown, keyType: string | undefined, isPublic: boolean | undefined, objName?: string): KeyEncoding {
    if (encoding === null || typeof encoding !== 'object' || Array.isArray(encoding)) throw invalidArgType('options', 'of type object', encoding)
    const options: Record<string, unknown> = encoding as Record<string, unknown>
    const isInput: boolean = keyType === undefined
    const format: KeyFormat = parseKeyFormat(options.format, isInput ? 'pem' : undefined, option('format', objName))
    const isRequired: boolean = (!isInput || format === 'der') && format !== 'jwk'
    const type: KeyEncodingType | undefined = parseKeyType(options.type, isRequired, keyType, isPublic, option('type', objName))
    let cipher: unknown
    let passphrase: unknown
    let textEncoding: unknown
    if (isPublic !== true) {
        ({cipher, passphrase, encoding: textEncoding} = options)
        if (!isInput) {
            if (cipher != null) {
                if (typeof cipher !== 'string') throw invalidArgValue(option('cipher', objName), cipher)
                if (format === 'der' && (type === 'pkcs1' || type === 'sec1')) throw incompatibleKeyOptions(type, 'does not support encryption')
            } else if (passphrase !== undefined) {
                throw invalidArgValue(option('cipher', objName), cipher)
            }
        }
        if ((isInput && passphrase !== undefined && !isStringOrBuffer(passphrase)) || (!isInput && cipher != null && !isStringOrBuffer(passphrase))) throw invalidArgValue(option('passphrase', objName), passphrase)
    }
    return {
        format: format,
        type: type,
        cipher: cipher == null ? undefined : cipher as string,
        passphrase: passphrase === undefined ? undefined : bytesOfInput(passphrase as string | ArrayBufferView, typeof textEncoding === 'string' ? textEncoding : undefined)
    }
}

/**
 * The encoding of a public key exported
 * @param encoding
 * @param keyType
 * @param objName
 */
export function parsePublicKeyEncoding(encoding: unknown, keyType: string | undefined, objName?: string): KeyEncoding {
    return parseKeyEncoding(encoding, keyType, keyType ? true : undefined, objName)
}

/**
 * The encoding of a private key exported
 * @param encoding
 * @param keyType
 * @param objName
 */
export function parsePrivateKeyEncoding(encoding: unknown, keyType: string | undefined, objName?: string): KeyEncoding {
    return parseKeyEncoding(encoding, keyType, false, objName)
}
