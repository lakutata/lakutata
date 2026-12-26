import type crypto from 'node:crypto'

/**
 * Seeded scenarios of the keys Bun lacks, run through node:crypto by the same evaluator in Node.js and in an
 * executable compiled by the builder (its patch, on the natives of Bun): imports, exports, signatures (one-shot, with a
 * callback, by the Sign and Verify objects), checks of signatures, with their options. The results are compared: the
 * exports equal, an error where Node.js gives one, the encrypted exports read by each other, the signatures of the
 * executable checked by Node.js, the checks equal.
 */

/**
 * A scenario: an operation on a key of the fixtures, its options and data
 */
export interface KeyScenario {
    op: 'import' | 'export' | 'sign' | 'verify' | 'stream-sign' | 'stream-verify' | 'sign-callback' | 'verify-callback'
    key: string
    which?: 'private' | 'public'
    input?: unknown
    context?: 'createPrivate' | 'createPublic'
    options?: Record<string, unknown>
    algorithm?: string | null
    data?: string
    signature?: string
}

/**
 * The result of a scenario: its value, or its error
 */
export interface KeyScenarioResult {
    value?: unknown
    error?: string
}

/**
 * The evaluator, as source: run(crypto, fixtures, scenarios) gives a promise of the results. Buffers in the options are
 * given as {hex}; the values are given as text (hex for bytes).
 */
export const EVALUATOR: string = `async (crypto, fixtures, scenarios) => {
    const revive = (value) => value && typeof value === 'object' && !Array.isArray(value) ? (typeof value.hex === 'string' && Object.keys(value).length === 1 ? Buffer.from(value.hex, 'hex') : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, revive(v)]))) : value
    const show = (value) => Buffer.isBuffer(value) ? {hex: value.toString('hex')} : (value && typeof value === 'object' && value.asymmetricKeyType !== undefined ? {der: value.export({type: value.type === 'private' ? 'pkcs8' : 'spki', format: 'der'}).toString('hex')} : value)
    const keys = {}
    for (const [name, fixture] of Object.entries(fixtures)) keys[name] = {private: crypto.createPrivateKey(fixture.pkcs8), public: crypto.createPublicKey(fixture.spki)}
    const results = []
    for (const scenario of scenarios) {
        const options = revive(scenario.options ?? {})
        const data = scenario.data === undefined ? undefined : Buffer.from(scenario.data, 'hex')
        const key = keys[scenario.key]
        try {
            let value
            if (scenario.op === 'import') value = scenario.context === 'createPrivate' ? crypto.createPrivateKey(revive(scenario.input)) : crypto.createPublicKey(revive(scenario.input))
            else if (scenario.op === 'export') value = key[scenario.which].export(scenario.options === undefined ? undefined : options)
            else if (scenario.op === 'sign') value = crypto.sign(scenario.algorithm, data, {key: key.private, ...options})
            else if (scenario.op === 'verify') value = crypto.verify(scenario.algorithm, data, {key: key.public, ...options}, Buffer.from(scenario.signature, 'hex'))
            else if (scenario.op === 'stream-sign') { const signer = crypto.createSign(scenario.algorithm); signer.write(data.subarray(0, 5)); signer.update(data.subarray(5)); value = signer.sign({key: key.private, ...options}) }
            else if (scenario.op === 'stream-verify') { const verifier = crypto.createVerify(scenario.algorithm); verifier.update(data); value = verifier.verify({key: key.public, ...options}, Buffer.from(scenario.signature, 'hex')) }
            else if (scenario.op === 'sign-callback') value = await new Promise((resolve, reject) => crypto.sign(scenario.algorithm, data, {key: key.private, ...options}, (error, signature) => error ? reject(error) : resolve(signature)))
            else value = await new Promise((resolve, reject) => crypto.verify(scenario.algorithm, data, {key: key.public, ...options}, Buffer.from(scenario.signature, 'hex'), (error, result) => error ? reject(error) : resolve(result)))
            results.push({value: show(value)})
        } catch (error) {
            results.push({error: error.name + ' ' + error.code + ' ' + error.message})
        }
    }
    return results
}`

/**
 * The fixtures (PEM of the pairs) and the seeded scenarios
 * @param node node:crypto of Node.js
 * @param seed
 * @param count The scenarios of each key and operation
 */
export function keyScenarios(node: typeof crypto, seed: number, count: number): { fixtures: Record<string, { pkcs8: string, spki: string }>, scenarios: KeyScenario[] } {
    const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
    const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)]
    const hex = (length: number): string => node.randomBytes(length).toString('hex')
    const ec = (curve: string): crypto.KeyPairKeyObjectResult => node.generateKeyPairSync('ec', {namedCurve: curve})
    //saltLength is a number, which the typings of Node.js declare a string
    const pss = (options: object): crypto.KeyPairKeyObjectResult => node.generateKeyPairSync('rsa-pss', {modulusLength: 1024, ...options} as unknown as crypto.RSAPSSKeyPairKeyObjectOptions)
    const pairs: Record<string, crypto.KeyPairKeyObjectResult> = {
        'ed448': node.generateKeyPairSync('ed448'), 'x448': node.generateKeyPairSync('x448'),
        'secp256k1': ec('secp256k1'), 'brainpoolP256r1': ec('brainpoolP256r1'), 'brainpoolP512r1': ec('brainpoolP512r1'),
        'rsa-pss': pss({}), 'rsa-pss restricted': pss({hashAlgorithm: 'sha256', saltLength: 32}), 'rsa-pss mgf1': pss({hashAlgorithm: 'sha384', mgf1HashAlgorithm: 'sha1'})
    }
    const fixtures: Record<string, { pkcs8: string, spki: string }> = {}
    for (const [name, pair] of Object.entries(pairs)) fixtures[name] = {pkcs8: pair.privateKey.export({type: 'pkcs8', format: 'pem'}) as string, spki: pair.publicKey.export({type: 'spki', format: 'pem'}) as string}
    const scenarios: KeyScenario[] = []
    const signOptions = (): Record<string, unknown> => {
        const options: Record<string, unknown> = {}
        if (random() < 0.5) options.dsaEncoding = pick(['der', 'ieee-p1363', 'der', 'bad'])
        if (random() < 0.3) options.saltLength = pick([-1, -2, -3, -4, -5, 0, 20, 32, 40, 62, 100])
        if (random() < 0.15) options.padding = pick([node.constants.RSA_PKCS1_PSS_PADDING, node.constants.RSA_PKCS1_PADDING, 1.5])
        if (random() < 0.15) options.context = {hex: hex(Math.floor(random() * 6))}
        return options
    }
    for (const [name, pair] of Object.entries(pairs)) {
        for (let index: number = 0; index < count; index++) {
            //Exports: their options random, the format and the type valid or not, encrypted or not
            const options: Record<string, unknown> = {}
            const format: unknown = pick(['pem', 'der', 'jwk', 'pem', 'der', undefined, 'xml'])
            if (format !== undefined) options.format = format
            const type: unknown = pick(['spki', 'pkcs8', 'sec1', 'pkcs1', 'pkcs8', 'spki', undefined])
            if (type !== undefined) options.type = type
            if (random() < 0.35) options.cipher = pick(['aes-256-cbc', 'aes-128-cbc', 'des-ede3-cbc', 'aes-256-ofb', 'aes-256-gcm', 'chacha20', null])
            if (random() < 0.4) options.passphrase = pick(['pw', {hex: '7077'}, 5])
            scenarios.push({op: 'export', key: name, which: pick(['private', 'public']), options: random() < 0.03 ? undefined : options})
            //Signatures and their checks
            const algorithm: string | null = pick([null, null, 'sha256', 'sha384', 'sha512', 'sha1', 'RSA-SHA256', 'sha2-256', 'md5'])
            const data: string = hex(Math.floor(random() * 80))
            scenarios.push({op: pick(['sign', 'sign', 'sign-callback']), key: name, algorithm: algorithm, data: data, options: signOptions()})
            let signature: string | undefined
            try {
                signature = node.sign(algorithm, Buffer.from(data, 'hex'), {key: pair.privateKey, dsaEncoding: 'der'}).toString('hex')
            } catch {
                signature = hex(64)
            }
            if (random() < 0.3) signature = signature.slice(0, -2) + (parseInt(signature.slice(-2), 16) ^ 1).toString(16).padStart(2, '0')
            scenarios.push({op: pick(['verify', 'verify', 'verify-callback']), key: name, algorithm: algorithm, data: data, signature: signature, options: signOptions()})
            if (algorithm && random() < 0.4) {
                scenarios.push({op: 'stream-sign', key: name, algorithm: algorithm, data: data, options: {}})
                scenarios.push({op: 'stream-verify', key: name, algorithm: algorithm, data: data, signature: signature, options: {}})
            }
        }
        //Imports of the encodings of the key
        const privateKey: crypto.KeyObject = pair.privateKey
        const inputs: { input: unknown, context: 'createPrivate' | 'createPublic' }[] = [
            {input: {key: {hex: privateKey.export({type: 'pkcs8', format: 'der'}).toString('hex')}, format: 'der', type: 'pkcs8'}, context: 'createPrivate'},
            {input: {key: privateKey.export({type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw'}), passphrase: 'pw'}, context: 'createPrivate'},
            {input: {key: {hex: privateKey.export({type: 'pkcs8', format: 'der', cipher: 'aes-128-cbc', passphrase: 'pw'}).toString('hex')}, format: 'der', type: 'pkcs8', passphrase: 'pw'}, context: 'createPrivate'},
            {input: {key: privateKey.export({type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw'}), passphrase: 'wrong'}, context: 'createPrivate'},
            {input: fixtures[name].spki, context: 'createPrivate'},
            {input: fixtures[name].pkcs8, context: 'createPublic'},
            {input: {key: {hex: pair.publicKey.export({type: 'spki', format: 'der'}).toString('hex')}, format: 'der'}, context: 'createPublic'}
        ]
        if (privateKey.asymmetricKeyType === 'ec') inputs.push({input: {key: privateKey.export({type: 'sec1', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'pw'}), passphrase: 'pw'}, context: 'createPrivate'})
        for (const {input, context} of inputs) scenarios.push({op: 'import', key: name, input: input, context: context})
    }
    return {fixtures: fixtures, scenarios: scenarios}
}

/**
 * Compare the results of the executable with those of Node.js
 * @param node node:crypto of Node.js
 * @param fixtures
 * @param scenarios
 * @param expected The results of Node.js
 * @param actual The results of the executable
 * @param reference The behaviours of the Node.js of the tests (support/Reference of @lakutata/crypto-compat): whether it
 * signs with the largest salt length where the PSS padding is given without one (Node.js 24.24, as the executables),
 * the signatures of that padding left out otherwise; whether it exports the JWK of OKP keys with their kty first
 * (Node.js 24.24, as the executables), those JWKs compared without the order of their members otherwise
 * @returns The scenarios which differ, described
 */
export function compareKeyScenarios(node: typeof crypto, fixtures: Record<string, { pkcs8: string, spki: string }>, scenarios: KeyScenario[], expected: KeyScenarioResult[], actual: KeyScenarioResult[], reference: { pssLargestSalt: boolean, okpJwkKtyFirst: boolean }): string[] {
    const differences: string[] = []
    const revive = (value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value) ? (typeof (value as { hex?: unknown }).hex === 'string' && Object.keys(value).length === 1 ? Buffer.from((value as { hex: string }).hex, 'hex') : Object.fromEntries(Object.entries(value).map(([k, v]: [string, unknown]): [string, unknown] => [k, revive(v)]))) : value
    scenarios.forEach((scenario: KeyScenario, index: number): void => {
        const theirs: KeyScenarioResult = expected[index]
        const ours: KeyScenarioResult = actual[index]
        const label: string = `${scenario.op} ${scenario.key} ${JSON.stringify(scenario.options ?? {}).slice(0, 100)} ${scenario.algorithm ?? ''}`
        if (!reference.pssLargestSalt && scenario.op.includes('sign') && scenario.options?.padding === 6 && scenario.options.saltLength === undefined) return
        //An error where Node.js gives one (how it is worded is not compared)
        if (theirs.error !== undefined || ours.error !== undefined) {
            if ((theirs.error === undefined) !== (ours.error === undefined)) differences.push(`${label}: ${ours.error ?? 'no error'} instead of ${theirs.error ?? 'no error'}`)
            return
        }
        const options: Record<string, unknown> = revive(scenario.options ?? {}) as Record<string, unknown>
        if ((scenario.op === 'sign' || scenario.op === 'sign-callback' || scenario.op === 'stream-sign')) {
            const publicKey: crypto.KeyObject = node.createPublicKey(fixtures[scenario.key].spki)
            const signature: Buffer = Buffer.from((ours.value as { hex: string }).hex, 'hex')
            if (!node.verify(scenario.algorithm ?? null, Buffer.from(scenario.data!, 'hex'), {key: publicKey, ...options} as crypto.VerifyKeyObjectInput, signature)) differences.push(`${label}: a signature Node.js refuses`)
            return
        }
        if (scenario.op === 'export' && options.cipher != null && scenario.which === 'private' && options.format !== 'jwk') {
            const decode = (value: unknown): crypto.KeyObject => node.createPrivateKey({key: revive(value) as Buffer, format: options.format as 'pem', type: options.type as 'pkcs8', passphrase: options.passphrase as string})
            if (!decode(ours.value).equals(decode(theirs.value))) differences.push(`${label}: an encrypted export of another key`)
            return
        }
        //A JWK of OKP of the order of the members of Node.js 24.24 where the Node.js of the tests has another
        const sorted = (value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a]: [string, unknown], [b]: [string, unknown]): number => a < b ? -1 : a > b ? 1 : 0)) : value
        const comparable = (value: unknown): unknown => !reference.okpJwkKtyFirst && options.format === 'jwk' && (value as { kty?: unknown } | undefined)?.kty === 'OKP' ? sorted(value) : value
        if (JSON.stringify(comparable(ours.value)) !== JSON.stringify(comparable(theirs.value))) differences.push(`${label}: ${JSON.stringify(ours.value).slice(0, 60)} instead of ${JSON.stringify(theirs.value).slice(0, 60)}`)
    })
    return differences
}
