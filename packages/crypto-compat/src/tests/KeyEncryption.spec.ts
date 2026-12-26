import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {once} from 'node:events'
import {Worker} from 'node:worker_threads'
import {encryptPkcs8, type KeyEncryptionNatives, privateKeyInfoError} from '../lib/keys/KeyEncryption.js'
import {KEY_ENCRYPTION_EVALUATOR, type KeyEncryptionKeys, keyEncryptionKeys, type KeyEncryptionScenario, keyEncryptionScenarios, normalizeKeyEncryptionResults, prepareKeyEncryptionScenarios} from './support/KeyEncryptionScenarios.js'
import {sameOutcome} from './support/Functional.js'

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
        const scenarios: KeyEncryptionScenario[] = prepareKeyEncryptionScenarios(crypto, keyEncryptionScenarios(20261226, 3000), keys)
        const run: (crypto: unknown, scenarios: KeyEncryptionScenario[], keys: KeyEncryptionKeys) => Promise<string[][]> = new Function(`return ${KEY_ENCRYPTION_EVALUATOR}`)()
        const expected: string[][] = normalizeKeyEncryptionResults(crypto, scenarios, keys, await run(crypto, scenarios, keys))
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {evaluator: 'keyEncryption', scenarios: scenarios, keys: keys}})
        const [results] = await once(worker, 'message') as [string[][]]
        await worker.terminate()
        const actual: string[][] = normalizeKeyEncryptionResults(crypto, scenarios, keys, results)
        const differences: string[] = []
        scenarios.forEach((scenario: KeyEncryptionScenario, index: number): void => {
            if (!sameOutcome(actual[index], expected[index])) differences.push(`${JSON.stringify({...scenario, input: undefined, ciphertext: undefined}).slice(0, 400)}\n  expected ${JSON.stringify(expected[index]).slice(0, 500)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 500)}`)
        })
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        //Each kind compared: the exports and the generations Node.js decrypts, the keys read, the errors
        const flat: string[] = expected.flat()
        const count = (pattern: RegExp): number => flat.filter((entry: string): boolean => pattern.test(entry)).length
        //SM4 by its numeric identifiers (the legacy encryption, by its DEK-Info) or its object identifiers (PBES2)
        assert.ok(count(/^encrypted .* 113[3-9] iv .*the key$|^encrypted .*1\.2\.156\.10197\.1\.104.*the key$/) > 250, 'SM4 encryptions compared')
        assert.ok(count(/^encrypted .*: \S+ the key$/) > 400, 'encryptions compared')
        assert.ok(count(/^der:|^text:|^signature true/) > 150, 'keys read compared')
        //The reads with a wrong passphrase which fail, by their scenarios (not by the words of the errors)
        assert.ok(scenarios.filter((scenario: KeyEncryptionScenario, index: number): boolean => (scenario as { passphrase?: unknown }).passphrase === 'wrong' && expected[index].some((entry: string): boolean => entry.startsWith('error'))).length > 200, 'wrong passphrases compared')
        assert.ok(count(/error:/) > 300, 'errors compared')
    })

    it('(contained, as compatCrypto patches a copy of node:crypto) exports, generates and reads encrypted keys as Node.js does, SM4 among the ciphers: the keys of the runtime and those of the package, on seeded scenarios', {skip: !OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows'}, async (): Promise<void> => {
        const keys: KeyEncryptionKeys = keyEncryptionKeys(crypto)
        const scenarios: KeyEncryptionScenario[] = (prepareKeyEncryptionScenarios(crypto, keyEncryptionScenarios(20261226, 3000), keys)).filter((scenario): boolean => scenario.use !== 'Sign')
        const run: (crypto: unknown, scenarios: KeyEncryptionScenario[], keys: KeyEncryptionKeys) => Promise<string[][]> = new Function(`return ${KEY_ENCRYPTION_EVALUATOR}`)()
        const expected: string[][] = normalizeKeyEncryptionResults(crypto, scenarios, keys, await run(crypto, scenarios, keys))
        const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {evaluator: 'keyEncryption', scenarios: scenarios, keys: keys, contained: true}})
        const [results] = await once(worker, 'message') as [string[][]]
        await worker.terminate()
        const actual: string[][] = normalizeKeyEncryptionResults(crypto, scenarios, keys, results)
        const differences: string[] = []
        scenarios.forEach((scenario: KeyEncryptionScenario, index: number): void => {
            if (!sameOutcome(actual[index], expected[index])) differences.push(`${JSON.stringify({...scenario, input: undefined, ciphertext: undefined}).slice(0, 400)}\n  expected ${JSON.stringify(expected[index]).slice(0, 500)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 500)}`)
        })
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        assert.ok(scenarios.length > 2000, String(scenarios.length))
    })

    //The bytes a wrong passphrase decrypts into, which the runtime would read with its own errors: random ones, keys
    //changed, and structures of DER cut short, each encrypted with PBES2 and read by Node.js
    it('fail where OpenSSL fails on the bytes a wrong passphrase decrypts into', {skip: !OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows'}, (): void => {
        let seed: number = 20261226
        const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
        const int = (limit: number): number => Math.floor(random() * limit)
        const bytes = (length: number): Buffer => Buffer.from(Array.from({length: length}, (): number => int(256)))
        const valid: Buffer[] = [crypto.generateKeyPairSync('ed25519'), crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'}), crypto.generateKeyPairSync('rsa', {modulusLength: 512})].map((pair: crypto.KeyPairKeyObjectResult): Buffer => pair.privateKey.export({type: 'pkcs8', format: 'der'}))
        const pieces: number[] = [0x30, 0x02, 0x04, 0x05, 0x06, 0x00, 0x80, 0x81, 0x82, 0x01, 0x2a, 0x24, 0x22, 0x23, 0x03, 0x17, 0x18, 0x1e, 0x1c, 0xa0, 0xa1, 0x10, 0x31, 0x1f, 0xff]
        const candidate = (): Buffer => {
            const kind: number = random()
            if (kind < 0.3) return bytes(int(40))
            //A key with fields after its own (its attributes [0], its public key [1], others)
            if (kind < 0.45) {
                const key: Buffer = valid[int(valid.length)]
                const header: number = key[1] & 0x80 ? 2 + (key[1] & 0x7f) : 2
                const tail: Buffer = Buffer.concat([Buffer.from([pieces[int(pieces.length)], random() < 0.5 ? int(4) : int(256)]), bytes(int(6))])
                const content: Buffer = Buffer.concat([key.subarray(header), random() < 0.5 ? tail : Buffer.from([0xa1, 1 + int(3), int(9), int(256), int(256)].slice(0, 2 + int(3)))])
                const length: Buffer = content.length < 0x80 ? Buffer.from([content.length]) : content.length < 0x100 ? Buffer.from([0x81, content.length]) : Buffer.from([0x82, content.length >> 8, content.length & 0xff])
                return Buffer.concat([Buffer.from([0x30]), length, content])
            }
            if (kind < 0.7) {
                const changed: Buffer = Buffer.from(valid[int(valid.length)])
                for (let count: number = 1 + int(3); count > 0; count--) {
                    const at: number = int(Math.min(changed.length, 24))
                    const how: number = random()
                    changed[at] = how < 0.5 ? int(256) : how < 0.75 ? pieces[int(pieces.length)] : changed[at] ^ (1 << int(8))
                }
                return random() < 0.2 ? changed.subarray(0, int(changed.length)) : changed
            }
            return Buffer.concat([Buffer.from(Array.from({length: 2 + int(10)}, (): number => random() < 0.7 ? pieces[int(pieces.length)] : int(256))), bytes(int(8))])
        }
        const failure = (call: () => unknown): string | undefined => {
            try {
                call()
                return undefined
            } catch (error) {
                return `${(error as { code?: string }).code} ${(error as Error).message}`
            }
        }
        const counts: Record<string, number> = {}
        for (let index: number = 0; index < 3000; index++) {
            const plain: Buffer = candidate()
            const der: Uint8Array = encryptPkcs8(crypto as unknown as KeyEncryptionNatives, plain, 'aes-128-cbc', Buffer.from('pw'))
            const theirs: string | undefined = failure((): unknown => crypto.createPrivateKey({key: Buffer.from(der), format: 'der', type: 'pkcs8', passphrase: 'pw'}))
            const ours: Error | undefined = privateKeyInfoError(plain)
            //An error where the ASN.1 decoder of OpenSSL fails; else none (the bytes are of the structure, the runtime reads
            //the key)
            const expected: string | undefined = theirs?.startsWith('ERR_OSSL_ASN1_') ? theirs : undefined
            assert.strictEqual(ours !== undefined, expected !== undefined, `${plain.toString('hex')}: ${theirs} / ${ours?.message}`)
            const name: string = expected?.split(' ')[0] ?? 'structure'
            counts[name] = (counts[name] ?? 0) + 1
        }
        assert.ok(Object.keys(counts).length >= 12, JSON.stringify(counts))
    })
})
