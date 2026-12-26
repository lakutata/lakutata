import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {patchHashes, type PatchedHashCrypto} from '../lib/HashPatch.js'
import * as hashes from '../lib/hashes/Hashes.js'
import {jsDigest} from '../lib/hashes/HashTable.js'
import {sm3} from '../lib/hashes/Sm3.js'
import {HASH_EVALUATOR, type HashScenario, hashScenarios} from './support/HashScenarios.js'
import {assertSameOutcome, sameOutcome} from './support/Functional.js'
import {NEW_DIGESTS, REFERENCE} from './support/Reference.js'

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

/**
 * A node:crypto whose runtime refuses digests, by the name given: createHash, hash and the constructor of Hash by one
 * check, createHmac, the constructor of Hmac, PBKDF2 and HKDF by another
 * @param refusesHash
 * @param refusesHmac
 * @param listed Whether getHashes() lists a name
 */
function refusing(refusesHash: (name: unknown) => boolean, refusesHmac: (name: unknown) => boolean, listed: (name: string) => boolean): Record<string, AnyFunction> {
    const refused = (refuses: (name: unknown) => boolean, position: number, call: AnyFunction): AnyFunction => (...args: any[]): unknown => {
        if (refuses(args[position])) throw Object.assign(new Error('Digest method not supported'), {code: 'ERR_RUNTIME_REFUSED'})
        return call(...args)
    }
    const refusedConstructor = (refuses: (name: unknown) => boolean, Constructor: AnyFunction): AnyFunction => new Proxy(Constructor, {
        construct: (target: AnyFunction, args: any[], newTarget: AnyFunction): object => {
            if (refuses(args[0])) throw Object.assign(new Error('Digest method not supported'), {code: 'ERR_RUNTIME_REFUSED'})
            return Reflect.construct(target, args, newTarget)
        },
        apply: (target: AnyFunction, self: unknown, args: any[]): unknown => {
            if (refuses(args[0])) throw Object.assign(new Error('Digest method not supported'), {code: 'ERR_RUNTIME_REFUSED'})
            return Reflect.apply(target, self, args)
        }
    })
    return {
        createHash: refused(refusesHash, 0, crypto.createHash), createHmac: refused(refusesHmac, 0, crypto.createHmac),
        //crypto.hash() from Node.js 21.7
        ...typeof (crypto as unknown as { hash?: AnyFunction }).hash === 'function' ? {hash: refused(refusesHash, 0, (crypto as unknown as { hash: AnyFunction }).hash)} : {},
        Hash: refusedConstructor(refusesHash, crypto.Hash as unknown as AnyFunction), Hmac: refusedConstructor(refusesHmac, crypto.Hmac as unknown as AnyFunction),
        getHashes: (): string[] => crypto.getHashes().filter(listed),
        createSecretKey: crypto.createSecretKey, generateKeyPairSync: crypto.generateKeyPairSync,
        pbkdf2: refused(refusesHmac, 4, crypto.pbkdf2), pbkdf2Sync: refused(refusesHmac, 4, crypto.pbkdf2Sync), hkdf: refused(refusesHmac, 0, crypto.hkdf), hkdfSync: refused(refusesHmac, 0, crypto.hkdfSync)
    }
}

/**
 * Whether a value is an object identifier
 * @param name
 */
function isIdentifier(name: unknown): boolean {
    return typeof name === 'string' && /^\d+(\.\d+)+$/.test(name)
}

/**
 * Whether a node:crypto creates the hash of a name
 * @param environment
 * @param name
 */
function createsHash(environment: { createHash: AnyFunction }, name: string): boolean {
    try {
        environment.createHash(name, /shake|kmac/i.test(name) ? {outputLength: 8} : undefined)
        return true
    } catch {
        return false
    }
}

/**
 * Assert that the names getHashes() lists are hashes of the other (which names a digest is listed by is not compared:
 * Node.js 24.24 lists the other names of OpenSSL too); the digests of Node.js 24.24 the package does not implement yet
 * left out
 * @param environment
 */
function assertSameHashNames(environment: { createHash: AnyFunction, getHashes: () => string[] }): void {
    for (const name of crypto.getHashes()) if (!NEW_DIGESTS.test(name)) assert.ok(createsHash(environment, name), `listed by node:crypto: ${name}`)
    for (const name of environment.getHashes()) assert.ok(createsHash(crypto as unknown as { createHash: AnyFunction }, name), `listed by the patch: ${name}`)
}

/**
 * The differences of the runs of the scenarios
 * @param scenarios
 * @param expected
 * @param actual
 */
function differencesOf(scenarios: HashScenario[], expected: string[][], actual: string[][]): string[] {
    const differences: string[] = []
    scenarios.forEach((scenario: HashScenario, index: number): void => {
        //crypto.hash() on SHAKE by its identifier, which the Node.js of the tests refuses (Node.js 22)
        if (!REFERENCE.hashXofByIdentifier && scenario.make === 'hash' && /^2\.16\.840\.1\.101\.3\.4\.2\.1[12]$/.test(String(scenario.algorithm))) return
        if (!sameOutcome(actual[index], expected[index])) differences.push(`${JSON.stringify(scenario).slice(0, 400)}\n  expected ${JSON.stringify(expected[index]).slice(0, 600)}\n  actual   ${JSON.stringify(actual[index]).slice(0, 600)}`)
    })
    return differences
}

describe('the digests implemented in JavaScript', (): void => {

    it('give the hashes of SM3 of GB/T 32905-2016, and those of Node.js', (): void => {
        assert.strictEqual(Buffer.from(sm3(Buffer.from('abc'))).toString('hex'), '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0')
        assert.strictEqual(Buffer.from(sm3(Buffer.from('abcd'.repeat(16)))).toString('hex'), 'debe9ff92275b8a138604889c18e5a4d6fdb70e5387e5765293dcba39c0c5732')
        for (let length: number = 0; length < 300; length++) {
            const data: Buffer = crypto.randomBytes(length)
            assert.strictEqual(Buffer.from(sm3(data)).toString('hex'), crypto.createHash('sm3').update(data).digest('hex'), `${length}`)
        }
    })

    //A runtime as Bun: without SM3; BLAKE2s and SHAKE made but not listed, their HMACs (and PBKDF2 and HKDF) refused; no
    //object identifier taken as a name
    it('stay those of the runtime it has, by their names and object identifiers, its HMACs as Bun has them, on seeded scenarios', async (): Promise<void> => {
        const made: string[] = []
        const runtime: Record<string, AnyFunction> = refusing(
            (name: unknown): boolean => jsDigest(name) === 'sm3' || isIdentifier(name),
            (name: unknown): boolean => ['sm3', 'blake2s256', 'shake128', 'shake256'].includes(jsDigest(name) ?? '') || isIdentifier(name),
            (name: string): boolean => jsDigest(name) !== 'sm3' && !['blake2s256', 'shake128', 'shake256'].includes(name)
        )
        const createHash: AnyFunction = runtime.createHash
        runtime.createHash = (...args: any[]): unknown => (made.push(String(args[0])), createHash(...args))
        patchHashes(runtime as unknown as PatchedHashCrypto, (): typeof hashes => hashes)
        assertSameHashNames(runtime as unknown as { createHash: AnyFunction, getHashes: () => string[] })
        made.length = 0
        //Native: made by the runtime, by the names of the identifiers; SM3 by the package
        for (const name of ['shake128', 'shake256', 'blake2s256', 'sha3-256', '2.16.840.1.101.3.4.2.1', '1.3.6.1.4.1.1722.12.2.2.8']) assert.strictEqual(runtime.createHash(name, {outputLength: name === 'shake128' ? 16 : undefined}).constructor, crypto.createHash('sha256').constructor, name)
        //The identifier tried once, then the names given to the runtime
        assert.deepStrictEqual(made, ['shake128', 'shake256', 'blake2s256', 'sha3-256', '2.16.840.1.101.3.4.2.1', 'sha256', 'blake2s256'])
        assert.strictEqual((runtime.createHash('sm3') as crypto.Hash).update('abc').digest('hex'), crypto.createHash('sm3').update('abc').digest('hex'))
        assert.ok(!made.includes('sm3'))
        const scenarios: HashScenario[] = hashScenarios(20261227, 2000).filter((scenario: HashScenario): boolean => HASH_OPTIONS || scenario.make !== 'hash' || scenario.options === undefined || typeof scenario.options === 'string')
        const run: (crypto: unknown, scenarios: HashScenario[]) => Promise<string[][]> = new Function(`return ${HASH_EVALUATOR}`)()
        const expected: string[][] = await run(crypto, scenarios)
        assert.deepStrictEqual(differencesOf(scenarios, expected, await run(runtime, scenarios)).slice(0, 10), [])
        //PBKDF2 and HKDF on BLAKE2s and SHAKE, and by an identifier
        for (const digest of ['blake2s256', 'shake128', '2.16.840.1.101.3.4.2.1', '1.3.6.1.4.1.1722.12.2.2.8']) {
            const outcome = (environment: Record<string, AnyFunction> | typeof crypto, name: 'pbkdf2Sync' | 'hkdfSync'): string => {
                try {
                    return Buffer.from(name === 'pbkdf2Sync' ? environment.pbkdf2Sync('p', 's', 3, 20, digest) : environment.hkdfSync(digest, 'k', 's', 'i', 20)).toString('hex')
                } catch (error) {
                    return `error ${(error as Error).constructor.name} ${(error as Error).message}`
                }
            }
            for (const name of ['pbkdf2Sync', 'hkdfSync'] as const) assertSameOutcome(outcome(runtime, name), outcome(crypto, name), `${name} ${digest}`)
        }
    })

    //The patch given a node:crypto whose runtime lacks the digests of the package, as Electron does: the methods of the
    //Hash and Hmac objects of Node.js are patched in the process of this file, which runs alone
    it('are the Hash and Hmac objects of Node.js, failing where they fail, on seeded scenarios', async (): Promise<void> => {
        const scenarios: HashScenario[] = hashScenarios(20261226, 4000).filter((scenario: HashScenario): boolean => HASH_OPTIONS || scenario.make !== 'hash' || scenario.options === undefined || typeof scenario.options === 'string')
        const run: (crypto: unknown, scenarios: HashScenario[]) => Promise<string[][]> = new Function(`return ${HASH_EVALUATOR}`)()
        const expected: string[][] = await run(crypto, scenarios)
        //The runtime refuses the digests of the package by every name, as Electron does (the patch must never give them
        //to it)
        const lacking = refusing((name: unknown): boolean => !!jsDigest(name), (name: unknown): boolean => !!jsDigest(name), (name: string): boolean => !jsDigest(name)) as unknown as typeof crypto
        patchHashes(lacking as unknown as PatchedHashCrypto, (): typeof hashes => hashes)
        assertSameHashNames(lacking as unknown as { createHash: AnyFunction, getHashes: () => string[] })
        const actual: string[][] = await run(lacking, scenarios)
        assert.deepStrictEqual(differencesOf(scenarios, expected, actual).slice(0, 10), [])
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
                    outcomes.push(`error ${(error as { code: string }).code}`)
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
        const failure = (error: unknown): string => `error ${(error as Error).constructor.name} ${(error as { code?: string }).code} ${(error as Error).message}`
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
            const digest: string = pick(['sm3', 'SM3', 'RSA-SM3', 'sm3WithRSAEncryption', 'sha3-256', 'SHA3-512', 'sha3-224', 'blake2b512', 'blake2s256', 'shake128', 'shake256', 'RSA-SHA3-384'])
            const bytes = (): unknown => pick<() => unknown>([() => crypto.randomBytes(Math.floor(random() * 80)), () => 'pässword', () => '', () => new Uint8Array(crypto.randomBytes(5)).buffer, () => 5, () => null])()
            if (random() < 0.5) {
                const name: 'pbkdf2Sync' | 'pbkdf2' = pick(['pbkdf2Sync', 'pbkdf2'])
                const args: unknown[] = [bytes(), bytes(), pick([1, 2, 100, 1000, 0, -1, 1.5, '10', 2 ** 31]), pick([...lengths, 1, 16, 32, 33, 64, 100, -1, 2.5, 'x']), digest]
                assertSameOutcome(await call(lacking, name, args), await call(crypto, name, args), `${name} ${JSON.stringify(args)}`)
            } else {
                const name: 'hkdfSync' | 'hkdf' = pick(['hkdfSync', 'hkdf'])
                //Not a private KeyObject: Node.js aborts (an assertion of its HKDFTraits) where the patch gives an error
                const key: unknown = pick<() => unknown>([() => crypto.randomBytes(Math.floor(random() * 64)), () => 'key', () => crypto.createSecretKey(crypto.randomBytes(16)), () => new Uint8Array(4).buffer, () => 5])()
                const args: unknown[] = [digest, key, bytes(), random() < 0.1 ? crypto.randomBytes(1025) : bytes(), pick([...lengths, ...hkdfOutOfRange, 1, 32, 33, 100, 8160, 8161, 1.5, 'x'])]
                assertSameOutcome(await call(lacking, name, args), await call(crypto, name, args), `${name} ${JSON.stringify(args)}`)
            }
        }

        //As Node.js 24 (Node.js 18 and 22 let a Hash take data after the end of its stream)
        if (Number(process.versions.node.split('.')[0]) >= 24) for (const hmac of [false, true]) assertSameOutcome(await afterEnd(lacking, hmac), await afterEnd(crypto, hmac))
    })
})
