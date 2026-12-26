import {type JsonWebKey, type KeyObject} from 'node:crypto'
import {compat, curveOf, isPrivateKey, type KeyInput, privateKeyOf, publicKeyOf} from '../lib/Keys.js'

/**
 * The options of {@link exportKey}
 */
export interface KeyExportOptions {
    /**
     * The format: `'pem'` (SPKI, PKCS #8), `'der'` (the same, in bytes) or `'jwk'`.
     */
    format: 'pem' | 'der' | 'jwk'
    /**
     * The passphrase of the private key given, when it is encrypted.
     */
    passphrase?: string
    /**
     * A passphrase to encrypt the private key exported (PEM and DER: PKCS #8 with PBES2, AES-256-CBC; SM4-CBC for SM2).
     */
    newPassphrase?: string
    /**
     * Export the public key of a private key given.
     */
    publicOnly?: boolean
}

/**
 * Convert a key between PEM, DER and JWK, in every runtime: a public key to SPKI or a JWK, a private key to PKCS #8 or
 * a JWK (encrypted with a new passphrase, decrypted with its own, or without), the public key of a private one.
 * @param key The key: PEM, DER (PKCS #8 or SPKI), a JWK or a key object.
 * @param options `format`, `passphrase` of the key given, `newPassphrase` of the key exported, `publicOnly`.
 * @returns The key: PEM (a string), DER (a Buffer) or a JWK.
 * @throws {TypeError} When a passphrase is given for a JWK, or the key cannot be read.
 * @example
 * ```typescript
 * import {exportKey, generateSigningKeys} from 'lakutata/security'
 *
 * const {privateKey} = await generateSigningKeys('ecdsa-p256')
 * const jwk = exportKey(privateKey, {format: 'jwk', publicOnly: true})
 * console.log(exportKey(jwk, {format: 'pem'}).toString().startsWith('-----BEGIN PUBLIC KEY-----'))
 * //true
 * ```
 */
export function exportKey(key: KeyInput, options: KeyExportOptions): string | Buffer | JsonWebKey {
    const format: unknown = options?.format
    if (format !== 'pem' && format !== 'der' && format !== 'jwk') throw new TypeError(`Unknown key format: ${String(format)} (pem, der or jwk)`)
    if (format === 'jwk' && options.newPassphrase !== undefined) throw new TypeError('A JWK is not encrypted: no newPassphrase')
    if (!isPrivateKey(key) || options.publicOnly) {
        const publicKey: KeyObject = publicKeyOf(key, options.passphrase)
        return compat().exportKey(publicKey, format === 'jwk' ? {format: 'jwk'} : {type: 'spki', format: format}) as string | Buffer | JsonWebKey
    }
    const privateKey: KeyObject = privateKeyOf(key, options.passphrase)
    if (format === 'jwk') return compat().exportKey(privateKey, {format: 'jwk'}) as JsonWebKey
    const encryption: object = options.newPassphrase === undefined ? {} : {cipher: curveOf(privateKey) === 'SM2' ? 'sm4-cbc' : 'aes-256-cbc', passphrase: options.newPassphrase}
    return compat().exportKey(privateKey, {type: 'pkcs8', format: format, ...encryption}) as string | Buffer
}
