/**
 * What a contained copy of node:crypto must leave as it is, and what it is used for, as sources run in this process and
 * in other runtimes (Bun, Electron): the snapshot of the members of node:crypto, of the prototypes of the runtime's key,
 * hash, Sign, Verify and ECDH objects, of CryptoKey and SubtleCrypto, of the globals and the classes of the threads and
 * of util.types, then the uses of the copy (each result checked by the runtime's own functions where it has them)
 */

/**
 * The snapshot, as source: (crypto, util, threads) => {entries: [label, value, setter][], ciphers, hashes, curves}
 */
export const SNAPSHOT_SOURCE: string = `(crypto, util, threads) => {
    const entries = []
    const record = (label, object, names) => {
        if (!object) return
        for (const name of names ?? Reflect.ownKeys(object)) {
            const descriptor = Object.getOwnPropertyDescriptor(object, name)
            entries.push([label + '.' + String(name), descriptor && ('value' in descriptor ? descriptor.value : descriptor.get), descriptor && descriptor.set])
        }
    }
    const chain = (label, object) => {
        for (let prototype = Object.getPrototypeOf(object), depth = 0; prototype && prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype), depth++) record(label + '^' + depth, prototype)
    }
    record('crypto', crypto)
    const pair = crypto.generateKeyPairSync('ed25519')
    chain('private', pair.privateKey)
    chain('public', pair.publicKey)
    chain('secret', crypto.createSecretKey(Buffer.alloc(16)))
    chain('hash', crypto.createHash('sha256'))
    chain('hmac', crypto.createHmac('sha256', 'key'))
    chain('sign', crypto.createSign('sha256'))
    chain('verify', crypto.createVerify('sha256'))
    chain('ecdh', crypto.createECDH('prime256v1'))
    record('ECDH', crypto.ECDH)
    record('KeyObject', crypto.KeyObject)
    record('webcrypto', crypto.webcrypto)
    if (crypto.webcrypto?.subtle) chain('subtle', crypto.webcrypto.subtle)
    if (typeof CryptoKey === 'function') record('CryptoKey.prototype', CryptoKey.prototype)
    if (typeof SubtleCrypto === 'function') record('SubtleCrypto', SubtleCrypto)
    record('globalThis', globalThis, ['structuredClone', 'Worker', 'crypto', 'CryptoKey', 'SubtleCrypto'])
    record('util.types', util.types)
    record('util', util, ['inspect'])
    record('threads', threads, ['Worker', 'MessagePort', 'BroadcastChannel'])
    for (const name of ['Worker', 'MessagePort', 'BroadcastChannel']) if (threads[name]) record(name + '.prototype', threads[name].prototype)
    if (typeof globalThis.Worker === 'function') record('globalThis.Worker.prototype', globalThis.Worker.prototype)
    return {entries: entries, ciphers: crypto.getCiphers().join(','), hashes: crypto.getHashes().join(','), curves: crypto.getCurves().join(',')}
}`

/**
 * The differences of two snapshots: the members changed, added or removed, the lists changed
 * @param before
 * @param after
 */
export const COMPARE_SOURCE: string = `(before, after) => {
    const differences = []
    const map = (snapshot) => new Map(snapshot.entries.map(([label, value, setter]) => [label, [value, setter]]))
    const first = map(before), second = map(after)
    for (const [label, [value, setter]] of first) {
        if (!second.has(label)) differences.push('removed ' + label)
        else if (second.get(label)[0] !== value || second.get(label)[1] !== setter) differences.push('changed ' + label)
    }
    for (const label of second.keys()) if (!first.has(label)) differences.push('added ' + label)
    for (const list of ['ciphers', 'hashes', 'curves']) if (before[list] !== after[list]) differences.push('changed the list of ' + list)
    return differences
}`

/**
 * The uses of a compatible node:crypto, as source: (compat, crypto) => results, each checked by the runtime where it
 * has the algorithm (crypto: the runtime's own node:crypto)
 */
export const USES_SOURCE: string = `(compat, crypto) => {
    const runtimeHas = (call) => {
        try {
            call()
            return true
        } catch {
            return false
        }
    }
    const results = {}
    const data = Buffer.from('a message')
    //Signatures: Ed448, ECDSA on secp256k1, brainpoolP256r1 and SM2, RSA-PSS, Ed25519 (the runtime's own)
    for (const [type, options, algorithm] of [['ed448', {}, null], ['ec', {namedCurve: 'secp256k1'}, 'sha256'], ['ec', {namedCurve: 'brainpoolP256r1'}, 'sha256'], ['ec', {namedCurve: 'SM2'}, 'sm3'], ['rsa-pss', {modulusLength: 1024}, 'sha256'], ['ed25519', {}, null]]) {
        const pair = compat.generateKeyPairSync(type, options)
        const signature = compat.sign(algorithm, data, pair.privateKey)
        const spki = compat.exportKey(pair.publicKey, {type: 'spki', format: 'pem'})
        const pkcs8 = compat.exportKey(pair.privateKey, {type: 'pkcs8', format: 'pem'})
        results['sign ' + type + ' ' + (options.namedCurve ?? '')] = [compat.verify(algorithm, data, pair.publicKey, signature), compat.verify(algorithm, data, compat.createPublicKey(spki), compat.sign(algorithm, data, compat.createPrivateKey(pkcs8))), typeof spki]
    }
    //Agreement: X448, ECDH on secp256k1
    for (const [type, options] of [['x448', {}], ['ec', {namedCurve: 'secp256k1'}], ['x25519', {}]]) {
        const a = compat.generateKeyPairSync(type, options), b = compat.generateKeyPairSync(type, options)
        results['agree ' + type] = compat.diffieHellman({privateKey: a.privateKey, publicKey: b.publicKey}).equals(compat.diffieHellman({privateKey: b.privateKey, publicKey: a.publicKey}))
    }
    //Digests, HMAC, KDF
    results.sm3 = compat.createHash('sm3').update('abc').digest('hex')
    results.sha3 = compat.createHash('sha3-256').update('abc').digest('hex')
    results.shake = compat.createHash('shake256', {outputLength: 8}).update('abc').digest('hex')
    results.blake2s = compat.createHmac('blake2s256', 'key').update('abc').digest('hex')
    results.oneShot = typeof compat.hash === 'function' ? compat.hash('sm3', 'abc') : 'no crypto.hash'
    results.pbkdf2 = compat.pbkdf2Sync('password', 'salt', 10, 16, 'sm3').toString('hex')
    results.hkdf = Buffer.from(compat.hkdfSync('sm3', 'key', 'salt', 'info', 16)).toString('hex')
    //Ciphers
    for (const [name, key, iv] of [['chacha20-poly1305', 32, 12], ['sm4-cbc', 16, 16], ['aes-256-gcm', 32, 12]]) {
        const cipher = compat.createCipheriv(name, Buffer.alloc(key, 1), Buffer.alloc(iv, 2))
        const sealed = Buffer.concat([cipher.update(data), cipher.final()])
        const decipher = compat.createDecipheriv(name, Buffer.alloc(key, 1), Buffer.alloc(iv, 2))
        if (name !== 'sm4-cbc') decipher.setAuthTag(cipher.getAuthTag())
        results['cipher ' + name] = Buffer.concat([decipher.update(sealed), decipher.final()]).equals(data)
    }
    //A key of the runtime encrypted with a cipher it lacks (SM4), read back
    const p256 = compat.generateKeyPairSync('ec', {namedCurve: 'P-256'})
    const encrypted = compat.exportKey(p256.privateKey, {type: 'pkcs8', format: 'pem', cipher: 'sm4-cbc', passphrase: 'pw'})
    results.encrypted = compat.createPrivateKey({key: encrypted, passphrase: 'pw'}).asymmetricKeyType
    //Checked by the runtime where it has them
    results.checked = {
        sm3: runtimeHas(() => crypto.createHash('sm3')) ? crypto.createHash('sm3').update('abc').digest('hex') === results.sm3 : 'lacked',
        ed448: runtimeHas(() => crypto.generateKeyPairSync('ed448')) ? (() => {
            const pair = compat.generateKeyPairSync('ed448')
            return crypto.verify(null, data, crypto.createPublicKey(compat.exportKey(pair.publicKey, {type: 'spki', format: 'pem'})), compat.sign(null, data, pair.privateKey))
        })() : 'lacked',
        encrypted: runtimeHas(() => crypto.createCipheriv('sm4-cbc', Buffer.alloc(16), Buffer.alloc(16))) ? crypto.createPrivateKey({key: encrypted, passphrase: 'pw'}).asymmetricKeyType : 'lacked'
    }
    return results
}`
