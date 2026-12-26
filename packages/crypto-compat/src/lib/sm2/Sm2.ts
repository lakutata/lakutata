/**
 * SM2 of GB/T 32918-2016 (GM/T 0003-2012), as the Chinese commercial cryptography uses it: its signatures with the
 * identifier of the signer (Part 2), its key exchange (Part 3) and its encryption (Part 4), on the recommended curve
 * (Part 5); the formats of GM/T 0009-2012 (the DER of the signatures and of the ciphertexts). node:crypto signs with an
 * empty identifier, encrypts and exchanges nothing: these functions do, in every runtime (the keys read by
 * compatCrypto()). The arithmetic is the one of the curves of @noble/curves.
 */
import {type KeyObject, type PrivateKeyInput, type PublicKeyInput, type JsonWebKeyInput} from 'node:crypto'
import {weierstrass, type WeierstrassPoint, type WeierstrassPointCons} from '../../vendor/noble-curves/abstract/weierstrass.js'
import {invert, mod} from '../../vendor/noble-curves/abstract/modular.js'
import {sm3} from '../hashes/Sm3.js'
import {DerError, integer, octetString, oidText, readOnly, sequence, sequenceOf, TAG, unsignedOf} from '../keys/Der.js'
import {nodeError} from '../internal/NodeErrors.js'
import {compatCrypto, type CompatCrypto} from '../Compat.js'

/**
 * A key of SM2 as the functions take it: a key object, PEM, DER (with its format and type), a JWK, or the options of
 * `crypto.createPrivateKey()` and `crypto.createPublicKey()`
 */
export type Sm2Key = KeyObject | string | Buffer | PrivateKeyInput | PublicKeyInput | JsonWebKeyInput

/**
 * The parameters of a curve of SM2: the prime p, a, b, the base point (Gx, Gy) and its order n (the cofactor is 1)
 */
export interface Sm2Curve {
    p: bigint
    a: bigint
    b: bigint
    n: bigint
    Gx: bigint
    Gy: bigint
}

/**
 * The recommended curve of GB/T 32918.5-2017
 */
export const SM2_CURVE: Sm2Curve = {
    p: BigInt('0xfffffffeffffffffffffffffffffffffffffffff00000000ffffffffffffffff'),
    a: BigInt('0xfffffffeffffffffffffffffffffffffffffffff00000000fffffffffffffffc'),
    b: BigInt('0x28e9fa9e9d9f5e344d5a9e4bcf6509a7f39789f515ab8f92ddbcbd414d940e93'),
    n: BigInt('0xfffffffeffffffffffffffffffffffff7203df6b21c6052b53bbf40939d54123'),
    Gx: BigInt('0x32c4ae2c1f1981195f9904466a39c9948fe30bbff2660be1715a4589334c74c7'),
    Gy: BigInt('0xbc3736a2f4f6779c59bdcee36b692153d0a9877cc62a474002df32e52139f0a0')
}

/**
 * The identifier of the signer most tools take by default (GM/T 0009-2012)
 */
const DEFAULT_ID: string = '1234567812345678'

/**
 * The object identifiers of the keys of SM2: the public keys of elliptic curves, the curve SM2
 */
const EC_PUBLIC_KEY: string = '1.2.840.10045.2.1'
const SM2_OID: string = '1.2.156.10197.1.301'

/**
 * A point of a curve
 */
type Point = WeierstrassPoint<bigint>

/**
 * The bytes of a number, of a length
 * @param value
 * @param length
 */
function bytesOf(value: bigint, length: number): Buffer {
    return Buffer.from(value.toString(16).padStart(length * 2, '0'), 'hex')
}

/**
 * A number of bytes (big-endian)
 * @param bytes
 */
function numberOf(bytes: Uint8Array): bigint {
    return bytes.length ? BigInt(`0x${Buffer.from(bytes).toString('hex')}`) : BigInt(0)
}

/**
 * SM2 on a curve: the identity Z, the signatures of a digest, the encryption, the key exchange. The random numbers are
 * given by a function (the tests give those of the examples of the standard)
 */
export class Sm2Engine {

    readonly curve: Sm2Curve
    readonly Point: WeierstrassPointCons<bigint>
    /**
     * The length of the coordinates in bytes
     */
    readonly size: number
    /**
     * w of the key exchange: ⌈⌈log2(n)⌉ / 2⌉ - 1
     */
    readonly w: bigint

    constructor(curve: Sm2Curve) {
        this.curve = curve
        this.Point = weierstrass({p: curve.p, n: curve.n, h: BigInt(1), a: curve.a, b: curve.b, Gx: curve.Gx, Gy: curve.Gy})
        this.size = Math.ceil(curve.p.toString(2).length / 8)
        this.w = BigInt(Math.ceil(curve.n.toString(2).length / 2) - 1)
    }

    /**
     * A point of its uncompressed form (04, x, y), checked on the curve
     * @param bytes
     */
    point(bytes: Uint8Array): Point {
        return this.Point.fromBytes(bytes)
    }

    /**
     * The point of coordinates, checked on the curve
     * @param x
     * @param y
     */
    pointOf(x: bigint, y: bigint): Point {
        const point: Point = this.Point.fromAffine({x: x, y: y})
        point.assertValidity()
        return point
    }

    /**
     * The coordinates of a point, of the length of the curve
     * @param point
     */
    coordinates(point: Point): [Buffer, Buffer] {
        const {x, y} = point.toAffine()
        return [bytesOf(x, this.size), bytesOf(y, this.size)]
    }

    /**
     * Z of a user (GB/T 32918.2-2016, 5.5): SM3 of the length of the identifier in bits, the identifier, a, b, the
     * base point and the public key
     * @param id
     * @param point
     */
    identity(id: Uint8Array, point: Point): Uint8Array {
        const bits: number = id.length * 8
        if (bits > 0xffff) throw nodeError(RangeError, 'ERR_OUT_OF_RANGE', 'The identifier of an SM2 user must be at most 8191 bytes')
        const entl: Buffer = Buffer.from([bits >> 8, bits & 0xff])
        return sm3(Buffer.concat([entl, id, bytesOf(this.curve.a, this.size), bytesOf(this.curve.b, this.size), bytesOf(this.curve.Gx, this.size), bytesOf(this.curve.Gy, this.size), ...this.coordinates(point)]))
    }

    /**
     * The signature (r, s) of a digest e (GB/T 32918.2-2016, 6.1)
     * @param e
     * @param d
     * @param random A number in [1, n - 1]
     */
    signDigest(e: bigint, d: bigint, random: () => bigint): [bigint, bigint] {
        const n: bigint = this.curve.n
        while (true) {
            const k: bigint = random()
            const x: bigint = this.Point.BASE.multiply(k).toAffine().x
            const r: bigint = mod(e + x, n)
            if (r === BigInt(0) || r + k === n) continue
            const s: bigint = mod(invert(BigInt(1) + d, n) * (k - r * d), n)
            if (s === BigInt(0)) continue
            return [r, s]
        }
    }

    /**
     * Whether (r, s) is the signature of a digest e by a public key (GB/T 32918.2-2016, 7.1)
     * @param e
     * @param r
     * @param s
     * @param point
     */
    verifyDigest(e: bigint, r: bigint, s: bigint, point: Point): boolean {
        const n: bigint = this.curve.n
        if (r < BigInt(1) || r >= n || s < BigInt(1) || s >= n) return false
        const t: bigint = mod(r + s, n)
        if (t === BigInt(0)) return false
        const sum: Point = this.Point.BASE.multiply(s).add(point.multiply(t))
        if (sum.is0()) return false
        return mod(e + sum.toAffine().x, n) === r
    }

    /**
     * The key derivation function (GB/T 32918.4-2016, 5.4.3): SM3 of the data and a counter from 1, the blocks joined
     * @param data
     * @param length In bytes
     */
    kdf(data: Uint8Array, length: number): Buffer {
        const blocks: Buffer[] = []
        for (let counter: number = 1, total: number = 0; total < length; counter++, total += 32) {
            const ct: Buffer = Buffer.alloc(4)
            ct.writeUInt32BE(counter)
            blocks.push(Buffer.from(sm3(Buffer.concat([data, ct]))))
        }
        return Buffer.concat(blocks).subarray(0, length)
    }

    /**
     * Encrypt a message for a public key (GB/T 32918.4-2016, 6.1): C1 (the point kG), C3 (SM3 of x2, the message, y2)
     * and C2 (the message masked by the KDF of kP)
     * @param point
     * @param message At least one byte
     * @param random A number in [1, n - 1]
     */
    encrypt(point: Point, message: Uint8Array, random: () => bigint): { c1: Point, c3: Buffer, c2: Buffer } {
        while (true) {
            const k: bigint = random()
            const c1: Point = this.Point.BASE.multiply(k)
            const [x2, y2] = this.coordinates(point.multiply(k))
            const t: Buffer = this.kdf(Buffer.concat([x2, y2]), message.length)
            //A KDF of zeros only: another k
            if (t.every((byte: number): boolean => byte === 0)) continue
            const c2: Buffer = Buffer.from(message.map((byte: number, index: number): number => byte ^ t[index]))
            return {c1: c1, c3: Buffer.from(sm3(Buffer.concat([x2, message, y2]))), c2: c2}
        }
    }

    /**
     * Decrypt a ciphertext with a private key (GB/T 32918.4-2016, 7.1): undefined when it is not one of the key
     * @param d
     * @param c1
     * @param c3
     * @param c2
     */
    decrypt(d: bigint, c1: Point, c3: Uint8Array, c2: Uint8Array): Buffer | undefined {
        const [x2, y2] = this.coordinates(c1.multiply(d))
        const t: Buffer = this.kdf(Buffer.concat([x2, y2]), c2.length)
        if (t.every((byte: number): boolean => byte === 0)) return undefined
        const message: Buffer = Buffer.from(c2.map((byte: number, index: number): number => byte ^ t[index]))
        const u: Buffer = Buffer.from(sm3(Buffer.concat([x2, message, y2])))
        return u.length === c3.length && u.equals(Buffer.from(c3)) ? message : undefined
    }

    /**
     * x̄ of the key exchange: 2^w + (x mod 2^w)
     * @param point
     */
    reduced(point: Point): bigint {
        const power: bigint = BigInt(1) << this.w
        return power + (point.toAffine().x & (power - BigInt(1)))
    }

    /**
     * The key exchange of one side (GB/T 32918.3-2016, 6.1), A the initiator: the shared key, the value of
     * confirmation this side sends (S_B, 02, of the responder; S_A, 03, of the initiator) and the one it expects
     * @param own The own keys: d, the public point, the ephemeral r and its point R, Z
     * @param peer The peer's public point, its ephemeral point, Z
     * @param initiator
     * @param length The length of the key in bytes
     */
    exchange(own: { d: bigint, point: Point, r: bigint, R: Point, z: Uint8Array }, peer: { point: Point, R: Point, z: Uint8Array }, initiator: boolean, length: number): { key: Buffer, confirmation: Buffer, peerConfirmation: Buffer } {
        const n: bigint = this.curve.n
        const t: bigint = mod(own.d + this.reduced(own.R) * own.r, n)
        const shared: Point = peer.point.add(peer.R.multiply(this.reduced(peer.R))).multiply(t)
        if (shared.is0()) throw nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'The SM2 key exchange failed: the shared point is at infinity')
        const [x, y] = this.coordinates(shared)
        const [za, zb] = initiator ? [own.z, peer.z] : [peer.z, own.z]
        const [ra, rb] = initiator ? [own.R, peer.R] : [peer.R, own.R]
        const key: Buffer = this.kdf(Buffer.concat([x, y, za, zb]), length)
        const inner: Uint8Array = sm3(Buffer.concat([x, za, zb, ...this.coordinates(ra), ...this.coordinates(rb)]))
        const tagged = (tag: number): Buffer => Buffer.from(sm3(Buffer.concat([Buffer.from([tag]), y, inner])))
        return initiator ? {key: key, confirmation: tagged(3), peerConfirmation: tagged(2)} : {key: key, confirmation: tagged(2), peerConfirmation: tagged(3)}
    }
}

/**
 * SM2 on the recommended curve, made when first used
 */
let engine: Sm2Engine | undefined

/**
 * SM2 on the recommended curve
 */
function sm2(): Sm2Engine {
    return engine ??= new Sm2Engine(SM2_CURVE)
}

/**
 * A random number in [1, n - 1]
 * @param crypto
 */
function randomScalar(crypto: CompatCrypto): () => bigint {
    const n: bigint = SM2_CURVE.n
    return (): bigint => mod(numberOf(crypto.randomBytes(48)), n - BigInt(1)) + BigInt(1)
}

/**
 * The error of a key which is not one of SM2
 */
function notSm2Key(): TypeError {
    return nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', 'The key is not a key of SM2 (an EC key on the curve SM2)')
}

/**
 * Whether the algorithm of a key is SM2: id-ecPublicKey on the curve SM2, or SM2 itself
 * @param algorithm
 */
function isSm2Algorithm(algorithm: Uint8Array): boolean {
    const [identifier, parameters] = sequenceOf({tag: TAG.SEQUENCE, content: algorithm, start: 0, end: algorithm.length}, [TAG.OID, undefined], 1)
    const name: string = oidText(identifier.content)
    return name === SM2_OID || (name === EC_PUBLIC_KEY && parameters?.tag === TAG.OID && oidText(parameters.content) === SM2_OID)
}

/**
 * The private number d and the public point of a private key of SM2
 * @param crypto
 * @param key
 */
function privateKeyOf(crypto: CompatCrypto, key: Sm2Key): { d: bigint, point: Point } {
    const object: KeyObject = isKeyObject(crypto, key) ? key : crypto.createPrivateKey(key as PrivateKeyInput)
    if (object.type !== 'private') throw nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', `Invalid key object type ${object.type}, expected private.`)
    try {
        const [, algorithm, content] = sequenceOf(readOnly(crypto.exportKey(object, {type: 'pkcs8', format: 'der'}) as Buffer, TAG.SEQUENCE), [TAG.INTEGER, TAG.SEQUENCE, TAG.OCTET_STRING])
        if (!isSm2Algorithm(algorithm.content)) throw notSm2Key()
        //ECPrivateKey (RFC 5915): its version, the number, the optional parameters [0] and public key [1]
        const [, scalar] = sequenceOf(readOnly(content.content, TAG.SEQUENCE), [TAG.INTEGER, TAG.OCTET_STRING, undefined, undefined], 2)
        const d: bigint = numberOf(scalar.content)
        return {d: d, point: sm2().Point.BASE.multiply(d)}
    } catch (error) {
        if (error instanceof DerError) throw notSm2Key()
        throw error
    }
}

/**
 * The public point of a key of SM2 (public or private), or of its uncompressed form (04, x, y)
 * @param crypto
 * @param key
 */
function publicPointOf(crypto: CompatCrypto, key: Sm2Key | Uint8Array): Point {
    if (key instanceof Uint8Array && key.length === 1 + 2 * sm2().size && key[0] === 0x04) return sm2().point(key)
    const object: KeyObject = isKeyObject(crypto, key) ? (key.type === 'private' ? crypto.createPublicKey(key) : key) : crypto.createPublicKey(key as PublicKeyInput)
    try {
        const [algorithm, bits] = sequenceOf(readOnly(crypto.exportKey(object, {type: 'spki', format: 'der'}) as Buffer, TAG.SEQUENCE), [TAG.SEQUENCE, TAG.BIT_STRING])
        if (!isSm2Algorithm(algorithm.content)) throw notSm2Key()
        return sm2().point(bits.content.subarray(1))
    } catch (error) {
        if (error instanceof DerError) throw notSm2Key()
        throw error
    }
}

/**
 * Whether a value is a key object (of the runtime or of the compatible node:crypto)
 * @param crypto
 * @param value
 */
function isKeyObject(crypto: CompatCrypto, value: unknown): value is KeyObject {
    return value instanceof crypto.KeyObject
}

/**
 * The bytes of data: a string as its UTF-8 bytes, or a view
 * @param data
 * @param name
 */
function dataOf(data: unknown, name: string): Buffer {
    if (typeof data === 'string') return Buffer.from(data, 'utf8')
    if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    throw nodeError(TypeError, 'ERR_INVALID_ARG_TYPE', `The "${name}" argument must be of type string or an instance of Buffer, TypedArray, or DataView.`)
}

/**
 * The identifier of a user: its UTF-8 bytes, 1234567812345678 by default
 * @param id
 */
function idOf(id: string | NodeJS.ArrayBufferView | undefined): Buffer {
    return dataOf(id ?? DEFAULT_ID, 'userId')
}

/**
 * The digest e of a message signed by a user: SM3 of Z and the message
 * @param data
 * @param point
 * @param id
 */
function digestOf(data: Buffer, point: Point, id: Buffer): bigint {
    return numberOf(sm3(Buffer.concat([sm2().identity(id, point), data])))
}

/**
 * The options of the signatures of SM2
 */
export interface Sm2SignatureOptions {
    /**
     * The identifier of the signer: a string (its UTF-8 bytes) or bytes, `1234567812345678` by default (GM/T 0009).
     */
    userId?: string | NodeJS.ArrayBufferView
    /**
     * The encoding of the signature: `'der'` (the default, GM/T 0009 and OpenSSL) or `'ieee-p1363'` (r and s of 32
     * bytes each). Without it, sm2Verify() takes both.
     */
    dsaEncoding?: 'der' | 'ieee-p1363'
}

/**
 * Sign data with a private key of SM2 (GB/T 32918.2-2016): SM3 of the identity of the signer (its identifier and key)
 * and the data, signed as the standard signs it. In DER, the signatures are in the format of the `pkeyutl` of OpenSSL
 * with `-pkeyopt distid:`; `crypto.sign('sm3', …)` of Node.js signs with an empty identifier instead.
 * @param data The data: a string (its UTF-8 bytes) or bytes.
 * @param privateKey A private key of SM2 (an EC key on the curve SM2, or a key of the type SM2 of OpenSSL): a key
 * object, PEM, DER or JWK, as `crypto.createPrivateKey()` takes it.
 * @param options `userId` (`1234567812345678` by default) and `dsaEncoding` (`'der'` by default).
 * @returns The signature.
 * @throws {TypeError} When the key is not a private key of SM2, or the data are not bytes or a string.
 * @example
 * ```typescript
 * import {compatCrypto} from '@lakutata/crypto-compat/compat'
 * import {sm2Sign, sm2Verify} from '@lakutata/crypto-compat'
 *
 * const {privateKey, publicKey} = compatCrypto().generateKeyPairSync('ec', {namedCurve: 'SM2'})
 * const signature: Buffer = sm2Sign('an order', privateKey, {userId: 'alice@example.com'})
 * console.log(sm2Verify('an order', signature, publicKey, {userId: 'alice@example.com'}))
 * //true
 * ```
 */
export function sm2Sign(data: string | NodeJS.ArrayBufferView, privateKey: Sm2Key, options?: Sm2SignatureOptions): Buffer {
    const crypto: CompatCrypto = compatCrypto()
    const bytes: Buffer = dataOf(data, 'data')
    const {d, point} = privateKeyOf(crypto, privateKey)
    const [r, s] = sm2().signDigest(digestOf(bytes, point, idOf(options?.userId)), d, randomScalar(crypto))
    if (options?.dsaEncoding === 'ieee-p1363') return Buffer.concat([bytesOf(r, 32), bytesOf(s, 32)])
    return Buffer.from(sequence(integer(bytesOf(r, 32)), integer(bytesOf(s, 32))))
}

/**
 * The (r, s) of a signature: DER (strict: as GM/T 0009 writes it), or 64 bytes of IEEE P1363; undefined otherwise
 * @param signature
 * @param encoding
 */
function signatureNumbers(signature: Buffer, encoding: 'der' | 'ieee-p1363' | undefined): [bigint, bigint] | undefined {
    if (encoding !== 'ieee-p1363') {
        try {
            const [r, s] = sequenceOf(readOnly(signature, TAG.SEQUENCE), [TAG.INTEGER, TAG.INTEGER])
            const numbers: [bigint, bigint] = [numberOf(unsignedOf(r.content)), numberOf(unsignedOf(s.content))]
            //The shortest form of each integer, positive
            if (Buffer.from(sequence(integer(bytesOf(numbers[0], 32)), integer(bytesOf(numbers[1], 32)))).equals(signature)) return numbers
        } catch {
            //Not DER
        }
        if (encoding === 'der') return undefined
    }
    return signature.length === 64 ? [numberOf(signature.subarray(0, 32)), numberOf(signature.subarray(32))] : undefined
}

/**
 * Check a signature of SM2 (GB/T 32918.2-2016) of data by a public key: false for a signature of other data, of
 * another key or identifier, or for bytes which are not a signature.
 * @param data The data: a string (its UTF-8 bytes) or bytes.
 * @param signature The signature: DER, or IEEE P1363 (64 bytes); `options.dsaEncoding` takes one only.
 * @param publicKey A key of SM2 (public, or private), as `crypto.createPublicKey()` takes it.
 * @param options `userId` (`1234567812345678` by default) and `dsaEncoding`.
 * @returns Whether the signature is valid.
 * @throws {TypeError} When the key is not a key of SM2, or the data or the signature are not bytes.
 * @example
 * ```typescript
 * import {compatCrypto} from '@lakutata/crypto-compat/compat'
 * import {sm2Sign, sm2Verify} from '@lakutata/crypto-compat'
 *
 * const {privateKey, publicKey} = compatCrypto().generateKeyPairSync('ec', {namedCurve: 'SM2'})
 * const signature: Buffer = sm2Sign('an order', privateKey)
 * console.log(sm2Verify('another order', signature, publicKey))
 * //false
 * ```
 */
export function sm2Verify(data: string | NodeJS.ArrayBufferView, signature: NodeJS.ArrayBufferView, publicKey: Sm2Key, options?: Sm2SignatureOptions): boolean {
    const crypto: CompatCrypto = compatCrypto()
    const bytes: Buffer = dataOf(data, 'data')
    if (!ArrayBuffer.isView(signature)) throw nodeError(TypeError, 'ERR_INVALID_ARG_TYPE', 'The "signature" argument must be an instance of Buffer, TypedArray, or DataView.')
    const point: Point = publicPointOf(crypto, publicKey)
    const numbers: [bigint, bigint] | undefined = signatureNumbers(dataOf(signature, 'signature'), options?.dsaEncoding)
    return !!numbers && sm2().verifyDigest(digestOf(bytes, point, idOf(options?.userId)), numbers[0], numbers[1], point)
}

/**
 * The options of the encryption of SM2
 */
export interface Sm2EncryptionOptions {
    /**
     * The format of the ciphertext: `'der'` (the default: the SM2Cipher of GM/T 0009, as OpenSSL writes it),
     * `'c1c3c2'` (the bytes of GB/T 32918.4-2016) or `'c1c2c3'` (the order of GM/T 0003-2012).
     */
    format?: 'der' | 'c1c3c2' | 'c1c2c3'
    /**
     * Whether C1 of the raw formats starts with 04, the byte of an uncompressed point: true by default; false for the
     * libraries which leave it out.
     */
    pointPrefix?: boolean
}

/**
 * The format and the prefix of the options, checked
 * @param options
 */
function formatOf(options: Sm2EncryptionOptions | undefined): { format: 'der' | 'c1c3c2' | 'c1c2c3', prefix: boolean } {
    const format: unknown = options?.format ?? 'der'
    if (format !== 'der' && format !== 'c1c3c2' && format !== 'c1c2c3') throw nodeError(TypeError, 'ERR_INVALID_ARG_VALUE', `The property 'options.format' must be one of: 'der', 'c1c3c2', 'c1c2c3'. Received ${String(format)}`)
    return {format: format, prefix: options?.pointPrefix !== false}
}

/**
 * Encrypt data for a public key of SM2 (GB/T 32918.4-2016): a random point C1, the hash C3 and the data masked C2.
 * In DER, the ciphertext is in the format of the `pkeyutl -encrypt` of OpenSSL.
 * @param data The data: a string (its UTF-8 bytes) or bytes, one byte at least.
 * @param publicKey A key of SM2 (public, or private), as `crypto.createPublicKey()` takes it.
 * @param options `format` (`'der'` by default, `'c1c3c2'`, `'c1c2c3'`) and `pointPrefix` (true by default).
 * @returns The ciphertext: 97 to 107 bytes more than the data in DER, 97 (96 without the prefix) in the raw formats.
 * @throws {TypeError} When the key is not a key of SM2, or the data are not bytes or a string.
 * @throws {RangeError} When the data are empty.
 * @example
 * ```typescript
 * import {compatCrypto} from '@lakutata/crypto-compat/compat'
 * import {sm2Decrypt, sm2Encrypt} from '@lakutata/crypto-compat'
 *
 * const {privateKey, publicKey} = compatCrypto().generateKeyPairSync('ec', {namedCurve: 'SM2'})
 * const ciphertext: Buffer = sm2Encrypt('a secret', publicKey)
 * console.log(sm2Decrypt(ciphertext, privateKey).toString())
 * //a secret
 * ```
 */
export function sm2Encrypt(data: string | NodeJS.ArrayBufferView, publicKey: Sm2Key, options?: Sm2EncryptionOptions): Buffer {
    const crypto: CompatCrypto = compatCrypto()
    const {format, prefix} = formatOf(options)
    const bytes: Buffer = dataOf(data, 'data')
    if (!bytes.length) throw nodeError(RangeError, 'ERR_OUT_OF_RANGE', 'SM2 encrypts one byte of data at least')
    const {c1, c3, c2} = sm2().encrypt(publicPointOf(crypto, publicKey), bytes, randomScalar(crypto))
    const [x1, y1] = sm2().coordinates(c1)
    if (format === 'der') return Buffer.from(sequence(integer(x1), integer(y1), octetString(c3), octetString(c2)))
    const point: Buffer = Buffer.concat([prefix ? Buffer.from([0x04]) : Buffer.alloc(0), x1, y1])
    return format === 'c1c3c2' ? Buffer.concat([point, c3, c2]) : Buffer.concat([point, c2, c3])
}

/**
 * Decrypt a ciphertext of SM2 (GB/T 32918.4-2016) with a private key.
 * @param ciphertext The ciphertext, in the format of the options.
 * @param privateKey The private key of SM2 it was encrypted for, as `crypto.createPrivateKey()` takes it.
 * @param options `format` (`'der'` by default, `'c1c3c2'`, `'c1c2c3'`) and `pointPrefix` (true by default), as the
 * ciphertext was written.
 * @returns The data.
 * @throws {Error} With the code `ERR_CRYPTO_OPERATION_FAILED` when the ciphertext is not one of the key (another key,
 * changed, cut short, of another format).
 * @throws {TypeError} When the key is not a private key of SM2.
 * @example
 * ```typescript
 * import {compatCrypto} from '@lakutata/crypto-compat/compat'
 * import {sm2Decrypt, sm2Encrypt} from '@lakutata/crypto-compat'
 *
 * const {privateKey, publicKey} = compatCrypto().generateKeyPairSync('ec', {namedCurve: 'SM2'})
 * const raw: Buffer = sm2Encrypt('a secret', publicKey, {format: 'c1c3c2'})
 * console.log(sm2Decrypt(raw, privateKey, {format: 'c1c3c2'}).toString())
 * //a secret
 * ```
 */
export function sm2Decrypt(ciphertext: NodeJS.ArrayBufferView, privateKey: Sm2Key, options?: Sm2EncryptionOptions): Buffer {
    const crypto: CompatCrypto = compatCrypto()
    const {format, prefix} = formatOf(options)
    const bytes: Buffer = dataOf(ciphertext, 'ciphertext')
    const {d} = privateKeyOf(crypto, privateKey)
    const size: number = sm2().size
    const failed = (): Error => nodeError(Error, 'ERR_CRYPTO_OPERATION_FAILED', 'SM2 decryption failed')
    let parts: { c1: Point, c3: Uint8Array, c2: Uint8Array }
    try {
        if (format === 'der') {
            const [x, y, c3, c2] = sequenceOf(readOnly(bytes, TAG.SEQUENCE), [TAG.INTEGER, TAG.INTEGER, TAG.OCTET_STRING, TAG.OCTET_STRING])
            parts = {c1: sm2().pointOf(numberOf(unsignedOf(x.content)), numberOf(unsignedOf(y.content))), c3: c3.content, c2: c2.content}
        } else {
            const pointLength: number = (prefix ? 1 : 0) + 2 * size
            if (bytes.length <= pointLength + 32 || (prefix && bytes[0] !== 0x04)) throw failed()
            const c1: Point = sm2().point(Buffer.concat([Buffer.from([0x04]), bytes.subarray(prefix ? 1 : 0, pointLength)]))
            const rest: Buffer = bytes.subarray(pointLength)
            parts = format === 'c1c3c2' ? {c1: c1, c3: rest.subarray(0, 32), c2: rest.subarray(32)} : {c1: c1, c3: rest.subarray(rest.length - 32), c2: rest.subarray(0, rest.length - 32)}
        }
    } catch {
        throw failed()
    }
    if (!parts.c2.length || parts.c3.length !== 32) throw failed()
    const message: Buffer | undefined = sm2().decrypt(d, parts.c1, parts.c3, parts.c2)
    if (!message) throw failed()
    return message
}

/**
 * The options of a key exchange of SM2: the keys of this side and of the peer, the identifiers, the role, the length
 */
export interface Sm2KeyExchangeOptions {
    /**
     * The private key of SM2 of this side.
     */
    privateKey: Sm2Key
    /**
     * The ephemeral private key of SM2 of this side, generated for this exchange.
     */
    ephemeralPrivateKey: Sm2Key
    /**
     * The public key of SM2 of the peer.
     */
    peerPublicKey: Sm2Key | Uint8Array
    /**
     * The ephemeral public key of the peer: a key, or its point (65 bytes: 04, x, y).
     */
    peerEphemeralPublicKey: Sm2Key | Uint8Array
    /**
     * Whether this side starts the exchange (A of the standard); the peer is then the responder (B).
     */
    initiator: boolean
    /**
     * The identifier of this side, `1234567812345678` by default.
     */
    userId?: string | NodeJS.ArrayBufferView
    /**
     * The identifier of the peer, `1234567812345678` by default.
     */
    peerUserId?: string | NodeJS.ArrayBufferView
    /**
     * The length of the shared key in bytes, 16 by default (the key of SM4).
     */
    length?: number
}

/**
 * The result of a key exchange of SM2
 */
export interface Sm2KeyExchangeResult {
    /**
     * The shared key, the same on both sides.
     */
    key: Buffer
    /**
     * The value of confirmation this side sends to the peer (S_B of the responder, S_A of the initiator).
     */
    confirmation: Buffer
    /**
     * The value of confirmation this side expects from the peer: compare them in constant time before using the key.
     */
    peerConfirmation: Buffer
}

/**
 * The key exchange of SM2 (GB/T 32918.3-2016) on one side: from its keys and its ephemeral key, the public key and the
 * ephemeral public key of the peer and both identifiers, the shared key and the optional values of confirmation. Each
 * side generates an ephemeral key pair of SM2 for the exchange and sends its public key (or its point) to the other.
 * @param options The keys, the identifiers, `initiator` and `length`.
 * @returns The shared key, the confirmation to send, and the one to expect.
 * @throws {TypeError} When a key is not a key of SM2.
 * @throws {RangeError} When the length is not an integer from 1 to 1024.
 * @example
 * ```typescript
 * import {timingSafeEqual} from 'node:crypto'
 * import {compatCrypto} from '@lakutata/crypto-compat/compat'
 * import {sm2KeyExchange} from '@lakutata/crypto-compat'
 *
 * const pair = () => compatCrypto().generateKeyPairSync('ec', {namedCurve: 'SM2'})
 * const alice = pair(), aliceEphemeral = pair(), bob = pair(), bobEphemeral = pair()
 * const ofAlice = sm2KeyExchange({privateKey: alice.privateKey, ephemeralPrivateKey: aliceEphemeral.privateKey, peerPublicKey: bob.publicKey, peerEphemeralPublicKey: bobEphemeral.publicKey, initiator: true, userId: 'alice', peerUserId: 'bob'})
 * const ofBob = sm2KeyExchange({privateKey: bob.privateKey, ephemeralPrivateKey: bobEphemeral.privateKey, peerPublicKey: alice.publicKey, peerEphemeralPublicKey: aliceEphemeral.publicKey, initiator: false, userId: 'bob', peerUserId: 'alice'})
 * console.log(ofAlice.key.equals(ofBob.key), timingSafeEqual(ofBob.confirmation, ofAlice.peerConfirmation))
 * //true true
 * ```
 */
export function sm2KeyExchange(options: Sm2KeyExchangeOptions): Sm2KeyExchangeResult {
    const crypto: CompatCrypto = compatCrypto()
    const length: unknown = options.length ?? 16
    if (typeof length !== 'number' || !Number.isInteger(length) || length < 1 || length > 1024) throw nodeError(RangeError, 'ERR_OUT_OF_RANGE', `The value of "options.length" is out of range. It must be >= 1 && <= 1024. Received ${String(length)}`)
    const own = privateKeyOf(crypto, options.privateKey)
    const ephemeral = privateKeyOf(crypto, options.ephemeralPrivateKey)
    const peerPoint: Point = publicPointOf(crypto, options.peerPublicKey)
    const peerR: Point = publicPointOf(crypto, options.peerEphemeralPublicKey)
    return sm2().exchange(
        {d: own.d, point: own.point, r: ephemeral.d, R: ephemeral.point, z: sm2().identity(idOf(options.userId), own.point)},
        {point: peerPoint, R: peerR, z: sm2().identity(idOf(options.peerUserId), peerPoint)},
        options.initiator === true,
        length
    )
}
