import {type KeyObject} from 'node:crypto'
import {bytesOf, compat, curveOf, generatePair, type KeyInput, type KeyPair, privateKeyOf, publicKeyOf} from '../lib/Keys.js'

/**
 * The algorithms of the key agreement: X25519 (the default), X448, and ECDH on the curves of NIST, secp256k1 and
 * brainpool
 */
export type AgreementAlgorithm = 'x25519' | 'x448' | 'ecdh-p256' | 'ecdh-p384' | 'ecdh-p521' | 'ecdh-secp256k1' |
    'ecdh-brainpoolP256r1' | 'ecdh-brainpoolP384r1' | 'ecdh-brainpoolP512r1'

/**
 * The key types of the algorithms and their options of generation
 */
const GENERATIONS: Readonly<Record<AgreementAlgorithm, [string, object]>> = {
    'x25519': ['x25519', {}],
    'x448': ['x448', {}],
    'ecdh-p256': ['ec', {namedCurve: 'P-256'}],
    'ecdh-p384': ['ec', {namedCurve: 'P-384'}],
    'ecdh-p521': ['ec', {namedCurve: 'P-521'}],
    'ecdh-secp256k1': ['ec', {namedCurve: 'secp256k1'}],
    'ecdh-brainpoolP256r1': ['ec', {namedCurve: 'brainpoolP256r1'}],
    'ecdh-brainpoolP384r1': ['ec', {namedCurve: 'brainpoolP384r1'}],
    'ecdh-brainpoolP512r1': ['ec', {namedCurve: 'brainpoolP512r1'}]
}

/**
 * The options of {@link deriveSharedKey}
 */
export interface SharedKeyOptions {
    /**
     * The length of the key in bytes: 32 by default, 8160 at most (255 blocks of HKDF-SHA256).
     */
    length?: number
    /**
     * The salt of HKDF: a string (its UTF-8 bytes) or bytes, none by default.
     */
    salt?: string | Uint8Array
    /**
     * The info of HKDF, which binds the key to its purpose: a string (its UTF-8 bytes) or bytes, none by default.
     */
    info?: string | Uint8Array
    /**
     * The passphrase of an encrypted private key.
     */
    passphrase?: string
}

/**
 * Generate a key pair for key agreement, off the main thread, in every runtime (Node.js, Bun, Electron).
 * @param algorithm The algorithm: `'x25519'` (the default), `'x448'`, `'ecdh-p256'`, `'ecdh-p384'`, `'ecdh-p521'`,
 * `'ecdh-secp256k1'`, `'ecdh-brainpoolP256r1'`, `'ecdh-brainpoolP384r1'` or `'ecdh-brainpoolP512r1'`.
 * @param options `passphrase`: encrypts the private key (PKCS #8 with PBES2, AES-256-CBC).
 * @returns The key pair, PEM: the public key (SPKI) and the private key (PKCS #8).
 * @throws {TypeError} When the algorithm is not one of these.
 * @example
 * ```typescript
 * import {deriveSharedKey, generateAgreementKeys} from 'lakutata/security'
 *
 * const alice = await generateAgreementKeys('x25519')
 * const bob = await generateAgreementKeys('x25519')
 * const ofAlice: Buffer = deriveSharedKey(alice.privateKey, bob.publicKey, {info: 'session'})
 * const ofBob: Buffer = deriveSharedKey(bob.privateKey, alice.publicKey, {info: 'session'})
 * console.log(ofAlice.equals(ofBob))
 * //true
 * ```
 */
export function generateAgreementKeys(algorithm: AgreementAlgorithm = 'x25519', options?: { passphrase?: string }): Promise<KeyPair> {
    const generation: [string, object] | undefined = Object.hasOwn(GENERATIONS, algorithm) ? GENERATIONS[algorithm] : undefined
    if (!generation) return Promise.reject(new TypeError(`Unknown agreement algorithm: ${String(algorithm)}`))
    return generatePair(generation[0], generation[1], options?.passphrase)
}

/**
 * Derive a key shared with a peer: the secret of the agreement of the own private key and the peer's public key
 * (X25519, X448, ECDH), given to HKDF-SHA256 with the salt and the info of the options. Both sides derive the same key
 * from the same options; the secret itself is never returned. For SM2, use {@link exchangeKeysBySM2}.
 * @param privateKey The own private key: PEM, DER (PKCS #8), a JWK or a key object.
 * @param peerPublicKey The public key of the peer, of the same type and curve.
 * @param options `length` (32 by default), `salt`, `info`, `passphrase` of an encrypted private key.
 * @returns The shared key.
 * @throws {TypeError} When the keys do not agree (not of the same type or curve, a key of SM2, or of a type which
 * agrees no key).
 * @throws {RangeError} When the length is not an integer from 1 to 8160.
 * @example
 * ```typescript
 * import {deriveSharedKey, encryptByKey, generateAgreementKeys} from 'lakutata/security'
 *
 * const alice = await generateAgreementKeys()
 * const bob = await generateAgreementKeys()
 * //Each side derives the same key, which then encrypts
 * const key: Buffer = deriveSharedKey(alice.privateKey, bob.publicKey, {info: 'messages from alice to bob'})
 * console.log(encryptByKey('hello bob', key).length > 0)
 * //true
 * ```
 */
export function deriveSharedKey(privateKey: KeyInput, peerPublicKey: KeyInput, options?: SharedKeyOptions): Buffer {
    const length: unknown = options?.length ?? 32
    if (typeof length !== 'number' || !Number.isInteger(length) || length < 1 || length > 8160) throw new RangeError(`The length of a shared key must be an integer from 1 to 8160, received ${String(length)}`)
    const own: KeyObject = privateKeyOf(privateKey, options?.passphrase)
    const peer: KeyObject = publicKeyOf(peerPublicKey)
    const type = (key: KeyObject): string => key.asymmetricKeyType === 'ec' || key.asymmetricKeyType === undefined ? `ec ${curveOf(key)}` : String(key.asymmetricKeyType)
    if (type(own) !== type(peer)) throw new TypeError(`The keys do not agree: ${type(own)} and ${type(peer)}`)
    if (!['x25519', 'x448'].includes(type(own)) && !/^ec (prime256v1|secp384r1|secp521r1|secp256k1|brainpoolP(256|384|512)r1)$/.test(type(own))) throw new TypeError(`The keys of ${type(own)} agree no key here`)
    const secret: Buffer = compat().diffieHellman({privateKey: own, publicKey: peer})
    return Buffer.from(compat().hkdfSync('sha256', secret, bytesOf(options?.salt ?? '', 'salt'), bytesOf(options?.info ?? '', 'info'), length))
}
