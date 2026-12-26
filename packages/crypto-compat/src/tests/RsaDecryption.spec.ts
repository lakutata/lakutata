import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {once} from 'node:events'
import {Worker} from 'node:worker_threads'

/**
 * Whether Node.js decrypts PKCS #1 v1.5 with the implicit rejection the patch follows (OpenSSL 3.2 and later)
 */
const IMPLICIT_REJECTION: boolean = Number(process.versions.node.split('.')[0]) >= 24

/**
 * The cases: a key (PEM, or encrypted PEM), the options of privateDecrypt, the ciphertext (hex)
 */
interface Case {
    key: string
    passphrase?: string
    padding: unknown
    oaepHash?: string
    ciphertext: string
}

/**
 * The evaluator, as source: the outcome of each case's privateDecrypt
 */
const EVALUATOR: string = `async (crypto, cases) => cases.map((item) => {
    try {
        return 'value:' + crypto.privateDecrypt({key: item.key, passphrase: item.passphrase, padding: item.padding, oaepHash: item.oaepHash}, Buffer.from(item.ciphertext, 'hex')).toString('hex')
    } catch (error) {
        return 'error:' + error.constructor.name + ' ' + error.code + ' ' + error.message
    }
})`

/**
 * The decryptions of PKCS #1 v1.5 run on Node.js, then on the patches given a node:crypto which refuses them, as Bun
 * does, in a thread of its own (support/LackingRuntime)
 */
describe('the decryption of RSAES-PKCS1-v1_5', (): void => {

    it('gives the messages of Node.js, the synthetic ones of its implicit rejection among them, and its errors', {skip: !IMPLICIT_REJECTION && 'the implicit rejection of OpenSSL 3.2, of Node.js 24'}, async (): Promise<void> => {
        const cases: Case[] = []
        let seed: number = 20261226
        const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
        const bytes = (length: number): Buffer => Buffer.from(Array.from({length: length}, (): number => Math.floor(random() * 256)))
        const P: number = crypto.constants.RSA_PKCS1_PADDING
        for (const bits of [1024, 2048, 3072]) {
            const {privateKey, publicKey} = crypto.generateKeyPairSync('rsa', {modulusLength: bits})
            const pem: string = privateKey.export({type: 'pkcs8', format: 'pem'}) as string
            const encrypted: string = privateKey.export({type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw'}) as string
            const num: number = bits / 8
            for (let index: number = 0; index < 120; index++) {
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
            const key: string = (crypto.generateKeyPairSync as (type: string, options: object) => crypto.KeyPairKeyObjectResult)(type, options).privateKey.export({type: 'pkcs8', format: 'pem'}) as string
            cases.push({key: key, padding: P, ciphertext: '00'.repeat(16)}, {key: key, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, ciphertext: '00'.repeat(128)})
        }
        const run: (crypto: unknown, cases: Case[]) => Promise<string[]> = new Function(`return ${EVALUATOR}`)()
        const expected: string[] = await run(crypto, cases)
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {source: EVALUATOR, scenarios: cases, keys: undefined}})
        const [actual] = await once(worker, 'message') as [string[]]
        await worker.terminate()
        const differences: string[] = cases.flatMap((item: Case, index: number): string[] => expected[index] === actual[index] ? [] : [`${JSON.stringify({...item, key: item.key.slice(0, 40)})}\n  expected ${expected[index].slice(0, 200)}\n  actual   ${actual[index].slice(0, 200)}`])
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        //Each kind compared: messages, synthetic messages (of ciphertexts changed), errors
        assert.ok(expected.filter((outcome: string): boolean => outcome.startsWith('value:')).length > 250, 'messages compared')
        assert.ok(expected.filter((outcome: string): boolean => outcome.includes('DATA_GREATER_THAN_MOD_LEN') || outcome.includes('DATA_TOO_LARGE_FOR_MODULUS')).length > 20, 'errors compared')
    })
})
