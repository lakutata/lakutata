import {type JsonWebKey, type KeyObject} from 'node:crypto'
import {compatCrypto, type CompatCrypto} from '@lakutata/crypto-compat/compat'

/**
 * A key as the functions of security take it: PEM (a string), DER (bytes: PKCS #8 or SPKI), a JWK, or a key object
 */
export type KeyInput = string | Uint8Array | JsonWebKey | KeyObject

/**
 * A key pair, PEM encoded: the public key in SPKI, the private key in PKCS #8 (encrypted when a passphrase is given)
 */
export interface KeyPair {
    /**
     * The public key, PEM (SPKI).
     */
    publicKey: string
    /**
     * The private key, PEM (PKCS #8; ENCRYPTED PRIVATE KEY with a passphrase).
     */
    privateKey: string
}

/**
 * The node:crypto of the algorithms the runtime may lack
 */
export function compat(): CompatCrypto {
    return compatCrypto()
}

/**
 * Whether a value is a key object
 * @param value
 */
function isKeyObject(value: unknown): value is KeyObject {
    return value instanceof compat().KeyObject
}

/**
 * The kind of a key in DER, by the tags of the elements of its sequence: PKCS #8 (a version first), an encrypted
 * PKCS #8 (the algorithm, then an octet string), SPKI (the algorithm, then a bit string)
 * @param bytes
 */
function derKind(bytes: Uint8Array): 'PRIVATE KEY' | 'ENCRYPTED PRIVATE KEY' | 'PUBLIC KEY' {
    const length = (offset: number): [number, number] => {
        const first: number = bytes[offset + 1] ?? 0
        if (!(first & 0x80)) return [2, first]
        let value: number = 0
        for (let index: number = 0; index < (first & 0x7f); index++) value = value * 256 + (bytes[offset + 2 + index] ?? 0)
        return [2 + (first & 0x7f), value]
    }
    if (bytes.length < 4 || bytes[0] !== 0x30) return 'PUBLIC KEY'
    const [header] = length(0)
    if (bytes[header] === 0x02) return 'PRIVATE KEY'
    const [childHeader, childLength] = length(header)
    return bytes[header + childHeader + childLength] === 0x04 ? 'ENCRYPTED PRIVATE KEY' : 'PUBLIC KEY'
}

/**
 * Whether a key is a private one: a private key object, a PEM block of a private key, a JWK with d, PKCS #8 DER
 * @param key
 */
export function isPrivateKey(key: KeyInput): boolean {
    if (isKeyObject(key)) return key.type === 'private'
    if (typeof key === 'string') return /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(key)
    if (key instanceof Uint8Array) return derKind(key) !== 'PUBLIC KEY'
    return key !== null && typeof key === 'object' && typeof (key as JsonWebKey).d === 'string'
}

/**
 * The input of createPrivateKey() and createPublicKey() of a key
 * @param key
 * @param passphrase
 */
function inputOf(key: KeyInput, passphrase: string | undefined): object | KeyObject {
    if (isKeyObject(key)) return key
    if (typeof key === 'string') return {key: key, format: 'pem', passphrase: passphrase}
    //DER given as the PEM of the same bytes (Node.js 18 reads the keys of SM2 in PEM only)
    if (key instanceof Uint8Array) {
        const kind: string = derKind(key)
        const lines: string = Buffer.from(key.buffer, key.byteOffset, key.byteLength).toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '')
        return {key: `-----BEGIN ${kind}-----\n${lines}\n-----END ${kind}-----\n`, format: 'pem', passphrase: passphrase}
    }
    if (key !== null && typeof key === 'object') return {key: key, format: 'jwk'}
    throw new TypeError('The key must be PEM (a string), DER (bytes), a JWK or a key object')
}

/**
 * A private key
 * @param key
 * @param passphrase Of an encrypted private key
 * @throws {TypeError} When the key is not a private key
 */
export function privateKeyOf(key: KeyInput, passphrase?: string): KeyObject {
    if (!isPrivateKey(key)) throw new TypeError('A private key is required')
    const input: object | KeyObject = inputOf(key, passphrase)
    return isKeyObject(input) ? input : compat().createPrivateKey(input as Parameters<CompatCrypto['createPrivateKey']>[0])
}

/**
 * A public key, of a public key or of a private one
 * @param key
 * @param passphrase Of an encrypted private key
 */
export function publicKeyOf(key: KeyInput, passphrase?: string): KeyObject {
    if (isPrivateKey(key)) return compat().createPublicKey(privateKeyOf(key, passphrase))
    const input: object | KeyObject = inputOf(key, passphrase)
    return isKeyObject(input) ? input : compat().createPublicKey(input as Parameters<CompatCrypto['createPublicKey']>[0])
}

/**
 * The curve of a key of elliptic curves, as Node.js names it; SM2 for the keys of the type SM2 of OpenSSL (which
 * Node.js names none)
 * @param key
 */
export function curveOf(key: KeyObject): string | undefined {
    if (key.asymmetricKeyType === undefined) return 'SM2'
    return key.asymmetricKeyType === 'ec' ? (key.asymmetricKeyDetails as { namedCurve?: string } | undefined)?.namedCurve : undefined
}

/**
 * Generate a key pair, PEM encoded, off the main thread
 * @param type
 * @param options
 * @param passphrase Encrypts the private key (PBES2 with AES-256-CBC; SM4-CBC for the keys of SM2)
 */
export function generatePair(type: string, options: object, passphrase: string | undefined): Promise<KeyPair> {
    const sm2: boolean = (options as { namedCurve?: string }).namedCurve === 'SM2'
    const privateKeyEncoding: object = passphrase === undefined ? {type: 'pkcs8', format: 'pem'} : {type: 'pkcs8', format: 'pem', cipher: sm2 ? 'sm4-cbc' : 'aes-256-cbc', passphrase: passphrase}
    const generate = compat().generateKeyPair as unknown as (type: string, options: object, callback: (error: Error | null, publicKey: string, privateKey: string) => void) => void
    return new Promise((resolve, reject): void => generate(type, {...options, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: privateKeyEncoding}, (error: Error | null, publicKey: string, privateKey: string): void => {
        if (error) return reject(error)
        resolve({publicKey: publicKey, privateKey: privateKey})
    }))
}

/**
 * The bytes of data: a string as its UTF-8 bytes, or bytes
 * @param data
 * @param name
 */
export function bytesOf(data: string | Uint8Array, name: string = 'data'): Buffer {
    if (typeof data === 'string') return Buffer.from(data, 'utf8')
    if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    throw new TypeError(`The ${name} must be a string or bytes`)
}
