/**
 * The conversions of the arguments of SubtleCrypto (Web IDL) and the normalization of its algorithms, ported from
 * lib/internal/crypto/webidl.js, lib/internal/webidl.js and lib/internal/crypto/util.js of Node.js 24.11.1 (MIT, see
 * THIRD_PARTY_NOTICES.md). The algorithms are recognized by name as Node.js recognizes them; the members of their
 * parameters are converted for the dictionaries the keys made here use (Ed448, X448 and what they are given with),
 * those of the other dictionaries by the runtime when the call reaches it.
 */
import {types} from 'node:util'
import {nodeError, type NodeError} from '../internal/NodeErrors.js'

/**
 * The options of a conversion: the prefix and the context of its errors
 */
export interface ConversionOptions {
    prefix?: string
    context?: string
    code?: string
    enforceRange?: boolean
}

/**
 * A conversion of a value of Web IDL
 */
export type Converter<T> = (value: unknown, options?: ConversionOptions) => T

/**
 * What the conversions read of the CryptoKeys: whether a value is one, its type and its algorithm
 */
export interface IdlEnvironment {
    isCryptoKey(value: unknown): boolean
    keyType(key: object): string
    keyAlgorithmName(key: object): string
    /**
     * Called when an experimental algorithm (Ed448, X448) is normalized, as Node.js warns
     * @param name
     */
    experimental(name: string): void
}

/**
 * A normalized algorithm: its name as registered, the members of its parameters
 */
export interface NormalizedAlgorithm {
    name: string

    [member: string]: unknown
}

/**
 * The TypeError of a conversion (makeException of Node.js): a code, no other change
 * @param message
 * @param options
 */
export function makeException(message: string, options: ConversionOptions = {}): TypeError & { code: string } {
    const prefix: string = options.prefix ? `${options.prefix}: ` : ''
    const context: string = options.context?.length === 0 ? '' : `${options.context ?? 'Value'} `
    return Object.assign(new TypeError(`${prefix}${context}${message}`), {code: options.code || 'ERR_INVALID_ARG_TYPE'})
}

/**
 * A DOMException of WebCrypto (lazyDOMException of Node.js), with the error which caused it
 * @param message
 * @param name
 * @param cause
 */
export function domException(message: string, name: string, cause?: unknown): DOMException {
    return cause === undefined ? new DOMException(message, name) : new DOMException(message, {name: name, cause: cause} as unknown as string)
}

/**
 * ERR_INVALID_THIS of Node.js
 * @param type
 */
export function invalidThis(type: string): NodeError {
    return nodeError(TypeError, 'ERR_INVALID_THIS', `Value of "this" must be of type ${type}`)
}

/**
 * The arguments a method requires
 * @param length
 * @param required
 * @param options
 */
export function requiredArguments(length: number, required: number, options: ConversionOptions): void {
    if (length < required) throw makeException(`${required} argument${required === 1 ? '' : 's'} required, but only ${length} present.`, {...options, context: '', code: 'ERR_MISSING_ARGS'})
}

/**
 * The type of a value in Web IDL
 * @param value
 */
export function idlType(value: unknown): string {
    if (value === null) return 'Null'
    switch (typeof value) {
        case 'undefined':
            return 'Undefined'
        case 'boolean':
            return 'Boolean'
        case 'number':
            return 'Number'
        case 'string':
            return 'String'
        case 'symbol':
            return 'Symbol'
        case 'bigint':
            return 'BigInt'
        default:
            return 'Object'
    }
}

/**
 * boolean
 * @param value
 */
export const boolean: Converter<boolean> = (value: unknown): boolean => !!value

/**
 * A number of a value (toNumber of the conversions)
 * @param value
 * @param options
 */
function toNumber(value: unknown, options: ConversionOptions): number {
    switch (typeof value) {
        case 'number':
            return value
        case 'bigint':
            throw makeException('is a BigInt and cannot be converted to a number.', options)
        case 'symbol':
            throw makeException('is a Symbol and cannot be converted to a number.', options)
        default:
            return Number(value)
    }
}

/**
 * An unsigned integer of a size (unsigned short, unsigned long)
 * @param bitLength
 */
function integer(bitLength: number): Converter<number> {
    const upperBound: number = 2 ** bitLength - 1
    return (value: unknown, options: ConversionOptions = {}): number => {
        let number: number = toNumber(value, options)
        if (options.enforceRange) {
            if (!Number.isFinite(number)) throw makeException('is not a finite number.', options)
            number = Math.trunc(number)
            if (number < 0 || number > upperBound) throw makeException(`is outside the expected range of 0 to ${upperBound}.`, {...options, code: 'ERR_OUT_OF_RANGE'})
            return number
        }
        if (!Number.isFinite(number) || number === 0) return 0
        number = Math.trunc(number)
        if (number >= 0 && number <= upperBound) return number
        return number % 2 ** bitLength
    }
}

/**
 * unsigned short
 */
export const unsignedShort: Converter<number> = integer(16)

/**
 * unsigned long
 */
export const unsignedLong: Converter<number> = integer(32)

/**
 * octet
 */
export const octet: Converter<number> = integer(8)

/**
 * DOMString
 * @param value
 * @param options
 */
export const domString: Converter<string> = (value: unknown, options: ConversionOptions = {}): string => {
    if (typeof value === 'string') return value
    if (typeof value === 'symbol') throw makeException('is a Symbol and cannot be converted to a string.', options)
    return String(value)
}

/**
 * object
 * @param value
 * @param options
 */
export const object: Converter<object> = (value: unknown, options: ConversionOptions = {}): object => {
    if (idlType(value) !== 'Object') throw makeException('is not an object.', options)
    return value as object
}

/**
 * BufferSource: an ArrayBuffer, or a view on one which is not shared
 * @param value
 * @param options
 */
export const bufferSource: Converter<ArrayBuffer | ArrayBufferView> = (value: unknown, options: ConversionOptions = {}): ArrayBuffer | ArrayBufferView => {
    if (ArrayBuffer.isView(value)) {
        if (types.isSharedArrayBuffer(value.buffer)) throw makeException('is a view on a SharedArrayBuffer, which is not allowed.', options)
        return value
    }
    if (!types.isArrayBuffer(value)) throw makeException('is not instance of ArrayBuffer, Buffer, TypedArray, or DataView.', options)
    return value as ArrayBuffer
}

/**
 * A copy of the bytes of a BufferSource
 * @param source
 */
export function bytesOfSource(source: ArrayBuffer | ArrayBufferView): Uint8Array {
    return ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice() : new Uint8Array(source).slice()
}

/**
 * A sequence of values of a conversion
 * @param converter
 */
export function sequence<T>(converter: Converter<T>): Converter<T[]> {
    return (value: unknown, options: ConversionOptions = {}): T[] => {
        if (idlType(value) !== 'Object') throw makeException('can not be converted to sequence.', options)
        const iterator: Iterator<unknown> | undefined = (value as { [Symbol.iterator]?: () => Iterator<unknown> })?.[Symbol.iterator]?.()
        if (iterator === undefined) throw makeException('can not be converted to sequence.', options)
        const array: T[] = []
        while (true) {
            const result: IteratorResult<unknown> | undefined = iterator?.next?.()
            if (result === undefined) throw makeException('can not be converted to sequence.', options)
            if (result.done === true) break
            array.push(converter(result.value, {...options, context: `${options.context}[${array.length}]`}))
        }
        return array
    }
}

/**
 * An enumeration
 * @param name
 * @param values
 */
function enumeration(name: string, values: string[]): Converter<string> {
    const accepted: Set<string> = new Set(values)
    return (value: unknown, options: ConversionOptions = {}): string => {
        const text: string = String(value)
        if (!accepted.has(text)) throw makeException(`value '${text}' is not a valid enum value of type ${name}.`, {...options, code: 'ERR_INVALID_ARG_VALUE'})
        return text
    }
}

/**
 * KeyFormat
 */
export const keyFormat: Converter<string> = enumeration('KeyFormat', ['raw', 'raw-public', 'raw-seed', 'raw-secret', 'raw-private', 'pkcs8', 'spki', 'jwk'])

/**
 * sequence<KeyUsage>
 */
export const keyUsages: Converter<string[]> = sequence(enumeration('KeyUsage', ['encrypt', 'decrypt', 'sign', 'verify', 'deriveKey', 'deriveBits', 'wrapKey', 'unwrapKey', 'encapsulateBits', 'decapsulateBits', 'encapsulateKey', 'decapsulateKey']))

/**
 * AlgorithmIdentifier: an object, or a string
 * @param value
 * @param options
 */
export const algorithmIdentifier: Converter<object | string> = (value: unknown, options: ConversionOptions = {}): object | string => idlType(value) === 'Object' ? object(value, options) : domString(value, options)

/**
 * A member of a dictionary
 */
interface DictionaryMember {
    key: string
    converter: Converter<unknown>
    validator?: (value: any, dictionary: any) => void
    required?: boolean
}

/**
 * A dictionary: its members converted in the order of their names
 * @param name
 * @param members
 */
export function dictionary(name: string, members: DictionaryMember[]): Converter<Record<string, unknown>> {
    const hasRequiredKey: boolean = members.some((member: DictionaryMember): boolean => !!member.required)
    const sorted: DictionaryMember[] = [...members].sort((a: DictionaryMember, b: DictionaryMember): number => a.key === b.key ? 0 : a.key < b.key ? -1 : 1)
    return (value: unknown, options: ConversionOptions = {}): Record<string, unknown> => {
        const type: string = idlType(value)
        if (type !== 'Undefined' && type !== 'Null' && type !== 'Object') throw makeException('can not be converted to a dictionary', options)
        const converted: Record<string, unknown> = {}
        if (value == null && !hasRequiredKey) return converted
        for (const member of sorted) {
            const memberValue: unknown = value == null ? undefined : (value as Record<string, unknown>)[member.key]
            if (memberValue !== undefined) {
                const context: string = `'${member.key}' of '${name}'${options.context ? ` (${options.context})` : ''}`
                const idlValue: unknown = member.converter(memberValue, {...options, context: context})
                member.validator?.(idlValue, value)
                converted[member.key] = idlValue
            } else if (member.required) {
                throw makeException(`can not be converted to '${name}' because '${member.key}' is required in '${name}'.`, {...options, code: 'ERR_MISSING_OPTION'})
            }
        }
        return converted
    }
}

const NAME_MEMBER: DictionaryMember = {key: 'name', converter: domString, required: true}

/**
 * Algorithm: its name
 */
export const algorithmDictionary: Converter<Record<string, unknown>> = dictionary('Algorithm', [NAME_MEMBER])

const domStringMember = (key: string): DictionaryMember => ({key: key, converter: domString})

/**
 * JsonWebKey
 */
export const jsonWebKey: Converter<Record<string, unknown>> = dictionary('JsonWebKey', [
    domStringMember('kty'), domStringMember('use'), {key: 'key_ops', converter: sequence(domString)}, domStringMember('alg'), {key: 'ext', converter: boolean},
    domStringMember('crv'), domStringMember('x'), domStringMember('y'), domStringMember('d'), domStringMember('n'), domStringMember('e'), domStringMember('p'),
    domStringMember('q'), domStringMember('dp'), domStringMember('dq'), domStringMember('qi'), domStringMember('pub'), domStringMember('priv'),
    {key: 'oth', converter: sequence(dictionary('RsaOtherPrimesInfo', [domStringMember('r'), domStringMember('d'), domStringMember('t')]))}, domStringMember('k')
])

/**
 * Only hashes of the SHA family (ensureSHA of Node.js)
 * @param value
 * @param label
 */
function ensureSha(value: unknown, label: string): void {
    const refused: boolean = typeof value === 'string' ? !value.toLowerCase().startsWith('sha') : (value as { name?: { toLowerCase?: () => string } }).name?.toLowerCase?.().startsWith('sha') === false
    if (refused) throw domException(`Only SHA hashes are supported in ${label}`, 'NotSupportedError')
}

/**
 * The length of a key of a MAC (validateMacKeyLength of Node.js)
 * @param parameterName
 * @param zeroError
 */
function macKeyLength(parameterName: string, zeroError: string): (value: number) => void {
    return (value: number): void => {
        if (value === 0) throw domException(`${parameterName} cannot be 0`, zeroError)
        if (value % 8) throw domException(`Unsupported ${parameterName}`, 'NotSupportedError')
    }
}

const enforced = (convert: Converter<number>): Converter<number> => (value: unknown, options?: ConversionOptions): number => convert(value, {...options, enforceRange: true})

/**
 * The length of an AES key (AESLengthValidator of Node.js)
 * @param value
 */
function aesLength(value: number): void {
    if (value !== 128 && value !== 192 && value !== 256) throw domException('AES key length must be 128, 192, or 256 bits', 'OperationError')
}

/**
 * The largest buffer of the parameters (validateMaxBufferLength of Node.js)
 * @param value
 * @param name
 */
function maxBufferLength(value: ArrayBuffer | ArrayBufferView, name: string): void {
    if (value.byteLength > 2147483647) throw domException(`${name} must be less than 2147483648 bits`, 'OperationError')
}

/**
 * The named curves of WebCrypto
 */
const NAMED_CURVES: ReadonlySet<string> = new Set(['P-256', 'P-384', 'P-521'])

/**
 * The dictionaries of the parameters of the algorithms which are converted here; their members of the types
 * BufferSource and HashAlgorithmIdentifier normalized after
 * @param environment
 */
function parameterDictionaries(environment: IdlEnvironment): Record<string, { convert: Converter<Record<string, unknown>>, members?: Record<string, 'BufferSource' | 'HashAlgorithmIdentifier'> }> {
    const cryptoKey: Converter<object> = (value: unknown, options?: ConversionOptions): object => {
        if (!environment.isCryptoKey(value)) throw makeException('is not of type CryptoKey.', options)
        return value as object
    }
    return {
        ContextParams: {convert: dictionary('ContextParams', [NAME_MEMBER, {key: 'context', converter: bufferSource}]), members: {context: 'BufferSource'}},
        EcdhKeyDeriveParams: {
            convert: dictionary('EcdhKeyDeriveParams', [NAME_MEMBER, {
                key: 'public',
                converter: cryptoKey,
                required: true,
                validator: (value: object, given: { name: string }): void => {
                    if (environment.keyType(value) !== 'public') throw domException('algorithm.public must be a public key', 'InvalidAccessError')
                    if (environment.keyAlgorithmName(value).toLowerCase() !== given.name.toLowerCase()) throw domException('key algorithm mismatch', 'InvalidAccessError')
                }
            }])
        },
        EcKeyImportParams: {
            convert: dictionary('EcKeyImportParams', [NAME_MEMBER, {
                key: 'namedCurve',
                converter: domString,
                required: true,
                validator: (value: string): void => {
                    if (!NAMED_CURVES.has(value)) throw domException('Unrecognized namedCurve', 'NotSupportedError')
                }
            }]),
            members: {}
        },
        RsaHashedImportParams: {
            convert: dictionary('RsaHashedImportParams', [NAME_MEMBER, {key: 'hash', converter: algorithmIdentifier, required: true, validator: (value: unknown): void => ensureSha(value, 'RsaHashedImportParams')}]),
            members: {hash: 'HashAlgorithmIdentifier'}
        },
        HmacImportParams: {
            convert: dictionary('HmacImportParams', [NAME_MEMBER,
                {key: 'hash', converter: algorithmIdentifier, required: true, validator: (value: unknown): void => ensureSha(value, 'HmacImportParams')},
                {key: 'length', converter: enforced(unsignedLong), validator: macKeyLength('HmacImportParams.length', 'DataError')}
            ]),
            members: {hash: 'HashAlgorithmIdentifier'}
        },
        KmacImportParams: {convert: dictionary('KmacImportParams', [NAME_MEMBER, {key: 'length', converter: enforced(unsignedLong), validator: macKeyLength('KmacImportParams.length', 'DataError')}])},
        AesDerivedKeyParams: {convert: dictionary('AesDerivedKeyParams', [NAME_MEMBER, {key: 'length', converter: enforced(unsignedShort), required: true, validator: aesLength}])},
        AesKeyGenParams: {convert: dictionary('AesKeyGenParams', [NAME_MEMBER, {key: 'length', converter: enforced(unsignedShort), required: true, validator: aesLength}])},
        AeadParams: {
            convert: dictionary('AeadParams', [NAME_MEMBER,
                {
                    key: 'iv',
                    converter: bufferSource,
                    required: true,
                    validator: (value: ArrayBuffer | ArrayBufferView, given: { name: string }): void => {
                        switch (given.name.toLowerCase()) {
                            case 'chacha20-poly1305':
                                if (value.byteLength !== 12) throw domException('algorithm.iv must contain exactly 12 bytes', 'OperationError')
                                break
                            case 'aes-gcm':
                                maxBufferLength(value, 'algorithm.iv')
                                break
                            case 'aes-ocb':
                                if (value.byteLength > 15) throw domException('AES-OCB algorithm.iv must be no more than 15 bytes', 'OperationError')
                                break
                        }
                    }
                },
                {
                    key: 'tagLength',
                    converter: enforced(octet),
                    validator: (value: number, given: { name: string }): void => {
                        switch (given.name.toLowerCase()) {
                            case 'chacha20-poly1305':
                                if (value !== 128) throw domException(`${value} is not a valid ChaCha20-Poly1305 tag length`, 'OperationError')
                                break
                            case 'aes-gcm':
                                if (![32, 64, 96, 104, 112, 120, 128].includes(value)) throw domException(`${value} is not a valid AES-GCM tag length`, 'OperationError')
                                break
                            case 'aes-ocb':
                                if (![64, 96, 128].includes(value)) throw domException(`${value} is not a valid AES-OCB tag length`, 'OperationError')
                                break
                        }
                    }
                },
                {key: 'additionalData', converter: bufferSource, validator: (value: ArrayBuffer | ArrayBufferView): void => maxBufferLength(value, 'algorithm.additionalData')}
            ]),
            members: {iv: 'BufferSource', additionalData: 'BufferSource'}
        }
    }
}

/**
 * The algorithms of the WebCrypto of Node.js 24.11.1 (kAlgorithmDefinitions of lib/internal/crypto/util.js): for each,
 * its operations and the dictionary of their parameters (null: none)
 */
const ALGORITHMS: Record<string, Record<string, string | null>> = {
    'AES-CBC': {generateKey: 'AesKeyGenParams', exportKey: null, importKey: null, encrypt: 'AesCbcParams', decrypt: 'AesCbcParams', 'get key length': 'AesDerivedKeyParams'},
    'AES-CTR': {generateKey: 'AesKeyGenParams', exportKey: null, importKey: null, encrypt: 'AesCtrParams', decrypt: 'AesCtrParams', 'get key length': 'AesDerivedKeyParams'},
    'AES-GCM': {generateKey: 'AesKeyGenParams', exportKey: null, importKey: null, encrypt: 'AeadParams', decrypt: 'AeadParams', 'get key length': 'AesDerivedKeyParams'},
    'AES-KW': {generateKey: 'AesKeyGenParams', exportKey: null, importKey: null, 'get key length': 'AesDerivedKeyParams', wrapKey: null, unwrapKey: null},
    'AES-OCB': {generateKey: 'AesKeyGenParams', exportKey: null, importKey: null, encrypt: 'AeadParams', decrypt: 'AeadParams', 'get key length': 'AesDerivedKeyParams'},
    'Argon2d': {deriveBits: 'Argon2Params', 'get key length': null, importKey: null},
    'Argon2i': {deriveBits: 'Argon2Params', 'get key length': null, importKey: null},
    'Argon2id': {deriveBits: 'Argon2Params', 'get key length': null, importKey: null},
    'ChaCha20-Poly1305': {generateKey: null, exportKey: null, importKey: null, encrypt: 'AeadParams', decrypt: 'AeadParams', 'get key length': null},
    'cSHAKE128': {digest: 'CShakeParams'},
    'cSHAKE256': {digest: 'CShakeParams'},
    'ECDH': {generateKey: 'EcKeyGenParams', exportKey: null, importKey: 'EcKeyImportParams', deriveBits: 'EcdhKeyDeriveParams'},
    'ECDSA': {generateKey: 'EcKeyGenParams', exportKey: null, importKey: 'EcKeyImportParams', sign: 'EcdsaParams', verify: 'EcdsaParams'},
    'Ed25519': {generateKey: null, exportKey: null, importKey: null, sign: null, verify: null},
    'Ed448': {generateKey: null, exportKey: null, importKey: null, sign: 'ContextParams', verify: 'ContextParams'},
    'HKDF': {importKey: null, deriveBits: 'HkdfParams', 'get key length': null},
    'HMAC': {generateKey: 'HmacKeyGenParams', exportKey: null, importKey: 'HmacImportParams', sign: null, verify: null, 'get key length': 'HmacImportParams'},
    'KMAC128': {generateKey: 'KmacKeyGenParams', exportKey: null, importKey: 'KmacImportParams', sign: 'KmacParams', verify: 'KmacParams', 'get key length': 'KmacImportParams'},
    'KMAC256': {generateKey: 'KmacKeyGenParams', exportKey: null, importKey: 'KmacImportParams', sign: 'KmacParams', verify: 'KmacParams', 'get key length': 'KmacImportParams'},
    'ML-DSA-44': {generateKey: null, exportKey: null, importKey: null, sign: 'ContextParams', verify: 'ContextParams'},
    'ML-DSA-65': {generateKey: null, exportKey: null, importKey: null, sign: 'ContextParams', verify: 'ContextParams'},
    'ML-DSA-87': {generateKey: null, exportKey: null, importKey: null, sign: 'ContextParams', verify: 'ContextParams'},
    'ML-KEM-512': {generateKey: null, exportKey: null, importKey: null, encapsulate: null, decapsulate: null},
    'ML-KEM-768': {generateKey: null, exportKey: null, importKey: null, encapsulate: null, decapsulate: null},
    'ML-KEM-1024': {generateKey: null, exportKey: null, importKey: null, encapsulate: null, decapsulate: null},
    'PBKDF2': {importKey: null, deriveBits: 'Pbkdf2Params', 'get key length': null},
    'RSA-OAEP': {generateKey: 'RsaHashedKeyGenParams', exportKey: null, importKey: 'RsaHashedImportParams', encrypt: 'RsaOaepParams', decrypt: 'RsaOaepParams'},
    'RSA-PSS': {generateKey: 'RsaHashedKeyGenParams', exportKey: null, importKey: 'RsaHashedImportParams', sign: 'RsaPssParams', verify: 'RsaPssParams'},
    'RSASSA-PKCS1-v1_5': {generateKey: 'RsaHashedKeyGenParams', exportKey: null, importKey: 'RsaHashedImportParams', sign: null, verify: null},
    'SHA-1': {digest: null},
    'SHA-256': {digest: null},
    'SHA-384': {digest: null},
    'SHA-512': {digest: null},
    'SHA3-256': {digest: null},
    'SHA3-384': {digest: null},
    'SHA3-512': {digest: null},
    'X25519': {generateKey: null, exportKey: null, importKey: null, deriveBits: 'EcdhKeyDeriveParams'},
    'X448': {generateKey: null, exportKey: null, importKey: null, deriveBits: 'EcdhKeyDeriveParams'}
}

/**
 * The algorithms Node.js warns about when they are normalized, of those implemented here
 */
const EXPERIMENTAL: ReadonlySet<string> = new Set(['Ed448', 'X448'])

/**
 * The normalization of the algorithms (normalizeAlgorithm of Node.js), for an environment
 * @param environment
 */
export function algorithmNormalization(environment: IdlEnvironment): (algorithm: unknown, operation: string) => NormalizedAlgorithm {
    const dictionaries = parameterDictionaries(environment)
    const normalize = (algorithm: unknown, operation: string): NormalizedAlgorithm => {
        if (typeof algorithm === 'string') return normalize({name: algorithm}, operation)
        const initial: Record<string, unknown> = algorithmDictionary(algorithm, {prefix: 'Failed to normalize algorithm', context: 'passed algorithm'})
        let name: string = initial.name as string
        let desiredType: string | null | undefined
        for (const registered of Object.keys(ALGORITHMS)) {
            if (!Object.hasOwn(ALGORITHMS[registered], operation) || registered.toUpperCase() !== name.toUpperCase()) continue
            const parameters: string | null = ALGORITHMS[registered][operation]
            name = registered
            if (EXPERIMENTAL.has(registered)) environment.experimental(registered)
            desiredType = parameters
        }
        if (desiredType === undefined) throw domException('Unrecognized algorithm name', 'NotSupportedError')
        if (desiredType === null) return {name: name}
        const parameters = dictionaries[desiredType]
        //The parameters of the other algorithms are checked by the runtime, which their calls reach
        if (!parameters) return {name: name}
        const normalized: NormalizedAlgorithm = parameters.convert(algorithm, {prefix: 'Failed to normalize algorithm', context: 'passed algorithm'}) as NormalizedAlgorithm
        normalized.name = name
        for (const [member, type] of Object.entries(parameters.members ?? {})) {
            const value: unknown = normalized[member]
            if (type === 'BufferSource' && value) normalized[member] = bytesOfSource(value as ArrayBuffer | ArrayBufferView)
            else if (type === 'HashAlgorithmIdentifier') normalized[member] = normalize(value, 'digest')
        }
        return normalized
    }
    return normalize
}

/**
 * The size of a block of a hash, in bits (getBlockSize of Node.js)
 * @param name
 */
function blockSize(name: string | undefined): number | undefined {
    switch (name) {
        case 'SHA-1':
        case 'SHA-256':
            return 512
        case 'SHA-384':
        case 'SHA-512':
            return 1024
        case 'SHA3-256':
        case 'SHA3-384':
        case 'SHA3-512':
            throw domException('Explicit algorithm length member is required', 'NotSupportedError')
    }
    return undefined
}

/**
 * The length of the key of an algorithm, in bits, that deriveKey derives (getKeyLength of Node.js): null for the whole
 * of the bits derived
 * @param algorithm
 */
export function keyLength(algorithm: NormalizedAlgorithm): number | null | undefined {
    const {name, length, hash} = algorithm as { name: string, length?: unknown, hash?: { name?: string } }
    switch (name) {
        case 'AES-CTR':
        case 'AES-CBC':
        case 'AES-GCM':
        case 'AES-OCB':
        case 'AES-KW':
            if (length !== 128 && length !== 192 && length !== 256) throw domException('Invalid key length', 'OperationError')
            return length
        case 'HMAC':
            if (length === undefined) return blockSize(hash?.name)
            if (typeof length === 'number' && length !== 0) return length
            throw domException('Invalid key length', 'OperationError')
        case 'KMAC128':
        case 'KMAC256':
            if (typeof length === 'number') return length
            return name === 'KMAC128' ? 128 : 256
        case 'HKDF':
        case 'PBKDF2':
        case 'Argon2d':
        case 'Argon2i':
        case 'Argon2id':
            return null
        case 'ChaCha20-Poly1305':
            return 256
    }
    return undefined
}
