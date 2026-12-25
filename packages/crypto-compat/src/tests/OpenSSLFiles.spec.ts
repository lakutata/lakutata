import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {exportKey, materialOf, type KeyContext} from '../lib/keys/JsKeys.js'
import {type KeyMaterial} from '../lib/keys/KeyFormats.js'
import {type KeyEncryptionNatives} from '../lib/keys/KeyEncryption.js'
import {mayBeJsKey} from '../lib/keys/Routing.js'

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
})
