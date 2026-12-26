/**
 * Seeded scenarios of the digests the runtime lacks (SM3) with keys, run by one evaluator through two node:crypto and
 * compared: Node.js and the patch (in Node.js by the test of this package, the patch given a node:crypto which refuses
 * SM3 as Bun does; in an executable compiled by Bun by the test of the builder). crypto.sign() and crypto.verify()
 * (with callbacks too), the Sign and Verify objects (made in every way, updated, streamed, used again), and the RSA
 * encryption with an oaepHash; their errors. The keys of the runtime (RSA, EC on the curves of NIST, Ed25519, X25519)
 * and those of the package (SM2, Ed448, RSA-PSS) take part.
 */
import type * as NodeCrypto from 'node:crypto'

type Crypto = typeof NodeCrypto

/**
 * Data given to a call: bytes as a view, a string in an encoding, or text
 */
export type ScenarioData = { hex: string, as: 'Buffer' | 'Uint8Array' | 'DataView' | 'hex' } | { text: string }

/**
 * A scenario: an operation with a key in a form, its options and its data
 */
export interface KeyDigestScenario {
    op: 'sign' | 'verify' | 'publicEncrypt' | 'privateDecrypt' | 'privateEncrypt' | 'publicDecrypt'
    //crypto.sign() or crypto.verify(), createSign() or createVerify(), new crypto.Sign() or crypto.Sign() (and Verify)
    make: 'oneShot' | 'create' | 'construct' | 'call'
    algorithm: string
    key: string
    form: 'object' | 'options' | 'pem' | 'pemOptions' | 'der' | 'jwk' | 'cryptoKey' | 'wrongType' | 'secret' | 'number' | 'none'
    options: { padding?: number, saltLength?: number, dsaEncoding?: string, oaepLabel?: ScenarioData, encoding?: string }
    data: ScenarioData
    chunks: number
    stream?: boolean
    callback?: boolean
    encoding?: string
    again?: 'sign' | 'update'
    altered?: 'flip' | 'truncate' | 'zero' | 'number'
    //The signature checked, the ciphertext decrypted: made by Node.js (prepareKeyDigestScenarios)
    input?: string
}

/**
 * The keys of the scenarios, by name: their PEMs
 */
export type KeyDigestKeys = Record<string, { privateKey: string, publicKey: string }>

/**
 * The keys of the scenarios, made by Node.js
 * @param crypto
 */
export function keyDigestKeys(crypto: Crypto): KeyDigestKeys {
    const pem = (pair: NodeCrypto.KeyPairKeyObjectResult): { privateKey: string, publicKey: string } => ({
        privateKey: pair.privateKey.export({type: 'pkcs8', format: 'pem'}) as string,
        publicKey: pair.publicKey.export({type: 'spki', format: 'pem'}) as string
    })
    return {
        rsa1024: pem(crypto.generateKeyPairSync('rsa', {modulusLength: 1024})),
        rsa2048: pem(crypto.generateKeyPairSync('rsa', {modulusLength: 2048})),
        p224: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'P-224'})),
        p256: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'})),
        p384: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'P-384'})),
        p521: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'P-521'})),
        ed25519: pem(crypto.generateKeyPairSync('ed25519')),
        x25519: pem(crypto.generateKeyPairSync('x25519')),
        sm2: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'SM2'})),
        secp256k1: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'secp256k1'})),
        ed448: pem(crypto.generateKeyPairSync('ed448')),
        rsaPss: pem(crypto.generateKeyPairSync('rsa-pss', {modulusLength: 1024}))
    }
}

const KEYS: string[] = ['rsa1024', 'rsa1024', 'rsa2048', 'p224', 'p256', 'p256', 'p384', 'p521', 'ed25519', 'x25519', 'sm2', 'sm2', 'secp256k1', 'ed448', 'rsaPss']
const ALGORITHMS: string[] = ['sm3', 'sm3', 'sm3', 'SM3', 'RSA-SM3', 'sm3WithRSAEncryption', '1.2.156.10197.1.401']

/**
 * The digests a runtime refuses for a type of key, or by their object identifiers (Bun, BoringSSL), and those OpenSSL
 * refuses for RSA, by their names as Node.js takes them
 */
export const REFUSED_DIGESTS: string[] = ['sha3-256', 'SHA3-512', 'RSA-SHA3-224', 'sha3-384', 'sha512-224', 'sha512-256', 'RSA-SHA512/256', 'md5', 'ripemd160', 'RSA-RIPEMD160',
    'blake2b512', 'blake2s256', 'shake256', '2.16.840.1.101.3.4.2.1', '2.16.840.1.101.3.4.2.8', '2.16.840.1.101.3.4.2.6', '1.3.36.3.2.1', '1.3.14.3.2.26', '1.2.840.113549.2.5', 'md5-sha1', 'SHA-256', 'sha2-384']
const SIGNING_FORMS: KeyDigestScenario['form'][] = ['object', 'object', 'options', 'options', 'pem', 'pemOptions', 'pemOptions', 'der', 'jwk', 'cryptoKey', 'wrongType', 'secret', 'number', 'none']
const ENCRYPTION_FORMS: KeyDigestScenario['form'][] = ['options', 'options', 'options', 'pemOptions', 'pemOptions', 'der', 'jwk', 'cryptoKey', 'wrongType', 'secret']

/**
 * The scenarios of a seed
 * @param seed
 * @param count
 * @param sha256 Whether some scenarios take SHA-256 (the runtime's digest: the paths of the runtime), as the test of
 * the package compares them
 * @param algorithms The digests of the scenarios (SM3 by its names by default)
 */
export function keyDigestScenarios(seed: number, count: number, sha256: boolean = true, algorithms: readonly string[] = ALGORITHMS): KeyDigestScenario[] {
    let state: number = seed >>> 0
    const random = (): number => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]
    const hex = (length: number): string => Array.from({length: length}, (): string => Math.floor(random() * 256).toString(16).padStart(2, '0')).join('')
    const data = (length: number, text: boolean): ScenarioData => text && random() < 0.3 ? {text: 'text '.repeat(length >> 2)} : {hex: hex(length), as: pick(['Buffer', 'Uint8Array', 'DataView', ...(text ? [] : ['hex'] as const)] as const)}
    const scenarios: KeyDigestScenario[] = []
    for (let index: number = 0; index < count; index++) {
        const roll: number = random()
        const op: KeyDigestScenario['op'] = roll < 0.32 ? 'sign' : roll < 0.64 ? 'verify' : roll < 0.78 ? 'publicEncrypt' : roll < 0.92 ? 'privateDecrypt' : roll < 0.96 ? 'privateEncrypt' : 'publicDecrypt'
        const signing: boolean = op === 'sign' || op === 'verify'
        const make: KeyDigestScenario['make'] = signing ? pick(['oneShot', 'oneShot', 'create', 'create', 'construct', 'call'] as const) : 'oneShot'
        const key: string = signing ? pick(KEYS) : pick(['rsa1024', 'rsa1024', 'rsa1024', 'rsa2048', 'p256', 'rsaPss'])
        const form: KeyDigestScenario['form'] = pick(signing ? SIGNING_FORMS : ENCRYPTION_FORMS)
        const options: KeyDigestScenario['options'] = {}
        if (signing) {
            const rsa: boolean = key.startsWith('rsa')
            if (random() < (rsa ? 0.5 : 0.1)) options.padding = pick([1, 6, 6, 3, 4, 5, 99])
            if (random() < (rsa ? 0.4 : 0.1)) options.saltLength = pick([-1, -2, -3, 0, 20, 32, 1000])
            if (random() < (rsa ? 0.1 : 0.5)) options.dsaEncoding = pick(['der', 'ieee-p1363', 'ieee-p1363'])
        } else {
            if (random() < 0.5) options.padding = pick([0, 1, 3, 4, 4, 6])
            if (random() < 0.4) options.oaepLabel = random() < 0.5 ? {text: 'label'} : {hex: hex(Math.floor(random() * 20)), as: 'Buffer'}
            if (random() < 0.15) options.encoding = 'hex'
        }
        //The bare forms take no options
        if (form === 'object' || form === 'pem' || form === 'number' || form === 'none') for (const name of Object.keys(options)) delete options[name as keyof typeof options]
        const length: number = signing ? Math.floor(random() * 200) : options.padding === 3 ? (key === 'rsa2048' ? 256 : 128) : pick([0, 1, 10, 30, 62, 63, 64, 100])
        const scenario: KeyDigestScenario = {
            op: op,
            make: make,
            algorithm: sha256 && random() < 0.08 ? 'sha256' : pick(algorithms),
            key: key,
            form: form,
            options: options,
            data: options.encoding === 'hex' ? {hex: hex(length), as: 'hex'} : data(length, make === 'oneShot'),
            chunks: 1 + Math.floor(random() * 3)
        }
        if (make !== 'oneShot') {
            if (random() < 0.3) scenario.stream = true
            if (random() < 0.3) scenario.encoding = pick(['hex', 'base64', 'buffer', 'latin1'])
            if (random() < 0.2) scenario.again = pick(['sign', 'update'] as const)
        } else if (signing && random() < 0.3) {
            scenario.callback = true
        }
        if (op === 'verify' && random() < 0.5) scenario.altered = pick(['flip', 'truncate', 'zero', 'number'] as const)
        if (op === 'privateDecrypt' && random() < 0.15) scenario.altered = 'flip'
        scenarios.push(scenario)
    }
    return scenarios
}

/**
 * The options of a scenario as the calls take them (the label decoded)
 * @param scenario
 * @param algorithm The oaepHash of the RSA encryption
 */
function callOptions(scenario: KeyDigestScenario, algorithm?: string): Record<string, unknown> {
    const options: Record<string, unknown> = {...scenario.options}
    if (scenario.options.oaepLabel) options.oaepLabel = 'text' in scenario.options.oaepLabel ? scenario.options.oaepLabel.text : Buffer.from(scenario.options.oaepLabel.hex, 'hex')
    if (algorithm !== undefined) options.oaepHash = algorithm
    return options
}

/**
 * The bytes of the data of a scenario (as Node.js reads them to sign or encrypt)
 * @param data
 */
function dataBytes(data: ScenarioData): Buffer {
    return 'text' in data ? Buffer.from(data.text) : Buffer.from(data.hex, 'hex')
}

/**
 * The signatures to check and the ciphertexts to decrypt, made by Node.js with the scenarios' keys
 * @param crypto
 * @param scenarios
 * @param keys
 */
export function prepareKeyDigestScenarios(crypto: Crypto, scenarios: KeyDigestScenario[], keys: KeyDigestKeys): KeyDigestScenario[] {
    return scenarios.map((scenario: KeyDigestScenario): KeyDigestScenario => {
        const {privateKey, publicKey} = keys[scenario.key]
        const data: Buffer = dataBytes(scenario.data)
        let input: Buffer | undefined
        if (scenario.op === 'verify') {
            try {
                const options = {...callOptions(scenario), key: privateKey} as NodeCrypto.SignPrivateKeyInput
                input = scenario.make === 'oneShot' ? crypto.sign(scenario.algorithm, data, options) : crypto.createSign(scenario.algorithm).update(data).sign(options)
            } catch {
                input = crypto.randomBytes(64)
            }
            if (scenario.altered === 'flip') input[input.length >> 1] ^= 4
            if (scenario.altered === 'truncate') input = input.subarray(1)
            if (scenario.altered === 'zero') input = Buffer.alloc(input.length)
        } else if (scenario.op === 'privateDecrypt' || scenario.op === 'publicDecrypt') {
            try {
                const oaep: boolean = !scenario.options.padding || scenario.options.padding === 4
                input = scenario.op === 'privateDecrypt'
                    ? crypto.publicEncrypt({...callOptions(scenario, oaep ? scenario.algorithm : undefined), key: publicKey, padding: oaep ? 4 : scenario.options.padding === 3 ? 3 : 1} as NodeCrypto.RsaPublicKey, data)
                    : crypto.privateEncrypt({key: privateKey, padding: scenario.options.padding === 3 ? 3 : 1}, data)
            } catch {
                input = crypto.randomBytes(scenario.key === 'rsa2048' ? 256 : 128)
            }
            if (scenario.altered === 'flip') input[input.length >> 1] ^= 4
        }
        return input ? {...scenario, input: input.toString('hex')} : scenario
    })
}

/**
 * The evaluator, as source: run(crypto, scenarios, keys) gives a promise of the results (a list of strings for each
 * scenario: the values of its steps, or their errors; signatures and ciphertexts as they came, for
 * normalizeKeyDigestResults)
 */
export const KEY_DIGEST_EVALUATOR: string = `async (crypto, scenarios, keys) => {
    //A compatible node:crypto (compatCrypto) exports its key objects by a function
    const exportOf = (key, options) => typeof crypto.exportKey === 'function' ? crypto.exportKey(key, options) : key.export(options)
    const pairs = {}
    const pairOf = (name) => pairs[name] ??= {privateKey: crypto.createPrivateKey(keys[name].privateKey), publicKey: crypto.createPublicKey(keys[name].publicKey)}
    const failure = (error) => 'error:' + error?.constructor?.name + ' ' + error?.code + ' ' + error?.message
    const attempt = async (step) => {
        try {
            return await step()
        } catch (error) {
            return failure(error)
        }
    }
    const view = (data) => {
        if ('text' in data) return data.text
        const bytes = Buffer.from(data.hex, 'hex')
        const copy = new Uint8Array(bytes)
        switch (data.as) {
            case 'Buffer': return bytes
            case 'DataView': return new DataView(copy.buffer)
            case 'hex': return data.hex
            default: return copy
        }
    }
    const chunks = (data, count) => {
        if ('text' in data) return [data.text]
        const parts = []
        const size = Math.ceil(data.hex.length / 2 / count) * 2 || 2
        for (let at = 0; at < data.hex.length; at += size) parts.push(view({hex: data.hex.slice(at, at + size), as: data.as}))
        return parts.length ? parts : [view(data)]
    }
    const webAlgorithm = (key, encrypting) => {
        switch (key.asymmetricKeyType) {
            case 'rsa': return encrypting ? [{name: 'RSA-OAEP', hash: 'SHA-256'}, ['encrypt'], ['decrypt']] : [{name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, ['verify'], ['sign']]
            case 'rsa-pss': return [{name: 'RSA-PSS', hash: 'SHA-256'}, ['verify'], ['sign']]
            case 'ec': return [{name: 'ECDSA', namedCurve: {prime256v1: 'P-256', secp384r1: 'P-384', secp521r1: 'P-521'}[key.asymmetricKeyDetails.namedCurve] ?? 'P-224'}, ['verify'], ['sign']]
            case 'ed25519': return ['Ed25519', ['verify'], ['sign']]
            case 'ed448': return ['Ed448', ['verify'], ['sign']]
            case 'x25519': return ['X25519', [], ['deriveBits']]
            default: return [{name: 'ECDSA', namedCurve: 'P-256'}, ['verify'], ['sign']]
        }
    }
    const keyInput = (scenario, kind, extra) => {
        const pair = pairOf(scenario.key)
        const key = pair[kind + 'Key']
        const pem = keys[scenario.key][kind + 'Key']
        const options = {...scenario.options, ...extra}
        if (scenario.options.oaepLabel) options.oaepLabel = view(scenario.options.oaepLabel)
        const type = kind === 'private' ? 'pkcs8' : 'spki'
        switch (scenario.form) {
            case 'object': return key
            case 'options': return {...options, key: key}
            case 'pem': return pem
            case 'pemOptions': return {...options, key: pem}
            case 'der': return {...options, key: exportOf(key, {type: type, format: 'der'}), format: 'der', type: type}
            case 'jwk': return {...options, key: exportOf(key, {format: 'jwk'}), format: 'jwk'}
            case 'cryptoKey': {
                const [algorithm, publicUsages, privateUsages] = webAlgorithm(key, !scenario.op.endsWith('ign') && scenario.op !== 'verify')
                return {...options, key: key.toCryptoKey(algorithm, true, kind === 'private' ? privateUsages : publicUsages)}
            }
            case 'wrongType': return {...options, key: kind === 'private' ? pair.publicKey : crypto.createSecretKey(Buffer.alloc(16))}
            case 'secret': return {...options, key: crypto.createSecretKey(Buffer.alloc(16, 1))}
            case 'number': return 123
            default: return undefined
        }
    }
    const signature = (value, encoding) => 'signature:' + typeof value + ':' + (typeof value === 'string' ? Buffer.from(value, encoding) : Buffer.from(value)).toString('hex')
    const make = (scenario, name) => {
        if (scenario.make === 'create') return crypto['create' + name](scenario.algorithm)
        if (scenario.make === 'construct') return new crypto[name](scenario.algorithm)
        return crypto[name](scenario.algorithm)
    }
    const feed = (object, scenario, out) => {
        const parts = chunks(scenario.data, scenario.chunks)
        for (const part of parts) {
            const encoding = typeof part === 'string' && scenario.data.as === 'hex' ? 'hex' : undefined
            if (scenario.stream) object.write(part, encoding)
            else out.push(String(object.update(part, encoding) === object))
        }
        if (scenario.stream) object.end()
    }
    const results = []
    for (const scenario of scenarios) {
        const out = []
        try {
            const data = view(scenario.data)
            const input = scenario.input === undefined ? undefined : Buffer.from(scenario.input, 'hex')
            const checked = scenario.altered === 'number' ? 5 : input
            if (scenario.op === 'sign' && scenario.make === 'oneShot') {
                const key = keyInput(scenario, 'private')
                if (!scenario.callback) out.push(signature(crypto.sign(scenario.algorithm, data, key)))
                else out.push(await new Promise((resolve) => {
                    try {
                        const returned = crypto.sign(scenario.algorithm, data, key, (error, value) => resolve('callback:' + (error ? failure(error) : signature(value))))
                        if (returned !== undefined) resolve('returned:' + String(returned))
                    } catch (error) {
                        resolve(failure(error))
                    }
                }))
            } else if (scenario.op === 'verify' && scenario.make === 'oneShot') {
                const key = keyInput(scenario, 'public')
                if (!scenario.callback) out.push('boolean:' + crypto.verify(scenario.algorithm, data, key, checked))
                else out.push(await new Promise((resolve) => {
                    try {
                        const returned = crypto.verify(scenario.algorithm, data, key, checked, (error, value) => resolve('callback:' + (error ? failure(error) : 'boolean:' + value)))
                        if (returned !== undefined) resolve('returned:' + String(returned))
                    } catch (error) {
                        resolve(failure(error))
                    }
                }))
            } else if (scenario.op === 'sign') {
                const object = make(scenario, 'Sign')
                feed(object, scenario, out)
                out.push(await attempt(() => signature(object.sign(keyInput(scenario, 'private'), scenario.encoding), scenario.encoding)))
                if (scenario.again === 'sign') out.push(await attempt(() => signature(object.sign(keyInput(scenario, 'private')))))
                if (scenario.again === 'update') out.push(await attempt(() => String(object.update('more') === object)))
            } else if (scenario.op === 'verify') {
                const object = make(scenario, 'Verify')
                feed(object, scenario, out)
                const given = scenario.encoding && scenario.encoding !== 'buffer' && Buffer.isBuffer(checked) ? checked.toString(scenario.encoding) : checked
                out.push(await attempt(() => 'boolean:' + object.verify(keyInput(scenario, 'public'), given, scenario.encoding)))
                if (scenario.again === 'sign') out.push(await attempt(() => 'boolean:' + object.verify(keyInput(scenario, 'public'), given, scenario.encoding)))
                if (scenario.again === 'update') out.push(await attempt(() => String(object.update('more') === object)))
            } else {
                const kind = scenario.op === 'publicEncrypt' || scenario.op === 'publicDecrypt' ? 'public' : 'private'
                const given = scenario.op.endsWith('Decrypt') ? (scenario.options.encoding === 'hex' ? scenario.input : input) : data
                const value = crypto[scenario.op](keyInput(scenario, kind, {oaepHash: scenario.algorithm}), given)
                out.push((scenario.op === 'publicEncrypt' ? 'ciphertext:' : 'buffer:') + Buffer.from(value).toString('hex'))
            }
        } catch (error) {
            out.push(failure(error))
        }
        results.push(out)
    }
    return results
}`

/**
 * The results with their signatures checked and their ciphertexts decrypted by Node.js: a signature is valid or not
 * (its bytes kept where they are the same each time, RSA with PKCS #1 v1.5), a ciphertext decrypts to its data or not
 * @param crypto
 * @param scenarios
 * @param keys
 * @param results
 */
export function normalizeKeyDigestResults(crypto: Crypto, scenarios: KeyDigestScenario[], keys: KeyDigestKeys, results: string[][]): string[][] {
    return results.map((outcomes: string[], index: number): string[] => {
        const scenario: KeyDigestScenario = scenarios[index]
        const {privateKey, publicKey} = keys[scenario.key]
        const data: Buffer = dataBytes(scenario.data)
        return outcomes.map((outcome: string): string => {
            const signed: RegExpExecArray | null = /^(callback:)?signature:(\w+):([0-9a-f]*)$/.exec(outcome)
            if (signed) {
                const bytes: Buffer = Buffer.from(signed[3], 'hex')
                const options = {...callOptions(scenario), key: publicKey} as NodeCrypto.VerifyPublicKeyInput
                let valid: string
                try {
                    valid = String(scenario.make === 'oneShot' ? crypto.verify(scenario.algorithm, data, options, bytes) : crypto.createVerify(scenario.algorithm).update(data).verify(options, bytes))
                } catch (error) {
                    valid = `unchecked ${(error as Error).message}`
                }
                const deterministic: boolean = scenario.key.startsWith('rsa') && scenario.key !== 'rsaPss' && (scenario.options.padding === undefined || scenario.options.padding === 1)
                return `${signed[1] ?? ''}signature:${signed[2]}:${valid}${deterministic ? `:${signed[3]}` : ''}`
            }
            if (outcome.startsWith('ciphertext:')) {
                try {
                    const padding: number | undefined = scenario.options.padding || undefined
                    return `ciphertext:decrypts:${crypto.privateDecrypt({...callOptions(scenario, scenario.algorithm), key: privateKey, padding: padding} as NodeCrypto.RsaPrivateKey, Buffer.from(outcome.slice(11), 'hex')).toString('hex')}`
                } catch (error) {
                    return `ciphertext:fails ${(error as Error).message}`
                }
            }
            return outcome
        })
    })
}
