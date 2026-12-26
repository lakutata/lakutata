import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import util from 'node:util'
import threads from 'node:worker_threads'
import {createCipheriv, createDecipheriv, getCipherInfo} from '../exports/CryptoCompat.js'
import {containedCrypto} from '../lib/Compat.js'
import {cipherEntry} from '../lib/ciphers/CipherTable.js'
import {readPem, type PemBlock} from '../lib/keys/Pem.js'
import {decryptLegacy, type KeyEncryptionNatives, legacyEncryption} from '../lib/keys/KeyEncryption.js'
import {patchKeys, type PatchedKeyCrypto, type PatchedKeyUtil} from '../lib/KeyPatch.js'
import * as implementations from '../lib/keys/KeyImplementations.js'
import {exportKey, materialOf} from '../lib/keys/JsKeys.js'
import {REFERENCE} from './support/Reference.js'

/**
 * The behaviours of node:crypto in Node.js 24.24 the package follows, by their fixed expectations, which hold on any
 * Node.js running the tests (the comparisons with it leave them out where it lacks them: support/Reference)
 */

/**
 * A call of a cipher: its result, or the failure
 * @param call
 */
function outcome(call: () => unknown): string {
    try {
        const result: unknown = call()
        return Buffer.isBuffer(result) ? `buffer ${result.toString('hex')}` : 'this'
    } catch {
        return 'error'
    }
}

/**
 * A key pair of a type
 * @param type
 * @param options
 */
function pair(type: 'rsa' | 'rsa-pss', options: Record<string, unknown> = {}): crypto.KeyPairKeyObjectResult {
    return crypto.generateKeyPairSync(type as 'rsa', {modulusLength: 1024, ...options})
}

/**
 * Whether the OpenSSL of the Node.js of the tests refuses the largest salt length for a key of RSA-PSS bound to its
 * parameters
 * @param key
 */
function refusesLargestSalt(key: crypto.KeyObject): boolean {
    try {
        crypto.sign('sha256', Buffer.from('m'), {key: key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: -2})
        return false
    } catch {
        return true
    }
}

const KEK: Buffer = Buffer.alloc(16, 7)
const WRAP_IV: Buffer = Buffer.from('a6a6a6a6a6a6a6a6', 'hex')
const XTS_KEY: Buffer = Buffer.concat([Buffer.alloc(16, 5), Buffer.alloc(16, 7)])

describe('the behaviours of node:crypto in Node.js 24.24', (): void => {

    it('take a single update in the key wraps and AES-XTS, a failed one not counted, and fail at their end without it', (): void => {
        for (const decrypt of [false, true]) {
            const make = (name: string, key: Buffer, iv: Buffer): ReturnType<typeof createCipheriv> => (decrypt ? createDecipheriv : createCipheriv)(name, key, iv) as ReturnType<typeof createCipheriv>
            const wrapped: Buffer = createCipheriv('id-aes128-wrap', KEK, WRAP_IV).update(Buffer.alloc(16, 1)) as Buffer
            const data: Buffer = decrypt ? wrapped : Buffer.alloc(16, 1)
            const wrap = make('id-aes128-wrap', KEK, WRAP_IV)
            assert.notStrictEqual(outcome((): unknown => wrap.update(data)), 'error', `${decrypt} first update`)
            assert.strictEqual(outcome((): unknown => wrap.update(data)), 'error', `${decrypt} second update`)
            assert.strictEqual(outcome((): unknown => make('id-aes128-wrap', KEK, WRAP_IV).final()), 'error', `${decrypt} the end alone`)
            const recovered = make('id-aes128-wrap', KEK, WRAP_IV)
            assert.strictEqual(outcome((): unknown => recovered.update(Buffer.alloc(9))), 'error')
            assert.notStrictEqual(outcome((): unknown => recovered.update(data)), 'error', `${decrypt} after a failed update`)
            assert.strictEqual(outcome((): unknown => recovered.final()), 'buffer ')
            const empty = make('aes128-wrap-pad', KEK, Buffer.from('a65959a6', 'hex'))
            assert.strictEqual(outcome((): unknown => empty.update(Buffer.alloc(0))), 'buffer ')
            assert.strictEqual(outcome((): unknown => empty.update(Buffer.alloc(8))), 'error', `${decrypt} after an empty update`)
            const xts = make('aes-128-xts', XTS_KEY, Buffer.alloc(16, 6))
            assert.strictEqual(outcome((): unknown => xts.update(Buffer.alloc(8))), 'error')
            assert.notStrictEqual(outcome((): unknown => xts.update(Buffer.alloc(32, 1))), 'error')
            assert.strictEqual(outcome((): unknown => xts.update(Buffer.alloc(32, 1))), 'error', `${decrypt} second update of XTS`)
            assert.strictEqual(outcome((): unknown => make('aes-128-xts', XTS_KEY, Buffer.alloc(16, 6)).final()), 'error', `${decrypt} the end of XTS alone`)
        }
        //The names of the provider of OpenSSL, as those of OpenSSL
        assert.deepStrictEqual(createCipheriv('aes-128-wrap', KEK, WRAP_IV).update(Buffer.alloc(16, 1)), createCipheriv('id-aes128-wrap', KEK, WRAP_IV).update(Buffer.alloc(16, 1)))
        assert.strictEqual(getCipherInfo('AES-256-WRAP-PAD')?.name, 'id-aes256-wrap-pad')
    })

    it('encrypt an empty message at the end of CCM without the update, and decrypt CCM in a single update with its tag', (): void => {
        for (const name of ['aes-128-ccm', 'aria-128-ccm', '2.16.840.1.101.3.4.1.7']) {
            const key: Buffer = Buffer.alloc(16, 9)
            const iv: Buffer = Buffer.alloc(12, 3)
            for (const aad of [undefined, Buffer.from('aad')]) {
                //The tag of an empty message, as Node.js gives it for an empty update
                const theirs = crypto.createCipheriv(name as 'aes-128-ccm', key, iv, {authTagLength: 16})
                if (aad) theirs.setAAD(aad, {plaintextLength: 0})
                theirs.update(Buffer.alloc(0))
                theirs.final()
                const ours = createCipheriv(name, key, iv, {authTagLength: 16}) as unknown as crypto.CipherCCM
                if (aad) ours.setAAD(aad, {plaintextLength: 0})
                assert.strictEqual(ours.final().length, 0)
                assert.deepStrictEqual(ours.getAuthTag(), theirs.getAuthTag(), `${name} ${aad}`)
            }
            //Another length announced: refused at the end
            const announced = createCipheriv(name, key, iv, {authTagLength: 16}) as unknown as crypto.CipherCCM
            announced.setAAD(Buffer.from('aad'), {plaintextLength: 5})
            assert.strictEqual(outcome((): unknown => announced.final()), 'error')
            //The decryption: a single update, the tag and the update required at its end
            const encrypt = createCipheriv(name, key, iv, {authTagLength: 16}) as unknown as crypto.CipherCCM
            const ciphertext: Buffer = Buffer.concat([encrypt.update(Buffer.alloc(20, 1)), encrypt.final()])
            const tag: Buffer = encrypt.getAuthTag()
            const decipher = (): crypto.DecipherCCM => createDecipheriv(name, key, iv, {authTagLength: 16}) as unknown as crypto.DecipherCCM
            const twice: crypto.DecipherCCM = decipher()
            twice.setAuthTag(tag)
            assert.deepStrictEqual(twice.update(ciphertext), Buffer.alloc(20, 1))
            assert.strictEqual(outcome((): unknown => twice.update(ciphertext)), 'error', `${name} second update`)
            const alone: crypto.DecipherCCM = decipher()
            alone.setAuthTag(tag)
            assert.strictEqual(outcome((): unknown => alone.final()), 'error', `${name} the end alone`)
            assert.strictEqual(outcome((): unknown => decipher().final()), 'error', `${name} no tag`)
        }
    })

    it('take the additional data of ChaCha20-Poly1305 before its text only', (): void => {
        const cipher = createCipheriv('chacha20-poly1305', Buffer.alloc(32), Buffer.alloc(12)) as unknown as { setAAD(data: Buffer): unknown, update(data: Buffer): Buffer }
        assert.strictEqual(outcome((): unknown => cipher.setAAD(Buffer.from('before'))), 'this')
        cipher.update(Buffer.alloc(0))
        assert.strictEqual(outcome((): unknown => cipher.setAAD(Buffer.from('after an empty update'))), 'this')
        cipher.update(Buffer.from('text'))
        assert.throws((): unknown => cipher.setAAD(Buffer.from('after the text')), {code: 'ERR_CRYPTO_INVALID_STATE'})
        assert.strictEqual(outcome((): unknown => cipher.setAAD(Buffer.alloc(0))), 'this')
    })

    it('sign with the largest salt length where the PSS padding is given without one, and check any salt length then', (): void => {
        const contained = containedCrypto()
        const {privateKey, publicKey} = pair('rsa')
        const data: Buffer = Buffer.from('signed')
        const largest: number = 128 - 32 - 2
        for (const signature of [contained.sign('sha256', data, {key: privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING})]) {
            assert.strictEqual(crypto.verify('sha256', data, {key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: largest}, signature), true)
            assert.strictEqual(crypto.verify('sha256', data, {key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32}, signature), false)
        }
        for (const saltLength of [0, 20, largest]) {
            const signature: Buffer = crypto.sign('sha256', data, {key: privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: saltLength})
            assert.strictEqual(contained.verify('sha256', data, {key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING}, signature), true, String(saltLength))
        }
        //A key of RSA-PSS bound to its parameters refuses the largest salt length, where OpenSSL refuses it (3.5; the
        //OpenSSL 3.0 of Node.js 18 takes it)
        const bound = pair('rsa-pss', {hashAlgorithm: 'sha256', mgf1HashAlgorithm: 'sha256', saltLength: 32})
        if (refusesLargestSalt(bound.privateKey)) assert.throws((): unknown => contained.sign('sha256', data, {key: bound.privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING}))
    })

    it('check signatures given as strings (their UTF-8 bytes) and ArrayBuffers', (): void => {
        const contained = containedCrypto()
        const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519')
        const data: Buffer = Buffer.from('signed')
        const signature: Buffer = crypto.sign(null, data, privateKey)
        const buffer: ArrayBuffer = signature.buffer.slice(signature.byteOffset, signature.byteOffset + signature.length) as ArrayBuffer
        assert.strictEqual(contained.verify(null, data, publicKey, buffer as unknown as Buffer), true)
        assert.strictEqual(contained.verify(null, data, publicKey, signature.toString('hex') as unknown as Buffer), false)
        //A signature which is UTF-8 text
        const text: string = 'not a signature of 64 bytes, but a text of sixty-four characters'
        assert.strictEqual(contained.verify(null, data, publicKey, text as unknown as Buffer), crypto.verify(null, data, publicKey, Buffer.from(text, 'utf8')))
        assert.throws((): unknown => contained.verify(null, data, publicKey, 5 as unknown as Buffer), {code: 'ERR_INVALID_ARG_TYPE'})
    })

    it('export the JWK of Ed448 and X448 with its kty first, as the OKP keys of the runtime', (): void => {
        const natives: KeyEncryptionNatives = crypto as unknown as KeyEncryptionNatives
        for (const type of ['ed448', 'x448'] as const) {
            const {privateKey, publicKey} = crypto.generateKeyPairSync(type as 'ed448')
            for (const [key, context, members] of [[privateKey, 'createPrivate', ['kty', 'crv', 'x', 'd']], [publicKey, 'createPublic', ['kty', 'crv', 'x']]] as const) {
                const pem: string = key.export({type: key.type === 'private' ? 'pkcs8' : 'spki', format: 'pem'}) as string
                const material = materialOf(pem, context, natives, (): undefined => undefined, (value: unknown): boolean => value instanceof crypto.KeyObject)
                assert.ok(material, type)
                const jwk: Record<string, string> = exportKey(material, {format: 'jwk'}, natives) as Record<string, string>
                assert.deepStrictEqual(Object.keys(jwk), members, `${type} ${key.type}`)
                assert.deepStrictEqual(jwk, key.export({format: 'jwk'}), `${type} ${key.type}`)
                //The order of the Node.js of the tests, where it is the one of Node.js 24.24
                if (REFERENCE.okpJwkKtyFirst) assert.deepStrictEqual(Object.keys(jwk), Object.keys(key.export({format: 'jwk'})), `${type} ${key.type}`)
            }
        }
    })

    it('read the PEM blocks of the legacy encryption whose DEK-Info names the cipher as the provider of OpenSSL does', (): void => {
        //A key of P-256 Node.js 24.24 encrypted with aes128-wrap-pad (its DEK-Info AES-128-WRAP-PAD)
        const pem: string = [
            '-----BEGIN EC PRIVATE KEY-----',
            'Proc-Type: 4,ENCRYPTED',
            'DEK-Info: AES-128-WRAP-PAD,82EAC56D',
            '',
            'APgryZAfJOR7fuDEuDTe6AHWID0dZPcbl5NykYf42iKp8/RSDgm0iDAOM0TXVLoL',
            'DbIbfWjyJnmPDevewsLzBSgSOVqxj3GGGcU6zUJlrfL+fLZXZbg//G9zBhiRhp4L',
            'YIXxU4OL73bZ4rcUxSRrjtqitTeAjPbpsc19WPL3ULQKRALkkjuA5w==',
            '-----END EC PRIVATE KEY-----'
        ].join('\n')
        const natives: KeyEncryptionNatives = {
            ...crypto,
            getCipherInfo: (name: string) => getCipherInfo(name) ?? crypto.getCipherInfo(name),
            createDecipheriv: (name: string, key: Uint8Array, iv: Uint8Array | null) => cipherEntry(name) ? createDecipheriv(name, key, iv) : crypto.createDecipheriv(name, key, iv)
        } as unknown as KeyEncryptionNatives
        const block: PemBlock = readPem(pem)!
        const encryption = legacyEncryption(block.headers, natives)!
        assert.strictEqual(encryption.cipher, 'id-aes128-wrap-pad')
        const sec1: Uint8Array = decryptLegacy(natives, block.body, encryption, Buffer.from('the passphrase'))
        assert.ok(crypto.createPrivateKey({key: Buffer.from(sec1), format: 'der', type: 'sec1'}).equals(crypto.createPrivateKey({key: pem, passphrase: 'the passphrase'})))
    })

    //Last: node:crypto of this process patched, as in the executables (each file of the tests runs in its process)
    it('sign with Sign objects with the largest salt length where the PSS padding is given without one, in the executables', {skip: typeof (crypto.createSecretKey(Buffer.alloc(16)) as { toCryptoKey?: unknown }).toCryptoKey !== 'function' && 'KeyObject.toCryptoKey, which the patch of the executables wraps'}, (): void => {
        patchKeys(crypto as unknown as PatchedKeyCrypto, util as unknown as PatchedKeyUtil, threads as never, (): typeof implementations => implementations)
        const {privateKey, publicKey} = pair('rsa')
        const data: Buffer = Buffer.from('signed')
        const signature: Buffer = crypto.createSign('sha256').update(data).sign({key: privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING})
        assert.strictEqual(crypto.verify('sha256', data, {key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 128 - 32 - 2}, signature), true)
        assert.strictEqual(crypto.createVerify('sha256').update(data).verify({key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING}, crypto.sign('sha256', data, {key: privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 20})), true)
        const bound = pair('rsa-pss', {hashAlgorithm: 'sha256', mgf1HashAlgorithm: 'sha256', saltLength: 32})
        if (refusesLargestSalt(bound.privateKey)) assert.throws((): unknown => crypto.createSign('sha256').update(data).sign({key: bound.privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING}))
    })
})
