/**
 * Scenarios of the WebCrypto of Ed448 and X448, run by one evaluator through two WebCryptos and compared: the native
 * one of Node.js and the one of the patch (in Node.js by the test of this package, which patches Node.js itself; in an
 * executable compiled by Bun by the test of the builder). Imports, exports, signatures, agreements, derived keys,
 * wrapped keys, the toCryptoKey of key objects, SubtleCrypto.supports, and their errors (class, name, code, message,
 * cause; compared by their presence: compareWebCrypto).
 */
import {type LeftOut, type WebReference, webReference} from './Reference.js'

export {webReference, type WebReference}

/**
 * A key of the fixtures: its algorithm, its bytes (hex), its usages, its JWKs
 */
export interface WebCryptoFixture {
    algorithm: unknown
    pkcs8?: string
    spki?: string
    raw?: string
    privateUsages?: string[]
    publicUsages?: string[]
    usages?: string[]
    jwkPrivate?: Record<string, unknown>
    jwkPublic?: Record<string, unknown>
    /**
     * Whether a secret key is imported extractable (not the keys of HKDF)
     */
    extractable?: boolean
}

/**
 * The fixtures: the keys, and keys wrapped by Node.js (hex)
 */
export interface WebCryptoFixtures {
    keys: Record<string, WebCryptoFixture>
    wrapped: Record<string, string>
}

/**
 * A scenario: a method of SubtleCrypto (or supports, toCryptoKey, KeyObject.from) and its arguments, given in the
 * notation of the evaluator ({$key}, {$hex}, {$buffer}, {$jwk}, {$result}…). opaque: random results, compared by
 * their shapes; native: errors of the runtime (the ciphers of wrapKey and unwrapKey, its reading of bytes which are not
 * keys of these types), compared by their classes, names and messages: their causes are the runtime's (the queue of
 * errors of OpenSSL, which may hold an earlier one). The scenarios are calls the patch receives: those which reach the
 * runtime alone give its own errors.
 */
export interface WebCryptoScenario {
    label: string
    method: string
    args: unknown[]
    opaque?: boolean
    native?: boolean
}

/**
 * The result of a scenario: its value as the evaluator shows it, or its error
 */
export interface WebCryptoResult {
    value?: unknown
    error?: { constructor?: string, name?: string, code?: unknown, message?: string, cause?: string, causeCode?: unknown }
}

/**
 * The WebCrypto the evaluator runs on: the methods of SubtleCrypto, its supports, the key objects of node:crypto
 */
export interface WebCryptoEnvironment {
    call(method: string, ...args: unknown[]): Promise<unknown>
    supports(...args: unknown[]): boolean
    keyObject(der: Uint8Array, type: 'spki' | 'pkcs8'): unknown
    secretKeyObject(bytes: Uint8Array): unknown
    fromCryptoKey(key: unknown): unknown
    isCryptoKey(value: unknown): boolean
    isKeyObject(value: unknown): boolean
}

/**
 * The evaluator, as source: run(environment, fixtures, scenarios) gives a promise of the results
 */
export const WEBCRYPTO_EVALUATOR: string = `async (env, fixtures, scenarios) => {
    const bytesOf = (value) => value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    const hex = (value) => Buffer.from(bytesOf(value)).toString('hex')
    const keys = {}
    for (const [name, fixture] of Object.entries(fixtures.keys)) {
        const entry = keys[name] = {}
        if (fixture.pkcs8) entry.private = await env.call('importKey', 'pkcs8', Buffer.from(fixture.pkcs8, 'hex'), fixture.algorithm, true, fixture.privateUsages)
        if (fixture.spki) entry.public = await env.call('importKey', 'spki', Buffer.from(fixture.spki, 'hex'), fixture.algorithm, true, fixture.publicUsages)
        if (fixture.raw) entry.secret = await env.call('importKey', fixture.algorithm === 'AES-OCB' ? 'raw-secret' : 'raw', Buffer.from(fixture.raw, 'hex'), fixture.algorithm, fixture.extractable ?? true, fixture.usages)
        if (fixture.raw) entry.secretObject = env.secretKeyObject(Buffer.from(fixture.raw, 'hex'))
        if (fixture.pkcs8) entry.privateObject = env.keyObject(Buffer.from(fixture.pkcs8, 'hex'), 'pkcs8')
        if (fixture.spki) entry.publicObject = env.keyObject(Buffer.from(fixture.spki, 'hex'), 'spki')
    }
    const values = {}
    const decode = (value) => {
        if (Array.isArray(value)) return value.map(decode)
        if (value === null || typeof value !== 'object') return value
        if ('$key' in value) return keys[value.$key][value.which ?? 'private']
        if ('$hex' in value) return new Uint8Array(Buffer.from(value.$hex, 'hex'))
        if ('$buffer' in value) return new Uint8Array(Buffer.from(value.$buffer, 'hex')).buffer
        if ('$view' in value) { const bytes = new Uint8Array(Buffer.from(value.$view, 'hex')); return new DataView(bytes.buffer) }
        if ('$nodeBuffer' in value) return Buffer.from(value.$nodeBuffer, 'hex')
        if ('$shared' in value) return new Uint8Array(new SharedArrayBuffer(value.$shared))
        if ('$wrapped' in value) return Buffer.from(fixtures.wrapped[value.$wrapped], 'hex')
        if ('$undefined' in value) return undefined
        if ('$symbol' in value) return Symbol(value.$symbol)
        if ('$bigint' in value) return BigInt(value.$bigint)
        if ('$result' in value) return value.member ? values[value.$result]?.[value.member] : values[value.$result]
        if ('$jwk' in value) {
            const fixture = fixtures.keys[value.$jwk]
            const jwk = {...(value.which === 'public' ? fixture.jwkPublic : fixture.jwkPrivate)}
            for (const [member, replacement] of Object.entries(value.patch ?? {})) {
                if (replacement && typeof replacement === 'object' && '$delete' in replacement) delete jwk[member]
                else jwk[member] = decode(replacement)
            }
            return jwk
        }
        return Object.fromEntries(Object.entries(value).map(([member, item]) => [member, decode(item)]))
    }
    const show = async (value, opaque) => {
        if (value instanceof ArrayBuffer) return opaque ? {byteLength: value.byteLength} : {$buffer: hex(value)}
        if (typeof value === 'string') return opaque && value.length > 16 ? {stringLength: value.length} : value
        if (value === null || typeof value !== 'object') return value
        if (env.isCryptoKey(value)) {
            const algorithm = Object.fromEntries(Object.entries(value.algorithm).sort(([a], [b]) => a < b ? -1 : 1))
            const shown = {type: value.type, extractable: value.extractable, algorithm: algorithm, usages: value.usages, same: value.algorithm === value.algorithm && value.usages === value.usages}
            if (value.extractable && !opaque) shown.export = hex(await env.call('exportKey', value.type === 'secret' ? (value.algorithm.name === 'AES-OCB' ? 'raw-secret' : 'raw') : value.type === 'private' ? 'pkcs8' : 'spki', value))
            const keyObject = env.fromCryptoKey(value)
            shown.keyObject = {type: keyObject.type, asymmetricKeyType: keyObject.asymmetricKeyType}
            //The secret keys are the runtime's (the keys deriveKey makes): their key objects as it makes them
            if (value.type !== 'secret') shown.keyObject.same = keyObject === env.fromCryptoKey(value)
            return {$cryptoKey: shown}
        }
        if (env.isKeyObject(value)) return {$keyObject: {type: value.type, asymmetricKeyType: value.asymmetricKeyType, export: opaque ? undefined : hex(value.export({format: 'der', type: value.type === 'private' ? 'pkcs8' : 'spki'}))}}
        if (Array.isArray(value)) return Promise.all(value.map((item) => show(item, opaque)))
        const shown = {}
        for (const [member, item] of Object.entries(value)) shown[member] = await show(item, opaque)
        return {$object: shown, nullPrototype: Object.getPrototypeOf(value) === null}
    }
    const failure = (error) => ({constructor: error?.constructor?.name, name: error?.name, code: error?.code, message: error?.message, cause: error?.cause?.message, causeCode: error?.cause?.code})
    const results = []
    for (const scenario of scenarios) {
        try {
            const args = decode(scenario.args)
            let value
            if (scenario.method === 'supports') value = env.supports(...args)
            else if (scenario.method === 'toCryptoKey') value = args[0].toCryptoKey(...args.slice(1))
            else if (scenario.method === 'fromCryptoKey') value = env.fromCryptoKey(args[0])
            else value = await env.call(scenario.method, ...args)
            values[scenario.label] = value
            results.push({value: await show(value, scenario.opaque)})
        } catch (error) {
            results.push({error: failure(error)})
        }
    }
    return results
}`

/**
 * The subset of SubtleCrypto the fixtures are made with
 */
interface FixtureSubtle {
    generateKey(...args: unknown[]): Promise<any>
    exportKey(...args: unknown[]): Promise<any>
    importKey(...args: unknown[]): Promise<any>
    wrapKey(...args: unknown[]): Promise<ArrayBuffer>
}

/**
 * The fixtures, made by the native WebCrypto of Node.js
 * @param subtle
 * @param iv The initialization vector of the AES-GCM wraps (hex)
 */
export async function webCryptoFixtures(subtle: FixtureSubtle, iv: string): Promise<WebCryptoFixtures> {
    const hex = (buffer: ArrayBuffer): string => Buffer.from(buffer).toString('hex')
    const keys: Record<string, WebCryptoFixture> = {}
    const pairs: Record<string, { algorithm: unknown, privateUsages: string[], publicUsages: string[], generate: unknown }> = {
        ed1: {algorithm: 'Ed448', privateUsages: ['sign'], publicUsages: ['verify'], generate: 'Ed448'},
        ed2: {algorithm: 'Ed448', privateUsages: ['sign'], publicUsages: ['verify'], generate: 'Ed448'},
        x1: {algorithm: 'X448', privateUsages: ['deriveBits', 'deriveKey'], publicUsages: [], generate: 'X448'},
        x2: {algorithm: 'X448', privateUsages: ['deriveBits', 'deriveKey'], publicUsages: [], generate: 'X448'},
        ed25519: {algorithm: 'Ed25519', privateUsages: ['sign'], publicUsages: ['verify'], generate: 'Ed25519'},
        x25519: {algorithm: 'X25519', privateUsages: ['deriveBits', 'deriveKey'], publicUsages: [], generate: 'X25519'},
        oaep: {algorithm: {name: 'RSA-OAEP', hash: 'SHA-256'}, privateUsages: ['decrypt', 'unwrapKey'], publicUsages: ['encrypt', 'wrapKey'], generate: {name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'}}
    }
    for (const [name, pair] of Object.entries(pairs)) {
        const generated = await subtle.generateKey(pair.generate, true, [...pair.privateUsages, ...pair.publicUsages])
        keys[name] = {
            algorithm: pair.algorithm, privateUsages: pair.privateUsages, publicUsages: pair.publicUsages,
            pkcs8: hex(await subtle.exportKey('pkcs8', generated.privateKey)), spki: hex(await subtle.exportKey('spki', generated.publicKey)),
            jwkPrivate: await subtle.exportKey('jwk', generated.privateKey), jwkPublic: await subtle.exportKey('jwk', generated.publicKey)
        }
    }
    const secrets: Record<string, { algorithm: unknown, usages: string[], generate: unknown }> = {
        kw: {algorithm: 'AES-KW', usages: ['wrapKey', 'unwrapKey'], generate: {name: 'AES-KW', length: 256}},
        gcm: {algorithm: 'AES-GCM', usages: ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'], generate: {name: 'AES-GCM', length: 256}},
        gcmEncrypt: {algorithm: 'AES-GCM', usages: ['encrypt', 'decrypt'], generate: {name: 'AES-GCM', length: 128}},
        hmac: {algorithm: {name: 'HMAC', hash: 'SHA-256'}, usages: ['sign', 'verify'], generate: {name: 'HMAC', hash: 'SHA-256'}},
        ocb: {algorithm: 'AES-OCB', usages: ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'], generate: {name: 'AES-OCB', length: 256}},
        ocbEncrypt: {algorithm: 'AES-OCB', usages: ['encrypt', 'decrypt'], generate: {name: 'AES-OCB', length: 128}}
    }
    for (const [name, secret] of Object.entries(secrets)) {
        const generated = await subtle.generateKey(secret.generate, true, secret.usages)
        keys[name] = {algorithm: secret.algorithm, usages: secret.usages, raw: hex(await subtle.exportKey(secret.algorithm === 'AES-OCB' ? 'raw-secret' : 'raw', generated))}
    }
    //A key of HKDF (its bytes, imported not extractable)
    keys.hkdf = {algorithm: 'HKDF', usages: ['deriveKey', 'deriveBits'], raw: Buffer.from(Array.from({length: 32}, (_: unknown, index: number): number => index * 7 & 0xff)).toString('hex'), extractable: false}
    //The keys of the fixtures wrapped by Node.js, in the formats which wrap
    const wrapped: Record<string, string> = {}
    const imported = async (name: string, which: 'private' | 'public'): Promise<unknown> => {
        const fixture: WebCryptoFixture = keys[name]
        return subtle.importKey(which === 'private' ? 'pkcs8' : 'spki', Buffer.from((which === 'private' ? fixture.pkcs8 : fixture.spki)!, 'hex'), fixture.algorithm, true, which === 'private' ? fixture.privateUsages : fixture.publicUsages)
    }
    const kw: unknown = await subtle.importKey('raw', Buffer.from(keys.kw.raw!, 'hex'), 'AES-KW', true, ['wrapKey', 'unwrapKey'])
    const gcm: unknown = await subtle.importKey('raw', Buffer.from(keys.gcm.raw!, 'hex'), 'AES-GCM', true, ['wrapKey', 'unwrapKey'])
    const oaep: unknown = await imported('oaep', 'public')
    for (const name of ['ed1', 'x1']) {
        for (const which of ['private', 'public'] as const) {
            const key: unknown = await imported(name, which)
            for (const format of which === 'private' ? ['jwk', 'pkcs8'] : ['jwk', 'spki', 'raw']) {
                for (const [wrapping, wrappingKey, algorithm] of [['kw', kw, 'AES-KW'], ['gcm', gcm, {name: 'AES-GCM', iv: Buffer.from(iv, 'hex')}], ['oaep', oaep, {name: 'RSA-OAEP'}]] as const) {
                    try {
                        wrapped[`${name}.${which}.${format}.${wrapping}`] = hex(await subtle.wrapKey(format, key, wrappingKey, algorithm))
                    } catch {
                        //A length AES-KW does not wrap
                    }
                }
            }
        }
    }
    return {keys: keys, wrapped: wrapped}
}

/**
 * The scenarios of the fixtures, their data from a seed
 * @param fixtures
 * @param seed
 * @param iv The initialization vector of the AES-GCM wraps (hex)
 * @param features What the WebCrypto of the Node.js which runs the scenarios has: getPublicKey, SubtleCrypto.supports
 */
export function webCryptoScenarios(fixtures: WebCryptoFixtures, seed: number, iv: string, features: { getPublicKey: boolean, supports: boolean }): WebCryptoScenario[] {
    const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
    const bytes = (length: number): string => Buffer.from(Array.from({length: length}, (): number => Math.floor(random() * 256))).toString('hex')
    const scenarios: WebCryptoScenario[] = []
    let count: number = 0
    const add = (method: string, args: unknown[], options: { opaque?: boolean, native?: boolean, label?: string } = {}): string => {
        const label: string = options.label ?? `${method} ${count++}`
        scenarios.push({label: label, method: method, args: args, opaque: options.opaque, native: options.native})
        return label
    }
    const key = (name: string, which: string = 'private'): unknown => ({$key: name, which: which})
    const fixture = (name: string): WebCryptoFixture => fixtures.keys[name]
    const gcmParameters = {name: 'AES-GCM', iv: {$hex: iv}}

    //Imports: each format, the names of the algorithms in their cases, the usages, extractable or not
    for (const name of ['ed1', 'x1']) {
        const algorithm: string = fixture(name).algorithm as string
        const privateUsages: string[] = fixture(name).privateUsages!
        const raw: string = Buffer.from(fixture(name).jwkPublic!.x as string, 'base64url').toString('hex')
        for (const algorithmName of [algorithm, algorithm.toLowerCase(), {name: algorithm.toUpperCase()}, {name: algorithm, extra: 1}]) {
            add('importKey', ['spki', {$hex: fixture(name).spki}, algorithmName, true, []])
            add('importKey', ['pkcs8', {$buffer: fixture(name).pkcs8}, algorithmName, random() < 0.5, privateUsages])
            add('importKey', ['jwk', {$jwk: name}, algorithmName, true, privateUsages])
            add('importKey', ['jwk', {$jwk: name, which: 'public'}, algorithmName, false, []])
            add('importKey', ['raw', {$hex: raw}, algorithmName, true, []])
        }
        for (const format of ['raw-public', 'raw-secret', 'raw-seed', 'raw-private']) add('importKey', [format, {$hex: raw}, algorithm, true, []])
        add('importKey', ['raw', {$view: raw}, algorithm, true, []])
        add('importKey', ['raw', {$nodeBuffer: raw}, algorithm, true, []])
        add('importKey', ['raw', {$hex: raw.slice(2)}, algorithm, true, []])
        add('importKey', ['raw', {$hex: raw}, algorithm, true, [privateUsages[0]]])
        add('importKey', ['pkcs8', {$hex: fixture(name).pkcs8}, algorithm, true, []])
        add('importKey', ['pkcs8', {$hex: fixture(name).pkcs8}, algorithm, true, ['encrypt']])
        add('importKey', ['pkcs8', {$hex: fixture(name).pkcs8}, algorithm, true, [...privateUsages, ...privateUsages]])
        //Bytes which are not keys of these types: the causes of their errors are the runtime's, which reads them
        add('importKey', ['pkcs8', {$hex: fixture(name).spki}, algorithm, true, privateUsages], {native: true})
        add('importKey', ['spki', {$hex: fixture(name).pkcs8}, algorithm, true, []], {native: true})
        add('importKey', ['spki', {$hex: bytes(10)}, algorithm, true, []], {native: true})
        add('importKey', ['spki', {$hex: fixture(name === 'ed1' ? 'ed25519' : 'x25519').spki}, algorithm, true, []])
        add('importKey', ['spki', {$hex: fixture(name === 'ed1' ? 'x1' : 'ed1').spki}, algorithm, true, []])
        add('importKey', ['pkcs8', {$hex: fixture(name === 'ed1' ? 'x1' : 'ed1').pkcs8}, algorithm, true, privateUsages])
        add('importKey', ['spki', {$shared: 16}, algorithm, true, []])
        add('importKey', ['spki', 'text', algorithm, true, []])
        add('importKey', ['spki', {$hex: fixture(name).spki}, algorithm, true, 'sign'])
        add('importKey', ['spki', {$hex: fixture(name).spki}, algorithm, true, ['nope']])
        add('importKey', ['spki', {$hex: fixture(name).spki}, algorithm, true])
        add('importKey', ['xml', {$hex: fixture(name).spki}, algorithm, true, []])
        //JWKs: each member checked
        const usage: string = privateUsages[0]
        const jwkCases: Record<string, unknown>[] = [
            {kty: {$delete: true}}, {kty: 'EC'}, {crv: 'Ed25519'}, {crv: algorithm === 'Ed448' ? 'X448' : 'Ed448'}, {use: 'enc'}, {use: 'sig'},
            {key_ops: [usage, usage]}, {key_ops: ['verify']}, {key_ops: [usage, 'unknown']}, {key_ops: 'sign'}, {ext: false}, {ext: true}, {alg: 'EdDSA'}, {alg: algorithm}, {alg: 'ES256'},
            {x: {$delete: true}}, {x: 5}, {x: Buffer.from(bytes(57)).toString('base64url')}, {d: Buffer.from(bytes(algorithm === 'Ed448' ? 57 : 56), 'hex').toString('base64url')}, {d: 'AAAA'}, {x: fixture(name === 'ed1' ? 'ed2' : 'x2').jwkPublic!.x}
        ]
        for (const patch of jwkCases) add('importKey', ['jwk', {$jwk: name, patch: patch}, algorithm, true, [usage]])
        for (const patch of [{use: 'sig'}, {use: 'enc'}, {key_ops: []}, {x: {$delete: true}}]) add('importKey', ['jwk', {$jwk: name, which: 'public', patch: patch}, algorithm, true, []])
        add('importKey', ['jwk', 'text', algorithm, true, []])
        add('importKey', ['jwk', {$jwk: name}, algorithm, true, []])
    }

    //Exports: each format of each key, refused ones too
    for (const name of ['ed1', 'x1']) {
        for (const which of ['private', 'public']) {
            for (const format of ['spki', 'pkcs8', 'jwk', 'raw', 'raw-public', 'raw-secret', 'raw-seed', 'raw-private', 'xml']) add('exportKey', [format, key(name, which)])
        }
        const nonExtractable: string = add('importKey', ['pkcs8', {$hex: fixture(name).pkcs8}, fixture(name).algorithm, false, fixture(name).privateUsages])
        add('exportKey', ['jwk', {$result: nonExtractable}])
    }

    //Signatures: data, contexts, checks of good and bad signatures
    for (const name of ['ed1', 'ed2']) {
        for (let index: number = 0; index < 8; index++) {
            const data: string = bytes(Math.floor(random() * 300))
            const contextLength: number | undefined = [undefined, 0, 1, 32, 255, 256, undefined, 7][index]
            const context: string | undefined = contextLength === undefined ? undefined : bytes(contextLength)
            const algorithm: unknown = context === undefined ? (index % 2 ? 'Ed448' : {name: 'ed448'}) : {name: 'Ed448', context: index === 7 ? {$view: context} : {$hex: context}}
            const signed: string = add('sign', [algorithm, key(name), {$hex: data}])
            add('verify', [algorithm, key(name, 'public'), {$result: signed}, {$hex: data}])
            add('verify', [algorithm, key(name === 'ed1' ? 'ed2' : 'ed1', 'public'), {$result: signed}, {$hex: data}])
            add('verify', [{name: 'Ed448', context: {$hex: bytes(3)}}, key(name, 'public'), {$result: signed}, {$hex: data}])
            add('verify', [algorithm, key(name, 'public'), {$hex: bytes(114)}, {$hex: data}])
            add('verify', [algorithm, key(name, 'public'), {$hex: bytes(20)}, {$hex: data}])
        }
    }
    add('sign', ['Ed448', key('ed1', 'public'), {$hex: '00'}])
    add('verify', ['Ed448', key('ed1'), {$hex: bytes(114)}, {$hex: '00'}])
    add('sign', ['Ed448', key('ed25519'), {$hex: '00'}])
    add('sign', ['Ed25519', key('ed1'), {$hex: '00'}])
    add('sign', ['X448', key('ed1'), {$hex: '00'}])
    add('sign', ['Nope', key('ed1'), {$hex: '00'}])
    add('sign', ['Ed448', key('ed1'), 'text'])
    add('sign', ['Ed448', key('ed1', 'privateObject'), {$hex: '00'}])
    add('sign', [{name: 'Ed448', context: 'text'}, key('ed1'), {$hex: '00'}])
    add('sign', [{name: 'Ed448', context: {$shared: 4}}, key('ed1'), {$hex: '00'}])
    add('sign', [{}, key('ed1'), {$hex: '00'}])
    add('sign', [{$symbol: 'x'}, key('ed1'), {$hex: '00'}])
    add('sign', ['Ed448', key('ed1')])
    add('verify', ['Ed448', key('ed1', 'public'), {$hex: bytes(114)}])
    add('verify', ['Ed448', key('ed1', 'public'), 5, {$hex: '00'}])
    add('verify', [{name: 'Ed448', context: {$hex: bytes(256)}}, key('ed1', 'public'), {$hex: bytes(114)}, {$hex: '00'}])
    const badPublic: string = add('importKey', ['raw', {$hex: 'ff'.repeat(57)}, 'Ed448', true, ['verify']])
    add('verify', ['Ed448', {$result: badPublic}, {$hex: bytes(114)}, {$hex: '00'}])

    //Agreements: their lengths, their keys
    for (const [base, other] of [['x1', 'x2'], ['x2', 'x1'], ['x1', 'x1']]) {
        for (const length of [null, {$undefined: true}, 0, 1, 7, 8, 100, 448, 449, -5, 'abc', 2 ** 32 + 8, 2.5]) add('deriveBits', [{name: 'X448', public: key(other, 'public')}, key(base), length])
        add('deriveBits', [{name: 'x448', public: key(other, 'public')}, key(base)])
    }
    add('deriveBits', [{name: 'X448', public: key('x2')}, key('x1'), null])
    add('deriveBits', [{name: 'X448', public: key('x25519', 'public')}, key('x1'), null])
    add('deriveBits', [{name: 'X25519', public: key('x2', 'public')}, key('x25519'), null])
    add('deriveBits', [{name: 'X448', public: key('x2', 'public')}, key('x25519'), null])
    add('deriveBits', [{name: 'X448'}, key('x1'), null])
    add('deriveBits', [{name: 'X448', public: 'text'}, key('x1'), null])
    add('deriveBits', [{name: 'X448', public: key('x2', 'publicObject')}, key('x1'), null])
    add('deriveBits', [{name: 'X448', public: key('x2', 'public')}, key('x1', 'public'), null])
    add('deriveBits', [{name: 'X448', public: key('x2', 'public')}, key('ed1'), null])
    add('deriveBits', ['X448', key('x1'), null])
    add('deriveBits', [{name: 'X448', public: key('x2', 'public')}])
    const zero: string = add('importKey', ['raw', {$hex: '00'.repeat(56)}, 'X448', true, []])
    add('deriveBits', [{name: 'X448', public: {$result: zero}}, key('x1'), null])
    const deriveKeyOnly: string = add('importKey', ['pkcs8', {$hex: fixture('x1').pkcs8}, 'X448', true, ['deriveKey']])
    add('deriveBits', [{name: 'X448', public: key('x2', 'public')}, {$result: deriveKeyOnly}, null])
    const deriveBitsOnly: string = add('importKey', ['pkcs8', {$hex: fixture('x1').pkcs8}, 'X448', true, ['deriveBits']])
    //Derived keys: the lengths of their algorithms
    const derivedAlgorithms: [unknown, boolean, string[]][] = [
        [{name: 'AES-GCM', length: 256}, true, ['encrypt', 'decrypt']], [{name: 'AES-GCM', length: 128}, true, ['encrypt']], [{name: 'aes-cbc', length: 192}, true, ['decrypt']],
        [{name: 'AES-KW', length: 256}, true, ['wrapKey']], [{name: 'HMAC', hash: 'SHA-256'}, true, ['sign']], [{name: 'HMAC', hash: 'SHA-1', length: 256}, true, ['verify']],
        [{name: 'HMAC', hash: 'SHA-256', length: 448}, true, ['sign']], [{name: 'HMAC', hash: 'SHA-384'}, true, ['sign']], ['HKDF', false, ['deriveBits']], ['PBKDF2', false, ['deriveKey']],
        [{name: 'AES-GCM'}, true, ['encrypt']], [{name: 'AES-GCM', length: 100}, true, ['encrypt']], [{name: 'AES-GCM', length: -1}, true, ['encrypt']], [{name: 'HMAC'}, true, ['sign']],
        [{name: 'HMAC', hash: 'MD5'}, true, ['sign']], [{name: 'HMAC', hash: 'SHA-256', length: 0}, true, ['sign']], [{name: 'HMAC', hash: 'SHA-256', length: 12}, true, ['sign']],
        ['Ed448', true, ['sign']], ['Nope', true, ['sign']], ['RSA-OAEP', true, ['encrypt']]
    ]
    for (const [algorithm, extractable, usages] of derivedAlgorithms) add('deriveKey', [{name: 'X448', public: key('x2', 'public')}, key('x1'), algorithm, extractable, usages])
    add('deriveKey', [{name: 'X448', public: key('x2', 'public')}, {$result: deriveBitsOnly}, {name: 'AES-GCM', length: 256}, true, ['encrypt']])
    add('deriveKey', [{name: 'X448', public: key('x2', 'public')}, key('x1'), {name: 'AES-GCM', length: 256}, true])

    //Wrapped keys: wrapped here and read by Node.js through the comparison of the exports, unwrapped here from Node.js
    for (const name of ['ed1', 'x1']) {
        const algorithm: string = fixture(name).algorithm as string
        for (const which of ['private', 'public']) {
            for (const format of which === 'private' ? ['jwk', 'pkcs8'] : ['jwk', 'spki', 'raw']) {
                const usages: string[] = which === 'private' ? fixture(name).privateUsages! : fixture(name).publicUsages!
                add('wrapKey', [format, key(name, which), key('kw', 'secret'), 'AES-KW'], {native: true})
                add('wrapKey', [format, key(name, which), key('gcm', 'secret'), gcmParameters], {native: true})
                const oaep: string = add('wrapKey', [format, key(name, which), key('oaep', 'public'), {name: 'RSA-OAEP'}], {opaque: true, native: true})
                add('unwrapKey', [format, {$result: oaep}, key('oaep'), {name: 'RSA-OAEP'}, algorithm, true, usages], {native: true})
                for (const wrapping of ['kw', 'gcm', 'oaep']) {
                    if (fixtures.wrapped[`${name}.${which}.${format}.${wrapping}`] === undefined) continue
                    const unwrappingKey: unknown = wrapping === 'oaep' ? key('oaep') : key(wrapping, 'secret')
                    const unwrapAlgorithm: unknown = wrapping === 'kw' ? 'AES-KW' : wrapping === 'gcm' ? gcmParameters : {name: 'RSA-OAEP'}
                    add('unwrapKey', [format, {$wrapped: `${name}.${which}.${format}.${wrapping}`}, unwrappingKey, unwrapAlgorithm, algorithm, which === 'public' || random() < 0.5, usages], {native: true})
                }
            }
        }
    }
    add('wrapKey', ['raw', key('ed1', 'public'), key('gcmEncrypt', 'secret'), gcmParameters])
    add('wrapKey', ['raw', key('ed1', 'public'), key('kw', 'secret'), gcmParameters])
    add('wrapKey', ['raw', key('kw', 'secret'), key('ed1'), 'AES-KW'])
    add('wrapKey', ['jwk', key('ed1'), key('kw', 'secret'), 'Ed448'])
    add('wrapKey', ['pkcs8', key('ed1', 'public'), key('kw', 'secret'), 'AES-KW'])
    add('wrapKey', ['jwk', {$result: add('importKey', ['pkcs8', {$hex: fixture('ed1').pkcs8}, 'Ed448', false, ['sign']])}, key('kw', 'secret'), 'AES-KW'])
    if (fixtures.wrapped['ed1.private.jwk.gcm'] !== undefined) {
        add('unwrapKey', ['jwk', {$wrapped: 'ed1.private.jwk.gcm'}, key('gcmEncrypt', 'secret'), gcmParameters, 'Ed448', true, ['sign']])
        add('unwrapKey', ['jwk', {$wrapped: 'ed1.private.jwk.gcm'}, key('gcm', 'secret'), gcmParameters, 'X448', true, ['deriveBits']])
        add('unwrapKey', ['jwk', {$wrapped: 'ed1.private.jwk.gcm'}, key('gcm', 'secret'), gcmParameters, 'Ed448', true, []])
        add('unwrapKey', ['jwk', {$wrapped: 'ed1.private.jwk.gcm'}, key('ed1'), gcmParameters, 'Ed448', true, ['sign']])
        add('unwrapKey', ['jwk', {$wrapped: 'ed1.private.jwk.gcm'}, key('gcm', 'secret'), gcmParameters, 'Ed448', true])
    }
    if (fixtures.wrapped['ed1.public.raw.gcm'] !== undefined) add('unwrapKey', ['jwk', {$wrapped: 'ed1.public.raw.gcm'}, key('gcm', 'secret'), gcmParameters, 'Ed448', true, ['verify']])

    //Generated keys: their shapes, their use
    for (const [algorithm, usages, extractable] of [['Ed448', ['sign', 'verify'], true], [{name: 'ed448'}, ['verify', 'sign', 'sign'], false], ['Ed448', ['sign'], true], ['Ed448', ['verify'], true], ['Ed448', [], true], ['Ed448', ['deriveBits'], true],
        ['X448', ['deriveBits', 'deriveKey'], true], ['x448', ['deriveKey'], false], ['X448', [], true], ['X448', ['sign'], true], ['Ed448', 'sign', true], ['Ed448', ['nope'], true]] as const) {
        const generated: string = add('generateKey', [algorithm, extractable, usages], {opaque: true})
        if (algorithm === 'Ed448' && usages.length === 2) {
            const signature: string = add('sign', ['Ed448', {$result: generated, member: 'privateKey'}, {$hex: '01'}], {opaque: true})
            add('verify', ['Ed448', {$result: generated, member: 'publicKey'}, {$result: signature}, {$hex: '01'}])
            add('exportKey', ['jwk', {$result: generated, member: 'privateKey'}], {opaque: true})
        }
        if (algorithm === 'X448' && usages.length === 2) add('deriveBits', [{name: 'X448', public: {$result: generated, member: 'publicKey'}}, {$result: generated, member: 'privateKey'}, 448], {opaque: true})
    }
    add('generateKey', ['Ed448', true])

    //The toCryptoKey of the key objects
    for (const name of ['ed1', 'x1']) {
        for (const which of ['privateObject', 'publicObject']) {
            const isPrivate: boolean = which === 'privateObject'
            for (const [algorithm, usages] of [
                [fixture(name).algorithm, isPrivate ? fixture(name).privateUsages : fixture(name).publicUsages], [(fixture(name).algorithm as string).toLowerCase(), []], [fixture(name).algorithm, ['encrypt']],
                [name === 'ed1' ? 'Ed25519' : 'X25519', []], [name === 'ed1' ? 'X448' : 'Ed448', []], [{name: 'ECDSA', namedCurve: 'P-256'}, isPrivate ? ['sign'] : ['verify']], [{name: 'ECDH', namedCurve: 'P-384'}, []],
                [{name: 'ECDSA'}, []], [{name: 'ECDSA', namedCurve: 'secp256k1'}, []], [{name: 'RSA-PSS', hash: 'SHA-256'}, []], [{name: 'RSA-PSS'}, []], [{name: 'HMAC', hash: 'SHA-256'}, []], ['AES-GCM', []], ['Nope', []], [5, []],
                [{name: 'ML-DSA-44'}, []], [fixture(name).algorithm, 'sign'], [fixture(name).algorithm, ['nope']]
            ] as [unknown, unknown][]) {
                add('toCryptoKey', [key(name, which), algorithm, random() < 0.5, usages])
            }
        }
        add('fromCryptoKey', [key(name)])
        add('fromCryptoKey', [key(name, 'public')])
    }
    add('fromCryptoKey', [{}])

    //getPublicKey
    if (features.getPublicKey) {
        add('getPublicKey', [key('ed1'), ['verify']])
        add('getPublicKey', [key('ed1'), []])
        add('getPublicKey', [key('ed1'), ['sign']])
        add('getPublicKey', [key('ed1', 'public'), ['verify']])
        add('getPublicKey', [key('x1'), []])
        add('getPublicKey', [key('x1'), ['deriveBits']])
        add('getPublicKey', [key('x1')])
    }

    //The other operations with these keys
    add('encrypt', [{name: 'AES-GCM', iv: {$hex: iv}}, key('ed1'), {$hex: '00'}])
    add('decrypt', [{name: 'RSA-OAEP'}, key('x1'), {$hex: '00'}])
    add('encrypt', ['Nope', key('ed1'), {$hex: '00'}])
    add('encrypt', [{name: 'AES-GCM', iv: {$hex: iv}}, key('ed1')])
    add('exportKey', ['raw', key('kw', 'secret')])

    //SubtleCrypto.supports
    if (features.supports) {
        for (const operation of ['generateKey', 'importKey', 'exportKey', 'sign', 'verify', 'deriveBits', 'deriveKey', 'wrapKey', 'unwrapKey', 'encrypt', 'getPublicKey', 'digest', 'encapsulateBits', 'encapsulateKey', 'nope']) {
            for (const algorithm of ['Ed448', 'x448', {name: 'Ed448', context: {$hex: '00'}}, {name: 'X448', public: key('x2', 'public')}, {name: 'X448', public: key('x2')}, {name: 'X448', public: key('x25519', 'public')}]) add('supports', [operation, algorithm])
        }
        add('supports', ['deriveKey', {name: 'X448', public: key('x2', 'public')}, {name: 'AES-GCM', length: 256}])
        add('supports', ['deriveKey', {name: 'X448', public: key('x2', 'public')}, {name: 'HMAC', hash: 'SHA-256'}])
        add('supports', ['deriveKey', {name: 'X448', public: key('x2', 'public')}, 'HKDF'])
        add('supports', ['deriveKey', {name: 'X448', public: key('x2', 'public')}, 'AES-GCM'])
        add('supports', ['deriveKey', {name: 'X25519', public: key('x25519', 'public')}, 'Ed448'])
        add('supports', ['wrapKey', 'AES-KW', 'Ed448'])
        add('supports', ['wrapKey', {name: 'AES-GCM', iv: {$hex: iv}}, 'X448'])
        add('supports', ['unwrapKey', 'AES-KW', 'Ed448'])
        add('supports', ['unwrapKey', 'Ed448', 'Ed448'])
        add('supports', ['encapsulateKey', 'ML-KEM-768', 'Ed448'])
        add('supports', ['deriveBits', {name: 'X448', public: key('x2', 'public')}, 100])
        add('supports', ['sign', {name: 'Ed448', context: 'text'}])
    }

    //AES-OCB: generated, imported, exported; its encryption; the keys it wraps and unwraps, the keys wrapped, unwrapped
    //and derived as AES-OCB keys; the toCryptoKey of secret key objects; SubtleCrypto.supports
    for (const [algorithm, extractable, usages] of [
        [{name: 'AES-OCB', length: 128}, true, ['encrypt', 'decrypt']], [{name: 'aes-ocb', length: 256}, false, ['wrapKey', 'unwrapKey', 'encrypt', 'encrypt']], [{name: 'AES-OCB', length: 192}, true, ['decrypt']],
        [{name: 'AES-OCB', length: 64}, true, ['encrypt']], [{name: 'AES-OCB', length: 512}, true, ['encrypt']], [{name: 'AES-OCB'}, true, ['encrypt']], [{name: 'AES-OCB', length: 70000}, true, ['encrypt']],
        [{name: 'AES-OCB', length: 256}, true, []], [{name: 'AES-OCB', length: 256}, true, ['sign']], ['AES-OCB', true, ['encrypt']]
    ] as [unknown, boolean, string[]][]) {
        add('generateKey', [algorithm, extractable, usages], {opaque: true})
    }
    const ocbRaw: string = fixture('ocb').raw!
    const k: string = Buffer.from(ocbRaw, 'hex').toString('base64url')
    for (const [format, data, usages] of [
        ['raw-secret', {$hex: ocbRaw}, ['encrypt', 'decrypt']], ['raw', {$hex: ocbRaw}, ['encrypt']], ['raw-secret', {$hex: ocbRaw.slice(2)}, ['encrypt']], ['raw-secret', {$buffer: ocbRaw.slice(0, 32)}, ['decrypt']],
        ['raw-secret', {$view: ocbRaw.slice(0, 48)}, ['wrapKey']], ['pkcs8', {$hex: ocbRaw}, ['encrypt']], ['spki', {$hex: ocbRaw}, ['encrypt']], ['raw-secret', {$hex: ocbRaw}, []], ['raw-secret', {$hex: ocbRaw}, ['sign']],
        ['raw-secret', {$hex: ocbRaw}, ['encrypt', 'encrypt', 'unwrapKey']],
        ['jwk', {kty: 'oct', k: k}, ['encrypt']], ['jwk', {kty: 'oct', k: k, alg: 'A256OCB'}, ['encrypt']], ['jwk', {kty: 'oct', k: k, alg: 'A128OCB'}, ['encrypt']], ['jwk', {kty: 'oct', k: k, alg: 'A256GCM'}, ['encrypt']],
        ['jwk', {kty: 'oct', k: k, use: 'enc'}, ['encrypt']], ['jwk', {kty: 'oct', k: k, use: 'sig'}, ['encrypt']], ['jwk', {kty: 'oct', k: k, use: 'sig'}, []], ['jwk', {kty: 'oct', k: k, key_ops: ['encrypt', 'decrypt']}, ['encrypt']],
        ['jwk', {kty: 'oct', k: k, key_ops: ['decrypt']}, ['encrypt']], ['jwk', {kty: 'oct', k: k, ext: false}, ['encrypt']], ['jwk', {kty: 'RSA', k: k}, ['encrypt']], ['jwk', {k: k}, ['encrypt']], ['jwk', {kty: 'oct'}, ['encrypt']],
        ['jwk', {kty: 'oct', k: k.slice(0, 10)}, ['encrypt']], ['jwk', {kty: 'oct', k: Buffer.from(ocbRaw.slice(0, 32), 'hex').toString('base64url'), alg: 'A128OCB'}, ['decrypt']]
    ] as [string, unknown, string[]][]) {
        const imported: string = add('importKey', [format, data, random() < 0.2 ? 'aes-ocb' : 'AES-OCB', true, usages])
        if (format === 'raw-secret' && usages.length === 2) {
            for (const exported of ['raw-secret', 'jwk', 'raw', 'pkcs8', 'spki']) add('exportKey', [exported, {$result: imported}])
        }
    }
    add('exportKey', ['raw-secret', {$result: add('importKey', ['raw-secret', {$hex: ocbRaw}, 'AES-OCB', false, ['encrypt']])}])
    //The encryption: IVs of 1 to 15 bytes, the tags, the additional data; its decryption, changed data, short data
    for (let round: number = 0; round < 24; round++) {
        const ivLength: number = [1, 7, 12, 12, 15, 0, 16][Math.floor(random() * 7)]
        const tagLength: number | undefined = [64, 96, 128, undefined, undefined, 32, 300][Math.floor(random() * 7)]
        const parameters: Record<string, unknown> = {name: random() < 0.2 ? 'aes-ocb' : 'AES-OCB', iv: {$hex: bytes(ivLength)}, ...tagLength === undefined ? {} : {tagLength: tagLength}, ...random() < 0.5 ? {additionalData: {$hex: bytes(Math.floor(random() * 40))}} : {}}
        const which: string = random() < 0.5 ? 'ocb' : 'ocbEncrypt'
        const data: string = bytes([0, 1, 16, 33, 100][Math.floor(random() * 5)])
        const encrypted: string = add('encrypt', [parameters, key(which, 'secret'), {$hex: data}])
        add('decrypt', [parameters, key(which, 'secret'), {$result: encrypted}])
        //Bytes which are no ciphertext: the cause of the failure of Node.js's job may be an earlier error of OpenSSL's queue
        add('decrypt', [parameters, key(which, 'secret'), {$hex: bytes(Math.floor(random() * 40))}], {native: true})
    }
    add('encrypt', [{name: 'AES-OCB', iv: {$hex: iv}}, key('gcm', 'secret'), {$hex: '00'}])
    add('encrypt', [{name: 'AES-GCM', iv: {$hex: iv}}, key('ocb', 'secret'), {$hex: '00'}])
    add('encrypt', [{name: 'AES-OCB'}, key('ocb', 'secret'), {$hex: '00'}])
    add('encrypt', [{name: 'AES-OCB', iv: {$hex: iv}}, key('ed1'), {$hex: '00'}])
    add('wrapKey', ['raw-secret', key('ocbEncrypt', 'secret'), key('ocbEncrypt', 'secret'), {name: 'AES-OCB', iv: {$hex: iv}}])
    //AES-OCB wrapping the keys of each format; the AES-OCB keys wrapped by the runtime's algorithms
    const ocbParameters = {name: 'AES-OCB', iv: {$hex: iv}}
    for (const [format, wrapped, algorithm, usages] of [
        ['jwk', key('ed1'), 'Ed448', ['sign']], ['pkcs8', key('ed1'), 'Ed448', ['sign']], ['spki', key('x1', 'public'), 'X448', []], ['raw', key('gcm', 'secret'), 'AES-GCM', ['encrypt']],
        ['jwk', key('hmac', 'secret'), {name: 'HMAC', hash: 'SHA-256'}, ['sign']], ['raw-secret', key('ocbEncrypt', 'secret'), 'AES-OCB', ['encrypt']], ['jwk', key('ocbEncrypt', 'secret'), 'AES-OCB', ['decrypt']]
    ] as [string, unknown, unknown, string[]][]) {
        const result: string = add('wrapKey', [format, wrapped, key('ocb', 'secret'), ocbParameters])
        add('unwrapKey', [format, {$result: result}, key('ocb', 'secret'), ocbParameters, algorithm, true, usages])
        add('unwrapKey', [format, {$result: result}, key('ocb', 'secret'), {name: 'AES-OCB', iv: {$hex: bytes(12)}}, algorithm, true, usages], {native: true})
    }
    for (const [format, wrapping, algorithm] of [['raw-secret', key('kw', 'secret'), 'AES-KW'], ['jwk', key('kw', 'secret'), 'AES-KW'], ['raw-secret', key('gcm', 'secret'), {name: 'AES-GCM', iv: {$hex: iv}}], ['jwk', key('gcm', 'secret'), {name: 'AES-GCM', iv: {$hex: iv}}]] as [string, unknown, unknown][]) {
        const result: string = add('wrapKey', [format, key('ocbEncrypt', 'secret'), wrapping, algorithm], {native: true})
        add('unwrapKey', [format, {$result: result}, wrapping, algorithm, 'AES-OCB', true, ['encrypt', 'decrypt']], {native: true})
        add('unwrapKey', [format, {$result: result}, wrapping, algorithm, 'AES-OCB', true, ['sign']], {native: true})
    }
    const oaepWrapped: string = add('wrapKey', ['raw-secret', key('ocb', 'secret'), key('oaep', 'public'), {name: 'RSA-OAEP'}], {opaque: true, native: true})
    add('unwrapKey', ['raw-secret', {$result: oaepWrapped}, key('oaep'), {name: 'RSA-OAEP'}, {name: 'AES-OCB'}, false, ['decrypt']], {native: true})
    add('wrapKey', ['raw', key('ocb', 'secret'), key('kw', 'secret'), 'AES-KW'])
    //AES-OCB keys derived: of an X448 or X25519 agreement, of HKDF
    const hkdf = {name: 'HKDF', hash: 'SHA-256', salt: {$hex: '0102'}, info: {$hex: ''}}
    for (const [algorithm, base, derived, usages] of [
        [{name: 'X448', public: key('x2', 'public')}, key('x1'), {name: 'AES-OCB', length: 256}, ['encrypt']], [{name: 'X448', public: key('x2', 'public')}, key('x1'), {name: 'aes-ocb', length: 128}, ['decrypt', 'encrypt']],
        [{name: 'X25519', public: key('x25519', 'public')}, key('x25519'), {name: 'AES-OCB', length: 192}, ['decrypt']], [hkdf, key('hkdf', 'secret'), {name: 'AES-OCB', length: 128}, ['encrypt', 'decrypt']],
        [hkdf, key('hkdf', 'secret'), {name: 'AES-OCB', length: 64}, ['encrypt']], [hkdf, key('hkdf', 'secret'), {name: 'AES-OCB'}, ['encrypt']], [hkdf, key('hkdf', 'secret'), {name: 'AES-OCB', length: 256}, []],
        [hkdf, key('hkdf', 'secret'), {name: 'AES-OCB', length: 256}, ['sign']]
    ] as [unknown, unknown, unknown, string[]][]) {
        add('deriveKey', [algorithm, base, derived, random() < 0.5, usages])
    }
    //The toCryptoKey of the secret key objects
    for (const name of ['ocb', 'gcm', 'hmac', 'kw']) {
        for (const [algorithm, usages] of [['AES-OCB', ['encrypt', 'decrypt']], ['aes-ocb', ['wrapKey']], [{name: 'AES-OCB'}, []], ['AES-OCB', ['sign']], ['AES-OCB', ['encrypt', 'encrypt']], ['AES-GCM', ['encrypt']]] as [unknown, string[]][]) {
            add('toCryptoKey', [key(name, 'secretObject'), algorithm, random() < 0.5, usages])
        }
    }
    if (features.supports) {
        for (const [operation, algorithm, extra] of [
            ['generateKey', {name: 'AES-OCB', length: 256}], ['generateKey', {name: 'AES-OCB', length: 64}], ['generateKey', 'AES-OCB'], ['encrypt', {name: 'AES-OCB', iv: {$hex: iv}}], ['encrypt', {name: 'AES-OCB', iv: {$hex: bytes(16)}}],
            ['decrypt', {name: 'AES-OCB', iv: {$hex: iv}, tagLength: 96}], ['decrypt', {name: 'AES-OCB', iv: {$hex: iv}, tagLength: 100}], ['importKey', 'AES-OCB'], ['exportKey', 'AES-OCB'], ['sign', 'AES-OCB'], ['digest', 'AES-OCB'],
            ['wrapKey', {name: 'AES-OCB', iv: {$hex: iv}}, 'Ed448'], ['wrapKey', {name: 'AES-OCB', iv: {$hex: iv}}, 'AES-GCM'], ['wrapKey', 'AES-KW', 'AES-OCB'], ['unwrapKey', {name: 'AES-OCB', iv: {$hex: iv}}, 'X448'],
            ['unwrapKey', {name: 'AES-GCM', iv: {$hex: iv}}, 'AES-OCB'], ['deriveKey', hkdf, {name: 'AES-OCB', length: 128}], ['deriveKey', {name: 'X448', public: key('x2', 'public')}, {name: 'AES-OCB', length: 64}], ['deriveKey', hkdf, 'AES-OCB']
        ] as [string, unknown, unknown][]) {
            add('supports', extra === undefined ? [operation, algorithm] : [operation, algorithm, extra])
        }
    }
    return scenarios
}

/**
 * The name of an algorithm of the arguments of a scenario
 * @param algorithm
 */
function algorithmName(algorithm: unknown): string | undefined {
    if (typeof algorithm === 'string') return algorithm.toUpperCase()
    const name: unknown = (algorithm as { name?: unknown } | null | undefined)?.name
    return typeof name === 'string' ? name.toUpperCase() : undefined
}

/**
 * The behaviour of Node.js 24.24 a scenario meets which the reference and the package do not share: one the package
 * follows and the reference lacks (raw-secret refused for the keys of Ed448 and X448, the members of the JWKs wrapped
 * in their order, the bits X448 derives limited in SubtleCrypto.supports, the range of the length of deriveBits
 * enforced), or one of the reference the package does not
 * follow yet (HMAC keys of bit lengths which are not whole bytes)
 * @param scenario
 */
export function webCryptoBehaviour(scenario: WebCryptoScenario, reference: WebReference): string | undefined {
    const [first, second, third] = scenario.args
    const cfrg = (algorithm: unknown): boolean => ['ED448', 'X448'].includes(algorithmName(algorithm) ?? '')
    if (!reference.rawSecretRefused && scenario.method === 'importKey' && first === 'raw-secret' && cfrg(scenario.args[2])) return 'raw-secret refused for Ed448 and X448'
    if ((!reference.jwkOrder || !reference.canonicalUsages) && scenario.method === 'wrapKey' && first === 'jwk') return 'the members of the JWKs and their usages in their order'
    if (!reference.derivedBitsLimited && scenario.method === 'supports' && (first === 'deriveBits' || first === 'deriveKey') && cfrg(second)) return 'the bits of X448 limited in supports'
    if (!reference.deriveBitsRange && scenario.method === 'deriveBits' && cfrg(first) && third !== undefined && third !== null && !(Number.isInteger(third) && (third as number) >= 0 && (third as number) <= 0xffffffff)) return 'the range of the length of deriveBits enforced'
    const hmacLength = (algorithm: unknown): boolean => algorithmName(algorithm) === 'HMAC' && typeof (algorithm as { length?: unknown }).length === 'number' && (algorithm as { length: number }).length % 8 !== 0
    if (reference.oddHmacLengths && ((scenario.method === 'deriveKey' && hmacLength(third)) || (scenario.method === 'supports' && first === 'deriveKey' && hmacLength(third)))) return 'not followed yet: HMAC keys of bit lengths which are not whole bytes'
    return undefined
}

/**
 * A value of a result as it is compared: the identity of the key objects of CryptoKeys left out; the usages in the
 * order of the Web Cryptography API and the members of the objects sorted, and the prototype of the key pairs left
 * out, where the reference keeps them otherwise
 * @param value
 * @param reference The behaviours of the WebCrypto of the reference
 * @param key The member of its object
 */
function comparable(value: unknown, reference: WebReference, key?: string): unknown {
    if (Array.isArray(value)) {
        const values: unknown[] = value.map((entry: unknown): unknown => comparable(entry, reference))
        if (!reference.canonicalUsages && (key === 'usages' || key === 'key_ops')) return [...new Set(values as string[])].sort()
        return values
    }
    if (value === null || typeof value !== 'object') return value
    const entries: [string, unknown][] = Object.entries(value as Record<string, unknown>).filter(([name]: [string, unknown]): boolean => (name !== 'same' || key !== 'keyObject') && (name !== 'nullPrototype' || reference.plainKeyPairs))
    if (!reference.jwkOrder || !reference.canonicalUsages) entries.sort(([a]: [string, unknown], [b]: [string, unknown]): number => a < b ? -1 : a > b ? 1 : 0)
    return Object.fromEntries(entries.map(([name, entry]: [string, unknown]): [string, unknown] => [name, comparable(entry, reference, name)]))
}

/**
 * The differences of two runs of the scenarios: the values equal, an error where the other run has one (how it is
 * worded is not compared); the scenarios of a behaviour of Node.js 24.24 the reference and the package do not share
 * left out (webCryptoBehaviour)
 * @param scenarios
 * @param expected
 * @param actual
 * @param reference The behaviours of the WebCrypto of the reference (webReference)
 * @param leftOut Counts the scenarios left out
 */
export function compareWebCrypto(scenarios: WebCryptoScenario[], expected: WebCryptoResult[], actual: WebCryptoResult[], reference: WebReference, leftOut?: LeftOut): string[] {
    const differences: string[] = []
    scenarios.forEach((scenario: WebCryptoScenario, index: number): void => {
        const behaviour: string | undefined = webCryptoBehaviour(scenario, reference)
        if (behaviour) return void leftOut?.add(behaviour)
        const want: WebCryptoResult = expected[index]
        const got: WebCryptoResult = actual[index]
        const describe = (): string => `${scenario.label} ${JSON.stringify(scenario.args).slice(0, 300)}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`
        if (want.error || got.error) {
            if (!want.error || !got.error) differences.push(describe())
            return
        }
        if (JSON.stringify(comparable(want.value, reference)) !== JSON.stringify(comparable(got.value, reference))) differences.push(describe())
    })
    return differences
}
