import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import util from 'node:util'
import threads from 'node:worker_threads'
import {compatCrypto, containedCrypto, runtimeLacksAlgorithms, type CompatCrypto} from '../lib/Compat.js'
import {COMPARE_SOURCE, SNAPSHOT_SOURCE, USES_SOURCE} from './support/Footprint.js'



/**
 * The results the uses give in every runtime (the random keys checked by the results being true)
 */
const EXPECTED: Record<string, unknown> = {
    'sign ed448 ': [true, true, 'string'], 'sign ec secp256k1': [true, true, 'string'], 'sign ec brainpoolP256r1': [true, true, 'string'], 'sign ec SM2': [true, true, 'string'],
    'sign rsa-pss ': [true, true, 'string'], 'sign ed25519 ': [true, true, 'string'],
    'agree x448': true, 'agree ec': true, 'agree x25519': true,
    sm3: '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0',
    sha3: '3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532',
    shake: crypto.createHash('shake256', {outputLength: 8}).update('abc').digest('hex'),
    blake2s: crypto.createHmac('blake2s256', 'key').update('abc').digest('hex'),
    oneShot: '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0',
    pbkdf2: crypto.pbkdf2Sync('password', 'salt', 10, 16, 'sm3').toString('hex'),
    hkdf: Buffer.from(crypto.hkdfSync('sm3', 'key', 'salt', 'info', 16)).toString('hex'),
    'cipher chacha20-poly1305': true, 'cipher sm4-cbc': true, 'cipher aes-256-gcm': true,
    encrypted: 'ec'
}

/**
 * A runtime to spawn, when this machine has it: its command and arguments, and its environment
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

describe('compatCrypto()', (): void => {

    it('is node:crypto itself where the runtime has every algorithm (Node.js)', (): void => {
        assert.strictEqual(runtimeLacksAlgorithms(crypto), false)
        const compat: CompatCrypto = compatCrypto()
        assert.strictEqual(compat, compatCrypto())
        assert.ok(compat.createHash('sm3') instanceof crypto.Hash)
        assert.strictEqual(compat.KeyObject, crypto.KeyObject)
        const pair = compat.generateKeyPairSync('ed448')
        assert.strictEqual(Object.getPrototypeOf(pair.privateKey), Object.getPrototypeOf(crypto.generateKeyPairSync('ed448').privateKey))
    })

    it('changes nothing of node:crypto, of the prototypes of the runtime and of its globals, contained (in this process)', async (): Promise<void> => {
        const snapshot: (crypto: unknown, util: unknown, threads: unknown) => { entries: unknown[] } = new Function(`return ${SNAPSHOT_SOURCE}`)()
        const compare: (before: unknown, after: unknown) => string[] = new Function(`return ${COMPARE_SOURCE}`)()
        const uses: (compat: CompatCrypto, crypto: unknown) => Record<string, unknown> = new Function(`return ${USES_SOURCE}`)()
        const before = snapshot(crypto, util, threads)
        //No warning (the copy reads every member of node:crypto, its getters too)
        const warnings: string[] = []
        const warned = (warning: Error): void => void warnings.push(`${warning.name} ${(warning as { code?: string }).code} ${warning.message}`)
        process.on('warning', warned)
        //Contained here, though Node.js has the algorithms: its keys made in JavaScript (the routing of the patch)
        const compat: CompatCrypto = containedCrypto()
        const results: Record<string, unknown> = uses(compat, crypto)
        const {checked, ...values} = results
        //crypto.hash() from Node.js 21.7
        assert.deepStrictEqual(values, {...EXPECTED, ...typeof (crypto as { hash?: unknown }).hash === 'function' ? {} : {oneShot: 'no crypto.hash'}})
        assert.deepStrictEqual(checked, {sm3: true, ed448: true, encrypted: 'ec'})
        //Its key objects are of node:crypto (instanceof), on prototypes of their own
        const ed448 = compat.generateKeyPairSync('ed448')
        assert.ok(ed448.privateKey instanceof crypto.KeyObject)
        assert.notStrictEqual(Object.getPrototypeOf(ed448.privateKey), Object.getPrototypeOf(crypto.generateKeyPairSync('ed448').privateKey))
        assert.strictEqual(ed448.privateKey.asymmetricKeyType, 'ed448')
        assert.ok(ed448.publicKey.equals(compat.createPublicKey({key: compat.exportKey(ed448.publicKey, {type: 'spki', format: 'der'}) as Buffer, format: 'der', type: 'spki'})))
        assert.deepStrictEqual(compare(before, snapshot(crypto, util, threads)), [])
        await new Promise((resolve): void => void setImmediate(resolve))
        process.off('warning', warned)
        assert.deepStrictEqual(warnings, [])
    })

    it('changes nothing of node:crypto, of the prototypes and of the globals of Bun and Electron, and has their algorithms', {skip: !runtimes().length && 'neither Bun nor Electron on this machine'}, (): void => {
        const directory: string = mkdtempSync(path.join(tmpdir(), 'lakutata-compat-'))
        try {
            const compatModule: string = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'exports', 'Compat.js')).href
            const script: string = path.join(directory, 'compat.mjs')
            //Bun completes the prototype of its readable streams when node:stream is first imported (the ciphers import it)
            writeFileSync(script, `import crypto from 'node:crypto'
import util from 'node:util'
import threads from 'node:worker_threads'
import 'node:stream'
const warnings = []
process.on('warning', (warning) => warnings.push(warning.name + ' ' + warning.code + ' ' + warning.message))
const snapshot = ${SNAPSHOT_SOURCE}
const compare = ${COMPARE_SOURCE}
const uses = ${USES_SOURCE}
const before = snapshot(crypto, util, threads)
const {compatCrypto} = await import(${JSON.stringify(compatModule)})
const compat = compatCrypto()
const results = uses(compat, crypto)
await new Promise((resolve) => setTimeout(resolve, 20))
console.log(JSON.stringify({warnings, results, differences: compare(before, snapshot(crypto, util, threads)), contained: compat.createHash !== crypto.createHash && Object.getPrototypeOf(compat.generateKeyPairSync('ed448').privateKey) !== Object.getPrototypeOf(crypto.generateKeyPairSync('ed25519').privateKey)}))
//Exits once the output is written: a pipe takes it by parts
process.stdout.write('', () => process.exit(0))
`)
            for (const runtime of runtimes()) {
                const child = spawnSync(runtime.command, [script], {env: runtime.env, encoding: 'utf8', timeout: 120000})
                const line: string | undefined = child.stdout.split('\n').find((entry: string): boolean => entry.startsWith('{'))
                assert.ok(line, `${runtime.name}: ${child.stdout}${child.stderr}`)
                const {warnings, results, differences, contained} = JSON.parse(line)
                assert.deepStrictEqual(warnings, [], runtime.name)
                const {checked, ...values} = results
                assert.deepStrictEqual(values, EXPECTED, runtime.name)
                //Where the runtime lacks the algorithm, nothing to check it by
                for (const [name, value] of Object.entries(checked as Record<string, unknown>)) assert.ok(value === true || value === 'ec' || value === 'lacked', `${runtime.name} ${name}: ${String(value)}`)
                assert.deepStrictEqual(differences, [], runtime.name)
                assert.strictEqual(contained, true, runtime.name)
            }
        } finally {
            rmSync(directory, {recursive: true, force: true})
        }
    })
})

