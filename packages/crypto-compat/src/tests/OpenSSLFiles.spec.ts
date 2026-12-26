import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {Worker} from 'node:worker_threads'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {exportKey, materialOf, type KeyContext} from '../lib/keys/JsKeys.js'
import {type KeyMaterial} from '../lib/keys/KeyFormats.js'
import {type KeyEncryptionNatives} from '../lib/keys/KeyEncryption.js'
import {mayBeJsKey} from '../lib/keys/Routing.js'
import {assertSameOutcome} from './support/Functional.js'

/**
 * Whether the OpenSSL of Node.js is the one the patch follows (3.5, of Node.js 24)
 */
const OPENSSL_FOLLOWED: boolean = Number(process.versions.node.split('.')[0]) >= 24

/**
 * The openssl command, when it is OpenSSL 3 or later (the files of these keys)
 */
const OPENSSL: string | undefined = ((): string | undefined => {
    try {
        const version: string = execFileSync('openssl', ['version']).toString()
        return /^OpenSSL [3-9]\./.test(version) ? 'openssl' : undefined
    } catch {
        return undefined
    }
})()

/**
 * The natives of the key encryption: those of Node.js
 */
const NATIVES: KeyEncryptionNatives = crypto as unknown as KeyEncryptionNatives

/**
 * Read an input as the patch reads it: routed by mayBeJsKey, then read
 * @param input
 * @param context
 */
function read(input: unknown, context: KeyContext): KeyMaterial | undefined {
    assert.ok(mayBeJsKey(input, (): boolean => false), `routed: ${JSON.stringify(input).slice(0, 80)}`)
    return materialOf(input, context, NATIVES, (): undefined => undefined, (value: unknown): boolean => value instanceof crypto.KeyObject)
}

describe('the key files of the openssl command', (): void => {

    it('are read as Node.js reads them: EC PARAMETERS before the key, PKCS #8 encrypted (PBES2) and legacy encrypted, the public key of a certificate', {skip: !OPENSSL && 'OpenSSL 3 is not installed'}, (): void => {
        const directory: string = mkdtempSync(path.join(tmpdir(), 'crypto-compat-openssl-'))
        try {
            const run = (...args: string[]): void => {
                execFileSync(OPENSSL!, args, {cwd: directory, stdio: 'ignore'})
            }
            const file = (name: string): string => readFileSync(path.join(directory, name), 'latin1')
            run('ecparam', '-name', 'secp256k1', '-genkey', '-out', 'k1.pem')
            run('ecparam', '-name', 'brainpoolP384r1', '-genkey', '-noout', '-out', 'bp.pem')
            run('genpkey', '-algorithm', 'ed448', '-out', 'ed.pem')
            run('genpkey', '-algorithm', 'x448', '-out', 'x.pem')
            run('genpkey', '-algorithm', 'rsa-pss', '-pkeyopt', 'rsa_keygen_bits:1024', '-pkeyopt', 'rsa_pss_keygen_md:sha256', '-pkeyopt', 'rsa_pss_keygen_saltlen:32', '-out', 'pss.pem')
            run('pkcs8', '-topk8', '-in', 'k1.pem', '-v2', 'aes-192-cbc', '-passout', 'pass:pw', '-out', 'k1-pkcs8-enc.pem')
            run('pkcs8', '-topk8', '-in', 'ed.pem', '-v2', 'des3', '-passout', 'pass:pw', '-outform', 'DER', '-out', 'ed-pkcs8-enc.der')
            run('ec', '-in', 'bp.pem', '-aes256', '-passout', 'pass:pw', '-out', 'bp-legacy.pem')
            run('req', '-x509', '-key', 'ed.pem', '-subj', '/CN=ed448', '-days', '1', '-out', 'ed-cert.pem')
            run('req', '-x509', '-key', 'k1.pem', '-subj', '/CN=secp256k1', '-days', '1', '-out', 'k1-cert.pem')
            const inputs: [string, unknown, KeyContext][] = [
                ['ecparam -genkey', file('k1.pem'), 'createPrivate'],
                ['ecparam -genkey -noout', file('bp.pem'), 'createPrivate'],
                ['genpkey ed448', file('ed.pem'), 'createPrivate'],
                ['genpkey x448', file('x.pem'), 'createPrivate'],
                ['genpkey rsa-pss', file('pss.pem'), 'createPrivate'],
                ['pkcs8 -v2 aes-192-cbc', {key: file('k1-pkcs8-enc.pem'), passphrase: 'pw'}, 'createPrivate'],
                ['pkcs8 -v2 des3 DER', {key: readFileSync(path.join(directory, 'ed-pkcs8-enc.der')), format: 'der', type: 'pkcs8', passphrase: 'pw'}, 'createPrivate'],
                ['ec -aes256', {key: file('bp-legacy.pem'), passphrase: 'pw'}, 'createPrivate'],
                ['certificate ed448', file('ed-cert.pem'), 'createPublic'],
                ['certificate secp256k1', file('k1-cert.pem'), 'createPublic'],
                ['private key to a public one', file('pss.pem'), 'createPublic']
            ]
            for (const [label, input, context] of inputs) {
                const expected: crypto.KeyObject = context === 'createPrivate' ? crypto.createPrivateKey(input as string) : crypto.createPublicKey(input as string)
                const material: KeyMaterial | undefined = read(input, context)
                assert.ok(material, label)
                const type: 'pkcs8' | 'spki' = expected.type === 'private' ? 'pkcs8' : 'spki'
                assert.deepStrictEqual(exportKey(material, {type: type, format: 'der'}, NATIVES), expected.export({type: type, format: 'der'}), label)
                assert.deepStrictEqual(material.pss ?? null, (expected.asymmetricKeyDetails as { saltLength?: number }).saltLength ? {hashAlgorithm: expected.asymmetricKeyDetails!.hashAlgorithm, mgf1HashAlgorithm: expected.asymmetricKeyDetails!.mgf1HashAlgorithm, saltLength: expected.asymmetricKeyDetails!.saltLength} : null, label)
            }
        } finally {
            rmSync(directory, {recursive: true, force: true})
        }
    })

    //The files of GM tools: SM4 with an SM3 PRF, more iterations, CTR, the legacy encryption; read in a runtime which
    //lacks SM3 and SM4 (support/LackingRuntime) as Node.js reads them, with the right passphrase, a wrong one, none
    it('encrypted with SM4 are read as Node.js reads them, in a runtime lacking SM3 and SM4', {skip: (!OPENSSL && 'OpenSSL 3 is not installed') || (!OPENSSL_FOLLOWED && 'the OpenSSL of Node.js 24, which the patch follows')}, async (): Promise<void> => {
        const directory: string = mkdtempSync(path.join(tmpdir(), 'crypto-compat-sm4-'))
        try {
            const run = (...args: string[]): boolean => {
                try {
                    execFileSync(OPENSSL!, args, {cwd: directory, stdio: 'ignore'})
                    return true
                } catch {
                    return false
                }
            }
            const files: Record<string, string> = {}
            for (const [name, algorithm] of [['rsa', 'RSA'], ['sm2', 'SM2'], ['ed448', 'ED448']]) {
                if (!run('genpkey', '-algorithm', algorithm, '-out', `${name}.pem`)) continue
                const variants: [string, string[]][] = [
                    ['sm3prf', ['pkcs8', '-topk8', '-in', `${name}.pem`, '-v2', 'sm4-cbc', '-v2prf', 'hmacWithSM3', '-iter', '5000', '-passout', 'pass:pw']],
                    ['sha512', ['pkcs8', '-topk8', '-in', `${name}.pem`, '-v2', 'sm4-cbc', '-v2prf', 'hmacWithSHA512', '-iter', '100000', '-passout', 'pass:pw']],
                    ['ctr', ['pkcs8', '-topk8', '-in', `${name}.pem`, '-v2', 'sm4-ctr', '-passout', 'pass:pw']],
                    ['traditional', ['pkey', '-in', `${name}.pem`, '-sm4-cbc', '-traditional', '-passout', 'pass:pw']]
                ]
                for (const [variant, args] of variants) {
                    if (run(...args, '-out', `${name}-${variant}.pem`)) files[`${name} ${variant}`] = readFileSync(path.join(directory, `${name}-${variant}.pem`), 'utf8')
                }
            }
            assert.ok(Object.keys(files).length >= 9, Object.keys(files).join(', '))
            const source: string = `async (crypto, names, files) => names.map((name) => [
                ...['pw', 'no', undefined].map((passphrase) => {
                    try {
                        const key = crypto.createPrivateKey({key: files[name], passphrase: passphrase})
                        return key.asymmetricKeyType + ' ' + key.export({type: 'pkcs8', format: 'der'}).toString('hex')
                    } catch (error) {
                        return 'error ' + error.code + ' ' + error.message
                    }
                }),
                (() => {
                    try {
                        return crypto.createPublicKey({key: files[name], passphrase: 'pw'}).export({type: 'spki', format: 'der'}).toString('hex')
                    } catch (error) {
                        return 'error ' + error.code + ' ' + error.message
                    }
                })()
            ])`
            const names: string[] = Object.keys(files)
            const evaluate: (crypto: unknown, names: string[], files: Record<string, string>) => Promise<string[][]> = new Function(`return ${source}`)()
            const expected: string[][] = await evaluate(crypto, names, files)
            const worker: Worker = new Worker(new URL('./support/LackingRuntime.js', import.meta.url), {workerData: {source: source, scenarios: names, keys: files}})
            const [actual] = await once(worker, 'message') as [string[][]]
            await worker.terminate()
            assertSameOutcome(actual, expected)
            assert.ok(expected.flat().filter((entry: string): boolean => /^(rsa|ed448|undefined) 30/.test(entry)).length >= 9, 'keys read')
        } finally {
            rmSync(directory, {recursive: true, force: true})
        }
    })
})
