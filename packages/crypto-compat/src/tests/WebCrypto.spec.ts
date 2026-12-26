import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import util from 'node:util'
import threads from 'node:worker_threads'
import {patchKeys, type PatchedKeyCrypto, type PatchedKeyUtil} from '../lib/KeyPatch.js'
import * as implementations from '../lib/keys/KeyImplementations.js'
import {compareWebCrypto, WEBCRYPTO_EVALUATOR, type WebCryptoEnvironment, type WebCryptoFixtures, webCryptoFixtures, type WebCryptoResult, type WebCryptoScenario, webCryptoScenarios} from './support/WebCryptoScenarios.js'
import {assertSameOutcome} from './support/Functional.js'
import {LeftOut, webReference} from './support/Reference.js'

type AnyFunction = (...args: any[]) => any

const SubtleCryptoClass: (AnyFunction & { supports?: AnyFunction }) | undefined = (globalThis as { SubtleCrypto?: AnyFunction }).SubtleCrypto
const CryptoKeyClass: AnyFunction | undefined = (globalThis as { CryptoKey?: AnyFunction }).CryptoKey

/**
 * The scenarios run on the WebCrypto of Node.js, then on the patch: node:crypto patched in the process of this file,
 * which runs alone (each file of the tests in its process)
 */
describe('the WebCrypto of Ed448 and X448', {skip: (!SubtleCryptoClass || !CryptoKeyClass) && 'a Node.js with the global WebCrypto'}, (): void => {
    const subtle = crypto.webcrypto.subtle as unknown as Record<string, AnyFunction>
    const prototype: Record<string, unknown> = Object.getPrototypeOf(subtle)
    const originals: Record<string, AnyFunction> = {}
    for (const name of Object.getOwnPropertyNames(prototype)) if (typeof prototype[name] === 'function') originals[name] = prototype[name] as AnyFunction
    const nativeSupports: AnyFunction | undefined = SubtleCryptoClass?.supports
    const nativeCreatePrivateKey: AnyFunction = crypto.createPrivateKey
    const nativeCreatePublicKey: AnyFunction = crypto.createPublicKey
    const nativeFrom: AnyFunction = (crypto.KeyObject as unknown as { from: AnyFunction }).from
    const nativeSign: AnyFunction = crypto.sign
    const nativePublicEncrypt: AnyFunction = crypto.publicEncrypt
    const iv: string = '00112233445566778899aabb'
    const features = {getPublicKey: typeof originals.getPublicKey === 'function', supports: typeof nativeSupports === 'function'}
    const run: (environment: WebCryptoEnvironment, fixtures: WebCryptoFixtures, scenarios: WebCryptoScenario[]) => Promise<WebCryptoResult[]> = new Function(`return ${WEBCRYPTO_EVALUATOR}`)()
    const environment = (patched: boolean): WebCryptoEnvironment => ({
        call: (method: string, ...args: unknown[]): Promise<unknown> => Reflect.apply(patched ? subtle[method] : originals[method], subtle, args),
        supports: (...args: unknown[]): boolean => Reflect.apply(patched ? SubtleCryptoClass!.supports! : nativeSupports!, SubtleCryptoClass, args),
        keyObject: (der: Uint8Array, type: 'spki' | 'pkcs8'): unknown => Reflect.apply(type === 'pkcs8' ? (patched ? crypto.createPrivateKey : nativeCreatePrivateKey) : (patched ? crypto.createPublicKey : nativeCreatePublicKey), crypto, [{key: Buffer.from(der), format: 'der', type: type}]),
        secretKeyObject: (bytes: Uint8Array): unknown => crypto.createSecretKey(bytes),
        fromCryptoKey: (key: unknown): unknown => Reflect.apply(patched ? (crypto.KeyObject as unknown as { from: AnyFunction }).from : nativeFrom, crypto.KeyObject, [key]),
        isCryptoKey: (value: unknown): boolean => value instanceof CryptoKeyClass!,
        isKeyObject: (value: unknown): boolean => value instanceof crypto.KeyObject
    })
    //The WebCrypto of Node.js 24, which the patch reproduces, came with SubtleCrypto.supports (Node.js 22 has no
    //contexts of Ed448, no alg in its JWKs)
    it('gives the results of the WebCrypto of Node.js, failing where it fails', {skip: !features.supports && 'the WebCrypto of Node.js 24, which the patch reproduces'}, async (): Promise<void> => {
        const fixtures: WebCryptoFixtures = await webCryptoFixtures(subtle as never, iv)
        const scenarios: WebCryptoScenario[] = webCryptoScenarios(fixtures, 20261226, iv, features)
        const expected: WebCryptoResult[] = await run(environment(false), fixtures, scenarios)
        patchKeys(crypto as unknown as PatchedKeyCrypto, util as unknown as PatchedKeyUtil, threads as never, (): typeof implementations => implementations)
        const actual: WebCryptoResult[] = await run(environment(true), fixtures, scenarios)
        assert.strictEqual(actual.length, scenarios.length)
        const leftOut: LeftOut = new LeftOut()
        assert.deepStrictEqual(compareWebCrypto(scenarios, expected, actual, await webReference(), leftOut), [])
        leftOut.report('behaviours of Node.js 24.24 this Node.js and the package do not share')
        assert.ok(expected.filter((result: WebCryptoResult): boolean => !!result.error).length > 150, 'errors compared')
        assert.ok(expected.filter((result: WebCryptoResult): boolean => !result.error).length > 250, 'values compared')
    })

    it('makes CryptoKeys node:crypto reads, shown as Node.js shows them, kept in their thread', async (): Promise<void> => {
        patchKeys(crypto as unknown as PatchedKeyCrypto, util as unknown as PatchedKeyUtil, threads as never, (): typeof implementations => implementations)
        const nativePair = await Reflect.apply(originals.generateKey, subtle, ['Ed448', true, ['sign', 'verify']])
        const pkcs8: ArrayBuffer = await Reflect.apply(originals.exportKey, subtle, ['pkcs8', nativePair.privateKey])
        const ours: crypto.KeyObject = await subtle.importKey('pkcs8', pkcs8, 'Ed448', false, ['sign'])
        const nativeKey: crypto.KeyObject = await Reflect.apply(originals.importKey, subtle, ['pkcs8', pkcs8, 'Ed448', false, ['sign']])
        assert.strictEqual(util.inspect(ours), util.inspect(nativeKey))
        assert.strictEqual(util.inspect({key: ours}, {depth: 0}), util.inspect({key: nativeKey}, {depth: 0}))
        assert.ok(ours instanceof CryptoKeyClass!)
        assert.strictEqual(Object.prototype.toString.call(ours), '[object CryptoKey]')
        //node:crypto takes them as their key objects, whatever their usages and extractable
        const data: Buffer = Buffer.from('signed by a CryptoKey')
        const signature: Buffer = crypto.sign(null, data, ours)
        assert.ok(signature.equals(Reflect.apply(nativeSign, crypto, [null, data, nativeKey])))
        assert.ok(crypto.verify(null, data, {key: ours}, signature))
        assert.strictEqual(crypto.createPublicKey(ours).export({format: 'jwk'}).x, (await Reflect.apply(originals.exportKey, subtle, ['jwk', nativePair.publicKey])).x)
        assert.throws((): unknown => crypto.createPrivateKey(ours as never), {code: 'ERR_INVALID_ARG_TYPE'})
        //The RSA encryption refuses them as Node.js refuses its Ed448 keys
        const refused = (call: () => unknown): string | undefined => {
            try {
                call()
            } catch (error) {
                return `error ${(error as { code?: string }).code}`
            }
        }
        assertSameOutcome(refused((): unknown => crypto.publicEncrypt(ours, Buffer.alloc(1))), refused((): unknown => Reflect.apply(nativePublicEncrypt, crypto, [nativeKey, Buffer.alloc(1)])))
        //Not sent to other threads: a DataCloneError, as for their key objects
        assert.throws((): unknown => structuredClone({nested: [ours]}), {name: 'DataCloneError'})
        const channel = new MessageChannel()
        assert.throws((): unknown => channel.port1.postMessage(ours), {name: 'DataCloneError'})
        channel.port1.close()
        //The other algorithms reach the runtime, as before
        const hmac = await subtle.generateKey({name: 'HMAC', hash: 'SHA-256'}, true, ['sign'])
        assert.strictEqual((await subtle.sign('HMAC', hmac, data)).byteLength, 32)
    })

    it('follow the WebCrypto of Node.js 24.24: the usages of the keys, their JWKs, raw-secret, the range of deriveBits', {skip: !features.supports && 'SubtleCrypto.supports'}, async (): Promise<void> => {
        patchKeys(crypto as unknown as PatchedKeyCrypto, util as unknown as PatchedKeyUtil, threads as never, (): typeof implementations => implementations)
        const ed = await subtle.generateKey('Ed448', true, ['verify', 'sign', 'sign']) as { publicKey: { usages: string[] }, privateKey: { usages: string[] } }
        //An object of Object.prototype, its public key first; the usages each once, in their order
        assert.strictEqual(Object.getPrototypeOf(ed), Object.prototype)
        assert.deepStrictEqual(Object.keys(ed), ['publicKey', 'privateKey'])
        const pkcs8: ArrayBuffer = await subtle.exportKey('pkcs8', ed.privateKey)
        assert.deepStrictEqual((await subtle.importKey('pkcs8', pkcs8, 'Ed448', true, ['sign', 'sign']) as { usages: string[] }).usages, ['sign'])
        const x = await subtle.generateKey('X448', true, ['deriveBits', 'deriveKey']) as { publicKey: unknown, privateKey: unknown }
        const xPkcs8: ArrayBuffer = await subtle.exportKey('pkcs8', x.privateKey)
        assert.deepStrictEqual((await subtle.importKey('pkcs8', xPkcs8, 'X448', true, ['deriveBits', 'deriveKey', 'deriveBits']) as { usages: string[] }).usages, ['deriveKey', 'deriveBits'])
        const ocb = await subtle.importKey('raw-secret', new Uint8Array(32), 'AES-OCB', true, ['unwrapKey', 'decrypt', 'encrypt', 'wrapKey']) as { usages: string[] }
        assert.deepStrictEqual(ocb.usages, ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'])
        //The members of the JWKs in their order
        assert.deepStrictEqual(Object.keys(await subtle.exportKey('jwk', ed.privateKey)), ['key_ops', 'ext', 'alg', 'kty', 'crv', 'x', 'd'])
        assert.deepStrictEqual(Object.keys(await subtle.exportKey('jwk', x.publicKey)), ['key_ops', 'ext', 'kty', 'crv', 'x'])
        //raw-secret is no format of the keys of Ed448 and X448
        const raw: ArrayBuffer = await subtle.exportKey('raw', ed.publicKey)
        await assert.rejects(subtle.importKey('raw-secret', raw, 'Ed448', true, ['verify']), {name: 'NotSupportedError'})
        assert.strictEqual(((await subtle.importKey('raw-public', raw, 'Ed448', true, ['verify'])) as { type: string }).type, 'public')
        //The range of the length of deriveBits enforced; the bits of X448 limited in SubtleCrypto.supports
        for (const length of [-5, 'abc', 2 ** 32 + 8]) await assert.rejects(subtle.deriveBits({name: 'X448', public: x.publicKey}, x.privateKey, length), {name: 'TypeError'}, String(length))
        assert.strictEqual((await subtle.deriveBits({name: 'X448', public: x.publicKey}, x.privateKey, 448)).byteLength, 56)
        assert.strictEqual(SubtleCryptoClass!.supports!('deriveBits', {name: 'X448', public: x.publicKey}, 448), true)
        assert.strictEqual(SubtleCryptoClass!.supports!('deriveBits', {name: 'X448', public: x.publicKey}, 456), false)
        assert.strictEqual(SubtleCryptoClass!.supports!('deriveKey', {name: 'X448', public: x.publicKey}, {name: 'HMAC', hash: 'SHA-256'}), false)
    })
})
