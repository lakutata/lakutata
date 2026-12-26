/**
 * The decryptions of RSAES-PKCS1-v1_5 the tests compare with Node.js (the tests of the package, on a runtime which
 * refuses them as Bun does; the test of the builder, in an executable compiled by Bun): seeded ciphertexts of keys of
 * 1024, 2048 and 3072 bits, encrypted (their messages), changed (the synthetic messages of the implicit rejection), and
 * of wrong lengths and values (the errors), with valid and invalid paddings; the keys of other types, and OAEP
 */
import type * as NodeCrypto from 'node:crypto'

type Crypto = typeof NodeCrypto

/**
 * A case: a key (PEM, or encrypted PEM), the options of privateDecrypt, the ciphertext (hex)
 */
export interface RsaDecryptionCase {
    key: string
    passphrase?: string
    padding: unknown
    oaepHash?: string
    ciphertext: string
}

/**
 * The evaluator, as source: the outcome of each case's privateDecrypt
 */
export const RSA_DECRYPTION_EVALUATOR: string = `async (crypto, cases) => cases.map((item) => {
    try {
        return 'value:' + crypto.privateDecrypt({key: item.key, passphrase: item.passphrase, padding: item.padding, oaepHash: item.oaepHash}, Buffer.from(item.ciphertext, 'hex')).toString('hex')
    } catch (error) {
        return 'error:' + error.constructor.name + ' ' + error.code + ' ' + error.message
    }
})`

/**
 * The cases of a seed
 * @param crypto The node:crypto of Node.js, which makes the keys and the ciphertexts
 * @param seed
 * @param perKey The cases of each RSA key
 */
export function rsaDecryptionCases(crypto: Crypto, seed: number, perKey: number): RsaDecryptionCase[] {
    const cases: RsaDecryptionCase[] = []
    const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
    const bytes = (length: number): Buffer => Buffer.from(Array.from({length: length}, (): number => Math.floor(random() * 256)))
    const P: number = crypto.constants.RSA_PKCS1_PADDING
    for (const bits of [1024, 2048, 3072]) {
        const {privateKey, publicKey} = crypto.generateKeyPairSync('rsa', {modulusLength: bits})
        const pem: string = privateKey.export({type: 'pkcs8', format: 'pem'}) as string
        const encrypted: string = privateKey.export({type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw'}) as string
        const num: number = bits / 8
        for (let index: number = 0; index < perKey; index++) {
            const roll: number = random()
            let ciphertext: Buffer
            if (roll < 0.3) ciphertext = crypto.publicEncrypt({key: publicKey, padding: P}, bytes(Math.floor(random() * (num - 11))))
            else if (roll < 0.6) {
                ciphertext = crypto.publicEncrypt({key: publicKey, padding: P}, bytes(8))
                ciphertext[Math.floor(random() * num)] ^= 1 << Math.floor(random() * 8)
            } else if (roll < 0.7) ciphertext = bytes(num - 1 - Math.floor(random() * 4))
            else if (roll < 0.75) ciphertext = bytes(num + 1)
            else if (roll < 0.8) ciphertext = Buffer.alloc(num, 0xff)
            else if (roll < 0.85) ciphertext = Buffer.alloc(random() < 0.5 ? num : 0)
            else ciphertext = Buffer.concat([Buffer.from([0]), bytes(num - 1)])
            const padding: unknown = [P, P, P, '1', 1.5][Math.floor(random() * 5)]
            cases.push({key: random() < 0.2 ? encrypted : pem, padding: padding, ciphertext: ciphertext.toString('hex'), ...random() < 0.1 ? {oaepHash: 'sm3'} : {}})
            if (cases[cases.length - 1].key === encrypted) cases[cases.length - 1].passphrase = 'pw'
        }
    }
    //Other keys, and the padding of OAEP (decrypted by the runtime)
    for (const [type, options] of [['ec', {namedCurve: 'P-256'}], ['ed25519', {}], ['rsa', {modulusLength: 1024}]] as [string, object][]) {
        const key: string = (crypto.generateKeyPairSync as (type: string, options: object) => NodeCrypto.KeyPairKeyObjectResult)(type, options).privateKey.export({type: 'pkcs8', format: 'pem'}) as string
        cases.push({key: key, padding: P, ciphertext: '00'.repeat(16)}, {key: key, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, ciphertext: '00'.repeat(128)})
    }
    return cases
}
