import {sm2Decrypt, sm2Encrypt, sm2KeyExchange, type Sm2KeyExchangeResult} from '@lakutata/crypto-compat/sm2'
import {DecryptionFailedException} from '../exceptions/DecryptionFailedException.js'
import {bytesOf, type KeyInput, privateKeyOf, publicKeyOf} from '../lib/Keys.js'

/**
 * The formats of the ciphertexts of SM2: the DER of GM/T 0009 (the default, as OpenSSL writes it), the bytes C1C3C2 of
 * GB/T 32918.4-2016, or C1C2C3 of GM/T 0003-2012
 */
export type SM2CiphertextFormat = 'der' | 'c1c3c2' | 'c1c2c3'

/**
 * Encrypt data for a public key of SM2 (GB/T 32918.4), in every runtime: a public key of {@link generateSigningKeys}
 * with `'sm2'`, or of other SM2 tools (GmSSL, BouncyCastle, OpenSSL) in PEM, DER or as a key object.
 * @param data The data: a string (its UTF-8 bytes) or bytes, one byte at least.
 * @param publicKey The public key of SM2 (or its private key).
 * @param options `format`: `'der'` (the default), `'c1c3c2'` or `'c1c2c3'`, the point of C1 with its prefix 04.
 * @returns The ciphertext, base64url encoded without padding.
 * @throws {TypeError} When the key is not a key of SM2.
 * @throws {RangeError} When the data are empty.
 * @example
 * ```typescript
 * import {decryptBySM2, encryptBySM2, generateSigningKeys} from 'lakutata/security'
 *
 * const {publicKey, privateKey} = await generateSigningKeys('sm2')
 * const encrypted: string = encryptBySM2('a secret', publicKey)
 * console.log(decryptBySM2(encrypted, privateKey).toString('utf8'))
 * //a secret
 * ```
 */
export function encryptBySM2(data: string | Uint8Array, publicKey: KeyInput, options?: { format?: SM2CiphertextFormat }): string {
    return sm2Encrypt(bytesOf(data), publicKeyOf(publicKey), {format: options?.format}).toString('base64url')
}

/**
 * Decrypt data encrypted for a key of SM2 (by {@link encryptBySM2}, or by other SM2 tools in the same format).
 * @param encrypted The ciphertext: base64url as {@link encryptBySM2} returns it, or its bytes.
 * @param privateKey The private key of SM2: PEM, DER (PKCS #8), a JWK or a key object.
 * @param options `format` of the ciphertext (`'der'` by default), `passphrase` of an encrypted private key.
 * @returns The decrypted bytes (call `.toString('utf8')` for a string).
 * @throws {DecryptionFailedException} When the ciphertext is not one of the key (another key, changed, cut short, of
 * another format).
 * @throws {TypeError} When the key is not a private key of SM2.
 * @example
 * ```typescript
 * import {decryptBySM2, DecryptionFailedException} from 'lakutata/security'
 *
 * declare const encrypted: string
 * declare const privateKey: string
 *
 * try {
 *     console.log(decryptBySM2(encrypted, privateKey).toString('utf8'))
 * } catch (error) {
 *     if (error instanceof DecryptionFailedException) console.log('Not encrypted for this key, or changed')
 * }
 * ```
 */
export function decryptBySM2(encrypted: string | Uint8Array, privateKey: KeyInput, options?: { format?: SM2CiphertextFormat, passphrase?: string }): Buffer {
    const key = privateKeyOf(privateKey, options?.passphrase)
    const bytes: Buffer = typeof encrypted === 'string' ? Buffer.from(encrypted, 'base64url') : bytesOf(encrypted, 'ciphertext')
    try {
        return sm2Decrypt(bytes, key, {format: options?.format})
    } catch (error) {
        if ((error as { code?: unknown }).code === 'ERR_CRYPTO_OPERATION_FAILED') throw new DecryptionFailedException('The data cannot be decrypted')
        throw error
    }
}

/**
 * The options of {@link exchangeKeysBySM2}: the keys of this side and of the peer, the identifiers, the role
 */
export interface SM2KeyExchangeOptions {
    /**
     * The private key of SM2 of this side.
     */
    privateKey: KeyInput
    /**
     * An ephemeral private key of SM2 of this side, generated for this exchange ({@link generateSigningKeys} with
     * `'sm2'`); its public key goes to the peer.
     */
    ephemeralPrivateKey: KeyInput
    /**
     * The public key of SM2 of the peer.
     */
    peerPublicKey: KeyInput
    /**
     * The ephemeral public key of the peer.
     */
    peerEphemeralPublicKey: KeyInput
    /**
     * Whether this side starts the exchange; the peer is then the responder.
     */
    initiator: boolean
    /**
     * The identifier of this side, `1234567812345678` by default.
     */
    userId?: string | Uint8Array
    /**
     * The identifier of the peer, `1234567812345678` by default.
     */
    peerUserId?: string | Uint8Array
    /**
     * The length of the shared key in bytes, 16 by default (the key of SM4), 1024 at most.
     */
    length?: number
    /**
     * The passphrase of the encrypted private keys of this side.
     */
    passphrase?: string
}

/**
 * The key exchange of SM2 (GB/T 32918.3), in every runtime: each side has its key pair of SM2, generates an ephemeral
 * one for the exchange and sends its public key to the other; each then computes the same key. The values of
 * confirmation let each side check that the other has it: the responder sends its `confirmation` and the initiator
 * compares it with its `peerConfirmation`, then the other way round (with {@link constantTimeEqual}).
 * @param options The keys, `initiator`, the identifiers, `length`.
 * @returns The shared key, the confirmation to send, and the one to expect.
 * @throws {TypeError} When a key is not a key of SM2.
 * @throws {RangeError} When the length is not an integer from 1 to 1024.
 * @example
 * ```typescript
 * import {constantTimeEqual, exchangeKeysBySM2, generateSigningKeys} from 'lakutata/security'
 *
 * const alice = await generateSigningKeys('sm2'), aliceEphemeral = await generateSigningKeys('sm2')
 * const bob = await generateSigningKeys('sm2'), bobEphemeral = await generateSigningKeys('sm2')
 * const ofAlice = exchangeKeysBySM2({privateKey: alice.privateKey, ephemeralPrivateKey: aliceEphemeral.privateKey, peerPublicKey: bob.publicKey, peerEphemeralPublicKey: bobEphemeral.publicKey, initiator: true, userId: 'alice', peerUserId: 'bob'})
 * const ofBob = exchangeKeysBySM2({privateKey: bob.privateKey, ephemeralPrivateKey: bobEphemeral.privateKey, peerPublicKey: alice.publicKey, peerEphemeralPublicKey: aliceEphemeral.publicKey, initiator: false, userId: 'bob', peerUserId: 'alice'})
 * console.log(ofAlice.key.equals(ofBob.key), constantTimeEqual(ofBob.confirmation, ofAlice.peerConfirmation))
 * //true true
 * ```
 */
export function exchangeKeysBySM2(options: SM2KeyExchangeOptions): Sm2KeyExchangeResult {
    return sm2KeyExchange({
        privateKey: privateKeyOf(options.privateKey, options.passphrase),
        ephemeralPrivateKey: privateKeyOf(options.ephemeralPrivateKey, options.passphrase),
        peerPublicKey: publicKeyOf(options.peerPublicKey),
        peerEphemeralPublicKey: publicKeyOf(options.peerEphemeralPublicKey),
        initiator: options.initiator,
        userId: options.userId,
        peerUserId: options.peerUserId,
        length: options.length
    })
}
