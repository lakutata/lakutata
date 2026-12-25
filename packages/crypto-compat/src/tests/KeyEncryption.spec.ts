import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {once} from 'node:events'
import {Worker} from 'node:worker_threads'
import {KEY_ENCRYPTION_EVALUATOR, type KeyEncryptionKeys, keyEncryptionKeys, type KeyEncryptionScenario, keyEncryptionScenarios, normalizeKeyEncryptionResults, prepareKeyEncryptionScenarios} from './support/KeyEncryptionScenarios.js'

/**
 * Whether the OpenSSL of Node.js is the one the patch follows (3.5, of Node.js 24)
 */
const OPENSSL_FOLLOWED: boolean = Number(process.versions.node.split('.')[0]) >= 24

/**
 * The scenarios run on Node.js, then on the patches given a node:crypto lacking SM3 and SM4, in a thread of its own
 * (support/LackingRuntime)
 */
describe('the encryption of the keys', (): void => {

    it('exports, generates and reads encrypted keys as Node.js does, SM4 among the ciphers: the keys of the runtime and those of the package, on seeded scenarios', {skip: !OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows'}, async (): Promise<void> => {
        const keys: KeyEncryptionKeys = keyEncryptionKeys(crypto)
        const scenarios: KeyEncryptionScenario[] = prepareKeyEncryptionScenarios(crypto, keyEncryptionScenarios(20261226, 1500), keys)
        const run: (crypto: unknown, scenarios: KeyEncryptionScenario[], keys: KeyEncryptionKeys) => Promise<string[][]> = new Function(`return ${KEY_ENCRYPTION_EVALUATOR}`)()
        const expected: string[][] = normalizeKeyEncryptionResults(crypto, scenarios, keys, await run(crypto, scenarios, keys))
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {evaluator: 'keyEncryption', scenarios: scenarios, keys: keys}})
        const [results] = await once(worker, 'message') as [string[][]]
        await worker.terminate()
        const actual: string[][] = normalizeKeyEncryptionResults(crypto, scenarios, keys, results)
        const differences: string[] = []
        scenarios.forEach((scenario: KeyEncryptionScenario, index: number): void => {
            if (JSON.stringify(expected[index]) !== JSON.stringify(actual[index])) differences.push(`${JSON.stringify({...scenario, input: undefined, ciphertext: undefined}).slice(0, 400)}\n  expected ${JSON.stringify(expected[index]).slice(0, 500)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 500)}`)
        })
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        //Each kind compared: the exports and the generations Node.js decrypts, the keys read, the errors
        const flat: string[] = expected.flat()
        const count = (pattern: RegExp): number => flat.filter((entry: string): boolean => pattern.test(entry)).length
        assert.ok(count(/^encrypted .*SM4.*the key$|^encrypted .*1\.2\.156\.10197\.1\.104.*the key$/) > 250, 'SM4 encryptions compared')
        assert.ok(count(/^encrypted .*: \S+ the key$/) > 400, 'encryptions compared')
        assert.ok(count(/^der:|^text:|^signature true/) > 150, 'keys read compared')
        assert.ok(count(/error:.*BAD_DECRYPT|error:.*ASN1|error:.*DECODER/) > 200, 'wrong passphrases compared')
        assert.ok(count(/error:/) > 300, 'errors compared')
    })
})
