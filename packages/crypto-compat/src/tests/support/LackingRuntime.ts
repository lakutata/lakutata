/**
 * The patches in a thread of their own, given a node:crypto lacking SM3 and SM4 as Bun does (the prototypes of
 * node:crypto patched in that thread only, which leaves those of the test's thread to check the results): it runs the
 * evaluator and the scenarios of workerData. The runtime refuses SM3 and SM4 wherever Bun cannot use them (their
 * names, keys encrypted with SM4, exports and generations with SM4): what reaches it is seen.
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
import {KEY_DIGEST_EVALUATOR} from './KeyDigestScenarios.js'
import {KEY_ENCRYPTION_EVALUATOR} from './KeyEncryptionScenarios.js'

type AnyFunction = (...args: any[]) => any

/**
 * The DER of the object identifiers of SM4 (1.2.156.10197.1.104.x), before their last arc
 */
const SM4_IDENTIFIER: Buffer = Buffer.from('06082a811ccf550168', 'hex')

/**
 * Whether a name is one of SM4's
 * @param name
 */
function sm4(name: unknown): boolean {
    return typeof name === 'string' && (cipherEntry(name.toLowerCase())?.info.name.startsWith('sm4') ?? false)
}

/**
 * Whether an input of a key (data, or the options of data) holds a key encrypted with SM4
 * @param input
 */
function encryptedWithSm4(input: unknown): boolean {
    const isOptions: boolean = input !== null && typeof input === 'object' && !ArrayBuffer.isView(input) && !(input instanceof ArrayBuffer) && !(input instanceof crypto.KeyObject)
    const data: unknown = isOptions ? (input as { key?: unknown }).key : input
    const encoding: unknown = isOptions ? (input as { encoding?: unknown }).encoding : undefined
    const bytes: Buffer | undefined = typeof data === 'string' ? Buffer.from(data, typeof encoding === 'string' && encoding !== 'utf8' ? encoding as BufferEncoding : 'latin1') : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : data instanceof ArrayBuffer ? Buffer.from(data) : undefined
    if (!bytes) return false
    if (bytes.includes(SM4_IDENTIFIER)) return true
    const text: string = bytes.toString('latin1')
    if (/DEK-Info:\s*SM4/i.test(text)) return true
    for (const block of text.matchAll(/-----BEGIN [A-Z0-9 ]+-----([\s\S]*?)-----END/g)) {
        if (Buffer.from(block[1].replace(/^[\w-]+:.*$/gm, ''), 'base64').includes(SM4_IDENTIFIER)) return true
    }
    return false
}

/**
 * The error of the runtime for what it lacks
 * @param what
 */
function lacking(what: string): Error {
    return Object.assign(new Error(`The runtime lacks ${what}`), {code: 'ERR_LACKING'})
}

/**
 * A node:crypto lacking SM3 and SM4 as Bun does
 */
function lackingCrypto(): Record<string, unknown> {
    const refused = (name: unknown): void => {
        if (jsDigest(name)) throw Object.assign(new TypeError(`Invalid digest: ${name as string}`), {code: 'ERR_CRYPTO_INVALID_DIGEST'})
    }
    const refusing = (call: AnyFunction | undefined, position: number): AnyFunction | undefined => call && function (this: unknown, ...args: any[]): unknown {
        refused(args[position])
        return Reflect.apply(call, this, args)
    }
    const constructor = (Constructor: AnyFunction): AnyFunction => new Proxy(Constructor, {
        construct: (target: AnyFunction, args: any[], newTarget: AnyFunction): object => (refused(args[0]), Reflect.construct(target, args, newTarget)),
        apply: (target: AnyFunction, self: unknown, args: any[]): unknown => (refused(args[0]), Reflect.apply(target, self, args))
    })
    //The key of an input encrypted with SM4 refused
    const keyInput = (call: AnyFunction, position: number): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        if (encryptedWithSm4(args[position])) throw lacking('the keys encrypted with SM4')
        return Reflect.apply(call, this, args)
    }
    const encryption = (call: AnyFunction): AnyFunction => keyInput((options: unknown, buffer: unknown): unknown => {
        if (options !== null && typeof options === 'object' && jsDigest((options as { oaepHash?: unknown }).oaepHash)) throw Object.assign(new Error('Invalid digest used'), {code: 'ERR_OSSL_EVP_INVALID_DIGEST'})
        return call(options, buffer)
    }, 0)
    const generation = (call: AnyFunction): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        const options: unknown = typeof args[1] === 'object' ? args[1] : undefined
        if (sm4((options as { privateKeyEncoding?: { cipher?: unknown } } | undefined)?.privateKeyEncoding?.cipher)) throw lacking('SM4')
        return Reflect.apply(call, this, args)
    }
    const cipher = (call: AnyFunction): AnyFunction => function (this: unknown, ...args: any[]): unknown {
        if (sm4(args[0])) throw lacking('SM4')
        return Reflect.apply(call, this, args)
    }
    const all = crypto as unknown as Record<string, AnyFunction>
    return {
        createHash: refusing(all.createHash, 0), createHmac: refusing(all.createHmac, 0), hash: refusing(all.hash, 0), Hash: constructor(all.Hash), Hmac: constructor(all.Hmac),
        getHashes: (): string[] => crypto.getHashes().filter((name: string): boolean => !jsDigest(name)),
        pbkdf2: refusing(all.pbkdf2, 4), pbkdf2Sync: refusing(all.pbkdf2Sync, 4), hkdf: refusing(all.hkdf, 0), hkdfSync: refusing(all.hkdfSync, 0),
        sign: keyInput(refusing(all.sign, 0)!, 2), verify: keyInput(refusing(all.verify, 0)!, 2), createSign: refusing(all.createSign, 0), createVerify: refusing(all.createVerify, 0), Sign: constructor(all.Sign), Verify: constructor(all.Verify),
        publicEncrypt: encryption(crypto.publicEncrypt), privateDecrypt: encryption(crypto.privateDecrypt), privateEncrypt: encryption(crypto.privateEncrypt), publicDecrypt: encryption(crypto.publicDecrypt),
        createPrivateKey: keyInput(crypto.createPrivateKey, 0), createPublicKey: keyInput(crypto.createPublicKey, 0), createSecretKey: crypto.createSecretKey,
        generateKeyPair: generation(crypto.generateKeyPair), generateKeyPairSync: generation(crypto.generateKeyPairSync),
        createECDH: crypto.createECDH, ECDH: crypto.ECDH, getCurves: crypto.getCurves, diffieHellman: crypto.diffieHellman, KeyObject: crypto.KeyObject, randomBytes: crypto.randomBytes,
        createCipheriv: cipher(crypto.createCipheriv), createDecipheriv: cipher(crypto.createDecipheriv),
        getCiphers: (): string[] => crypto.getCiphers().filter((name: string): boolean => !sm4(name)),
        getCipherInfo: (name: unknown, options?: unknown): unknown => sm4(name) ? undefined : crypto.getCipherInfo(name as string, options as never),
        constants: crypto.constants, webcrypto: crypto.webcrypto
    }
}

/**
 * The prototypes of the runtime refusing SM4 as Bun does: the keys given to the Sign and Verify objects, the exports
 */
function refuseOnPrototypes(): void {
    const pair = crypto.generateKeyPairSync('ed25519')
    const wrap = (prototype: object, name: string, refuse: (args: any[]) => boolean): void => {
        const original: AnyFunction = (prototype as Record<string, AnyFunction>)[name]
        Object.defineProperty(prototype, name, {
            ...Object.getOwnPropertyDescriptor(prototype, name),
            value: function (this: unknown, ...args: any[]): unknown {
                if (refuse(args)) throw lacking('SM4')
                return Reflect.apply(original, this, args)
            }
        })
    }
    const owner = (object: object, name: string): object => {
        for (let prototype: object | null = object; prototype; prototype = Object.getPrototypeOf(prototype)) if (Object.hasOwn(prototype, name)) return prototype
        throw new Error(`No ${name}`)
    }
    for (const prototype of new Set([owner(pair.privateKey, 'export'), owner(pair.publicKey, 'export')])) wrap(prototype, 'export', (args: any[]): boolean => sm4((args[0] as { cipher?: unknown } | undefined)?.cipher))
    wrap(Object.getPrototypeOf(crypto.createSign('sha256')), 'sign', (args: any[]): boolean => encryptedWithSm4(args[0]))
    wrap(Object.getPrototypeOf(crypto.createVerify('sha256')), 'verify', (args: any[]): boolean => encryptedWithSm4(args[0]))
}

const environment: Record<string, unknown> = lackingCrypto()
refuseOnPrototypes()
//As the executables patch: the ciphers, the keys, the digests
patchCrypto(environment as unknown as PatchedCrypto, (): typeof ciphers => ciphers)
patchKeys(environment as unknown as PatchedKeyCrypto, util as unknown as PatchedKeyUtil, {}, (): typeof keyImplementations => keyImplementations)
patchHashes(environment as unknown as PatchedHashCrypto, (): typeof hashes => hashes)
const evaluators: Record<string, string> = {keyDigest: KEY_DIGEST_EVALUATOR, keyEncryption: KEY_ENCRYPTION_EVALUATOR}
//An evaluator of the package, or the source of one
const {evaluator, source, scenarios, keys} = workerData as { evaluator?: string, source?: string, scenarios: unknown[], keys: unknown }
const run: (crypto: unknown, scenarios: unknown[], keys: unknown) => Promise<unknown[]> = new Function(`return ${source ?? evaluators[evaluator!]}`)()
parentPort!.postMessage(await run(environment, scenarios, keys))
