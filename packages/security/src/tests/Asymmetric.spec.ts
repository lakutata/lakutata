import {describe, it} from 'node:test'
import assert from 'node:assert'
import {spawnSync} from 'node:child_process'
import crypto from 'node:crypto'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {sm2Verify} from '@lakutata/crypto-compat/sm2'
import {
    type AgreementAlgorithm,
    constantTimeEqual,
    decryptBySM2,
    DecryptionFailedException,
    deriveSharedKey,
    encryptBySM2,
    exchangeKeysBySM2,
    exportKey,
    generateAgreementKeys,
    generateSigningKeys,
    hash,
    type HashAlgorithm,
    type KeyPair,
    sign,
    type SigningAlgorithm,
    verifySignature
} from '../exports/Security.js'

const SIGNING: SigningAlgorithm[] = ['ed25519', 'ed448', 'ecdsa-p256', 'ecdsa-p384', 'ecdsa-p521', 'ecdsa-secp256k1', 'ecdsa-brainpoolP256r1', 'ecdsa-brainpoolP384r1', 'ecdsa-brainpoolP512r1', 'rsa-pss', 'sm2']
const AGREEMENT: AgreementAlgorithm[] = ['x25519', 'x448', 'ecdh-p256', 'ecdh-p384', 'ecdh-p521', 'ecdh-secp256k1', 'ecdh-brainpoolP256r1', 'ecdh-brainpoolP384r1', 'ecdh-brainpoolP512r1']
const HASHES: HashAlgorithm[] = ['sha256', 'sha384', 'sha512', 'sha3-256', 'sha3-384', 'sha3-512', 'blake2b512', 'blake2s256', 'sm3']

/**
 * A base64url string with one byte changed
 * @param encoded
 * @param index
 */
function tamper(encoded: string, index: number): string {
    const bytes: Buffer = Buffer.from(encoded, 'base64url')
    bytes[index] ^= 1
    return bytes.toString('base64url')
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

describe('The digests, signatures, key agreement and SM2 of security', (): void => {

    it('hashes with each digest as node:crypto does', (): void => {
        for (const algorithm of HASHES) {
            assert.strictEqual(hash('abc', algorithm), crypto.createHash(algorithm).update('abc').digest('hex'), algorithm)
            assert.deepStrictEqual(hash(Buffer.from([1, 2, 3]), algorithm, 'buffer'), crypto.createHash(algorithm).update(Buffer.from([1, 2, 3])).digest())
            assert.strictEqual(hash('abc', algorithm, 'base64url'), crypto.createHash(algorithm).update('abc').digest('base64url'))
        }
        assert.strictEqual(hash('abc'), crypto.createHash('sha256').update('abc').digest('hex'))
        assert.throws((): unknown => hash('abc', 'md5' as HashAlgorithm), TypeError)
        assert.throws((): unknown => hash('abc', 'sha256', 'latin1' as 'hex'), TypeError)
    })

    it('generates the keys of each algorithm, signs and checks, false for other data, keys and bytes', async (): Promise<void> => {
        const pairs: KeyPair[] = await Promise.all(SIGNING.map((algorithm: SigningAlgorithm): Promise<KeyPair> => generateSigningKeys(algorithm)))
        for (const [index, algorithm] of SIGNING.entries()) {
            const {publicKey, privateKey} = pairs[index]
            assert.match(publicKey, /^-----BEGIN PUBLIC KEY-----/)
            assert.match(privateKey, /^-----BEGIN PRIVATE KEY-----/)
            const signature: string = sign('an order', privateKey)
            assert.ok(verifySignature('an order', signature, publicKey), algorithm)
            assert.ok(verifySignature(Buffer.from('an order'), signature, privateKey), algorithm)
            assert.ok(!verifySignature('another order', signature, publicKey), algorithm)
            //Another key of the algorithm
            assert.ok(!verifySignature('an order', signature, (await generateSigningKeys(algorithm)).publicKey), algorithm)
            const length: number = Buffer.from(signature, 'base64url').length
            for (const position of [0, 1, Math.floor(length / 2), length - 1]) assert.ok(!verifySignature('an order', tamper(signature, position), publicKey), `${algorithm} ${position}`)
            for (const other of ['', 'AAAA', Buffer.alloc(length + 1).toString('base64url'), Buffer.from(signature, 'base64url').subarray(0, length - 1).toString('base64url')]) assert.ok(!verifySignature('an order', other, publicKey), `${algorithm} ${other.length}`)
            //The key objects of node:crypto and DER
            const der: Buffer = exportKey(privateKey, {format: 'der'}) as Buffer
            assert.ok(verifySignature('an order', sign('an order', der), exportKey(publicKey, {format: 'der'}) as Buffer), algorithm)
        }
        //Checked by node:crypto itself: ECDSA in DER on the digest of its curve, RSA with PSS, EdDSA
        const p384: KeyPair = pairs[SIGNING.indexOf('ecdsa-p384')]
        assert.ok(crypto.verify('sha384', Buffer.from('m'), p384.publicKey, Buffer.from(sign('m', p384.privateKey), 'base64url')))
        const rsa: KeyPair = pairs[SIGNING.indexOf('rsa-pss')]
        assert.strictEqual(crypto.createPublicKey(rsa.publicKey).asymmetricKeyDetails?.modulusLength, 3072)
        assert.ok(crypto.verify('sha256', Buffer.from('m'), {key: rsa.publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32}, Buffer.from(sign('m', rsa.privateKey), 'base64url')))
        const ed: KeyPair = pairs[SIGNING.indexOf('ed448')]
        assert.ok(crypto.verify(null, Buffer.from('m'), ed.publicKey, Buffer.from(sign('m', ed.privateKey), 'base64url')))
        //SM2 with the identifier of the signer, as GM/T 0009 and crypto-compat sign
        const sm2: KeyPair = pairs[SIGNING.indexOf('sm2')]
        const signature: string = sign('m', sm2.privateKey, {userId: 'alice@example.com'})
        assert.ok(sm2Verify('m', Buffer.from(signature, 'base64url'), sm2.publicKey, {userId: 'alice@example.com'}))
        assert.ok(verifySignature('m', signature, sm2.publicKey, {userId: 'alice@example.com'}))
        assert.ok(!verifySignature('m', signature, sm2.publicKey))
        //Not signing keys, not private keys, unknown algorithms
        const x25519: crypto.KeyPairKeyObjectResult = crypto.generateKeyPairSync('x25519')
        assert.throws((): unknown => sign('m', x25519.privateKey), TypeError)
        assert.throws((): unknown => sign('m', ed.publicKey), TypeError)
        await assert.rejects(generateSigningKeys('dsa' as SigningAlgorithm), TypeError)
    })

    it('encrypts the private keys with a passphrase, and converts the keys between PEM, DER and JWK', async (): Promise<void> => {
        for (const algorithm of ['ecdsa-p256', 'sm2', 'ed25519'] as SigningAlgorithm[]) {
            const {publicKey, privateKey} = await generateSigningKeys(algorithm, {passphrase: 'a passphrase'})
            assert.match(privateKey, /^-----BEGIN ENCRYPTED PRIVATE KEY-----/)
            const signature: string = sign('m', privateKey, {passphrase: 'a passphrase'})
            assert.ok(verifySignature('m', signature, publicKey))
            assert.throws((): unknown => sign('m', privateKey, {passphrase: 'another'}))
            //Decrypted, encrypted again with another passphrase, read back
            const plain: string = exportKey(privateKey, {format: 'pem', passphrase: 'a passphrase'}) as string
            assert.match(plain, /^-----BEGIN PRIVATE KEY-----/)
            const again: string = exportKey(plain, {format: 'pem', newPassphrase: 'another'}) as string
            assert.ok(verifySignature('m', sign('m', again, {passphrase: 'another'}), publicKey))
            //The public key of the private one
            assert.strictEqual(exportKey(privateKey, {format: 'pem', passphrase: 'a passphrase', publicOnly: true}), publicKey)
        }
        const {publicKey, privateKey} = await generateSigningKeys('ecdsa-secp256k1')
        const jwk = exportKey(privateKey, {format: 'jwk'}) as crypto.JsonWebKey
        assert.strictEqual(jwk.crv, 'secp256k1')
        assert.strictEqual(exportKey(jwk, {format: 'pem'}), privateKey)
        assert.strictEqual(exportKey(exportKey(publicKey, {format: 'jwk'}) as crypto.JsonWebKey, {format: 'pem'}), publicKey)
        assert.ok(verifySignature('m', sign('m', jwk), publicKey))
        assert.throws((): unknown => exportKey(privateKey, {format: 'jwk', newPassphrase: 'x'}), TypeError)
        assert.throws((): unknown => exportKey(privateKey, {format: 'xml' as 'pem'}), TypeError)
    })

    it('derives the same key on both sides of each agreement, its options binding it', async (): Promise<void> => {
        for (const algorithm of AGREEMENT) {
            const [alice, bob] = await Promise.all([generateAgreementKeys(algorithm), generateAgreementKeys(algorithm)])
            const ofAlice: Buffer = deriveSharedKey(alice.privateKey, bob.publicKey)
            assert.strictEqual(ofAlice.length, 32)
            assert.deepStrictEqual(deriveSharedKey(bob.privateKey, alice.publicKey), ofAlice, algorithm)
            //HKDF-SHA256 of the secret of node:crypto
            const secret: Buffer = crypto.diffieHellman({privateKey: crypto.createPrivateKey(alice.privateKey), publicKey: crypto.createPublicKey(bob.publicKey)})
            assert.deepStrictEqual(ofAlice, Buffer.from(crypto.hkdfSync('sha256', secret, Buffer.alloc(0), Buffer.alloc(0), 32)), algorithm)
            const bound: Buffer = deriveSharedKey(alice.privateKey, bob.publicKey, {salt: 'a salt', info: 'messages', length: 64})
            assert.strictEqual(bound.length, 64)
            assert.deepStrictEqual(deriveSharedKey(bob.privateKey, alice.publicKey, {salt: 'a salt', info: 'messages', length: 64}), bound)
            assert.notDeepStrictEqual(deriveSharedKey(alice.privateKey, bob.publicKey, {info: 'other'}), ofAlice)
        }
        const [x25519, x448, sm2] = await Promise.all([generateAgreementKeys('x25519'), generateAgreementKeys('x448'), generateSigningKeys('sm2')])
        assert.throws((): unknown => deriveSharedKey(x25519.privateKey, x448.publicKey), TypeError)
        assert.throws((): unknown => deriveSharedKey(sm2.privateKey, sm2.publicKey), TypeError)
        for (const length of [0, 8161, 1.5]) assert.throws((): unknown => deriveSharedKey(x25519.privateKey, x25519.publicKey, {length: length}), RangeError)
        await assert.rejects(generateAgreementKeys('ed25519' as AgreementAlgorithm), TypeError)
    })

    it('encrypts and decrypts with SM2 in each format, and exchanges keys with it', async (): Promise<void> => {
        const {publicKey, privateKey} = await generateSigningKeys('sm2', {passphrase: 'pw'})
        for (const format of ['der', 'c1c3c2', 'c1c2c3'] as const) {
            const encrypted: string = encryptBySM2('a secret', publicKey, {format: format})
            assert.strictEqual(decryptBySM2(encrypted, privateKey, {format: format, passphrase: 'pw'}).toString('utf8'), 'a secret')
            assert.throws((): unknown => decryptBySM2(tamper(encrypted, 70), privateKey, {format: format, passphrase: 'pw'}), DecryptionFailedException)
        }
        const [other, p256] = await Promise.all([generateSigningKeys('sm2'), generateSigningKeys('ecdsa-p256')])
        assert.throws((): unknown => decryptBySM2(encryptBySM2('a secret', publicKey), other.privateKey), DecryptionFailedException)
        assert.throws((): unknown => encryptBySM2('a secret', p256.publicKey), TypeError)
        const [alice, aliceEphemeral, bob, bobEphemeral] = await Promise.all([generateSigningKeys('sm2'), generateSigningKeys('sm2'), generateSigningKeys('sm2'), generateSigningKeys('sm2')])
        const ofAlice = exchangeKeysBySM2({privateKey: alice.privateKey, ephemeralPrivateKey: aliceEphemeral.privateKey, peerPublicKey: bob.publicKey, peerEphemeralPublicKey: bobEphemeral.publicKey, initiator: true, userId: 'alice', peerUserId: 'bob', length: 32})
        const ofBob = exchangeKeysBySM2({privateKey: bob.privateKey, ephemeralPrivateKey: bobEphemeral.privateKey, peerPublicKey: alice.publicKey, peerEphemeralPublicKey: aliceEphemeral.publicKey, initiator: false, userId: 'bob', peerUserId: 'alice', length: 32})
        assert.strictEqual(ofAlice.key.length, 32)
        assert.deepStrictEqual(ofAlice.key, ofBob.key)
        assert.ok(constantTimeEqual(ofBob.confirmation, ofAlice.peerConfirmation))
        assert.ok(constantTimeEqual(ofAlice.confirmation, ofBob.peerConfirmation))
    })

    it('signs, derives, hashes and encrypts in Bun and Electron as in Node.js, each checking the other', {skip: !runtimes().length && 'neither Bun nor Electron on this machine'}, async (): Promise<void> => {
        const directory: string = mkdtempSync(path.join(tmpdir(), 'lakutata-security-asymmetric-'))
        try {
            const module: string = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'exports', 'Security.js')).href
            const ours: KeyPair[] = await Promise.all(SIGNING.map((algorithm: SigningAlgorithm): Promise<KeyPair> => generateSigningKeys(algorithm)))
            const agreements: KeyPair[] = await Promise.all(AGREEMENT.map((algorithm: AgreementAlgorithm): Promise<KeyPair> => generateAgreementKeys(algorithm)))
            const signatures: string[] = ours.map((pair: KeyPair): string => sign('from Node.js', pair.privateKey))
            const sm2: KeyPair = ours[SIGNING.indexOf('sm2')]
            const script: string = path.join(directory, 'asymmetric.mjs')
            writeFileSync(script, `const security = await import(${JSON.stringify(module)})
const ours = ${JSON.stringify(ours)}, agreements = ${JSON.stringify(agreements)}, signatures = ${JSON.stringify(signatures)}
const results = {verified: [], pairs: [], signatures: [], agreed: [], hashes: {}}
for (const [index, algorithm] of ${JSON.stringify(SIGNING)}.entries()) {
    results.verified.push(security.verifySignature('from Node.js', signatures[index], ours[index].publicKey))
    const pair = await security.generateSigningKeys(algorithm)
    results.pairs.push(pair.publicKey)
    results.signatures.push(security.sign('from the runtime', pair.privateKey))
}
for (const [index, algorithm] of ${JSON.stringify(AGREEMENT)}.entries()) {
    const pair = await security.generateAgreementKeys(algorithm)
    results.agreed.push({publicKey: pair.publicKey, key: security.deriveSharedKey(pair.privateKey, agreements[index].publicKey).toString('hex')})
}
for (const algorithm of ${JSON.stringify(HASHES)}) results.hashes[algorithm] = security.hash('abc', algorithm)
results.sm2 = security.encryptBySM2('from the runtime', ${JSON.stringify(sm2.publicKey)})
console.log(JSON.stringify(results))
//Exits once the output is written: a pipe takes it by parts
process.stdout.write('', () => process.exit(0))
`)
            for (const runtime of runtimes()) {
                const child = spawnSync(runtime.command, [script], {env: runtime.env, encoding: 'utf8', timeout: 300000})
                const line: string | undefined = child.stdout.split('\n').find((entry: string): boolean => entry.startsWith('{'))
                assert.ok(line, `${runtime.name}: ${child.stdout}${child.stderr}`)
                const results = JSON.parse(line)
                assert.deepStrictEqual(results.verified, SIGNING.map((): boolean => true), runtime.name)
                for (const [index, algorithm] of SIGNING.entries()) assert.ok(verifySignature('from the runtime', results.signatures[index], results.pairs[index]), `${runtime.name} ${algorithm}`)
                for (const [index, algorithm] of AGREEMENT.entries()) assert.strictEqual(deriveSharedKey(agreements[index].privateKey, results.agreed[index].publicKey).toString('hex'), results.agreed[index].key, `${runtime.name} ${algorithm}`)
                for (const algorithm of HASHES) assert.strictEqual(results.hashes[algorithm], hash('abc', algorithm), `${runtime.name} ${algorithm}`)
                assert.strictEqual(decryptBySM2(results.sm2, sm2.privateKey).toString('utf8'), 'from the runtime', runtime.name)
            }
        } finally {
            rmSync(directory, {recursive: true, force: true})
        }
    })
})
