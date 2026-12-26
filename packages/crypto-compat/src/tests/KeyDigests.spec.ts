import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {once} from 'node:events'
import {Worker} from 'node:worker_threads'
import {KEY_DIGEST_EVALUATOR, type KeyDigestKeys, keyDigestKeys, type KeyDigestScenario, keyDigestScenarios, normalizeKeyDigestResults, prepareKeyDigestScenarios, REFUSED_DIGESTS} from './support/KeyDigestScenarios.js'

/**
 * Whether the OpenSSL of Node.js is the one the patch follows (3.5, of Node.js 24): the one of Node.js 18 and 22 (3.0)
 * refuses RSA on SM3
 */
const OPENSSL_FOLLOWED: boolean = Number(process.versions.node.split('.')[0]) >= 24

/**
 * The scenarios run on Node.js, then on the patches given a node:crypto lacking SM3 and SM4, in a thread of its own
 * (support/LackingRuntime)
 */
describe('the digests the runtime lacks, with keys', (): void => {

    it('sign, check and encrypt with OAEP as Node.js does: its keys and those of the package, on seeded scenarios', {skip: !OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows'}, async (): Promise<void> => {
        const keys: KeyDigestKeys = keyDigestKeys(crypto)
        const scenarios: KeyDigestScenario[] = prepareKeyDigestScenarios(crypto, keyDigestScenarios(20261226, 3000), keys)
        const run: (crypto: unknown, scenarios: KeyDigestScenario[], keys: KeyDigestKeys) => Promise<string[][]> = new Function(`return ${KEY_DIGEST_EVALUATOR}`)()
        const expected: string[][] = normalizeKeyDigestResults(crypto, scenarios, keys, await run(crypto, scenarios, keys))
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {evaluator: 'keyDigest', scenarios: scenarios, keys: keys}})
        const [results] = await once(worker, 'message') as [string[][]]
        await worker.terminate()
        const actual: string[][] = normalizeKeyDigestResults(crypto, scenarios, keys, results)
        const differences: string[] = []
        scenarios.forEach((scenario: KeyDigestScenario, index: number): void => {
            if (JSON.stringify(expected[index]) !== JSON.stringify(actual[index])) differences.push(`${JSON.stringify({...scenario, input: undefined}).slice(0, 500)}\n  expected ${JSON.stringify(expected[index]).slice(0, 600)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 600)}`)
        })
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        //Each kind compared: errors, signatures Node.js checks, checks, ciphertexts Node.js decrypts
        const flat: string[] = expected.flat()
        const count = (pattern: RegExp): number => flat.filter((entry: string): boolean => pattern.test(entry)).length
        assert.ok(count(/^(callback:)?error:/) > 600, 'errors compared')
        assert.ok(count(/^(callback:)?signature:\w+:true/) > 300, 'signatures compared')
        assert.ok(count(/^(callback:)?boolean:true/) > 100, 'valid signatures checked')
        assert.ok(count(/^(callback:)?boolean:false/) > 100, 'invalid signatures checked')
        assert.ok(count(/^ciphertext:decrypts/) > 60, 'ciphertexts compared')
        assert.ok(count(/^buffer:/) > 40, 'decryptions compared')
    })

    it('(contained, as compatCrypto patches a copy of node:crypto) sign, check and encrypt with OAEP as Node.js does: its keys and those of the package, on seeded scenarios', {skip: !OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows'}, async (): Promise<void> => {
        const keys: KeyDigestKeys = keyDigestKeys(crypto)
        const scenarios: KeyDigestScenario[] = (prepareKeyDigestScenarios(crypto, keyDigestScenarios(20261226, 3000), keys)).filter((scenario): boolean => scenario.make === 'oneShot' && scenario.form !== 'cryptoKey')
        const run: (crypto: unknown, scenarios: KeyDigestScenario[], keys: KeyDigestKeys) => Promise<string[][]> = new Function(`return ${KEY_DIGEST_EVALUATOR}`)()
        const expected: string[][] = normalizeKeyDigestResults(crypto, scenarios, keys, await run(crypto, scenarios, keys))
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {evaluator: 'keyDigest', scenarios: scenarios, keys: keys, contained: true}})
        const [results] = await once(worker, 'message') as [string[][]]
        await worker.terminate()
        const actual: string[][] = normalizeKeyDigestResults(crypto, scenarios, keys, results)
        const differences: string[] = []
        scenarios.forEach((scenario: KeyDigestScenario, index: number): void => {
            if (JSON.stringify(expected[index]) !== JSON.stringify(actual[index])) differences.push(`${JSON.stringify({...scenario, input: undefined}).slice(0, 500)}\n  expected ${JSON.stringify(expected[index]).slice(0, 600)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 600)}`)
        })
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        assert.ok(scenarios.length > 600, String(scenarios.length))
    })

    for (const contained of [false, true]) {
        it(`${contained ? '(contained) ' : ''}sign, check and encrypt with OAEP as Node.js does on the digests a runtime refuses for a type of key or by their object identifiers, on seeded scenarios`, {skip: !OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows'}, async (): Promise<void> => {
            const keys: KeyDigestKeys = keyDigestKeys(crypto)
            const scenarios: KeyDigestScenario[] = prepareKeyDigestScenarios(crypto, keyDigestScenarios(20261227, 3000, true, REFUSED_DIGESTS), keys).filter((scenario): boolean => !contained || (scenario.make === 'oneShot' && scenario.form !== 'cryptoKey'))
            const run: (crypto: unknown, scenarios: KeyDigestScenario[], keys: KeyDigestKeys) => Promise<string[][]> = new Function(`return ${KEY_DIGEST_EVALUATOR}`)()
            const expected: string[][] = normalizeKeyDigestResults(crypto, scenarios, keys, await run(crypto, scenarios, keys))
            const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {evaluator: 'keyDigest', scenarios: scenarios, keys: keys, contained: contained, profile: 'signatures'}})
            const [results] = await once(worker, 'message') as [string[][]]
            await worker.terminate()
            const actual: string[][] = normalizeKeyDigestResults(crypto, scenarios, keys, results)
            const differences: string[] = []
            scenarios.forEach((scenario: KeyDigestScenario, index: number): void => {
                if (JSON.stringify(expected[index]) !== JSON.stringify(actual[index])) differences.push(`${JSON.stringify({...scenario, input: undefined}).slice(0, 500)}\n  expected ${JSON.stringify(expected[index]).slice(0, 600)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 600)}`)
            })
            assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
            const flat: string[] = expected.flat()
            assert.ok(flat.filter((entry: string): boolean => /^(callback:)?signature:\w+:true/.test(entry)).length > (contained ? 100 : 300), 'signatures compared')
        })
    }
})
