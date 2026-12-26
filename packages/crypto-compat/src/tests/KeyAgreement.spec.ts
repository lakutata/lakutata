import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {materialOf} from '../lib/keys/JsKeys.js'
import {type KeyMaterial} from '../lib/keys/KeyFormats.js'
import {type KeyEncryptionNatives} from '../lib/keys/KeyEncryption.js'
import {computeEcdhSecret, convertEcdhKey, ecdhPrivateKey, ecdhPublicKey, type EcdhState, generateEcdhKeys, pointFormat, setEcdhPrivateKey, setEcdhPublicKey, sharedSecret} from '../lib/keys/KeyAgreement.js'
import {assertSameOutcome} from './support/Functional.js'

/**
 * The material of a key of Node.js
 * @param key
 */
function material(key: crypto.KeyObject): KeyMaterial {
    const pem: string = key.type === 'private' ? key.export({type: 'pkcs8', format: 'pem'}) as string : key.export({type: 'spki', format: 'pem'}) as string
    return materialOf(pem, key.type === 'private' ? 'createPrivate' : 'createPublic', crypto as unknown as KeyEncryptionNatives, (): undefined => undefined, (value: unknown): boolean => value instanceof crypto.KeyObject)!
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

describe('the key agreements implemented in JavaScript', (): void => {

    it('give the shared secrets of Node.js, failing where it fails', (): void => {
        const generate = (type: string, curve?: string): crypto.KeyPairKeyObjectResult => curve ? crypto.generateKeyPairSync('ec', {namedCurve: curve}) : crypto.generateKeyPairSync(type as 'x448')
        const pairs: crypto.KeyPairKeyObjectResult[] = [generate('x448'), generate('x448'), ...['secp256k1', 'brainpoolP224r1', 'brainpoolP224t1', 'brainpoolP256r1', 'brainpoolP256t1', 'brainpoolP320r1', 'brainpoolP320t1', 'brainpoolP384r1', 'brainpoolP384t1', 'brainpoolP512r1', 'brainpoolP512t1'].flatMap((curve: string) => [generate('ec', curve), generate('ec', curve)]), generate('ed448')]
        for (const a of pairs) {
            for (const b of pairs) {
                const expected = outcome((): unknown => crypto.diffieHellman({privateKey: a.privateKey, publicKey: b.publicKey}))
                const ours = outcome((): unknown => sharedSecret(material(a.privateKey), material(b.publicKey), [a.privateKey.asymmetricKeyType, b.publicKey.asymmetricKeyType]))
                assertSameOutcome(ours, expected, `${a.privateKey.asymmetricKeyType} ${JSON.stringify(a.privateKey.asymmetricKeyDetails)} ${b.publicKey.asymmetricKeyType} ${JSON.stringify(b.publicKey.asymmetricKeyDetails)}`)
            }
        }
    })

    it('refuse the secret of zeros of a public key of a small order, as OpenSSL does', (): void => {
        const pair: crypto.KeyPairKeyObjectResult = crypto.generateKeyPairSync('x448')
        for (const point of [Buffer.alloc(56), Buffer.from([1, ...Buffer.alloc(55)])]) {
            const publicKey: crypto.KeyObject = crypto.createPublicKey({key: {kty: 'OKP', crv: 'X448', x: point.toString('base64url')}, format: 'jwk'})
            const expected = outcome((): unknown => crypto.diffieHellman({privateKey: pair.privateKey, publicKey: publicKey}))
            assertSameOutcome(outcome((): unknown => sharedSecret(material(pair.privateKey), material(publicKey), ['x448', 'x448'])), expected)
        }
    })

    it('are the ECDH objects of Node.js: their keys in every format, their secrets, failing where they fail', (): void => {
        for (const curve of ['secp256k1', 'brainpoolP224r1', 'brainpoolP224t1', 'brainpoolP256r1', 'brainpoolP256t1', 'brainpoolP320r1', 'brainpoolP320t1', 'brainpoolP384r1', 'brainpoolP384t1', 'brainpoolP512r1', 'brainpoolP512t1'] as const) {
            const node: crypto.ECDH = crypto.createECDH(curve)
            node.generateKeys()
            const peer: crypto.ECDH = crypto.createECDH(curve)
            peer.generateKeys()
            const state: EcdhState = {curve: curve}
            assertSameOutcome(outcome((): unknown => ecdhPublicKey(state, 'uncompressed')), outcome((): unknown => crypto.createECDH(curve).getPublicKey()))
            assertSameOutcome(outcome((): unknown => ecdhPrivateKey(state)), outcome((): unknown => crypto.createECDH(curve).getPrivateKey()))
            setEcdhPrivateKey(state, node.getPrivateKey())
            for (const format of ['uncompressed', 'compressed', 'hybrid'] as const) {
                assert.deepStrictEqual(ecdhPublicKey(state, format), node.getPublicKey(null, format), `${curve} ${format}`)
                assert.deepStrictEqual(computeEcdhSecret(state, peer.getPublicKey(null, format)), node.computeSecret(peer.getPublicKey(null, format)), `${curve} ${format}`)
                assert.deepStrictEqual(convertEcdhKey(curve, peer.getPublicKey(null, 'compressed'), format), crypto.ECDH.convertKey(peer.getPublicKey(null, 'compressed'), curve, undefined, undefined, format), `${curve} ${format}`)
            }
            //The length of the order, as Node.js 24 gives it (Node.js 18 leaves out the leading zeros)
            const size: number = ecdhPublicKey(state, 'compressed').length - 1
            assert.deepStrictEqual(ecdhPrivateKey(state), Buffer.concat([Buffer.alloc(size - node.getPrivateKey().length), node.getPrivateKey()]))
            //Invalid points and scalars
            for (const point of [Buffer.alloc(1 + 2 * size, 1), Buffer.alloc(3), Buffer.from(peer.getPublicKey()).fill(0, 1, 5)]) {
                assertSameOutcome(outcome((): unknown => computeEcdhSecret(state, point)), outcome((): unknown => node.computeSecret(point)), curve)
                assertSameOutcome(outcome((): unknown => convertEcdhKey(curve, point, 'compressed')), outcome((): unknown => crypto.ECDH.convertKey(point, curve, undefined, undefined, 'compressed')), curve)
                assertSameOutcome(outcome((): unknown => setEcdhPublicKey({curve: curve}, point)).error, outcome((): unknown => (crypto.createECDH(curve) as unknown as { setPublicKey(key: Buffer): unknown }).setPublicKey(point)).error, curve)
            }
            for (const scalar of [Buffer.alloc(size), Buffer.alloc(size + 1, 1), Buffer.alloc(size, 0xFF), Buffer.alloc(size - 1, 1)]) {
                const fresh: EcdhState = {curve: curve}
                const theirs: crypto.ECDH = crypto.createECDH(curve)
                //The errors (the ECDH object returns itself, which the patch does)
                assertSameOutcome(outcome((): unknown => setEcdhPrivateKey(fresh, scalar)).error, outcome((): unknown => theirs.setPrivateKey(scalar)).error, `${curve} ${scalar.toString('hex')}`)
                if (fresh.privateKey) assert.deepStrictEqual(ecdhPublicKey(fresh, 'uncompressed'), theirs.getPublicKey())
            }
            assertSameOutcome(outcome((): unknown => pointFormat('weird')), outcome((): unknown => node.getPublicKey(null, 'weird' as 'compressed')))
            //Generated keys agree with Node.js
            const generated: EcdhState = {curve: curve}
            generateEcdhKeys(generated, crypto.randomBytes)
            assert.deepStrictEqual(computeEcdhSecret(generated, node.getPublicKey()), node.computeSecret(ecdhPublicKey(generated, 'compressed')))
        }
    })
})
