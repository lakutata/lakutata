import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {patchHashes, type PatchedHashCrypto} from '../lib/HashPatch.js'
import * as hashes from '../lib/hashes/Hashes.js'
import {jsDigest} from '../lib/hashes/HashTable.js'
import {sm3} from '../lib/hashes/Sm3.js'
import {HASH_EVALUATOR, type HashScenario, hashScenarios} from './support/HashScenarios.js'

type AnyFunction = (...args: any[]) => any

/**
 * Whether crypto.hash() takes its options as an object, as Node.js 24 does (Node.js 22 takes an encoding only, and
 * names another value so)
 */
const HASH_OPTIONS: boolean = ((): boolean => {
    try {
        (crypto as unknown as { hash: AnyFunction }).hash('sha256', '', {outputEncoding: 'hex'})
        return true
    } catch {
        return false
    }
})()

describe('the digests implemented in JavaScript', (): void => {

    it('give the hashes of SM3 of GB/T 32905-2016, and those of Node.js', (): void => {
        assert.strictEqual(Buffer.from(sm3(Buffer.from('abc'))).toString('hex'), '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0')
        assert.strictEqual(Buffer.from(sm3(Buffer.from('abcd'.repeat(16)))).toString('hex'), 'debe9ff92275b8a138604889c18e5a4d6fdb70e5387e5765293dcba39c0c5732')
        for (let length: number = 0; length < 300; length++) {
            const data: Buffer = crypto.randomBytes(length)
            assert.strictEqual(Buffer.from(sm3(data)).toString('hex'), crypto.createHash('sm3').update(data).digest('hex'), `${length}`)
        }
    })

    //The patch given a node:crypto whose runtime lacks SM3: the methods of the Hash and Hmac objects of Node.js are
    //patched in the process of this file, which runs alone
    it('are the Hash and Hmac objects of Node.js, with its errors, on seeded scenarios', async (): Promise<void> => {
        const scenarios: HashScenario[] = hashScenarios(20261226, 3000).filter((scenario: HashScenario): boolean => HASH_OPTIONS || scenario.make !== 'hash' || scenario.options === undefined || typeof scenario.options === 'string')
        const run: (crypto: unknown, scenarios: HashScenario[]) => Promise<string[][]> = new Function(`return ${HASH_EVALUATOR}`)()
        const expected: string[][] = await run(crypto, scenarios)
        const lacking = {
            createHash: crypto.createHash, createHmac: crypto.createHmac, hash: (crypto as unknown as { hash: AnyFunction }).hash, Hash: crypto.Hash, Hmac: crypto.Hmac,
            //As Bun lists them: without SM3, nor the digests it creates without listing them
            getHashes: (): string[] => crypto.getHashes().filter((name: string): boolean => !jsDigest(name) && !['blake2s256', 'shake128', 'shake256'].includes(name)),
            createSecretKey: crypto.createSecretKey, generateKeyPairSync: crypto.generateKeyPairSync,
            pbkdf2: crypto.pbkdf2, pbkdf2Sync: crypto.pbkdf2Sync, hkdf: crypto.hkdf, hkdfSync: crypto.hkdfSync
        }
        patchHashes(lacking as unknown as PatchedHashCrypto, (): typeof hashes => hashes)
        assert.deepStrictEqual(lacking.getHashes(), crypto.getHashes())
        const actual: string[][] = await run(lacking, scenarios)
        const differences: string[] = []
        scenarios.forEach((scenario: HashScenario, index: number): void => {
            if (JSON.stringify(expected[index]) !== JSON.stringify(actual[index])) differences.push(`${JSON.stringify(scenario).slice(0, 400)}\n  expected ${JSON.stringify(expected[index]).slice(0, 600)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 600)}`)
        })
        assert.deepStrictEqual(differences.slice(0, 10), [])
        //Each kind compared: errors and values
        const flat: string[] = expected.flat()
        assert.ok(flat.filter((entry: string): boolean => entry.startsWith('error:')).length > 500, 'errors compared')
        assert.ok(flat.filter((entry: string): boolean => entry.startsWith('buffer:') || entry.startsWith('string:')).length > 1000, 'values compared')

        //The updates after the end of a stream, last (the errors they leave in the queue of OpenSSL read by the later
        //errors of Node.js)
        const afterEnd = async (environment: typeof crypto | typeof lacking, hmac: boolean): Promise<string[]> => {
            const object = hmac ? environment.createHmac('sm3', 'key') : environment.createHash('sm3')
            object.on('data', (): void => undefined)
            object.write('streamed')
            object.end()
            await new Promise((resolve): void => void setImmediate(resolve))
            const outcomes: string[] = []
            for (const data of ['', Buffer.alloc(0), 'data']) {
                try {
                    outcomes.push(String(object.update(data) === object))
                } catch (error) {
                    outcomes.push((error as { code: string }).code)
                }
            }
            outcomes.push(hmac ? 'hmac' : (object as crypto.Hash).digest('hex'))
            return outcomes
        }
        //PBKDF2 and HKDF on SM3, synchronous and not, with invalid arguments
        let seed: number = 20261228
        const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
        const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)]
        const show = (value: unknown): string => value instanceof ArrayBuffer ? `ArrayBuffer ${Buffer.from(value).toString('hex')}` : Buffer.isBuffer(value) ? `Buffer ${value.toString('hex')}` : String(value)
        const failure = (error: unknown): string => `${(error as Error).constructor.name} ${(error as { code?: string }).code} ${(error as Error).message}`
        const call = async (environment: typeof crypto | typeof lacking, name: 'pbkdf2Sync' | 'pbkdf2' | 'hkdfSync' | 'hkdf', args: unknown[]): Promise<string> => {
            try {
                if (name.endsWith('Sync')) return show((environment[name] as AnyFunction)(...args))
                return await new Promise((resolve): void => (environment[name] as AnyFunction)(...args, (error: Error | null, key: unknown): void => resolve(error ? `callback ${failure(error)}` : show(key))))
            } catch (error) {
                return failure(error)
            }
        }
        //Derived to no bytes: an error from Node.js 22 (Node.js 18 gives no bytes, and limits the length of HKDF to its
        //largest buffer)
        const lengths: unknown[] = Number(process.versions.node.split('.')[0]) >= 22 ? [0] : []
        const hkdfOutOfRange: unknown[] = Number(process.versions.node.split('.')[0]) >= 22 ? [-1] : []
        for (let index: number = 0; index < 300; index++) {
            const digest: string = pick(['sm3', 'SM3', 'RSA-SM3', 'sm3WithRSAEncryption'])
            const bytes = (): unknown => pick<() => unknown>([() => crypto.randomBytes(Math.floor(random() * 80)), () => 'pässword', () => '', () => new Uint8Array(crypto.randomBytes(5)).buffer, () => 5, () => null])()
            if (random() < 0.5) {
                const name: 'pbkdf2Sync' | 'pbkdf2' = pick(['pbkdf2Sync', 'pbkdf2'])
                const args: unknown[] = [bytes(), bytes(), pick([1, 2, 100, 1000, 0, -1, 1.5, '10', 2 ** 31]), pick([...lengths, 1, 16, 32, 33, 64, 100, -1, 2.5, 'x']), digest]
                assert.strictEqual(await call(lacking, name, args), await call(crypto, name, args), `${name} ${JSON.stringify(args)}`)
            } else {
                const name: 'hkdfSync' | 'hkdf' = pick(['hkdfSync', 'hkdf'])
                //Not a private KeyObject: Node.js aborts (an assertion of its HKDFTraits) where the patch gives an error
                const key: unknown = pick<() => unknown>([() => crypto.randomBytes(Math.floor(random() * 64)), () => 'key', () => crypto.createSecretKey(crypto.randomBytes(16)), () => new Uint8Array(4).buffer, () => 5])()
                const args: unknown[] = [digest, key, bytes(), random() < 0.1 ? crypto.randomBytes(1025) : bytes(), pick([...lengths, ...hkdfOutOfRange, 1, 32, 33, 100, 8160, 8161, 1.5, 'x'])]
                assert.strictEqual(await call(lacking, name, args), await call(crypto, name, args), `${name} ${JSON.stringify(args)}`)
            }
        }

        //As Node.js 24 (Node.js 18 and 22 let a Hash take data after the end of its stream)
        if (Number(process.versions.node.split('.')[0]) >= 24) for (const hmac of [false, true]) assert.deepStrictEqual(await afterEnd(lacking, hmac), await afterEnd(crypto, hmac))
    })
})
