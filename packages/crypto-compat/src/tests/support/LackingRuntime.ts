/**
 * The patches in a thread of their own, given a node:crypto lacking what Bun lacks (SM3, the ciphers of the package
 * but AES-128-CFB and AES-256-CFB, the keys encrypted with the ciphers its encoder of keys refuses, the generation and
 * the signatures of DSA keys): the prototypes of node:crypto patched in that thread only, which leaves
 * those of the test's thread to check the results. It runs the evaluator and the scenarios of workerData. The runtime
 * refuses SM3 and these ciphers wherever Bun cannot use them (their names, keys encrypted with them, exports and
 * generations with them): what reaches it is seen.
 */
import {parentPort, workerData} from 'node:worker_threads'
import crypto from 'node:crypto'
import util from 'node:util'
import {patchCrypto, type PatchedCrypto} from '../../lib/Patch.js'
import {patchKeys, type PatchedKeyCrypto, type PatchedKeyUtil} from '../../lib/KeyPatch.js'
import {patchHashes, type PatchedHashCrypto} from '../../lib/HashPatch.js'
import * as ciphers from '../../lib/ciphers/Ciphers.js'
import * as keyImplementations from '../../lib/keys/KeyImplementations.js'
import * as hashes from '../../lib/hashes/Hashes.js'
import {jsDigest} from '../../lib/hashes/HashTable.js'
import {cipherEntry} from '../../lib/ciphers/CipherTable.js'
import {oidText} from '../../lib/keys/Der.js'
import {KEY_DIGEST_EVALUATOR} from './KeyDigestScenarios.js'
import {KEY_ENCRYPTION_EVALUATOR} from './KeyEncryptionScenarios.js'

type AnyFunction = (...args: any[]) => any

/**
 * The ciphers of the package Bun has
 */
const RUNTIME_CIPHERS: ReadonlySet<string> = new Set(['aes-128-cfb', 'aes-256-cfb'])

/**
 * An object identifier, which Bun takes as the name of no cipher
 */
const IDENTIFIER: RegExp = /^\d+(\.\d+)+$/

/**
 * Whether a cipher, by its name in OpenSSL (any case, an alias, or the object identifier of an encryption in DER), is
 * one Bun lacks
 * @param name
 */
function lackedCipher(name: unknown): boolean {
    if (typeof name !== 'string') return false
    const info: crypto.CipherInfo | undefined = crypto.getCipherInfo(name)
    return !!info && !!cipherEntry(info.name) && !RUNTIME_CIPHERS.has(info.name)
}

/**
 * Whether a cipher, by the name an application gives (any case, an alias or an object identifier OpenSSL takes), is
 * one Bun lacks: an object identifier names none in Bun
 * @param name
 */
function lacked(name: unknown): boolean {
    if (typeof name === 'string' && IDENTIFIER.test(name)) return !!crypto.getCipherInfo(name)
    return lackedCipher(name)
}

/**
 * The ciphers Bun has whose keys its encoder refuses (to encrypt a key, and to read an encrypted one), by their names
 * in OpenSSL
 */
const CODEC_REFUSED: ReadonlySet<string> = new Set([
    'aes-128-cfb', 'aes-256-cfb', 'aes-128-ofb', 'aes-192-ofb', 'aes-256-ofb', 'aes-128-ctr', 'aes-192-ctr', 'aes-256-ctr',
    'aes-128-ecb', 'aes-192-ecb', 'aes-256-ecb', 'id-aes128-gcm', 'id-aes192-gcm', 'id-aes256-gcm', 'des-ede', 'des-ede-cbc'
])

/**
 * Whether Bun encrypts no key with a cipher, by its name: one it lacks, or one its encoder of keys refuses
 * @param name
 * @param inDer Whether the name is the object identifier of an encryption in DER, which Bun reads by its cipher
 */
function lackedForKeys(name: unknown, inDer: boolean = false): boolean {
    if (typeof name !== 'string') return false
    return (inDer ? lackedCipher(name) : lacked(name)) || CODEC_REFUSED.has(crypto.getCipherInfo(name)?.name.toLowerCase() ?? '')
}

/**
 * Whether DER bytes name a cipher Bun encrypts no key with (the object identifier of the encryption of PBES2)
 * @param bytes
 */
function namesLacked(bytes: Buffer): boolean {
    for (let index: number = bytes.indexOf(0x06); index >= 0 && index + 2 < bytes.length; index = bytes.indexOf(0x06, index + 1)) {
        const length: number = bytes[index + 1]
        if (length < 3 || length > 16 || index + 2 + length > bytes.length) continue
        let identifier: string
        try {
            identifier = oidText(bytes.subarray(index + 2, index + 2 + length))
        } catch {
            continue
        }
        if (lackedForKeys(identifier, true)) return true
    }
    return false
}

/**
 * Whether an input of a key (data, or the options of data) holds a key encrypted with a cipher Bun lacks
 * @param input
 */
function encryptedWithLacked(input: unknown): boolean {
    const isOptions: boolean = input !== null && typeof input === 'object' && !ArrayBuffer.isView(input) && !(input instanceof ArrayBuffer) && !(input instanceof crypto.KeyObject)
    const data: unknown = isOptions ? (input as { key?: unknown }).key : input
    const encoding: unknown = isOptions ? (input as { encoding?: unknown }).encoding : undefined
    const bytes: Buffer | undefined = typeof data === 'string' ? Buffer.from(data, typeof encoding === 'string' && encoding !== 'utf8' ? encoding as BufferEncoding : 'latin1') : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : data instanceof ArrayBuffer ? Buffer.from(data) : undefined
    if (!bytes) return false
    const text: string = bytes.toString('latin1')
    const dek: RegExpExecArray | null = /DEK-Info:\s*([^,\s]+)/.exec(text)
    if (dek && lackedForKeys(dek[1])) return true
    if (!text.includes('-----BEGIN')) return namesLacked(bytes)
    for (const block of text.matchAll(/-----BEGIN [A-Z0-9 ]+-----([\s\S]*?)-----END/g)) {
        if (namesLacked(Buffer.from(block[1].replace(/^[\w-]+:.*$/gm, ''), 'base64'))) return true
    }
    return false
}

/**
 * Whether an input of a key is a DSA key, which Bun reads and signs and checks nothing with
 * @param input
 * @param kind
 */
function isDsa(input: unknown, kind: 'private' | 'public'): boolean {
    try {
        const object: unknown = input instanceof crypto.KeyObject ? input : input !== null && typeof input === 'object' && (input as { key?: unknown }).key instanceof crypto.KeyObject ? (input as { key: unknown }).key : undefined
        const key: crypto.KeyObject = (object ?? (kind === 'private' ? crypto.createPrivateKey(input as string) : crypto.createPublicKey(input as string))) as crypto.KeyObject
        return key.asymmetricKeyType === 'dsa'
    } catch {
        return false
    }
}

/**
 * The error of the runtime for what it lacks
 * @param what
 */
function lacking(what: string): Error {
    return Object.assign(new Error(`The runtime lacks ${what}`), {code: 'ERR_LACKING'})
}

/**
 * Whether the runtime refuses the digests as Bun and BoringSSL do for the signatures (workerData.profile)
 */
const SIGNATURES: boolean = (workerData as { profile?: string }).profile === 'signatures'

/**
 * The digests Bun refuses for the signatures of EC keys
 */
const EC_REFUSED: RegExp = /^(md5|md5-sha1|sha512-224|sha512-256|rsa-sha512\/(224|256)|sha3-\d+|rsa-sha3-\d+|ripemd160|rsa-ripemd160|blake2b512|blake2s256)$/i

/**
 * The digests BoringSSL refuses for the signatures of RSA keys with PKCS #1 v1.5 (Electron: no DigestInfo of theirs)
 */
const RSA_REFUSED: RegExp = /^(sha512-256|rsa-sha512\/256|ripemd160|rsa-ripemd160)$/i

/**
 * Whether a key given to a signature is an EC key or an RSA key
 * @param input
 * @param kind
 */
function keyType(input: unknown, kind: 'private' | 'public'): string | undefined {
    try {
        const inner: unknown = input !== null && typeof input === 'object' && (input as { key?: unknown }).key instanceof crypto.KeyObject ? (input as { key: unknown }).key : input
        //A key object of another kind: the runtime's check of the kind comes first
        if (inner instanceof crypto.KeyObject && (inner.type === 'secret' || (kind === 'private' && inner.type !== 'private'))) return undefined
        const key: unknown = inner instanceof crypto.KeyObject ? inner : (kind === 'private' ? crypto.createPrivateKey : crypto.createPublicKey)(input as never)
        return (key as { asymmetricKeyType?: string }).asymmetricKeyType
    } catch {
        return undefined
    }
}

/**
 * The padding of the options of a signature
 * @param input
 */
function paddingOf(input: unknown): unknown {
    return input !== null && typeof input === 'object' && !(input instanceof crypto.KeyObject) ? (input as { padding?: unknown }).padding : undefined
}

/**
 * The refusal of a digest for a key, as the runtimes refuse it (profile signatures)
 * @param algorithm
 * @param input
 * @param kind
 */
function refusedForKey(algorithm: unknown, input: unknown, kind: 'private' | 'public'): void {
    if (!SIGNATURES || typeof algorithm !== 'string') return
    const type: string | undefined = keyType(input, kind)
    if (type === 'ec' && EC_REFUSED.test(algorithm)) throw Object.assign(new Error('error:06000071:public key routines:OPENSSL_internal:INVALID_DIGEST_TYPE'), {code: 'ERR_OSSL_EVP_INVALID_DIGEST_TYPE'})
    if (type === 'rsa' && RSA_REFUSED.test(algorithm) && (paddingOf(input) === undefined || paddingOf(input) === 1)) throw Object.assign(new Error('error:04000070:RSA routines:OPENSSL_internal:UNKNOWN_ALGORITHM_TYPE'), {code: 'ERR_OSSL_RSA_UNKNOWN_ALGORITHM_TYPE'})
    //BoringSSL has no X9.31, nor PSS with the largest or the automatic salt length
    if (type === 'rsa' && paddingOf(input) === 5) throw Object.assign(new Error('error:0600006d:public key routines:OPENSSL_internal:ILLEGAL_OR_UNSUPPORTED_PADDING_MODE'), {code: 'ERR_OSSL_EVP_ILLEGAL_OR_UNSUPPORTED_PADDING_MODE'})
    const saltLength: unknown = input !== null && typeof input === 'object' && !(input instanceof crypto.KeyObject) ? (input as { saltLength?: unknown }).saltLength : undefined
    if (type === 'rsa' && paddingOf(input) === crypto.constants.RSA_PKCS1_PSS_PADDING && (saltLength === -2 || saltLength === -3)) throw new Error('sign operation failed')
}

/**
 * The digests of the Sign and Verify objects (profile signatures)
 */
const OBJECT_DIGESTS: WeakMap<object, string> = new WeakMap()

/**
 * A node:crypto lacking SM3 and the ciphers as Bun does; with the profile signatures, refusing the digests by their
 * object identifiers and the digests Bun and BoringSSL refuse for a type of key
 */
function lackingCrypto(): Record<string, unknown> {
    const refused = (name: unknown, signatures: boolean = false): void => {
        if (jsDigest(name) === 'sm3') throw Object.assign(new TypeError(`Invalid digest: ${name as string}`), {code: 'ERR_CRYPTO_INVALID_DIGEST'})
        if (signatures && SIGNATURES && typeof name === 'string' && /^\d+(\.\d+)+$/.test(name)) throw Object.assign(new TypeError(`Invalid digest: ${name}`), {code: 'ERR_CRYPTO_INVALID_DIGEST'})
    }
    const refusingSignatures = (call: AnyFunction, kind: 'private' | 'public'): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        refused(args[0], true)
        refusedForKey(args[0], args[2], kind)
        return Reflect.apply(call, this, args)
    }
    const creating = (call: AnyFunction): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        refused(args[0], true)
        const made: unknown = Reflect.apply(call, this, args)
        if (typeof args[0] === 'string') OBJECT_DIGESTS.set(made as object, args[0])
        return made
    }
    const refusing = (call: AnyFunction | undefined, position: number): AnyFunction | undefined => call && function (this: unknown, ...args: any[]): unknown {
        refused(args[position])
        return Reflect.apply(call, this, args)
    }
    const constructor = (Constructor: AnyFunction): AnyFunction => new Proxy(Constructor, {
        construct: (target: AnyFunction, args: any[], newTarget: AnyFunction): object => (refused(args[0]), Reflect.construct(target, args, newTarget)),
        apply: (target: AnyFunction, self: unknown, args: any[]): unknown => (refused(args[0]), Reflect.apply(target, self, args))
    })
    //The key of an input encrypted with a cipher Bun lacks refused
    const keyInput = (call: AnyFunction, position: number): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        if (encryptedWithLacked(args[position])) throw lacking('the keys encrypted with this cipher')
        return Reflect.apply(call, this, args)
    }
    const encryption = (call: AnyFunction): AnyFunction => keyInput((options: unknown, buffer: unknown): unknown => {
        const oaepHash: unknown = options !== null && typeof options === 'object' ? (options as { oaepHash?: unknown }).oaepHash : undefined
        if (jsDigest(oaepHash) === 'sm3' || (SIGNATURES && typeof oaepHash === 'string' && (/^\d+(\.\d+)+$/.test(oaepHash) || oaepHash === 'blake2s256'))) throw Object.assign(new Error('Invalid digest used'), {code: 'ERR_OSSL_EVP_INVALID_DIGEST'})
        //Bun refuses the decryption of PKCS #1 v1.5 (for the attack of Marvin)
        const padding: unknown = options !== null && typeof options === 'object' ? (options as { padding?: unknown }).padding : undefined
        if (call === crypto.privateDecrypt && padding !== undefined && Number(padding) >>> 0 === crypto.constants.RSA_PKCS1_PADDING) throw Object.assign(new TypeError('RSA_PKCS1_PADDING is no longer supported for private decryption'), {code: 'ERR_INVALID_ARG_VALUE'})
        return call(options, buffer)
    }, 0)
    const generation = (call: AnyFunction): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        if (args[0] === 'dsa') throw lacking('DSA')
        const options: unknown = typeof args[1] === 'object' ? args[1] : undefined
        if (lackedForKeys((options as { privateKeyEncoding?: { cipher?: unknown } } | undefined)?.privateKeyEncoding?.cipher)) throw lacking('the cipher')
        return Reflect.apply(call, this, args)
    }
    //The signatures of DSA keys refused
    const signature = (call: AnyFunction, kind: 'private' | 'public'): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        if (isDsa(args[2], kind)) throw lacking('DSA')
        return Reflect.apply(call, this, args)
    }
    const cipher = (call: AnyFunction): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        if (lacked(args[0])) throw lacking('the cipher')
        return Reflect.apply(call, this, args)
    }
    const all = crypto as unknown as Record<string, AnyFunction>
    return {
        createHash: refusing(all.createHash, 0), createHmac: refusing(all.createHmac, 0), hash: refusing(all.hash, 0), Hash: constructor(all.Hash), Hmac: constructor(all.Hmac),
        getHashes: (): string[] => crypto.getHashes().filter((name: string): boolean => jsDigest(name) !== 'sm3' && !['blake2s256', 'shake128', 'shake256'].includes(name)),
        pbkdf2: refusing(all.pbkdf2, 4), pbkdf2Sync: refusing(all.pbkdf2Sync, 4), hkdf: refusing(all.hkdf, 0), hkdfSync: refusing(all.hkdfSync, 0),
        sign: signature(keyInput(refusingSignatures(all.sign, 'private'), 2), 'private'), verify: signature(keyInput(refusingSignatures(all.verify, 'public'), 2), 'public'),
        generatePrime: crypto.generatePrime, generatePrimeSync: crypto.generatePrimeSync, checkPrime: crypto.checkPrime, checkPrimeSync: crypto.checkPrimeSync, createSign: creating(all.createSign), createVerify: creating(all.createVerify), Sign: constructor(all.Sign), Verify: constructor(all.Verify),
        publicEncrypt: encryption(crypto.publicEncrypt), privateDecrypt: encryption(crypto.privateDecrypt), privateEncrypt: encryption(crypto.privateEncrypt), publicDecrypt: encryption(crypto.publicDecrypt),
        createPrivateKey: keyInput(crypto.createPrivateKey, 0), createPublicKey: keyInput(crypto.createPublicKey, 0), createSecretKey: crypto.createSecretKey,
        generateKeyPair: generation(crypto.generateKeyPair), generateKeyPairSync: generation(crypto.generateKeyPairSync),
        createECDH: crypto.createECDH, ECDH: crypto.ECDH, getCurves: crypto.getCurves, diffieHellman: crypto.diffieHellman, KeyObject: crypto.KeyObject, randomBytes: crypto.randomBytes,
        createCipheriv: cipher(crypto.createCipheriv), createDecipheriv: cipher(crypto.createDecipheriv),
        getCiphers: (): string[] => crypto.getCiphers().filter((name: string): boolean => !lacked(name)),
        getCipherInfo: (name: unknown, options?: unknown): unknown => {
            if (typeof name === 'string' && IDENTIFIER.test(name)) return undefined
            const info: crypto.CipherInfo | undefined = crypto.getCipherInfo(name as string, options as never)
            return info && lacked(info.name) ? undefined : info
        },
        constants: crypto.constants, webcrypto: crypto.webcrypto
    }
}

/**
 * The prototypes of the runtime refusing the ciphers Bun lacks: the keys given to the Sign and Verify objects, the
 * exports
 */
function refuseOnPrototypes(): void {
    const pair = crypto.generateKeyPairSync('ed25519')
    const wrap = (prototype: object, name: string, refuse: (this: unknown, args: any[]) => boolean): void => {
        const original: AnyFunction = (prototype as Record<string, AnyFunction>)[name]
        Object.defineProperty(prototype, name, {
            ...Object.getOwnPropertyDescriptor(prototype, name),
            value: function (this: unknown, ...args: any[]): unknown {
                if (refuse.call(this, args)) throw lacking('the cipher')
                return Reflect.apply(original, this, args)
            }
        })
    }
    const owner = (object: object, name: string): object => {
        for (let prototype: object | null = object; prototype; prototype = Object.getPrototypeOf(prototype)) if (Object.hasOwn(prototype, name)) return prototype
        throw new Error(`No ${name}`)
    }
    for (const prototype of new Set([owner(pair.privateKey, 'export'), owner(pair.publicKey, 'export')])) wrap(prototype, 'export', (args: any[]): boolean => lackedForKeys((args[0] as { cipher?: unknown } | undefined)?.cipher))
    //The digest of the object refused for the type of its key (profile signatures)
    const forKey = (self: unknown, input: unknown, kind: 'private' | 'public'): false => {
        const digest: string | undefined = OBJECT_DIGESTS.get(self as object)
        if (digest) refusedForKey(digest, input, kind)
        return false
    }
    wrap(Object.getPrototypeOf(crypto.createSign('sha256')), 'sign', function (this: unknown, args: any[]): boolean {
        return encryptedWithLacked(args[0]) || isDsa(args[0], 'private') || forKey(this, args[0], 'private')
    })
    wrap(Object.getPrototypeOf(crypto.createVerify('sha256')), 'verify', function (this: unknown, args: any[]): boolean {
        return encryptedWithLacked(args[0]) || isDsa(args[0], 'public') || forKey(this, args[0], 'public')
    })
}

//An evaluator of the package, or the source of one; contained: the patches of compatCrypto (the object patched alone);
//profile signatures: the digests refused by their object identifiers and for a type of key, as Bun and BoringSSL do
const {evaluator, source, scenarios, keys, contained} = workerData as { evaluator?: string, source?: string, scenarios: unknown[], keys: unknown, contained?: boolean, profile?: string }
const environment: Record<string, unknown> = lackingCrypto()
refuseOnPrototypes()
//As the executables patch: the ciphers, the keys, the digests
patchCrypto(environment as unknown as PatchedCrypto, (): typeof ciphers => ciphers)
patchKeys(environment as unknown as PatchedKeyCrypto, (contained ? {types: {...util.types}, inspect: util.inspect} : util) as unknown as PatchedKeyUtil, {}, (): typeof keyImplementations => keyImplementations, {contained: contained === true})
patchHashes(environment as unknown as PatchedHashCrypto, (): typeof hashes => hashes, {contained: contained === true})
const evaluators: Record<string, string> = {keyDigest: KEY_DIGEST_EVALUATOR, keyEncryption: KEY_ENCRYPTION_EVALUATOR}
const run: (crypto: unknown, scenarios: unknown[], keys: unknown) => Promise<unknown[]> = new Function(`return ${source ?? evaluators[evaluator!]}`)()
parentPort!.postMessage(await run(environment, scenarios, keys))
