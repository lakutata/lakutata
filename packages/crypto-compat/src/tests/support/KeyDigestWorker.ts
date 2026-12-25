/**
 * The patch in a thread of its own (the prototypes of node:crypto patched there only, which leaves those of the test's
 * thread to check the results): given a node:crypto lacking SM3 as Bun does, it runs the scenarios of workerData
 */
import {parentPort, workerData} from 'node:worker_threads'
import crypto from 'node:crypto'
import util from 'node:util'
import {patchKeys, type PatchedKeyCrypto, type PatchedKeyUtil} from '../../lib/KeyPatch.js'
import {patchHashes, type PatchedHashCrypto} from '../../lib/HashPatch.js'
import * as keyImplementations from '../../lib/keys/KeyImplementations.js'
import * as hashes from '../../lib/hashes/Hashes.js'
import {jsDigest} from '../../lib/hashes/HashTable.js'
import {KEY_DIGEST_EVALUATOR, type KeyDigestKeys, type KeyDigestScenario} from './KeyDigestScenarios.js'

type AnyFunction = (...args: any[]) => any

/**
 * A node:crypto lacking SM3 as Bun does: its getHashes() leaves SM3 out, its functions refuse the names of SM3 with
 * the errors of Bun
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
    const encryption = (call: AnyFunction): AnyFunction => (options: unknown, buffer: unknown): unknown => {
        if (options !== null && typeof options === 'object' && jsDigest((options as { oaepHash?: unknown }).oaepHash)) throw Object.assign(new Error('Invalid digest used'), {code: 'ERR_OSSL_EVP_INVALID_DIGEST'})
        return call(options, buffer)
    }
    const all = crypto as unknown as Record<string, AnyFunction>
    return {
        createHash: refusing(all.createHash, 0), createHmac: refusing(all.createHmac, 0), hash: refusing(all.hash, 0), Hash: constructor(all.Hash), Hmac: constructor(all.Hmac),
        getHashes: (): string[] => crypto.getHashes().filter((name: string): boolean => !jsDigest(name)),
        pbkdf2: refusing(all.pbkdf2, 4), pbkdf2Sync: refusing(all.pbkdf2Sync, 4), hkdf: refusing(all.hkdf, 0), hkdfSync: refusing(all.hkdfSync, 0),
        sign: refusing(all.sign, 0), verify: refusing(all.verify, 0), createSign: refusing(all.createSign, 0), createVerify: refusing(all.createVerify, 0), Sign: constructor(all.Sign), Verify: constructor(all.Verify),
        publicEncrypt: encryption(crypto.publicEncrypt), privateDecrypt: encryption(crypto.privateDecrypt), privateEncrypt: encryption(crypto.privateEncrypt), publicDecrypt: encryption(crypto.publicDecrypt),
        createPrivateKey: crypto.createPrivateKey, createPublicKey: crypto.createPublicKey, createSecretKey: crypto.createSecretKey, generateKeyPair: crypto.generateKeyPair, generateKeyPairSync: crypto.generateKeyPairSync,
        createECDH: crypto.createECDH, ECDH: crypto.ECDH, getCurves: crypto.getCurves, diffieHellman: crypto.diffieHellman, KeyObject: crypto.KeyObject, randomBytes: crypto.randomBytes,
        createCipheriv: crypto.createCipheriv, createDecipheriv: crypto.createDecipheriv, constants: crypto.constants, webcrypto: crypto.webcrypto
    }
}

const lacking: Record<string, unknown> = lackingCrypto()
//As the executables patch: the keys before the digests
patchKeys(lacking as unknown as PatchedKeyCrypto, util as unknown as PatchedKeyUtil, {}, (): typeof keyImplementations => keyImplementations)
patchHashes(lacking as unknown as PatchedHashCrypto, (): typeof hashes => hashes)
const run: (crypto: unknown, scenarios: KeyDigestScenario[], keys: KeyDigestKeys) => Promise<string[][]> = new Function(`return ${KEY_DIGEST_EVALUATOR}`)()
const {scenarios, keys} = workerData as { scenarios: KeyDigestScenario[], keys: KeyDigestKeys }
parentPort!.postMessage(await run(lacking, scenarios, keys))
