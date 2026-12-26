/**
 * Seeded scenarios of the encryption of the keys, run by one evaluator through two node:crypto and compared: Node.js
 * and the patches (in Node.js by the test of this package, given a node:crypto lacking SM3 and SM4 as Bun does; in an
 * executable compiled by Bun by the test of the builder). The exports of the keys with a cipher (PBES2 for PKCS #8, the
 * legacy encryption of the PEM blocks for PKCS #1 and SEC 1), the generations with an encrypted private key, and the
 * encrypted keys read back (createPrivateKey, createPublicKey, sign, a Sign object, privateDecrypt) with the right
 * passphrase, a wrong one, an empty one or none; their errors. The keys of the runtime (RSA, EC on the curves of
 * NIST, Ed25519, X25519) and those of the package (Ed448, EC on secp256k1 and SM2, RSA-PSS) take part.
 */
import type * as NodeCrypto from 'node:crypto'
import {readOnly, sequenceOf, oidText, TAG} from '../../lib/keys/Der.js'

type Crypto = typeof NodeCrypto

/**
 * An encoding of a private key: its type, its format, its cipher and passphrase
 */
export interface ScenarioEncoding {
    type: 'pkcs8' | 'pkcs1' | 'sec1'
    format: 'pem' | 'der'
    cipher?: unknown
    passphrase?: unknown
}

/**
 * A scenario: a key exported, a pair generated, or an encrypted key read in a form with a passphrase
 */
export interface KeyEncryptionScenario {
    op: 'export' | 'generate' | 'generateAsync' | 'read'
    key: string
    encoding: ScenarioEncoding
    use?: 'createPrivateKey' | 'createPublicKey' | 'sign' | 'Sign' | 'privateDecrypt'
    form?: 'pem' | 'pemOptions' | 'der' | 'derHex'
    passphrase?: 'right' | 'wrong' | 'empty' | 'none'
    wrong?: string
    //The encrypted key read (PEM, or DER in hex) and a ciphertext to decrypt, made by Node.js
    input?: string
    ciphertext?: string
}

/**
 * The keys of the scenarios, by name: their PKCS #8 PEM
 */
export type KeyEncryptionKeys = Record<string, string>

/**
 * The passphrase of the keys read
 */
const RIGHT: string = 'the right passphrase'

/**
 * The keys of the scenarios, made by Node.js
 * @param crypto
 */
export function keyEncryptionKeys(crypto: Crypto): KeyEncryptionKeys {
    const pem = (pair: NodeCrypto.KeyPairKeyObjectResult): string => pair.privateKey.export({type: 'pkcs8', format: 'pem'}) as string
    return {
        rsa1024: pem(crypto.generateKeyPairSync('rsa', {modulusLength: 1024})),
        p256: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'})),
        p384: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'P-384'})),
        ed25519: pem(crypto.generateKeyPairSync('ed25519')),
        x25519: pem(crypto.generateKeyPairSync('x25519')),
        ed448: pem(crypto.generateKeyPairSync('ed448')),
        secp256k1: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'secp256k1'})),
        sm2: pem(crypto.generateKeyPairSync('ec', {namedCurve: 'SM2'})),
        rsaPss: pem(crypto.generateKeyPairSync('rsa-pss', {modulusLength: 1024}))
    }
}

const KEYS: string[] = ['rsa1024', 'rsa1024', 'p256', 'p256', 'p384', 'ed25519', 'x25519', 'ed448', 'secp256k1', 'sm2', 'rsaPss']
const CIPHERS: unknown[] = ['sm4-cbc', 'sm4-cbc', 'sm4-cbc', 'SM4', 'SM4-CBC', 'sm4-ecb', 'sm4-ofb', 'sm4-cfb', 'sm4-cfb128', 'sm4-ctr', 'sm4-ctr', 'sm4-gcm', 'aes-128-cbc', 'aes-256-cbc', 'aes128', 'aes-128-ecb', 'aes-128-ctr', 'aes-128-cfb8', 'des-ede3-cbc', 'chacha20', 'chacha20-poly1305',
    'aes-192-cfb', 'aes-128-cfb1', 'aes-256-cfb8', 'aes-128-ocb', 'aes-256-ocb', 'aes-128-xts', 'aes-256-xts', 'aes-128-ccm', 'id-aes256-CCM', 'id-aes128-wrap', 'aes192-wrap', 'id-aes256-wrap-pad', 'aes128-wrap-pad',
    'aria-128-cbc', 'aria-256-ctr', 'aria192', 'aria-128-cfb8', 'aria-256-gcm', 'aria-128-ccm', 'camellia-128-cbc', 'camellia-256-ofb', 'camellia192', 'camellia-128-cfb1',
    'aes-192-ofb', 'aes-256-ctr', 'aes-256-gcm', 'des-ede', 'des-ede-cbc',
    '1.2.156.10197.1.104.2', '2.16.840.1.101.3.4.1.2', '2.16.840.1.101.3.4.1.7', '2.16.840.1.101.3.4.1.44', '2.16.840.1.101.3.4.1.46', '1.2.410.200046.1.1.12', 'nope', 5]
const GENERATIONS: Record<string, [string, object]> = {
    rsa1024: ['rsa', {modulusLength: 1024}], p256: ['ec', {namedCurve: 'P-256'}], ed25519: ['ed25519', {}], x25519: ['x25519', {}],
    ed448: ['ed448', {}], secp256k1: ['ec', {namedCurve: 'secp256k1'}], rsaPss: ['rsa-pss', {modulusLength: 1024}]
}

/**
 * The types of PEM blocks of the legacy encryption a key takes
 * @param key
 */
function legacyType(key: string): 'pkcs1' | 'sec1' | undefined {
    if (key === 'rsa1024') return 'pkcs1'
    return ['p256', 'p384', 'secp256k1', 'sm2'].includes(key) ? 'sec1' : undefined
}

/**
 * The scenarios of a seed
 * @param seed
 * @param count
 * @param ciphers The ciphers they take (names, and invalid values), by default those of the test of the package
 */
export function keyEncryptionScenarios(seed: number, count: number, ciphers: unknown[] = CIPHERS): KeyEncryptionScenario[] {
    let state: number = seed >>> 0
    const random = (): number => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]
    const scenarios: KeyEncryptionScenario[] = []
    for (let index: number = 0; index < count; index++) {
        const roll: number = random()
        const op: KeyEncryptionScenario['op'] = roll < 0.3 ? 'export' : roll < 0.42 ? 'generate' : roll < 0.48 ? 'generateAsync' : 'read'
        const key: string = op === 'generate' || op === 'generateAsync' ? pick(Object.keys(GENERATIONS)) : pick(KEYS)
        const legacy: 'pkcs1' | 'sec1' | undefined = legacyType(key)
        const type: ScenarioEncoding['type'] = legacy && random() < 0.4 ? legacy : random() < 0.03 ? pick(['pkcs1', 'sec1'] as const) : 'pkcs8'
        const format: ScenarioEncoding['format'] = type === 'pkcs8' ? pick(['pem', 'der'] as const) : random() < 0.95 ? 'pem' : 'der'
        //Node.js 24 aborts exporting with a cipher OpenSSL does not know: its generations only take one
        const encoding: ScenarioEncoding = {type: type, format: format, cipher: pick(op === 'export' ? ciphers.filter((cipher: unknown): boolean => cipher !== 'nope' && cipher !== 'sm4-gcm') : ciphers), passphrase: RIGHT}
        //Node.js skips the checks of the encoding for the keys of OpenSSL's type SM2 (no asymmetricKeyType), and aborts
        //on the invalid ones: no invalid encoding for them
        if (op !== 'read' && key !== 'sm2' && random() < 0.08) encoding.passphrase = pick([undefined, '', 5, {hex: '00ff'}])
        if (op !== 'read' && key !== 'sm2' && random() < 0.04) delete encoding.cipher
        if (key === 'sm2' && typeof encoding.cipher !== 'string') encoding.cipher = 'sm4-cbc'
        //What OpenSSL makes of the key wraps by chance: the legacy encryption with padding derives its key from 4 bytes
        //OpenSSL does not set, the one without padding takes the lengths of 8 bytes only (those of RSA keys generated
        //vary)
        if (op !== 'read' && typeof encoding.cipher === 'string' && (type !== 'pkcs8' && /wrap-pad$/.test(encoding.cipher) || op !== 'export' && key.startsWith('rsa') && /wrap$/.test(encoding.cipher))) encoding.cipher = 'aes-128-cbc'
        const scenario: KeyEncryptionScenario = {op: op, key: key, encoding: encoding}
        if (op === 'read') {
            //A key read with the cipher of an export Node.js can make
            encoding.cipher = pick(ciphers.filter((cipher: unknown): boolean => typeof cipher === 'string' && cipher !== 'nope' && cipher !== 'sm4-gcm' && (type === 'pkcs8' ? !['aes-128-ctr'].includes(cipher) : !cipher.endsWith('ecb'))))
            scenario.use = pick(['createPrivateKey', 'createPrivateKey', 'createPublicKey', 'sign', 'Sign', ...(key === 'rsa1024' ? ['privateDecrypt'] as const : [])] as const)
            scenario.form = format === 'der' ? pick(['der', 'derHex'] as const) : pick(['pemOptions', 'pemOptions', 'pem'] as const)
            scenario.passphrase = scenario.form === 'pem' ? 'none' : pick(['right', 'right', 'right', 'wrong', 'wrong', 'empty', 'none'] as const)
            if (scenario.passphrase === 'wrong') scenario.wrong = `wrong ${Math.floor(random() * 1e9)}`
        }
        scenarios.push(scenario)
    }
    return scenarios
}

/**
 * The encrypted keys the scenarios read and the ciphertexts they decrypt, made by Node.js
 * @param crypto
 * @param scenarios
 * @param keys
 */
export function prepareKeyEncryptionScenarios(crypto: Crypto, scenarios: KeyEncryptionScenario[], keys: KeyEncryptionKeys): KeyEncryptionScenario[] {
    return scenarios.flatMap((scenario: KeyEncryptionScenario): KeyEncryptionScenario[] => {
        if (scenario.op !== 'read') return [scenario]
        const key: NodeCrypto.KeyObject = crypto.createPrivateKey(keys[scenario.key])
        let input: string | Buffer
        try {
            input = key.export(scenario.encoding as NodeCrypto.KeyExportOptions<'pem'>) as string | Buffer
        } catch {
            return []
        }
        const prepared: KeyEncryptionScenario = {...scenario, input: typeof input === 'string' ? input : input.toString('hex')}
        if (scenario.use === 'privateDecrypt') prepared.ciphertext = crypto.publicEncrypt(crypto.createPublicKey(key), Buffer.from('decrypted')).toString('hex')
        return [prepared]
    })
}

/**
 * The evaluator, as source: run(crypto, scenarios, keys) gives a promise of the results (a list of strings for each
 * scenario: its values, or its errors; the encrypted keys as they came, for normalizeKeyEncryptionResults)
 */
export const KEY_ENCRYPTION_EVALUATOR: string = `async (crypto, scenarios, keys) => {
    //A compatible node:crypto (compatCrypto) exports its key objects by a function
    const exportOf = (key, options) => typeof crypto.exportKey === 'function' ? crypto.exportKey(key, options) : key.export(options)
    const failure = (error) => 'error:' + error?.constructor?.name + ' ' + error?.code + ' ' + error?.message
    const value = (encoded) => typeof encoded === 'string' ? 'text:' + encoded : Buffer.isBuffer(encoded) ? 'der:' + encoded.toString('hex') : 'object:' + typeof encoded
    const passphraseOf = (given) => given !== null && typeof given === 'object' && 'hex' in given ? Buffer.from(given.hex, 'hex') : given
    const encodingOf = (scenario) => ({...scenario.encoding, passphrase: passphraseOf(scenario.encoding.passphrase)})
    const results = []
    for (const scenario of scenarios) {
        const out = []
        try {
            if (scenario.op === 'export') {
                out.push(value(exportOf(crypto.createPrivateKey(keys[scenario.key]), encodingOf(scenario))))
            } else if (scenario.op === 'generate' || scenario.op === 'generateAsync') {
                const [type, options] = {
                    rsa1024: ['rsa', {modulusLength: 1024}], p256: ['ec', {namedCurve: 'P-256'}], ed25519: ['ed25519', {}], x25519: ['x25519', {}],
                    ed448: ['ed448', {}], secp256k1: ['ec', {namedCurve: 'secp256k1'}], rsaPss: ['rsa-pss', {modulusLength: 1024}]
                }[scenario.key]
                const given = {...options, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: encodingOf(scenario)}
                if (scenario.op === 'generate') {
                    const pair = crypto.generateKeyPairSync(type, given)
                    out.push(value(pair.publicKey), value(pair.privateKey))
                } else {
                    out.push(...await new Promise((resolve) => {
                        try {
                            crypto.generateKeyPair(type, given, (error, publicKey, privateKey) => resolve(error ? ['callback ' + failure(error)] : [value(publicKey), value(privateKey)]))
                        } catch (error) {
                            resolve([failure(error)])
                        }
                    }))
                }
            } else {
                const passphrase = {right: '${RIGHT}', wrong: scenario.wrong, empty: '', none: undefined}[scenario.passphrase]
                const der = scenario.form === 'der' || scenario.form === 'derHex'
                const data = scenario.form === 'der' ? Buffer.from(scenario.input, 'hex') : scenario.input
                const input = scenario.form === 'pem' ? data : {key: data, format: der ? 'der' : 'pem', type: der ? scenario.encoding.type : undefined, encoding: scenario.form === 'derHex' ? 'hex' : undefined, passphrase: passphrase}
                const algorithm = ['ed25519', 'ed448', 'x25519'].includes(scenario.key) ? null : 'sha256'
                const message = Buffer.from('signed')
                switch (scenario.use) {
                    case 'createPrivateKey': out.push(value(exportOf(crypto.createPrivateKey(input), {type: 'pkcs8', format: 'der'}))); break
                    case 'createPublicKey': out.push(value(exportOf(crypto.createPublicKey(input), {type: 'spki', format: 'der'}))); break
                    case 'sign': out.push('signature:' + crypto.sign(algorithm, message, input).toString('hex')); break
                    case 'Sign': out.push('signature:' + crypto.createSign('sha256').update(message).sign(input).toString('hex')); break
                    default: out.push(value(crypto.privateDecrypt(input, Buffer.from(scenario.ciphertext, 'hex'))))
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
 * What an encrypted key is, without its random bytes: its PEM label and headers (the IV's length), the parameters of
 * PBES2 (the identifiers, the iterations, the lengths of the salt and the IV); the cipher of a DEK-Info by its numeric
 * identifier (Node.js 24.24 writes the names of the provider of OpenSSL there: AES-128-CCM for id-aes128-CCM)
 * @param encoded
 * @param crypto
 */
function structure(encoded: string | Buffer, crypto: Crypto): string {
    const pbes2 = (der: Uint8Array): string => {
        try {
            const [algorithm] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.SEQUENCE, TAG.OCTET_STRING])
            const [scheme, parameters] = sequenceOf(algorithm, [TAG.OID, TAG.SEQUENCE])
            const [kdf, cipher] = sequenceOf(parameters, [TAG.SEQUENCE, TAG.SEQUENCE])
            const [kdfIdentifier, kdfParameters] = sequenceOf(kdf, [TAG.OID, TAG.SEQUENCE])
            const fields = sequenceOf(kdfParameters, [TAG.OCTET_STRING, TAG.INTEGER, undefined, undefined], 2)
            const prf: string = fields.slice(2).map((field): string => field.tag === TAG.SEQUENCE ? oidText(sequenceOf(field, [TAG.OID, TAG.NULL], 1)[0].content) : `keyLength ${Buffer.from(field.content).toString('hex')}`).join(' ')
            const [cipherIdentifier, iv] = sequenceOf(cipher, [TAG.OID, TAG.OCTET_STRING])
            return `${oidText(scheme.content)} ${oidText(kdfIdentifier.content)} salt ${fields[0].content.length} iterations ${Buffer.from(fields[1].content).toString('hex')} ${prf} ${oidText(cipherIdentifier.content)} iv ${iv.content.length}`
        } catch {
            return 'plain'
        }
    }
    if (typeof encoded !== 'string') return pbes2(encoded)
    const label: string = /-----BEGIN ([A-Z0-9 ]+)-----/.exec(encoded)?.[1] ?? 'none'
    const dek: RegExpExecArray | null = /DEK-Info: ([^,\n]+),([0-9A-F]*)/.exec(encoded)
    const body: Buffer = Buffer.from(encoded.replace(/-----[A-Z0-9 ]+-----|^[\w-]+:.*$/gm, ''), 'base64')
    const cipher: string | undefined = dek ? String(crypto.getCipherInfo(dek[1])?.nid ?? dek[1]) : undefined
    return `${label}${dek ? ` ${cipher} iv ${dek[2].length / 2}` : ''} ${label === 'ENCRYPTED PRIVATE KEY' ? pbes2(body) : ''}`
}

/**
 * The results with their encrypted keys decrypted by Node.js: their structure and whether they are the key; the
 * signatures checked (their bytes kept where they are the same each time)
 * @param crypto
 * @param scenarios
 * @param keys
 * @param results
 */
export function normalizeKeyEncryptionResults(crypto: Crypto, scenarios: KeyEncryptionScenario[], keys: KeyEncryptionKeys, results: string[][]): string[][] {
    return results.map((outcomes: string[], index: number): string[] => {
        const scenario: KeyEncryptionScenario = scenarios[index]
        const passphrase: unknown = scenario.encoding.passphrase !== null && typeof scenario.encoding.passphrase === 'object' ? Buffer.from((scenario.encoding.passphrase as { hex: string }).hex, 'hex') : scenario.encoding.passphrase
        const original: NodeCrypto.KeyObject | undefined = scenario.op === 'export' || scenario.op === 'read' ? crypto.createPrivateKey(keys[scenario.key]) : undefined
        return outcomes.map((outcome: string, position: number): string => {
            const decoded: string | Buffer | undefined = outcome.startsWith('text:') ? outcome.slice(5) : outcome.startsWith('der:') ? Buffer.from(outcome.slice(4), 'hex') : undefined
            //The private key of an export or a generation: decrypted, compared with the key (or the public key given)
            if (decoded !== undefined && scenario.op !== 'read' && (scenario.op === 'export' || position === 1)) {
                let decrypted: string
                try {
                    const key: NodeCrypto.KeyObject = crypto.createPrivateKey(typeof decoded === 'string' ? {key: decoded, passphrase: passphrase as string} : {key: decoded, format: 'der', type: scenario.encoding.type, passphrase: passphrase as string})
                    const expected: string = scenario.op === 'export' ? original!.export({type: 'pkcs8', format: 'der'}).toString('hex') : crypto.createPublicKey(outcomes[0].slice(5)).export({type: 'spki', format: 'der'}).toString('hex')
                    const actual: string = scenario.op === 'export' ? key.export({type: 'pkcs8', format: 'der'}).toString('hex') : crypto.createPublicKey(key).export({type: 'spki', format: 'der'}).toString('hex')
                    decrypted = expected === actual ? `${key.asymmetricKeyType} the key` : 'another key'
                } catch {
                    decrypted = 'unread'
                }
                return `encrypted ${structure(decoded, crypto)}: ${decrypted}`
            }
            if (decoded !== undefined && scenario.op !== 'read') return `public ${typeof decoded}`
            if (outcome.startsWith('signature:')) {
                const signature: Buffer = Buffer.from(outcome.slice(10), 'hex')
                const algorithm: string | null = ['ed25519', 'ed448', 'x25519'].includes(scenario.key) ? null : 'sha256'
                const publicKey: NodeCrypto.KeyObject = crypto.createPublicKey(original!)
                const valid: boolean = scenario.use === 'sign' ? crypto.verify(algorithm, Buffer.from('signed'), publicKey, signature) : crypto.createVerify('sha256').update('signed').verify(publicKey, signature)
                const deterministic: boolean = scenario.key === 'rsa1024' || scenario.key === 'ed25519' || scenario.key === 'ed448'
                return `signature ${valid}${deterministic ? ` ${outcome.slice(10)}` : ''}`
            }
            return outcome
        })
    })
}
