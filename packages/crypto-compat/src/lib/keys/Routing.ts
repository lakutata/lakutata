/**
 * Whether an input of node:crypto may be a key of a type implemented in JavaScript, told without loading the
 * implementations: the patch gives the other inputs to the runtime at once, and loads the implementations (the curves
 * of noble) only for the inputs which may be such keys, which they then read precisely
 */

/**
 * The curves implemented in JavaScript
 */
export const JS_CURVES: ReadonlySet<string> = new Set(['secp256k1', 'brainpoolP224r1', 'brainpoolP224t1', 'brainpoolP256r1', 'brainpoolP256t1', 'brainpoolP320r1', 'brainpoolP320t1', 'brainpoolP384r1', 'brainpoolP384t1', 'brainpoolP512r1', 'brainpoolP512t1', 'SM2'])

/**
 * The DER of the object identifiers of the types and the curves implemented in JavaScript: Ed448, X448, RSASSA-PSS,
 * secp256k1, the brainpool curves (1.3.36.3.3.2.8.1.1.5 to 1.3.36.3.3.2.8.1.1.14), SM2
 */
const IDENTIFIERS: Buffer[] = [
    '06032b6571', '06032b656f', '06092a864886f70d01010a', '06052b8104000a',
    ...['05', '06', '07', '08', '09', '0a', '0b', '0c', '0d', '0e'].map((arc: string): string => `06092b24030302080101${arc}`),
    '06082a811ccf5501822d'
].map((hex: string): Buffer => Buffer.from(hex, 'hex'))

/**
 * The DER of the object identifier of PBES2: an encrypted key, whose type is known once decrypted
 */
const PBES2: Buffer = Buffer.from('06092a864886f70d01050d', 'hex')

/**
 * Whether bytes hold one of the identifiers
 * @param bytes
 */
function holdsIdentifier(bytes: Buffer): boolean {
    return IDENTIFIERS.some((identifier: Buffer): boolean => bytes.includes(identifier))
}

/**
 * The bytes of a string (latin1, as PEM is read) or of bytes, without a copy for a Buffer
 * @param value
 */
function bufferOf(value: unknown): Buffer | undefined {
    if (typeof value === 'string') return Buffer.from(value, 'latin1')
    if (Buffer.isBuffer(value)) return value
    if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
    if (value instanceof ArrayBuffer) return Buffer.from(value)
    return undefined
}

/**
 * Whether the runtime lacks a cipher, by its name, for the keys of a form: encrypted PrivateKeyInfo (PBES2) or the
 * legacy encryption of the PEM blocks
 */
export type LacksKeyCipher = (name: string, form: 'pkcs8' | 'legacy') => boolean

/**
 * Whether key data (PEM, or DER in an encoding) may be of a type implemented in JavaScript, or encrypted with a cipher
 * the runtime lacks: a PEM block or DER holding one of the identifiers, an encrypted key (its type unknown until
 * decrypted), a PEM block of the legacy encryption with such a cipher
 * @param data
 * @param encoding The encoding of DER given as a string
 * @param lacksCipher
 */
function mayBeJsKeyData(data: unknown, encoding: unknown, lacksCipher: LacksKeyCipher): boolean {
    const bytes: Buffer | undefined = typeof data === 'string' && typeof encoding === 'string' && encoding !== 'utf8' && encoding !== 'utf-8' && encoding !== 'latin1' ? Buffer.from(data, encoding as BufferEncoding) : bufferOf(data)
    if (!bytes) return false
    if (holdsIdentifier(bytes) || bytes.subarray(0, 32).includes(PBES2)) return true
    //Each PEM block: one holding an identifier, or an encrypted key
    const text: string = bytes.subarray(0, 64 * 1024).toString('latin1')
    const pattern: RegExp = /-----BEGIN ([A-Z0-9 ]+)-----/g
    for (let begin: RegExpExecArray | null = pattern.exec(text); begin; begin = pattern.exec(text)) {
        const end: number = text.indexOf('-----END', begin.index)
        const body: string = text.slice(begin.index + begin[0].length, end < 0 ? undefined : end)
        if (begin[1] === 'ENCRYPTED PRIVATE KEY' || (begin[1] === 'EC PRIVATE KEY' && body.includes('DEK-Info'))) return true
        const cipher: RegExpExecArray | null = /^DEK-Info:\s*([^,\s]+)/m.exec(body)
        if (cipher && lacksCipher(cipher[1], 'legacy')) return true
        if (holdsIdentifier(Buffer.from(body.replace(/^[\w-]+:.*$/gm, ''), 'base64'))) return true
    }
    return false
}

/**
 * The DER of the object identifier of DSA keys (1.2.840.10040.4.1)
 */
const DSA: Buffer = Buffer.from('06072a8648ce380401', 'hex')

/**
 * Whether key data, or the key data of options, may be a DSA key: DER or a PEM block holding its identifier, a PEM
 * block of OpenSSL's traditional DSA keys, or an encrypted key (its type known once decrypted)
 * @param input
 */
export function mayBeDsaKey(input: unknown): boolean {
    const isOptions: boolean = input !== null && typeof input === 'object' && !ArrayBuffer.isView(input) && !(input instanceof ArrayBuffer)
    const options: Record<string, unknown> = isOptions ? input as Record<string, unknown> : {}
    if (isOptions && options.format === 'jwk') return false
    const data: unknown = isOptions ? options.key : input
    const encoding: unknown = isOptions && options.format === 'der' ? options.encoding : undefined
    const bytes: Buffer | undefined = typeof data === 'string' && typeof encoding === 'string' && encoding !== 'utf8' && encoding !== 'utf-8' && encoding !== 'latin1' ? Buffer.from(data, encoding as BufferEncoding) : bufferOf(data)
    if (!bytes) return false
    if (bytes.includes(DSA) || bytes.subarray(0, 32).includes(PBES2)) return true
    const text: string = bytes.subarray(0, 64 * 1024).toString('latin1')
    if (/-----BEGIN (DSA PRIVATE KEY|ENCRYPTED PRIVATE KEY)-----/.test(text)) return true
    for (const block of text.matchAll(/-----BEGIN [A-Z0-9 ]+-----([\s\S]*?)-----END/g)) {
        if (Buffer.from(block[1].replace(/^[\w-]+:.*$/gm, ''), 'base64').includes(DSA)) return true
    }
    return false
}

/**
 * Whether an input of a key (to createPrivateKey, createPublicKey, sign, verify…) may be of a type implemented in
 * JavaScript, or encrypted with a cipher the runtime lacks: a key object of the package, or data which may be such a
 * key, or a JWK of Ed448, X448 or EC on a curve the runtime lacks (secp256k1, or one Node.js refuses with its error)
 * @param input
 * @param isJsKey Whether a value is a key object of the package
 * @param lacksCipher Whether the runtime lacks a cipher of the keys
 */
export function mayBeJsKey(input: unknown, isJsKey: (value: unknown) => boolean, lacksCipher: LacksKeyCipher = (): boolean => false): boolean {
    if (isJsKey(input)) return true
    if (input === null || input === undefined) return false
    if (typeof input !== 'object' || ArrayBuffer.isView(input) || input instanceof ArrayBuffer) return mayBeJsKeyData(input, undefined, lacksCipher)
    const options: Record<string, unknown> = input as Record<string, unknown>
    if (isJsKey(options.key)) return true
    if (options.format === 'jwk') {
        const jwk: Record<string, unknown> | undefined = options.key && typeof options.key === 'object' ? options.key as Record<string, unknown> : undefined
        //EC on the other curves too: their errors are those of Node.js
        return !!jwk && ((jwk.kty === 'OKP' && (jwk.crv === 'Ed448' || jwk.crv === 'X448')) || (jwk.kty === 'EC' && typeof jwk.crv === 'string' && !['P-256', 'P-384', 'P-521'].includes(jwk.crv)))
    }
    return mayBeJsKeyData(options.key, options.format === 'der' ? options.encoding : undefined, lacksCipher)
}

/**
 * Whether the generation of a key pair is implemented in JavaScript: Ed448, X448, RSA-PSS, EC on the curves of the
 * package
 * @param type
 * @param options
 */
export function generatesInJavaScript(type: unknown, options: unknown): boolean {
    if (type === 'ed448' || type === 'x448' || type === 'rsa-pss') return true
    return type === 'ec' && !!options && typeof options === 'object' && JS_CURVES.has((options as { namedCurve?: unknown }).namedCurve as string)
}

/**
 * Whether an algorithm of WebCrypto (a name, or an object with a name) is one implemented in JavaScript (Ed448, X448,
 * AES-OCB),
 * whatever its case; never throws
 * @param algorithm
 */
export function namesJsAlgorithm(algorithm: unknown): boolean {
    try {
        const name: unknown = typeof algorithm === 'string' ? algorithm : algorithm !== null && (typeof algorithm === 'object' || typeof algorithm === 'function') ? (algorithm as { name?: unknown }).name : undefined
        if (typeof name !== 'string') return false
        const upper: string = name.toUpperCase()
        return upper === 'ED448' || upper === 'X448' || upper === 'AES-OCB'
    } catch {
        return false
    }
}
