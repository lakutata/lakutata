import {bitsOf, bitString, context, type DerElement, DerError, integer, integerOf, nullElement, octetString, oid, oidText, readChildren, readElement, readOnly, sequence, sequenceOf, TAG, unsignedOf} from './Der.js'

/**
 * The key types implemented in JavaScript
 */
export type JsKeyKind = 'ed448' | 'x448' | 'ec' | 'rsa-pss'

/**
 * The curves implemented in JavaScript
 */
export type JsCurve = 'secp256k1' | 'brainpoolP224r1' | 'brainpoolP224t1' | 'brainpoolP256r1' | 'brainpoolP256t1' | 'brainpoolP320r1' | 'brainpoolP320t1' | 'brainpoolP384r1' | 'brainpoolP384t1' | 'brainpoolP512r1' | 'brainpoolP512t1' | 'SM2'

/**
 * The restrictions of an RSASSA-PSS key (RFC 4055), as Node.js gives them in `asymmetricKeyDetails`
 */
export interface PssParameters {
    hashAlgorithm: string
    mgf1HashAlgorithm: string
    saltLength: number
    /**
     * Generated with a digest RSA-PSS has no identifier for (SM3, SHA-3, MD5…): OpenSSL shows SHA-1, encodes the key
     * in no format and signs with no digest
     */
    unencodable?: true
}

/**
 * A key of a type implemented in JavaScript: its type, its curve, its bytes
 */
export interface KeyMaterial {
    kind: JsKeyKind
    type: 'private' | 'public'
    /**
     * The curve of an EC key
     */
    curve?: JsCurve
    /**
     * Ed448, X448: the raw public key; EC: the point (SEC 1, uncompressed or compressed as read); RSA-PSS: the
     * RSAPublicKey (PKCS #1)
     */
    publicKey: Uint8Array
    /**
     * Ed448, X448: the raw private key; EC: the scalar, of the length of the order; RSA-PSS: the RSAPrivateKey
     */
    privateKey?: Uint8Array
    /**
     * The restrictions of an RSA-PSS key, when it has some
     */
    pss?: PssParameters
    /**
     * An EC key on SM2 read from its encoding: OpenSSL makes it a key of its type SM2, which Node.js names no type
     * (SM2 signatures, no key agreement); the keys Node.js generates on SM2 are EC keys
     */
    sm2?: boolean
}

/**
 * The object identifiers of the algorithms
 */
export const OID = {
    ed448: '1.3.101.113',
    x448: '1.3.101.111',
    ecPublicKey: '1.2.840.10045.2.1',
    rsaEncryption: '1.2.840.113549.1.1.1',
    rsassaPss: '1.2.840.113549.1.1.10',
    mgf1: '1.2.840.113549.1.1.8'
} as const

/**
 * The curves by their object identifiers, and the lengths of their scalars and coordinates
 */
export const CURVES: Record<JsCurve, { oid: string, size: number }> = {
    secp256k1: {oid: '1.3.132.0.10', size: 32},
    brainpoolP224r1: {oid: '1.3.36.3.3.2.8.1.1.5', size: 28},
    brainpoolP224t1: {oid: '1.3.36.3.3.2.8.1.1.6', size: 28},
    brainpoolP256r1: {oid: '1.3.36.3.3.2.8.1.1.7', size: 32},
    brainpoolP256t1: {oid: '1.3.36.3.3.2.8.1.1.8', size: 32},
    brainpoolP320r1: {oid: '1.3.36.3.3.2.8.1.1.9', size: 40},
    brainpoolP320t1: {oid: '1.3.36.3.3.2.8.1.1.10', size: 40},
    brainpoolP384r1: {oid: '1.3.36.3.3.2.8.1.1.11', size: 48},
    brainpoolP384t1: {oid: '1.3.36.3.3.2.8.1.1.12', size: 48},
    brainpoolP512r1: {oid: '1.3.36.3.3.2.8.1.1.13', size: 64},
    brainpoolP512t1: {oid: '1.3.36.3.3.2.8.1.1.14', size: 64},
    SM2: {oid: '1.2.156.10197.1.301', size: 32}
}

/**
 * The digests of RSA-PSS by their object identifiers, as Node.js names them
 */
const DIGESTS: Record<string, string> = {
    '1.3.14.3.2.26': 'sha1',
    '2.16.840.1.101.3.4.2.4': 'sha224',
    '2.16.840.1.101.3.4.2.1': 'sha256',
    '2.16.840.1.101.3.4.2.2': 'sha384',
    '2.16.840.1.101.3.4.2.3': 'sha512',
    '2.16.840.1.101.3.4.2.5': 'sha512-224',
    '2.16.840.1.101.3.4.2.6': 'sha512-256'
}

/**
 * The name of a digest under the name Node.js gives it, from any name OpenSSL takes for it (`RSA-SHA256`, `sha2-256`,
 * `SHA-256`…); another name in lower case
 * @param name
 */
export function digestName(name: string): string {
    let lower: string = name.toLowerCase()
    if (lower.startsWith('rsa-')) lower = lower.slice(4)
    const match: RegExpExecArray | null = /^sha(?:2)?-?(224|256|384|512)(?:[/-](224|256))?$/.exec(lower)
    if (match) return match[2] ? `sha512-${match[2]}` : `sha${match[1]}`
    return lower === 'sha-1' ? 'sha1' : lower
}

/**
 * The SubjectPublicKeyInfo of a certificate (X.509), undefined for bytes which are not one
 * @param der
 */
export function certificateSpki(der: Uint8Array): Uint8Array | undefined {
    try {
        const [tbs] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.SEQUENCE, TAG.SEQUENCE, TAG.BIT_STRING])
        const fields: DerElement[] = readChildren(tbs.content)
        const spki: DerElement | undefined = fields[fields[0]?.tag === 0xA0 ? 6 : 5]
        return spki?.tag === TAG.SEQUENCE ? tbs.content.subarray(spki.start, spki.end) : undefined
    } catch {
        return undefined
    }
}

/**
 * The lengths of the raw Ed448 and X448 keys
 */
const RAW_LENGTHS: Record<'ed448' | 'x448', number> = {ed448: 57, x448: 56}

/**
 * The error of Node.js for the bytes of a key of a known type which are not a valid key
 */
export function unreadableKey(): Error {
    return new Error('Failed to read asymmetric key')
}

/**
 * The curve of an object identifier, when implemented in JavaScript
 * @param text
 */
function curveOf(text: string): JsCurve | undefined {
    return (Object.keys(CURVES) as JsCurve[]).find((curve: JsCurve): boolean => CURVES[curve].oid === text)
}

/**
 * The digest of an algorithm identifier of RSA-PSS (its parameters NULL or absent)
 * @param element
 */
function digestOf(element: DerElement): string {
    const [algorithm, parameters] = sequenceOf(element, [TAG.OID, TAG.NULL], 1)
    const name: string | undefined = DIGESTS[oidText(algorithm.content)]
    if (!name || (parameters && parameters.content.length)) throw new DerError('Unsupported RSA-PSS digest')
    return name
}

/**
 * The algorithm identifier of a digest, as OpenSSL writes it (NULL parameters)
 * @param name
 */
function digestIdentifier(name: string): Uint8Array {
    const text: string = Object.keys(DIGESTS).find((key: string): boolean => DIGESTS[key] === name)!
    return sequence(oid(text), nullElement())
}

/**
 * The restrictions of RSASSA-PSS-params (RFC 4055): their defaults SHA-1, MGF1 with SHA-1, 20 bytes of salt
 * @param element
 */
function pssParametersOf(element: DerElement): PssParameters {
    if (element.tag !== TAG.SEQUENCE) throw new DerError('Unexpected RSA-PSS parameters')
    const parameters: PssParameters = {hashAlgorithm: 'sha1', mgf1HashAlgorithm: 'sha1', saltLength: 20}
    let last: number = -1
    for (const field of readChildren(element.content)) {
        const number: number = field.tag & 0x1F
        if ((field.tag & 0xE0) !== 0xA0 || number <= last || number > 3) throw new DerError('Unexpected RSA-PSS parameters')
        last = number
        const inner: DerElement = readOnly(field.content, field.content[0])
        if (number === 0) parameters.hashAlgorithm = digestOf(inner)
        if (number === 1) {
            const [mgf, digest] = sequenceOf(inner, [TAG.OID, TAG.SEQUENCE])
            if (oidText(mgf.content) !== OID.mgf1) throw new DerError('Unsupported RSA-PSS mask')
            parameters.mgf1HashAlgorithm = digestOf(digest)
        }
        if (number === 2) parameters.saltLength = integerOf(readOnly(field.content, TAG.INTEGER).content)
        if (number === 3 && integerOf(readOnly(field.content, TAG.INTEGER).content) !== 1) throw new DerError('Unsupported RSA-PSS trailer')
    }
    return parameters
}

/**
 * The RSASSA-PSS-params of restrictions, their defaults left out (as OpenSSL writes them)
 * @param parameters
 */
function pssParametersDer(parameters: PssParameters): Uint8Array {
    const fields: Uint8Array[] = []
    if (parameters.hashAlgorithm !== 'sha1') fields.push(context(0, digestIdentifier(parameters.hashAlgorithm)))
    if (parameters.mgf1HashAlgorithm !== 'sha1') fields.push(context(1, sequence(oid(OID.mgf1), digestIdentifier(parameters.mgf1HashAlgorithm))))
    if (parameters.saltLength !== 20) fields.push(context(2, integer(parameters.saltLength)))
    return sequence(...fields)
}

/**
 * What an algorithm identifier names: a type implemented in JavaScript (with its curve or its restrictions), or
 * another one
 */
type Algorithm = { kind: JsKeyKind, curve?: JsCurve, pss?: PssParameters } | undefined

/**
 * The type an algorithm identifier names, undefined for a type the runtime has
 * @param element The AlgorithmIdentifier
 */
function algorithmOf(element: DerElement): Algorithm {
    const [identifier, parameters] = sequenceOf(element, [TAG.OID, undefined], 1)
    const text: string = oidText(identifier.content)
    if (text === OID.ed448 || text === OID.x448) {
        if (parameters) throw new DerError('Unexpected parameters')
        return {kind: text === OID.ed448 ? 'ed448' : 'x448'}
    }
    if (text === OID.ecPublicKey) {
        //A named curve; explicit parameters are the runtime's to read
        if (!parameters || parameters.tag !== TAG.OID) return undefined
        const curve: JsCurve | undefined = curveOf(oidText(parameters.content))
        return curve ? {kind: 'ec', curve: curve} : undefined
    }
    if (text === OID.rsassaPss) return {kind: 'rsa-pss', pss: parameters ? pssParametersOf(parameters) : undefined}
    //The algorithm SM2 of OpenSSL 3.0 (Node.js 18 writes the public keys of its type SM2 so), the curve its parameter
    if (text === CURVES.SM2.oid && parameters?.tag === TAG.OID && oidText(parameters.content) === CURVES.SM2.oid) return {kind: 'ec', curve: 'SM2'}
    return undefined
}

/**
 * The type of a SubjectPublicKeyInfo, undefined for a type the runtime has or bytes which are not one
 * @param der
 */
export function spkiAlgorithm(der: Uint8Array): Algorithm {
    try {
        const [algorithm] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.SEQUENCE, TAG.BIT_STRING])
        return algorithmOf(algorithm)
    } catch {
        return undefined
    }
}

/**
 * The type of a PrivateKeyInfo (PKCS #8), undefined for a type the runtime has or bytes which are not one
 * @param der
 */
export function pkcs8Algorithm(der: Uint8Array): Algorithm {
    try {
        const [, algorithm] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.INTEGER, TAG.SEQUENCE, TAG.OCTET_STRING, undefined, undefined], 3)
        return algorithmOf(algorithm)
    } catch {
        return undefined
    }
}

/**
 * The curve of an ECPrivateKey (SEC 1), undefined for a curve the runtime has or bytes which are not one
 * @param der
 */
export function sec1Curve(der: Uint8Array): JsCurve | undefined {
    try {
        const fields: DerElement[] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.INTEGER, TAG.OCTET_STRING, undefined, undefined], 2)
        const parameters: DerElement | undefined = fields.find((field: DerElement): boolean => field.tag === 0xA0)
        return parameters ? curveOf(oidText(readOnly(parameters.content, TAG.OID).content)) : undefined
    } catch {
        return undefined
    }
}

/**
 * The parts of an ECPrivateKey (RFC 5915): its scalar, its curve and its public key when it has them
 * @param der
 */
function ecPrivateKeyOf(der: Uint8Array): { scalar: Uint8Array, curve?: JsCurve, publicKey?: Uint8Array } {
    const [version, scalar, ...rest] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.INTEGER, TAG.OCTET_STRING, undefined, undefined], 2)
    if (integerOf(version.content) !== 1) throw new DerError('Unsupported EC private key version')
    let curve: JsCurve | undefined
    let publicKey: Uint8Array | undefined
    let last: number = -1
    for (const field of rest) {
        const number: number = field.tag & 0x1F
        if ((field.tag & 0xE0) !== 0xA0 || number <= last || number > 1) throw new DerError('Unexpected EC private key field')
        last = number
        if (number === 0) {
            curve = curveOf(oidText(readOnly(field.content, TAG.OID).content))
            if (!curve) throw new DerError('Unexpected EC curve')
        } else {
            publicKey = bitsOf(readOnly(field.content, TAG.BIT_STRING).content)
        }
    }
    return {scalar: scalar.content, curve: curve, publicKey: publicKey}
}

/**
 * The checks and the derivations of the curves, given by the implementations (the key formats do no arithmetic)
 */
export interface CurveOperations {
    /**
     * The point of a public key, checked to be on the curve; undefined when it is not one
     * @param curve
     * @param point SEC 1, compressed or not
     */
    validPoint(curve: JsCurve, point: Uint8Array): boolean

    /**
     * The public key of a private key (uncompressed for an EC key)
     * @param kind
     * @param privateKey
     * @param curve
     */
    publicKeyOf(kind: 'ed448' | 'x448' | 'ec', privateKey: Uint8Array, curve?: JsCurve): Uint8Array

    /**
     * Whether a scalar is a private key of the curve (from 1 to its order, exclusive)
     * @param curve
     * @param scalar
     */
    validScalar(curve: JsCurve, scalar: Uint8Array): boolean
}

/**
 * The key of a SubjectPublicKeyInfo of a type implemented in JavaScript
 * @param der
 * @param operations
 * @throws {Error} The error of Node.js when the key is not valid
 */
export function readSpki(der: Uint8Array, operations: CurveOperations): KeyMaterial {
    try {
        const [algorithmElement, bits] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.SEQUENCE, TAG.BIT_STRING])
        const algorithm: Algorithm = algorithmOf(algorithmElement)
        if (!algorithm) throw new DerError('Not a JavaScript key')
        const publicKey: Uint8Array = new Uint8Array(bitsOf(bits.content))
        if (algorithm.kind === 'ed448' || algorithm.kind === 'x448') {
            if (publicKey.length !== RAW_LENGTHS[algorithm.kind]) throw new DerError('Invalid key length')
        } else if (algorithm.kind === 'ec') {
            if (!operations.validPoint(algorithm.curve!, publicKey)) throw new DerError('Invalid point')
        } else {
            rsaPublicOf(publicKey)
        }
        const material: KeyMaterial = {kind: algorithm.kind, type: 'public', curve: algorithm.curve, publicKey: publicKey, pss: algorithm.pss}
        //Read from its encoding: a key of OpenSSL's type SM2
        if (algorithm.curve === 'SM2') material.sm2 = true
        return material
    } catch (error) {
        if (error instanceof DerError) throw unreadableKey()
        throw error
    }
}

/**
 * The key of a PrivateKeyInfo (PKCS #8, version 1 or 2) of a type implemented in JavaScript
 * @param der
 * @param operations
 * @throws {Error} The error of Node.js when the key is not valid
 */
export function readPkcs8(der: Uint8Array, operations: CurveOperations): KeyMaterial {
    try {
        const [version, algorithmElement, privateKey] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.INTEGER, TAG.SEQUENCE, TAG.OCTET_STRING, undefined, undefined], 3)
        if (integerOf(version.content) > 1) throw new DerError('Unsupported PKCS #8 version')
        const algorithm: Algorithm = algorithmOf(algorithmElement)
        if (!algorithm) throw new DerError('Not a JavaScript key')
        if (algorithm.kind === 'ed448' || algorithm.kind === 'x448') {
            const raw: Uint8Array = new Uint8Array(readOnly(privateKey.content, TAG.OCTET_STRING).content)
            if (raw.length !== RAW_LENGTHS[algorithm.kind]) throw new DerError('Invalid key length')
            return {kind: algorithm.kind, type: 'private', privateKey: raw, publicKey: operations.publicKeyOf(algorithm.kind, raw)}
        }
        if (algorithm.kind === 'ec') {
            const parts = ecPrivateKeyOf(privateKey.content)
            if (parts.curve && parts.curve !== algorithm.curve) throw new DerError('Mismatched EC curve')
            return ecMaterial(algorithm.curve!, parts.scalar, parts.publicKey, operations)
        }
        rsaPrivateOf(privateKey.content)
        return {kind: 'rsa-pss', type: 'private', privateKey: new Uint8Array(privateKey.content), publicKey: rsaPublicFromPrivate(privateKey.content), pss: algorithm.pss}
    } catch (error) {
        if (error instanceof DerError) throw unreadableKey()
        throw error
    }
}

/**
 * The key of an ECPrivateKey (SEC 1) on a curve implemented in JavaScript
 * @param der
 * @param operations
 * @throws {Error} The error of Node.js when the key is not valid
 */
export function readSec1(der: Uint8Array, operations: CurveOperations): KeyMaterial {
    try {
        const parts = ecPrivateKeyOf(der)
        if (!parts.curve) throw new DerError('No EC curve')
        return ecMaterial(parts.curve, parts.scalar, parts.publicKey, operations)
    } catch (error) {
        if (error instanceof DerError) throw unreadableKey()
        throw error
    }
}

/**
 * An EC private key, its scalar and its public key checked
 * @param curve
 * @param scalar
 * @param publicKey
 * @param operations
 */
function ecMaterial(curve: JsCurve, scalar: Uint8Array, publicKey: Uint8Array | undefined, operations: CurveOperations): KeyMaterial {
    const size: number = CURVES[curve].size
    //OpenSSL reads a scalar shorter than the order's length too
    if (scalar.length > size) throw new DerError('Invalid scalar')
    const fixed: Uint8Array = new Uint8Array(size)
    fixed.set(scalar, size - scalar.length)
    if (!operations.validScalar(curve, fixed)) throw new DerError('Invalid scalar')
    const derived: Uint8Array = operations.publicKeyOf('ec', fixed, curve)
    if (publicKey && !operations.validPoint(curve, publicKey)) throw new DerError('Invalid point')
    const material: KeyMaterial = {kind: 'ec', type: 'private', curve: curve, privateKey: fixed, publicKey: publicKey ? new Uint8Array(publicKey) : derived}
    //Read from its encoding: a key of OpenSSL's type SM2
    if (curve === 'SM2') material.sm2 = true
    return material
}

/**
 * The modulus and the exponent of an RSAPublicKey, checked
 * @param der
 */
function rsaPublicOf(der: Uint8Array): { modulus: Uint8Array, exponent: Uint8Array } {
    const [modulus, exponent] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.INTEGER, TAG.INTEGER])
    return {modulus: unsignedOf(modulus.content), exponent: unsignedOf(exponent.content)}
}

/**
 * The fields of an RSAPrivateKey (two primes), checked
 * @param der
 */
function rsaPrivateOf(der: Uint8Array): DerElement[] {
    const fields: DerElement[] = sequenceOf(readOnly(der, TAG.SEQUENCE), Array(9).fill(TAG.INTEGER))
    if (integerOf(fields[0].content) !== 0) throw new DerError('Unsupported RSA private key version')
    fields.slice(1).forEach((field: DerElement): Uint8Array => unsignedOf(field.content))
    return fields
}

/**
 * The RSAPublicKey of an RSAPrivateKey
 * @param der
 */
function rsaPublicFromPrivate(der: Uint8Array): Uint8Array {
    const fields: DerElement[] = rsaPrivateOf(der)
    return sequence(integer(unsignedOf(fields[1].content)), integer(unsignedOf(fields[2].content)))
}

/**
 * The RSAPrivateKey and the RSAPublicKey of the PrivateKeyInfo of an RSA key (rsaEncryption), as the runtime exports it
 * @param der
 */
export function readRsaPkcs8(der: Uint8Array): { privateKey: Uint8Array, publicKey: Uint8Array } {
    const [, algorithm, privateKey] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.INTEGER, TAG.SEQUENCE, TAG.OCTET_STRING, undefined, undefined], 3)
    const [identifier] = sequenceOf(algorithm, [TAG.OID, TAG.NULL], 1)
    if (oidText(identifier.content) !== OID.rsaEncryption) throw new DerError('Not an RSA key')
    return {privateKey: new Uint8Array(privateKey.content), publicKey: rsaPublicFromPrivate(privateKey.content)}
}

/**
 * The modulus and the public exponent of an RSA-PSS key
 * @param material
 */
export function rsaNumbers(material: KeyMaterial): { modulus: Uint8Array, exponent: Uint8Array } {
    return rsaPublicOf(material.publicKey)
}

/**
 * The algorithm identifier of a key
 * @param material
 */
function algorithmIdentifier(material: KeyMaterial): Uint8Array {
    if (material.kind === 'ed448') return sequence(oid(OID.ed448))
    if (material.kind === 'x448') return sequence(oid(OID.x448))
    if (material.kind === 'ec') return sequence(oid(OID.ecPublicKey), oid(CURVES[material.curve!].oid))
    return material.pss ? sequence(oid(OID.rsassaPss), pssParametersDer(material.pss)) : sequence(oid(OID.rsassaPss))
}

/**
 * The SubjectPublicKeyInfo of a key, as OpenSSL writes it
 * @param material
 */
export function writeSpki(material: KeyMaterial): Uint8Array {
    return sequence(algorithmIdentifier(material), bitString(material.publicKey))
}

/**
 * The PrivateKeyInfo (PKCS #8 version 1) of a private key, as OpenSSL writes it: an EC key without its curve in the
 * ECPrivateKey (it is in the algorithm identifier) but with its public key
 * @param material
 */
export function writePkcs8(material: KeyMaterial): Uint8Array {
    let privateKey: Uint8Array
    if (material.kind === 'ed448' || material.kind === 'x448') privateKey = octetString(material.privateKey!)
    else if (material.kind === 'ec') privateKey = sequence(integer(1), octetString(material.privateKey!), context(1, bitString(material.publicKey)))
    else privateKey = material.privateKey!
    return sequence(integer(0), algorithmIdentifier(material), octetString(privateKey))
}

/**
 * The ECPrivateKey (SEC 1) of an EC private key, as OpenSSL writes it: with its curve and its public key
 * @param material
 */
export function writeSec1(material: KeyMaterial): Uint8Array {
    return sequence(integer(1), octetString(material.privateKey!), context(0, oid(CURVES[material.curve!].oid)), context(1, bitString(material.publicKey)))
}

/**
 * The PrivateKeyInfo of the RSA key of an RSA-PSS key (rsaEncryption), for the runtime, which reads no RSA-PSS key
 * @param material
 */
export function rsaPkcs8(material: KeyMaterial): Uint8Array {
    return sequence(integer(0), sequence(oid(OID.rsaEncryption), nullElement()), octetString(material.privateKey!))
}

/**
 * The SubjectPublicKeyInfo of the RSA key of an RSA-PSS key (rsaEncryption), for the runtime
 * @param material
 */
export function rsaSpki(material: KeyMaterial): Uint8Array {
    return sequence(sequence(oid(OID.rsaEncryption), nullElement()), bitString(material.publicKey))
}

/**
 * The element at the start of some bytes, or undefined when they do not start with one
 * @param bytes
 */
export function firstElement(bytes: Uint8Array): DerElement | undefined {
    try {
        return readElement(bytes, 0)
    } catch {
        return undefined
    }
}
