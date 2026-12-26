import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {execFile} from 'node:child_process'
import {argon2, argon2Sync, type Argon2Algorithm, type Argon2Parameters} from '../exports/CryptoCompat.js'
import {argon2Pool} from '../lib/argon2/Argon2Pool.js'
import {WorkerPool} from '../lib/internal/WorkerPool.js'
import {assertSameOutcome} from './support/Functional.js'

/**
 * The argon2 of node:crypto (Node.js 24.7 and later), the reference
 */
const native = (crypto as unknown as { argon2Sync?: (algorithm: string, parameters: unknown) => Buffer }).argon2Sync

/**
 * The outcome of a call: its result in hex, or its error (its class, code and message)
 * @param call
 */
function outcome(call: () => Buffer): string {
    try {
        return call().toString('hex')
    } catch (error: unknown) {
        const {name, code, message} = error as Error & { code?: string }
        return `error ${name} ${code} ${message}`
    }
}

describe('argon2', (): void => {

    it('derives the keys of RFC 9106 (its test vectors, with a secret and associated data)', (): void => {
        const parameters: Argon2Parameters = {message: Buffer.alloc(32, 1), nonce: Buffer.alloc(16, 2), secret: Buffer.alloc(8, 3), associatedData: Buffer.alloc(12, 4), parallelism: 4, tagLength: 32, memory: 32, passes: 3}
        assert.strictEqual(argon2Sync('argon2d', parameters).toString('hex'), '512b391b6f1162975371d30919734294f868e3be3984f3c1a13a4db9fabe4acb')
        assert.strictEqual(argon2Sync('argon2i', parameters).toString('hex'), 'c814d9d1dc7f37aa13f0d77f2494bda1c8de6b016dd388d29952a4c4672b6ce8')
        assert.strictEqual(argon2Sync('argon2id', parameters).toString('hex'), '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659')
    })

    it('derives the keys of node:crypto, for random inputs', {skip: !native && 'node:crypto has no argon2'}, (): void => {
        const algorithms: Argon2Algorithm[] = ['argon2d', 'argon2i', 'argon2id']
        for (let index: number = 0; index < 60; index++) {
            const parallelism: number = 1 + (index % 4)
            const parameters: Argon2Parameters = {
                message: index % 5 === 0 ? 'pässword ' + index : crypto.randomBytes(index % 7 === 0 ? 0 : 1 + (index * 13) % 80),
                nonce: crypto.randomBytes(8 + (index % 24)),
                parallelism: parallelism,
                tagLength: 4 + (index * 7) % 120,
                memory: 8 * parallelism + (index * 11) % 200,
                passes: 1 + (index % 3),
                ...index % 2 ? {secret: crypto.randomBytes(index % 33)} : {},
                ...index % 3 ? {associatedData: index % 4 ? crypto.randomBytes(index % 50) : new DataView(crypto.randomBytes(20).buffer)} : {}
            }
            const algorithm: Argon2Algorithm = algorithms[index % 3]
            assert.strictEqual(argon2Sync(algorithm, parameters).toString('hex'), native!(algorithm, parameters).toString('hex'), JSON.stringify({algorithm, index}))
        }
    })

    it('refuses the invalid arguments node:crypto refuses', {skip: !native && 'node:crypto has no argon2'}, (): void => {
        const base: Argon2Parameters = {message: 'password', nonce: Buffer.alloc(16, 2), parallelism: 4, tagLength: 32, memory: 64, passes: 3}
        const cases: [unknown, unknown][] = [
            ['argon2x', base], ['ARGON2ID', base], [5, base], [undefined, base], ['argon2id', undefined], ['argon2id', null], ['argon2id', 'text'],
            ['argon2id', {...base, message: undefined}], ['argon2id', {...base, message: 5}], ['argon2id', {...base, message: {}}], ['argon2id', {...base, message: null}],
            ['argon2id', {...base, nonce: Buffer.alloc(7)}], ['argon2id', {...base, nonce: 'short'}], ['argon2id', {...base, nonce: undefined}],
            ['argon2id', {...base, parallelism: 0}], ['argon2id', {...base, parallelism: 1.5}], ['argon2id', {...base, parallelism: '1'}], ['argon2id', {...base, parallelism: 2 ** 24}],
            ['argon2id', {...base, tagLength: 3}], ['argon2id', {...base, tagLength: NaN}], ['argon2id', {...base, tagLength: undefined}],
            ['argon2id', {...base, memory: 31}], ['argon2id', {...base, memory: -1}], ['argon2id', {...base, memory: 2 ** 32}],
            ['argon2id', {...base, passes: 0}], ['argon2id', {...base, passes: Infinity}],
            ['argon2id', {...base, parallelism: 0, memory: 0}], ['argon2id', {...base, message: 5, nonce: 5}], ['argon2id', {...base, tagLength: 0, passes: 0}]
        ]
        for (const [algorithm, parameters] of cases) {
            assertSameOutcome(outcome((): Buffer => argon2Sync(algorithm as Argon2Algorithm, parameters as Argon2Parameters)), outcome((): Buffer => native!(algorithm as string, parameters)), JSON.stringify({algorithm, parameters}))
        }
    })

    it('throws a TypeError for a secret or associated data of another type', (): void => {
        for (const name of ['secret', 'associatedData']) {
            assert.throws((): Buffer => argon2Sync('argon2id', {message: 'a', nonce: 'saltsalt', parallelism: 1, tagLength: 16, memory: 8, passes: 1, [name]: 5} as unknown as Argon2Parameters), {
                name: 'TypeError',
                code: 'ERR_INVALID_ARG_TYPE',
                message: `The "parameters.${name}" property must be of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView. Received type number (5)`
            })
        }
    })

    it('derives asynchronously, giving way to the event loop, and calls back out of its promise', async (): Promise<void> => {
        const parameters: Argon2Parameters = {message: 'password', nonce: 'somesalt', parallelism: 2, tagLength: 24, memory: 4096, passes: 3}
        let ticks: number = 0
        const timer: NodeJS.Timeout = setInterval((): number => ticks++, 1)
        const key: Buffer = await new Promise((resolve: (key: Buffer) => void, reject: (error: Error) => void): void => {
            argon2('argon2id', parameters, (error: Error | null, derivedKey?: Buffer): void => error ? reject(error) : resolve(derivedKey!))
        })
        clearInterval(timer)
        assert.strictEqual(key.toString('hex'), argon2Sync('argon2id', parameters).toString('hex'))
        assert.ok(ticks > 0)
        assert.throws((): void => argon2('argon2id', parameters, undefined as unknown as () => void), {code: 'ERR_INVALID_ARG_TYPE', message: 'The "callback" argument must be of type function. Received undefined'})
        //An error the callback throws is uncaught, not a rejection
        const uncaught: Promise<Error> = new Promise((resolve: (error: Error) => void): void => {
            const listeners: NodeJS.UncaughtExceptionListener[] = process.listeners('uncaughtException')
            process.removeAllListeners('uncaughtException')
            process.once('uncaughtException', (error: Error): void => {
                for (const listener of listeners) process.on('uncaughtException', listener)
                resolve(error)
            })
        })
        argon2('argon2id', {...parameters, memory: 16}, (): never => {
            throw new Error('thrown by the callback')
        })
        assert.strictEqual((await uncaught).message, 'thrown by the callback')
    })

    it('derives asynchronously in worker threads, up to 4 at a time, the keys of node:crypto', {skip: !native && 'node:crypto has no argon2'}, async (): Promise<void> => {
        assert.ok(argon2Pool(), 'the code of the worker thread is built')
        const derive = (algorithm: Argon2Algorithm, parameters: Argon2Parameters): Promise<Buffer> => new Promise((resolve: (key: Buffer) => void, reject: (error: Error) => void): void => {
            argon2(algorithm, parameters, (error: Error | null, key?: Buffer): void => error ? reject(error) : resolve(key!))
        })
        const jobs: { algorithm: Argon2Algorithm, parameters: Argon2Parameters }[] = Array.from({length: 10}, (_: unknown, index: number) => ({
            algorithm: (['argon2d', 'argon2i', 'argon2id'] as const)[index % 3],
            parameters: {message: crypto.randomBytes(index), nonce: crypto.randomBytes(16), parallelism: 1 + index % 3, tagLength: 16 + index, memory: 64 + index * 8, passes: 1 + index % 2, ...index % 2 ? {secret: crypto.randomBytes(8)} : {}}
        }))
        const keys: Buffer[] = await Promise.all(jobs.map(({algorithm, parameters}) => derive(algorithm, parameters)))
        for (const [index, {algorithm, parameters}] of jobs.entries()) assert.strictEqual(keys[index].toString('hex'), native!(algorithm, parameters).toString('hex'))
        assert.ok(argon2Pool()!.workers.length >= 1 && argon2Pool()!.workers.length <= 4)
    })

    it('rejects the job of a worker thread which fails or exits, and replaces the worker', async (): Promise<void> => {
        const exiting: WorkerPool = new WorkerPool('require(\'node:worker_threads\').parentPort.on(\'message\', () => process.exit(3))', 1)
        await assert.rejects(exiting.run({}), /The worker thread exited \(code 3\)/)
        await assert.rejects(exiting.run({}), /The worker thread exited \(code 3\)/)
        const throwing: WorkerPool = new WorkerPool('require(\'node:worker_threads\').parentPort.on(\'message\', () => { throw new Error(\'failed in the worker\') })', 1)
        await assert.rejects(throwing.run({}), /failed in the worker/)
        const answering: WorkerPool = new WorkerPool('const {parentPort} = require(\'node:worker_threads\'); parentPort.on(\'message\', (message) => parentPort.postMessage({id: message.id, twice: message.value * 2}))', 2)
        assert.deepStrictEqual(await Promise.all([1, 2, 3].map((value: number) => answering.run<{ twice: number }>({value: value}).then((answer) => answer.twice))), [2, 4, 6])
    })

    it('lets a process which derived a key exit by itself (its idle worker threads do not keep it alive)', async (): Promise<void> => {
        //Its URL: import() takes no path of Windows (D:\…)
        const entry: string = new URL('../exports/CryptoCompat.js', import.meta.url).href
        const script: string = `import(${JSON.stringify(entry)}).then(({argon2}) => argon2('argon2id', {message: 'p', nonce: 'saltsalt', parallelism: 1, tagLength: 16, memory: 64, passes: 1}, (error, key) => console.log(error ? error.message : key.length)))`
        const output: string = await new Promise((resolve: (output: string) => void, reject: (error: Error) => void): void => {
            execFile(process.execPath, ['-e', script], {timeout: 20000}, (error: Error | null, stdout: string): void => error ? reject(error) : resolve(stdout))
        })
        assert.strictEqual(output.trim(), '16')
    })

    it('refuses a memory above 4 GiB with a range error, before allocating it', (): void => {
        assert.throws((): Buffer => argon2Sync('argon2id', {message: 'a', nonce: 'saltsalt', parallelism: 1, tagLength: 16, memory: 2 ** 22, passes: 1}), {code: 'ERR_OUT_OF_RANGE', message: /at most 4 GiB/})
    })
})
