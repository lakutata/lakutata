import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {patchCrypto, type CipherImplementations, type PatchedCrypto} from '../lib/Patch.js'
import {Cipheriv, Decipheriv, createCipheriv, createDecipheriv} from '../lib/ciphers/Ciphers.js'

/**
 * The names a runtime like Bun lacks: the ciphers of the package, the other names of OpenSSL, the ciphers left out
 */
const LACKING: RegExp = /^(chacha20(-poly1305)?|aes-(128|192|256)-ccm|id-aes(128|192|256)-(ccm|gcm|wrap|wrap-pad)|aes(128|192|256)-wrap(-pad)?|aes(128|192|256)|des3|des-ede3?-ecb|des-ede3?-(cfb|ofb)|des-ede3-cfb(1|8)|des3-wrap|id-smime-alg-cms3deswrap)$/i

/**
 * A node:crypto without the ciphers Bun lacks
 */
function runtime(): PatchedCrypto {
    const unknown = (): never => {
        throw Object.assign(new Error('Unknown cipher'), {code: 'ERR_CRYPTO_UNKNOWN_CIPHER'})
    }
    return {
        createCipheriv: (algorithm: string, ...rest: any[]): any => typeof algorithm === 'string' && LACKING.test(algorithm) ? unknown() : (crypto.createCipheriv as any)(algorithm, ...rest),
        createDecipheriv: (algorithm: string, ...rest: any[]): any => typeof algorithm === 'string' && LACKING.test(algorithm) ? unknown() : (crypto.createDecipheriv as any)(algorithm, ...rest),
        getCiphers: (): string[] => crypto.getCiphers().filter((name: string): boolean => !LACKING.test(name)),
        getCipherInfo: (nameOrNid: string | number, options?: { keyLength?: number, ivLength?: number }): unknown => {
            const info: crypto.CipherInfo | undefined = crypto.getCipherInfo(nameOrNid, options)
            //By its name as asked, or by the numeric identifier of a cipher of the package
            const lacking: boolean = typeof nameOrNid === 'string' ? LACKING.test(nameOrNid) : !!info && /^(chacha20(-poly1305)?|id-aes(128|192|256)-(ccm|wrap|wrap-pad))$/.test(info.name)
            return lacking ? undefined : info
        }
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
        const expected: string[] = crypto.getCiphers().filter((name: string): boolean => !/^(des-ede3?-(cfb|ofb)|des-ede3-cfb(1|8)|des3-wrap|id-smime-alg-cms3deswrap)$/i.test(name))
        //The names of Node.js 24 (older versions of OpenSSL do not list the names aes128-wrap-pad… of the wraps with padding)
        assert.deepStrictEqual(patched.getCiphers().filter((name: string): boolean => expected.includes(name) || !/^aes(128|192|256)-wrap-pad$/.test(name)), expected)
        for (const name of expected) {
            assert.deepStrictEqual(patched.getCipherInfo(name), crypto.getCipherInfo(name), name)
            assert.deepStrictEqual(patched.getCipherInfo(name, {ivLength: 13}), crypto.getCipherInfo(name, {ivLength: 13}), name)
        }
        for (const nid of [1018, 1019, 896, 788, 903]) assert.deepStrictEqual(patched.getCipherInfo(nid), crypto.getCipherInfo(nid), String(nid))
        assert.strictEqual(patched.getCipherInfo('des-ede3-cfb'), undefined)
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
