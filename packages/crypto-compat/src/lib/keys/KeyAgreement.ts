/**
 * The key agreements of the keys the runtime lacks, as node:crypto makes them with OpenSSL: X448 (RFC 7748) and ECDH on
 * secp256k1 and the brainpool curves, for `crypto.diffieHellman()`, the ECDH objects of `crypto.createECDH()` and
 * `ECDH.convertKey()`. The checks of diffieHellman are ported from lib/internal/crypto/diffiehellman.js of Node.js
 * 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md).
 */
import {nodeError, type NodeError} from '../internal/NodeErrors.js'
import {CURVE_OPERATIONS, WEIERSTRASS, x448} from './Curves.js'
import {CURVES, type JsCurve, type KeyMaterial} from './KeyFormats.js'

/**
 * The formats of the points of ECDH: their conversion forms
 */
export type PointFormat = 'uncompressed' | 'compressed' | 'hybrid'

/**
 * The state of an ECDH object on a curve implemented here: its curve, its keys once generated or set
 */
export interface EcdhState {
    curve: JsCurve
    privateKey?: Uint8Array
    publicKey?: Uint8Array
}

/**
 * ERR_CRYPTO_INCOMPATIBLE_KEY of Node.js
 * @param name
 * @param reason
 */
function incompatibleKey(name: string, reason: string): NodeError {
    return nodeError(Error, 'ERR_CRYPTO_INCOMPATIBLE_KEY', `Incompatible ${name}: ${reason}`)
}

/**
 * The shared secret of two keys, as `crypto.diffieHellman()` gives it: X448 (56 bytes), or the x coordinate of ECDH
 * @param privateKey
 * @param publicKey A public key, or a private key (its public key)
 * @param types The asymmetricKeyType of the keys, which may be native keys of other types (an error then)
 */
export function sharedSecret(privateKey: KeyMaterial | undefined, publicKey: KeyMaterial | undefined, types: [string | undefined, string | undefined]): Buffer {
    const [privateType, publicType] = types
    if (privateType !== publicType || !['dh', 'ec', 'x448', 'x25519'].includes(privateType as string)) throw incompatibleKey('key types for Diffie-Hellman', `${privateType} and ${publicType}`)
    //The same type, one of them a native key (an EC key on another curve)
    if (!privateKey || !publicKey) throw nodeError(Error, 'ERR_OSSL_MISMATCHING_DOMAIN_PARAMETERS', 'error:1C8000CB:Provider routines::mismatching domain parameters')
    if (privateKey.kind === 'x448') {
        try {
            return Buffer.from(x448.getSharedSecret(privateKey.privateKey!, publicKey.publicKey))
        } catch {
            //A public key of a small order: OpenSSL refuses the secret of zeros
            throw nodeError(Error, 'ERR_OSSL_FAILED_DURING_DERIVATION', 'error:1C8000A4:Provider routines::failed during derivation')
        }
    }
    if (privateKey.curve !== publicKey.curve) throw nodeError(Error, 'ERR_OSSL_MISMATCHING_DOMAIN_PARAMETERS', 'error:1C8000CB:Provider routines::mismatching domain parameters')
    return ecdhX(privateKey.curve!, privateKey.privateKey!, publicKey.publicKey)
}

/**
 * The x coordinate of the shared point of ECDH
 * @param curve
 * @param privateKey
 * @param publicKey
 */
function ecdhX(curve: JsCurve, privateKey: Uint8Array, publicKey: Uint8Array): Buffer {
    return Buffer.from(WEIERSTRASS[curve].getSharedSecret(privateKey, publicKey, true).subarray(1))
}

/**
 * The format of an ECDH point (getFormat of Node.js)
 * @param format
 */
export function pointFormat(format: unknown): PointFormat {
    if (format) {
        if (format === 'compressed' || format === 'hybrid') return format
        if (format !== 'uncompressed') throw nodeError(TypeError, 'ERR_CRYPTO_ECDH_INVALID_FORMAT', `Invalid ECDH format: ${format}`)
    }
    return 'uncompressed'
}

/**
 * The uncompressed form of a point of any form (OpenSSL reads the hybrid one too), or undefined when it is not a
 * point of the curve
 * @param curve
 * @param bytes
 */
function decodePoint(curve: JsCurve, bytes: Uint8Array): Uint8Array | undefined {
    const size: number = CURVES[curve].size
    let point: Uint8Array = bytes
    if ((bytes[0] === 6 || bytes[0] === 7) && bytes.length === 1 + 2 * size) {
        //Hybrid: uncompressed, with the parity of y in its prefix
        if ((bytes[bytes.length - 1] & 1) !== (bytes[0] & 1)) return undefined
        point = Uint8Array.from([4, ...bytes.subarray(1)])
    }
    if (!CURVE_OPERATIONS.validPoint(curve, point)) return undefined
    return WEIERSTRASS[curve].Point.fromBytes(point).toBytes(false)
}

/**
 * A point in a format
 * @param uncompressed
 * @param format
 */
function encodePoint(uncompressed: Uint8Array, format: PointFormat): Buffer {
    if (format === 'uncompressed') return Buffer.from(uncompressed)
    const odd: number = uncompressed[uncompressed.length - 1] & 1
    if (format === 'hybrid') return Buffer.concat([Uint8Array.of(6 | odd), uncompressed.subarray(1)])
    return Buffer.concat([Uint8Array.of(2 | odd), uncompressed.subarray(1, 1 + (uncompressed.length - 1) / 2)])
}

/**
 * Generate the keys of an ECDH object, as `ecdh.generateKeys()` does
 * @param state
 * @param random The random bytes of the runtime
 */
export function generateEcdhKeys(state: EcdhState, random: (size: number) => Uint8Array): void {
    state.privateKey = WEIERSTRASS[state.curve].utils.randomSecretKey(random(WEIERSTRASS[state.curve].lengths.seed!))
    state.publicKey = CURVE_OPERATIONS.publicKeyOf('ec', state.privateKey, state.curve)
}

/**
 * The public key of an ECDH object, as `ecdh.getPublicKey()` gives it
 * @param state
 * @param format
 */
export function ecdhPublicKey(state: EcdhState, format: PointFormat): Buffer {
    if (!state.publicKey) throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Failed to get ECDH public key')
    return encodePoint(state.publicKey, format)
}

/**
 * The private key of an ECDH object, as `ecdh.getPrivateKey()` gives it
 * @param state
 */
export function ecdhPrivateKey(state: EcdhState): Buffer {
    if (!state.privateKey) throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Failed to get ECDH private key')
    return Buffer.from(state.privateKey)
}

/**
 * Set the private key of an ECDH object (its public key derived), as `ecdh.setPrivateKey()` does
 * @param state
 * @param key
 */
export function setEcdhPrivateKey(state: EcdhState, key: Uint8Array): void {
    const size: number = CURVES[state.curve].size
    const scalar: Uint8Array = new Uint8Array(size)
    if (key.length <= size) scalar.set(key, size - key.length)
    if (key.length > size || !CURVE_OPERATIONS.validScalar(state.curve, scalar)) throw nodeError(RangeError, 'ERR_CRYPTO_INVALID_KEYTYPE', 'Private key is not valid for specified curve.')
    state.privateKey = scalar
    state.publicKey = CURVE_OPERATIONS.publicKeyOf('ec', scalar, state.curve)
}

/**
 * Set the public key of an ECDH object, as `ecdh.setPublicKey()` does
 * @param state
 * @param key
 */
export function setEcdhPublicKey(state: EcdhState, key: Uint8Array): void {
    const point: Uint8Array | undefined = decodePoint(state.curve, key)
    if (!point) throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Failed to convert Buffer to EC_POINT')
    state.publicKey = point
}

/**
 * The shared secret of an ECDH object with the public key of the other party, as `ecdh.computeSecret()` gives it
 * @param state
 * @param key
 */
export function computeEcdhSecret(state: EcdhState, key: Uint8Array): Buffer {
    const point: Uint8Array | undefined = decodePoint(state.curve, key)
    if (!point) throw nodeError(Error, 'ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY', 'Public key is not valid for specified curve')
    //An ECDH object refuses the secret on SM2, as from Node.js 24.24 (crypto.diffieHellman() takes its EC keys)
    if (!state.privateKey || state.curve === 'SM2') throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Failed to compute ECDH key')
    return ecdhX(state.curve, state.privateKey, point)
}

/**
 * Convert a point of a curve to another format, as `ECDH.convertKey()` does
 * @param curve
 * @param key
 * @param format
 */
export function convertEcdhKey(curve: JsCurve, key: Uint8Array, format: PointFormat): Buffer {
    const point: Uint8Array | undefined = decodePoint(curve, key)
    if (!point) throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'Failed to convert Buffer to EC_POINT')
    return encodePoint(point, format)
}
