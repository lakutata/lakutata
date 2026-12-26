/**
 * The WebCrypto (SubtleCrypto) of the keys the runtime lacks, Ed448, X448 and AES-OCB, as the WebCrypto of Node.js
 * 24.11.1 has them: ported from lib/internal/crypto/webcrypto.js, cfrg.js, aes.js, diffiehellman.js and keys.js of
 * Node.js (MIT, see THIRD_PARTY_NOTICES.md). The calls given one of their keys or algorithms come here; what they need of the other
 * algorithms (the encryption of wrapKey and unwrapKey, the keys deriveKey makes) is done by the runtime, given bytes:
 * the raw key of an HMAC key carries them through its wrapKey and unwrapKey, whose checks of the keys stay its own.
 */
import {invalidArgType, nodeError} from '../internal/NodeErrors.js'
import {CURVE_OPERATIONS} from './Curves.js'
import {type KeyLookup, materialOf, type NativeKeyCheck, publicMaterial} from './JsKeys.js'
import {type KeyMaterial, writePkcs8, writeSpki} from './KeyFormats.js'
import {generateKeyPairSync, type GenerationNatives} from './KeyGeneration.js'
import {sharedSecret} from './KeyAgreement.js'
import {namesJsAlgorithm} from './Routing.js'
import {signData, type SignatureNatives, verifyData} from './Signatures.js'
import {algorithmIdentifier, algorithmNormalization, boolean, bufferSource, bytesOfSource, type ConversionOptions, domException, domString, invalidThis, jsonWebKey, keyFormat, keyLength, type NormalizedAlgorithm, keyUsages, makeException, requiredArguments, unsignedLong} from './WebIdl.js'

type AnyFunction = (...args: any[]) => any

/**
 * The state of a CryptoKey made here: its key, its algorithm, its usages
 */
export interface CryptoKeyState {
    /**
     * The key of an asymmetric algorithm (Ed448, X448)
     */
    material?: KeyMaterial
    /**
     * The key of a secret one (AES-OCB)
     */
    secret?: Uint8Array
    algorithm: { name: string, length?: number }
    usages: string[]
    extractable: boolean
    /**
     * Its KeyObject (`KeyObject.from()`), given by the host when it makes the CryptoKey without one
     */
    keyObject?: object
}

/**
 * What the WebCrypto of the keys made here uses of the runtime
 */
export interface WebCryptoHost {
    /**
     * The SubtleCrypto of the runtime (crypto.subtle)
     */
    subtle: object
    /**
     * The class SubtleCrypto (its static supports)
     */
    SubtleCrypto: unknown
    /**
     * The prototype of the CryptoKeys
     */
    cryptoKeyPrototype: object
    /**
     * The methods of the runtime's SubtleCrypto (generateKey, importKey…, and the static supports), before the patch
     */
    native: Record<string, AnyFunction | undefined>
    natives: SignatureNatives & GenerationNatives & { createSecretKey(key: Uint8Array): object }
    lookup: KeyLookup
    isNativeKey: NativeKeyCheck
    /**
     * The state of a CryptoKey made here
     * @param value
     */
    stateOf(value: unknown): CryptoKeyState | undefined
    /**
     * Make a CryptoKey of a state
     * @param state
     */
    cryptoKey(state: CryptoKeyState): object
    /**
     * Make a KeyObject of a key
     * @param material
     */
    keyObject(material: KeyMaterial): object
    /**
     * Warn once of an experimental feature, as Node.js does
     * @param feature
     */
    experimental(feature: string): void
}

/**
 * The WebCrypto of the keys made here: the methods of SubtleCrypto and its static supports (given what they are called
 * on and their arguments), and the toCryptoKey of their key objects
 */
export interface WebCryptoOperations {
    methods: Record<string, (self: unknown, args: unknown[]) => Promise<unknown>>
    supports(self: unknown, args: unknown[]): boolean
    toCryptoKey(keyObject: object, material: KeyMaterial, args: unknown[]): object
    /**
     * The toCryptoKey of a secret key object of the runtime, for an algorithm implemented here (AES-OCB)
     */
    secretToCryptoKey(keyObject: object, args: unknown[]): object
}

/**
 * What is read of a CryptoKey, made here or by the runtime
 */
interface KeyInfo {
    type: string
    name: string
    usages: readonly string[]
    state?: CryptoKeyState
}

/**
 * The masks of the last byte of derived bits whose length is not a multiple of 8
 */
const MASKS: (number | undefined)[] = [undefined, 0b10000000, 0b11000000, 0b11100000, 0b11110000, 0b11111000, 0b11111100, 0b11111110]

/**
 * The flags of the operations of a JWK (key_ops)
 */
const KEY_OPERATIONS: Map<string, number> = new Map([['sign', 1], ['verify', 2], ['encrypt', 3], ['decrypt', 4], ['wrapKey', 5], ['unwrapKey', 6], ['deriveKey', 7], ['deriveBits', 8]])

/**
 * The operations SubtleCrypto.supports() knows
 */
const OPERATIONS: ReadonlySet<string> = new Set(['decapsulateBits', 'decapsulateKey', 'decrypt', 'deriveBits', 'deriveKey', 'digest', 'encapsulateBits', 'encapsulateKey', 'encrypt', 'exportKey', 'generateKey', 'getPublicKey', 'importKey', 'sign', 'unwrapKey', 'verify', 'wrapKey'])

/**
 * The key of an HMAC key, which carries bytes through the wrapKey and unwrapKey of the runtime
 */
const CARRIER: { name: string, hash: string } = {name: 'HMAC', hash: 'SHA-256'}

/**
 * The reason of the failures of the operations
 */
const OPERATION_FAILED: string = 'The operation failed for an operation-specific reason'

/**
 * Whether a set holds a value not in a list (hasAnyNotIn of Node.js)
 * @param set
 * @param checks
 */
function hasAnyNotIn(set: Iterable<string>, checks: string[]): boolean {
    for (const value of set) if (!checks.includes(value)) return true
    return false
}

/**
 * The usages of a set which are in a list, in its order (getUsagesUnion of Node.js)
 * @param set
 * @param usages
 */
function usagesUnion(set: Set<string>, ...usages: string[]): string[] {
    return usages.filter((usage: string): boolean => set.has(usage))
}

/**
 * The key usages in the order of the Web Cryptography API, in which Node.js 24.24 keeps the usages of a key
 * (kCanonicalUsageOrder)
 */
const USAGE_ORDER: readonly string[] = ['encrypt', 'decrypt', 'sign', 'verify', 'deriveKey', 'deriveBits', 'wrapKey', 'unwrapKey', 'encapsulateKey', 'encapsulateBits', 'decapsulateKey', 'decapsulateBits']

/**
 * The usages of a key as Node.js 24.24 keeps them: each once, in the order of the Web Cryptography API
 * @param usages
 */
function canonicalUsages(usages: readonly string[]): string[] {
    return USAGE_ORDER.filter((usage: string): boolean => usages.includes(usage))
}

/**
 * A fresh ArrayBuffer of bytes, of their size
 * @param bytes
 */
function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
    const buffer: ArrayBuffer = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(buffer).set(bytes)
    return buffer
}

/**
 * Whether a name of an algorithm is one of those implemented here
 * @param name
 */
function isJsAlgorithm(name: string): name is 'Ed448' | 'X448' {
    return name === 'Ed448' || name === 'X448'
}

/**
 * The ciphers of the runtime (AES-OCB patched in) an AES-OCB key encrypts and decrypts with
 */
interface OcbNatives {
    createCipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array, options: { authTagLength: number }): OcbCipher
    createDecipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array, options: { authTagLength: number }): OcbCipher
}

/**
 * A cipher object of AES-OCB
 */
interface OcbCipher {
    setAAD(data: Uint8Array): unknown
    setAuthTag(tag: Uint8Array): unknown
    getAuthTag(): Uint8Array
    update(data: Uint8Array): Uint8Array
    final(): Uint8Array
}

/**
 * The usages of an AES key (but AES-KW)
 */
const AES_USAGES: string[] = ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt']

/**
 * Check the length of an AES key (validateKeyLength of aes.js)
 * @param length In bits
 */
function validateAesLength(length: number): void {
    if (length !== 128 && length !== 192 && length !== 256) throw domException('Invalid key length', 'DataError')
}

/**
 * The usages a key of an algorithm may have (verifyAcceptableCfrgKeyUse of Node.js)
 * @param name
 * @param isPublic
 * @param usages
 */
function verifyCfrgUsages(name: string, isPublic: boolean, usages: Set<string>): void {
    let allowed: string[]
    switch (name) {
        case 'X25519':
        case 'X448':
            allowed = isPublic ? [] : ['deriveKey', 'deriveBits']
            break
        case 'Ed25519':
        case 'Ed448':
            allowed = isPublic ? ['verify'] : ['sign']
            break
        default:
            throw domException('The algorithm is not supported', 'NotSupportedError')
    }
    if (hasAnyNotIn(usages, allowed)) throw domException(`Unsupported key usage for a ${name} key`, 'SyntaxError')
}

/**
 * The key_ops of a JWK, checked against the usages (validateKeyOps of Node.js)
 * @param keyOps
 * @param usages
 */
function validateKeyOps(keyOps: unknown, usages: Set<string>): void {
    if (keyOps === undefined) return
    if (!Array.isArray(keyOps)) throw invalidArgType('keyData.key_ops', 'an instance of Array', keyOps)
    let flags: number = 0
    for (const operation of keyOps) {
        const flag: number | undefined = KEY_OPERATIONS.get(operation)
        if (flag === undefined) continue
        if (flags & (1 << flag)) throw domException('Duplicate key operation', 'DataError')
        flags |= 1 << flag
    }
    for (const usage of usages) if (!keyOps.includes(usage)) throw domException('Key operations and usage mismatch', 'DataError')
}

/**
 * A raw key of Ed448 or X448 (createCFRGRawKey of Node.js)
 * @param name
 * @param data
 * @param isPublic
 */
function rawKey(name: 'Ed448' | 'X448', data: Uint8Array, isPublic: boolean): KeyMaterial {
    const size: number = name === 'Ed448' ? 57 : 56
    if (data.byteLength !== size) throw domException(`${name} raw keys must be exactly ${size}-bytes`, 'DataError')
    const kind: 'ed448' | 'x448' = name === 'Ed448' ? 'ed448' : 'x448'
    if (isPublic) return {kind: kind, type: 'public', publicKey: data}
    return {kind: kind, type: 'private', privateKey: data, publicKey: CURVE_OPERATIONS.publicKeyOf(kind, data)}
}

/**
 * Bytes equal
 * @param a
 * @param b
 */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength))
}

/**
 * The WebCrypto of the keys made here, on a host
 * @param host
 */
export function createWebCrypto(host: WebCryptoHost): WebCryptoOperations {
    const info = (key: object): KeyInfo => {
        const state: CryptoKeyState | undefined = host.stateOf(key)
        if (state) return {type: state.material?.type ?? 'secret', name: state.algorithm.name, usages: state.usages, state: state}
        const native = key as { type: string, algorithm: { name: string }, usages: string[] }
        return {type: native.type, name: native.algorithm.name, usages: native.usages}
    }
    const isCryptoKey = (value: unknown): boolean => value !== null && (typeof value === 'object' || typeof value === 'function') && Object.prototype.isPrototypeOf.call(host.cryptoKeyPrototype, value)
    const normalize = algorithmNormalization({
        isCryptoKey: isCryptoKey,
        keyType: (key: object): string => info(key).type,
        keyAlgorithmName: (key: object): string => info(key).name,
        experimental: (name: string): void => host.experimental(`The ${name} Web Crypto API algorithm`)
    })
    const cryptoKeyArgument = (value: unknown, options: ConversionOptions): object => {
        if (!isCryptoKey(value)) throw makeException('is not of type CryptoKey.', options)
        return value as object
    }
    const checkThis = (self: unknown): void => {
        if (self !== host.subtle) throw invalidThis('SubtleCrypto')
    }
    const native = (method: string, args: unknown[]): Promise<unknown> => Promise.resolve(Reflect.apply(host.native[method]!, host.subtle, args))
    const cryptoKey = (material: KeyMaterial, name: string, usages: string[], extractable: boolean, keyObject?: object): object => host.cryptoKey({material: material, algorithm: {name: name}, usages: canonicalUsages(usages), extractable: extractable, keyObject: keyObject})

    /**
     * The key of DER of a type, read as the runtime's createPublicKey or createPrivateKey reads it
     * @param data
     * @param type
     */
    const derKey = (data: ArrayBuffer | ArrayBufferView, type: 'spki' | 'pkcs8'): { material?: KeyMaterial, asymmetricKeyType: string } => {
        const input = {key: Buffer.from(bytesOfSource(data)), format: 'der', type: type}
        try {
            const material: KeyMaterial | undefined = materialOf(input, type === 'spki' ? 'createPublic' : 'createPrivate', host.natives, host.lookup, host.isNativeKey)
            if (material) return {material: material, asymmetricKeyType: material.kind}
            const key = (type === 'spki' ? host.natives.createPublicKey(input as never) : host.natives.createPrivateKey(input as never)) as { asymmetricKeyType: string }
            return {asymmetricKeyType: key.asymmetricKeyType}
        } catch (error) {
            throw domException('Invalid keyData', 'DataError', error)
        }
    }

    /**
     * Import a key of Ed448 or X448 (cfrgImportKey of Node.js); undefined for a format it has not
     * @param format
     * @param keyData
     * @param algorithm
     * @param extractable
     * @param usages
     */
    const cfrgImport = (format: string, keyData: unknown, algorithm: NormalizedAlgorithm, extractable: boolean, usages: string[]): { key: object, type: string } | undefined => {
        const name = algorithm.name as 'Ed448' | 'X448'
        const usageSet: Set<string> = new Set(usages)
        let material: KeyMaterial | undefined
        let asymmetricKeyType: string
        switch (format) {
            case 'spki':
            case 'pkcs8': {
                verifyCfrgUsages(name, format === 'spki', usageSet)
                const read = derKey(keyData as ArrayBuffer | ArrayBufferView, format)
                material = read.material
                asymmetricKeyType = read.asymmetricKeyType
                break
            }
            case 'jwk': {
                const jwk = keyData as Record<string, unknown>
                if (!jwk.kty) throw domException('Invalid keyData', 'DataError')
                if (jwk.kty !== 'OKP') throw domException('Invalid JWK "kty" Parameter', 'DataError')
                if (jwk.crv !== name) throw domException('JWK "crv" Parameter and algorithm name mismatch', 'DataError')
                const isPublic: boolean = jwk.d === undefined
                if (usageSet.size > 0 && jwk.use !== undefined && jwk.use !== (name === 'Ed448' ? 'sig' : 'enc')) throw domException('Invalid JWK "use" Parameter', 'DataError')
                validateKeyOps(jwk.key_ops, usageSet)
                if (jwk.ext !== undefined && jwk.ext === false && extractable === true) throw domException('JWK "ext" Parameter and extractable mismatch', 'DataError')
                if (jwk.alg !== undefined && name === 'Ed448' && jwk.alg !== name && jwk.alg !== 'EdDSA') throw domException('JWK "alg" does not match the requested algorithm', 'DataError')
                if (!isPublic && typeof jwk.x !== 'string') throw domException('Invalid JWK', 'DataError')
                verifyCfrgUsages(name, isPublic, usageSet)
                try {
                    const publicKey: KeyMaterial = rawKey(name, new Uint8Array(Buffer.from(jwk.x as string, 'base64')), true)
                    if (isPublic) {
                        material = publicKey
                    } else {
                        material = rawKey(name, new Uint8Array(Buffer.from(jwk.d as string, 'base64')), false)
                        if (!sameBytes(material.publicKey, publicKey.publicKey)) throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_JWK', 'Invalid JWK data')
                    }
                } catch (error) {
                    throw domException('Invalid keyData', 'DataError', error)
                }
                asymmetricKeyType = material.kind
                break
            }
            case 'raw': {
                verifyCfrgUsages(name, true, usageSet)
                material = rawKey(name, bytesOfSource(keyData as ArrayBuffer | ArrayBufferView), true)
                asymmetricKeyType = material.kind
                break
            }
            default:
                return undefined
        }
        if (asymmetricKeyType !== name.toLowerCase() || !material) throw domException('Invalid key type', 'DataError')
        return {key: cryptoKey(material, name, usages, extractable), type: material.type}
    }

    /**
     * The CryptoKey of an AES-OCB key, of its bytes
     * @param bytes
     * @param usages
     * @param extractable
     * @param keyObject Its key object, when the key is one
     */
    const secretKey = (bytes: Uint8Array, usages: string[], extractable: boolean, keyObject?: object): object => host.cryptoKey({
        secret: bytes,
        algorithm: {name: 'AES-OCB', length: bytes.length * 8},
        usages: canonicalUsages(usages),
        extractable: extractable,
        keyObject: keyObject ?? host.natives.createSecretKey(bytes)
    })

    /**
     * Import an AES-OCB key (aesImportKey of Node.js): its usages, its bytes of a format (raw-secret, jwk, a key object),
     * not raw; undefined for another format
     * @param format
     * @param keyData
     * @param extractable
     * @param usages
     */
    const ocbImport = (format: string, keyData: unknown, extractable: boolean, usages: string[]): object | undefined => {
        const usageSet: Set<string> = new Set(usages)
        if (hasAnyNotIn(usageSet, AES_USAGES)) throw domException('Unsupported key usage for an AES key', 'SyntaxError')
        switch (format) {
            case 'KeyObject': {
                const bytes: Uint8Array = new Uint8Array((keyData as { export(): Uint8Array }).export())
                validateAesLength(bytes.length * 8)
                return secretKey(bytes, usages, extractable, keyData as object)
            }
            case 'raw-secret': {
                const bytes: Uint8Array = Uint8Array.from(bytesOfSource(keyData as ArrayBuffer | ArrayBufferView))
                validateAesLength(bytes.length * 8)
                return secretKey(bytes, usages, extractable)
            }
            case 'jwk': {
                const jwk = keyData as Record<string, unknown>
                if (!jwk.kty) throw domException('Invalid keyData', 'DataError')
                if (jwk.kty !== 'oct') throw domException('Invalid JWK "kty" Parameter', 'DataError')
                if (usageSet.size > 0 && jwk.use !== undefined && jwk.use !== 'enc') throw domException('Invalid JWK "use" Parameter', 'DataError')
                validateKeyOps(jwk.key_ops, usageSet)
                if (jwk.ext !== undefined && jwk.ext === false && extractable === true) throw domException('JWK "ext" Parameter and extractable mismatch', 'DataError')
                if (typeof jwk.k !== 'string') throw domException('Invalid keyData', 'DataError', nodeError(TypeError, 'ERR_CRYPTO_INVALID_JWK', 'Invalid JWK secret key format'))
                const bytes: Uint8Array = new Uint8Array(Buffer.from(jwk.k, 'base64url'))
                validateAesLength(bytes.length * 8)
                if (jwk.alg !== undefined && jwk.alg !== `A${bytes.length * 8}OCB`) throw domException('JWK "alg" does not match the requested algorithm', 'DataError')
                return secretKey(bytes, usages, extractable)
            }
            default:
                return undefined
        }
    }

    /**
     * Import a key (importKeySync of Node.js), of an algorithm implemented here
     * @param format
     * @param keyData
     * @param algorithm
     * @param extractable
     * @param usages
     */
    const importKeySync = (format: string, keyData: unknown, algorithm: NormalizedAlgorithm, extractable: boolean, usages: string[]): object => {
        if (algorithm.name === 'AES-OCB') {
            const key: object | undefined = ocbImport(format, keyData, extractable, usages)
            if (!key) throw domException(`Unable to import ${algorithm.name} using ${format} format`, 'NotSupportedError')
            if (usages.length === 0) throw domException('Usages cannot be empty when importing a secret key.', 'SyntaxError')
            return key
        }
        //raw-public is raw; the keys of Ed448 and X448 are not of raw-secret (from Node.js 24.24)
        const aliased: string = format === 'raw-public' ? 'raw' : format
        const result = cfrgImport(aliased, keyData, algorithm, extractable, usages)
        if (!result) throw domException(`Unable to import ${algorithm.name} using ${aliased} format`, 'NotSupportedError')
        if (result.type === 'private' && usages.length === 0) throw domException(`Usages cannot be empty when importing a ${result.type} key.`, 'SyntaxError')
        return result.key
    }

    /**
     * The JWK of a key (exportKeyJWK of Node.js)
     * @param state
     */
    const jwkOf = (state: CryptoKeyState): Record<string, unknown> => {
        const {algorithm} = state
        const material: KeyMaterial = state.material!
        //The members in the order of Node.js 24.24
        const jwk: Record<string, unknown> = {key_ops: [...state.usages], ext: state.extractable}
        if (algorithm.name === 'Ed448') jwk.alg = algorithm.name
        jwk.kty = 'OKP'
        jwk.crv = algorithm.name
        jwk.x = Buffer.from(material.publicKey).toString('base64url')
        if (material.type === 'private') jwk.d = Buffer.from(material.privateKey!).toString('base64url')
        return jwk
    }

    /**
     * Export a key made here (exportKey of Node.js, its arguments converted)
     * @param format
     * @param state
     */
    const exportOf = (format: string, state: CryptoKeyState): ArrayBuffer | Record<string, unknown> => {
        const {material, algorithm} = state
        try {
            normalize(algorithm, 'exportKey')
        } catch {
            throw domException(`${algorithm.name} key export is not supported`, 'NotSupportedError')
        }
        if (!state.extractable) throw domException('key is not extractable', 'InvalidAccessException')
        //An AES-OCB key: raw-secret and JWK only
        if (state.secret) {
            if (format === 'raw-secret') return arrayBuffer(state.secret)
            if (format === 'jwk') return {key_ops: [...state.usages], ext: state.extractable, alg: `A${state.secret.length * 8}OCB`, kty: 'oct', k: Buffer.from(state.secret).toString('base64url')}
            throw domException(`Unable to export ${algorithm.name} secret key using ${format} format`, 'NotSupportedError')
        }
        if (!material) throw domException(`Unable to export ${algorithm.name} key using ${format} format`, 'NotSupportedError')
        let result: ArrayBuffer | Record<string, unknown> | undefined
        switch (format) {
            case 'spki':
                if (material.type === 'public') result = arrayBuffer(writeSpki(material))
                break
            case 'pkcs8':
                if (material.type === 'private') result = arrayBuffer(writePkcs8(material))
                break
            case 'jwk':
                result = jwkOf(state)
                break
            case 'raw-public':
            case 'raw':
                if (material.type === 'public') result = arrayBuffer(material.publicKey)
                break
        }
        if (!result) throw domException(`Unable to export ${algorithm.name} ${material.type} key using ${format} format`, 'NotSupportedError')
        return result
    }

    /**
     * Sign or verify with a key of Ed448 (signVerify and eddsaSignVerify of Node.js)
     * @param args
     * @param algorithm
     * @param key
     * @param data
     * @param signature
     */
    const signVerify = (args: unknown[], algorithm: unknown, key: object, data: ArrayBuffer | ArrayBufferView, signature?: ArrayBuffer | ArrayBufferView): Promise<unknown> | ArrayBuffer | boolean => {
        const usage: string = signature === undefined ? 'sign' : 'verify'
        const normalized: NormalizedAlgorithm = normalize(algorithm, usage)
        const keyInfo: KeyInfo = info(key)
        if (!keyInfo.usages.includes(usage) || normalized.name !== keyInfo.name) throw domException(`Unable to use this key to ${usage}`, 'InvalidAccessError')
        //Both of the runtime: its own call
        if (!keyInfo.state) return native(usage, args)
        const type: string = signature === undefined ? 'private' : 'public'
        if (keyInfo.type !== type) throw domException(`Key must be a ${type} key`, 'InvalidAccessError')
        const options = {padding: undefined, saltLength: undefined, dsaEncoding: 'der' as const, context: normalized.context as Uint8Array | undefined}
        try {
            if (signature === undefined) return arrayBuffer(signData(host.natives, undefined, bytesOfSource(data), keyInfo.state.material!, options))
            return verifyData(host.natives, undefined, bytesOfSource(data), keyInfo.state.material!, bytesOfSource(signature), options)
        } catch (error) {
            throw domException(OPERATION_FAILED, 'OperationError', error)
        }
    }

    /**
     * The bits of an X448 agreement (ecdhDeriveBits of Node.js)
     * @param algorithm
     * @param base
     * @param length
     */
    const ecdhDeriveBits = (algorithm: NormalizedAlgorithm, base: KeyInfo, length: number | null | undefined): ArrayBuffer => {
        if (base.type !== 'private') throw domException('baseKey must be a private key', 'InvalidAccessError')
        const publicInfo: KeyInfo = info(algorithm.public as object)
        if (publicInfo.name !== base.name) throw domException('The public and private keys must be of the same type', 'InvalidAccessError')
        let bits: Uint8Array
        try {
            bits = sharedSecret(base.state!.material!, publicInfo.state!.material!, ['x448', 'x448'])
        } catch (error) {
            //The failure of the job: OpenSSL's error, without its code
            throw domException(OPERATION_FAILED, 'OperationError', new Error((error as Error).message))
        }
        if (length === null || length === undefined) return arrayBuffer(bits)
        const sliceLength: number = Math.ceil(length / 8)
        if (bits.byteLength < sliceLength) throw domException('derived bit length is too small', 'OperationError')
        const slice: Uint8Array = bits.slice(0, sliceLength)
        const mod: number = length % 8
        if (mod !== 0) slice[sliceLength - 1] = slice[sliceLength - 1] & (MASKS[mod] as number)
        return arrayBuffer(slice)
    }

    /**
     * The check of the key of an encryption, a wrapping or an unwrapping (cipherOrWrap of Node.js)
     * @param algorithm
     * @param key
     * @param operation
     */
    const checkCipherKey = (algorithm: NormalizedAlgorithm, key: object, operation: string): void => {
        const keyInfo: KeyInfo = info(key)
        if (keyInfo.name !== algorithm.name || !keyInfo.usages.includes(operation)) throw domException('The requested operation is not valid for the provided key', 'InvalidAccessError')
    }

    /**
     * Encrypt or decrypt with an AES-OCB key (asyncAesOcbCipher of Node.js): the tag (of 128 bits by default) after the
     * ciphertext; the failures of the cipher of the package, as the failures of the job of Node.js
     * @param operation
     * @param algorithm
     * @param state
     * @param data
     */
    const ocbCipher = (operation: 'encrypt' | 'decrypt', algorithm: NormalizedAlgorithm, state: CryptoKeyState, data: ArrayBuffer | ArrayBufferView): ArrayBuffer => {
        const tagLength: number = ((algorithm.tagLength as number | undefined) ?? 128) / 8
        let input: Uint8Array = bytesOfSource(data)
        let tag: Uint8Array | undefined
        if (operation === 'decrypt') {
            tag = input.slice(input.length - tagLength)
            if (tagLength > tag.byteLength) throw domException('The provided data is too small.', 'OperationError')
            input = input.subarray(0, input.length - tagLength)
        }
        const name: string = `aes-${state.secret!.length * 8}-ocb`
        const iv: Uint8Array = bytesOfSource(algorithm.iv as ArrayBuffer | ArrayBufferView)
        const natives: OcbNatives = host.natives as unknown as OcbNatives
        let made: OcbCipher
        try {
            made = operation === 'encrypt' ? natives.createCipheriv(name, state.secret!, iv, {authTagLength: tagLength}) : natives.createDecipheriv(name, state.secret!, iv, {authTagLength: tagLength})
        } catch (error) {
            throw domException(OPERATION_FAILED, 'OperationError', error)
        }
        try {
            if (algorithm.additionalData !== undefined) made.setAAD(bytesOfSource(algorithm.additionalData as ArrayBuffer | ArrayBufferView))
            if (tag) made.setAuthTag(tag)
            const output: Buffer = Buffer.concat([made.update(input), made.final()])
            return arrayBuffer(operation === 'encrypt' ? Buffer.concat([output, made.getAuthTag()]) : output)
        } catch {
            //The failure of the job of Node.js: an error without a code
            throw domException(OPERATION_FAILED, 'OperationError', new Error('Cipher job failed'))
        }
    }

    /**
     * The bits of a key of another algorithm a derivation gives (a key of the runtime, of HMAC, carries them)
     * @param algorithm The derivation, as given
     * @param baseKey
     * @param length
     */
    const derivedBits = async (algorithm: unknown, baseKey: object, length: number): Promise<ArrayBuffer> => {
        const carrier: unknown = await native('deriveKey', [algorithm, baseKey, {...CARRIER, length: length}, true, ['sign']])
        return await native('exportKey', ['raw', carrier]) as ArrayBuffer
    }

    /**
     * The toCryptoKey of a secret key object of the runtime, for AES-OCB (toCryptoKey of SecretKeyObject of Node.js)
     * @param keyObject
     * @param args
     */
    const secretToCryptoKey = (keyObject: object, args: unknown[]): object => {
        normalize(algorithmIdentifier(args[0]), 'importKey')
        const extractable: boolean = boolean(args[1])
        const usages: string[] = keyUsages(args[2])
        const key: object = ocbImport('KeyObject', keyObject, extractable, usages)!
        if (usages.length === 0) throw domException('Usages cannot be empty when importing a secret key.', 'SyntaxError')
        return key
    }

    /**
     * The toCryptoKey of a key object made here (toCryptoKey of AsymmetricKeyObject of Node.js)
     * @param keyObject
     * @param material
     * @param args
     */
    const toCryptoKey = (keyObject: object, material: KeyMaterial, args: unknown[]): object => {
        const algorithm: NormalizedAlgorithm = normalize(algorithmIdentifier(args[0]), 'importKey')
        const extractable: boolean = boolean(args[1])
        const usages: string[] = keyUsages(args[2])
        const usageSet: Set<string> = new Set(usages)
        const isPublic: boolean = material.type === 'public'
        const {name} = algorithm
        let key: object
        switch (name) {
            case 'RSASSA-PKCS1-v1_5':
            case 'RSA-PSS':
            case 'RSA-OAEP': {
                const allowed: string[] = name === 'RSA-OAEP' ? (isPublic ? ['encrypt', 'wrapKey'] : ['decrypt', 'unwrapKey']) : (isPublic ? ['verify'] : ['sign'])
                if (hasAnyNotIn(usageSet, allowed)) throw domException(`Unsupported key usage for an ${name} key`, 'SyntaxError')
                //The keys of RSA-PSS made here are not of the type rsa
                throw domException('Invalid key type', 'DataError')
            }
            case 'ECDSA':
            case 'ECDH': {
                const allowed: string[] = name === 'ECDH' ? (isPublic ? [] : ['deriveKey', 'deriveBits']) : (isPublic ? ['verify'] : ['sign'])
                if (hasAnyNotIn(usageSet, allowed)) throw domException(`Unsupported key usage for a ${name} key`, 'SyntaxError')
                //A key of OpenSSL's type SM2 is not an EC key to Node.js
                if (material.kind !== 'ec' || material.sm2) throw domException('Invalid key type', 'DataError')
                //The curves of the EC keys made here are not those of WebCrypto
                throw domException('Named curve mismatch', 'DataError')
            }
            case 'Ed25519':
            case 'Ed448':
            case 'X25519':
            case 'X448':
                verifyCfrgUsages(name, isPublic, usageSet)
                if (material.kind !== name.toLowerCase()) throw domException('Invalid key type', 'DataError')
                key = cryptoKey(material, name, usages, extractable, keyObject)
                break
            case 'ML-DSA-44':
            case 'ML-DSA-65':
            case 'ML-DSA-87':
            case 'ML-KEM-512':
            case 'ML-KEM-768':
            case 'ML-KEM-1024': {
                const allowed: string[] = name.startsWith('ML-DSA') ? (isPublic ? ['verify'] : ['sign']) : (isPublic ? ['encapsulateKey', 'encapsulateBits'] : ['decapsulateKey', 'decapsulateBits'])
                if (hasAnyNotIn(usageSet, allowed)) throw domException(`Unsupported key usage for a ${name} key`, 'SyntaxError')
                throw domException('Invalid key type', 'DataError')
            }
            default:
                throw domException('Unrecognized algorithm name', 'NotSupportedError')
        }
        if (material.type === 'private' && usages.length === 0) throw domException(`Usages cannot be empty when importing a ${material.type} key.`, 'SyntaxError')
        return key
    }

    /**
     * Whether the runtime supports an operation (SubtleCrypto.supports), for an algorithm not implemented here
     * @param operation
     * @param algorithm
     * @param length
     * @param additional
     */
    const nativeCheck = (operation: string, algorithm: unknown, length: number | null | undefined, additional: unknown): boolean => {
        const supports = (...args: unknown[]): boolean => !!Reflect.apply(host.native.supports!, host.SubtleCrypto, args)
        switch (operation) {
            case 'deriveBits':
                return supports(operation, algorithm, length ?? null)
            case 'wrapKey':
            case 'unwrapKey':
                //An algorithm the runtime exports and imports, for the check of the wrapping algorithm alone
                return supports(operation, algorithm, 'Ed25519')
            case 'encapsulateKey':
            case 'decapsulateKey':
                return supports(operation, algorithm, additional)
            default:
                return supports(operation, algorithm)
        }
    }

    /**
     * Whether an operation is supported for an algorithm (check of Node.js)
     * @param operation
     * @param algorithm
     * @param length
     * @param additional
     */
    const check = (operation: string, algorithm: unknown, length?: number | null, additional?: unknown): boolean => {
        if (!namesJsAlgorithm(algorithm)) return nativeCheck(operation, algorithm, length, additional)
        const normalizedOperation: string = operation === 'encapsulateBits' || operation === 'encapsulateKey' ? 'encapsulate' : operation === 'decapsulateBits' || operation === 'decapsulateKey' ? 'decapsulate' : operation
        let normalized: NormalizedAlgorithm
        try {
            normalized = normalize(algorithm, normalizedOperation)
        } catch {
            if (normalizedOperation === 'wrapKey') return check('encrypt', algorithm)
            if (normalizedOperation === 'unwrapKey') return check('decrypt', algorithm)
            return false
        }
        //The bits X448 derives at most (from Node.js 24.24)
        if (normalizedOperation === 'deriveBits' && normalized.name === 'X448' && typeof length === 'number' && length > 448) return false
        return true
    }

    const methods: WebCryptoOperations['methods'] = {
        generateKey: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'generateKey\' on \'SubtleCrypto\''
            requiredArguments(args.length, 3, {prefix: prefix})
            const algorithm = algorithmIdentifier(args[0], {prefix: prefix, context: '1st argument'})
            const extractable: boolean = boolean(args[1])
            const usages: string[] = keyUsages(args[2], {prefix: prefix, context: '3rd argument'})
            const normalized: NormalizedAlgorithm = normalize(algorithm, 'generateKey')
            const {name} = normalized
            if (name === 'AES-OCB') {
                const usageSet: Set<string> = new Set(usages)
                if (hasAnyNotIn(usageSet, AES_USAGES)) throw domException('Unsupported key usage for an AES key', 'SyntaxError')
                const key: object = secretKey(Uint8Array.from(host.natives.randomBytes((normalized.length as number) / 8)), [...usageSet], extractable)
                if (usageSet.size === 0) throw domException('Usages cannot be empty when creating a key.', 'SyntaxError')
                return key
            }
            if (!isJsAlgorithm(name)) return native('generateKey', args)
            const usageSet: Set<string> = new Set(usages)
            if (hasAnyNotIn(usageSet, name === 'Ed448' ? ['sign', 'verify'] : ['deriveKey', 'deriveBits'])) throw domException(`Unsupported key usage for an ${name} key`, 'SyntaxError')
            let pair: { publicKey: unknown, privateKey: unknown }
            try {
                pair = generateKeyPairSync(name.toLowerCase(), undefined, host.natives, (material: KeyMaterial): KeyMaterial => material)
            } catch (error) {
                throw domException(OPERATION_FAILED, 'OperationError', error)
            }
            const publicUsages: string[] = name === 'Ed448' ? usagesUnion(usageSet, 'verify') : []
            const privateUsages: string[] = name === 'Ed448' ? usagesUnion(usageSet, 'sign') : usagesUnion(usageSet, 'deriveKey', 'deriveBits')
            const publicKey: object = cryptoKey(pair.publicKey as KeyMaterial, name, publicUsages, true)
            const privateKey: object = cryptoKey(pair.privateKey as KeyMaterial, name, privateUsages, extractable)
            if (privateUsages.length === 0) throw domException('Usages cannot be empty when creating a key.', 'SyntaxError')
            //An object of Object.prototype, its public key first (Node.js 24.24)
            return {publicKey: publicKey, privateKey: privateKey}
        },
        importKey: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'importKey\' on \'SubtleCrypto\''
            requiredArguments(args.length, 4, {prefix: prefix})
            const format: string = keyFormat(args[0], {prefix: prefix, context: '1st argument'})
            const keyData: unknown = format === 'jwk' ? jsonWebKey(args[1], {prefix: prefix, context: '2nd argument'}) : bufferSource(args[1], {prefix: prefix, context: '2nd argument'})
            const algorithm = algorithmIdentifier(args[2], {prefix: prefix, context: '3rd argument'})
            const extractable: boolean = boolean(args[3])
            const usages: string[] = keyUsages(args[4], {prefix: prefix, context: '5th argument'})
            const normalized: NormalizedAlgorithm = normalize(algorithm, 'importKey')
            if (!isJsAlgorithm(normalized.name) && normalized.name !== 'AES-OCB') return native('importKey', args)
            return importKeySync(format, keyData, normalized, extractable, usages)
        },
        exportKey: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'exportKey\' on \'SubtleCrypto\''
            requiredArguments(args.length, 2, {prefix: prefix})
            const format: string = keyFormat(args[0], {prefix: prefix, context: '1st argument'})
            const key: object = cryptoKeyArgument(args[1], {prefix: prefix, context: '2nd argument'})
            const state: CryptoKeyState | undefined = host.stateOf(key)
            return state ? exportOf(format, state) : native('exportKey', args)
        },
        sign: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'sign\' on \'SubtleCrypto\''
            requiredArguments(args.length, 3, {prefix: prefix})
            const algorithm = algorithmIdentifier(args[0], {prefix: prefix, context: '1st argument'})
            const key: object = cryptoKeyArgument(args[1], {prefix: prefix, context: '2nd argument'})
            const data = bufferSource(args[2], {prefix: prefix, context: '3rd argument'})
            return signVerify(args, algorithm, key, data)
        },
        verify: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'verify\' on \'SubtleCrypto\''
            requiredArguments(args.length, 4, {prefix: prefix})
            const algorithm = algorithmIdentifier(args[0], {prefix: prefix, context: '1st argument'})
            const key: object = cryptoKeyArgument(args[1], {prefix: prefix, context: '2nd argument'})
            const signature = bufferSource(args[2], {prefix: prefix, context: '3rd argument'})
            const data = bufferSource(args[3], {prefix: prefix, context: '4th argument'})
            return signVerify(args, algorithm, key, data, signature)
        },
        deriveBits: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'deriveBits\' on \'SubtleCrypto\''
            requiredArguments(args.length, 2, {prefix: prefix})
            const algorithm = algorithmIdentifier(args[0], {prefix: prefix, context: '1st argument'})
            const baseKey: object = cryptoKeyArgument(args[1], {prefix: prefix, context: '2nd argument'})
            //A default of null, as the parameter of Node.js
            let length: number | null = args[2] === undefined ? null : args[2] as number
            //Its range enforced (from Node.js 24.24)
            if (length !== null) length = unsignedLong(length, {prefix: prefix, context: '3rd argument', enforceRange: true})
            const normalized: NormalizedAlgorithm = normalize(algorithm, 'deriveBits')
            const base: KeyInfo = info(baseKey)
            if (!base.usages.includes('deriveBits')) throw domException('baseKey does not have deriveBits usage', 'InvalidAccessError')
            if (base.name !== normalized.name) throw domException('Key algorithm mismatch', 'InvalidAccessError')
            if (normalized.name !== 'X448' || !base.state) return native('deriveBits', args)
            return ecdhDeriveBits(normalized, base, length)
        },
        deriveKey: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'deriveKey\' on \'SubtleCrypto\''
            requiredArguments(args.length, 5, {prefix: prefix})
            const algorithm = algorithmIdentifier(args[0], {prefix: prefix, context: '1st argument'})
            const baseKey: object = cryptoKeyArgument(args[1], {prefix: prefix, context: '2nd argument'})
            const derivedKeyAlgorithm = algorithmIdentifier(args[2], {prefix: prefix, context: '3rd argument'})
            const extractable: boolean = boolean(args[3])
            const usages: string[] = keyUsages(args[4], {prefix: prefix, context: '5th argument'})
            const normalized: NormalizedAlgorithm = normalize(algorithm, 'deriveBits')
            normalize(derivedKeyAlgorithm, 'importKey')
            const base: KeyInfo = info(baseKey)
            if (!base.usages.includes('deriveKey')) throw domException('baseKey does not have deriveKey usage', 'InvalidAccessError')
            if (base.name !== normalized.name) throw domException('Key algorithm mismatch', 'InvalidAccessError')
            const length: number | null | undefined = keyLength(normalize(args[2], 'get key length'))
            const derived: NormalizedAlgorithm = normalize(derivedKeyAlgorithm, 'importKey')
            //An AES-OCB key: of the bits of an X448 agreement, or of the runtime's derivation
            if (derived.name === 'AES-OCB') {
                const bits: ArrayBuffer = normalized.name === 'X448' && base.state ? ecdhDeriveBits(normalized, base, length) : await derivedBits(algorithm, baseKey, length as number)
                return importKeySync('raw-secret', bits, derived, extractable, usages)
            }
            if (normalized.name !== 'X448' || !base.state) return native('deriveKey', args)
            const bits: ArrayBuffer = ecdhDeriveBits(normalized, base, length)
            //The key of another algorithm, made by the runtime of the bits
            return native('importKey', ['raw', bits, derivedKeyAlgorithm, extractable, usages])
        },
        wrapKey: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'wrapKey\' on \'SubtleCrypto\''
            requiredArguments(args.length, 4, {prefix: prefix})
            const format: string = keyFormat(args[0], {prefix: prefix, context: '1st argument'})
            const key: object = cryptoKeyArgument(args[1], {prefix: prefix, context: '2nd argument'})
            const wrappingKey: object = cryptoKeyArgument(args[2], {prefix: prefix, context: '3rd argument'})
            const algorithm = algorithmIdentifier(args[3], {prefix: prefix, context: '4th argument'})
            let normalized: NormalizedAlgorithm
            try {
                normalized = normalize(algorithm, 'wrapKey')
            } catch {
                normalized = normalize(algorithm, 'encrypt')
            }
            const state: CryptoKeyState | undefined = host.stateOf(key)
            let keyData: unknown = state ? exportOf(format, state) : await native('exportKey', [format, key])
            if (format === 'jwk') {
                const raw: string = JSON.stringify(keyData)
                keyData = new TextEncoder().encode(normalized.name === 'AES-KW' && raw.length % 8 !== 0 ? raw + ' '.repeat(8 - (raw.length % 8)) : raw)
            }
            checkCipherKey(normalized, wrappingKey, 'wrapKey')
            const wrapping: CryptoKeyState | undefined = host.stateOf(wrappingKey)
            if (normalized.name === 'AES-OCB' && wrapping?.secret) return ocbCipher('encrypt', normalized, wrapping, keyData instanceof ArrayBuffer || ArrayBuffer.isView(keyData) ? keyData : new Uint8Array(0))
            const carrier: unknown = await native('importKey', ['raw', keyData, CARRIER, true, ['sign']])
            return native('wrapKey', ['raw', carrier, wrappingKey, algorithm])
        },
        unwrapKey: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'unwrapKey\' on \'SubtleCrypto\''
            requiredArguments(args.length, 7, {prefix: prefix})
            const format: string = keyFormat(args[0], {prefix: prefix, context: '1st argument'})
            const wrappedKey = bufferSource(args[1], {prefix: prefix, context: '2nd argument'})
            const unwrappingKey: object = cryptoKeyArgument(args[2], {prefix: prefix, context: '3rd argument'})
            const unwrapAlgorithm = algorithmIdentifier(args[3], {prefix: prefix, context: '4th argument'})
            const unwrappedKeyAlgorithm = algorithmIdentifier(args[4], {prefix: prefix, context: '5th argument'})
            const extractable: boolean = boolean(args[5])
            const usages: string[] = keyUsages(args[6], {prefix: prefix, context: '7th argument'})
            let normalized: NormalizedAlgorithm
            try {
                normalized = normalize(unwrapAlgorithm, 'unwrapKey')
            } catch {
                normalized = normalize(unwrapAlgorithm, 'decrypt')
            }
            const keyAlgorithm: NormalizedAlgorithm = normalize(unwrappedKeyAlgorithm, 'importKey')
            checkCipherKey(normalized, unwrappingKey, 'unwrapKey')
            const unwrapping: CryptoKeyState | undefined = host.stateOf(unwrappingKey)
            let keyData: unknown
            if (normalized.name === 'AES-OCB' && unwrapping?.secret) {
                keyData = ocbCipher('decrypt', normalized, unwrapping, wrappedKey as ArrayBuffer | ArrayBufferView)
            } else {
                const carrier: unknown = await native('unwrapKey', ['raw', wrappedKey, unwrappingKey, unwrapAlgorithm, CARRIER, true, ['sign']])
                keyData = await native('exportKey', ['raw', carrier])
            }
            if (format === 'jwk') {
                try {
                    keyData = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(keyData as ArrayBuffer))
                } catch {
                    throw domException('Invalid wrapped JWK key', 'DataError')
                }
            }
            if (!isJsAlgorithm(keyAlgorithm.name) && keyAlgorithm.name !== 'AES-OCB') return native('importKey', [format, keyData, unwrappedKeyAlgorithm, extractable, usages])
            return importKeySync(format, keyData, keyAlgorithm, extractable, usages)
        },
        encrypt: async (self: unknown, args: unknown[]): Promise<unknown> => cipher(self, args, 'encrypt'),
        decrypt: async (self: unknown, args: unknown[]): Promise<unknown> => cipher(self, args, 'decrypt'),
        encapsulateBits: async (self: unknown, args: unknown[]): Promise<unknown> => encapsulation(self, args, 'encapsulateBits'),
        encapsulateKey: async (self: unknown, args: unknown[]): Promise<unknown> => encapsulation(self, args, 'encapsulateKey'),
        decapsulateBits: async (self: unknown, args: unknown[]): Promise<unknown> => encapsulation(self, args, 'decapsulateBits'),
        decapsulateKey: async (self: unknown, args: unknown[]): Promise<unknown> => encapsulation(self, args, 'decapsulateKey'),
        getPublicKey: async (self: unknown, args: unknown[]): Promise<unknown> => {
            checkThis(self)
            const prefix: string = 'Failed to execute \'getPublicKey\' on \'SubtleCrypto\''
            requiredArguments(args.length, 2, {prefix: prefix})
            const key: object = cryptoKeyArgument(args[0], {prefix: prefix, context: '1st argument'})
            const usages: string[] = keyUsages(args[1], {prefix: prefix, context: '2nd argument'})
            const keyInfo: KeyInfo = info(key)
            if (keyInfo.type !== 'private') throw domException('key must be a private key', keyInfo.type === 'secret' ? 'NotSupportedError' : 'InvalidAccessError')
            if (!keyInfo.state) return native('getPublicKey', args)
            const material: KeyMaterial = publicMaterial(keyInfo.state.material!)
            return toCryptoKey(host.keyObject(material), material, [keyInfo.state.algorithm, true, usages])
        }
    }

    /**
     * SubtleCrypto.supports (supports and check of Node.js)
     * @param self
     * @param args
     */
    const supports = (self: unknown, args: unknown[]): boolean => {
        if (self !== host.SubtleCrypto) throw invalidThis('SubtleCrypto constructor')
        const prefix: string = 'Failed to execute \'supports\' on \'SubtleCrypto\''
        requiredArguments(args.length, 2, {prefix: prefix})
        let operation: string = domString(args[0], {prefix: prefix, context: '1st argument'})
        const algorithm = algorithmIdentifier(args[1], {prefix: prefix, context: '2nd argument'})
        const extra: unknown = args[2] === undefined ? null : args[2]
        if (!OPERATIONS.has(operation)) return false
        let length: number | null | undefined
        let additional: unknown
        if (operation === 'deriveKey') {
            additional = algorithmIdentifier(extra, {prefix: prefix, context: '3rd argument'})
            if (!check('importKey', additional)) return false
            try {
                length = keyLength(normalize(additional, 'get key length'))
            } catch {
                return false
            }
            operation = 'deriveBits'
        } else if (operation === 'wrapKey' || operation === 'unwrapKey') {
            additional = algorithmIdentifier(extra, {prefix: prefix, context: '3rd argument'})
            if (!check(operation === 'wrapKey' ? 'exportKey' : 'importKey', additional)) return false
        } else if (operation === 'deriveBits') {
            //A number, its range enforced; anything else is no length (from Node.js 24.24)
            length = typeof extra !== 'number' ? null : unsignedLong(extra, {prefix: prefix, context: '3rd argument', enforceRange: true})
        } else if (operation === 'getPublicKey') {
            if (!namesJsAlgorithm(algorithm)) return nativeCheck(operation, algorithm, undefined, undefined)
            try {
                normalize(algorithm, 'exportKey')
            } catch {
                return false
            }
            return true
        } else if (operation === 'encapsulateKey' || operation === 'decapsulateKey') {
            additional = algorithmIdentifier(extra, {prefix: prefix, context: '3rd argument'})
            //No algorithm implemented here is a shared key of an encapsulation, nor encapsulates
            if (namesJsAlgorithm(additional)) {
                try {
                    normalize(additional, 'importKey')
                } catch {
                    //Not recognized: false as well
                }
                return false
            }
        }
        return check(operation, algorithm, length, additional)
    }
    return {methods: methods, supports: supports, toCryptoKey: toCryptoKey, secretToCryptoKey: secretToCryptoKey}

    /**
     * An encryption or a decryption with a key made here or with AES-OCB: with an AES-OCB key, its cipher; with another
     * key made here, refused, as Node.js refuses a key of another algorithm
     * @param self
     * @param args
     * @param operation
     */
    async function cipher(self: unknown, args: unknown[], operation: 'encrypt' | 'decrypt'): Promise<unknown> {
        checkThis(self)
        const prefix: string = `Failed to execute '${operation}' on 'SubtleCrypto'`
        requiredArguments(args.length, 3, {prefix: prefix})
        const algorithm = algorithmIdentifier(args[0], {prefix: prefix, context: '1st argument'})
        const key: object = cryptoKeyArgument(args[1], {prefix: prefix, context: '2nd argument'})
        bufferSource(args[2], {prefix: prefix, context: '3rd argument'})
        const normalized: NormalizedAlgorithm = normalize(algorithm, operation)
        checkCipherKey(normalized, key, operation)
        const state: CryptoKeyState | undefined = host.stateOf(key)
        if (state?.secret) return ocbCipher(operation, normalized, state, args[2] as ArrayBuffer | ArrayBufferView)
        return native(operation, args)
    }

    /**
     * An encapsulation or a decapsulation with a key made here: refused, as Node.js refuses a key of another algorithm
     * @param self
     * @param args
     * @param method
     */
    async function encapsulation(self: unknown, args: unknown[], method: string): Promise<unknown> {
        checkThis(self)
        const prefix: string = `Failed to execute '${method}' on 'SubtleCrypto'`
        const withKey: boolean = method.endsWith('Key')
        const encapsulate: boolean = method.startsWith('encapsulate')
        requiredArguments(args.length, encapsulate ? (withKey ? 5 : 2) : (withKey ? 6 : 3), {prefix: prefix})
        const algorithm = algorithmIdentifier(args[0], {prefix: prefix, context: '1st argument'})
        const key: object = cryptoKeyArgument(args[1], {prefix: prefix, context: '2nd argument'})
        let sharedKeyAlgorithm: unknown
        if (encapsulate) {
            if (withKey) {
                sharedKeyAlgorithm = algorithmIdentifier(args[2], {prefix: prefix, context: '3rd argument'})
                boolean(args[3])
                keyUsages(args[4], {prefix: prefix, context: '5th argument'})
            }
        } else {
            bufferSource(args[2], {prefix: prefix, context: '3rd argument'})
            if (withKey) {
                sharedKeyAlgorithm = algorithmIdentifier(args[3], {prefix: prefix, context: '4th argument'})
                boolean(args[4])
                keyUsages(args[5], {prefix: prefix, context: '6th argument'})
            }
        }
        const normalized: NormalizedAlgorithm = normalize(algorithm, encapsulate ? 'encapsulate' : 'decapsulate')
        if (withKey) normalize(sharedKeyAlgorithm, 'importKey')
        if (normalized.name !== info(key).name) throw domException('key algorithm mismatch', 'InvalidAccessError')
        return native(method, args)
    }
}
