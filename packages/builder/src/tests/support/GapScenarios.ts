/**
 * The ciphers and the keys @lakutata/crypto-compat gives the executables besides the Chinese algorithms, in an
 * executable compiled by the builder, against Node.js: the seeded scenarios of its tests (the ciphers of the package Bun
 * lacks: AES-OCB, AES-XTS, AES in CFB, ARIA, Camellia, ChaCha20-Poly1305, AES-CCM and the key wraps, under their names
 * and object identifiers; the encryption of the keys with every cipher; DSA; the decryption of PKCS #1 v1.5) and a
 * worker started from a string of code (the ciphers, DSA, PKCS #1 v1.5 and AES-OCB in crypto.subtle). The results are
 * compared as the tests of the package compare them (functionally), the differences of the runtime named as in
 * SmScenarios.
 */
import crypto from 'node:crypto'
import {createRequire} from 'node:module'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {inputDifference, runtimeDifferences} from './SmScenarios.js'

type AnyFunction = (...args: any[]) => any

/**
 * A comparison: the scenarios, what Node.js gives for them, the sources of the program which runs them
 */
export interface GapComparison {
    program: string
    inputModule: string
    compare(actual: Record<string, unknown>): { differences: string[], runtime: Record<string, number>, samples: Record<string, string>, compared: Record<string, number> }
}

/**
 * The ciphers of the package Bun has natively, compared by the other tests
 */
const NATIVE: ReadonlySet<string> = new Set(['aes-128-cfb', 'aes-256-cfb'])

/**
 * A module of the tests of @lakutata/crypto-compat (its dist, built with it)
 * @param name
 */
async function support(name: string): Promise<Record<string, any>> {
    const root: string = path.dirname(createRequire(import.meta.url).resolve('@lakutata/crypto-compat/package.json'))
    return import(pathToFileURL(path.join(root, 'dist', 'esm', 'tests', 'support', name)).href)
}

/**
 * The worker of the program: its results in the thread of a worker started from a string of code
 */
const WORKER: string = `async (input) => {
    const crypto = require('node:crypto')
    const key = Buffer.from(Array.from({length: 64}, (_, index) => index * 5 + 1))
    const seal = (name, keyLength, ivLength, options, tagged) => {
        const cipher = crypto.createCipheriv(name, key.subarray(0, keyLength), Buffer.alloc(ivLength, 3), options)
        const sealed = Buffer.concat([cipher.update('a message of a worker'), cipher.final()]).toString('hex')
        return tagged ? sealed + ':' + cipher.getAuthTag().toString('hex') : sealed
    }
    const pair = crypto.generateKeyPairSync('dsa', {modulusLength: 1024, divisorLength: 160})
    const subtle = crypto.webcrypto.subtle
    const ocbKey = await subtle.importKey('raw-secret', key.subarray(0, 32), 'AES-OCB', false, ['encrypt'])
    return {
        listed: ['aes-128-ocb', 'aes-256-xts', 'aria-256-gcm', 'camellia-128-cbc', 'aes-128-cfb8'].map((name) => crypto.getCiphers().includes(name)),
        ocb: seal('aes-256-ocb', 32, 12, {authTagLength: 16}, true),
        xts: seal('aes-128-xts', 32, 16),
        ariaGcm: seal('aria-128-gcm', 16, 12, undefined, true),
        camellia: seal('camellia-256-cbc', 32, 16),
        identifier: seal('2.16.840.1.101.3.4.1.7', 16, 12, {authTagLength: 16}, true),
        dsa: [crypto.verify('sha256', Buffer.from('signed'), pair.publicKey, crypto.sign('sha256', Buffer.from('signed'), pair.privateKey)), crypto.verify('sha256', Buffer.from('signed'), input.dsaPublic, Buffer.from(input.dsaSignature, 'hex'))],
        pkcs1: crypto.privateDecrypt({key: input.rsa, padding: crypto.constants.RSA_PKCS1_PADDING}, Buffer.from(input.rsaCiphertext, 'hex')).toString(),
        subtle: Buffer.from(await subtle.encrypt({name: 'AES-OCB', iv: Buffer.alloc(12, 9), tagLength: 128}, ocbKey, Buffer.from('a message of a worker'))).toString('hex')
    }
}`

/**
 * The comparison of a seed: the scenarios made, Node.js run on them
 * @param seed
 */
export async function gapComparison(seed: number): Promise<GapComparison> {
    const ciphers = await support('CipherScenarios.js')
    const hashes = await support('HashScenarios.js')
    const encryption = await support('KeyEncryptionScenarios.js')
    const dsa = await support('DsaScenarios.js')
    const rsa = await support('RsaDecryptionScenarios.js')
    const digests = await support('KeyDigestScenarios.js')
    const functional = await support('Functional.js') as { sameOutcome(actual: unknown, expected: unknown): boolean }
    const reference = await support('Reference.js')
    const evaluate = (source: string): AnyFunction => new Function(`return ${source}`)()
    const encryptionKeys = encryption.keyEncryptionKeys(crypto)
    const dsaKeys = dsa.dsaKeys(crypto)
    const dsaPair = crypto.generateKeyPairSync('dsa', {modulusLength: 2048, divisorLength: 256})
    const rsaPair = crypto.generateKeyPairSync('rsa', {modulusLength: 2048})
    const digestKeys = digests.keyDigestKeys(crypto)
    const input = {
        //The ciphers Bun lacks; SM4 is compared by the test of the Chinese algorithms
        ciphers: [...ciphers.seededScenarios(seed, 6000)].filter((scenario: { algorithm: string }): boolean => !/sm4|1\.2\.156\.10197/i.test(scenario.algorithm) && !NATIVE.has(crypto.getCipherInfo(scenario.algorithm)?.name ?? '')),
        //The digests other than SM3 (SHA-3, SHAKE, BLAKE2, under their names and object identifiers)
        hashes: hashes.hashScenarios(seed, 3000).filter((scenario: { algorithm: unknown }): boolean => !/sm3|1\.2\.156\.10197/i.test(String(scenario.algorithm))),
        encryption: {scenarios: encryption.prepareKeyEncryptionScenarios(crypto, encryption.keyEncryptionScenarios(seed, 1500), encryptionKeys), keys: encryptionKeys},
        dsa: {scenarios: dsa.dsaScenarios(seed, 500, dsaKeys, crypto), keys: dsaKeys},
        rsa: rsa.rsaDecryptionCases(crypto, seed, 40),
        //The signatures and OAEP on the digests Bun refuses for a type of key, by their object identifiers too
        signatures: {scenarios: digests.prepareKeyDigestScenarios(crypto, digests.keyDigestScenarios(seed, 2000, true, digests.REFUSED_DIGESTS), digestKeys), keys: digestKeys},
        worker: {
            dsaPublic: dsaPair.publicKey.export({type: 'spki', format: 'pem'}),
            dsaSignature: crypto.sign('sha256', Buffer.from('signed'), dsaPair.privateKey).toString('hex'),
            rsa: rsaPair.privateKey.export({type: 'pkcs8', format: 'pem'}),
            rsaCiphertext: crypto.publicEncrypt({key: rsaPair.publicKey, padding: crypto.constants.RSA_PKCS1_PADDING}, Buffer.from('decrypted in a worker')).toString('hex')
        }
    }
    const normalized = (results: Record<string, unknown>): Record<string, unknown> => ({
        ...results,
        ciphers: results.ciphers,
        encryption: encryption.normalizeKeyEncryptionResults(crypto, input.encryption.scenarios, encryptionKeys, results.encryption),
        dsa: dsa.normalizeDsaResults(crypto, input.dsa.scenarios, dsaKeys, results.dsa),
        rsa: (results.rsa as string[]).map((outcome: string): string[] => [outcome]),
        signatures: digests.normalizeKeyDigestResults(crypto, input.signatures.scenarios, digestKeys, results.signatures)
    })
    const expected: Record<string, unknown> = normalized({
        ciphers: input.ciphers.map((scenario: unknown): string[] => ciphers.run(crypto, scenario)),
        hashes: await evaluate(hashes.HASH_EVALUATOR)(crypto, input.hashes),
        encryption: await evaluate(encryption.KEY_ENCRYPTION_EVALUATOR)(crypto, input.encryption.scenarios, encryptionKeys),
        dsa: await evaluate(dsa.DSA_EVALUATOR)(crypto, input.dsa.scenarios, dsaKeys),
        rsa: await evaluate(rsa.RSA_DECRYPTION_EVALUATOR)(crypto, input.rsa),
        signatures: await evaluate(digests.KEY_DIGEST_EVALUATOR)(crypto, input.signatures.scenarios, digestKeys),
        worker: await new Function('require', `return ${WORKER}`)(createRequire(import.meta.url))(input.worker)
    })
    const program: string = `const crypto = require('node:crypto')
const {Worker} = require('node:worker_threads')
const input = require('./input.js')
${ciphers.outcome.toString()}
${ciphers.run.toString()}
const hashes = ${hashes.HASH_EVALUATOR}
const encryption = ${encryption.KEY_ENCRYPTION_EVALUATOR}
const dsa = ${dsa.DSA_EVALUATOR}
const rsa = ${rsa.RSA_DECRYPTION_EVALUATOR}
const signatures = ${digests.KEY_DIGEST_EVALUATOR}
const work = ${WORKER}
;(async () => {
    const results = {
        ciphers: input.ciphers.map((scenario) => run(crypto, scenario)),
        hashes: await hashes(crypto, input.hashes),
        encryption: await encryption(crypto, input.encryption.scenarios, input.encryption.keys),
        dsa: await dsa(crypto, input.dsa.scenarios, input.dsa.keys),
        rsa: await rsa(crypto, input.rsa),
        signatures: await signatures(crypto, input.signatures.scenarios, input.signatures.keys),
        worker: await new Promise((resolve, reject) => {
            const worker = new Worker("const {parentPort, workerData} = require('node:worker_threads'); (" + work.toString() + ")(workerData).then((results) => parentPort.postMessage(results))", {eval: true, workerData: input.worker})
            worker.once('message', resolve)
            worker.once('error', reject)
        })
    }
    //Exits once the results are written: a pipe takes them by parts
    process.stdout.write('RESULTS ' + JSON.stringify(results) + '\\n', () => process.exit(0))
})()
`
    //The scenarios hold Buffers and undefined members: written as marks, restored once read
    const marked: string = JSON.stringify(input, (_key: string, value: unknown): unknown => value === undefined ? {$undefined: true} : value)
    const inputModule: string = `const restore = (value) => {
    if (value === null || typeof value !== 'object') return value
    if (value.$undefined === true) return undefined
    if (value.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data)
    for (const key of Object.keys(value)) value[key] = restore(value[key])
    return value
}
module.exports = restore(JSON.parse(${JSON.stringify(marked)}))
`
    return {
        program: program,
        inputModule: inputModule,
        compare: (actual: Record<string, unknown>): { differences: string[], runtime: Record<string, number>, samples: Record<string, string>, compared: Record<string, number> } => {
            const differences: string[] = []
            const runtime: Record<string, number> = {}
            const samples: Record<string, string> = {}
            const compared: Record<string, number> = {}
            const ours: Record<string, unknown> = normalized(actual)
            for (const kind of ['ciphers', 'hashes', 'encryption', 'dsa', 'rsa', 'signatures'] as const) {
                const theirs: string[][] = expected[kind] as string[][], mine: string[][] = ours[kind] as string[][]
                const scenarios: unknown[] = kind === 'encryption' || kind === 'dsa' || kind === 'signatures' ? input[kind].scenarios : input[kind]
                compared[kind] = theirs.length
                //The signatures made and checked, not their errors alone
                if (kind === 'signatures') compared.validSignatures = theirs.flat().filter((entry: string): boolean => /^(callback:)?signature:\w+:true/.test(entry)).length
                if (mine.length !== theirs.length) differences.push(`${kind}: ${mine.length} results for ${theirs.length} scenarios`)
                theirs.forEach((outcomes: string[], index: number): void => {
                    const given: string[] = mine[index] ?? []
                    //Bun's crypto.hash() taking an input Node.js refuses: the whole scenario (it goes on where Node.js
                    //stops); a behaviour of Node.js 24.24 the Node.js of the tests lacks, or one the package does not
                    //follow yet: left out, counted; a difference of the runtime by the input of the scenario: named
                    const behaviour: string | undefined = kind === 'ciphers' ? reference.cipherBehaviour(scenarios[index]) : kind === 'encryption' ? reference.keyCipherBehaviour(scenarios[index]) : undefined
                    const bunHash: boolean = kind === 'hashes' && !functional.sameOutcome(given, outcomes) && /ERR_INVALID_ARG_TYPE The "input" argument must be/.test(outcomes[0] ?? '') && !/^error/.test(given[0] ?? '')
                    const differs: string | undefined = functional.sameOutcome(given, outcomes) ? undefined : inputDifference(kind, scenarios[index])
                    const names: string[] | undefined = behaviour ? [`left out: ${behaviour}`] : bunHash ? ['Bun hash arguments'] : differs ? [differs] : runtimeDifferences(functional, outcomes, given)
                    if (names) {
                        for (const name of names) {
                            runtime[name] = (runtime[name] ?? 0) + 1
                            samples[name] ??= `${kind} ${JSON.stringify(scenarios[index]).slice(0, 300)}: ${JSON.stringify(outcomes).slice(0, 200)} / ${JSON.stringify(given).slice(0, 200)}`
                        }
                        return
                    }
                    differences.push(`${kind} ${JSON.stringify(scenarios[index]).slice(0, 300)}\n  expected ${JSON.stringify(outcomes).slice(0, 400)}\n  actual   ${JSON.stringify(given).slice(0, 400)}`)
                })
            }
            if (JSON.stringify(ours.worker) !== JSON.stringify(expected.worker)) differences.push(`worker: expected ${JSON.stringify(expected.worker)}\n  actual ${JSON.stringify(ours.worker)}`)
            return {differences: differences, runtime: runtime, samples: samples, compared: compared}
        }
    }
}
