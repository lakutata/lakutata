import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {patchCrypto, type CipherImplementations, type PatchedCrypto} from '../lib/Patch.js'
import {Cipheriv, Decipheriv, createCipheriv, createDecipheriv} from '../lib/ciphers/Ciphers.js'
import {assertSameOutcome} from './support/Functional.js'
import {NEW_CIPHERS, plainInfo} from './support/Reference.js'

/**
 * The names a runtime like Bun lacks: the ciphers of the package, the other names of OpenSSL, the ciphers left out
 */
const LACKING: RegExp = /^(chacha20(-poly1305)?|aes-(128|192|256)-ccm|id-aes(128|192|256)-(ccm|gcm|wrap|wrap-pad)|aes(128|192|256)-wrap(-pad)?|aes(128|192|256)|des3|des-ede3?-ecb|des-ede3?-(cfb|ofb)|des-ede3-cfb(1|8)|des3-wrap|id-smime-alg-cms3deswrap)$/i

/**
 * An object identifier, which Bun takes as the name of no cipher
 */
const IDENTIFIER: RegExp = /^\d+(\.\d+)+$/

/**
 * A node:crypto without the ciphers Bun lacks, and without the object identifiers as names
 */
function runtime(): PatchedCrypto {
    const unknown = (): never => {
        throw Object.assign(new Error('Unknown cipher'), {code: 'ERR_CRYPTO_UNKNOWN_CIPHER'})
    }
    const lacking = (algorithm: unknown): boolean => typeof algorithm === 'string' && (LACKING.test(algorithm) || IDENTIFIER.test(algorithm))
    return {
        createCipheriv: (algorithm: string, ...rest: any[]): any => lacking(algorithm) ? unknown() : (crypto.createCipheriv as any)(algorithm, ...rest),
        createDecipheriv: (algorithm: string, ...rest: any[]): any => lacking(algorithm) ? unknown() : (crypto.createDecipheriv as any)(algorithm, ...rest),
        getCiphers: (): string[] => crypto.getCiphers().filter((name: string): boolean => !LACKING.test(name)),
        getCipherInfo: (nameOrNid: string | number, options?: { keyLength?: number, ivLength?: number }): unknown => {
            const info: crypto.CipherInfo | undefined = crypto.getCipherInfo(nameOrNid, options)
            //By its name as asked, or by the numeric identifier of a cipher of the package
            return (typeof nameOrNid === 'string' ? lacking(nameOrNid) : !!info && /^(chacha20(-poly1305)?|id-aes(128|192|256)-(ccm|wrap|wrap-pad))$/.test(info.name)) ? undefined : info
        }
    }
}

/**
 * The object identifiers to try as the names of ciphers: the arcs of AES (NIST), XTS (IEEE 1619), ARIA, Camellia,
 * SM4, the ciphers of RSA Security and of OIW (DES), the key wraps of S/MIME, Blowfish, CAST5 and SEED
 */
const IDENTIFIER_CANDIDATES: string[] = [
    ...Array.from({length: 60}, (_: unknown, index: number): string => `2.16.840.1.101.3.4.1.${index + 1}`),
    ...Array.from({length: 4}, (_: unknown, index: number): string => `1.3.111.2.1619.0.1.${index + 1}`),
    ...Array.from({length: 60}, (_: unknown, index: number): string => `1.2.410.200046.1.1.${index + 1}`),
    ...Array.from({length: 80}, (_: unknown, index: number): string => `0.3.4401.5.3.1.9.${index + 1}`),
    ...Array.from({length: 8}, (_: unknown, index: number): string => `1.2.392.200011.61.1.1.1.${index + 1}`),
    ...Array.from({length: 12}, (_: unknown, index: number): string => `1.2.156.10197.1.104.${index + 1}`),
    ...Array.from({length: 12}, (_: unknown, index: number): string => `1.2.840.113549.3.${index + 1}`),
    ...Array.from({length: 40}, (_: unknown, index: number): string => `1.3.14.3.2.${index + 1}`),
    ...Array.from({length: 30}, (_: unknown, index: number): string => `1.2.840.113549.1.9.16.3.${index + 1}`),
    '1.3.6.1.4.1.3029.1.2', '1.3.6.1.4.1.188.7.1.1.2', '1.2.840.113533.7.66.10',
    ...Array.from({length: 8}, (_: unknown, index: number): string => `1.2.410.200004.1.${index + 1}`)
]

/**
 * The output of a cipher of a name, or the code of its error
 * @param create
 * @param name
 * @param info
 * @param key
 * @param iv
 */
function cipherOutput(create: (...args: any[]) => any, name: string, info: crypto.CipherInfo, key: Buffer, iv: Buffer | null): string {
    const data: Buffer = Buffer.alloc(32, 0x5c)
    try {
        const cipher = create(name, key, iv, info.mode === 'ccm' || info.mode === 'ocb' ? {authTagLength: 16} : undefined)
        if (info.mode === 'ccm') cipher.setAAD(Buffer.alloc(0), {plaintextLength: data.length})
        const output: string = Buffer.concat([cipher.update(data), cipher.final()]).toString('hex')
        return ['ccm', 'ocb', 'gcm'].includes(info.mode) ? `${output} ${cipher.getAuthTag().toString('hex')}` : output
    } catch (error) {
        return `error ${(error as { code?: string }).code}`
    }
}

describe('the patch of node:crypto', (): void => {

    it('gives the ciphers of the package to a runtime lacking them, the others staying native', (): void => {
        const patched: PatchedCrypto = runtime()
        let loads: number = 0
        patchCrypto(patched, (): CipherImplementations => {
            loads++
            return {createCipheriv, createDecipheriv}
        })
        //Loaded when a cipher of the package is first used
        assert.strictEqual(loads, 0)
        const key: Buffer = crypto.randomBytes(32)
        const nonce: Buffer = crypto.randomBytes(12)
        const cipher: Cipheriv = patched.createCipheriv('chacha20-poly1305', key, nonce)
        assert.ok(cipher instanceof Cipheriv)
        assert.strictEqual(loads, 1)
        const sealed: Buffer = Buffer.concat([cipher.update('message') as Buffer, cipher.final() as Buffer])
        const native: crypto.DecipherChaCha20Poly1305 = crypto.createDecipheriv('chacha20-poly1305', key, nonce)
        native.setAuthTag(cipher.getAuthTag())
        assert.strictEqual(Buffer.concat([native.update(sealed), native.final()]).toString(), 'message')
        assert.ok(patched.createDecipheriv('AES-128-CCM', key.subarray(0, 16), nonce, {authTagLength: 16}) instanceof Decipheriv)
        assert.strictEqual(loads, 1)
        //Native: the ciphers the runtime has, the unknown names (its own error)
        assert.ok(!(patched.createCipheriv('aes-256-gcm', key, nonce) instanceof Cipheriv))
        assert.throws((): unknown => patched.createCipheriv('nope', key, nonce), {code: 'ERR_CRYPTO_UNKNOWN_CIPHER', message: 'Unknown cipher'})
        //The other names of OpenSSL: the native ciphers
        const iv: Buffer = crypto.randomBytes(16)
        assert.ok(patched.createCipheriv('AES128', key.subarray(0, 16), iv).update(Buffer.alloc(32)).equals(crypto.createCipheriv('aes-128-cbc', key.subarray(0, 16), iv).update(Buffer.alloc(32))))
        assert.ok(patched.createCipheriv('des-ede3-ecb', key.subarray(0, 24), null).update(Buffer.alloc(16)).equals(crypto.createCipheriv('des-ede3', key.subarray(0, 24), null).update(Buffer.alloc(16))))
        const gcm = patched.createCipheriv('id-aes256-GCM', key, nonce)
        gcm.update(Buffer.alloc(5))
        gcm.final()
        assert.strictEqual(gcm.getAuthTag().length, 16)
        //Left out: an error with the reason
        for (const name of ['des-ede3-cfb', 'DES-EDE-OFB', 'des3-wrap', 'id-smime-alg-CMS3DESwrap']) {
            assert.throws((): unknown => patched.createCipheriv(name, key.subarray(0, 24), Buffer.alloc(8)), {code: 'ERR_CRYPTO_UNKNOWN_CIPHER', message: new RegExp(`^The cipher ${name} is not available in the executables compiled by Bun: Triple DES`)})
        }
    })

    it('lists the ciphers and gives their information as node:crypto does', (): void => {
        const patched: PatchedCrypto = runtime()
        patchCrypto(patched, (): CipherImplementations => ({createCipheriv, createDecipheriv}))
        //The ciphers of Node.js 24.24 the package does not implement yet left out
        const expected: string[] = crypto.getCiphers().filter((name: string): boolean => !/^(des-ede3?-(cfb|ofb)|des-ede3-cfb(1|8)|des3-wrap|id-smime-alg-cms3deswrap)$/i.test(name) && !NEW_CIPHERS.test(name))
        //The names each lists are ciphers of the other (which of its names a cipher is listed by, and their case, are
        //not compared: Node.js 24.24 lists the names of the provider of OpenSSL, in lower case)
        for (const name of expected) assert.ok(patched.getCipherInfo(name), `listed by node:crypto: ${name}`)
        for (const name of patched.getCiphers()) assert.ok(crypto.getCipherInfo(name), `listed by the patch: ${name}`)
        for (const name of expected) {
            assert.deepStrictEqual(plainInfo(patched.getCipherInfo(name) as object | undefined), plainInfo(crypto.getCipherInfo(name)), name)
            assert.deepStrictEqual(plainInfo(patched.getCipherInfo(name, {ivLength: 13}) as object | undefined), plainInfo(crypto.getCipherInfo(name, {ivLength: 13})), name)
        }
        for (const nid of [1018, 1019, 896, 788, 903]) assert.deepStrictEqual(plainInfo(patched.getCipherInfo(nid) as object | undefined), plainInfo(crypto.getCipherInfo(nid)), String(nid))
        assert.strictEqual(patched.getCipherInfo('des-ede3-cfb'), undefined)
    })

    it('takes the object identifiers OpenSSL takes as the names of ciphers, as node:crypto does', (): void => {
        const patched: PatchedCrypto = runtime()
        patchCrypto(patched, (): CipherImplementations => ({createCipheriv, createDecipheriv}))
        const identifiers: string[] = IDENTIFIER_CANDIDATES.filter((identifier: string): boolean => !!crypto.getCipherInfo(identifier))
        assert.ok(identifiers.length > 80, String(identifiers.length))
        for (const identifier of identifiers) {
            const info: crypto.CipherInfo = crypto.getCipherInfo(identifier)!
            //The key wrap of Triple DES, left out by its identifier as by its names
            if (info.name === 'id-smime-alg-cms3deswrap') {
                assert.strictEqual(patched.getCipherInfo(identifier), undefined)
                assert.throws((): unknown => patched.createCipheriv(identifier, Buffer.alloc(24), null), {code: 'ERR_CRYPTO_UNKNOWN_CIPHER', message: /^The cipher 1\.2\.840\.113549\.1\.9\.16\.3\.6 is not available in the executables compiled by Bun/})
                continue
            }
            const key: Buffer = crypto.randomBytes(info.keyLength)
            const iv: Buffer | null = info.ivLength ? crypto.randomBytes(info.ivLength) : null
            const expected: string = cipherOutput(crypto.createCipheriv, identifier, info, key, iv)
            //The ciphers of the legacy provider of OpenSSL, which Node.js does not list or run (the executables keep those
            //of Bun); those of Node.js 24.24 the package does not implement yet (SM4-GCM)
            if (expected === 'error ERR_OSSL_EVP_UNSUPPORTED' || NEW_CIPHERS.test(info.name)) continue
            assert.deepStrictEqual(plainInfo(patched.getCipherInfo(identifier) as object | undefined), plainInfo(info), identifier)
            assert.deepStrictEqual(plainInfo(patched.getCipherInfo(identifier, {ivLength: 12}) as object | undefined), plainInfo(crypto.getCipherInfo(identifier, {ivLength: 12})), identifier)
            assert.deepStrictEqual(plainInfo(patched.getCipherInfo(identifier, {keyLength: info.keyLength}) as object | undefined), plainInfo(crypto.getCipherInfo(identifier, {keyLength: info.keyLength})), identifier)
            assertSameOutcome(cipherOutput(patched.createCipheriv, identifier, info, key, iv), expected, `${identifier} ${info.name}`)
            assertSameOutcome(cipherOutput(patched.createDecipheriv, identifier, info, key, iv), cipherOutput(crypto.createDecipheriv, identifier, info, key, iv), `${identifier} ${info.name}`)
        }
        //Not listed
        assert.ok(!patched.getCiphers().some((name: string): boolean => IDENTIFIER.test(name)))
    })

    it('patches a module once, keeping the native functions as they are called', (): void => {
        const patched: PatchedCrypto = runtime()
        let loads: number = 0
        const load = (): CipherImplementations => {
            loads++
            return {createCipheriv, createDecipheriv}
        }
        patchCrypto(patched, load)
        const first = patched.createCipheriv
        patchCrypto(patched, load)
        assert.strictEqual(patched.createCipheriv, first)
        assert.strictEqual(patched.createCipheriv.name, 'createCipheriv')
        //Called without its module, as a destructured function
        const {createCipheriv: create} = patched
        assert.ok(create('chacha20', Buffer.alloc(32), Buffer.alloc(16)) instanceof Cipheriv)
        assert.strictEqual(loads, 1)
    })

    it('keeps the shape of the native functions: their names and lengths, no prototype, not constructors', (): void => {
        const patched: PatchedCrypto = runtime()
        //The lengths of the functions of Bun
        const lengths: Record<keyof PatchedCrypto, number> = {createCipheriv: 4, createDecipheriv: 4, getCiphers: 0, getCipherInfo: 1}
        for (const [name, length] of Object.entries(lengths)) Object.defineProperty(patched[name as keyof PatchedCrypto], 'length', {value: length})
        const natives: PatchedCrypto = {...patched}
        patchCrypto(patched, (): CipherImplementations => ({createCipheriv, createDecipheriv}))
        for (const name of Object.keys(lengths) as (keyof PatchedCrypto)[]) {
            assert.notStrictEqual(patched[name], natives[name], name)
            assert.deepStrictEqual([patched[name].name, patched[name].length], [natives[name].name, natives[name].length], name)
            assert.ok(!Object.hasOwn(patched[name], 'prototype'), name)
            assert.throws((): unknown => Reflect.construct(patched[name], []), TypeError, name)
        }
    })
})
