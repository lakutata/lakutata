import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {once} from 'node:events'
import {Worker} from 'node:worker_threads'
import {RSA_DECRYPTION_EVALUATOR, rsaDecryptionCases, type RsaDecryptionCase} from './support/RsaDecryptionScenarios.js'

/**
 * Whether Node.js decrypts PKCS #1 v1.5 with the implicit rejection the patch follows (OpenSSL 3.2 and later)
 */
const IMPLICIT_REJECTION: boolean = Number(process.versions.node.split('.')[0]) >= 24

/**
 * The decryptions of PKCS #1 v1.5 run on Node.js, then on the patches given a node:crypto which refuses them, as Bun
 * does, in a thread of its own (support/LackingRuntime)
 */
describe('the decryption of RSAES-PKCS1-v1_5', (): void => {

    it('gives the messages of Node.js, the synthetic ones of its implicit rejection among them, and its errors', {skip: !IMPLICIT_REJECTION && 'the implicit rejection of OpenSSL 3.2, of Node.js 24'}, async (): Promise<void> => {
        const cases: RsaDecryptionCase[] = rsaDecryptionCases(crypto, 20261226, 120)
        const run: (crypto: unknown, cases: RsaDecryptionCase[]) => Promise<string[]> = new Function(`return ${RSA_DECRYPTION_EVALUATOR}`)()
        const expected: string[] = await run(crypto, cases)
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {source: RSA_DECRYPTION_EVALUATOR, scenarios: cases, keys: undefined}})
        const [actual] = await once(worker, 'message') as [string[]]
        await worker.terminate()
        const differences: string[] = cases.flatMap((item: RsaDecryptionCase, index: number): string[] => expected[index] === actual[index] ? [] : [`${JSON.stringify({...item, key: item.key.slice(0, 40)})}\n  expected ${expected[index].slice(0, 200)}\n  actual   ${actual[index].slice(0, 200)}`])
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        //Each kind compared: messages, synthetic messages (of ciphertexts changed), errors
        assert.ok(expected.filter((outcome: string): boolean => outcome.startsWith('value:')).length > 250, 'messages compared')
        assert.ok(expected.filter((outcome: string): boolean => outcome.includes('DATA_GREATER_THAN_MOD_LEN') || outcome.includes('DATA_TOO_LARGE_FOR_MODULUS')).length > 20, 'errors compared')
    })

    it('(contained, as compatCrypto patches a copy of node:crypto) gives the messages of Node.js, the synthetic ones of its implicit rejection among them, and its errors', {skip: !IMPLICIT_REJECTION && 'the implicit rejection of OpenSSL 3.2, of Node.js 24'}, async (): Promise<void> => {
        const cases: RsaDecryptionCase[] = rsaDecryptionCases(crypto, 20261226, 120)
        const run: (crypto: unknown, cases: RsaDecryptionCase[]) => Promise<string[]> = new Function(`return ${RSA_DECRYPTION_EVALUATOR}`)()
        const expected: string[] = await run(crypto, cases)
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {source: RSA_DECRYPTION_EVALUATOR, scenarios: cases, keys: undefined, contained: true}})
        const [actual] = await once(worker, 'message') as [string[]]
        await worker.terminate()
        const differences: string[] = cases.flatMap((item: RsaDecryptionCase, index: number): string[] => expected[index] === actual[index] ? [] : [`${JSON.stringify({...item, key: item.key.slice(0, 40)})}\n  expected ${expected[index].slice(0, 200)}\n  actual   ${actual[index].slice(0, 200)}`])
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        assert.ok(cases.length > 300, String(cases.length))
        assert.ok(expected.filter((outcome: string): boolean => outcome.startsWith('value:')).length > 250, 'messages compared')
        assert.ok(expected.filter((outcome: string): boolean => outcome.includes('DATA_GREATER_THAN_MOD_LEN') || outcome.includes('DATA_TOO_LARGE_FOR_MODULUS')).length > 20, 'errors compared')
    })
})
