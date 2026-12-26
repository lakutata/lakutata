import {describe, it} from 'node:test'
import assert from 'node:assert'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {Container} from '@lakutata/core'
import {Crypt, decryptByKey, decryptByPassword, DecryptionFailedException, encryptByKey, encryptByPassword, type EncryptionAlgorithm, generateSecret} from '../exports/Security.js'

/**
 * The key, the password and the data of the fixtures
 */
const KEY: string = 'a key of the fixtures, 32 chars!'
const PASSWORD: string = 'a passphrase of the fixtures'
const DATA: string = 'the data of the fixtures'

/**
 * Data encrypted by the releases, which every later one decrypts: by version (1 and 2 written by the releases before
 * the algorithms; 3 to 6 frozen when they were added)
 */
const KEY_FIXTURES: [string, string, string][] = [
    ['1 (AES-256-GCM)', 'AQqnQd5UIGyVmkBUY_KMXrVB_jrMRGzi_I-sX4vi1KZMB4MVHl5vAXt6PVb8SrCwjV9oQLqpA1Irhkgm0oH5oj8Q3mbA', DATA],
    ['1, empty', 'AU9vmZeKZ4dNgn3defNpIjvJK6dNaNrzM_XKo4t6yj9LD3T-yMbEZ3qHiZuH', ''],
    ['3 (ChaCha20-Poly1305)', 'A5M3zC9B_j9f3LTaRL30WwLNzPq7WswzxQbYdQmYvNtCXSZDRIPmJbplHEePaeEIp2Wgx7fq5XG20cXjUQJj2rJgoiWQ', DATA],
    ['5 (SM4)', 'BT_dS5YrqN70DKAIwO7aoIjDiDJYxPvB-T77Sdejm4dIF1Ae4qU5gUTEWHED1GQ65nFJz70bhEjpygrvKMW4b3z8qFuhtv8pRbPLvhbdGFwNYkw9ZwYiZOr-qNH1Uyhp6Q', DATA],
    ['5, empty', 'BUMW2aJFd1OfGySbNG3-iLnoy-pQ2qU0yoKEuc1LtrIGeW5BTtoDn3olhnOdphi_sG46X3E8Ebu14ZvgOh0oxb7wgxtbY_0f8eeVcDt1I8xk', '']
]
const PASSWORD_FIXTURES: [string, string, string][] = [
    ['2 (AES-256-GCM)', 'Akq1rNB_VaMtZDGrBWtnD_I-N37drBAWuDJALo42la64d5kIXsqrF9H_pUyIVRNW82zmaPGtSbZ0NCxoB5P8HB2k1sWv', DATA],
    ['4 (ChaCha20-Poly1305)', 'BCK1XsfZBo2UHD2hpIJEplZ9r6nqSLdYH9vKgpC48TzvqNcpjb8RFEw0m9irdiNsu5ANylh789bM9tk3CDsbXvDikU6e', DATA],
    ['6 (SM4)', 'BgAJJ8Ddr36k1gqh2tqxQ547aiv57EPmCYSdEPQN_8VYZ0txn7hVPXC30DUlEr6D-gYZfhwqvA5iUapfmf7hXC0H24QvVv6mvOX9YXESSR-zkExJUerUBnsRaazTI15mPQfQ1KY', DATA]
]

const ALGORITHMS: EncryptionAlgorithm[] = ['aes-256-gcm', 'chacha20-poly1305', 'sm4']

/**
 * The encrypted data with one byte changed
 * @param encrypted
 * @param index
 */
function tamper(encrypted: string, index: number): string {
    const buffer: Buffer = Buffer.from(encrypted, 'base64url')
    buffer[index] ^= 1
    return buffer.toString('base64url')
}

/**
 * The runtimes to spawn, when this machine has them
 */
function runtimes(): { name: string, command: string, env: NodeJS.ProcessEnv }[] {
    const found: { name: string, command: string, env: NodeJS.ProcessEnv }[] = []
    if (spawnSync('bun', ['--version']).status === 0) found.push({name: 'Bun', command: 'bun', env: process.env})
    try {
        const electron: unknown = createRequire(import.meta.url)('electron')
        if (typeof electron === 'string') found.push({name: 'Electron', command: electron, env: {...process.env, ELECTRON_RUN_AS_NODE: '1'}})
    } catch {
        //Not installed
    }
    return found
}

describe('The encryption with a key or a password', (): void => {

    it('decrypts the data of every release, by its version', async (): Promise<void> => {
        for (const [name, encrypted, data] of KEY_FIXTURES) assert.strictEqual(decryptByKey(encrypted, KEY).toString('utf8'), data, name)
        for (const [name, encrypted, data] of PASSWORD_FIXTURES) assert.strictEqual((await decryptByPassword(encrypted, PASSWORD)).toString('utf8'), data, name)
    })

    it('encrypts with each algorithm and decrypts what it encrypted, the version naming the algorithm', async (): Promise<void> => {
        const key: string = generateSecret()
        const contents: (string | Uint8Array)[] = ['', 'a', 'données chiffrées, 加密的数据', 'x'.repeat(16), 'y'.repeat(1000), new Uint8Array([0, 1, 2, 255]), Buffer.alloc(4096, 7)]
        for (const [index, algorithm] of ALGORITHMS.entries()) {
            for (const data of contents) {
                const encrypted: string = encryptByKey(data, key, {algorithm: algorithm})
                assert.strictEqual(Buffer.from(encrypted, 'base64url')[0], [1, 3, 5][index], algorithm)
                assert.deepStrictEqual(decryptByKey(encrypted, key), Buffer.from(data as Uint8Array))
                //Each encryption differs (its salt and IV)
                assert.notStrictEqual(encryptByKey(data, key, {algorithm: algorithm}), encrypted)
            }
            const encrypted: string = await encryptByPassword('a backup', 'a passphrase', {algorithm: algorithm})
            assert.strictEqual(Buffer.from(encrypted, 'base64url')[0], [2, 4, 6][index], algorithm)
            assert.strictEqual((await decryptByPassword(encrypted, 'a passphrase')).toString('utf8'), 'a backup')
            //The data of a key are not those of a password, and the other way round
            await assert.rejects(decryptByPassword(encryptByKey('data', 'a passphrase', {algorithm: algorithm}), 'a passphrase'), DecryptionFailedException)
            assert.throws((): unknown => decryptByKey(encrypted, 'a passphrase'), DecryptionFailedException)
        }
        assert.throws((): unknown => encryptByKey('data', key, {algorithm: 'aes-128-cbc' as EncryptionAlgorithm}), TypeError)
        await assert.rejects(encryptByPassword('data', 'password', {algorithm: 'des' as EncryptionAlgorithm}), TypeError)
    })

    it('refuses data changed at any byte, a wrong key or password, and data cut short', async (): Promise<void> => {
        for (const [name, encrypted] of KEY_FIXTURES) {
            const length: number = Buffer.from(encrypted, 'base64url').length
            for (let index: number = 0; index < length; index++) assert.throws((): unknown => decryptByKey(tamper(encrypted, index), KEY), DecryptionFailedException, `${name} ${index}`)
            assert.throws((): unknown => decryptByKey(encrypted, 'another key of 32 characters !!!'), DecryptionFailedException, name)
            assert.throws((): unknown => decryptByKey(Buffer.from(encrypted, 'base64url').subarray(0, length - 1).toString('base64url'), KEY), DecryptionFailedException, name)
            assert.throws((): unknown => decryptByKey(Buffer.from(encrypted, 'base64url').subarray(0, 20).toString('base64url'), KEY), DecryptionFailedException, name)
        }
        for (const [name, encrypted] of PASSWORD_FIXTURES) {
            const length: number = Buffer.from(encrypted, 'base64url').length
            //A byte of each part: the version, the salt (and the iterations of SM4), the IV, the tag, the ciphertext
            for (const index of [0, 2, 20, 33, 45, length - 1]) await assert.rejects(decryptByPassword(tamper(encrypted, index), PASSWORD), DecryptionFailedException, `${name} ${index}`)
            await assert.rejects(decryptByPassword(encrypted, 'another passphrase'), DecryptionFailedException, name)
        }
        assert.throws((): unknown => decryptByKey('', KEY), DecryptionFailedException)
        assert.throws((): unknown => decryptByKey('not base64url data!', KEY), DecryptionFailedException)
    })

    it('reads the iterations of SM4 from the data, and refuses more than ten million without deriving', async (): Promise<void> => {
        const fixture: Buffer = Buffer.from(PASSWORD_FIXTURES[2][1], 'base64url')
        assert.strictEqual(fixture.readUInt32BE(1), 600000)
        //The iterations are authenticated: other ones fail
        const fewer: Buffer = Buffer.from(fixture)
        fewer.writeUInt32BE(1000, 1)
        await assert.rejects(decryptByPassword(fewer.toString('base64url'), PASSWORD), DecryptionFailedException)
        for (const iterations of [0, 10000001, 0xffffffff]) {
            const changed: Buffer = Buffer.from(fixture)
            changed.writeUInt32BE(iterations, 1)
            const started: number = performance.now()
            await assert.rejects(decryptByPassword(changed.toString('base64url'), PASSWORD), DecryptionFailedException)
            assert.ok(performance.now() - started < 100, String(iterations))
        }
    })

    it('gives Crypt the algorithm of its configuration, and reads the data of each', async (): Promise<void> => {
        //A container for each configuration (a container keeps the configuration of a class it was given)
        const containers: Container[] = [...ALGORITHMS, 'default', 'invalid'].map((): Container => new Container())
        const key: string = generateSecret()
        const crypts: Crypt[] = await Promise.all(ALGORITHMS.map((algorithm: EncryptionAlgorithm, index: number): Promise<Crypt> => containers[index].set(Crypt, {keys: [key], algorithm: algorithm})))
        const byDefault: Crypt = await containers[3].set(Crypt, {keys: [key]})
        assert.strictEqual(byDefault.algorithm, 'aes-256-gcm')
        assert.strictEqual(Buffer.from(byDefault.encrypt('x'), 'base64url')[0], 1)
        for (const [index, crypt] of crypts.entries()) {
            const encrypted: string = crypt.encrypt('secret')
            assert.strictEqual(Buffer.from(encrypted, 'base64url')[0], [1, 3, 5][index])
            //Any of them decrypts the data of the others
            for (const other of crypts) assert.strictEqual(other.decryptString(encrypted), 'secret')
        }
        await assert.rejects(containers[4].set(Crypt, {keys: [key], algorithm: 'aes-128-cbc'}))
        for (const container of containers) await container.destroy()
    })

    it('decrypts the fixtures and encrypts with each algorithm in Bun and Electron, which lack ChaCha20-Poly1305, SM4 and SM3', {skip: !runtimes().length && 'neither Bun nor Electron on this machine'}, async (): Promise<void> => {
        const directory: string = mkdtempSync(path.join(tmpdir(), 'lakutata-security-'))
        try {
            const module: string = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'functions', 'Encryption.js')).href
            const script: string = path.join(directory, 'encryption.mjs')
            writeFileSync(script, `const {decryptByKey, decryptByPassword, encryptByKey, encryptByPassword} = await import(${JSON.stringify(module)})
const results = {fixtures: [], roundTrips: []}
for (const [name, encrypted, data] of ${JSON.stringify(KEY_FIXTURES)}) results.fixtures.push(name + ' ' + (decryptByKey(encrypted, ${JSON.stringify(KEY)}).toString('utf8') === data))
for (const [name, encrypted, data] of ${JSON.stringify(PASSWORD_FIXTURES)}) results.fixtures.push(name + ' ' + ((await decryptByPassword(encrypted, ${JSON.stringify(PASSWORD)})).toString('utf8') === data))
for (const algorithm of ${JSON.stringify(ALGORITHMS)}) {
    results.roundTrips.push(algorithm + ' ' + (decryptByKey(encryptByKey('data', 'a key of the test', {algorithm}), 'a key of the test').toString('utf8') === 'data'))
    results.roundTrips.push(algorithm + ' password ' + ((await decryptByPassword(await encryptByPassword('data', 'a passphrase', {algorithm}), 'a passphrase')).toString('utf8') === 'data'))
}
//What the runtime encrypted, decrypted by Node.js
results.encrypted = Object.fromEntries(${JSON.stringify(ALGORITHMS)}.map((algorithm) => [algorithm, encryptByKey('from the runtime', 'a key of the test', {algorithm})]))
results.password = await encryptByPassword('from the runtime', 'a passphrase', {algorithm: 'sm4'})
console.log(JSON.stringify(results))
//Exits once the output is written: a pipe takes it by parts
process.stdout.write('', () => process.exit(0))
`)
            for (const runtime of runtimes()) {
                const child = spawnSync(runtime.command, [script], {env: runtime.env, encoding: 'utf8', timeout: 120000})
                const line: string | undefined = child.stdout.split('\n').find((entry: string): boolean => entry.startsWith('{'))
                assert.ok(line, `${runtime.name}: ${child.stdout}${child.stderr}`)
                const results: { fixtures: string[], roundTrips: string[], encrypted: Record<string, string>, password: string } = JSON.parse(line)
                assert.deepStrictEqual(results.fixtures, [...KEY_FIXTURES, ...PASSWORD_FIXTURES].map(([name]): string => `${name} true`), runtime.name)
                assert.deepStrictEqual(results.roundTrips, ALGORITHMS.flatMap((algorithm: string): string[] => [`${algorithm} true`, `${algorithm} password true`]), runtime.name)
                for (const encrypted of Object.values(results.encrypted)) assert.strictEqual(decryptByKey(encrypted, 'a key of the test').toString('utf8'), 'from the runtime', runtime.name)
                assert.strictEqual((await decryptByPassword(results.password, 'a passphrase')).toString('utf8'), 'from the runtime', runtime.name)
            }
        } finally {
            rmSync(directory, {recursive: true, force: true})
        }
    })
})
