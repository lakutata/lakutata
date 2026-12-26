/**
 * The program checking, in an executable compiled by the builder, the keys Bun lacks (Ed448, X448, EC on secp256k1
 * and brainpool r1, RSA-PSS), from fixtures Node.js made: their imports and exports, the signatures of Node.js checked,
 * its own signatures, key pairs, shared secrets and ECDH keys printed for Node.js to check, the key objects as the
 * runtime's, the native keys untouched, a key made in a worker thread, and the errors of the interfaces which cannot
 * use these keys.
 * @param fixtures The fixtures of Node.js, as JSON
 */
export function keysProgram(fixtures: string): string {
    return `const crypto = require('node:crypto')
const util = require('node:util')
const {Worker} = require('node:worker_threads')
const fixtures = ${fixtures}
const out = {imports: {}, verified: {}, signatures: {}, generated: {}, secrets: {}, ecdh: {}, objects: {}, errors: {}}
const message = Buffer.from(fixtures.message, 'hex')
const tryIt = (call) => { try { return call() } catch (error) { return 'error ' + error.code + ' ' + error.message } }
//A JWK of its members sorted (their order checked on its own)
const sorted = (jwk) => Object.fromEntries(Object.entries(jwk).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
for (const [name, fixture] of Object.entries(fixtures.keys)) {
    const privateKey = crypto.createPrivateKey(fixture.pkcs8)
    const publicKey = crypto.createPublicKey(fixture.spki)
    out.imports[name] = {
        pkcs8: privateKey.export({type: 'pkcs8', format: 'pem'}) === fixture.pkcs8,
        spki: publicKey.export({type: 'spki', format: 'pem'}) === fixture.spki,
        der: crypto.createPrivateKey({key: Buffer.from(fixture.pkcs8der, 'base64'), format: 'der', type: 'pkcs8'}).equals(privateKey),
        encrypted: crypto.createPrivateKey({key: fixture.encrypted, passphrase: 'secret'}).equals(privateKey),
        derived: crypto.createPublicKey(fixture.pkcs8).equals(publicKey) && crypto.createPublicKey(privateKey).equals(publicKey),
        jwk: fixture.jwk ? crypto.createPrivateKey({key: fixture.jwk, format: 'jwk'}).equals(privateKey) && JSON.stringify(sorted(privateKey.export({format: 'jwk'}))) === JSON.stringify(sorted(fixture.jwk)) : null,
        jwkMembers: fixture.jwk ? Object.keys(privateKey.export({format: 'jwk'})) : null,
        sec1: fixture.sec1 ? crypto.createPrivateKey(fixture.sec1).equals(privateKey) && privateKey.export({type: 'sec1', format: 'pem'}) === fixture.sec1 : null,
        reexported: crypto.createPrivateKey({key: privateKey.export({type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'other'}), passphrase: 'other'}).equals(privateKey),
        type: privateKey.asymmetricKeyType,
        details: JSON.stringify(publicKey.asymmetricKeyDetails, (key, value) => typeof value === 'bigint' ? value.toString() : value)
    }
    if (fixture.signature) {
        const signature = Buffer.from(fixture.signature, 'hex')
        const changed = Buffer.from(signature)
        changed[changed.length >> 1] ^= 1
        out.verified[name] = [crypto.verify(fixture.algorithm, message, {key: publicKey, ...fixture.options}, signature), crypto.verify(fixture.algorithm, message, {key: publicKey, ...fixture.options}, changed), crypto.verify(fixture.algorithm, message, {key: fixture.spki, ...fixture.options}, signature)]
        out.signatures[name] = crypto.sign(fixture.algorithm, message, {key: privateKey, ...fixture.options}).toString('hex')
        if (fixture.algorithm) {
            //The Sign and Verify objects, written to as streams
            const signer = crypto.createSign(fixture.algorithm)
            signer.write(message.subarray(0, 3))
            signer.end(message.subarray(3))
            const streamed = signer.sign({key: privateKey, ...fixture.options})
            const verifier = crypto.createVerify(fixture.algorithm)
            verifier.update(message)
            out.signatures[name + ' stream'] = [streamed.toString('hex'), verifier.verify({key: publicKey, ...fixture.options}, signature)]
        }
    }
    if (fixture.peer) out.secrets[name] = crypto.diffieHellman({privateKey: privateKey, publicKey: crypto.createPublicKey(fixture.peer)}).toString('hex')
}
for (const [type, options] of fixtures.generate) {
    //JSON gives null for undefined
    const pair = crypto.generateKeyPairSync(type, options ?? undefined)
    out.generated[type + ' ' + JSON.stringify(options)] = {pkcs8: pair.privateKey.export({type: 'pkcs8', format: 'pem'}), spki: pair.publicKey.export({type: 'spki', format: 'pem'})}
}
const encoded = crypto.generateKeyPairSync('ed448', {publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'pw'}})
out.generated.encoded = encoded
for (const [curve, fixture] of Object.entries(fixtures.ecdh)) {
    const ecdh = crypto.createECDH(curve)
    ecdh.setPrivateKey(fixture.privateKey, 'hex')
    const generated = new crypto.ECDH(curve)
    generated.generateKeys()
    out.ecdh[curve] = {
        publicKey: ecdh.getPublicKey('hex', 'compressed'),
        secret: ecdh.computeSecret(fixture.peer, 'hex', 'hex'),
        converted: crypto.ECDH.convertKey(fixture.peer, curve, 'hex', 'hex', 'hybrid'),
        generated: [generated.getPublicKey('hex'), generated.computeSecret(fixture.peer, 'hex', 'hex')],
        prototype: ecdh instanceof crypto.ECDH
    }
}
const k1 = crypto.createPrivateKey(fixtures.keys.secp256k1.pkcs8)
const ed25519 = crypto.generateKeyPairSync('ed25519')
out.objects = {
    instance: k1 instanceof crypto.KeyObject,
    tag: Object.prototype.toString.call(k1),
    isKeyObject: [util.types.isKeyObject(k1), util.types.isKeyObject(ed25519.privateKey), util.types.isKeyObject({})],
    equals: [k1.equals(crypto.createPrivateKey(fixtures.keys.secp256k1.pkcs8)), k1.equals(ed25519.privateKey), ed25519.privateKey.equals(k1), ed25519.privateKey.equals(ed25519.privateKey)],
    type: [k1.type, crypto.createPublicKey(k1).type],
    native: crypto.verify(null, message, ed25519.publicKey, crypto.sign(null, message, ed25519.privateKey)) && ed25519.privateKey.asymmetricKeyType === 'ed25519',
    curves: ['secp256k1', 'brainpoolP256r1', 'brainpoolP384r1', 'brainpoolP512r1', 'prime256v1'].map((curve) => crypto.getCurves().includes(curve)),
    shape: [crypto.createPrivateKey.name, crypto.createPrivateKey.length, Object.hasOwn(crypto.sign, 'prototype'), crypto.generateKeyPair.length]
}
out.errors = {
    encrypt: tryIt(() => crypto.publicEncrypt(crypto.createPublicKey(fixtures.keys['rsa-pss'].spki), Buffer.from('x'))),
    clone: tryIt(() => structuredClone({key: k1})),
    workerData: tryIt(() => new Worker('1', {eval: true, workerData: {nested: [k1]}})),
    port: tryIt(() => new (require('node:worker_threads').MessageChannel)().port1.postMessage(new Map([['key', k1]]))),
    toCryptoKey: tryIt(() => k1.toCryptoKey({name: 'ECDSA', namedCurve: 'K-256'}, true, ['sign'])),
    jwk: tryIt(() => crypto.createPrivateKey(fixtures.keys.brainpoolP256r1.pkcs8).export({format: 'jwk'})),
    mixed: tryIt(() => crypto.diffieHellman({privateKey: k1, publicKey: ed25519.publicKey}))
}
util.promisify(crypto.generateKeyPair)('ec', {namedCurve: 'brainpoolP512r1'}).then((pair) => {
    out.generated.promisified = {pkcs8: pair.privateKey.export({type: 'pkcs8', format: 'pem'}), spki: pair.publicKey.export({type: 'spki', format: 'pem'})}
    //A key made in a worker thread, sent as its export
    const worker = new Worker("const crypto = require('node:crypto'); const {parentPort} = require('node:worker_threads'); const pair = crypto.generateKeyPairSync('x448'); let refused; try { parentPort.postMessage(pair) } catch (error) { refused = error.message } parentPort.postMessage([pair.privateKey.export({type: 'pkcs8', format: 'pem'}), pair.publicKey.export({type: 'spki', format: 'pem'}), refused])", {eval: true})
    worker.once('message', (exported) => {
        out.generated.worker = {pkcs8: exported[0], spki: exported[1]}
        out.errors.parentPort = exported[2]
        out.errors.post = tryIt(() => worker.postMessage({key: k1}))
        worker.terminate().then(() => console.log(JSON.stringify(out)))
    })
})
`
}
