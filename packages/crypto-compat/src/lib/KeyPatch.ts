/**
 * The patch of node:crypto with the keys the runtime lacks (Ed448, X448, EC on secp256k1 and the brainpool curves, RSA-PSS;
 * the generation and the signatures of DSA keys, which some runtimes read and use for nothing else):
 * their key objects, their generation, their signatures, their key agreements, and the WebCrypto of Ed448 and X448.
 * The inputs which cannot be such keys go to the runtime at once; the implementations are loaded when an input may be
 * one. Their key objects and CryptoKeys are made from the prototypes of the runtime's, whose accessors and methods are
 * patched (a brand check first) when the first one is made, with `util.types.isKeyObject`, `util.types.isCryptoKey`
 * and the checks of the messages sent to other threads. With a digest the runtime lacks (SM3 in Bun), which the patch
 * of the digests brings, the runtime's own keys sign, check and encrypt with OAEP here; with a cipher it lacks (SM4 in
 * Bun), which the patch of the ciphers brings, they are encrypted and decrypted here, for the runtime to read them
 * (exports, generations, every input of a key). The checks of the arguments of
 * sign, verify, diffieHellman and the RSA encryption are ported from lib/internal/crypto/sig.js, diffiehellman.js,
 * keys.js and cipher.js of Node.js 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md).
 */
import {shaped} from './Patch.js'
import {bytesOf, invalidArgType, invalidArgValue, nodeError} from './internal/NodeErrors.js'
import {canonicalDigest, jsDigest, lackedKeyDigest} from './hashes/HashTable.js'
import {cipherEntry} from './ciphers/CipherTable.js'
import {RUNTIME_CIPHERS, RUNTIME_HASHES, runtimeList} from './internal/RuntimeLists.js'
import {generatesInJavaScript, JS_CURVES, mayBeDsaKey, mayBeJsKey, namesJsAlgorithm} from './keys/Routing.js'
import type * as Implementations from './keys/KeyImplementations.js'

/**
 * The implementations, loaded when an input is first one of their keys
 */
export type KeyImplementations = typeof Implementations

type KeyMaterial = Implementations.KeyMaterial
type EcdhState = Implementations.EcdhState
type CryptoKeyState = Implementations.CryptoKeyState

/**
 * A CryptoKey made here: its state, and what its accessors gave (the same objects each time, as the runtimes give)
 */
type CryptoKeyEntry = CryptoKeyState & { shownAlgorithm?: object, shownUsages?: string[] }
type Natives = Implementations.SignatureNatives & Implementations.GenerationNatives & Implementations.RuntimeGenerationNatives & Implementations.DsaNatives & { createSecretKey(key: Uint8Array): object }
type AnyFunction = (...args: any[]) => any
type HashLike = { update(data: unknown, encoding?: unknown): unknown, digest(): Buffer }
type MethodResult = { value: unknown } | { args: any[] } | undefined

/**
 * A Sign or Verify object: its digest, a hash of what it is given, whether the runtime lacks the digest (the object
 * is the runtime's on another digest, which never signs), whether it signed or checked here
 */
type SignEntry = { algorithm: string, hash?: HashLike, carrier?: boolean, finished?: boolean }

/**
 * The types of the keys of the signatures and of the RSA encryption, as Node.js names them in its errors
 */
const KEY_TYPES: string = 'of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, KeyObject, or CryptoKey'

/**
 * The node:crypto functions the patch replaces or uses
 */
export interface PatchedKeyCrypto {
    createPrivateKey: AnyFunction
    createPublicKey: AnyFunction
    generateKeyPair: AnyFunction
    generateKeyPairSync: AnyFunction
    sign: AnyFunction
    verify: AnyFunction
    createSecretKey: AnyFunction
    generatePrimeSync: AnyFunction
    generatePrime: AnyFunction
    createSign: AnyFunction
    createVerify: AnyFunction
    Sign?: AnyFunction
    Verify?: AnyFunction
    getHashes: () => string[]
    getCiphers: () => string[]
    getCipherInfo: AnyFunction
    createECDH: AnyFunction
    ECDH: AnyFunction & { convertKey: AnyFunction, prototype: object }
    getCurves: () => string[]
    diffieHellman: AnyFunction
    publicEncrypt: AnyFunction
    privateDecrypt: AnyFunction
    privateEncrypt: AnyFunction
    publicDecrypt: AnyFunction
    KeyObject: AnyFunction
    createHash: AnyFunction
    randomBytes: AnyFunction
    pbkdf2Sync: AnyFunction
    createCipheriv: AnyFunction
    createDecipheriv: AnyFunction
    constants: { RSA_NO_PADDING: number, RSA_PKCS1_PADDING: number, RSA_PKCS1_PSS_PADDING: number, RSA_PKCS1_OAEP_PADDING: number }
    webcrypto?: { subtle?: object }
}

/**
 * The node:util functions the patch replaces or uses
 */
export interface PatchedKeyUtil {
    types: Record<string, unknown> & { isKeyObject: AnyFunction, isCryptoKey?: AnyFunction }
    inspect: AnyFunction
}

/**
 * The classes of the WebCrypto of the runtime, as globals: the executables compiled by Bun into machine code let code
 * replace the members of the built-in objects only where their build sees it, so the patch names them as globals
 * (`SubtleCrypto.prototype.generateKey = …`), member by member. Absent from some runtimes (Node.js 18): checked by
 * typeof first.
 */
declare const SubtleCrypto: AnyFunction & { prototype: Record<string, AnyFunction | undefined>, supports?: AnyFunction }
declare const CryptoKey: AnyFunction & { prototype: object }

/**
 * The default length of a digest of an XOF by its names in OpenSSL (SHAKE), as an option of createHash; undefined for
 * another digest
 * @param algorithm
 */
function xofLength(algorithm: unknown): { outputLength: number } | undefined {
    if (typeof algorithm !== 'string') return undefined
    const match: RegExpExecArray | null = /^(?:shake-?(128|256)|2\.16\.840\.1\.101\.3\.4\.2\.1([12]))$/i.exec(algorithm)
    if (!match) return undefined
    return {outputLength: match[1] === '128' || match[2] === '1' ? 16 : 32}
}

/**
 * The mark of node:crypto patched with the keys
 */
const PATCHED: unique symbol = Symbol.for('lakutata.cryptoCompat.keys')

/**
 * The error of a key made in JavaScript given to an interface of the runtime which cannot use it
 * @param where
 */
function jsKeyRefused(where: string): Error {
    return nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', `The key of this type is made in JavaScript in the executables compiled by Bun, which ${where} cannot use: it serves node:crypto's signatures, verifications, key agreements, exports and imports`)
}

/**
 * The option of a signature which must be a 32-bit integer (getIntOption of Node.js)
 * @param name
 * @param options
 */
function intOption(name: string, options: unknown): number | undefined {
    //Read as Node.js reads it: crypto.verify() given no key throws the engine's TypeError here
    const value: unknown = (options as Record<string, unknown>)[name]
    if (value === undefined) return undefined
    if (value === (value as number) >> 0) return value as number
    throw invalidArgValue(`options.${name}`, value)
}

/**
 * The options of a signature, read from its key argument as Node.js reads them
 * @param key
 */
function signatureOptions(key: unknown): Implementations.SignatureOptions {
    const padding: number | undefined = intOption('padding', key)
    const saltLength: number | undefined = intOption('saltLength', key)
    let dsaEncoding: 'der' | 'ieee-p1363' = 'der'
    if (typeof key === 'object' && key !== null) {
        const {dsaEncoding: given = 'der'} = key as { dsaEncoding?: unknown }
        if (given !== 'der' && given !== 'ieee-p1363') throw invalidArgValue('options.dsaEncoding', given)
        dsaEncoding = given
    }
    const context: unknown = (key as { context?: unknown } | null | undefined)?.context
    if (context !== undefined && !ArrayBuffer.isView(context)) throw invalidArgType('options.context', 'an instance of Buffer, TypedArray, or DataView', context)
    return {padding: padding, saltLength: saltLength, dsaEncoding: dsaEncoding, context: context === undefined ? undefined : new Uint8Array((context as ArrayBufferView).buffer, (context as ArrayBufferView).byteOffset, (context as ArrayBufferView).byteLength)}
}

/**
 * The key argument of a signature with the salt length Node.js 24.24 gives PSS by default: the largest one
 * (RSA_PSS_SALTLEN_MAX_SIGN, -2, which checks any salt length) where the PSS padding is given without one; the
 * argument itself otherwise
 * @param key
 */
function withPssSaltDefault(key: unknown): unknown {
    if (key === null || typeof key !== 'object' || ArrayBuffer.isView(key)) return key
    const {padding, saltLength} = key as { padding?: unknown, saltLength?: unknown }
    if (padding !== 6 || saltLength !== undefined) return key
    return Object.assign(Object.create(Object.getPrototypeOf(key)), key, {saltLength: -2})
}

/**
 * The signature given to crypto.verify(), as Node.js 24.24 takes it: bytes, an ArrayBuffer, or a string (its UTF-8
 * bytes); any other value as it is, for the errors of the runtime
 * @param signature
 */
function signatureInput(signature: unknown): unknown {
    if (typeof signature === 'string') return Buffer.from(signature, 'utf8')
    if (signature instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && signature instanceof SharedArrayBuffer)) return new Uint8Array(signature)
    return signature
}

/**
 * Whether a value is a string or bytes (isStringOrBuffer of Node.js)
 * @param value
 */
function isStringOrBytes(value: unknown): boolean {
    return typeof value === 'string' || ArrayBuffer.isView(value) || value instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && value instanceof SharedArrayBuffer)
}

/**
 * A value as the unsigned 32-bit integer V8 makes of it (the paddings of the RSA encryption), NaN when it makes none
 * @param value
 */
function uint32(value: unknown): number {
    try {
        return Number(value) >>> 0
    } catch {
        return NaN
    }
}

/**
 * The error of a Sign or Verify object given a key which signs in one shot only (Ed25519, Ed448): its state is kept,
 * as Node.js keeps it
 */
function oneShotOnly(): Error {
    return nodeError(Error, 'ERR_CRYPTO_UNSUPPORTED_OPERATION', 'Unsupported crypto operation')
}

/**
 * The error of a Sign or Verify object which signed or checked already
 */
function notInitialised(): Error {
    return nodeError(Error, 'ERR_CRYPTO_INVALID_STATE', 'Not initialised')
}

/**
 * Bytes in an encoding (the outputs of the ECDH objects and of sign)
 * @param buffer
 * @param encoding
 */
function encoded(buffer: Buffer, encoding: unknown): Buffer | string {
    return encoding && encoding !== 'buffer' ? buffer.toString(encoding as BufferEncoding) : buffer
}

/**
 * The prototype of an object's chain which holds a property (the runtimes put the accessors and methods of their key
 * objects on different prototypes: Bun keeps toCryptoKey beside export)
 * @param object
 * @param name
 * @throws {Error} When no prototype holds it: the patch would not serve the keys made here
 */
function ownerOf(object: object, name: string): object {
    for (let prototype: object | null = object; prototype; prototype = Object.getPrototypeOf(prototype)) {
        if (Object.hasOwn(prototype, name)) return prototype
    }
    throw new Error(`The patch of node:crypto found no ${name} on the key objects of the runtime`)
}

/**
 * Replace a function of an object (util.types) with one which serves the values of the package first; a property the
 * runtime made fixed is left
 * @param object
 * @param name
 * @param own Whether a value is one of the package's
 */
function patchCheck(object: Record<string, unknown>, name: string, own: (value: unknown) => boolean): void {
    const descriptor: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(object, name)
    const check: unknown = descriptor?.value
    if (typeof check !== 'function' || (!descriptor!.writable && !descriptor!.configurable)) return
    Object.defineProperty(object, name, {...descriptor, value: shaped(check as AnyFunction, (self: unknown, [value]: any[]): boolean => own(value) || Reflect.apply(check as AnyFunction, self, [value]))})
}

/**
 * Replace an accessor of a prototype with one which serves the objects of a map first
 * @param prototype
 * @param name
 * @param own The value of an object of the map
 * @param map
 */
function patchGetter<T>(prototype: object, name: PropertyKey, map: WeakMap<object, T>, own: (state: T) => unknown): void {
    Object.defineProperty(prototype, name, getterDescriptor(prototype, name, map, own))
}

/**
 * The descriptor of an accessor of a prototype which serves the objects of a map first (see patchGetter)
 * @param prototype
 * @param name
 * @param map
 * @param own
 */
function getterDescriptor<T>(prototype: object, name: PropertyKey, map: WeakMap<object, T>, own: (state: T) => unknown): PropertyDescriptor {
    const descriptor: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(prototype, name)
    if (!descriptor?.get) throw new Error(`The patch of node:crypto found no accessor ${String(name)} on the prototype`)
    const original: () => unknown = descriptor.get
    return {
        ...descriptor,
        get: Object.defineProperty(function (this: object): unknown {
            const state: T | undefined = map.get(this)
            return state === undefined ? original.call(this) : own(state)
        }, 'name', {value: original.name})
    }
}

/**
 * Replace a method of a prototype with one which serves the objects of a map first
 * @param prototype
 * @param name
 * @param own The call for an object of the map (its value), or the native method (undefined, or other arguments)
 * @param map
 */
function patchMethod<T>(prototype: object, name: PropertyKey, map: WeakMap<object, T>, own: (self: object, state: T | undefined, args: any[]) => MethodResult): void {
    Object.defineProperty(prototype, name, methodDescriptor(prototype, name, map, own))
}

/**
 * The descriptor of a method of a prototype which serves the objects of a map first (see patchMethod)
 * @param prototype
 * @param name
 * @param map
 * @param own
 */
function methodDescriptor<T>(prototype: object, name: PropertyKey, map: WeakMap<object, T>, own: (self: object, state: T | undefined, args: any[]) => MethodResult): PropertyDescriptor {
    const descriptor: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(prototype, name)
    if (typeof descriptor?.value !== 'function') throw new Error(`The patch of node:crypto found no method ${String(name)} on the prototype`)
    const original: AnyFunction = descriptor.value
    return {
        ...descriptor,
        value: shaped(original, (self: unknown, args: any[]): unknown => {
            const result: MethodResult = own(self as object, map.get(self as object), args)
            if (result && 'value' in result) return result.value
            return Reflect.apply(original, self, result ? result.args : args)
        })
    }
}

/**
 * An RSA key (1024 bits, PKCS #8) and a ciphertext whose PKCS #1 v1.5 padding is wrong: a runtime with the implicit
 * rejection of OpenSSL 3.2 decrypts it into a message; one without it (Electron) throws, as Bun, which refuses the padding
 */
const PKCS1_PROBE_KEY: string = 'MIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAwggJcAgEAAoGBAN0s/fKV9CD3JamVzCAt93BC7OP7wbXwlbMmVVLNLYDtL5wJRGJV+DHK3Zb6Rqm9TcIX' +
    'zR6Q7r79cObM7W/j+1xQ1E0N4srt+8/GQI90S1Sts3/CnTfn78uhyAFhHkLMFW7ZcAmZdgrZvH8D8V8PsWJzK/OdmArz08UJf/UdVTHLAgMBAAECgYAg' +
    'pQhiasGar//OFP8I7N/toOMoDzubKARgadMEIqaJtfhl9nQyc2/roX6tTwlo+jjk4fBzh37Fj9C/MBYHgsXRpwN5aorljed2FWbpj3bd8Vfzy6bdLz+Y' +
    'yuoQqVsM1gprUDaVY482U4rVzUNoPMZp1ICtiA3J3QRG3fj50FWa2QJBAPpHQau57a4YsoL7hFiK7E6hcqXsdKmtTn/6YzrSeCkugXOBgBkGUPZj6LBG' +
    'ydVaIJ+n9ClrolGsH+Fo/0N04T8CQQDiO2nq3yfO05RVlXkJKVvY/92kwhoSwaCpXOLlRzU8lHpqaDxTI2Bcr4shHKK4bmzBX5SeuK15ofHmU8iWRcB1' +
    'AkBRAJz9knidnzqvb+4eph/jNxefIg+EFyZP/178W8AuO/IDy0cFUmkDxcQ6wT5zwe7LHZXFjiOD4XyT/OKZF4wLAkAKJvpo1NzXdj043f1RgO6jPVA3' +
    '/ZHn95J7JzTzbw+fiVY5AjZ60KKZZjNLKBrRRftRbjWgLc9zHuZZHLdqrvSlAkEAzoO1fAGe9KY9SNoPUKpUvYOe6BJ++JlQ5SUW5MCdhgMAB098UYiS' +
    'aTHRwlbKq4gPKXyFzG9Dzm8DA0g1uPc6sw=='

/**
 * The options of the patch of the keys
 */
export interface KeyPatchOptions {
    /**
     * Patch the object given only (a copy of node:crypto): its one-shot functions (the generations, createPrivateKey,
     * createPublicKey, sign, verify, diffieHellman, the RSA encryption) and an exportKey(key, options) of any key
     * object; the key objects made here on prototypes of their own; the prototypes of the runtime, its Sign, Verify and
     * ECDH, WebCrypto, util.types, the messages to other threads and every global left as they are
     */
    contained?: boolean
}

/**
 * Patch node:crypto (its module object, shared by every import and require in the thread) with the keys its runtime
 * lacks. It runs at the start of executables compiled by Bun (@lakutata/builder), in each thread, before the
 * application code; a second run does nothing.
 * @param crypto The node:crypto module object (its `webcrypto.subtle` too)
 * @param util The node:util module object (its `types.isKeyObject`, `types.isCryptoKey`, `inspect`)
 * @param threads The node:worker_threads module object (the messages sent to other threads)
 * @param load Loads the implementations; called when an input is first one of their keys
 */
export function patchKeys(crypto: PatchedKeyCrypto, util: PatchedKeyUtil, threads: { Worker?: { prototype: object } & AnyFunction, MessagePort?: { prototype: object }, BroadcastChannel?: { prototype: object } }, load: () => KeyImplementations, options: KeyPatchOptions = {}): void {
    if ((crypto as unknown as Record<symbol, unknown>)[PATCHED]) return
    const contained: boolean = options.contained === true
    const native = {...crypto}
    //The digests and the ciphers of the runtime itself (those the other patches recorded, or its lists)
    const runtimeDigests: Set<string> = runtimeList(crypto, RUNTIME_HASHES, (): string[] => Reflect.apply(native.getHashes, crypto, []))
    const runtimeCiphers: Set<string> = runtimeList(crypto, RUNTIME_CIPHERS, (): string[] => Reflect.apply(native.getCiphers, crypto, []))
    const lacksDigest = (name: unknown): name is string => lackedKeyDigest(name, runtimeDigests) !== undefined
    //The ciphers the encoder of keys of the runtime refuses for a form though the runtime lists them (Bun lists AES in
    //ECB, CFB, OFB, CTR and GCM, and DES-EDE, and encrypts and reads no key with them): an export of a key of the
    //runtime tried once for each name and form
    const refusals: Map<string, boolean> = new Map()
    let legacyProbe: object | undefined
    const codecRefuses = (name: string, form: 'pkcs8' | 'legacy'): boolean => {
        let refused: boolean | undefined = refusals.get(`${form} ${name}`)
        if (refused !== undefined) return refused
        legacyProbe ??= (Reflect.apply(native.generateKeyPairSync, crypto, ['ec', {namedCurve: 'prime256v1'}]) as { privateKey: object }).privateKey
        try {
            Reflect.apply(nativeExport, form === 'pkcs8' ? probe.privateKey : legacyProbe, [{type: form === 'pkcs8' ? 'pkcs8' : 'sec1', format: 'pem', cipher: name, passphrase: 'probe'}])
            refused = false
        } catch {
            refused = true
        }
        refusals.set(`${form} ${name}`, refused)
        return refused
    }
    //A digest given by its object identifier or by another name of OpenSSL: its name, which every runtime takes (Bun and
    //BoringSSL take no object identifier of a digest in their signatures and in OAEP, BoringSSL no SHA-256, SHA2-256…)
    const named = (name: unknown): unknown => canonicalDigest(name) ?? name
    //The digests the runtime refuses for the signatures of a type of key or for OAEP though Node.js takes them (Bun signs
    //with no SHA-3 on EC keys, BoringSSL with no RIPEMD-160 on RSA keys): a signature or an encryption of a key of the
    //runtime tried once for each name and use; the digests of SHA-1 and SHA-2 are taken by every runtime, not tried
    const refusalsOfDigests: Map<string, boolean> = new Map()
    let rsaProbe: object | undefined
    const COMMON_DIGEST: RegExp = /^(rsa-)?sha(1|224|256|384|512)$/i
    //The paddings too, on any digest: X9.31 (BoringSSL has none), PSS with the salt length of the largest or automatic
    const refusedDigest = (name: unknown, use: 'pkcs1' | 'pss' | 'ec' | 'oaep' | 'x931' | 'pss-2' | 'pss-3'): boolean => {
        const padding: boolean = use === 'x931' || use === 'pss-2' || use === 'pss-3'
        if (typeof name !== 'string' || (!padding && COMMON_DIGEST.test(name))) return false
        const entry: string = `${use} ${name.toLowerCase()}`
        let refused: boolean | undefined = refusalsOfDigests.get(entry)
        if (refused !== undefined) return refused
        try {
            if (use === 'ec') {
                legacyProbe ??= (Reflect.apply(native.generateKeyPairSync, crypto, ['ec', {namedCurve: 'prime256v1'}]) as { privateKey: object }).privateKey
                Reflect.apply(native.sign, crypto, [name, Buffer.from('lakutata'), legacyProbe])
            } else {
                rsaProbe ??= Reflect.apply(native.createPrivateKey, crypto, [{key: Buffer.from(PKCS1_PROBE_KEY, 'base64'), format: 'der', type: 'pkcs8'}]) as object
                if (use === 'oaep') Reflect.apply(native.publicEncrypt, crypto, [{key: rsaProbe, oaepHash: name}, Buffer.from('lakutata')])
                //No salt with PSS: the key of 1024 bits holds the digests of 512 bits
                else if (use === 'pss') Reflect.apply(native.sign, crypto, [name, Buffer.from('lakutata'), {key: rsaProbe, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 0}])
                else if (use === 'x931') Reflect.apply(native.sign, crypto, [name, Buffer.from('lakutata'), {key: rsaProbe, padding: 5}])
                else if (padding) Reflect.apply(native.sign, crypto, [name, Buffer.from('lakutata'), {key: rsaProbe, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: use === 'pss-2' ? -2 : -3}])
                else Reflect.apply(native.sign, crypto, [name, Buffer.from('lakutata'), rsaProbe])
            }
            refused = false
        } catch (error) {
            //Refused for the digest only: not for the size of the probe's key, nor for its data; a padding on a digest Node.js
            //takes, refused whatever the error
            refused = padding || /INVALID_DIGEST|UNKNOWN_ALGORITHM_TYPE/.test(String((error as { code?: unknown }).code))
        }
        refusalsOfDigests.set(entry, refused)
        return refused
    }
    //A cipher of the keys of a form the runtime lacks (in any mode: OpenSSL's errors and its encryptions which it does
    //not read back are those of the package too), or whose keys its encoder refuses
    const lacksCipher = (name: unknown, form: 'pkcs8' | 'legacy'): name is string => {
        if (typeof name !== 'string') return false
        const lower: string = name.toLowerCase()
        if (runtimeCiphers.has(lower)) return codecRefuses(lower, form)
        const entry = cipherEntry(lower)
        //A name the runtime takes without listing it (id-aes256-GCM, in the DEK-Info OpenSSL writes for AES-GCM)
        if (!entry) return !!crypto.getCipherInfo(lower) && codecRefuses(lower, form)
        return !runtimeCiphers.has(entry.info.name) || codecRefuses(entry.info.name, form)
    }
    const formOf = (type: unknown): 'pkcs8' | 'legacy' => type === 'pkcs8' ? 'pkcs8' : 'legacy'
    const keys: WeakMap<object, KeyMaterial> = new WeakMap()
    const cryptoKeys: WeakMap<object, CryptoKeyEntry> = new WeakMap()
    const ecdhs: WeakMap<object, EcdhState> = new WeakMap()
    const signs: WeakMap<object, SignEntry> = new WeakMap()
    let implementations: KeyImplementations | undefined
    let prototypes: { private: object, public: object } | undefined
    let ecdhPrototypePatched: boolean = false
    const implementation = (): KeyImplementations => implementations ??= load()
    const natives: Natives = {
        createHash: (...args: any[]) => crypto.createHash(...args),
        randomBytes: (size: number) => crypto.randomBytes(size),
        pbkdf2Sync: (...args: any[]) => crypto.pbkdf2Sync(...args),
        getCipherInfo: (name: string) => crypto.getCipherInfo(name),
        createCipheriv: (...args: any[]) => crypto.createCipheriv(...args),
        createDecipheriv: (...args: any[]) => crypto.createDecipheriv(...args),
        createPrivateKey: (input: unknown) => Reflect.apply(native.createPrivateKey, crypto, [input]),
        createPublicKey: (input: unknown) => Reflect.apply(native.createPublicKey, crypto, [input]),
        privateDecrypt: (key: unknown, data: Uint8Array) => Reflect.apply(native.privateDecrypt, crypto, [key, data]),
        publicEncrypt: (key: unknown, data: Uint8Array) => Reflect.apply(native.publicEncrypt, crypto, [key, data]),
        generateKeyPairSync: (type: string, options: object) => Reflect.apply(native.generateKeyPairSync, crypto, [type, options]),
        generateKeyPair: (type: string, options: object, callback: AnyFunction) => Reflect.apply(native.generateKeyPair, crypto, [type, options, callback]),
        generatePrimeSync: (...args: any[]) => Reflect.apply(native.generatePrimeSync, crypto, args),
        generatePrime: (...args: any[]) => Reflect.apply(native.generatePrime, crypto, args),
        verify: (...args: any[]) => Reflect.apply(native.verify, crypto, args),
        sign: (...args: any[]) => Reflect.apply(native.sign, crypto, args),
        createSecretKey: (...args: any[]) => Reflect.apply(native.createSecretKey, crypto, args),
        //Contained, the runtime's keys exported by the export of the copy (their prototypes are not patched)
        exportKey: (key: object, given: object): unknown => contained ? (crypto as PatchedKeyCrypto & { exportKey: AnyFunction }).exportKey(key, given) : (key as { export: AnyFunction }).export(given),
        constants: crypto.constants
    } as unknown as Natives
    //The key objects made here; the CryptoKeys made here, which node:crypto reads as their key objects
    const lookup = (value: unknown): KeyMaterial | undefined => value !== null && typeof value === 'object' ? keys.get(value) : undefined
    const isJsKeyObject = (value: unknown): boolean => lookup(value) !== undefined
    const isJsCryptoKey = (value: unknown): value is object => value !== null && typeof value === 'object' && cryptoKeys.has(value)
    const isJsKey = (value: unknown): boolean => isJsKeyObject(value) || isJsCryptoKey(value)
    const CryptoKeyClass: AnyFunction | undefined = (globalThis as { CryptoKey?: AnyFunction }).CryptoKey
    const isNativeKey = (value: unknown): boolean => (value instanceof crypto.KeyObject && !isJsKeyObject(value)) || (!!CryptoKeyClass && value instanceof CryptoKeyClass && !isJsCryptoKey(value))
    //The decryptions of the call being served: its input read here, then given decrypted to the runtime, decrypted once
    let decryptions: Implementations.Decryptions | undefined
    const served = <T>(call: () => T): T => {
        const outer: Implementations.Decryptions | undefined = decryptions
        decryptions = new Map()
        try {
            return call()
        } finally {
            decryptions = outer
        }
    }
    const materialOf = (input: unknown, context: Implementations.KeyContext): KeyMaterial | undefined => mayBeJsKey(input, isJsKeyObject) ? implementation().materialOf(input, context, natives, lookup, isNativeKey, decryptions) : undefined
    //An input which may be a key of the package, or one encrypted with a cipher the runtime lacks
    const mayBeOurs = (input: unknown): boolean => mayBeJsKey(input, isJsKey, lacksCipher)
    /**
     * An input of a key as the runtime reads it: a key of its types encrypted with a cipher it lacks given decrypted
     * (see decryptedInput), any other input as it is
     * @param input
     */
    const runtimeInput = (input: unknown): unknown => mayBeJsKey(input, isJsKeyObject, lacksCipher) ? implementation().decryptedInput(input, natives, lacksCipher, decryptions) ?? input : input
    /**
     * An input of node:crypto with a CryptoKey made here in place of its key object, as Node.js reads a CryptoKey (the
     * key itself, or the key of the options)
     * @param input
     */
    const unwrapCryptoKey = (input: unknown): unknown => {
        if (isJsCryptoKey(input)) return cryptoKeys.get(input)!.keyObject
        const key: unknown = input !== null && typeof input === 'object' ? (input as { key?: unknown }).key : undefined
        if (!isJsCryptoKey(key)) return input
        return Object.create(input as object, {key: {value: cryptoKeys.get(key)!.keyObject, enumerable: true, writable: true, configurable: true}})
    }

    /**
     * The key of the runtime an input of the signatures or of the RSA encryption stands for, checked as
     * prepareAsymmetricKey of Node.js checks it: a key object or a CryptoKey (or either as the key of options), or what
     * createPrivateKey and createPublicKey read (a private key given to check or to encrypt with is read as its public
     * key, which does what Node.js does with it)
     * @param input
     * @param kind The key the operation takes: private, or public (or private)
     */
    const runtimeKey = (input: unknown, kind: 'private' | 'public'): Implementations.NativeSigningKey => {
        const objectOf = (value: unknown): object | undefined => {
            if (value instanceof crypto.KeyObject) return value
            return CryptoKeyClass && value instanceof CryptoKeyClass ? (crypto.KeyObject as unknown as { from(key: unknown): object }).from(value) : undefined
        }
        let key: object | undefined = objectOf(input)
        if (!key && !isStringOrBytes(input)) {
            if (input === null || typeof input !== 'object') throw invalidArgType('key', KEY_TYPES, input)
            const {key: data, format} = input as { key?: unknown, format?: unknown }
            key = objectOf(data)
            if (!key && format !== 'jwk' && !isStringOrBytes(data)) throw invalidArgType('key.key', KEY_TYPES, data)
        }
        if (!key) return (kind === 'private' ? natives.createPrivateKey(runtimeInput(input) as never) : natives.createPublicKey(runtimeInput(input) as never)) as Implementations.NativeSigningKey
        const type: string = (key as { type: string }).type
        if (type !== 'private' && (kind === 'private' || type !== 'public')) throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', `Invalid key object type ${type}, expected ${kind === 'private' ? 'private' : 'private or public'}.`)
        return key as Implementations.NativeSigningKey
    }
    //DSA with the runtime's keys where the runtime reads them and signs and generates none (Bun): known by a check of
    //a signature of the runtime, the first time a key may be one
    let dsaPresent: boolean | undefined
    const runtimeLacksDsa = (): boolean => !(dsaPresent ??= implementation().runtimeHasDsa(natives))
    const dsaKey = (given: unknown, kind: 'private' | 'public'): Implementations.NativeSigningKey | undefined => {
        const input: unknown = unwrapCryptoKey(given)
        const keyObject: unknown = input instanceof crypto.KeyObject ? input : input !== null && typeof input === 'object' && (input as { key?: unknown }).key instanceof crypto.KeyObject ? (input as { key: unknown }).key : undefined
        if (keyObject ? (keyObject as { asymmetricKeyType?: string }).asymmetricKeyType !== 'dsa' : !mayBeDsaKey(input)) return undefined
        if (!runtimeLacksDsa()) return undefined
        let key: Implementations.NativeSigningKey
        try {
            key = runtimeKey(input, kind)
        } catch {
            //The runtime gives the errors of the input
            return undefined
        }
        return key.asymmetricKeyType === 'dsa' ? key : undefined
    }
    //The digest of a DSA signature: a name of no digest refused at once, as Node.js refuses it (its job is not made)
    const dsaDigestOf = (algorithm: string, data: Uint8Array): Buffer => {
        let hash: HashLike
        try {
            hash = crypto.createHash(algorithm)
        } catch {
            throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_DIGEST', `Invalid digest: ${algorithm}`)
        }
        hash.update(data)
        return hash.digest()
    }
    const digestOf = (algorithm: string, data: Uint8Array): Buffer => {
        const hash: HashLike = crypto.createHash(algorithm)
        hash.update(data)
        return hash.digest()
    }

    /**
     * The checks of the messages sent to other threads: a key object made here would arrive empty
     * @param message
     */
    const checkMessage = (message: unknown): void => {
        if (message === null || typeof message !== 'object') return
        //The objects of the message, without recursion; the primitives are not pushed
        const stack: object[] = [message]
        const seen: Set<object> = new Set()
        const push = (value: unknown): void => {
            if (value !== null && typeof value === 'object') stack.push(value)
        }
        while (stack.length) {
            const value: object = stack.pop()!
            if (seen.has(value)) continue
            seen.add(value)
            //node-compat: crypto (global) (named in the message only)
            if (keys.has(value) || cryptoKeys.has(value)) throw new DOMException('A key made in JavaScript in the executables compiled by Bun cannot be sent to another thread: export it (key.export() or crypto.subtle.exportKey()) and import it there from the export', 'DataCloneError')
            if (Array.isArray(value)) {
                for (let index: number = 0; index < value.length; index++) push(value[index])
            } else if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
                continue
            } else if (value instanceof Map) {
                value.forEach((entry: unknown, key: unknown): void => { push(key); push(entry) })
            } else if (value instanceof Set) {
                value.forEach(push)
            } else {
                for (const key in value) if (Object.hasOwn(value, key)) push((value as Record<string, unknown>)[key])
            }
        }
    }

    //The WebCrypto of the runtime: its SubtleCrypto, the prototype of its CryptoKeys
    const subtle: object | undefined = crypto.webcrypto?.subtle ?? (globalThis as { crypto?: { subtle?: object } }).crypto?.subtle
    const subtlePrototype: object | null | undefined = subtle && Object.getPrototypeOf(subtle)
    const SubtleCryptoClass: AnyFunction | undefined = (subtlePrototype as { constructor?: AnyFunction } | null | undefined)?.constructor
    const cryptoKeyPrototype: object | undefined = typeof CryptoKey === 'function' && CryptoKeyClass === CryptoKey ? CryptoKey.prototype : undefined
    const nativeSubtle: Record<string, AnyFunction | undefined> = {}
    const experimentalWarnings: Set<string> = new Set()
    let webCryptoOperations: Implementations.WebCryptoOperations | undefined
    let cryptoKeysPatched: boolean = false
    const webCrypto = (): Implementations.WebCryptoOperations => webCryptoOperations ??= implementation().createWebCrypto({
        subtle: subtle!,
        SubtleCrypto: SubtleCryptoClass,
        cryptoKeyPrototype: cryptoKeyPrototype!,
        native: nativeSubtle,
        natives: natives,
        lookup: lookup,
        isNativeKey: isNativeKey,
        stateOf: (value: unknown): CryptoKeyState | undefined => isJsCryptoKey(value) ? cryptoKeys.get(value) : undefined,
        cryptoKey: (state: CryptoKeyState): object => cryptoKeyOf(state),
        keyObject: (material: KeyMaterial): object => keyObject(material),
        experimental: (feature: string): void => {
            if (experimentalWarnings.has(feature)) return
            experimentalWarnings.add(feature)
            process.emitWarning(`${feature} is an experimental feature and might change at any time`, 'ExperimentalWarning')
        }
    })

    /**
     * The CryptoKey of a key made here (`keyObject.toCryptoKey()`)
     * @param self
     * @param material
     * @param args
     */
    const toCryptoKey = (self: object, material: KeyMaterial, args: any[]): unknown => {
        if (!subtle || !cryptoKeyPrototype) throw jsKeyRefused('WebCrypto')
        return webCrypto().toCryptoKey(self, material, args)
    }

    /**
     * Patch the accessors of the CryptoKeys, their inspection and util.types.isCryptoKey, when the first CryptoKey is
     * made here
     */
    const installCryptoKeys = (): void => {
        cryptoKeysPatched = true
        //Member by member, named as members of the global (see SubtleCrypto)
        Object.defineProperty(CryptoKey.prototype, 'type', getterDescriptor(CryptoKey.prototype, 'type', cryptoKeys, (entry: CryptoKeyEntry): string => entry.material?.type ?? 'secret'))
        Object.defineProperty(CryptoKey.prototype, 'extractable', getterDescriptor(CryptoKey.prototype, 'extractable', cryptoKeys, (entry: CryptoKeyEntry): boolean => entry.extractable))
        Object.defineProperty(CryptoKey.prototype, 'algorithm', getterDescriptor(CryptoKey.prototype, 'algorithm', cryptoKeys, (entry: CryptoKeyEntry): object => entry.shownAlgorithm ??= {...entry.algorithm}))
        Object.defineProperty(CryptoKey.prototype, 'usages', getterDescriptor(CryptoKey.prototype, 'usages', cryptoKeys, (entry: CryptoKeyEntry): string[] => entry.shownUsages ??= [...entry.usages]))
        //Shown as Node.js shows its CryptoKeys
        const inspect = (self: object, entry: CryptoKeyEntry | undefined, [depth, options]: any[]): { value: unknown } | undefined => {
            if (!entry) return undefined
            if (depth < 0) return {value: self}
            const shown = {type: entry.material?.type ?? 'secret', extractable: entry.extractable, algorithm: entry.algorithm, usages: entry.usages}
            return {value: `CryptoKey ${util.inspect(shown, {...options, depth: options?.depth == null ? null : options.depth - 1})}`}
        }
        if (typeof Object.getOwnPropertyDescriptor(CryptoKey.prototype, Symbol.for('nodejs.util.inspect.custom'))?.value === 'function') {
            Object.defineProperty(CryptoKey.prototype, Symbol.for('nodejs.util.inspect.custom'), methodDescriptor(CryptoKey.prototype, Symbol.for('nodejs.util.inspect.custom'), cryptoKeys, inspect))
        }
        patchCheck(util.types, 'isCryptoKey', isJsCryptoKey)
    }

    /**
     * A CryptoKey made here, of a state: its key object made when not given
     * @param state
     */
    const cryptoKeyOf = (state: CryptoKeyState): object => {
        if (!cryptoKeysPatched) installCryptoKeys()
        state.keyObject ??= keyObject(state.material!)
        const key: object = Object.create(cryptoKeyPrototype!)
        cryptoKeys.set(key, state)
        return key
    }

    /**
     * Patch the prototypes of the key objects, util.types.isKeyObject and the messages to other threads, when the
     * first key object is made
     */
    const installKeyObjects = (): { private: object, public: object } => {
        const pair = probe
        const privatePrototype: object = Object.getPrototypeOf(pair.privateKey)
        const publicPrototype: object = Object.getPrototypeOf(pair.publicKey)
        const impl: KeyImplementations = implementation()
        const type = (material: KeyMaterial): string => material.type
        const equals = (self: object, material: KeyMaterial | undefined, [other]: any[]): { value: unknown } | undefined => {
            const theirs: KeyMaterial | undefined = lookup(other)
            if (!material && !theirs) return undefined
            if (!(other instanceof crypto.KeyObject)) throw invalidArgType('otherKeyObject', 'an instance of KeyObject', other)
            return {value: !!material && !!theirs && impl.keysEqual(material, theirs)}
        }
        const asymmetricKeyType = (material: KeyMaterial): string | undefined => impl.asymmetricKeyType(material)
        const asymmetricKeyDetails = (material: KeyMaterial): unknown => impl.keyDetails(material)
        //Contained: the key objects made here on prototypes of their own, made of the runtime's (instanceof KeyObject
        //holds), the accessors and methods defined there; those of the runtime left as they are
        if (contained) {
            const derived = (sample: object, prototype: object): object => {
                const own: object = Object.create(prototype)
                Object.defineProperty(own, 'type', getterDescriptor(ownerOf(sample, 'type'), 'type', keys, type))
                Object.defineProperty(own, 'equals', methodDescriptor(ownerOf(sample, 'equals'), 'equals', keys, equals))
                Object.defineProperty(own, 'asymmetricKeyType', getterDescriptor(ownerOf(sample, 'asymmetricKeyType'), 'asymmetricKeyType', keys, asymmetricKeyType))
                Object.defineProperty(own, 'asymmetricKeyDetails', getterDescriptor(ownerOf(sample, 'asymmetricKeyDetails'), 'asymmetricKeyDetails', keys, asymmetricKeyDetails))
                Object.defineProperty(own, 'export', methodDescriptor(ownerOf(sample, 'export'), 'export', keys, (self: object, material: KeyMaterial | undefined, [given]: any[]): MethodResult => material ? {value: impl.exportKey(material, given, natives)} : undefined))
                return own
            }
            return {private: derived(pair.privateKey, privatePrototype), public: derived(pair.publicKey, publicPrototype)}
        }
        //Each name patched once, on the prototype holding it in the chain of the private or the public key
        const owners = (name: string): Set<object> => new Set([ownerOf(pair.privateKey, name), ownerOf(pair.publicKey, name)])
        for (const owner of owners('type')) patchGetter(owner, 'type', keys, type)
        for (const owner of owners('equals')) patchMethod(owner, 'equals', keys, equals)
        for (const owner of owners('asymmetricKeyType')) patchGetter(owner, 'asymmetricKeyType', keys, asymmetricKeyType)
        for (const owner of owners('asymmetricKeyDetails')) patchGetter(owner, 'asymmetricKeyDetails', keys, asymmetricKeyDetails)
        for (const owner of owners('toCryptoKey')) {
            patchMethod(owner, 'toCryptoKey', keys, (self: object, material: KeyMaterial | undefined, args: any[]): { value: unknown } | undefined => material ? {value: toCryptoKey(self, material, args)} : undefined)
        }
        patchCheck(util.types, 'isKeyObject', isJsKeyObject)
        //The web Worker of Bun is another class than the one of node:worker_threads
        for (const owner of new Set([threads.Worker, threads.MessagePort, threads.BroadcastChannel, WebWorker as { prototype: object } | undefined])) {
            const descriptor: PropertyDescriptor | undefined = owner && Object.getOwnPropertyDescriptor(owner.prototype, 'postMessage')
            if (typeof descriptor?.value !== 'function') continue
            const postMessage: AnyFunction = descriptor.value
            Object.defineProperty(owner!.prototype, 'postMessage', {...descriptor, value: shaped(postMessage, (self: unknown, args: any[]): unknown => (checkMessage(args[0]), Reflect.apply(postMessage, self, args)))})
        }

        const structuredClone: AnyFunction | undefined = (globalThis as { structuredClone?: AnyFunction }).structuredClone
        if (structuredClone) (globalThis as { structuredClone?: AnyFunction }).structuredClone = shaped(structuredClone, (self: unknown, args: any[]): unknown => (checkMessage(args[0]), Reflect.apply(structuredClone, self, args)))
        return {private: privatePrototype, public: publicPrototype}
    }
    //The data given to a worker when it is created, checked once keys are made here: the constructors are wrapped at
    //once, as the code may take them before (const {Worker} = require('node:worker_threads'))
    const guardConstructor = (Constructor: AnyFunction): AnyFunction => new Proxy(Constructor, {
        construct: (target: AnyFunction, args: any[], newTarget: AnyFunction): object => {
            if (prototypes) checkMessage((args[1] as { workerData?: unknown } | undefined)?.workerData)
            return Reflect.construct(target, args, newTarget)
        }
    })
    const WebWorker: AnyFunction | undefined = (globalThis as { Worker?: AnyFunction }).Worker
    if (!contained && typeof threads.Worker === 'function') threads.Worker = guardConstructor(threads.Worker) as typeof threads.Worker
    if (!contained && typeof WebWorker === 'function' && WebWorker !== threads.Worker) (globalThis as { Worker?: unknown }).Worker = guardConstructor(WebWorker)
    const keyObject = (material: KeyMaterial): object => {
        prototypes ??= installKeyObjects()
        const key: object = Object.create(material.type === 'private' ? prototypes.private : prototypes.public)
        keys.set(key, material)
        return key
    }

    //The exports of the key objects, patched at once: those of the keys made here, and those of the runtime's private
    //keys with a cipher it lacks (encrypted here); on the prototype holding export in the chain of each kind of key
    const probe = Reflect.apply(native.generateKeyPairSync, crypto, ['ed25519']) as { privateKey: object, publicKey: object }
    const nativeExport: AnyFunction = (ownerOf(probe.privateKey, 'export') as Record<string, AnyFunction>).export
    const exported = (self: object, material: KeyMaterial | undefined, [given]: any[]): MethodResult => {
        if (material) return {value: implementation().exportKey(material, given, natives)}
        const cipher: unknown = given !== null && typeof given === 'object' ? (given as { cipher?: unknown }).cipher : undefined
        if ((self as { type?: unknown }).type !== 'private' || !lacksCipher(cipher, formOf((given as { type?: unknown }).type))) return undefined
        return {value: implementation().exportRuntimeKey(self as never, given, natives)}
    }
    if (contained) {
        //The export of any key object, as key.export() gives it in the executables (the runtime's keys with a cipher it
        //lacks encrypted here)
        (crypto as PatchedKeyCrypto & { exportKey?: AnyFunction }).exportKey = (key: object, given?: unknown): unknown => {
            const result: MethodResult = exported(key, keys.get(key), [given])
            return result && 'value' in result ? result.value : Reflect.apply((key as { export: AnyFunction }).export, key, [given])
        }
    } else {
        for (const owner of new Set([ownerOf(probe.privateKey, 'export'), ownerOf(probe.publicKey, 'export')])) patchMethod(owner, 'export', keys, exported)
    }

    crypto.createPrivateKey = shaped(native.createPrivateKey, (self: unknown, args: any[]): unknown => served((): unknown => {
        const material: KeyMaterial | undefined = materialOf(unwrapCryptoKey(args[0]), 'createPrivate')
        return material ? keyObject(material) : Reflect.apply(native.createPrivateKey, self, [runtimeInput(args[0]), ...args.slice(1)])
    }))
    crypto.createPublicKey = shaped(native.createPublicKey, (self: unknown, args: any[]): unknown => served((): unknown => {
        const material: KeyMaterial | undefined = materialOf(unwrapCryptoKey(args[0]), 'createPublic')
        return material ? keyObject(material) : Reflect.apply(native.createPublicKey, self, [runtimeInput(args[0]), ...args.slice(1)])
    }))
    //The private key of a generation encrypted with a cipher the runtime lacks
    const encryptsHere = (options: unknown): boolean => {
        const encoding: unknown = options !== null && typeof options === 'object' ? (options as { privateKeyEncoding?: unknown }).privateKeyEncoding : undefined
        return encoding !== null && typeof encoding === 'object' && lacksCipher((encoding as { cipher?: unknown }).cipher, formOf((encoding as { type?: unknown }).type))
    }
    crypto.generateKeyPairSync = shaped(native.generateKeyPairSync, (self: unknown, args: any[]): unknown => {
        if (generatesInJavaScript(args[0], args[1])) return implementation().generateKeyPairSync(args[0], args[1], natives, keyObject)
        if (args[0] === 'dsa' && runtimeLacksDsa()) return implementation().generateDsaKeyPairSyncHere(args[1], natives)
        if (encryptsHere(args[1])) return implementation().generateRuntimeKeyPairSync(args[0], args[1], natives)
        return Reflect.apply(native.generateKeyPairSync, self, args)
    })
    crypto.generateKeyPair = shaped(native.generateKeyPair, (self: unknown, args: any[]): unknown => {
        const options: unknown = typeof args[1] === 'function' ? undefined : args[1]
        if (generatesInJavaScript(args[0], options)) return implementation().generateKeyPair(args[0], args[1], args[2], natives, keyObject)
        if (args[0] === 'dsa' && runtimeLacksDsa()) return implementation().generateDsaKeyPairHere(args[1], args[2], natives)
        if (encryptsHere(options)) return implementation().generateRuntimeKeyPair(args[0], args[1], args[2], natives)
        return Reflect.apply(native.generateKeyPair, self, args)
    })

    /**
     * The result of a one-shot operation, given to its callback later when it has one (as the jobs of Node.js are):
     * the errors of its digest and of the length of its context thrown at once, as Node.js checks them when it creates
     * the job
     * @param callback
     * @param run
     */
    const deliver = (callback: AnyFunction | undefined, run: () => unknown): unknown => {
        if (!callback) return run()
        let value: unknown
        try {
            value = run()
        } catch (error) {
            const failure: Error & { code?: string } = error as Error & { code?: string }
            if (failure.code === 'ERR_CRYPTO_INVALID_DIGEST' || failure.code === 'ERR_OUT_OF_RANGE') throw error
            //The errors of the jobs of Node.js: OpenSSL's messages, no code; a context refused is a failure of the job
            const message: string = failure.code === 'ERR_CRYPTO_OPERATION_FAILED' && failure.message === 'Context parameter is unsupported' ? 'Deriving bits failed' : failure.message
            setImmediate((): void => callback(new Error(message)))
            return undefined
        }
        setImmediate((): void => callback(null, value))
        return undefined
    }
    //Whether the runtime refuses a digest for the type of a key of its own (an input it cannot read gives its errors)
    const refusedFor = (algorithm: unknown, given: unknown, part: 'private' | 'public'): boolean => {
        //No key, or a key of the package, or a digest no hash takes: the errors and the paths of their own
        if (typeof algorithm !== 'string' || given === null || typeof given !== 'object' && typeof given !== 'string' || mayBeOurs(given) || !digestKnown(algorithm)) return false
        const options: Implementations.SignatureOptions = signatureOptions(unwrapCryptoKey(given))
        const paddingOption: boolean = options.padding === 5 || (options.padding === crypto.constants.RSA_PKCS1_PSS_PADDING && (options.saltLength === -2 || options.saltLength === -3))
        if (COMMON_DIGEST.test(algorithm) && !paddingOption) return false
        let key: Implementations.NativeSigningKey
        try {
            key = runtimeKey(unwrapCryptoKey(given), part)
        } catch {
            return false
        }
        if (key.asymmetricKeyType === 'ec') return refusedDigest(algorithm, 'ec')
        if (key.asymmetricKeyType !== 'rsa') return false
        if (options.padding === 5 && refusedDigest(algorithm, 'x931')) return true
        if (options.padding === crypto.constants.RSA_PKCS1_PSS_PADDING && (options.saltLength === -2 || options.saltLength === -3) && refusedDigest(algorithm, options.saltLength === -2 ? 'pss-2' : 'pss-3')) return true
        if (COMMON_DIGEST.test(algorithm)) return false
        //The digests OpenSSL refuses for RSA, which a runtime may take (Bun signs PSS on BLAKE2b): the errors of Node.js
        if (/^(blake2b512|blake2s256|shake128|shake256)$/.test(jsDigest(algorithm) ?? '')) return true
        return refusedDigest(algorithm, signatureOptions(unwrapCryptoKey(given)).padding === crypto.constants.RSA_PKCS1_PSS_PADDING ? 'pss' : 'pkcs1')
    }
    //A digest the runtime lacks, or refuses for the type of the key: every key signs and checks here, the runtime's own
    //on the digest of the patch; a digest given by its object identifier, by its name
    crypto.sign = shaped(native.sign, (self: unknown, input: any[]): unknown => served((): unknown => {
        const args: any[] = input.length ? [named(input[0]), input[1], withPssSaltDefault(input[2]), ...input.slice(3)] : input
        const [algorithm, data, given, callback] = args
        const lacking: boolean = lacksDigest(algorithm) || refusedFor(algorithm, given, 'private')
        const dsa: Implementations.NativeSigningKey | undefined = !lacking && !mayBeOurs(given) ? dsaKey(given, 'private') : undefined
        if (!lacking && !dsa && !mayBeOurs(given)) return Reflect.apply(native.sign, self, args)
        const key: unknown = unwrapCryptoKey(given)
        if (algorithm != null && typeof algorithm !== 'string') throw invalidArgType('algorithm', 'of type string', algorithm)
        if (callback !== undefined && typeof callback !== 'function') throw invalidArgType('callback', 'of type function', callback)
        const bytes: Uint8Array = bytesOf(data, 'data')
        if (!key) throw nodeError(Error, 'ERR_CRYPTO_SIGN_KEY_REQUIRED', 'No key provided to sign')
        const options: Implementations.SignatureOptions = signatureOptions(key)
        const material: KeyMaterial | undefined = materialOf(key, 'consumePrivate')
        if (material) return deliver(callback, (): Buffer => implementation().signData(natives, algorithm, bytes, material, options))
        //A DSA key of an input read here (encrypted with a cipher the runtime lacks)
        const dsaHere: Implementations.NativeSigningKey | undefined = dsa ?? (lacking ? undefined : dsaKey(given, 'private'))
        if (!lacking && !dsaHere) return Reflect.apply(native.sign, self, [algorithm, data, runtimeInput(given), ...args.slice(3)])
        const runtime: Implementations.NativeSigningKey = dsaHere ?? runtimeKey(key, 'private')
        if (runtime.asymmetricKeyType === 'dsa' && runtimeLacksDsa()) {
            const name: string = algorithm ?? 'sha256'
            const digest: Buffer = dsaDigestOf(name, bytes)
            return deliver(callback, (): Buffer => {
                implementation().checkDsaDigest(natives, name)
                return implementation().dsaSignDigest(natives, implementation().dsaKeyOf(runtime), digest, options.dsaEncoding)
            })
        }
        const hash: Buffer = digestOf(algorithm, bytes)
        return deliver(callback, (): Buffer => implementation().nativeSignDigest(natives, runtime, hash, options, true, algorithm))
    }))
    crypto.verify = shaped(native.verify, (self: unknown, input: any[]): unknown => served((): unknown => {
        const args: any[] = input.length ? [named(input[0]), input[1], withPssSaltDefault(input[2]), signatureInput(input[3]), ...input.slice(4)] : input
        const [algorithm, data, given, signature, callback] = args
        const lacking: boolean = lacksDigest(algorithm) || refusedFor(algorithm, given, 'public')
        const dsa: Implementations.NativeSigningKey | undefined = !lacking && !mayBeOurs(given) ? dsaKey(given, 'public') : undefined
        if (!lacking && !dsa && !mayBeOurs(given)) return Reflect.apply(native.verify, self, args)
        const key: unknown = unwrapCryptoKey(given)
        if (algorithm != null && typeof algorithm !== 'string') throw invalidArgType('algorithm', 'of type string', algorithm)
        if (callback !== undefined && typeof callback !== 'function') throw invalidArgType('callback', 'of type function', callback)
        const bytes: Uint8Array = bytesOf(data, 'data')
        const options: Implementations.SignatureOptions = signatureOptions(key)
        if (!ArrayBuffer.isView(signature)) throw invalidArgType('signature', 'of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView', input[3])
        const signatureBytes: Uint8Array = new Uint8Array(signature.buffer, signature.byteOffset, signature.byteLength)
        const material: KeyMaterial | undefined = materialOf(key, 'consumePublic')
        if (material) return deliver(callback, (): boolean => implementation().verifyData(natives, algorithm, bytes, material, signatureBytes, options))
        const dsaHere: Implementations.NativeSigningKey | undefined = dsa ?? (lacking ? undefined : dsaKey(given, 'public'))
        if (!lacking && !dsaHere) return Reflect.apply(native.verify, self, [algorithm, data, runtimeInput(given), ...args.slice(3)])
        const runtime: Implementations.NativeSigningKey = dsaHere ?? runtimeKey(key, 'public')
        if (runtime.asymmetricKeyType === 'dsa' && runtimeLacksDsa()) {
            const name: string = algorithm ?? 'sha256'
            const digest: Buffer = dsaDigestOf(name, bytes)
            return deliver(callback, (): boolean => {
                implementation().checkDsaDigest(natives, name)
                return implementation().dsaVerifyDigest(implementation().dsaKeyOf(runtime), digest, signatureBytes, options.dsaEncoding)
            })
        }
        const hash: Buffer = digestOf(algorithm, bytes)
        return deliver(callback, (): boolean => implementation().nativeVerifyDigest(natives, runtime, hash, signatureBytes, options, true, algorithm))
    }))

    //The Sign and Verify objects: a hash of what they are given, for the keys made here; on a digest the runtime
    //lacks, an object of the runtime made on another digest (which never signs), all of whose keys sign here
    //The Sign and Verify objects patched, except contained (their prototypes are the runtime's)
    if (!contained) {
    const signPrototype: object = Object.getPrototypeOf(Reflect.apply(native.createSign, crypto, ['sha256']))
    const verifyPrototype: object = Object.getPrototypeOf(Reflect.apply(native.createVerify, crypto, ['sha256']))
    //A digest the runtime lacks, or one it refuses for a type of key (the key is given later) which it hashes: the object
    //signs here whatever its key; a digest given by its object identifier, by its name
    const carried = (input: any[]): { lacking: boolean, args: any[], algorithm: unknown } => {
        const algorithm: unknown = named(input[0])
        const args: any[] = input.length ? [algorithm, ...input.slice(1)] : input
        const lacking: boolean = lacksDigest(algorithm) || (typeof algorithm === 'string' && !COMMON_DIGEST.test(algorithm) && digestKnown(algorithm) &&
            (refusedDigest(algorithm, 'pkcs1') || refusedDigest(algorithm, 'pss') || refusedDigest(algorithm, 'ec')))
        return {lacking: lacking, args: lacking ? ['sha256', ...args.slice(1)] : args, algorithm: algorithm}
    }
    const register = (object: object, algorithm: string, lacking: boolean): object => {
        //A key made here may sign or check what it is given: a PEM given to sign() is read there (SHAKE of its
        //default length, without the deprecation of its creation without one: OpenSSL refuses its digest, see finish)
        let hash: HashLike | undefined
        try {
            hash = crypto.createHash(algorithm, xofLength(algorithm))
        } catch {
            //A name the hashes do not take: no key made here signs with it
        }
        signs.set(object, {algorithm: algorithm, hash: hash, carrier: lacking})
        return object
    }
    for (const name of ['createSign', 'createVerify'] as const) {
        const create: AnyFunction = native[name]
        crypto[name] = shaped(create, (self: unknown, args: any[]): unknown => {
            const made = carried(args)
            return register(Reflect.apply(create, self, made.args), made.algorithm as string, made.lacking)
        })
    }
    //The deprecated constructors, called with new or without
    for (const name of ['Sign', 'Verify'] as const) {
        const Constructor: AnyFunction | undefined = native[name]
        if (typeof Constructor !== 'function') continue
        crypto[name] = new Proxy(Constructor, {
            construct: (target: AnyFunction, args: any[], newTarget: AnyFunction): object => {
                const made = carried(args)
                return register(Reflect.construct(target, made.args, newTarget), made.algorithm as string, made.lacking)
            },
            apply: (target: AnyFunction, self: unknown, args: any[]): unknown => {
                const made = carried(args)
                return register(Reflect.apply(target, self, made.args), made.algorithm as string, made.lacking)
            }
        })
    }
    for (const prototype of new Set([signPrototype, verifyPrototype])) {
        patchMethod(prototype, 'update', signs, (self: object, entry: SignEntry | undefined, args: any[]): { value: unknown } | undefined => {
            if (!entry) return undefined
            //The data checked before the state, as Node.js checks them (by a hash of the same checks)
            if (entry.finished) {
                (crypto.createHash(entry.algorithm) as HashLike).update(args[0], args[1])
                throw notInitialised()
            }
            if (entry.carrier) {
                entry.hash!.update(args[0], args[1])
                return {value: self}
            }
            if (entry.hash && (typeof args[0] === 'string' || ArrayBuffer.isView(args[0]))) entry.hash.update(args[0], args[1])
            return undefined
        })
    }
    //The digest, once: the state of the object is spent then, as OpenSSL spends it; OpenSSL's final of the digest of an
    //XOF (SHAKE) fails, whatever the key
    const finish = (entry: SignEntry | undefined): Uint8Array => {
        if (!entry?.hash) throw jsKeyRefused('a Sign or Verify object not created by crypto.createSign() or crypto.createVerify()')
        if (entry.finished) throw notInitialised()
        entry.finished = true
        const digest: Uint8Array = entry.hash.digest()
        if (xofLength(entry.algorithm)) throw nodeError(Error, 'ERR_OSSL_CRYPTO_MALLOC_FAILURE', 'error:078C0100:common libcrypto routines::malloc failure')
        return digest
    }
    const signsInOneShot = (material: KeyMaterial | undefined, runtime: Implementations.NativeSigningKey | undefined): boolean => material ? material.kind === 'ed448' : runtime!.asymmetricKeyType === 'ed25519' || runtime!.asymmetricKeyType === 'ed448'
    //Whether an object signs or checks here whatever its key: on a digest the runtime lacks, or once it did here
    const ours = (entry: SignEntry | undefined): boolean => !!entry && (!!entry.carrier || !!entry.finished)
    patchMethod(signPrototype, 'sign', signs, (self: object, entry: SignEntry | undefined, input: any[]): MethodResult => served((): MethodResult => {
        const args: any[] = input.length ? [withPssSaltDefault(input[0]), ...input.slice(1)] : input
        const [given, encoding] = args
        //A padding the runtime refuses (X9.31, PSS with the largest salt): signed here on the digest of the object
        const refused: boolean = !ours(entry) && !!entry?.hash && !!given && refusedFor(entry.algorithm, given, 'private')
        const dsa: Implementations.NativeSigningKey | undefined = !ours(entry) && !refused && given && !mayBeOurs(given) ? dsaKey(given, 'private') : undefined
        if (!ours(entry) && !refused && !dsa && (!given || !mayBeOurs(given))) return given === input[0] ? undefined : {args: args}
        if (!given) throw nodeError(Error, 'ERR_CRYPTO_SIGN_KEY_REQUIRED', 'No key provided to sign')
        const options: unknown = unwrapCryptoKey(given)
        const material: KeyMaterial | undefined = materialOf(options, 'consumePrivate')
        const dsaHere: Implementations.NativeSigningKey | undefined = dsa || (!material && !ours(entry) && !refused ? dsaKey(given, 'private') : undefined)
        if (!material && !ours(entry) && !refused && !dsaHere) return {args: [runtimeInput(given), ...args.slice(1)]}
        const runtime: Implementations.NativeSigningKey | undefined = material ? undefined : dsaHere || runtimeKey(options, 'private')
        const optionsOf: Implementations.SignatureOptions = signatureOptions(options)
        if (signsInOneShot(material, runtime)) throw oneShotOnly()
        const hash: Uint8Array = finish(entry)
        if (runtime?.asymmetricKeyType === 'dsa' && runtimeLacksDsa()) {
            implementation().checkDsaDigest(natives, entry!.algorithm)
            return {value: encoded(implementation().dsaSignDigest(natives, implementation().dsaKeyOf(runtime), hash, optionsOf.dsaEncoding), encoding)}
        }
        const signature: Buffer = material ? implementation().signDigest(natives, material, hash, optionsOf, entry?.algorithm) : implementation().nativeSignDigest(natives, runtime!, hash, optionsOf, false, entry!.algorithm)
        return {value: encoded(signature, encoding)}
    }))
    patchMethod(verifyPrototype, 'verify', signs, (self: object, entry: SignEntry | undefined, input: any[]): MethodResult => served((): MethodResult => {
        const args: any[] = input.length ? [withPssSaltDefault(input[0]), ...input.slice(1)] : input
        const [given, signature, encoding] = args
        //The key checked before the signature, as Node.js checks them (Bun's own Verify checks the signature first)
        if (!ours(entry) && typeof signature !== 'string' && !ArrayBuffer.isView(signature)) {
            const input: unknown = unwrapCryptoKey(given)
            const keyObject: unknown = input instanceof crypto.KeyObject ? input : input !== null && typeof input === 'object' && (input as { key?: unknown }).key instanceof crypto.KeyObject ? (input as { key: unknown }).key : undefined
            if ((keyObject as { type?: string } | undefined)?.type === 'secret') throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', 'Invalid key object type secret, expected private or public.')
        }
        const refused: boolean = !ours(entry) && !!entry?.hash && refusedFor(entry.algorithm, given, 'public')
        const dsa: Implementations.NativeSigningKey | undefined = !ours(entry) && !refused && !mayBeOurs(given) ? dsaKey(given, 'public') : undefined
        if (!ours(entry) && !refused && !dsa && !mayBeOurs(given)) return given === input[0] ? undefined : {args: args}
        const options: unknown = unwrapCryptoKey(given)
        const material: KeyMaterial | undefined = materialOf(options, 'consumePublic')
        const dsaHere: Implementations.NativeSigningKey | undefined = dsa || (!material && !ours(entry) && !refused ? dsaKey(given, 'public') : undefined)
        if (!material && !ours(entry) && !refused && !dsaHere) return {args: [runtimeInput(given), ...args.slice(1)]}
        const runtime: Implementations.NativeSigningKey | undefined = material ? undefined : dsaHere || runtimeKey(options, 'public')
        const optionsOf: Implementations.SignatureOptions = signatureOptions(options)
        const signatureBytes: Uint8Array = bytesOf(signature, 'signature', encoding)
        if (signsInOneShot(material, runtime)) throw oneShotOnly()
        implementation().checkVerifyObjectSignature(material, runtime, signatureBytes, optionsOf)
        const hash: Uint8Array = finish(entry)
        try {
            if (runtime?.asymmetricKeyType === 'dsa' && runtimeLacksDsa()) {
                implementation().checkDsaDigest(natives, entry!.algorithm)
                return {value: implementation().dsaVerifyDigest(implementation().dsaKeyOf(runtime), hash, signatureBytes, optionsOf.dsaEncoding)}
            }
            return {value: material ? implementation().verifyDigest(natives, material, hash, signatureBytes, optionsOf, entry?.algorithm) : implementation().nativeVerifyDigest(natives, runtime!, hash, signatureBytes, optionsOf, false, entry!.algorithm)}
        } catch (error) {
            //Where OpenSSL refuses the options (padding, salt length, digest), a Verify object gives false (VerifyFinal
            //of Node.js); a key whose type checks nothing still fails
            const code: string = String((error as { code?: unknown }).code)
            if (code.startsWith('ERR_OSSL') && code !== 'ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE') return {value: false}
            throw error
        }
    }))
    }

    //The ECDH objects patched, except contained
    if (!contained) {
    //The ECDH objects on the curves of the package
    const ecdhPrototype: object = crypto.ECDH.prototype
    const installEcdh = (): void => {
        ecdhPrototypePatched = true
        const impl: KeyImplementations = implementation()
        patchMethod(ecdhPrototype, 'generateKeys', ecdhs, (self: object, state: EcdhState | undefined, [encoding, format]: any[]): { value: unknown } | undefined => {
            if (!state) return undefined
            const pointFormat = impl.pointFormat(format)
            impl.generateEcdhKeys(state, natives.randomBytes)
            return {value: encoded(impl.ecdhPublicKey(state, pointFormat), encoding)}
        })
        patchMethod(ecdhPrototype, 'getPublicKey', ecdhs, (self: object, state: EcdhState | undefined, [encoding, format]: any[]): { value: unknown } | undefined => state ? {value: encoded(impl.ecdhPublicKey(state, impl.pointFormat(format)), encoding)} : undefined)
        patchMethod(ecdhPrototype, 'getPrivateKey', ecdhs, (self: object, state: EcdhState | undefined, [encoding]: any[]): { value: unknown } | undefined => state ? {value: encoded(impl.ecdhPrivateKey(state), encoding)} : undefined)
        patchMethod(ecdhPrototype, 'computeSecret', ecdhs, (self: object, state: EcdhState | undefined, [key, inputEncoding, outputEncoding]: any[]): { value: unknown } | undefined => state ? {value: encoded(impl.computeEcdhSecret(state, bytesOf(key, 'key', inputEncoding)), outputEncoding)} : undefined)
        patchMethod(ecdhPrototype, 'setPrivateKey', ecdhs, (self: object, state: EcdhState | undefined, [key, encoding]: any[]): { value: unknown } | undefined => {
            if (!state) return undefined
            impl.setEcdhPrivateKey(state, bytesOf(key, 'key', encoding))
            return {value: self}
        })
        patchMethod(ecdhPrototype, 'setPublicKey', ecdhs, (self: object, state: EcdhState | undefined, [key, encoding]: any[]): { value: unknown } | undefined => {
            if (!state) return undefined
            impl.setEcdhPublicKey(state, bytesOf(key, 'key', encoding))
            return {value: self}
        })
    }
    const ecdhObject = (curve: string): object => {
        if (!ecdhPrototypePatched) installEcdh()
        const ecdh: object = Object.create(ecdhPrototype)
        ecdhs.set(ecdh, {curve: curve as EcdhState['curve']})
        return ecdh
    }
    crypto.createECDH = shaped(native.createECDH, (self: unknown, args: any[]): unknown => typeof args[0] === 'string' && JS_CURVES.has(args[0]) ? ecdhObject(args[0]) : Reflect.apply(native.createECDH, self, args))
    const convertKey: AnyFunction = native.ECDH.convertKey
    const ECDH: PatchedKeyCrypto['ECDH'] = new Proxy(native.ECDH, {
        construct: (target: AnyFunction, args: any[], newTarget: AnyFunction): object => typeof args[0] === 'string' && JS_CURVES.has(args[0]) ? ecdhObject(args[0]) : Reflect.construct(target, args, newTarget),
        apply: (target: AnyFunction, self: unknown, args: any[]): unknown => typeof args[0] === 'string' && JS_CURVES.has(args[0]) ? ecdhObject(args[0]) : Reflect.apply(target, self, args)
    }) as PatchedKeyCrypto['ECDH']
    Object.defineProperty(native.ECDH, 'convertKey', {
        ...Object.getOwnPropertyDescriptor(native.ECDH, 'convertKey'),
        value: shaped(convertKey, (self: unknown, args: any[]): unknown => {
            const [key, curve, inputEncoding, outputEncoding, format] = args
            if (typeof curve !== 'string' || !JS_CURVES.has(curve)) return Reflect.apply(convertKey, self, args)
            const impl: KeyImplementations = implementation()
            const bytes: Uint8Array = bytesOf(key, 'key', inputEncoding)
            return encoded(impl.convertEcdhKey(curve as EcdhState['curve'], bytes, impl.pointFormat(format)), outputEncoding)
        })
    })
    crypto.ECDH = ECDH
    }
    crypto.getCurves = shaped(native.getCurves, (self: unknown, args: any[]): string[] => {
        const curves: string[] = Reflect.apply(native.getCurves, self, args)
        return [...curves, ...[...JS_CURVES].filter((curve: string): boolean => !curves.includes(curve))].sort()
    })

    crypto.diffieHellman = shaped(native.diffieHellman, (self: unknown, args: any[]): unknown => {
        const [options, callback] = args
        if (!options || typeof options !== 'object' || (!isJsKey(options.privateKey) && !isJsKey(options.publicKey))) return Reflect.apply(native.diffieHellman, self, args)
        if (callback !== undefined && typeof callback !== 'function') throw invalidArgType('callback', 'of type function', callback)
        const {privateKey, publicKey} = options
        if (!(privateKey instanceof crypto.KeyObject)) throw invalidArgValue('options.privateKey', privateKey)
        if (!(publicKey instanceof crypto.KeyObject)) throw invalidArgValue('options.publicKey', publicKey)
        const privateType: string = (privateKey as { type: string }).type
        const publicType: string = (publicKey as { type: string }).type
        if (privateType !== 'private') throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', `Invalid key object type ${privateType}, expected private.`)
        if (publicType !== 'public' && publicType !== 'private') throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', `Invalid key object type ${publicType}, expected private or public.`)
        const types: [string | undefined, string | undefined] = [(privateKey as { asymmetricKeyType?: string }).asymmetricKeyType, (publicKey as { asymmetricKeyType?: string }).asymmetricKeyType]
        return deliver(callback, (): Buffer => implementation().sharedSecret(lookup(privateKey), lookup(publicKey), types))
    })

    /**
     * The error of the RSA encryption for a key of a type implemented here, none of which is an RSA key: Node.js's
     * checks of the arguments, then its error for the type
     * @param name
     * @param options
     * @param material The key, read as the operation reads it (its type checked)
     * @param buffer
     */
    const encryptionRefused = (name: string, options: unknown, material: KeyMaterial, buffer: unknown): Error => {
        const {oaepHash, oaepLabel, encoding} = options !== null && typeof options === 'object' && !isJsKey(options) ? options as { oaepHash?: unknown, oaepLabel?: unknown, encoding?: string } : {} as Record<string, undefined>
        if (oaepHash !== undefined && typeof oaepHash !== 'string') return invalidArgType('key.oaepHash', 'of type string', oaepHash)
        if (oaepLabel !== undefined) bytesOf(oaepLabel, 'key.oaepLabel', encoding)
        bytesOf(buffer, 'buffer', encoding)
        if (material.kind !== 'rsa-pss') return nodeError(Error, 'ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'error:03000096:digital envelope routines::operation not supported for this keytype')
        if (name !== 'privateEncrypt') return nodeError(Error, 'ERR_OSSL_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'error:1C8000B2:Provider routines::operation not supported for this keytype')
        //PSS itself with a digest of OAEP: OpenSSL fails without an error of its own
        const padding: unknown = (options as { padding?: unknown } | null)?.padding
        return padding === crypto.constants.RSA_PKCS1_PSS_PADDING && oaepHash !== undefined ? new Error('error:00000000:lib(0)::reason(0)') : nodeError(Error, 'ERR_OSSL_ILLEGAL_OR_UNSUPPORTED_PADDING_MODE', 'error:1C8000A5:Provider routines::illegal or unsupported padding mode')
    }
    //The RSA encryption of the runtime cannot use the keys made here. OAEP on a digest the runtime lacks is done here,
    //with the runtime's keys; the other paddings take no digest of OAEP and are given to the runtime with another,
    //which OpenSSL treats alike
    const OAEP: number = crypto.constants.RSA_PKCS1_OAEP_PADDING
    //The decryption of PKCS #1 v1.5 where the runtime refuses it (Bun, for the attack of Marvin) or decrypts it without
    //the implicit rejection of OpenSSL (Electron: an error of a wrong padding), with that implicit rejection: whether
    //the runtime has it, tried once
    const PKCS1: number = crypto.constants.RSA_PKCS1_PADDING
    let pkcs1Here: boolean | undefined
    const decryptsPkcs1Here = (): boolean => {
        if (pkcs1Here === undefined) {
            try {
                const ciphertext: Buffer = Buffer.alloc(128)
                ciphertext[127] = 2
                pkcs1Here = !Buffer.isBuffer(Reflect.apply(native.privateDecrypt, crypto, [{key: Buffer.from(PKCS1_PROBE_KEY, 'base64'), format: 'der', type: 'pkcs8', padding: PKCS1}, ciphertext]))
            } catch {
                pkcs1Here = true
            }
        }
        return pkcs1Here
    }
    //The options the paddings other than OAEP give the runtime: without the digest and the label of OAEP, which
    //OpenSSL ignores there and BoringSSL refuses (Electron)
    //Whether the runtime takes a name of a digest (as OpenSSL looks up the digest of OAEP)
    const digestKnown = (name: string): boolean => {
        try {
            crypto.createHash(name, name.toLowerCase().includes('shake') ? {outputLength: 16} : undefined)
            return true
        } catch {
            return false
        }
    }
    const withoutOaep = (options: unknown): object => Object.create(runtimeInput(options) as object, {oaepHash: {value: undefined, enumerable: true, writable: true, configurable: true}, oaepLabel: {value: undefined, enumerable: true, writable: true, configurable: true}})
    for (const name of ['publicEncrypt', 'privateDecrypt', 'privateEncrypt', 'publicDecrypt'] as const) {
        const operation: AnyFunction = native[name]
        const decrypts: boolean = name === 'privateDecrypt'
        crypto[name] = shaped(operation, (self: unknown, args: any[]): unknown => served((): unknown => {
            const [options, buffer] = args
            //A key of a type implemented here, in any form
            if (mayBeOurs(options)) {
                const material: KeyMaterial | undefined = materialOf(unwrapCryptoKey(options), name.startsWith('private') ? 'consumePrivate' : 'consumePublic')
                if (material) throw encryptionRefused(name, options, material, buffer)
            }
            const givenHash: unknown = options !== null && typeof options === 'object' ? (options as { oaepHash?: unknown }).oaepHash : undefined
            //A digest given by its object identifier, by its name
            const oaepHash: unknown = named(givenHash)
            const namedOptions = (): unknown => oaepHash === givenHash ? runtimeInput(options) : Object.create(runtimeInput(options) as object, {oaepHash: {value: oaepHash, enumerable: true, writable: true, configurable: true}})
            const carrier = (): unknown => Reflect.apply(operation, self, [Object.create(runtimeInput(options) as object, {oaepHash: {value: 'sha256', enumerable: true, writable: true, configurable: true}}), ...args.slice(1)])
            const given: unknown = options !== null && typeof options === 'object' ? (options as { padding?: unknown }).padding : undefined
            //The padding, or the default one (options.padding || defaultPadding, as rsaFunctionFor of Node.js reads it):
            //OAEP for publicEncrypt and privateDecrypt, PKCS #1 v1.5 for the others
            const usedPadding: number = given ? uint32(given) : name === 'publicEncrypt' || decrypts ? OAEP : PKCS1
            //The encryption and decryption with a padding other than OAEP: Node.js checks the digest and the label of
            //OAEP, then ignores them (BoringSSL refuses them: Electron); given to the runtime without them once they are
            //valid, as they are otherwise (its own checks give the errors of Node.js). privateEncrypt and publicDecrypt
            //refuse a digest of OAEP (the carrier, below)
            if ((name === 'publicEncrypt' || decrypts) && usedPadding !== OAEP) {
                const {oaepLabel} = options !== null && typeof options === 'object' ? options as { oaepLabel?: unknown } : {oaepLabel: undefined}
                const valid: boolean = (oaepHash === undefined || (typeof oaepHash === 'string' && (lacksDigest(oaepHash) || digestKnown(oaepHash)))) &&
                    (oaepLabel === undefined || typeof oaepLabel === 'string' || ArrayBuffer.isView(oaepLabel) || oaepLabel instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && oaepLabel instanceof SharedArrayBuffer))
                const runtimeOptions: unknown = !valid ? runtimeInput(options) : oaepHash !== undefined || oaepLabel !== undefined ? withoutOaep(options) : runtimeInput(options)
                if (!(valid && decrypts && usedPadding === PKCS1 && decryptsPkcs1Here())) return Reflect.apply(operation, self, [runtimeOptions, ...args.slice(1)])
                const key: Implementations.NativeSigningKey = runtimeKey(options, 'private')
                const data: Uint8Array = bytesOf(buffer, 'buffer', (options as { encoding?: string }).encoding)
                if (key.asymmetricKeyType !== 'rsa') throw nodeError(Error, 'ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE', 'error:03000096:digital envelope routines::operation not supported for this keytype')
                return implementation().pkcs1Decrypt(natives, key, data)
            }
            const lacking: boolean = lacksDigest(oaepHash) || (typeof oaepHash === 'string' && digestKnown(oaepHash) && refusedDigest(oaepHash, 'oaep'))
            if (!lacking) return Reflect.apply(operation, self, [namedOptions(), ...args.slice(1)])
            const {padding, oaepLabel, encoding} = options as { padding?: unknown, oaepLabel?: unknown, encoding?: string }
            if ((name !== 'publicEncrypt' && !decrypts) || uint32(padding || OAEP) !== OAEP) return carrier()
            const key: Implementations.NativeSigningKey = runtimeKey(options, decrypts ? 'private' : 'public')
            const label: Uint8Array = oaepLabel === undefined ? new Uint8Array(0) : bytesOf(oaepLabel, 'key.oaepLabel', encoding)
            const data: Uint8Array = bytesOf(buffer, 'buffer', encoding)
            //Another type of key: the runtime's error
            if (key.asymmetricKeyType !== 'rsa') return carrier()
            return decrypts ? implementation().oaepDecrypt(natives, key, data, label, oaepHash as string) : implementation().oaepEncrypt(natives, key, data, label, oaepHash as string)
        }))
    }

    //KeyObject.from() of a CryptoKey made here: its key object, the same each time
    const from: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(crypto.KeyObject, 'from')
    if (!contained && typeof from?.value === 'function') {
        const nativeFrom: AnyFunction = from.value
        Object.defineProperty(crypto.KeyObject, 'from', {...from, value: shaped(nativeFrom, (self: unknown, args: any[]): unknown => isJsCryptoKey(args[0]) ? cryptoKeys.get(args[0])!.keyObject : Reflect.apply(nativeFrom, self, args))})
    }

    //The methods of SubtleCrypto: those given an algorithm implemented here, or a CryptoKey made here (a key, or the
    //public key of an agreement), go to the WebCrypto of the package; the arguments read without a throw. Each
    //replaced by a statement naming it as a member of the global (see SubtleCrypto)
    if (!contained && subtle && cryptoKeyPrototype && typeof SubtleCrypto === 'function' && subtlePrototype === SubtleCrypto.prototype) {
        const publicOf = (algorithm: unknown): unknown => {
            try {
                return algorithm !== null && typeof algorithm === 'object' ? (algorithm as { public?: unknown }).public : undefined
            } catch {
                return undefined
            }
        }
        const agreement = (args: unknown[]): boolean => namesJsAlgorithm(args[0]) || isJsCryptoKey(args[1]) || isJsCryptoKey(publicOf(args[0]))
        const routed = (name: string, route: (args: unknown[]) => boolean): AnyFunction => {
            const method: AnyFunction = SubtleCrypto.prototype[name]!
            nativeSubtle[name] = method
            return shaped(method, (self: unknown, args: any[]): unknown => {
                if (self !== subtle || !route(args)) return Reflect.apply(method, self, args)
                //A rejection, never a throw, as the methods of WebCrypto
                try {
                    return webCrypto().methods[name](self, args)
                } catch (error) {
                    return Promise.reject(error)
                }
            })
        }
        const has = (name: string): boolean => typeof SubtleCrypto.prototype[name] === 'function'
        if (has('generateKey')) SubtleCrypto.prototype.generateKey = routed('generateKey', (args: unknown[]): boolean => namesJsAlgorithm(args[0]))
        if (has('importKey')) SubtleCrypto.prototype.importKey = routed('importKey', (args: unknown[]): boolean => namesJsAlgorithm(args[2]))
        if (has('exportKey')) SubtleCrypto.prototype.exportKey = routed('exportKey', (args: unknown[]): boolean => isJsCryptoKey(args[1]))
        if (has('sign')) SubtleCrypto.prototype.sign = routed('sign', (args: unknown[]): boolean => namesJsAlgorithm(args[0]) || isJsCryptoKey(args[1]))
        if (has('verify')) SubtleCrypto.prototype.verify = routed('verify', (args: unknown[]): boolean => namesJsAlgorithm(args[0]) || isJsCryptoKey(args[1]))
        if (has('encrypt')) SubtleCrypto.prototype.encrypt = routed('encrypt', (args: unknown[]): boolean => namesJsAlgorithm(args[0]) || isJsCryptoKey(args[1]))
        if (has('decrypt')) SubtleCrypto.prototype.decrypt = routed('decrypt', (args: unknown[]): boolean => namesJsAlgorithm(args[0]) || isJsCryptoKey(args[1]))
        if (has('deriveBits')) SubtleCrypto.prototype.deriveBits = routed('deriveBits', agreement)
        if (has('deriveKey')) SubtleCrypto.prototype.deriveKey = routed('deriveKey', (args: unknown[]): boolean => agreement(args) || namesJsAlgorithm(args[2]))
        if (has('wrapKey')) SubtleCrypto.prototype.wrapKey = routed('wrapKey', (args: unknown[]): boolean => isJsCryptoKey(args[1]) || isJsCryptoKey(args[2]) || namesJsAlgorithm(args[3]))
        if (has('unwrapKey')) SubtleCrypto.prototype.unwrapKey = routed('unwrapKey', (args: unknown[]): boolean => isJsCryptoKey(args[2]) || namesJsAlgorithm(args[3]) || namesJsAlgorithm(args[4]))
        if (has('getPublicKey')) SubtleCrypto.prototype.getPublicKey = routed('getPublicKey', (args: unknown[]): boolean => isJsCryptoKey(args[0]))
        if (has('encapsulateBits')) SubtleCrypto.prototype.encapsulateBits = routed('encapsulateBits', (args: unknown[]): boolean => isJsCryptoKey(args[1]))
        if (has('encapsulateKey')) SubtleCrypto.prototype.encapsulateKey = routed('encapsulateKey', (args: unknown[]): boolean => isJsCryptoKey(args[1]))
        if (has('decapsulateBits')) SubtleCrypto.prototype.decapsulateBits = routed('decapsulateBits', (args: unknown[]): boolean => isJsCryptoKey(args[1]))
        if (has('decapsulateKey')) SubtleCrypto.prototype.decapsulateKey = routed('decapsulateKey', (args: unknown[]): boolean => isJsCryptoKey(args[1]))
        //The toCryptoKey of the secret key objects of the runtime, for the secret algorithms implemented here (AES-OCB)
        const secret: object = Reflect.apply(native.createSecretKey, crypto, [Buffer.alloc(16)]) as object
        if (typeof (secret as { toCryptoKey?: unknown }).toCryptoKey === 'function') {
            patchMethod(ownerOf(secret, 'toCryptoKey'), 'toCryptoKey', keys, (self: object, material: KeyMaterial | undefined, args: any[]): { value: unknown } | undefined => {
                if (material || (self as { type?: unknown }).type !== 'secret' || !namesJsAlgorithm(args[0])) return undefined
                return {value: webCrypto().secretToCryptoKey(self, args)}
            })
        }
        const nativeSupports: AnyFunction | undefined = SubtleCrypto.supports
        if (typeof nativeSupports === 'function') {
            nativeSubtle.supports = nativeSupports
            SubtleCrypto.supports = shaped(nativeSupports, (self: unknown, args: any[]): unknown => self === SubtleCrypto && (namesJsAlgorithm(args[1]) || namesJsAlgorithm(args[2])) ? webCrypto().supports(self, args) : Reflect.apply(nativeSupports, self, args))
        }
    }
    Object.defineProperty(crypto, PATCHED, {value: true})
}
