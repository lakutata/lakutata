import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {once} from 'node:events'
import {Worker} from 'node:worker_threads'
import {DSA_EVALUATOR, type DsaKeys, dsaKeys, type DsaScenario, dsaScenarios, normalizeDsaResults} from './support/DsaScenarios.js'
import {sameOutcome} from './support/Functional.js'

/**
 * Whether the OpenSSL of Node.js is the one the patch follows (3.5, of Node.js 24)
 */
const OPENSSL_FOLLOWED: boolean = Number(process.versions.node.split('.')[0]) >= 24

/**
 * The scenarios run on Node.js, then on the patches given a node:crypto which reads DSA keys and neither generates
 * them nor signs with them, in a thread of its own (support/LackingRuntime)
 */
describe('DSA', (): void => {

    it('generates keys, signs and checks signatures as Node.js does, on a runtime which only reads DSA keys', {skip: !OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows'}, async (): Promise<void> => {
        const keys: DsaKeys = dsaKeys(crypto)
        const scenarios: DsaScenario[] = dsaScenarios(20261226, 1500, keys, crypto)
        const run: (crypto: unknown, scenarios: DsaScenario[], keys: DsaKeys) => Promise<string[][]> = new Function(`return ${DSA_EVALUATOR}`)()
        const expected: string[][] = normalizeDsaResults(crypto, scenarios, keys, await run(crypto, scenarios, keys))
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {source: DSA_EVALUATOR, scenarios: scenarios, keys: keys}})
        const [results] = await once(worker, 'message') as [string[][]]
        await worker.terminate()
        const actual: string[][] = normalizeDsaResults(crypto, scenarios, keys, results)
        const differences: string[] = []
        scenarios.forEach((scenario: DsaScenario, index: number): void => {
            if (!sameOutcome(actual[index], expected[index])) differences.push(`${JSON.stringify({...scenario, signature: undefined})}\n  expected ${JSON.stringify(expected[index]).slice(0, 400)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 400)}`)
        })
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        //Each kind compared
        const flat: string[] = expected.flat()
        const count = (pattern: RegExp): number => flat.filter((entry: string): boolean => pattern.test(entry)).length
        assert.ok(count(/domain true signs true/) >= 15, 'generated keys checked')
        assert.ok(count(/^encoded .* dsa /) >= 6, 'encoded keys read')
        assert.ok(count(/^signature true/) > 250, 'signatures checked')
        assert.ok(count(/^verified:true/) > 80 && count(/^verified:false/) > 80, 'checks compared')
        //The refusals by their kind (not by the words of the errors): the operations which fail, the generations
        //refused
        assert.ok(count(/^(callback[: ])?error/) > 60, 'refusals compared')
        assert.ok(scenarios.filter((scenario: DsaScenario, index: number): boolean => (scenario as { op?: unknown }).op === 'generate' && expected[index].some((entry: string): boolean => /^(callback[: ])?error/.test(entry))).length >= 8, 'lengths refused')
        assert.ok(count(/^callback /) > 10, 'errors given to callbacks')
    })

    it('(contained, as compatCrypto patches a copy of node:crypto) generates keys, signs and checks signatures as Node.js does, on a runtime which only reads DSA keys', {skip: !OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows'}, async (): Promise<void> => {
        const keys: DsaKeys = dsaKeys(crypto)
        const scenarios: DsaScenario[] = (dsaScenarios(20261226, 1500, keys, crypto)).filter((scenario): boolean => scenario.form !== 'object')
        const run: (crypto: unknown, scenarios: DsaScenario[], keys: DsaKeys) => Promise<string[][]> = new Function(`return ${DSA_EVALUATOR}`)()
        const expected: string[][] = normalizeDsaResults(crypto, scenarios, keys, await run(crypto, scenarios, keys))
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {source: DSA_EVALUATOR, scenarios: scenarios, keys: keys, contained: true}})
        const [results] = await once(worker, 'message') as [string[][]]
        await worker.terminate()
        const actual: string[][] = normalizeDsaResults(crypto, scenarios, keys, results)
        const differences: string[] = []
        scenarios.forEach((scenario: DsaScenario, index: number): void => {
            if (!sameOutcome(actual[index], expected[index])) differences.push(`${JSON.stringify({...scenario, signature: undefined})}\n  expected ${JSON.stringify(expected[index]).slice(0, 400)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 400)}`)
        })
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        assert.ok(scenarios.length > 800, String(scenarios.length))
    })
})
