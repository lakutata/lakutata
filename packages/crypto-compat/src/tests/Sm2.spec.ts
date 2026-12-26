import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {asymmetricKeyType, exportKey, keyDetails, keysEqual, materialOf, publicMaterial} from '../lib/keys/JsKeys.js'
import {type KeyMaterial} from '../lib/keys/KeyFormats.js'
import {type SignatureNatives, type SignatureOptions, signData, signDigest, verifyData, verifyDigest} from '../lib/keys/Signatures.js'
import {generateKeyPairSync, type GenerationNatives} from '../lib/keys/KeyGeneration.js'
import {computeEcdhSecret, ecdhPublicKey, type EcdhState, generateEcdhKeys, setEcdhPrivateKey, sharedSecret} from '../lib/keys/KeyAgreement.js'
import {assertSameOutcome} from './support/Functional.js'
import {REFERENCE} from './support/Reference.js'

/**
 * The natives: those of Node.js
 */
const NATIVES: SignatureNatives & GenerationNatives = crypto as unknown as SignatureNatives & GenerationNatives

/**
 * The material of a key read from its PEM, as the patch reads an input: a key of OpenSSL's type SM2
 * @param key
 */
function imported(key: crypto.KeyObject): KeyMaterial {
    const pem: string = key.type === 'private' ? key.export({type: 'pkcs8', format: 'pem'}) as string : key.export({type: 'spki', format: 'pem'}) as string
    return materialOf(pem, key.type === 'private' ? 'createPrivate' : 'createPublic', NATIVES, (): undefined => undefined, (value: unknown): boolean => value instanceof crypto.KeyObject)!
}

/**
 * The same key as Node.js generates it: an EC key on SM2
 * @param material
 */
function generated(material: KeyMaterial): KeyMaterial {
    const ec: KeyMaterial = {...material}
    delete ec.sm2
    return ec
}

/**
 * What a call gives: its value, or its error (class, code, message)
 * @param call
 */
function outcome(call: () => unknown): { value?: unknown, error?: string } {
    try {
        return {value: call()}
    } catch (error) {
        const failure: Error & { code?: string } = error as Error & { code?: string }
        return {error: `error ${failure.name} ${failure.code} ${failure.message}`}
    }
}

const ALGORITHMS: (string | null)[] = [null, 'sm3', 'SM3', 'RSA-SM3', 'sm3WithRSAEncryption', 'sha256', 'sha512', 'md5', 'nope']

describe('the keys on SM2', (): void => {

    it('are EC keys when Node.js generates them, of the type SM2 of OpenSSL when they are read from their encodings', (): void => {
        const pair: crypto.KeyPairKeyObjectResult = crypto.generateKeyPairSync('ec', {namedCurve: 'SM2'})
        const nativeImported: crypto.KeyObject = crypto.createPrivateKey(pair.privateKey.export({type: 'pkcs8', format: 'pem'}))
        const ours: KeyMaterial = imported(pair.privateKey)
        //Read: no type, no details; generated: EC on SM2
        assert.strictEqual(asymmetricKeyType(ours), nativeImported.asymmetricKeyType)
        assert.deepStrictEqual(keyDetails(ours), nativeImported.asymmetricKeyDetails)
        assert.strictEqual(asymmetricKeyType(generated(ours)), pair.privateKey.asymmetricKeyType)
        assert.deepStrictEqual(keyDetails(generated(ours)), pair.privateKey.asymmetricKeyDetails)
        //Equal to the keys of their type only
        assert.strictEqual(keysEqual(ours, imported(pair.privateKey)), nativeImported.equals(crypto.createPrivateKey(pair.privateKey.export({type: 'sec1', format: 'pem'}))))
        assert.strictEqual(keysEqual(ours, generated(ours)), nativeImported.equals(pair.privateKey))
        assert.strictEqual(asymmetricKeyType(publicMaterial(ours)), crypto.createPublicKey(nativeImported).asymmetricKeyType)
        //Their encodings are those of EC keys on SM2; JWK refused as Node.js refuses it
        for (const options of [{type: 'pkcs8', format: 'der'}, {type: 'sec1', format: 'pem'}, {type: 'pkcs8', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'pw'}, {format: 'jwk'}, {type: 'pkcs1', format: 'pem'}]) {
            for (const [material, native] of [[ours, nativeImported], [generated(ours), pair.privateKey]] as [KeyMaterial, crypto.KeyObject][]) {
                //Node.js 18 aborts (an assertion of its WritePrivateKey) on a key of the type SM2 in SEC 1 or PKCS #1
                if (native === nativeImported && (options.type === 'sec1' || options.type === 'pkcs1') && Number(process.versions.node.split('.')[0]) < 22) continue
                const expected = outcome((): unknown => native.export(options as crypto.KeyExportOptions<'pem'>))
                const actual = outcome((): unknown => exportKey(material, options, NATIVES))
                if (options.cipher) assertSameOutcome(actual.error, expected.error, JSON.stringify(options))
                else assertSameOutcome(actual, expected, JSON.stringify(options))
            }
        }
        assert.ok(crypto.createPrivateKey({key: exportKey(ours, {type: 'pkcs8', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'pw'}, NATIVES) as string, passphrase: 'pw'}).equals(nativeImported))
        const nativePublic: crypto.KeyObject = crypto.createPublicKey(pair.publicKey.export({type: 'spki', format: 'pem'}))
        for (const options of [{type: 'spki', format: 'der'}, {type: 'pkcs1', format: 'pem'}, {format: 'jwk'}]) {
            for (const [material, native] of [[imported(pair.publicKey), nativePublic], [generated(imported(pair.publicKey)), pair.publicKey]] as [KeyMaterial, crypto.KeyObject][]) {
                //Node.js 18 aborts on PKCS #1, and writes the SubjectPublicKeyInfo of the algorithm SM2 of OpenSSL 3.0
                if (native === nativePublic && Number(process.versions.node.split('.')[0]) < 22) continue
                assertSameOutcome(outcome((): unknown => exportKey(material, options, NATIVES)), outcome((): unknown => native.export(options as crypto.KeyExportOptions<'pem'>)), `public ${JSON.stringify(options)}`)
            }
        }
        //The SubjectPublicKeyInfo of OpenSSL 3.0 (the algorithm SM2, written by Node.js 18): read as a key of the type SM2
        const legacy: Buffer = Buffer.concat([Buffer.from('305a301406082a811ccf5501822d06082a811ccf5501822d', 'hex'), (pair.publicKey.export({type: 'spki', format: 'der'}) as Buffer).subarray(23)])
        const legacyMaterial: KeyMaterial = materialOf({key: legacy, format: 'der', type: 'spki'}, 'createPublic', NATIVES, (): undefined => undefined, (): boolean => false)!
        assert.strictEqual(asymmetricKeyType(legacyMaterial), undefined)
        assert.ok(keysEqual(legacyMaterial, imported(pair.publicKey)))
        if (Number(process.versions.node.split('.')[0]) >= 22) assert.deepStrictEqual(exportKey(legacyMaterial, {type: 'spki', format: 'der'}, NATIVES), crypto.createPublicKey({key: legacy, format: 'der', type: 'spki'}).export({type: 'spki', format: 'der'}))
        //The JWKs of Node.js: not on SM2
        for (const jwk of [{kty: 'EC', crv: 'SM2', x: 'AA', y: 'AA'}, {kty: 'EC', crv: 'brainpoolP256r1', x: 'AA', y: 'AA'}, {kty: 'EC', crv: 'P-192', x: 'AA', y: 'AA', d: 'AA'}]) {
            const expected = outcome((): unknown => crypto.createPublicKey({key: jwk, format: 'jwk'}))
            assertSameOutcome(outcome((): unknown => materialOf({key: jwk, format: 'jwk'}, 'createPublic', NATIVES, (): undefined => undefined, (): boolean => false)), expected, jwk.crv)
        }
    })

    it('sign and check as Node.js: ECDSA when generated, SM2 with the identity when read, SM2 of the digest by the Sign objects', (): void => {
        let seed: number = 20261227
        const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
        const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)]
        let compared: number = 0
        for (let round: number = 0; round < 6; round++) {
            const pair: crypto.KeyPairKeyObjectResult = crypto.generateKeyPairSync('ec', {namedCurve: 'SM2'})
            const nativeImported = {private: crypto.createPrivateKey(pair.privateKey.export({type: 'sec1', format: 'pem'})), public: crypto.createPublicKey(pair.publicKey.export({type: 'spki', format: 'pem'}))}
            const ours = {private: imported(pair.privateKey), public: imported(pair.publicKey)}
            for (const [label, privateKey, publicKey, nativePrivate, nativePublic] of [
                ['imported', ours.private, ours.public, nativeImported.private, nativeImported.public],
                ['generated', generated(ours.private), generated(ours.public), pair.privateKey, pair.publicKey]
            ] as [string, KeyMaterial, KeyMaterial, crypto.KeyObject, crypto.KeyObject][]) {
                for (let index: number = 0; index < 20; index++) {
                    const data: Buffer = crypto.randomBytes(Math.floor(random() * 100))
                    const algorithm: string | null = pick(ALGORITHMS)
                    const options: Record<string, unknown> = {}
                    if (random() < 0.4) options.dsaEncoding = pick(['der', 'ieee-p1363'])
                    //The contexts of Node.js 24 (Node.js 18 and 22 leave them out)
                    if (random() < 0.1 && Number(process.versions.node.split('.')[0]) >= 24) options.context = crypto.randomBytes(1 + Math.floor(random() * 4))
                    const signatureOptions: SignatureOptions = {dsaEncoding: (options.dsaEncoding ?? 'der') as 'der', context: options.context as Uint8Array}
                    const ours = outcome((): unknown => signData(NATIVES, algorithm, data, privateKey, signatureOptions))
                    const theirs = outcome((): unknown => crypto.sign(algorithm, data, {key: nativePrivate, ...options} as crypto.SignKeyObjectInput))
                    compared++
                    assertSameOutcome(ours.error, theirs.error, `${label} sign ${algorithm} ${JSON.stringify(options)}`)
                    if (ours.error) continue
                    //The encoding: IEEE P1363 (64 bytes) or DER, which the keys of the type SM2 always give
                    assert.strictEqual((ours.value as Buffer).length === 64, (theirs.value as Buffer).length === 64, `${label} encoding`)
                    assert.ok(crypto.verify(algorithm, data, {key: nativePublic, ...options} as crypto.VerifyKeyObjectInput, ours.value as Buffer), `${label} ${algorithm}: Node.js checks ours`)
                    assert.ok(verifyData(NATIVES, algorithm, data, publicKey, theirs.value as Buffer, signatureOptions), `${label} ${algorithm}: ours checks Node.js'`)
                    const changed: Buffer = Buffer.from(theirs.value as Buffer)
                    changed[Math.floor(random() * changed.length)] ^= 1 << Math.floor(random() * 8)
                    assertSameOutcome(outcome((): unknown => verifyData(NATIVES, algorithm, data, publicKey, changed, signatureOptions)), outcome((): unknown => crypto.verify(algorithm, data, {key: nativePublic, ...options} as crypto.VerifyKeyObjectInput, changed)), `${label} changed`)
                }
                //The Sign and Verify objects
                for (const algorithm of ['sm3', 'RSA-SM3', 'sha256']) {
                    const data: Buffer = crypto.randomBytes(40)
                    const digest: Buffer = crypto.createHash(algorithm).update(data).digest()
                    const ours = outcome((): unknown => signDigest(NATIVES, privateKey, digest, {dsaEncoding: 'der'}, algorithm))
                    const theirs = outcome((): unknown => crypto.createSign(algorithm).update(data).sign(nativePrivate))
                    assertSameOutcome(ours.error, theirs.error, `${label} Sign ${algorithm}`)
                    if (ours.error) {
                        assertSameOutcome(outcome((): unknown => verifyDigest(NATIVES, publicKey, digest, Buffer.alloc(70), {dsaEncoding: 'der'}, algorithm)), outcome((): unknown => crypto.createVerify(algorithm).update(data).verify(nativePublic, Buffer.alloc(70))), `${label} Verify ${algorithm}`)
                        continue
                    }
                    assert.ok(crypto.createVerify(algorithm).update(data).verify(nativePublic, ours.value as Buffer), `${label} Sign ${algorithm}: Node.js checks ours`)
                    assert.ok(verifyDigest(NATIVES, publicKey, digest, theirs.value as Buffer, {dsaEncoding: 'der'}, algorithm), `${label} Sign ${algorithm}: ours checks Node.js'`)
                }
            }
        }
        assert.ok(compared > 200)
    })

    it('agree as Node.js: the EC keys generated, not the keys of the type SM2; the ECDH objects on SM2 refuse the secret', (): void => {
        const a: crypto.KeyPairKeyObjectResult = crypto.generateKeyPairSync('ec', {namedCurve: 'SM2'})
        const b: crypto.KeyPairKeyObjectResult = crypto.generateKeyPairSync('ec', {namedCurve: 'SM2'})
        assert.deepStrictEqual(sharedSecret(generated(imported(a.privateKey)), generated(imported(b.publicKey)), ['ec', 'ec']), crypto.diffieHellman({privateKey: a.privateKey, publicKey: b.publicKey}))
        const nativeA: crypto.KeyObject = crypto.createPrivateKey(a.privateKey.export({type: 'pkcs8', format: 'pem'}))
        const nativeB: crypto.KeyObject = crypto.createPublicKey(b.publicKey.export({type: 'spki', format: 'pem'}))
        const types: [string | undefined, string | undefined] = [asymmetricKeyType(imported(a.privateKey)), asymmetricKeyType(imported(b.publicKey))]
        assertSameOutcome(outcome((): unknown => sharedSecret(imported(a.privateKey), imported(b.publicKey), types)), outcome((): unknown => crypto.diffieHellman({privateKey: nativeA, publicKey: nativeB})))
        //The ECDH objects
        const node: crypto.ECDH = crypto.createECDH('SM2')
        node.generateKeys()
        const state: EcdhState = {curve: 'SM2'}
        generateEcdhKeys(state, (size: number): Buffer => crypto.randomBytes(size))
        //Refused, as from Node.js 24.24 (compared where the Node.js of the tests refuses it too)
        assert.throws((): unknown => computeEcdhSecret(state, node.getPublicKey()), {code: 'ERR_CRYPTO_OPERATION_FAILED'})
        if (REFERENCE.sm2EcdhRefused) assertSameOutcome(outcome((): unknown => computeEcdhSecret(state, node.getPublicKey())), outcome((): unknown => node.computeSecret(ecdhPublicKey(state, 'uncompressed'))))
        const fixed: EcdhState = {curve: 'SM2'}
        setEcdhPrivateKey(fixed, node.getPrivateKey())
        assert.deepStrictEqual(ecdhPublicKey(fixed, 'compressed'), node.getPublicKey(null, 'compressed'))
    })

    it('are generated as Node.js generates them: EC keys, which Node.js reads', (): void => {
        const pair = generateKeyPairSync('ec', {namedCurve: 'SM2'}, NATIVES, (material: KeyMaterial): KeyMaterial => material) as { publicKey: KeyMaterial, privateKey: KeyMaterial }
        assert.strictEqual(asymmetricKeyType(pair.privateKey), 'ec')
        assert.deepStrictEqual(keyDetails(pair.publicKey), {namedCurve: 'SM2'})
        const nativePrivate: crypto.KeyObject = crypto.createPrivateKey(exportKey(pair.privateKey, {type: 'pkcs8', format: 'pem'}, NATIVES) as string)
        assert.ok(crypto.createPublicKey(nativePrivate).equals(crypto.createPublicKey(exportKey(pair.publicKey, {type: 'spki', format: 'pem'}, NATIVES) as string)))
    })
})
