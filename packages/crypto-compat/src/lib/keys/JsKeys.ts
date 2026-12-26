/**
 * The keys of the types the runtime lacks (Ed448, X448, EC on secp256k1 and the brainpool curves, RSA-PSS), read, written and
 * compared as node:crypto does: the reading of the inputs is ported from prepareAsymmetricKey and
 * getKeyObjectHandleFromJwk, the export from PublicKeyObject and PrivateKeyObject, of lib/internal/crypto/keys.js of
 * Node.js 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md), the bytes from OpenSSL's encodings (KeyFormats)
 */
import {invalidArgType, invalidArgValue, nodeError, type NodeError} from '../internal/NodeErrors.js'
import {CURVE_OPERATIONS, WEIERSTRASS} from './Curves.js'
import {certificateSpki, CURVES, type JsCurve, type KeyMaterial, pkcs8Algorithm, readPkcs8, readSec1, readSpki, rsaNumbers, sec1Curve, spkiAlgorithm, writePkcs8, writeSec1, writeSpki} from './KeyFormats.js'
import {decryptLegacy, decryptPkcs8, encryptLegacy, encryptPkcs8, isPbes2, type KeyEncryptionNatives, legacyCipherName, legacyEncryption, missingDerPassphrase, missingPassphrase, pbes2CipherName, privateKeyInfoError} from './KeyEncryption.js'
import {bytesOfInput, incompatibleKeyOptions, isStringOrBuffer, type KeyEncoding, parseKeyEncoding, parsePrivateKeyEncoding, parsePublicKeyEncoding} from './KeyEncodings.js'
import {type PemBlock, readPem, writePem} from './Pem.js'
import {readOnly, TAG} from './Der.js'

/**
 * Where a key is used: created (createPrivateKey, createPublicKey) or consumed (sign, verify…), as in Node.js
 */
export type KeyContext = 'createPrivate' | 'createPublic' | 'consumePrivate' | 'consumePublic'

/**
 * The key objects of the JavaScript keys: whether a value is one, and its material
 */
export type KeyLookup = (value: unknown) => KeyMaterial | undefined

/**
 * Whether a value is a key object of the runtime (a native KeyObject or CryptoKey)
 */
export type NativeKeyCheck = (value: unknown) => boolean

/**
 * The type of key the runtime has for a type implemented here: none for a key of OpenSSL's type SM2, which Node.js
 * does not name
 * @param material
 */
export function asymmetricKeyType(material: KeyMaterial): string | undefined {
    return material.sm2 ? undefined : material.kind
}

/**
 * ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE of Node.js
 * @param type
 * @param expected
 */
function invalidKeyObjectType(type: string, expected: string): NodeError {
    return nodeError(TypeError, 'ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE', `Invalid key object type ${type}, expected ${expected}.`)
}

/**
 * ERR_CRYPTO_INVALID_JWK of Node.js
 * @param message
 */
function invalidJwk(message: string = 'Invalid JWK data'): NodeError {
    return nodeError(TypeError, 'ERR_CRYPTO_INVALID_JWK', message)
}

/**
 * The types an input of a key may have, in the errors (getKeyTypes of Node.js)
 * @param allowKeyObject
 */
function keyTypes(allowKeyObject: boolean): string {
    const types: string[] = ['ArrayBuffer', 'Buffer', 'TypedArray', 'DataView', 'string']
    if (allowKeyObject) types.push('KeyObject', 'CryptoKey')
    const names: string[] = types.filter((name: string): boolean => name !== 'string')
    return `of type string or an instance of ${names.slice(0, -1).join(', ')}, or ${names[names.length - 1]}`
}

/**
 * The public key of a private key
 * @param material
 */
export function publicMaterial(material: KeyMaterial): KeyMaterial {
    if (material.type === 'public') return material
    const publicKey: KeyMaterial = {kind: material.kind, type: 'public', curve: material.curve, publicKey: material.publicKey, pss: material.pss}
    if (material.sm2) publicKey.sm2 = true
    return publicKey
}

/**
 * The material of a key object of a type implemented here, checked as getKeyObjectHandle of Node.js
 * @param key The key object (its class named in the errors, the one of the runtime's keys)
 * @param material
 * @param context
 */
function keyObjectMaterial(key: unknown, material: KeyMaterial, context: KeyContext): KeyMaterial {
    if (context === 'createPrivate') throw invalidArgType('key', keyTypes(false), key)
    if (material.type !== 'private' && (context === 'consumePrivate' || context === 'createPublic')) throw invalidKeyObjectType(material.type, 'private')
    return context === 'createPublic' ? publicMaterial(material) : material
}

/**
 * The key of a JWK of a type implemented here (Ed448, X448, EC on secp256k1; the error of Node.js for EC on another
 * curve than its own), or undefined for another one, which the
 * runtime reads
 * @param jwk
 * @param isPublic
 */
function jwkMaterial(jwk: Record<string, unknown>, isPublic: boolean): KeyMaterial | undefined {
    if (jwk.kty === 'OKP' && (jwk.crv === 'Ed448' || jwk.crv === 'X448')) {
        if (typeof jwk.x !== 'string') throw invalidArgType('key.x', 'of type string', jwk.x)
        if (!isPublic && typeof jwk.d !== 'string') throw invalidArgType('key.d', 'of type string', jwk.d)
        const kind: 'ed448' | 'x448' = jwk.crv === 'Ed448' ? 'ed448' : 'x448'
        //As Node.js does: the public key from x, the private key from d alone
        const data: Uint8Array = new Uint8Array(Buffer.from((isPublic ? jwk.x : jwk.d) as string, 'base64'))
        if (data.length !== (kind === 'ed448' ? 57 : 56)) throw invalidJwk()
        if (isPublic) return {kind: kind, type: 'public', publicKey: data}
        return {kind: kind, type: 'private', privateKey: data, publicKey: CURVE_OPERATIONS.publicKeyOf(kind, data)}
    }
    //The curves of Node.js (validateOneOf of getKeyObjectHandleFromJwk), the others refused before their coordinates
    if (jwk.kty === 'EC' && typeof jwk.crv === 'string' && !['P-256', 'secp256k1', 'P-384', 'P-521'].includes(jwk.crv)) throw invalidArgValue('key.crv', jwk.crv, 'must be one of: \'P-256\', \'secp256k1\', \'P-384\', \'P-521\'')
    if (jwk.kty === 'EC' && jwk.crv === 'secp256k1') {
        if (typeof jwk.x !== 'string') throw invalidArgType('key.x', 'of type string', jwk.x)
        if (typeof jwk.y !== 'string') throw invalidArgType('key.y', 'of type string', jwk.y)
        if (!isPublic && typeof jwk.d !== 'string') throw invalidArgType('key.d', 'of type string', jwk.d)
        const size: number = CURVES.secp256k1.size
        const coordinate = (value: string): Uint8Array => {
            const bytes: Buffer = Buffer.from(value, 'base64url')
            if (bytes.length > size) throw invalidJwk('Invalid JWK EC key')
            return new Uint8Array(Buffer.concat([Buffer.alloc(size - bytes.length), bytes]))
        }
        const point: Uint8Array = Uint8Array.from([4, ...coordinate(jwk.x), ...coordinate(jwk.y)])
        if (!CURVE_OPERATIONS.validPoint('secp256k1', point)) throw invalidJwk('Invalid JWK EC key')
        if (isPublic) return {kind: 'ec', type: 'public', curve: 'secp256k1', publicKey: point}
        const scalar: Uint8Array = coordinate(jwk.d as string)
        if (!CURVE_OPERATIONS.validScalar('secp256k1', scalar)) throw invalidJwk('Invalid JWK EC key')
        const derived: Uint8Array = CURVE_OPERATIONS.publicKeyOf('ec', scalar, 'secp256k1')
        if (Buffer.compare(Buffer.from(derived), Buffer.from(point))) throw invalidJwk('Invalid JWK EC key')
        return {kind: 'ec', type: 'private', curve: 'secp256k1', privateKey: scalar, publicKey: point}
    }
    return undefined
}

/**
 * The key of DER bytes of a type implemented here, or undefined for another one or bytes which are not a key (the
 * runtime reads them, and gives its error)
 * @param der
 * @param type
 * @param isPrivate Whether a private key is created
 * @param natives
 * @param passphrase
 */
/**
 * The decryptions of a call of node:crypto, whose input is read here, then by the runtime: each one done once
 */
export type Decryptions = Map<string, Uint8Array>

/**
 * A decryption done once in a call (see Decryptions)
 * @param decryptions
 * @param parts What is decrypted: its bytes, its cipher, its passphrase
 * @param decrypt
 */
function decryptedOnce(decryptions: Decryptions | undefined, parts: (Uint8Array | string)[], decrypt: () => Uint8Array): Uint8Array {
    const key: string = parts.map((part: Uint8Array | string): string => typeof part === 'string' ? part : Buffer.from(part).toString('hex')).join(' ')
    const known: Uint8Array | undefined = decryptions?.get(key)
    if (known) return known
    const plain: Uint8Array = decrypt()
    decryptions?.set(key, plain)
    return plain
}

function derMaterial(der: Uint8Array, type: string | undefined, isPrivate: boolean, natives: KeyEncryptionNatives, passphrase: Uint8Array | undefined, fromPem: boolean = false, decryptions?: Decryptions): KeyMaterial | undefined {
    //A public key where a private one is needed is read too: the caller gives the error of OpenSSL
    if (type === 'spki') return spkiAlgorithm(der) ? readSpki(der, CURVE_OPERATIONS) : undefined
    if (type === 'sec1') return sec1Curve(der) ? readSec1(der, CURVE_OPERATIONS) : undefined
    if (type === 'pkcs8') {
        if (pkcs8Algorithm(der)) return readPkcs8(der, CURVE_OPERATIONS)
        //An encrypted one, decrypted to see its type: the errors of OpenSSL for no passphrase or a wrong one, whatever
        //its type
        if (isPbes2(der, natives)) {
            if (!passphrase) throw fromPem ? missingPassphrase() : missingDerPassphrase()
            const decrypted: Uint8Array = decryptedOnce(decryptions, ['pkcs8', der, passphrase], (): Uint8Array => decryptPkcs8(natives, der, passphrase))
            if (pkcs8Algorithm(decrypted)) return readPkcs8(decrypted, CURVE_OPERATIONS)
        }
    }
    return undefined
}

/**
 * The key of a PEM block of a type implemented here, or undefined
 * @param block
 * @param isPrivate
 * @param natives
 * @param passphrase
 */
function pemMaterial(block: PemBlock, isPrivate: boolean, natives: KeyEncryptionNatives, passphrase: Uint8Array | undefined, decryptions?: Decryptions): KeyMaterial | undefined {
    if (block.label === 'PUBLIC KEY') return derMaterial(block.body, 'spki', isPrivate, natives, passphrase)
    //The public key of a certificate
    if (block.label === 'CERTIFICATE') {
        const spki: Uint8Array | undefined = isPrivate ? undefined : certificateSpki(block.body)
        return spki ? derMaterial(spki, 'spki', isPrivate, natives, passphrase) : undefined
    }
    if (block.label === 'PRIVATE KEY' || block.label === 'ENCRYPTED PRIVATE KEY') return derMaterial(block.body, 'pkcs8', isPrivate, natives, passphrase, true, decryptions)
    if (block.label === 'EC PRIVATE KEY') {
        let encryption: { cipher: string, keyLength: number, iv: Uint8Array } | undefined
        try {
            encryption = legacyEncryption(block.headers, natives)
        } catch {
            return undefined
        }
        if (!encryption) return derMaterial(block.body, 'sec1', isPrivate, natives, passphrase)
        if (!passphrase) throw missingPassphrase()
        const decrypted: Uint8Array = decryptedOnce(decryptions, ['legacy', block.body, encryption.cipher, encryption.iv, passphrase], (): Uint8Array => decryptLegacy(natives, block.body, encryption!, passphrase))
        return sec1Curve(decrypted) ? readSec1(decrypted, CURVE_OPERATIONS) : undefined
    }
    return undefined
}

/**
 * The key of an input of node:crypto (createPrivateKey, createPublicKey, sign, verify, diffieHellman…) when it is of
 * a type implemented here, undefined when the runtime reads it: a key object, PEM, DER with its type, a JWK, the
 * options of these (`{key, format, type, passphrase, encoding}`). The options are checked as Node.js checks them, so a
 * key of a type implemented here gets the errors of Node.js; bytes which are not such a key are left to the runtime,
 * with its errors.
 * @param input
 * @param context
 * @param natives
 * @param lookup
 * @param isNativeKey
 * @param decryptions The decryptions of the call, shared with decryptedInput
 */
export function materialOf(input: unknown, context: KeyContext, natives: KeyEncryptionNatives, lookup: KeyLookup, isNativeKey: NativeKeyCheck, decryptions?: Decryptions): KeyMaterial | undefined {
    const isPrivate: boolean = context === 'createPrivate' || context === 'consumePrivate'
    const own: KeyMaterial | undefined = lookup(input)
    if (own) return keyObjectMaterial(input, own, context)
    if (isNativeKey(input)) return undefined
    const derive = (material: KeyMaterial | undefined): KeyMaterial | undefined => {
        if (!material) return undefined
        //A public key where a private one is needed: the error of OpenSSL's decoders
        if (isPrivate && material.type === 'public') throw nodeError(Error, 'ERR_OSSL_UNSUPPORTED', 'error:1E08010C:DECODER routines::unsupported')
        return context === 'createPublic' ? publicMaterial(material) : material
    }
    if (isStringOrBuffer(input)) {
        const block: PemBlock | undefined = readPem(Buffer.from(bytesOfInput(input)).toString('latin1'))
        return block ? derive(pemMaterial(block, isPrivate, natives, undefined, decryptions)) : undefined
    }
    if (input === null || typeof input !== 'object') return undefined
    const options: Record<string, unknown> = input as Record<string, unknown>
    const inner: KeyMaterial | undefined = lookup(options.key)
    if (inner) return keyObjectMaterial(options.key, inner, context)
    if (isNativeKey(options.key)) return undefined
    if (options.format === 'jwk') {
        if (options.key === null || typeof options.key !== 'object') return undefined
        return jwkMaterial(options.key as Record<string, unknown>, !isPrivate)
    }
    if (!isStringOrBuffer(options.key)) return undefined
    let encoding: KeyEncoding
    try {
        encoding = parseKeyEncoding(options, undefined, isPrivate ? false : undefined)
    } catch {
        //Options Node.js refuses: the runtime gives the same error
        return undefined
    }
    const data: Uint8Array = bytesOfInput(options.key, typeof options.encoding === 'string' ? options.encoding : undefined)
    if (encoding.format === 'der') return derive(derMaterial(data, encoding.type, isPrivate, natives, encoding.passphrase, false, decryptions))
    const block: PemBlock | undefined = readPem(Buffer.from(data).toString('latin1'))
    return block ? derive(pemMaterial(block, isPrivate, natives, encoding.passphrase, decryptions)) : undefined
}

/**
 * The input the runtime reads in place of a key of its own types encrypted with a cipher it lacks (SM4 in Bun): the
 * key decrypted here, as DER of its type, in the options of the input with their other members (padding, oaepHash…);
 * undefined for any other input, which the runtime reads itself. The errors of OpenSSL and Node.js for no passphrase,
 * a wrong one, or bytes which are no key once decrypted.
 * @param input
 * @param natives
 * @param lacksCipher Whether the runtime lacks a cipher of the keys
 * @param decryptions The decryptions of the call, shared with materialOf
 */
export function decryptedInput(input: unknown, natives: KeyEncryptionNatives, lacksCipher: (name: string, form: 'pkcs8' | 'legacy') => boolean, decryptions?: Decryptions): Record<string, unknown> | undefined {
    let options: Record<string, unknown> = {}
    let data: Uint8Array
    let encoding: KeyEncoding = {format: 'pem'}
    if (isStringOrBuffer(input)) {
        data = bytesOfInput(input)
    } else {
        if (input === null || typeof input !== 'object') return undefined
        options = input as Record<string, unknown>
        if (options.format === 'jwk' || !isStringOrBuffer(options.key)) return undefined
        try {
            encoding = parseKeyEncoding(options, undefined, undefined)
        } catch {
            return undefined
        }
        data = bytesOfInput(options.key, typeof options.encoding === 'string' ? options.encoding : undefined)
    }
    const decrypted = (der: Uint8Array, type: string): Record<string, unknown> => ({...options, key: Buffer.from(der), format: 'der', type: type, passphrase: undefined, encoding: undefined})
    const pkcs8 = (der: Uint8Array, fromPem: boolean): Record<string, unknown> | undefined => {
        if (!isPbes2(der, natives) || !lacksCipher(pbes2CipherName(der, natives), 'pkcs8')) return undefined
        if (!encoding.passphrase) throw fromPem ? missingPassphrase() : missingDerPassphrase()
        const passphrase: Uint8Array = encoding.passphrase
        const plain: Uint8Array = decryptedOnce(decryptions, ['pkcs8', der, passphrase], (): Uint8Array => decryptPkcs8(natives, der, passphrase))
        //Bytes which are no PrivateKeyInfo: the error of d2i for DER, of OpenSSL's decoders for PEM
        const error: Error | undefined = privateKeyInfoError(plain)
        if (error) throw fromPem ? nodeError(Error, 'ERR_OSSL_UNSUPPORTED', 'error:1E08010C:DECODER routines::unsupported') : error
        return decrypted(plain, 'pkcs8')
    }
    if (encoding.format === 'der') return encoding.type === 'pkcs8' ? pkcs8(data, false) : undefined
    const block: PemBlock | undefined = readPem(Buffer.from(data).toString('latin1'))
    if (!block) return undefined
    if (block.label === 'ENCRYPTED PRIVATE KEY') return pkcs8(block.body, true)
    const name: string | undefined = legacyCipherName(block.headers)
    const type: string | undefined = ({'RSA PRIVATE KEY': 'pkcs1', 'EC PRIVATE KEY': 'sec1', 'PRIVATE KEY': 'pkcs8'} as Record<string, string>)[block.label]
    if (!name || !type || !lacksCipher(name, 'legacy')) return undefined
    let encryption: { cipher: string, keyLength: number, iv: Uint8Array }
    try {
        encryption = legacyEncryption(block.headers, natives)!
    } catch {
        return undefined
    }
    if (!encoding.passphrase) throw missingPassphrase()
    const passphrase: Uint8Array = encoding.passphrase
    const plain: Uint8Array = decryptedOnce(decryptions, ['legacy', block.body, encryption.cipher, encryption.iv, passphrase], (): Uint8Array => decryptLegacy(natives, block.body, encryption, passphrase))
    //Bytes which are no DER: the error of OpenSSL's decoders
    try {
        readOnly(plain, TAG.SEQUENCE)
    } catch {
        throw nodeError(Error, 'ERR_OSSL_UNSUPPORTED', 'error:1E08010C:DECODER routines::unsupported')
    }
    return decrypted(plain, type)
}

/**
 * The JWK of a key, with the members in the order of Node.js
 * @param material
 */
function exportJwk(material: KeyMaterial): Record<string, string> {
    const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url')
    if (material.kind === 'ed448' || material.kind === 'x448') {
        const crv: string = material.kind === 'ed448' ? 'Ed448' : 'X448'
        //kty first (Node.js 24.24), as the OKP keys of the runtime
        return material.type === 'private' ? {kty: 'OKP', crv: crv, x: base64url(material.publicKey), d: base64url(material.privateKey!)} : {kty: 'OKP', crv: crv, x: base64url(material.publicKey)}
    }
    if (material.kind === 'ec' && !material.sm2) {
        if (material.curve !== 'secp256k1') throw nodeError(Error, 'ERR_CRYPTO_JWK_UNSUPPORTED_CURVE', `Unsupported JWK EC curve: ${material.curve}.`)
        const point: Uint8Array = uncompressed(material)
        const size: number = CURVES.secp256k1.size
        const jwk: Record<string, string> = {kty: 'EC', x: base64url(point.subarray(1, 1 + size)), y: base64url(point.subarray(1 + size)), crv: 'secp256k1'}
        if (material.type === 'private') jwk.d = base64url(material.privateKey!)
        return jwk
    }
    throw nodeError(Error, 'ERR_CRYPTO_JWK_UNSUPPORTED_KEY_TYPE', 'Unsupported JWK Key Type.')
}

/**
 * The uncompressed point of an EC key
 * @param material
 */
export function uncompressed(material: KeyMaterial): Uint8Array {
    if (material.publicKey[0] === 4) return material.publicKey
    return WEIERSTRASS[material.curve as JsCurve].Point.fromBytes(material.publicKey).toBytes(false)
}

/**
 * Export a key as `keyObject.export()` of Node.js does
 * @param material
 * @param options
 * @param natives
 */
export function exportKey(material: KeyMaterial, options: unknown, natives: KeyEncryptionNatives): string | Buffer | Record<string, string> {
    const given: Record<string, unknown> | undefined = options && typeof options === 'object' ? options as Record<string, unknown> : undefined
    if (given && given.format === 'jwk') {
        if (material.type === 'private' && given.passphrase !== undefined) throw incompatibleKeyOptions('jwk', 'does not support encryption')
        return exportJwk(material)
    }
    const keyType: string | undefined = asymmetricKeyType(material)
    const unencodable: boolean = !!material.pss?.unencodable
    if (material.type === 'public') {
        const encoding: KeyEncoding = parsePublicKeyEncoding(options, keyType)
        //The PKCS #1 encoder of OpenSSL, given a key of its type SM2
        if (encoding.type === 'pkcs1' && material.sm2) throw nodeError(Error, 'ERR_OSSL_EVP_EXPECTING_AN_RSA_KEY', 'error:0300007F:digital envelope routines::expecting an rsa key')
        if (unencodable) throw new Error('Failed to encode public key')
        const der: Uint8Array = writeSpki(material)
        return encoding.format === 'pem' ? writePem('PUBLIC KEY', der) : Buffer.from(der)
    }
    const encoding: KeyEncoding = parsePrivateKeyEncoding(options, keyType)
    //OpenSSL has no SEC 1 nor PKCS #1 encoder of its type SM2 (Node.js checks these against a type the key has not)
    if ((encoding.type === 'sec1' || encoding.type === 'pkcs1') && material.sm2) throw new Error('Failed to encode private key')
    if (encoding.type !== 'sec1' && unencodable) throw new Error('Failed to encode private key')
    return encodedPrivateKey(encoding.type === 'sec1' ? writeSec1(material) : writePkcs8(material), encoding, natives)
}

/**
 * A private key in its encoding: DER of its type (PKCS #8, PKCS #1, SEC 1) as it is, in PEM, encrypted (PBES2 for
 * PKCS #8, the legacy encryption of the PEM blocks for the others)
 * @param der
 * @param encoding
 * @param natives
 */
export function encodedPrivateKey(der: Uint8Array, encoding: KeyEncoding, natives: KeyEncryptionNatives): string | Buffer {
    if (encoding.type === 'pkcs1' || encoding.type === 'sec1') {
        const label: string = encoding.type === 'pkcs1' ? 'RSA PRIVATE KEY' : 'EC PRIVATE KEY'
        if (encoding.format === 'der') return Buffer.from(der)
        if (encoding.cipher === undefined) return writePem(label, der)
        const encrypted = encryptLegacy(natives, der, encoding.cipher, encoding.passphrase!)
        return writePem(label, encrypted.body, encrypted.headers)
    }
    const encrypted: Uint8Array = encoding.cipher !== undefined ? encryptPkcs8(natives, der, encoding.cipher, encoding.passphrase!) : der
    if (encoding.format === 'der') return Buffer.from(encrypted)
    return writePem(encoding.cipher !== undefined ? 'ENCRYPTED PRIVATE KEY' : 'PRIVATE KEY', encrypted)
}

/**
 * Export a private key of the runtime with a cipher it lacks (SM4 in Bun), as `keyObject.export()` of Node.js does:
 * the options checked as Node.js checks them, the key exported by the runtime without the cipher, then encrypted here
 * @param key A private key object of the runtime
 * @param options
 * @param natives
 */
export function exportRuntimeKey(key: { asymmetricKeyType?: string, export(options: object): unknown }, options: unknown, natives: KeyEncryptionNatives): string | Buffer {
    const encoding: KeyEncoding = parsePrivateKeyEncoding(options, key.asymmetricKeyType)
    const der: Uint8Array = key.export({type: encoding.type, format: 'der'}) as Uint8Array
    return encodedPrivateKey(der, encoding, natives)
}

/**
 * The `asymmetricKeyDetails` of a key, as Node.js gives them
 * @param material
 */
export function keyDetails(material: KeyMaterial): Record<string, unknown> {
    if (material.sm2) return {}
    if (material.kind === 'ec') return {namedCurve: material.curve}
    if (material.kind === 'rsa-pss') {
        const {modulus, exponent} = rsaNumbers(material)
        const details: Record<string, unknown> = {
            modulusLength: modulus.length * 8 - Math.clz32(modulus[0]) + 24,
            publicExponent: BigInt(`0x${Buffer.from(exponent).toString('hex')}`)
        }
        if (material.pss) {
            const {unencodable, ...shown} = material.pss
            Object.assign(details, shown)
        }
        return details
    }
    return {}
}

/**
 * Whether two keys are equal, as `keyObject.equals()` of Node.js tells: the same type, the same key
 * @param a
 * @param b
 */
export function keysEqual(a: KeyMaterial, b: KeyMaterial): boolean {
    if (a.kind !== b.kind || a.type !== b.type || a.curve !== b.curve || !!a.sm2 !== !!b.sm2) return false
    const same = (x: Uint8Array | undefined, y: Uint8Array | undefined): boolean => !!x && !!y && Buffer.compare(Buffer.from(x), Buffer.from(y)) === 0
    const publicKeys: boolean = a.kind === 'ec' ? same(uncompressed(a), uncompressed(b)) : same(a.publicKey, b.publicKey)
    return publicKeys && (a.type === 'public' || same(a.privateKey, b.privateKey))
}

