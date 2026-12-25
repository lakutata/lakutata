/**
 * The generation of the key pairs of the types the runtime lacks, as `crypto.generateKeyPair()` and
 * `generateKeyPairSync()` of Node.js generate them: the checks ported from createJob and parseKeyEncoding of
 * lib/internal/crypto/keygen.js of Node.js 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md), RSA-PSS keys from a native RSA key
 * with the restrictions OpenSSL gives them
 */
import {invalidArgType, invalidArgValue, nodeError, validateInteger} from '../internal/NodeErrors.js'
import {CURVE_OPERATIONS, ed448, WEIERSTRASS, x448} from './Curves.js'
import {CURVES, type JsCurve, type KeyMaterial, type PssParameters, readRsaPkcs8} from './KeyFormats.js'
import {type KeyEncryptionNatives} from './KeyEncryption.js'
import {type KeyEncoding, parsePrivateKeyEncoding, parsePublicKeyEncoding} from './KeyEncodings.js'
import {exportKey} from './JsKeys.js'

/**
 * The natives of the runtime the generation uses: its RSA keys and its digests
 */
export interface GenerationNatives extends KeyEncryptionNatives {
    generateKeyPairSync(type: 'rsa', options: { modulusLength: number, publicExponent: number }): { privateKey: { export(options: { type: 'pkcs8', format: 'der' }): Uint8Array } }

    generateKeyPair(type: 'rsa', options: { modulusLength: number, publicExponent: number }, callback: (error: Error | null, publicKey: unknown, privateKey: { export(options: { type: 'pkcs8', format: 'der' }): Uint8Array }) => void): void
}

/**
 * A key of the pair generated: a key object (from the material), or its encoding when one was asked
 */
export type GeneratedKey = unknown

/**
 * The digests of the restrictions of RSA-PSS keys, under the names OpenSSL gives them
 */
const PSS_DIGESTS: Record<string, string> = {
    'sha1': 'sha1', 'rsa-sha1': 'sha1', 'sha224': 'sha224', 'rsa-sha224': 'sha224', 'sha2-224': 'sha224',
    'sha256': 'sha256', 'rsa-sha256': 'sha256', 'sha2-256': 'sha256', 'sha384': 'sha384', 'rsa-sha384': 'sha384',
    'sha2-384': 'sha384', 'sha512': 'sha512', 'rsa-sha512': 'sha512', 'sha2-512': 'sha512', 'sha512-224': 'sha512-224',
    'sha2-512/224': 'sha512-224', 'sha512-256': 'sha512-256', 'sha2-512/256': 'sha512-256'
}

/**
 * Whether the generation of a type of key (with its options) is implemented here: Ed448, X448, RSA-PSS, EC on the
 * curves of the package
 * @param type
 * @param options
 */
export function generatesInJavaScript(type: unknown, options: unknown): boolean {
    if (type === 'ed448' || type === 'x448' || type === 'rsa-pss') return true
    if (type !== 'ec' || options === null || typeof options !== 'object') return false
    return Object.hasOwn(CURVES, (options as { namedCurve?: unknown }).namedCurve as string)
}

/**
 * The encodings of the pair asked (parseKeyEncoding of keygen.js)
 * @param type
 * @param options
 */
function encodingsOf(type: string, options: Record<string, unknown> | undefined): { publicKey?: KeyEncoding, privateKey?: KeyEncoding } {
    const {publicKeyEncoding, privateKeyEncoding} = options ?? {}
    const encodings: { publicKey?: KeyEncoding, privateKey?: KeyEncoding } = {}
    if (publicKeyEncoding != null) {
        if (typeof publicKeyEncoding !== 'object') throw invalidArgValue('options.publicKeyEncoding', publicKeyEncoding)
        encodings.publicKey = parsePublicKeyEncoding(publicKeyEncoding, type, 'publicKeyEncoding')
    }
    if (privateKeyEncoding != null) {
        if (typeof privateKeyEncoding !== 'object') throw invalidArgValue('options.privateKeyEncoding', privateKeyEncoding)
        encodings.privateKey = parsePrivateKeyEncoding(privateKeyEncoding, type, 'privateKeyEncoding')
    }
    return encodings
}

/**
 * The checks of an object argument (validateObject of Node.js)
 * @param value
 * @param name
 */
function validateObject(value: unknown, name: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidArgType(name, 'of type object', value)
    return value as Record<string, unknown>
}

/**
 * The checks of a string option (validateString of Node.js)
 * @param value
 * @param name
 */
function validateString(value: unknown, name: string): string {
    if (typeof value !== 'string') throw invalidArgType(name, 'of type string', value)
    return value
}

/**
 * The restrictions OpenSSL gives an RSA-PSS key generated with these options: none without options; otherwise the
 * digest (SHA-1 for one RSA-PSS has no identifier for), MGF1 with the digest, a salt of the length of the digest
 * @param natives
 * @param hashAlgorithm
 * @param mgf1HashAlgorithm
 * @param saltLength
 */
function pssRestrictions(natives: KeyEncryptionNatives, hashAlgorithm: string | undefined, mgf1HashAlgorithm: string | undefined, saltLength: number | undefined): PssParameters | undefined {
    const digestLength = (name: string): number => {
        try {
            return natives.createHash(name).update(new Uint8Array(0)).digest().length
        } catch {
            throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_DIGEST', `Invalid digest: ${name}`)
        }
    }
    if (hashAlgorithm !== undefined) digestLength(hashAlgorithm)
    if (mgf1HashAlgorithm !== undefined) digestLength(mgf1HashAlgorithm)
    if (hashAlgorithm === undefined && mgf1HashAlgorithm === undefined && saltLength === undefined) return undefined
    const recorded = (name: string | undefined): string => name === undefined ? 'sha1' : PSS_DIGESTS[name.toLowerCase()] ?? 'sha1'
    return {
        hashAlgorithm: recorded(hashAlgorithm),
        mgf1HashAlgorithm: recorded(mgf1HashAlgorithm ?? hashAlgorithm),
        saltLength: saltLength ?? (hashAlgorithm === undefined ? 20 : digestLength(hashAlgorithm))
    }
}

/**
 * A job of generation, its options checked as createJob of Node.js checks them
 */
interface GenerationJob {
    encodings: { publicKey?: KeyEncoding, privateKey?: KeyEncoding }
    /**
     * The pair, generated now (Ed448, X448, EC), or from the private key of a native RSA key (RSA-PSS)
     */
    generate?: () => KeyMaterial
    rsa?: { modulusLength: number, publicExponent: number, pss: PssParameters | undefined }
}

/**
 * The job of a generation, its options checked
 * @param type
 * @param options
 * @param natives
 */
function createJob(type: string, options: unknown, natives: KeyEncryptionNatives): GenerationJob {
    const encodings = encodingsOf(type, options as Record<string, unknown> | undefined)
    if (options !== undefined) validateObject(options, 'options')
    if (type === 'ed448' || type === 'x448') {
        const kind: 'ed448' | 'x448' = type
        return {
            encodings: encodings,
            generate: (): KeyMaterial => {
                const privateKey: Uint8Array = kind === 'ed448' ? ed448.utils.randomSecretKey() : x448.utils.randomSecretKey()
                return {kind: kind, type: 'private', privateKey: privateKey, publicKey: CURVE_OPERATIONS.publicKeyOf(kind, privateKey)}
            }
        }
    }
    const given: Record<string, unknown> = validateObject(options, 'options')
    if (type === 'ec') {
        const curve: JsCurve = validateString(given.namedCurve, 'options.namedCurve') as JsCurve
        const paramEncoding: unknown = given.paramEncoding
        if (paramEncoding === 'explicit') throw nodeError(Error, 'ERR_CRYPTO_UNSUPPORTED_OPERATION', `EC keys with explicit parameters on ${curve} are not available in the executables compiled by Bun: use paramEncoding 'named'`)
        if (paramEncoding != null && paramEncoding !== 'named') throw invalidArgValue('options.paramEncoding', paramEncoding)
        return {
            encodings: encodings,
            generate: (): KeyMaterial => {
                const privateKey: Uint8Array = WEIERSTRASS[curve].utils.randomSecretKey()
                return {kind: 'ec', type: 'private', curve: curve, privateKey: privateKey, publicKey: CURVE_OPERATIONS.publicKeyOf('ec', privateKey, curve)}
            }
        }
    }
    //RSA-PSS
    const modulusLength: number = validateInteger(given.modulusLength, 'options.modulusLength', 0, 4294967295)
    const publicExponent: number = given.publicExponent == null ? 0x10001 : validateInteger(given.publicExponent, 'options.publicExponent', 0, 4294967295)
    const {hash, mgf1Hash, hashAlgorithm, mgf1HashAlgorithm, saltLength} = given
    if (saltLength !== undefined) validateInteger(saltLength, 'options.saltLength', 0, 2147483647)
    if (hashAlgorithm !== undefined) validateString(hashAlgorithm, 'options.hashAlgorithm')
    if (mgf1HashAlgorithm !== undefined) validateString(mgf1HashAlgorithm, 'options.mgf1HashAlgorithm')
    if (hash !== undefined) {
        process.emitWarning('"options.hash" is deprecated, use "options.hashAlgorithm" instead.', 'DeprecationWarning', 'DEP0154')
        validateString(hash, 'options.hash')
        if (hashAlgorithm && hash !== hashAlgorithm) throw invalidArgValue('options.hash', hash)
    }
    if (mgf1Hash !== undefined) {
        process.emitWarning('"options.mgf1Hash" is deprecated, use "options.mgf1HashAlgorithm" instead.', 'DeprecationWarning', 'DEP0154')
        validateString(mgf1Hash, 'options.mgf1Hash')
        if (mgf1HashAlgorithm && mgf1Hash !== mgf1HashAlgorithm) throw invalidArgValue('options.mgf1Hash', mgf1Hash)
    }
    const pss: PssParameters | undefined = pssRestrictions(natives, (hashAlgorithm || hash) as string | undefined, (mgf1HashAlgorithm || mgf1Hash) as string | undefined, saltLength as number | undefined)
    return {encodings: encodings, rsa: {modulusLength: modulusLength, publicExponent: publicExponent, pss: pss}}
}

/**
 * The RSA-PSS key of the private key of a native RSA key
 * @param der Its PrivateKeyInfo
 * @param pss
 */
function pssMaterial(der: Uint8Array, pss: PssParameters | undefined): KeyMaterial {
    const rsa: { privateKey: Uint8Array, publicKey: Uint8Array } = readRsaPkcs8(der)
    return {kind: 'rsa-pss', type: 'private', privateKey: rsa.privateKey, publicKey: rsa.publicKey, pss: pss}
}

/**
 * The keys of a generated pair: their encodings when asked, key objects otherwise
 * @param material
 * @param encodings
 * @param natives
 * @param wrap The key object of a key
 */
function pairOf(material: KeyMaterial, encodings: { publicKey?: KeyEncoding, privateKey?: KeyEncoding }, natives: KeyEncryptionNatives, wrap: (material: KeyMaterial) => unknown): { publicKey: GeneratedKey, privateKey: GeneratedKey } {
    const publicMaterial: KeyMaterial = {kind: material.kind, type: 'public', curve: material.curve, publicKey: material.publicKey, pss: material.pss}
    const encoded = (key: KeyMaterial, encoding: KeyEncoding | undefined): GeneratedKey => encoding ? exportKey(key, encoding.format === 'jwk' ? {format: 'jwk'} : {format: encoding.format, type: encoding.type, cipher: encoding.cipher, passphrase: encoding.passphrase}, natives) : wrap(key)
    return {publicKey: encoded(publicMaterial, encodings.publicKey), privateKey: encoded(material, encodings.privateKey)}
}

/**
 * Generate a key pair of a type implemented here, as `crypto.generateKeyPairSync()` does
 * @param type
 * @param options
 * @param natives
 * @param wrap The key object of a key
 */
export function generateKeyPairSync(type: string, options: unknown, natives: GenerationNatives, wrap: (material: KeyMaterial) => unknown): { publicKey: GeneratedKey, privateKey: GeneratedKey } {
    const job: GenerationJob = createJob(type, options, natives)
    if (job.generate) return pairOf(job.generate(), job.encodings, natives, wrap)
    const {privateKey} = natives.generateKeyPairSync('rsa', {modulusLength: job.rsa!.modulusLength, publicExponent: job.rsa!.publicExponent})
    return pairOf(pssMaterial(privateKey.export({type: 'pkcs8', format: 'der'}), job.rsa!.pss), job.encodings, natives, wrap)
}

/**
 * Generate a key pair of a type implemented here, as `crypto.generateKeyPair()` does: the arguments checked at once,
 * the callback called later with the pair, or with the error of the native generation of an RSA key
 * @param type
 * @param options
 * @param callback
 * @param natives
 * @param wrap The key object of a key
 */
export function generateKeyPair(type: string, options: unknown, callback: unknown, natives: GenerationNatives, wrap: (material: KeyMaterial) => unknown): void {
    if (typeof options === 'function') {
        callback = options
        options = undefined
    }
    if (typeof callback !== 'function') throw invalidArgType('callback', 'of type function', callback)
    const job: GenerationJob = createJob(type, options, natives)
    const done = callback as (error: Error | null, publicKey?: GeneratedKey, privateKey?: GeneratedKey) => void
    if (job.generate) {
        //Generated at once (milliseconds), given as the native jobs are: later
        const pair = pairOf(job.generate(), job.encodings, natives, wrap)
        setImmediate((): void => done(null, pair.publicKey, pair.privateKey))
        return
    }
    natives.generateKeyPair('rsa', {modulusLength: job.rsa!.modulusLength, publicExponent: job.rsa!.publicExponent}, (error: Error | null, _publicKey: unknown, privateKey): void => {
        if (error) return done(error)
        let pair: { publicKey: GeneratedKey, privateKey: GeneratedKey }
        try {
            pair = pairOf(pssMaterial(privateKey.export({type: 'pkcs8', format: 'der'}), job.rsa!.pss), job.encodings, natives, wrap)
        } catch (failure) {
            return done(failure as Error)
        }
        done(null, pair.publicKey, pair.privateKey)
    })
}
