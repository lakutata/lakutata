/**
 * The scenarios of DSA, run by one evaluator through two node:crypto and compared: Node.js, and the patches given a
 * node:crypto which reads DSA keys and neither generates them nor signs with them, as Bun does (support/LackingRuntime).
 * The generations (their lengths, their errors; the domains made, checked by Node.js), the signatures (checked by
 * Node.js), the checks of signatures (valid ones, and signatures which are not), in each form: crypto.sign and
 * crypto.verify, with a callback, the Sign and Verify objects.
 */
import type * as NodeCrypto from 'node:crypto'
import {readOnly, sequenceOf, TAG, unsignedOf} from '../../lib/keys/Der.js'

type Crypto = typeof NodeCrypto

/**
 * A scenario: a generation, a signature or a check of one
 */
export interface DsaScenario {
    op: 'generate' | 'generateAsync' | 'sign' | 'verify'
    options?: Record<string, unknown>
    key?: string
    input?: 'keyObject' | 'pem' | 'options' | 'der'
    algorithm?: string | null
    form?: 'oneShot' | 'callback' | 'object'
    dsaEncoding?: 'der' | 'ieee-p1363'
    signature?: string
}

/**
 * The keys of the scenarios, by name: PEM (a PrivateKeyInfo, an encrypted one, OpenSSL's traditional DSA key) and the
 * public keys
 */
export type DsaKeys = Record<string, { private: string, public: string, passphrase?: string }>

/**
 * A positive integer of bytes
 * @param bytes
 */
function valueOf(bytes: Uint8Array): bigint {
    return bytes.length ? BigInt(`0x${Buffer.from(bytes).toString('hex')}`) : 0n
}

/**
 * The bytes of an integer of DER
 * @param value
 */
function integerDer(value: bigint): Buffer {
    let hex: string = value.toString(16)
    if (hex.length & 1) hex = `0${hex}`
    if (parseInt(hex.slice(0, 2), 16) & 0x80) hex = `00${hex}`
    const content: Buffer = Buffer.from(hex, 'hex')
    return Buffer.concat([Buffer.from([0x02]), lengthDer(content.length), content])
}

/**
 * The length of an element of DER
 * @param length
 */
function lengthDer(length: number): Buffer {
    if (length < 0x80) return Buffer.from([length])
    return length < 0x100 ? Buffer.from([0x81, length]) : Buffer.from([0x82, length >> 8, length & 0xff])
}

/**
 * A sequence of DER
 * @param parts
 */
function sequenceDer(...parts: Buffer[]): Buffer {
    const content: Buffer = Buffer.concat(parts)
    return Buffer.concat([Buffer.from([0x30]), lengthDer(content.length), content])
}

/**
 * The domain and the private key of a PrivateKeyInfo of DSA
 * @param der
 */
export function dsaNumbers(der: Uint8Array): { p: bigint, q: bigint, g: bigint, x: bigint } {
    const [, algorithm, key] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.INTEGER, TAG.SEQUENCE, TAG.OCTET_STRING, undefined], 3)
    const [, parameters] = sequenceOf(algorithm, [TAG.OID, TAG.SEQUENCE])
    const [p, q, g] = sequenceOf(parameters, [TAG.INTEGER, TAG.INTEGER, TAG.INTEGER]).map((field): bigint => valueOf(unsignedOf(field.content)))
    return {p: p, q: q, g: g, x: valueOf(unsignedOf(readOnly(key.content, TAG.INTEGER).content))}
}

/**
 * The power of a base modulo a number
 * @param base
 * @param exponent
 * @param modulus
 */
function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
    let result: bigint = 1n
    base %= modulus
    for (; exponent > 0n; exponent >>= 1n) {
        if (exponent & 1n) result = result * base % modulus
        base = base * base % modulus
    }
    return result
}

/**
 * The keys of the scenarios, made by Node.js: of 1024 bits (subprimes of 160 and 224 bits), of 2048 bits (224, 256),
 * one encrypted with AES, one with SM4 (a cipher Bun lacks), one of OpenSSL's traditional form
 * @param crypto
 */
export function dsaKeys(crypto: Crypto): DsaKeys {
    const pem = (pair: NodeCrypto.KeyPairKeyObjectResult, cipher?: string): { private: string, public: string, passphrase?: string } => ({
        private: pair.privateKey.export(cipher ? {type: 'pkcs8', format: 'pem', cipher: cipher, passphrase: 'pw'} : {type: 'pkcs8', format: 'pem'}) as string,
        public: pair.publicKey.export({type: 'spki', format: 'pem'}) as string,
        ...cipher ? {passphrase: 'pw'} : {}
    })
    const small: NodeCrypto.KeyPairKeyObjectResult = crypto.generateKeyPairSync('dsa', {modulusLength: 1024, divisorLength: 160})
    const {p, q, g, x} = dsaNumbers(small.privateKey.export({type: 'pkcs8', format: 'der'}))
    const traditional: Buffer = sequenceDer(integerDer(0n), integerDer(p), integerDer(q), integerDer(g), integerDer(modPow(g, x, p)), integerDer(x))
    const lines: string = traditional.toString('base64').replace(/(.{64})/g, '$1\n').trim()
    return {
        dsa1024n160: pem(small),
        dsa1024: pem((crypto.generateKeyPairSync as (type: 'dsa', options: object) => NodeCrypto.KeyPairKeyObjectResult)('dsa', {modulusLength: 1024})),
        dsa2048: pem(crypto.generateKeyPairSync('dsa', {modulusLength: 2048, divisorLength: 224})),
        dsa2048n256: pem(crypto.generateKeyPairSync('dsa', {modulusLength: 2048, divisorLength: 256})),
        dsaAes: pem(crypto.generateKeyPairSync('dsa', {modulusLength: 1024, divisorLength: 160}), 'aes-256-cbc'),
        dsaSm4: pem(crypto.generateKeyPairSync('dsa', {modulusLength: 1024, divisorLength: 160}), 'sm4-cbc'),
        dsaTraditional: {private: `-----BEGIN DSA PRIVATE KEY-----\n${lines}\n-----END DSA PRIVATE KEY-----\n`, public: small.publicKey.export({type: 'spki', format: 'pem'}) as string}
    }
}

/**
 * The options of the generations: the lengths OpenSSL takes and refuses, the checks of Node.js, the encodings
 */
const GENERATIONS: Record<string, unknown>[] = [
    {modulusLength: 1024}, {modulusLength: 1024, divisorLength: 160}, {modulusLength: 1024, divisorLength: 256}, {modulusLength: 1100, divisorLength: 160},
    {modulusLength: 1536}, {modulusLength: 2048}, {modulusLength: 2048, divisorLength: 160}, {modulusLength: 2048, divisorLength: 0}, {modulusLength: 1024, divisorLength: 0},
    {modulusLength: 2049, divisorLength: 256}, {modulusLength: 512}, {modulusLength: 768}, {modulusLength: 256}, {modulusLength: 1024, divisorLength: 128},
    {modulusLength: 1024, divisorLength: 161}, {modulusLength: 2048, divisorLength: 512}, {}, {modulusLength: '2048'}, {modulusLength: -1}, {modulusLength: 2048.5},
    {modulusLength: 1024, divisorLength: -1}, {modulusLength: 1024, divisorLength: 1.5}, {modulusLength: 1024, divisorLength: null},
    {modulusLength: 1024, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw'}},
    {modulusLength: 1024, publicKeyEncoding: {type: 'spki', format: 'der'}, privateKeyEncoding: {type: 'pkcs8', format: 'der'}},
    {modulusLength: 1024, privateKeyEncoding: {type: 'pkcs8', format: 'pem', cipher: 'sm4-cbc', passphrase: 'pw'}, publicKeyEncoding: {type: 'spki', format: 'pem'}},
    {modulusLength: 1024, privateKeyEncoding: {type: 'pkcs1', format: 'pem'}, publicKeyEncoding: {type: 'spki', format: 'pem'}},
    {modulusLength: 1024, privateKeyEncoding: {type: 'sec1', format: 'pem'}, publicKeyEncoding: {type: 'spki', format: 'pem'}},
    {modulusLength: 1024, publicKeyEncoding: {format: 'jwk'}}
]

/**
 * The digests of the signatures: those OpenSSL takes for DSA under several names, and those it refuses
 */
const ALGORITHMS: (string | null)[] = [null, 'sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha512-224', 'sha3-256', 'RSA-SHA256', 'sha256WithRSAEncryption', 'SHA256', 'md5', 'ripemd160', 'sm3', 'shake128', 'nope']

/**
 * The scenarios of a seed: the generations once each (synchronous, and some asynchronous), signatures and checks
 * @param seed
 * @param count The signatures and checks
 * @param keys
 * @param crypto Node.js, for the signatures checked
 */
export function dsaScenarios(seed: number, count: number, keys: DsaKeys, crypto: Crypto): DsaScenario[] {
    let state: number = seed >>> 0
    const random = (): number => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]
    const scenarios: DsaScenario[] = [
        ...GENERATIONS.map((options: Record<string, unknown>): DsaScenario => ({op: 'generate', options: options})),
        ...GENERATIONS.filter((_: unknown, index: number): boolean => index % 3 === 0).map((options: Record<string, unknown>): DsaScenario => ({op: 'generateAsync', options: options}))
    ]
    for (let index: number = 0; index < count; index++) {
        const key: string = pick(Object.keys(keys))
        const form: DsaScenario['form'] = pick(['oneShot', 'oneShot', 'callback', 'object'] as const)
        const algorithm: string | null = form === 'object' ? pick(ALGORITHMS.filter((name: string | null): boolean => name !== null && name !== 'nope')) : pick(ALGORITHMS)
        const dsaEncoding: 'der' | 'ieee-p1363' = random() < 0.4 ? 'ieee-p1363' : 'der'
        const input: DsaScenario['input'] = pick(['keyObject', 'pem', 'options', 'der'] as const)
        const scenario: DsaScenario = {op: random() < 0.5 ? 'sign' : 'verify', key: key, input: input, algorithm: algorithm, form: form, dsaEncoding: dsaEncoding}
        if (scenario.op === 'verify') scenario.signature = signatureOf(crypto, keys[key], algorithm, dsaEncoding, random)
        scenarios.push(scenario)
    }
    return scenarios
}

/**
 * A signature to check, made by Node.js: valid, or changed into one which is not (r or s of 0 or of q, negative,
 * DER not minimal or with bytes after, IEEE P1363 of another length, a bit flipped, another message's)
 * @param crypto
 * @param key
 * @param algorithm
 * @param dsaEncoding
 * @param random
 */
function signatureOf(crypto: Crypto, key: DsaKeys[string], algorithm: string | null, dsaEncoding: 'der' | 'ieee-p1363', random: () => number): string {
    const privateKey: NodeCrypto.KeyObject = crypto.createPrivateKey({key: key.private, passphrase: key.passphrase})
    const {q} = dsaNumbers(privateKey.export({type: 'pkcs8', format: 'der'}))
    let signature: Buffer
    try {
        signature = crypto.sign(algorithm, Buffer.from('the message'), {key: privateKey, dsaEncoding: dsaEncoding})
    } catch {
        //A digest DSA does not take: a signature of another to check with it
        signature = crypto.sign('sha256', Buffer.from('the message'), {key: privateKey, dsaEncoding: dsaEncoding})
    }
    const roll: number = random()
    if (roll < 0.5) return signature.toString('hex')
    const size: number = Math.ceil(q.toString(2).length / 8)
    const der = (r: bigint, s: bigint): Buffer => sequenceDer(integerDer(r), integerDer(s))
    const p1363 = (r: bigint, s: bigint): Buffer => Buffer.from(r.toString(16).padStart(size * 2, '0') + s.toString(16).padStart(size * 2, '0'), 'hex')
    const encode = (r: bigint, s: bigint): Buffer => dsaEncoding === 'der' ? der(r, s) : p1363(r, s)
    const changes: (() => Buffer)[] = [
        (): Buffer => encode(0n, 1n), (): Buffer => encode(1n, 0n), (): Buffer => encode(q, 1n), (): Buffer => encode(1n, q), (): Buffer => encode(q + 1n, 1n),
        (): Buffer => Buffer.concat([signature, Buffer.from([0])]), (): Buffer => signature.subarray(0, signature.length - 1),
        (): Buffer => {
            const changed: Buffer = Buffer.from(signature)
            changed[Math.floor(random() * changed.length)] ^= 1 << Math.floor(random() * 8)
            return changed
        },
        //DER only: an integer with a byte of zeros too many, a negative one
        (): Buffer => dsaEncoding === 'der' ? Buffer.concat([Buffer.from([0x30, signature[1] + 1, 0x02, signature[3] + 1, 0x00]), signature.subarray(4)]) : Buffer.alloc(size * 2),
        (): Buffer => dsaEncoding === 'der' ? sequenceDer(Buffer.from([0x02, 0x01, 0x81]), integerDer(1n)) : Buffer.alloc(size * 2, 0xff),
        (): Buffer => crypto.sign('sha256', Buffer.from('another message'), {key: privateKey, dsaEncoding: dsaEncoding})
    ]
    return changes[Math.floor(random() * changes.length)]().toString('hex')
}

/**
 * The evaluator, as source: run(crypto, scenarios, keys) gives a promise of the results (a list of strings for each
 * scenario: its values, or its errors)
 */
export const DSA_EVALUATOR: string = `async (crypto, scenarios, keys) => {
    //A compatible node:crypto (compatCrypto) exports its key objects by a function
    const exportOf = (key, options) => typeof crypto.exportKey === 'function' ? crypto.exportKey(key, options) : key.export(options)
    const failure = (error) => 'error:' + error?.constructor?.name + ' ' + error?.code + ' ' + error?.message + ' ' + JSON.stringify(Object.keys(error ?? {}).filter((name) => !['library', 'reason', 'opensslErrorStack', 'function'].includes(name)))
    const message = Buffer.from('the message')
    const encoded = (value) => typeof value === 'string' ? 'text:' + value : Buffer.isBuffer(value) ? 'der:' + value.toString('hex') : value instanceof crypto.KeyObject ? 'key:' + value.type + ' ' + value.asymmetricKeyType + ' ' + JSON.stringify(value.asymmetricKeyDetails) + ' ' + (value.type === 'private' ? exportOf(value, {type: 'pkcs8', format: 'der'}).toString('hex') : '') : 'value:' + typeof value
    const results = []
    for (const scenario of scenarios) {
        const out = []
        try {
            if (scenario.op === 'generate') {
                const pair = crypto.generateKeyPairSync('dsa', scenario.options)
                out.push(encoded(pair.publicKey), encoded(pair.privateKey))
            } else if (scenario.op === 'generateAsync') {
                out.push(...await new Promise((resolve) => {
                    try {
                        crypto.generateKeyPair('dsa', scenario.options, (error, publicKey, privateKey) => resolve(error ? ['callback ' + failure(error)] : [encoded(publicKey), encoded(privateKey)]))
                    } catch (error) {
                        resolve([failure(error)])
                    }
                }))
            } else {
                const key = keys[scenario.key]
                const signing = scenario.op === 'sign'
                const pem = signing ? key.private : key.public
                const object = signing ? crypto.createPrivateKey({key: key.private, passphrase: key.passphrase}) : crypto.createPublicKey(key.public)
                const der = exportOf(object, signing ? {type: 'pkcs8', format: 'der'} : {type: 'spki', format: 'der'})
                const given = {
                    keyObject: {key: object, dsaEncoding: scenario.dsaEncoding},
                    pem: key.passphrase ? {key: pem, passphrase: key.passphrase, dsaEncoding: scenario.dsaEncoding} : scenario.dsaEncoding === 'der' ? pem : {key: pem, dsaEncoding: scenario.dsaEncoding},
                    options: {key: pem, passphrase: key.passphrase, dsaEncoding: scenario.dsaEncoding},
                    der: {key: der, format: 'der', type: signing ? 'pkcs8' : 'spki', dsaEncoding: scenario.dsaEncoding}
                }[scenario.input]
                const signature = scenario.signature === undefined ? undefined : Buffer.from(scenario.signature, 'hex')
                if (scenario.form === 'object') {
                    const made = signing ? crypto.createSign(scenario.algorithm) : crypto.createVerify(scenario.algorithm)
                    made.update(message.subarray(0, 4))
                    made.update(message.subarray(4))
                    out.push(signing ? 'signature:' + made.sign(given).toString('hex') : 'verified:' + made.verify(given, signature))
                } else if (scenario.form === 'callback') {
                    out.push(await new Promise((resolve) => {
                        try {
                            if (signing) crypto.sign(scenario.algorithm, message, given, (error, value) => resolve(error ? 'callback ' + failure(error) : 'signature:' + value.toString('hex')))
                            else crypto.verify(scenario.algorithm, message, given, signature, (error, value) => resolve(error ? 'callback ' + failure(error) : 'verified:' + value))
                        } catch (error) {
                            resolve(failure(error))
                        }
                    }))
                } else {
                    out.push(signing ? 'signature:' + crypto.sign(scenario.algorithm, message, given).toString('hex') : 'verified:' + crypto.verify(scenario.algorithm, message, given, signature))
                }
            }
        } catch (error) {
            out.push(failure(error))
        }
        results.push(out)
    }
    return results
}`

/**
 * The results with their keys and signatures checked by Node.js: a generated key's domain (p and q prime, q dividing
 * p - 1, g of order q), its key pair (the public key of the private one), a signature checked with the key
 * @param crypto
 * @param scenarios
 * @param keys
 * @param results
 */
export function normalizeDsaResults(crypto: Crypto, scenarios: DsaScenario[], keys: DsaKeys, results: string[][]): string[][] {
    return results.map((outcomes: string[], index: number): string[] => {
        const scenario: DsaScenario = scenarios[index]
        return outcomes.map((outcome: string, position: number): string => {
            if (outcome.startsWith('key:')) {
                const [type, asymmetricKeyType, details, der] = outcome.slice(4).split(' ')
                if (type !== 'private') return `key ${type} ${asymmetricKeyType} ${details}`
                const {p, q, g, x} = dsaNumbers(Buffer.from(der, 'hex'))
                const valid: boolean = crypto.checkPrimeSync(p) && crypto.checkPrimeSync(q) && (p - 1n) % q === 0n && g > 1n && modPow(g, q, p) === 1n && x > 0n && x < q
                const key: NodeCrypto.KeyObject = crypto.createPrivateKey({key: Buffer.from(der, 'hex'), format: 'der', type: 'pkcs8'})
                const signs: boolean = crypto.verify('sha256', Buffer.from('m'), crypto.createPublicKey(key), crypto.sign('sha256', Buffer.from('m'), key))
                return `key ${type} ${asymmetricKeyType} ${details} domain ${valid} signs ${signs}`
            }
            if (outcome.startsWith('text:') || outcome.startsWith('der:')) {
                const text: boolean = outcome.startsWith('text:')
                const value: string = outcome.slice(text ? 5 : 4)
                const label: string = text ? /-----BEGIN ([A-Z ]+)-----/.exec(value)?.[1] ?? 'none' : 'der'
                let read: string
                try {
                    //A pair: its public key, then its private key
                    const isPrivate: boolean = position === 1
                    const key: NodeCrypto.KeyObject = isPrivate ? crypto.createPrivateKey(text ? {key: value, passphrase: 'pw'} : {key: Buffer.from(value, 'hex'), format: 'der', type: 'pkcs8'}) : crypto.createPublicKey(text ? value : {key: Buffer.from(value, 'hex'), format: 'der', type: 'spki'})
                    read = `${key.type} ${key.asymmetricKeyType} ${JSON.stringify(key.asymmetricKeyDetails)}`
                } catch (error) {
                    read = `unread ${(error as Error).message}`
                }
                return `encoded ${label} ${read}`
            }
            if (outcome.startsWith('signature:')) {
                const key: DsaKeys[string] = keys[scenario.key!]
                const signature: Buffer = Buffer.from(outcome.slice(10), 'hex')
                const algorithm: string | null = scenario.algorithm ?? null
                const valid: boolean = crypto.verify(algorithm, Buffer.from('the message'), {key: crypto.createPublicKey(key.public), dsaEncoding: scenario.dsaEncoding}, signature)
                return `signature ${valid} ${scenario.dsaEncoding === 'ieee-p1363' ? signature.length : 'der'}`
            }
            return outcome
        })
    })
}
