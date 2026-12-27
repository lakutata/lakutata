import {after, before, describe, it} from 'node:test'
import assert from 'node:assert'
import {execFileSync, spawnSync} from 'node:child_process'
import crypto from 'node:crypto'
import {lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import util from 'node:util'
import {deflateSync} from 'node:zlib'
import {buildExecutable, buildInstaller, bundleProject, programName} from '../index.js'
import {BUN_VERSION, builderBun} from '../lib/Executable.js'
import {applicationIcon, decodePng, encodePng, icnsFile, icoFile, ICO_SIZES, resize, type Image} from '../lib/Icons.js'
import {binaryArchitectures, nodeGyp} from '../lib/nwjs/Addons.js'
import {tarProgram} from '../lib/Processes.js'
import {writeAddon} from './support/Fixture.js'
import {utilsNativesProgram} from './support/UtilsNatives.js'
import {keysProgram} from './support/KeysProgram.js'
import {compareKeyScenarios, EVALUATOR, type KeyScenarioResult, keyScenarios} from './support/KeyScenarios.js'
import {gapComparison} from './support/GapScenarios.js'
import {smComparison} from './support/SmScenarios.js'

/**
 * The scenarios of the WebCrypto of @lakutata/crypto-compat (its tests, built with it)
 */
interface WebCryptoSupport {
    WEBCRYPTO_EVALUATOR: string
    webCryptoFixtures(subtle: unknown, iv: string): Promise<unknown>
    webCryptoScenarios(fixtures: unknown, seed: number, iv: string, features: { getPublicKey: boolean, supports: boolean }): { label: string }[]
    compareWebCrypto(scenarios: unknown[], expected: unknown[], actual: unknown[], reference: unknown): string[]
    webReference(): Promise<unknown>
}

const require: NodeJS.Require = createRequire(import.meta.url)

/**
 * Why the tests making executables are skipped: the Bun of the builder is not installed (or does not run here)
 */
const NO_BUN: string | false = await builderBun().then((): false => false, (error: Error): string => error.message)

/**
 * Whether electron-builder (and Electron) are installed and electron-builder runs on this Node.js: the installers of the
 * Electron applications are made by it (electron-builder 26 requires ES modules, from Node.js 20.19 and 22.12)
 */
const ELECTRON_BUILDER: boolean = ((): boolean => {
    try {
        require.resolve('electron/package.json')
        require('electron-builder')
        return true
    } catch {
        return false
    }
})()

describe('The builder of the applications', (): void => {

    let project: string

    /**
     * Write a file of the project
     * @param file
     * @param content
     */
    function write(file: string, content: string): void {
        mkdirSync(path.dirname(path.join(project, file)), {recursive: true})
        writeFileSync(path.join(project, file), content)
    }

    before((): void => {
        project = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-'))
        //An application reading its resource where the packed applications are told it is (resourcesPath of lakutata)
        write('package.json', JSON.stringify({name: '@acme/reader', version: '1.0.0', main: 'build/index.js', lakutata: {resources: [{from: 'data', to: 'texts'}]}}))
        write('data/hello.txt', 'Hello')
        write('build/index.js', `const resources = globalThis[Symbol.for('lakutata.packaged')].resources()
console.log(require('./words.js') + ' ' + require('node:fs').readFileSync(require('node:path').join(resources, 'texts', 'hello.txt'), 'utf8'))`)
        write('build/words.js', `module.exports = 'read'`)
    })

    after((): void => rmSync(project, {recursive: true, force: true}))

    it('names the program after the bin of the package, else its name without its scope', (): void => {
        assert.strictEqual(programName({name: '@acme/reader', bin: {read: 'index.js'}}), 'read')
        assert.strictEqual(programName({name: '@acme/reader'}), 'reader')
    })

    it('bundles the application, its resources next to it', async (): Promise<void> => {
        const result = await bundleProject({project: project})
        assert.strictEqual(result.outfile, path.join(project, 'dist', 'reader.cjs'))
        assert.deepStrictEqual(result.resources, ['texts'])
        assert.strictEqual(result.resourcesDirectory, path.join(project, 'dist', 'reader.resources'))
        assert.strictEqual(execFileSync(process.execPath, [result.outfile], {cwd: tmpdir()}).toString().trim(), 'read Hello')
    })

    it('bundles in the syntax of the version of Node.js given, else in the one of the Node.js running the build; compiled by Bun, in the one of Bun', async (): Promise<void> => {
        write('build/static.js', `class Counter { static { console.log('static') } }\nnew Counter()\n`)
        const current = await bundleProject({project: project, entry: 'build/static.js', outfile: path.join(project, 'dist', 'current.cjs'), minify: false})
        //A static block (Node.js 16.11) written for Node.js 14
        const older = await bundleProject({project: project, entry: 'build/static.js', outfile: path.join(project, 'dist', 'older.cjs'), minify: false, node: '14'})
        assert.match(readFileSync(current.outfile, 'utf8'), /static \{/)
        assert.doesNotMatch(readFileSync(older.outfile, 'utf8'), /static \{/)
        assert.strictEqual(execFileSync(process.execPath, [older.outfile], {cwd: tmpdir()}).toString().trim(), 'static')
        //Compiled by Bun: the version of Node.js does not lower it
        const compiled = await bundleProject({project: project, entry: 'build/static.js', outfile: path.join(project, 'dist', 'compiled.cjs'), node: '14', compile: true})
        assert.match(readFileSync(compiled.outfile, 'utf8'), /static \{/)
    })

    it('compiles the executable into machine code with Bun, in a directory, which runs without Node.js', {skip: NO_BUN}, async (): Promise<void> => {
        const result = await buildExecutable({project: project})
        assert.strictEqual(result.runtime, `Bun ${BUN_VERSION}`)
        assert.strictEqual(result.directory, path.join(project, 'dist', 'reader'))
        assert.deepStrictEqual(readdirSync(result.directory).sort(), [path.basename(result.file), 'resources'].sort())
        assert.strictEqual(execFileSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}}).toString().trim(), 'read Hello')
    })

    it('gives the executables the ciphers Bun lacks (ChaCha20-Poly1305, AES-CCM, AES key wrap), in their threads, as Node.js has them', {skip: NO_BUN}, async (): Promise<void> => {
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-ciphers-'))
        try {
            const file = (name: string, content: string): void => {
                mkdirSync(path.dirname(path.join(application, name)), {recursive: true})
                writeFileSync(path.join(application, name), content)
            }
            file('package.json', JSON.stringify({name: 'ciphers', version: '1.0.0', main: 'build/index.js'}))
            file('build/index.js', `const crypto = require('node:crypto')
const {Worker} = require('node:worker_threads')
const key = Buffer.alloc(32, 7)
const out = {}
const aead = crypto.createCipheriv('chacha20-poly1305', key, Buffer.alloc(12, 3))
aead.setAAD(Buffer.from('header'))
out.chacha = Buffer.concat([aead.update('a message of the main thread'), aead.final()]).toString('hex') + ':' + aead.getAuthTag().toString('hex')
const ccm = crypto.createCipheriv('aes-256-ccm', key, Buffer.alloc(13, 2), {authTagLength: 8})
ccm.setAAD(Buffer.from('header'), {plaintextLength: 5})
out.ccm = Buffer.concat([ccm.update('hello'), ccm.final()]).toString('hex') + ':' + ccm.getAuthTag().toString('hex')
out.wrap = crypto.createCipheriv('id-aes128-wrap', key.subarray(0, 16), Buffer.from('a6a6a6a6a6a6a6a6', 'hex')).update(Buffer.alloc(16, 9)).toString('hex')
out.listed = crypto.getCiphers().includes('chacha20-poly1305') && crypto.getCiphers().includes('aes-128-ccm')
const worker = new Worker(require('node:path').join(__dirname, 'worker.js'), {workerData: out.chacha})
worker.once('message', (plain) => {
    out.worker = plain
    //A worker started from a string of code (strict), and its own worker: each one encrypts and decrypts
    const roundTrip = "function roundTrip(name) { const crypto = require('node:crypto'); const key = Buffer.alloc(32, 5), nonce = Buffer.alloc(12, 6); const cipher = crypto.createCipheriv(name, key, nonce); const sealed = Buffer.concat([cipher.update('in a worker'), cipher.final()]); const decipher = crypto.createDecipheriv(name, key, nonce); decipher.setAuthTag(cipher.getAuthTag()); return Buffer.concat([decipher.update(sealed), decipher.final()]).toString() + ' ' + (function () { return this === undefined })() }"
    const evaluated = new Worker("'use strict'; " + roundTrip + "; const {Worker, parentPort} = require('node:worker_threads'); const inner = new Worker(" + JSON.stringify(roundTrip + "; require('node:worker_threads').parentPort.postMessage(roundTrip('chacha20-poly1305'))") + ", {eval: true}); inner.once('message', (result) => parentPort.postMessage([roundTrip('chacha20-poly1305'), result]))", {eval: true})
    evaluated.once('message', (results) => {
        out.evaluated = results
        console.log(JSON.stringify(out))
    })
})
`)
            file('build/worker.js', `const {parentPort, workerData} = require('node:worker_threads')
const [ciphertext, tag] = workerData.split(':')
const decipher = require('node:crypto').createDecipheriv('chacha20-poly1305', Buffer.alloc(32, 7), Buffer.alloc(12, 3))
decipher.setAAD(Buffer.from('header'))
decipher.setAuthTag(Buffer.from(tag, 'hex'))
parentPort.postMessage(Buffer.concat([decipher.update(Buffer.from(ciphertext, 'hex')), decipher.final()]).toString())
`)
            const expected: Record<string, unknown> = JSON.parse(execFileSync(process.execPath, [path.join(application, 'build', 'index.js')]).toString())
            assert.strictEqual(expected.worker, 'a message of the main thread')
            //The outer worker strict, the inner one not
            assert.deepStrictEqual(expected.evaluated, ['in a worker true', 'in a worker false'])
            const result = await buildExecutable({project: application})
            assert.deepStrictEqual(JSON.parse(execFileSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}}).toString()), expected)
            //Left out on purpose: an error with the reason
            file('build/index.js', `try { require('node:crypto').createCipheriv('des-ede3-cfb', Buffer.alloc(24), Buffer.alloc(8)) } catch (error) { console.log(error.code + ' ' + error.message) }`)
            const left = await buildExecutable({project: application})
            assert.match(execFileSync(left.file, [], {cwd: tmpdir(), env: {PATH: ''}}).toString(), /^ERR_CRYPTO_UNKNOWN_CIPHER The cipher des-ede3-cfb is not available in the executables compiled by Bun: Triple DES/)
        } finally {
            rmSync(application, {recursive: true, force: true})
        }
    })

    //Fixed expectations: the comparisons of the other tests leave these behaviours out where the Node.js running them
    //lacks them
    it('gives the executables the behaviours of node:crypto of Node.js 24.24: single updates, CCM without the update, the PSS salt, the signatures as strings, SM2 on ECDH objects', {skip: NO_BUN}, async (): Promise<void> => {
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-followed-'))
        try {
            mkdirSync(path.join(application, 'build'), {recursive: true})
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'followed', version: '1.0.0', main: 'build/index.js'}))
            writeFileSync(path.join(application, 'build', 'index.js'), `const crypto = require('node:crypto')
const out = {}
const outcome = (call) => { try { const value = call(); return Buffer.isBuffer(value) ? 'buffer' : String(value) } catch { return 'error' } }
const kek = Buffer.alloc(16, 7), iv = Buffer.from('a6a6a6a6a6a6a6a6', 'hex')
const wrap = crypto.createCipheriv('id-aes128-wrap', kek, iv)
wrap.update(Buffer.alloc(16, 1))
out.wrapSecond = outcome(() => wrap.update(Buffer.alloc(16, 1)))
out.wrapEndAlone = outcome(() => crypto.createCipheriv('id-aes128-wrap', kek, iv).final())
const xts = crypto.createCipheriv('aes-128-xts', Buffer.concat([Buffer.alloc(16, 5), Buffer.alloc(16, 7)]), Buffer.alloc(16, 6))
xts.update(Buffer.alloc(32, 1))
out.xtsSecond = outcome(() => xts.update(Buffer.alloc(32, 1)))
const ccm = crypto.createCipheriv('aes-128-ccm', Buffer.alloc(16, 9), Buffer.alloc(12, 3), {authTagLength: 16})
ccm.final()
out.ccmEmptyTag = ccm.getAuthTag().toString('hex')
const chacha = crypto.createCipheriv('chacha20-poly1305', Buffer.alloc(32), Buffer.alloc(12))
chacha.update(Buffer.from('text'))
out.chachaAadAfterText = outcome(() => chacha.setAAD(Buffer.from('late')))
const {privateKey, publicKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 1024})
out.publicKey = publicKey.export({type: 'spki', format: 'pem'})
out.pss = crypto.sign('sha256', Buffer.from('signed'), {key: privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING}).toString('hex')
out.pssObject = crypto.createSign('sha256').update('signed').sign({key: privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING}).toString('hex')
const ed = crypto.generateKeyPairSync('ed25519')
const signature = crypto.sign(null, Buffer.from('signed'), ed.privateKey)
out.verifyArrayBuffer = outcome(() => crypto.verify(null, Buffer.from('signed'), ed.publicKey, signature.buffer.slice(signature.byteOffset, signature.byteOffset + signature.length)))
out.verifyString = outcome(() => crypto.verify(null, Buffer.from('signed'), ed.publicKey, 'not a signature'))
const sm2 = crypto.createECDH('SM2')
sm2.generateKeys()
out.sm2Secret = outcome(() => sm2.computeSecret(crypto.createECDH('SM2').generateKeys()))
console.log(JSON.stringify(out))
`)
            const result = await buildExecutable({project: application})
            const out = JSON.parse(execFileSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}}).toString())
            assert.deepStrictEqual([out.wrapSecond, out.wrapEndAlone, out.xtsSecond, out.chachaAadAfterText, out.sm2Secret], ['error', 'error', 'error', 'error', 'error'])
            //The tag of an empty message, as Node.js gives it for an empty update
            const ccm = crypto.createCipheriv('aes-128-ccm', Buffer.alloc(16, 9), Buffer.alloc(12, 3), {authTagLength: 16})
            ccm.update(Buffer.alloc(0))
            ccm.final()
            assert.strictEqual(out.ccmEmptyTag, ccm.getAuthTag().toString('hex'))
            //The largest salt length: Node.js checks it, not the length of the digest
            for (const signature of [out.pss, out.pssObject]) {
                assert.strictEqual(crypto.verify('sha256', Buffer.from('signed'), {key: out.publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 128 - 32 - 2}, Buffer.from(signature, 'hex')), true)
                assert.strictEqual(crypto.verify('sha256', Buffer.from('signed'), {key: out.publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32}, Buffer.from(signature, 'hex')), false)
            }
            assert.deepStrictEqual([out.verifyArrayBuffer, out.verifyString], ['true', 'false'])
        } finally {
            rmSync(application, {recursive: true, force: true})
        }
    })

    it('lets the helpers of utils use the natives of Bun in the executables, with the results of their JavaScript', {skip: NO_BUN}, async (): Promise<void> => {
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-natives-'))
        try {
            //The builds of utils: the CommonJS one where require() finds it, the ES module one next to it
            const utilsCjs: string = require.resolve('@lakutata/utils')
            const utilsEsm: string = path.join(path.dirname(utilsCjs), '..', '..', 'esm', 'exports', 'Utils.js')
            mkdirSync(path.join(application, 'build'), {recursive: true})
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'natives', version: '1.0.0', main: 'build/index.js'}))
            writeFileSync(path.join(application, 'build', 'index.js'), utilsNativesProgram(utilsEsm, utilsCjs))
            const result = await buildExecutable({project: application})
            const report: { differences: string[], counts: Record<string, number>, kept: boolean } = JSON.parse(execFileSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}, maxBuffer: 1 << 24}).toString())
            assert.deepStrictEqual(report.differences, [])
            //Each native used, by the inputs it gives the results of the JavaScript for
            for (const name of ['escapeHTML', 'xxHash32', 'xxHash64', 'order', 'satisfies', 'JSON5', 'YAML.parse', 'YAML.stringify', 'TOML.stringify', 'XML.stringify']) assert.ok(report.counts[name] > 0, `${name}: ${JSON.stringify(report.counts)}`)
            //UUID.v7, which and the readers of TOML and XML keep their JavaScript, so do the inputs Bun reads otherwise
            for (const name of ['randomUUIDv7', 'which', 'TOML.parse', 'XML.parse']) assert.strictEqual(report.counts[name], 0, name)
            assert.ok(report.kept, 'a native called for an input kept to the JavaScript')
        } finally {
            rmSync(application, {recursive: true, force: true})
        }
    })

    it('gives the executables the keys Bun lacks (Ed448, X448, EC on secp256k1 and brainpool r1, RSA-PSS), as Node.js has them', {skip: NO_BUN}, async (): Promise<void> => {
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-keys-'))
        try {
            const message: Buffer = crypto.randomBytes(40)
            const ec = (curve: string): crypto.KeyPairKeyObjectResult => crypto.generateKeyPairSync('ec', {namedCurve: curve})
            //saltLength is a number, which the typings of Node.js declare a string
            const pss = (options: object): crypto.KeyPairKeyObjectResult => crypto.generateKeyPairSync('rsa-pss', {modulusLength: 1024, ...options} as unknown as crypto.RSAPSSKeyPairKeyObjectOptions)
            const specs: { name: string, pair: crypto.KeyPairKeyObjectResult, algorithm?: string | null, options?: Record<string, unknown>, peer?: crypto.KeyObject }[] = [
                {name: 'ed448', pair: crypto.generateKeyPairSync('ed448'), algorithm: null, options: {}},
                {name: 'x448', pair: crypto.generateKeyPairSync('x448'), peer: crypto.generateKeyPairSync('x448').publicKey},
                {name: 'secp256k1', pair: ec('secp256k1'), algorithm: 'sha256', options: {dsaEncoding: 'ieee-p1363'}, peer: ec('secp256k1').publicKey},
                {name: 'brainpoolP256r1', pair: ec('brainpoolP256r1'), algorithm: 'sha384', options: {}},
                {name: 'brainpoolP384r1', pair: ec('brainpoolP384r1'), algorithm: 'sha512', options: {}, peer: ec('brainpoolP384r1').publicKey},
                {name: 'brainpoolP512r1', pair: ec('brainpoolP512r1'), algorithm: 'sha256', options: {}},
                {name: 'rsa-pss', pair: pss({}), algorithm: 'sha256', options: {saltLength: 32}},
                {name: 'rsa-pss restricted', pair: pss({hashAlgorithm: 'sha384', saltLength: 40}), algorithm: 'sha384', options: {}}
            ]
            const keys: Record<string, Record<string, unknown>> = {}
            for (const {name, pair, algorithm, options, peer} of specs) {
                const fixture: Record<string, unknown> = {
                    pkcs8: pair.privateKey.export({type: 'pkcs8', format: 'pem'}),
                    pkcs8der: pair.privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64'),
                    spki: pair.publicKey.export({type: 'spki', format: 'pem'}),
                    encrypted: pair.privateKey.export({type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'secret'})
                }
                if (['ed448', 'x448', 'secp256k1'].includes(name)) fixture.jwk = pair.privateKey.export({format: 'jwk'})
                if (pair.privateKey.asymmetricKeyType === 'ec') fixture.sec1 = pair.privateKey.export({type: 'sec1', format: 'pem'})
                if (options) Object.assign(fixture, {algorithm: algorithm, options: options, signature: crypto.sign(algorithm!, message, {key: pair.privateKey, ...options} as crypto.SignKeyObjectInput).toString('hex')})
                if (peer) fixture.peer = peer.export({type: 'spki', format: 'pem'})
                keys[name] = fixture
            }
            const ecdhFixtures: Record<string, { privateKey: string, peer: string }> = {}
            const ecdhNode: Record<string, { node: crypto.ECDH, peer: crypto.ECDH }> = {}
            for (const curve of ['secp256k1', 'brainpoolP256r1']) {
                const node: crypto.ECDH = crypto.createECDH(curve)
                node.generateKeys()
                const peer: crypto.ECDH = crypto.createECDH(curve)
                peer.generateKeys()
                ecdhNode[curve] = {node: node, peer: peer}
                ecdhFixtures[curve] = {privateKey: node.getPrivateKey('hex'), peer: peer.getPublicKey('hex')}
            }
            const generate: [string, object | undefined][] = [['ed448', undefined], ['x448', undefined], ['ec', {namedCurve: 'secp256k1'}], ['ec', {namedCurve: 'brainpoolP384r1'}], ['rsa-pss', {modulusLength: 1024, hashAlgorithm: 'sha256', saltLength: 32}]]
            mkdirSync(path.join(application, 'build'), {recursive: true})
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'keys', version: '1.0.0', main: 'build/index.js'}))
            writeFileSync(path.join(application, 'build', 'index.js'), keysProgram(JSON.stringify({message: message.toString('hex'), keys: keys, ecdh: ecdhFixtures, generate: generate})))
            const result = await buildExecutable({project: application})
            const out = JSON.parse(execFileSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}, maxBuffer: 1 << 26}).toString())
            //Each key checked, its failures gathered: all of them told at once
            const failures: string[] = []
            for (const {name, pair, algorithm, options, peer} of specs) {
                try {
                    const imports: Record<string, unknown> = out.imports[name]
                    //The members of a JWK in the order of Node.js 24.24: kty first in those of OKP, as the runtime's
                    const okp: boolean = name === 'ed448' || name === 'x448'
                    assert.deepStrictEqual(imports, {
                        pkcs8: true, spki: true, der: true, encrypted: true, derived: true, reexported: true,
                        jwk: keys[name].jwk ? true : null, sec1: keys[name].sec1 ? true : null,
                        jwkMembers: keys[name].jwk ? okp ? ['kty', 'crv', 'x', 'd'] : Object.keys(keys[name].jwk as object) : null,
                        type: pair.privateKey.asymmetricKeyType,
                        details: JSON.stringify(pair.publicKey.asymmetricKeyDetails, (key: string, value: unknown): unknown => typeof value === 'bigint' ? value.toString() : value)
                    }, name)
                    if (options) {
                        assert.deepStrictEqual(out.verified[name], [true, false, true], name)
                        assert.ok(crypto.verify(algorithm!, message, {key: pair.publicKey, ...options} as crypto.VerifyKeyObjectInput, Buffer.from(out.signatures[name], 'hex')), name)
                        if (algorithm) {
                            assert.ok(crypto.verify(algorithm, message, {key: pair.publicKey, ...options} as crypto.VerifyKeyObjectInput, Buffer.from(out.signatures[`${name} stream`][0], 'hex')), name)
                            assert.strictEqual(out.signatures[`${name} stream`][1], true, name)
                        }
                    }
                    if (peer) assert.strictEqual(out.secrets[name], crypto.diffieHellman({privateKey: pair.privateKey, publicKey: peer}).toString('hex'), name)
                } catch (error) {
                    failures.push(`${name}: ${(error as Error).message}`)
                }
            }
            assert.deepStrictEqual(failures, [])
            //The pairs it generates are pairs Node.js reads, signs with and checks
            for (const [label, exported] of Object.entries(out.generated) as [string, { pkcs8: string, spki: string, publicKey?: string, privateKey?: string }][]) {
                const privateKey: crypto.KeyObject = crypto.createPrivateKey(exported.privateKey ? {key: exported.privateKey, passphrase: 'pw'} : exported.pkcs8)
                const publicKey: crypto.KeyObject = crypto.createPublicKey(exported.publicKey ?? exported.spki)
                assert.ok(crypto.createPublicKey(privateKey).equals(publicKey), label)
                const type: string = privateKey.asymmetricKeyType!
                if (type === 'x448') continue
                const algorithm: string | null = type === 'ed448' ? null : 'sha256'
                assert.ok(crypto.verify(algorithm, message, publicKey, crypto.sign(algorithm, message, privateKey)), label)
            }
            assert.strictEqual(crypto.createPrivateKey(out.generated['rsa-pss {"modulusLength":1024,"hashAlgorithm":"sha256","saltLength":32}'].pkcs8).asymmetricKeyDetails!.saltLength, 32)
            for (const [curve, {node, peer}] of Object.entries(ecdhNode)) {
                const ecdh = out.ecdh[curve]
                assert.deepStrictEqual([ecdh.publicKey, ecdh.secret, ecdh.converted, ecdh.prototype], [node.getPublicKey('hex', 'compressed'), node.computeSecret(peer.getPublicKey()).toString('hex'), peer.getPublicKey('hex', 'hybrid'), true], curve)
                assert.strictEqual(ecdh.generated[1], peer.computeSecret(Buffer.from(ecdh.generated[0], 'hex')).toString('hex'), curve)
            }
            assert.deepStrictEqual(out.objects, {
                instance: true, tag: '[object KeyObject]', isKeyObject: [true, true, false], equals: [true, false, false, true], type: ['private', 'public'],
                native: true, curves: [true, true, true, true, true], shape: ['createPrivateKey', 1, false, 3]
            })
            //The RSA encryption refuses an RSA-PSS key as Node.js does
            const pssKey: crypto.KeyObject = crypto.createPublicKey(keys['rsa-pss'].spki as string)
            assert.strictEqual(out.errors.encrypt, ((): string => {
                try {
                    crypto.publicEncrypt(pssKey, Buffer.from('x'))
                    return 'no error'
                } catch (error) {
                    return `error ${(error as { code?: string }).code} ${(error as Error).message}`
                }
            })())
            assert.match(out.errors.clone, /cannot be sent to another thread/)
            for (const guarded of ['workerData', 'port', 'parentPort']) assert.match(out.errors[guarded], /cannot be sent to another thread/, guarded)
            //The WebCrypto of Node.js: no CryptoKey of the curves it has not
            assert.strictEqual(out.errors.toCryptoKey, 'error 9 Unrecognized namedCurve')
            assert.match(out.errors.post, /cannot be sent to another thread/)
            assert.strictEqual(out.errors.jwk, 'error ERR_CRYPTO_JWK_UNSUPPORTED_CURVE Unsupported JWK EC curve: brainpoolP256r1.')
            assert.strictEqual(out.errors.mixed, 'error ERR_CRYPTO_INCOMPATIBLE_KEY Incompatible key types for Diffie-Hellman: ec and ed25519')
        } finally {
            rmSync(application, {recursive: true, force: true})
        }
    })

    it('gives the executables the keys Bun lacks with the results of Node.js, on seeded scenarios run on the natives of Bun', {skip: NO_BUN}, async (): Promise<void> => {
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-key-scenarios-'))
        try {
            const {fixtures, scenarios} = keyScenarios(crypto, 20261226, 60)
            const run: (crypto: unknown, fixtures: unknown, scenarios: unknown) => Promise<KeyScenarioResult[]> = new Function(`return ${EVALUATOR}`)()
            const expected: KeyScenarioResult[] = await run(crypto, fixtures, scenarios)
            mkdirSync(path.join(application, 'build'), {recursive: true})
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'scenarios', version: '1.0.0', main: 'build/index.js'}))
            writeFileSync(path.join(application, 'build', 'index.js'), `const run = ${EVALUATOR}\nrun(require('node:crypto'), ${JSON.stringify(fixtures)}, ${JSON.stringify(scenarios)}).then((results) => console.log(JSON.stringify(results)))\n`)
            const result = await buildExecutable({project: application})
            const actual: KeyScenarioResult[] = JSON.parse(execFileSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}, maxBuffer: 1 << 26}).toString())
            assert.strictEqual(actual.length, scenarios.length)
            const {REFERENCE} = await import(pathToFileURL(path.join(path.dirname(createRequire(import.meta.url).resolve('@lakutata/crypto-compat/package.json')), 'dist', 'esm', 'tests', 'support', 'Reference.js')).href)
            assert.deepStrictEqual(compareKeyScenarios(crypto, fixtures, scenarios, expected, actual, REFERENCE), [])
            //Each kind of result compared, its errors and its values
            assert.ok(expected.filter((entry: KeyScenarioResult): boolean => entry.error !== undefined).length > 200 && expected.filter((entry: KeyScenarioResult): boolean => entry.error === undefined).length > 600)
        } finally {
            rmSync(application, {recursive: true, force: true})
        }
    })

    it('gives the executables SM3, SM4 and SM2, and the keys of Bun with SM3 and SM4, with the results of Node.js, in their threads', {skip: NO_BUN || (Number(process.versions.node.split('.')[0]) < 24 && 'the OpenSSL of Node.js 24, which the patch follows')}, async (): Promise<void> => {
        const comparison = await smComparison(20261226)
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-sm-'))
        try {
            mkdirSync(path.join(application, 'build'), {recursive: true})
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'sm', version: '1.0.0', main: 'build/index.js'}))
            writeFileSync(path.join(application, 'build', 'index.js'), comparison.program)
            writeFileSync(path.join(application, 'build', 'input.js'), comparison.inputModule)
            const result = await buildExecutable({project: application})
            const child = spawnSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}, maxBuffer: 1 << 28})
            const stdout: string = child.stdout.toString()
            const line: string | undefined = stdout.split('\n').find((entry: string): boolean => entry.startsWith('RESULTS '))
            assert.ok(line, stdout.slice(0, 2000) + child.stderr.toString().slice(0, 2000))
            const {differences, runtime, samples, compared} = comparison.compare(JSON.parse(line.slice('RESULTS '.length)))
            assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
            //The differences of the runtime, each of a kind named, and the scenarios of the behaviours of Node.js 24.24 the
            //Node.js of the tests lacks or the package does not follow yet (the errors are compared by their presence, not
            //by their words)
            const named: string[] = ['Bun hash arguments', 'Bun Hmac digest', 'Bun base64 beyond Latin-1']
            assert.deepStrictEqual(Object.keys(runtime).filter((name: string): boolean => !named.includes(name) && !name.startsWith('left out: ')).map((name: string): string => `${name}: ${samples[name]}`), [], JSON.stringify(runtime))
            assert.ok(compared.hashes > 1000 && compared.ciphers > 400 && compared.digests > 1500 && compared.encryption > 1000, JSON.stringify(compared))
        } finally {
            rmSync(application, {recursive: true, force: true})
        }
    })

    it('gives the executables the ciphers and digests Bun lacks, the keys encrypted with them, DSA and the decryption of PKCS #1 v1.5, with the results of Node.js, in their threads', {skip: NO_BUN || (Number(process.versions.node.split('.')[0]) < 24 && 'the OpenSSL of Node.js 24, which the patch follows')}, async (): Promise<void> => {
        const comparison = await gapComparison(20261226)
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-gaps-'))
        try {
            mkdirSync(path.join(application, 'build'), {recursive: true})
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'gaps', version: '1.0.0', main: 'build/index.js'}))
            writeFileSync(path.join(application, 'build', 'index.js'), comparison.program)
            writeFileSync(path.join(application, 'build', 'input.js'), comparison.inputModule)
            const result = await buildExecutable({project: application})
            const child = spawnSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}, maxBuffer: 1 << 28})
            const stdout: string = child.stdout.toString()
            const line: string | undefined = stdout.split('\n').find((entry: string): boolean => entry.startsWith('RESULTS '))
            assert.ok(line, stdout.slice(0, 2000) + child.stderr.toString().slice(0, 2000))
            const {differences, runtime, samples, compared} = comparison.compare(JSON.parse(line.slice('RESULTS '.length)))
            assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
            //The differences of the runtime, each of a kind named, and the scenarios of the behaviours of Node.js 24.24 the
            //Node.js of the tests lacks or the package does not follow yet (the errors are compared by their presence, not
            //by their words)
            const named: string[] = ['Bun hash arguments', 'Bun Hmac digest', 'Bun base64 beyond Latin-1']
            assert.deepStrictEqual(Object.keys(runtime).filter((name: string): boolean => !named.includes(name) && !name.startsWith('left out: ')).map((name: string): string => `${name}: ${samples[name]}`), [], JSON.stringify(runtime))
            assert.ok(compared.ciphers > 3000 && compared.hashes > 1000 && compared.encryption > 1000 && compared.dsa > 500 && compared.rsa > 100 && compared.signatures > 1500 && compared.validSignatures > 200, JSON.stringify(compared))
        } finally {
            rmSync(application, {recursive: true, force: true})
        }
    })

    it('bundles compatCrypto(): its copy where the runtime of the bundle lacks the algorithms (Bun), without node_modules; node:crypto itself in the executables', {skip: NO_BUN}, async (): Promise<void> => {
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-compat-'))
        const run: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-compat-run-'))
        try {
            mkdirSync(path.join(application, 'build'), {recursive: true})
            mkdirSync(path.join(application, 'node_modules', '@lakutata'), {recursive: true})
            symlinkSync(path.dirname(createRequire(import.meta.url).resolve('@lakutata/crypto-compat/package.json')), path.join(application, 'node_modules', '@lakutata', 'crypto-compat'), 'dir')
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'compat', version: '1.0.0', main: 'build/index.js', type: 'module'}))
            writeFileSync(path.join(application, 'build', 'index.js'), `import crypto from 'node:crypto'
import {compatCrypto} from '@lakutata/crypto-compat/compat'
const compat = compatCrypto()
const pair = compat.generateKeyPairSync('ed448')
const sm2 = compat.generateKeyPairSync('ec', {namedCurve: 'SM2'})
console.log(JSON.stringify({
    verified: compat.verify(null, Buffer.from('m'), pair.publicKey, compat.sign(null, Buffer.from('m'), pair.privateKey)),
    sm3: compat.createHash('sm3').update('abc').digest('hex'),
    exported: compat.exportKey(sm2.privateKey, {type: 'pkcs8', format: 'pem', cipher: 'sm4-cbc', passphrase: 'pw'}).startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'),
    contained: Object.getPrototypeOf(pair.privateKey) !== Object.getPrototypeOf(crypto.generateKeyPairSync('ed25519').privateKey)
}))
`)
            const expected = (contained: boolean): Record<string, unknown> => ({verified: true, sm3: '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0', exported: true, contained: contained})
            //The bundle, alone in a directory, run by Node.js (node:crypto itself) and by Bun (the copy)
            const bundle = await bundleProject({project: application})
            const copied: string = path.join(run, path.basename(bundle.outfile))
            writeFileSync(copied, readFileSync(bundle.outfile))
            assert.deepStrictEqual(JSON.parse(execFileSync(process.execPath, [copied], {cwd: run}).toString()), expected(false))
            assert.deepStrictEqual(JSON.parse(execFileSync((await builderBun()).command, [copied], {cwd: run}).toString()), expected(true))
            //The executable: node:crypto patched, compatCrypto() is it
            const result = await buildExecutable({project: application})
            assert.deepStrictEqual(JSON.parse(execFileSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}}).toString()), expected(false))
        } finally {
            rmSync(application, {recursive: true, force: true})
            rmSync(run, {recursive: true, force: true})
        }
    })

    it('gives the executables and the bundles run by Bun the API of @lakutata/security: SM4, ChaCha20-Poly1305, Ed448, secp256k1, SM2, X448, SM3, checked by Node.js', {skip: NO_BUN}, async (): Promise<void> => {
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-security-'))
        const run: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-security-run-'))
        try {
            const security: typeof import('@lakutata/security') = await import('@lakutata/security')
            mkdirSync(path.join(application, 'build'), {recursive: true})
            mkdirSync(path.join(application, 'node_modules', '@lakutata'), {recursive: true})
            symlinkSync(path.dirname(createRequire(import.meta.url).resolve('@lakutata/security/package.json')), path.join(application, 'node_modules', '@lakutata', 'security'), 'dir')
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'security', version: '1.0.0', main: 'build/index.js', type: 'module'}))
            const ed448 = await security.generateSigningKeys('ed448')
            const x448 = await security.generateAgreementKeys('x448')
            const sm2 = await security.generateSigningKeys('sm2')
            const key: string = 'a key of the test of the builder'
            const fixtures = {sm4: security.encryptByKey('from Node.js', key, {algorithm: 'sm4'}), chacha: security.encryptByKey('from Node.js', key, {algorithm: 'chacha20-poly1305'}), signature: security.sign('from Node.js', ed448.privateKey), sm2: security.encryptBySM2('from Node.js', sm2.publicKey)}
            writeFileSync(path.join(application, 'build', 'index.js'), `import * as security from '@lakutata/security'
const fixtures = ${JSON.stringify(fixtures)}, ed448 = ${JSON.stringify(ed448)}, x448 = ${JSON.stringify(x448)}, sm2 = ${JSON.stringify(sm2)}, key = ${JSON.stringify(key)}
//The bundles are CommonJS: no top-level await
;(async () => {
const secp256k1 = await security.generateSigningKeys('ecdsa-secp256k1')
const agreement = await security.generateAgreementKeys('x448')
console.log(JSON.stringify({
    decrypted: [security.decryptByKey(fixtures.sm4, key).toString(), security.decryptByKey(fixtures.chacha, key).toString(), security.decryptBySM2(fixtures.sm2, sm2.privateKey).toString()],
    verified: security.verifySignature('from Node.js', fixtures.signature, ed448.publicKey),
    sm4: security.encryptByKey('from the executable', key, {algorithm: 'sm4'}),
    password: await security.encryptByPassword('from the executable', 'a passphrase', {algorithm: 'sm4'}),
    ed448: security.sign('from the executable', ed448.privateKey),
    secp256k1: {publicKey: secp256k1.publicKey, signature: security.sign('from the executable', secp256k1.privateKey)},
    sm2: security.sign('from the executable', sm2.privateKey, {userId: 'executable'}),
    agreement: {publicKey: agreement.publicKey, key: security.deriveSharedKey(agreement.privateKey, x448.publicKey).toString('hex')},
    sm3: security.hash('abc', 'sm3')
}))
})()
`)
            const check = async (output: any): Promise<void> => {
                assert.deepStrictEqual(output.decrypted, ['from Node.js', 'from Node.js', 'from Node.js'])
                assert.strictEqual(output.verified, true)
                assert.strictEqual(security.decryptByKey(output.sm4, key).toString(), 'from the executable')
                assert.strictEqual((await security.decryptByPassword(output.password, 'a passphrase')).toString(), 'from the executable')
                assert.ok(security.verifySignature('from the executable', output.ed448, ed448.publicKey))
                assert.ok(security.verifySignature('from the executable', output.secp256k1.signature, output.secp256k1.publicKey))
                assert.ok(security.verifySignature('from the executable', output.sm2, sm2.publicKey, {userId: 'executable'}))
                assert.strictEqual(security.deriveSharedKey(x448.privateKey, output.agreement.publicKey).toString('hex'), output.agreement.key)
                assert.strictEqual(output.sm3, security.hash('abc', 'sm3'))
            }
            const result = await buildExecutable({project: application})
            await check(JSON.parse(execFileSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}, maxBuffer: 1 << 24}).toString()))
            //The bundle for Node.js run by Bun, alone in a directory: the algorithms Bun lacks from the copy of compatCrypto()
            const bundle = await bundleProject({project: application, outfile: path.join(application, 'dist', 'node.cjs')})
            const copied: string = path.join(run, 'node.cjs')
            writeFileSync(copied, readFileSync(bundle.outfile))
            await check(JSON.parse(execFileSync((await builderBun()).command, [copied], {cwd: run, maxBuffer: 1 << 24}).toString()))
        } finally {
            rmSync(application, {recursive: true, force: true})
            rmSync(run, {recursive: true, force: true})
        }
    })

    it('gives the executables the WebCrypto of Ed448, X448 and AES-OCB with the results of Node.js, on the natives of Bun', {skip: NO_BUN || (typeof (globalThis as { SubtleCrypto?: { supports?: unknown } }).SubtleCrypto?.supports !== 'function' && 'the WebCrypto of Node.js 24')}, async (): Promise<void> => {
        //The scenarios of the tests of @lakutata/crypto-compat, which run them through its patch in Node.js
        const support: WebCryptoSupport = await import(pathToFileURL(path.join(path.dirname(createRequire(import.meta.url).resolve('@lakutata/crypto-compat/package.json')), 'dist', 'esm', 'tests', 'support', 'WebCryptoScenarios.js')).href)
        const iv: string = '00112233445566778899aabb'
        const subtle = crypto.webcrypto.subtle as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
        const fixtures: unknown = await support.webCryptoFixtures(subtle, iv)
        const scenarios: { label: string }[] = support.webCryptoScenarios(fixtures, 20261226, iv, {getPublicKey: true, supports: true})
        const environment: string = `{
            call: (method, ...args) => crypto.webcrypto.subtle[method](...args),
            supports: (...args) => SubtleCrypto.supports(...args),
            keyObject: (der, type) => type === 'pkcs8' ? crypto.createPrivateKey({key: Buffer.from(der), format: 'der', type}) : crypto.createPublicKey({key: Buffer.from(der), format: 'der', type}),
            secretKeyObject: (bytes) => crypto.createSecretKey(bytes),
            fromCryptoKey: (key) => crypto.KeyObject.from(key),
            isCryptoKey: (value) => value instanceof CryptoKey,
            isKeyObject: (value) => value instanceof crypto.KeyObject
        }`
        const run: (environment: unknown, fixtures: unknown, scenarios: unknown) => Promise<unknown[]> = new Function('crypto', `return ${support.WEBCRYPTO_EVALUATOR}`)(crypto)
        const expected: unknown[] = await run(new Function('crypto', `return ${environment}`)(crypto), fixtures, scenarios)
        //What a CryptoKey of Node.js shows, and signs through node:crypto
        const pkcs8: string = (fixtures as { keys: Record<string, { pkcs8: string }> }).keys.ed1.pkcs8
        const nativeKey: unknown = await subtle.importKey('pkcs8', Buffer.from(pkcs8, 'hex'), 'Ed448', false, ['sign'])
        const nativeSignature: string = crypto.sign(null, Buffer.from('m'), nativeKey as crypto.KeyObject).toString('hex')
        const application: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-webcrypto-'))
        try {
            mkdirSync(path.join(application, 'build'), {recursive: true})
            writeFileSync(path.join(application, 'package.json'), JSON.stringify({name: 'webcrypto', version: '1.0.0', main: 'build/index.js'}))
            writeFileSync(path.join(application, 'build', 'index.js'), `const crypto = require('node:crypto')
const util = require('node:util')
const {Worker, MessageChannel} = require('node:worker_threads')
const tryIt = (call) => { try { call(); return 'no error' } catch (error) { return error.name + ' ' + error.message } }
const run = ${support.WEBCRYPTO_EVALUATOR}
const fixtures = ${JSON.stringify(fixtures)}
run(${environment}, fixtures, ${JSON.stringify(scenarios)}).then(async (results) => {
    const key = await crypto.subtle.importKey('pkcs8', Buffer.from(fixtures.keys.ed1.pkcs8, 'hex'), 'Ed448', false, ['sign'])
    console.log(key)
    const keyObject = crypto.KeyObject.from(key)
    const extra = {
        inspect: util.inspect(key), nested: util.inspect({key}, {depth: 0}), tag: Object.prototype.toString.call(key),
        types: [util.types.isCryptoKey(key), util.types.isKeyObject(key), util.types.isKeyObject(keyObject), util.types.isCryptoKey(keyObject)],
        signature: crypto.sign(null, Buffer.from('m'), key).toString('hex'),
        clone: tryIt(() => structuredClone({nested: [key]})),
        port: tryIt(() => new MessageChannel().port1.postMessage(new Set([key]))),
        workerData: tryIt(() => new Worker('1', {eval: true, workerData: {key}})),
        hmac: (await crypto.subtle.sign('HMAC', await crypto.subtle.generateKey({name: 'HMAC', hash: 'SHA-256'}, false, ['sign']), Buffer.from('m'))).byteLength,
        //A worker started from a string of code, whose patch runs from the source of the start of the threads
        worker: await new Promise((resolve, reject) => {
            const worker = new Worker("const {parentPort} = require('node:worker_threads'); const util = require('node:util'); (async () => { const pair = await crypto.subtle.generateKey('Ed448', false, ['sign', 'verify']); const data = new Uint8Array([1, 2, 3]); const signature = await crypto.subtle.sign('Ed448', pair.privateKey, data); parentPort.postMessage({verified: await crypto.subtle.verify('Ed448', pair.publicKey, signature, data), length: signature.byteLength, type: pair.privateKey.type, usages: pair.privateKey.usages, shown: util.inspect(pair.publicKey), isCryptoKey: util.types.isCryptoKey(pair.privateKey)}) })().catch((error) => parentPort.postMessage({error: error.message}))", {eval: true})
            let received
            worker.once('message', (message) => { received = message })
            worker.once('error', reject)
            worker.once('exit', () => resolve(received))
        })
    }
    console.log('RESULTS ' + JSON.stringify({results, extra}))
    process.exit(0)
})
`)
            const result = await buildExecutable({project: application})
            const child = spawnSync(result.file, [], {cwd: tmpdir(), env: {PATH: ''}, maxBuffer: 1 << 26})
            const stdout: string = child.stdout.toString()
            const line: string | undefined = stdout.split('\n').find((entry: string): boolean => entry.startsWith('RESULTS '))
            assert.ok(line, stdout + child.stderr.toString())
            const {results, extra} = JSON.parse(line.slice('RESULTS '.length))
            assert.strictEqual(results.length, scenarios.length)
            //The differences of the runtime, each checked: Bun writes the members of its JWKs in the order of their names
            //(a JWK wrapped by AES-OCB is then another text of the same key)
            type Shown = { method: string, args: any[] }
            type Outcome = { value?: { $buffer?: string }, error?: { name?: string, message?: string } }
            const secrets: Record<string, { raw?: string }> = (fixtures as { keys: Record<string, { raw?: string }> }).keys
            const ownOfBun = async (scenario: Shown, want: Outcome, got: Outcome): Promise<string | undefined> => {
                if (scenario.method === 'wrapKey' && scenario.args[0] === 'jwk' && scenario.args[3]?.name === 'AES-OCB' && want.value?.$buffer && got.value?.$buffer) {
                    const key = await subtle.importKey('raw-secret', Buffer.from(secrets[scenario.args[2].$key].raw!, 'hex'), 'AES-OCB', false, ['decrypt'])
                    const unwrapped = async (hex: string): Promise<Record<string, unknown>> => JSON.parse(Buffer.from(await subtle.decrypt({name: 'AES-OCB', iv: Buffer.from(scenario.args[3].iv.$hex, 'hex')}, key, Buffer.from(hex, 'hex')) as ArrayBuffer).toString())
                    const [theirs, ours] = [await unwrapped(want.value.$buffer), await unwrapped(got.value.$buffer)]
                    return JSON.stringify(Object.keys(ours)) === JSON.stringify(Object.keys(ours).sort()) && util.isDeepStrictEqual(theirs, ours) ? 'Bun JWK member order' : undefined
                }
                return undefined
            }
            const runtime: Record<string, number> = {}
            const kept: number[] = []
            const reference: unknown = await support.webReference()
            for (const [index, scenario] of scenarios.entries()) {
                const differs: boolean = support.compareWebCrypto([scenario], [expected[index]], [results[index]], reference).length > 0
                const name: string | undefined = differs ? await ownOfBun(scenario as unknown as Shown, expected[index] as Outcome, results[index]) : undefined
                if (name) runtime[name] = (runtime[name] ?? 0) + 1
                else kept.push(index)
            }
            assert.deepStrictEqual(support.compareWebCrypto(kept.map((index: number): unknown => scenarios[index]), kept.map((index: number): unknown => expected[index]), kept.map((index: number): unknown => results[index]), reference), [])
            assert.ok(Object.values(runtime).reduce((sum: number, count: number): number => sum + count, 0) < 10, JSON.stringify(runtime))
            //What the executables alone show: their CryptoKeys printed, checked, signing through node:crypto, kept in their thread
            const shown: string = util.inspect(nativeKey)
            assert.ok(stdout.startsWith(`${shown}\n`), stdout.slice(0, 300))
            const {clone, port, workerData, ...others} = extra
            for (const refused of [clone, port, workerData]) assert.match(refused, /^DataCloneError A key made in JavaScript in the executables compiled by Bun cannot be sent to another thread/)
            const publicKey = await subtle.importKey('spki', Buffer.from((fixtures as { keys: Record<string, { spki: string }> }).keys.ed1.spki, 'hex'), 'Ed448', true, ['verify'])
            assert.deepStrictEqual(others, {
                inspect: shown, nested: util.inspect({key: nativeKey}, {depth: 0}), tag: '[object CryptoKey]', types: [true, false, true, false], signature: nativeSignature, hmac: 32,
                worker: {verified: true, length: 114, type: 'private', usages: ['sign'], shown: util.inspect(publicKey), isCryptoKey: true}
            })
            //The warnings of Node.js for its experimental algorithms, once in each thread which uses them
            const stderr: string = child.stderr.toString()
            for (const [name, threads] of [['Ed448', 2], ['X448', 1]] as const) assert.strictEqual(stderr.split(`ExperimentalWarning: The ${name} Web Crypto API algorithm is an experimental feature and might change at any time`).length, threads + 1, stderr)
        } finally {
            rmSync(application, {recursive: true, force: true})
        }
    })

    it('makes the installers of macOS: the package of its installer, the archive of the directory', {skip: (process.platform !== 'darwin' && 'made on macOS') || NO_BUN}, async (): Promise<void> => {
        write('package.json', JSON.stringify({
            name: '@acme/reader', version: '1.2.3', description: 'Reads', main: 'build/index.js', bin: {read: 'build/index.js'},
            lakutata: {resources: [{from: 'data', to: 'texts'}], installer: {name: 'reader', appId: 'com.acme.reader', service: {env: {PORT: '18080'}, args: ['--serve']}}}
        }))
        const result = await buildInstaller({project: project})
        const arch: string = process.arch
        assert.deepStrictEqual(result.files.map(({target, file}): string => `${target} ${path.basename(file)}`), [`pkg reader-1.2.3-${arch}.pkg`, `tar.gz reader-1.2.3-darwin-${arch}.tar.gz`])
        //Its payload: the application in /usr/local/lib, its program in the PATH, its service
        const expanded: string = path.join(project, 'expanded')
        execFileSync('pkgutil', ['--expand-full', result.files[0].file, expanded])
        const component: string = path.join(expanded, readdirSync(expanded).find((name: string): boolean => name.endsWith('.pkg'))!)
        const payload: string = path.join(component, 'Payload')
        assert.deepStrictEqual(readdirSync(path.join(payload, 'usr', 'local', 'lib', 'reader')).sort(), ['read', 'resources', 'uninstall'])
        assert.strictEqual(readlinkSync(path.join(payload, 'usr', 'local', 'bin', 'read')), '../lib/reader/read')
        const daemon: string = path.join(payload, 'Library', 'LaunchDaemons', 'com.acme.reader.plist')
        execFileSync('plutil', ['-lint', daemon])
        const job = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', daemon]).toString())
        assert.deepStrictEqual(job.ProgramArguments.slice(3), ['/usr/local/lib/reader/read', '--serve'])
        assert.strictEqual(job.UserName, '_reader')
        assert.deepStrictEqual(job.KeepAlive, {SuccessfulExit: false})
        assert.strictEqual(job.RunAtLoad, true)
        assert.strictEqual(job.WorkingDirectory, '/usr/local/var/lib/reader')
        //Installed on the Macs of the architecture of the program only
        assert.match(readFileSync(path.join(expanded, 'Distribution'), 'utf8'), new RegExp(`hostArchitectures="${arch === 'arm64' ? 'arm64' : 'x86_64'}"`))
        //Enabled and started by the installation
        assert.match(readFileSync(path.join(component, 'Scripts', 'postinstall'), 'utf8'), /\nlaunchctl enable system\/com\.acme\.reader\nlaunchctl bootout system\/com\.acme\.reader/)
        //Its scripts are sh, its program runs from the payload
        execFileSync('sh', ['-n', path.join(component, 'Scripts', 'postinstall')])
        execFileSync('sh', ['-n', path.join(payload, 'usr', 'local', 'lib', 'reader', 'uninstall')])
        assert.match(readFileSync(path.join(component, 'Scripts', 'postinstall'), 'utf8'), /PORT="18080"/)
        assert.ok(lstatSync(path.join(payload, 'usr', 'local', 'lib', 'reader', 'read')).mode & 0o111)
        assert.strictEqual(execFileSync(path.join(payload, 'usr', 'local', 'lib', 'reader', 'read'), [], {cwd: tmpdir(), env: {PATH: ''}}).toString().trim(), 'read Hello')
    })

    it('disables at its installation a service of macOS which does not start with the system, restarted by its upgrades when it runs', {skip: (process.platform !== 'darwin' && 'made on macOS') || NO_BUN}, async (): Promise<void> => {
        write('package.json', JSON.stringify({
            name: 'reader', version: '1.2.3', main: 'build/index.js',
            lakutata: {installer: {mac: {targets: ['pkg']}, service: {autoStart: false}}}
        }))
        const result = await buildInstaller({project: project})
        const expanded: string = path.join(project, 'expanded-manual')
        rmSync(expanded, {recursive: true, force: true})
        execFileSync('pkgutil', ['--expand-full', result.files[0].file, expanded])
        const component: string = path.join(expanded, readdirSync(expanded).find((name: string): boolean => name.endsWith('.pkg'))!)
        const postinstall: string = readFileSync(path.join(component, 'Scripts', 'postinstall'), 'utf8')
        execFileSync('sh', ['-n', path.join(component, 'Scripts', 'postinstall')])
        //What the installation does comes from the preinstall script
        assert.match(readFileSync(path.join(component, 'Scripts', 'preinstall'), 'utf8'), /lakutata_action=upgrade; else lakutata_action=install/)
        assert.match(postinstall, /\nif launchctl print system\/reader >\/dev\/null 2>&1; then\n {4}launchctl bootout system\/reader[\s\S]*\n {4}launchctl bootstrap system \/Library\/LaunchDaemons\/reader\.plist\nelif \[ "\$lakutata_action" = install \]; then\n {4}launchctl disable system\/reader\nfi\n/)
        assert.doesNotMatch(postinstall, /launchctl enable/)
    })

    it('makes the zip archive of the directory of an application of Windows, which the tar of Windows reads', {skip: (process.platform !== 'win32' && 'made on Windows') || NO_BUN}, async (): Promise<void> => {
        write('package.json', JSON.stringify({
            name: '@acme/reader', version: '1.2.3', main: 'build/index.js', bin: {read: 'build/index.js'},
            lakutata: {resources: [{from: 'data', to: 'texts'}], installer: {name: 'reader'}}
        }))
        const result = await buildInstaller({project: project, targets: ['zip'], outdir: path.join(project, 'out-win')})
        const base: string = `reader-1.2.3-win-${process.arch}`
        assert.deepStrictEqual(result.files.map(({target, file}): string => `${target} ${path.basename(file)}`), [`zip ${base}.zip`])
        //A zip archive (its first header starts with PK), whose program runs once extracted
        assert.strictEqual(readFileSync(result.files[0].file).subarray(0, 2).toString('latin1'), 'PK')
        const unpacked: string = path.join(project, 'unpacked-win')
        mkdirSync(unpacked)
        execFileSync(tarProgram(), ['-xf', result.files[0].file, '-C', unpacked])
        assert.strictEqual(execFileSync(path.join(unpacked, base, 'read.exe'), [], {cwd: tmpdir()}).toString().trim(), 'read Hello')
    })

    it('compiles with the Bun of its own dependencies, at the version it declares for every platform', async (): Promise<void> => {
        const manifest: Record<string, any> = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'))
        const packages: [string, string][] = Object.entries(manifest.optionalDependencies as Record<string, string>).filter(([name]): boolean => name.startsWith('@oven/bun-'))
        assert.strictEqual(packages.length, 8)
        for (const [name, version] of packages) assert.strictEqual(version, BUN_VERSION, name)
        assert.strictEqual((await builderBun()).version, BUN_VERSION)
    })

    it('refuses the options of the earlier builders, telling what to do', async (): Promise<void> => {
        for (const [name, value] of [['runtime', 'bun'], ['compile', true], ['layout', 'directory'], ['nodeProgram', 'node'], ['minify', true]] as const) {
            await assert.rejects(buildExecutable({project: project, [name]: value} as Parameters<typeof buildExecutable>[0]), new RegExp(`The option ${name} of buildExecutable is no more: `))
        }
        await assert.rejects(buildInstaller({project: project, nodeProgram: 'node'} as Parameters<typeof buildInstaller>[0]), /The option nodeProgram of buildInstaller is no more/)
    })

    it('checks the runtime of the installers: node, electron or nwjs; refuses the compile of the earlier builders', async (): Promise<void> => {
        const installer = (config: Record<string, unknown>): void => write('package.json', JSON.stringify({name: 'reader', version: '1.0.0', main: 'build/index.js', lakutata: {installer: config}}))
        installer({runtime: 'bun'})
        await assert.rejects(buildInstaller({project: project}), /The runtime of the installers \(lakutata\.installer\.runtime\) must be one of node, electron, nwjs: "bun" is not\. The executable of the runtime node is the application compiled into machine code by Bun/)
        for (const config of [{compile: true}, {runtime: 'node', compile: false}, {runtime: 'electron', compile: true}]) {
            installer(config)
            await assert.rejects(buildInstaller({project: project}), /lakutata\.installer\.compile is no more: the executable of the runtime node is always compiled into machine code by Bun/)
        }
    })

    it('makes the installers of an Electron application for another architecture, its native addons built for it', {skip: !ELECTRON_BUILDER && 'electron-builder is not installed, or does not run on this Node.js'}, async (): Promise<void> => {
        const other: string = process.arch === 'arm64' ? 'x64' : 'arm64'
        const desk: string = mkdtempSync(path.join(tmpdir(), 'lakutata-electron-arch-'))
        try {
            const file = (name: string, content: string | Buffer): void => {
                mkdirSync(path.dirname(path.join(desk, name)), {recursive: true})
                writeFileSync(path.join(desk, name), content)
            }
            //The header of a native binary of the platform for an architecture
            const binary = (arch: string): Buffer => {
                const content: Buffer = Buffer.alloc(128)
                if (process.platform === 'darwin') {
                    content.writeUInt32LE(0xfeedfacf, 0)
                    content.writeUInt32LE(arch === 'arm64' ? 0x0100000c : 0x01000007, 4)
                } else if (process.platform === 'win32') {
                    content.write('MZ', 0)
                    content.writeUInt32LE(0x40, 0x3c)
                    content.write('PE\0\0', 0x40)
                    content.writeUInt16LE(arch === 'arm64' ? 0xaa64 : 0x8664, 0x44)
                } else {
                    content.writeUInt32BE(0x7f454c46, 0)
                    content.writeUInt16LE(arch === 'arm64' ? 183 : 62, 18)
                }
                return content
            }
            //Its Electron and electron-builder the ones of the repository (the Electron of the machine)
            for (const name of ['electron', 'electron-builder']) {
                mkdirSync(path.join(desk, 'node_modules'), {recursive: true})
                symlinkSync(path.dirname(require.resolve(`${name}/package.json`)), path.join(desk, 'node_modules', name), 'junction')
            }
            const manifest = (main: string): void => file('package.json', JSON.stringify({
                name: 'arch-desk', productName: 'Arch Desk', version: '1.0.0', description: 'Tells its architecture', author: 'Acme <ops@acme.test>', main: main,
                homepage: 'https://acme.test', license: 'MIT', lakutata: {installer: {runtime: 'electron', appId: 'test.acme.archdesk'}}
            }))
            const build = (targets: string[] = ['zip']) => buildInstaller({project: desk, arch: other, targets: targets, outdir: path.join(desk, 'out')})
            //A native package of the machine only
            file('node_modules/machine-addon/package.json', JSON.stringify({name: 'machine-addon', version: '1.0.0', main: 'index.js'}))
            file('node_modules/machine-addon/index.js', 'module.exports = require(\'./build/Release/addon.node\')\n')
            file('node_modules/machine-addon/build/Release/addon.node', binary(process.arch))
            file('build/machine.js', `const {app} = require('electron')\nexports.load = () => require('machine-addon')\napp.whenReady().then(() => app.quit())\n`)
            manifest('build/machine.js')
            await assert.rejects(buildInstaller({project: desk, arch: 'mips', targets: ['zip'], outdir: path.join(desk, 'out')}), /The architecture of the Electron application "mips" \(--arch\) must be one of/)
            await assert.rejects(build(), new RegExp(`The native addons of machine-addon are not built for ${other}`))
            //A package whose builds are its platform packages (sharp): the one of the machine only, then the one of the
            //architecture beside it
            const platformPackage = (arch: string): void => {
                const name: string = `@fake/sharp-${process.platform}-${arch}`
                file(`node_modules/${name}/package.json`, JSON.stringify({name: name, version: '1.0.0', os: [process.platform], cpu: [arch], main: 'sharp.node'}))
                file(`node_modules/${name}/sharp.node`, binary(arch))
            }
            const optional: Record<string, string> = Object.fromEntries(['arm64', 'x64'].map((arch: string): [string, string] => [`@fake/sharp-${process.platform}-${arch}`, '1.0.0']))
            file('node_modules/fake-sharp/package.json', JSON.stringify({name: 'fake-sharp', version: '1.0.0', main: 'index.js', optionalDependencies: optional}))
            file('node_modules/fake-sharp/index.js', 'module.exports = () => require(`@fake/sharp-${process.platform}-${process.arch}`)\n')
            platformPackage(process.arch)
            file('build/sharp.js', `const {app} = require('electron')\nexports.load = () => require('fake-sharp')\napp.whenReady().then(() => app.quit())\n`)
            manifest('build/sharp.js')
            await assert.rejects(build(), new RegExp(`The native addons of @fake/sharp-${process.platform}-${process.arch} are not built for ${other}`))
            platformPackage(other)
            //An addon built for the architecture (node-gyp --arch: the compilers of macOS build both)
            const addon: boolean = process.platform === 'darwin'
            if (addon) {
                writeAddon((name: string, content: string): void => file(name.replace(/^addon\//, 'node_modules/hello-addon/'), content))
                execFileSync(process.execPath, [nodeGyp(desk), 'rebuild', `--arch=${other}`], {cwd: path.join(desk, 'node_modules', 'hello-addon'), stdio: 'ignore'})
                assert.deepStrictEqual(binaryArchitectures(readFileSync(path.join(desk, 'node_modules', 'hello-addon', 'build', 'Release', 'addon.node'))), [other])
            }
            file('build/index.js', `const {app} = require('electron')
exports.sharp = () => require('fake-sharp')
const addon = ${addon ? 'require(\'hello-addon\').arch()' : '\'none\''}
app.whenReady().then(() => {
    console.log('arch ' + process.arch + ' addon ' + addon)
    app.quit()
})
`)
            manifest('build/index.js')
            const result = await build(process.platform === 'darwin' ? ['zip', 'dmg'] : ['zip'])
            assert.strictEqual(result.executable!.platform, `${process.platform}-${other}`)
            assert.deepStrictEqual(result.executable!.native.sort(), ['fake-sharp', ...addon ? ['hello-addon'] : []])
            const zip: string = result.files.find((made): boolean => made.file.endsWith('.zip'))!.file
            const unpacked: string = path.join(desk, 'unpacked')
            mkdirSync(unpacked)
            if (process.platform === 'darwin') execFileSync('ditto', ['-x', '-k', zip, unpacked])
            else execFileSync(process.platform === 'win32' ? tarProgram() : 'unzip', process.platform === 'win32' ? ['-xf', zip, '-C', unpacked] : ['-q', zip, '-d', unpacked])
            const program: string = process.platform === 'darwin' ? path.join(unpacked, 'Arch Desk.app', 'Contents', 'MacOS', 'Arch Desk') : path.join(unpacked, process.platform === 'win32' ? 'Arch Desk.exe' : 'arch-desk')
            assert.deepStrictEqual(binaryArchitectures(readFileSync(program)), [other])
            if (process.platform === 'darwin') {
                assert.ok(result.files.some((made): boolean => made.target === 'dmg'))
                //An Electron of Intel runs on Apple silicon (Rosetta), with its addon of Intel
                if (other === 'x64') assert.match(execFileSync(program, [], {timeout: 120000}).toString(), /arch x64 addon x64/)
            }
        } finally {
            rmSync(desk, {recursive: true, force: true})
        }
    })

    it('checks the scripts of the installers: their moments, their files, the installers running them', async (): Promise<void> => {
        const platform: string = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'
        const installer = (config: Record<string, unknown>): void => write('package.json', JSON.stringify({name: 'reader', version: '1.0.0', main: 'build/index.js', lakutata: {installer: {[platform]: config}}}))
        installer({scripts: {afterinstall: 'scripts/after.sh'}})
        await assert.rejects(buildInstaller({project: project}), new RegExp(`The script lakutata\\.installer\\.${platform}\\.scripts\\.afterinstall is not one of preinstall, postinstall, preremove, postremove`))
        installer({scripts: {postinstall: 'scripts/missing.ps1'}})
        await assert.rejects(buildInstaller({project: project}), /\(scripts\/missing\.ps1\) does not exist/)
        if (platform !== 'linux') {
            installer({[platform === 'mac' ? 'pkg' : 'msi']: {nativeScripts: {postinstall: 'scripts/missing.sh'}}})
            await assert.rejects(buildInstaller({project: project, targets: [platform === 'mac' ? 'pkg' : 'msi']}), /the native scripts are the ones of the packages of Linux/)
        }
        //The options of the installers which are not made are checked too
        const other: string = {mac: 'pkg', win: 'msi', linux: 'rpm'}[platform]!
        installer({[other]: {scripts: {postinstall: `scripts/missing.${platform === 'win' ? 'ps1' : 'sh'}`}}})
        await assert.rejects(buildInstaller({project: project, targets: [platform === 'win' ? 'zip' : 'tar.gz']}), new RegExp(`lakutata\\.installer\\.${platform}\\.${other}\\.scripts\\.postinstall \\(scripts/missing\\.(sh|ps1)\\) does not exist`))
        if (platform !== 'linux') {
            installer({[other]: {nativeScripts: {postinstall: 'scripts/missing.sh'}}})
            await assert.rejects(buildInstaller({project: project, targets: [platform === 'win' ? 'zip' : 'tar.gz']}), (error: Error): boolean => /the native scripts are the ones of the packages of Linux lakutata makes \(deb, rpm, apk, archlinux\)$/.test(error.message))
        }
        //The user of the service is a name of user (or an account of Windows)
        write('package.json', JSON.stringify({name: 'reader', version: '1.0.0', main: 'build/index.js', lakutata: {installer: {service: {user: 'nobody; rm -rf /'}}}}))
        await assert.rejects(buildInstaller({project: project}), /The user of the service "nobody; rm -rf \/" must be/)
        if (platform === 'win') {
            write('scripts/postinstall.sh', 'true')
            installer({scripts: {postinstall: 'scripts/postinstall.sh'}})
            await assert.rejects(buildInstaller({project: project}), /must be a script of PowerShell \(\.ps1\)/)
        }
    })

    it('runs the scripts of the application from the package of macOS: given what it does, the directory of the application', {skip: (process.platform !== 'darwin' && 'made on macOS') || NO_BUN}, async (): Promise<void> => {
        //Run by their interpreters, their lines as they are written
        for (const hook of ['preinstall', 'postinstall', 'preremove', 'postremove']) write(`scripts/${hook}.sh`, `#!/bin/bash\necho "${hook} $1 $LAKUTATA_INSTALL_DIR \${BASH_VERSION:+bash}" >> "$HOOKS_LOG" # it's 'quoted'\n`)
        write('package.json', JSON.stringify({
            name: 'reader', version: '1.0.0', main: 'build/index.js',
            lakutata: {installer: {mac: {scripts: {preinstall: 'scripts/preinstall.sh', postinstall: 'scripts/preinstall.sh', preremove: 'scripts/preremove.sh', postremove: 'scripts/postremove.sh'}, pkg: {scripts: {postinstall: 'scripts/postinstall.sh'}}}}}
        }))
        const result = await buildInstaller({project: project})
        assert.ok(result.warnings.includes('Some scripts of the application are not run by their installers: tar.gz (preinstall, postinstall, preremove, postremove)'), result.warnings.join('\n'))
        const expanded: string = path.join(project, 'expanded-scripts')
        rmSync(expanded, {recursive: true, force: true})
        execFileSync('pkgutil', ['--expand-full', result.files[0].file, expanded])
        const component: string = path.join(expanded, readdirSync(expanded).find((name: string): boolean => name.endsWith('.pkg'))!)
        const uninstall: string = path.join(component, 'Payload', 'usr', 'local', 'lib', 'reader', 'uninstall')
        for (const script of [path.join(component, 'Scripts', 'preinstall'), path.join(component, 'Scripts', 'postinstall'), uninstall]) execFileSync('sh', ['-n', script])
        //The installation (no service: run as the user): the preinstall script tells the postinstall one what it does
        const log: string = path.join(project, 'hooks.log')
        const temporary: string = mkdtempSync(path.join(tmpdir(), 'lakutata-installer-temp-'))
        const env = {...process.env, HOOKS_LOG: log, INSTALLER_TEMP: temporary}
        for (const script of ['preinstall', 'postinstall']) execFileSync(path.join(component, 'Scripts', script), [], {env: env})
        rmSync(temporary, {recursive: true, force: true})
        //The postinstall script of the package replaces the one of the platform
        assert.deepStrictEqual(readFileSync(log, 'utf8').trim().split('\n'), ['preinstall install /usr/local/lib/reader bash', 'postinstall install /usr/local/lib/reader bash'])
        //The removal runs its scripts (its uninstall script, as root)
        assert.match(readFileSync(uninstall, 'utf8'), /# scripts\/preremove\.sh\n[\s\S]*echo "preremove \$1 \$LAKUTATA_INSTALL_DIR \$\{BASH_VERSION:\+bash\}" >> "\$HOOKS_LOG" # it's 'quoted'\n[\s\S]*\/bin\/bash "\$lakutata_script" remove/)
    })

    it('reads the PNG images of every kind: gray, palette, transparent colors, 16 bits', (): void => {
        //A PNG of rows already filtered (filter None)
        const png = (width: number, height: number, depth: number, type: number, rows: Buffer[], chunks: [string, Buffer][] = []): Buffer => {
            const header: Buffer = Buffer.alloc(13)
            header.writeUInt32BE(width, 0)
            header.writeUInt32BE(height, 4)
            header[8] = depth
            header[9] = type
            //A chunk, its CRC left empty (not checked by the decoder)
            const chunk = (name: string, data: Buffer): Buffer => {
                const length: Buffer = Buffer.alloc(4)
                length.writeUInt32BE(data.length)
                return Buffer.concat([length, Buffer.from(name, 'latin1'), data, Buffer.alloc(4)])
            }
            const data: Buffer = deflateSync(Buffer.concat(rows.map((row: Buffer): Buffer => Buffer.concat([Buffer.from([0]), row]))))
            return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), ...chunks.map(([name, value]): Buffer => chunk(name, value)), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))])
        }
        const pixel = (image: Image, x: number, y: number): number[] => [...image.pixels.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)]
        //Gray of 8 bits, its black transparent (tRNS)
        const gray: Image = decodePng(png(2, 1, 8, 0, [Buffer.from([0, 200])], [['tRNS', Buffer.from([0, 0])]]))
        assert.deepStrictEqual([pixel(gray, 0, 0), pixel(gray, 1, 0)], [[0, 0, 0, 0], [200, 200, 200, 255]])
        //A palette of 4 bits, its second color half transparent
        const palette: Image = decodePng(png(3, 1, 4, 3, [Buffer.from([0x01, 0x20])], [['PLTE', Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255])], ['tRNS', Buffer.from([255, 128])]]))
        assert.deepStrictEqual([pixel(palette, 0, 0), pixel(palette, 1, 0), pixel(palette, 2, 0)], [[255, 0, 0, 255], [0, 255, 0, 128], [0, 0, 255, 255]])
        //Gray of 2 bits, scaled to 8 bits
        assert.deepStrictEqual(pixel(decodePng(png(1, 1, 2, 0, [Buffer.from([0xc0])])), 0, 0), [255, 255, 255, 255])
        //RGB of 16 bits
        assert.deepStrictEqual(pixel(decodePng(png(1, 1, 16, 2, [Buffer.from([0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc])])), 0, 0), [0x12, 0x56, 0x9a, 255])
        //RGBA, encoded and decoded
        const image: Image = {width: 2, height: 2, pixels: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])}
        assert.deepStrictEqual(decodePng(encodePng(image)), image)
        assert.throws((): unknown => decodePng(Buffer.from('GIF89a'), 'logo.gif'), /logo\.gif is not a PNG image/)
    })

    it('makes the icons of each platform from an image: resized, their transparent edges keeping their colors', (): void => {
        //A red square on a transparent background
        const size: number = 512
        const pixels: Buffer = Buffer.alloc(size * size * 4)
        for (let y = 128; y < 384; y++) for (let x = 128; x < 384; x++) pixels.set([255, 0, 0, 255], (y * size + x) * 4)
        const image: Image = {width: size, height: size, pixels: pixels}
        const small: Image = resize(image, 16)
        assert.deepStrictEqual([...small.pixels.subarray((8 * 16 + 8) * 4, (8 * 16 + 8) * 4 + 4)], [255, 0, 0, 255])
        assert.deepStrictEqual([...small.pixels.subarray(0, 4)], [0, 0, 0, 0])
        //The pixels covering the edge are red, half transparent (not darkened)
        const edge: Image = resize(image, 3)
        assert.deepStrictEqual([...edge.pixels.subarray(0, 3)], [255, 0, 0])
        assert.ok(edge.pixels[3] > 0 && edge.pixels[3] < 255)
        //Windows: its sizes, the bitmaps (BITMAPINFOHEADER) and the PNG of 256
        const ico: Buffer = icoFile(image)
        assert.strictEqual(ico.readUInt16LE(2), 1)
        assert.strictEqual(ico.readUInt16LE(4), ICO_SIZES.length)
        ICO_SIZES.forEach((iconSize: number, index: number): void => {
            const entry: number = 6 + index * 16
            assert.strictEqual(ico[entry], iconSize >= 256 ? 0 : iconSize)
            const data: Buffer = ico.subarray(ico.readUInt32LE(entry + 12), ico.readUInt32LE(entry + 12) + ico.readUInt32LE(entry + 8))
            if (iconSize >= 256) assert.strictEqual(decodePng(data).width, 256)
            else assert.deepStrictEqual([data.readUInt32LE(0), data.readInt32LE(4), data.readInt32LE(8)], [40, iconSize, iconSize * 2])
        })
        //macOS: its sizes, but the ones larger than the image (1024)
        const icns: Buffer = icnsFile(image)
        assert.strictEqual(icns.toString('latin1', 0, 4), 'icns')
        assert.strictEqual(icns.readUInt32BE(4), icns.length)
        const types: string[] = []
        for (let offset = 8; offset < icns.length; offset += icns.readUInt32BE(offset + 4)) types.push(icns.toString('latin1', offset, offset + 4))
        assert.deepStrictEqual(types, ['icp4', 'icp5', 'ic11', 'icp6', 'ic12', 'ic07', 'ic08', 'ic13', 'ic09', 'ic14'])
        if (process.platform === 'darwin') {
            //Read by the tools of macOS
            writeFileSync(path.join(project, 'icon.icns'), icns)
            writeFileSync(path.join(project, 'icon.ico'), ico)
            execFileSync('iconutil', ['-c', 'iconset', path.join(project, 'icon.icns'), '-o', path.join(project, 'icon.iconset')])
            const iconset: string[] = readdirSync(path.join(project, 'icon.iconset'))
            for (const name of ['icon_16x16.png', 'icon_16x16@2x.png', 'icon_32x32@2x.png', 'icon_128x128.png', 'icon_256x256@2x.png', 'icon_512x512.png']) assert.ok(iconset.includes(name), `${name}: ${iconset.join(', ')}`)
            assert.match(execFileSync('sips', ['-g', 'pixelWidth', path.join(project, 'icon.ico')]).toString(), /pixelWidth: 256/)
        }
    })

    it('checks the icon of the application: a square PNG image, 256 pixels at least', (): void => {
        const icon = (file: string, image?: Image): Record<string, any> => {
            if (image) writeFileSync(path.join(project, file), encodePng(image))
            return {lakutata: {icon: file}}
        }
        assert.strictEqual(applicationIcon(project, {}), undefined)
        assert.throws((): unknown => applicationIcon(project, icon('missing.png')), /The icon of the application missing\.png \(lakutata\.icon\) does not exist/)
        assert.throws((): unknown => applicationIcon(project, icon('wide.png', {width: 512, height: 256, pixels: Buffer.alloc(512 * 256 * 4)})), /must be square \(it is 512x256\)/)
        assert.throws((): unknown => applicationIcon(project, icon('small.png', {width: 128, height: 128, pixels: Buffer.alloc(128 * 128 * 4)})), /must be 256 pixels at least \(it is 128\)/)
        assert.strictEqual(applicationIcon(project, icon('logo.png', {width: 256, height: 256, pixels: Buffer.alloc(256 * 256 * 4)}))!.image.width, 256)
    })

    it('tells to build a resource which does not exist', async (): Promise<void> => {
        write('package.json', JSON.stringify({name: 'missing', version: '1.0.0', main: 'build/index.js', lakutata: {resources: [{from: 'ui/dist', to: 'ui'}]}}))
        await assert.rejects(bundleProject({project: project}), /The resource ui\/dist does not exist: build it first/)
    })
})
