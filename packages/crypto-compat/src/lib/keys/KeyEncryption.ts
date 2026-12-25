import {type DerElement, DerError, integer, integerOf, nullElement, octetString, oid, oidText, readOnly, sequence, sequenceOf, TAG} from './Der.js'
import {nodeError} from '../internal/NodeErrors.js'

/**
 * The native functions of the runtime the encryption of the keys uses (its PBKDF2, its block ciphers, MD5), taken
 * before node:crypto is patched
 */
export interface KeyEncryptionNatives {
    pbkdf2Sync(password: Uint8Array, salt: Uint8Array, iterations: number, keyLength: number, digest: string): Uint8Array

    createCipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array): { update(data: Uint8Array): Uint8Array, final(): Uint8Array }

    createDecipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array): { update(data: Uint8Array): Uint8Array, final(): Uint8Array }

    createHash(algorithm: string): { update(data: Uint8Array): { digest(): Uint8Array } }

    randomBytes(size: number): Uint8Array
}

/**
 * The ciphers of PBES2 (RFC 8018) by their object identifiers: their names in the runtime, their key and IV lengths
 */
const PBES2_CIPHERS: Record<string, { name: string, keyLength: number, ivLength: number }> = {
    '2.16.840.1.101.3.4.1.2': {name: 'aes-128-cbc', keyLength: 16, ivLength: 16},
    '2.16.840.1.101.3.4.1.22': {name: 'aes-192-cbc', keyLength: 24, ivLength: 16},
    '2.16.840.1.101.3.4.1.42': {name: 'aes-256-cbc', keyLength: 32, ivLength: 16},
    '2.16.840.1.101.3.4.1.3': {name: 'aes-128-ofb', keyLength: 16, ivLength: 16},
    '2.16.840.1.101.3.4.1.23': {name: 'aes-192-ofb', keyLength: 24, ivLength: 16},
    '2.16.840.1.101.3.4.1.43': {name: 'aes-256-ofb', keyLength: 32, ivLength: 16},
    '2.16.840.1.101.3.4.1.4': {name: 'aes-128-cfb', keyLength: 16, ivLength: 16},
    '2.16.840.1.101.3.4.1.24': {name: 'aes-192-cfb', keyLength: 24, ivLength: 16},
    '2.16.840.1.101.3.4.1.44': {name: 'aes-256-cfb', keyLength: 32, ivLength: 16},
    '1.2.840.113549.3.7': {name: 'des-ede3-cbc', keyLength: 24, ivLength: 8}
}

/**
 * The pseudo-random functions of PBKDF2 by their object identifiers
 */
const PRFS: Record<string, string> = {
    '1.2.840.113549.2.7': 'sha1',
    '1.2.840.113549.2.8': 'sha224',
    '1.2.840.113549.2.9': 'sha256',
    '1.2.840.113549.2.10': 'sha384',
    '1.2.840.113549.2.11': 'sha512'
}

/**
 * The object identifiers of PBES2 and PBKDF2
 */
const PBES2: string = '1.2.840.113549.1.5.13'
const PBKDF2: string = '1.2.840.113549.1.5.12'

/**
 * The ciphers of the legacy encryption of the PEM blocks (`DEK-Info`): their key and IV lengths
 */
const LEGACY_CIPHERS: Record<string, { keyLength: number, ivLength: number }> = {
    'aes-128-cbc': {keyLength: 16, ivLength: 16},
    'aes-192-cbc': {keyLength: 24, ivLength: 16},
    'aes-256-cbc': {keyLength: 32, ivLength: 16},
    'des-ede3-cbc': {keyLength: 24, ivLength: 8},
    'des-cbc': {keyLength: 8, ivLength: 8}
}

/**
 * The error of OpenSSL for a passphrase which does not decrypt the key
 */
export function badDecrypt(): Error {
    return nodeError(Error, 'ERR_OSSL_BAD_DECRYPT', 'error:1C800064:Provider routines::bad decrypt')
}

/**
 * The error of OpenSSL for an encrypted key read without a passphrase
 */
export function missingPassphrase(): Error {
    return nodeError(Error, 'ERR_OSSL_CRYPTO_INTERRUPTED_OR_CANCELLED', 'error:07880109:common libcrypto routines::interrupted or cancelled')
}

/**
 * The name of the PBES2 cipher of a cipher name, or the error of OpenSSL for one PBES2 cannot use
 * @param cipher The name given to export()
 */
export function pbes2Cipher(cipher: string): string {
    const name: string = cipher.toLowerCase()
    if (Object.values(PBES2_CIPHERS).some((entry: { name: string }): boolean => entry.name === name)) return name
    if (/-(gcm|ccm|ocb)$/.test(name)) throw nodeError(Error, 'ERR_OSSL_EVP_CIPHER_PARAMETER_ERROR', 'error:0300007A:digital envelope routines::cipher parameter error')
    throw nodeError(Error, 'ERR_OSSL_ASN1_CIPHER_HAS_NO_OBJECT_IDENTIFIER', 'error:0680006C:asn1 encoding routines::cipher has no object identifier')
}

/**
 * Encrypt a PrivateKeyInfo as OpenSSL 3 does: an EncryptedPrivateKeyInfo of PBES2, PBKDF2 with HMAC-SHA256 and
 * 2048 iterations, a salt of 16 random bytes, the cipher given with a random IV
 * @param natives
 * @param pkcs8
 * @param cipher
 * @param passphrase
 */
export function encryptPkcs8(natives: KeyEncryptionNatives, pkcs8: Uint8Array, cipher: string, passphrase: Uint8Array): Uint8Array {
    const name: string = pbes2Cipher(cipher)
    const [identifier, entry] = Object.entries(PBES2_CIPHERS).find(([, candidate]): boolean => candidate.name === name)!
    const salt: Uint8Array = natives.randomBytes(16)
    const iv: Uint8Array = natives.randomBytes(entry.ivLength)
    const key: Uint8Array = natives.pbkdf2Sync(passphrase, salt, 2048, entry.keyLength, 'sha256')
    const encryptor = natives.createCipheriv(name, key, iv)
    const encrypted: Uint8Array = Buffer.concat([encryptor.update(pkcs8), encryptor.final()])
    const kdf: Uint8Array = sequence(oid(PBKDF2), sequence(octetString(salt), integer(2048), sequence(oid('1.2.840.113549.2.9'), nullElement())))
    return sequence(sequence(oid(PBES2), sequence(kdf, sequence(oid(identifier), octetString(iv)))), octetString(encrypted))
}

/**
 * Whether some bytes are an EncryptedPrivateKeyInfo of PBES2 with PBKDF2 and a cipher the runtime has
 * @param der
 */
export function isPbes2(der: Uint8Array): boolean {
    try {
        pbes2Parameters(der)
        return true
    } catch {
        return false
    }
}

/**
 * The parameters of an EncryptedPrivateKeyInfo of PBES2
 * @param der
 */
function pbes2Parameters(der: Uint8Array): { salt: Uint8Array, iterations: number, keyLength?: number, prf: string, cipher: { name: string, keyLength: number, ivLength: number }, iv: Uint8Array, encrypted: Uint8Array } {
    const [algorithm, encrypted] = sequenceOf(readOnly(der, TAG.SEQUENCE), [TAG.SEQUENCE, TAG.OCTET_STRING])
    const [scheme, parameters] = sequenceOf(algorithm, [TAG.OID, TAG.SEQUENCE])
    if (oidText(scheme.content) !== PBES2) throw new DerError('Not PBES2')
    const [kdf, encryption] = sequenceOf(parameters, [TAG.SEQUENCE, TAG.SEQUENCE])
    const [kdfIdentifier, kdfParameters] = sequenceOf(kdf, [TAG.OID, TAG.SEQUENCE])
    if (oidText(kdfIdentifier.content) !== PBKDF2) throw new DerError('Not PBKDF2')
    const fields: DerElement[] = sequenceOf(kdfParameters, [TAG.OCTET_STRING, TAG.INTEGER, undefined, undefined], 2)
    let keyLength: number | undefined
    let prf: string = 'sha1'
    for (const field of fields.slice(2)) {
        if (field.tag === TAG.INTEGER && keyLength === undefined && prf === 'sha1') {
            keyLength = integerOf(field.content)
        } else if (field.tag === TAG.SEQUENCE) {
            const [prfIdentifier] = sequenceOf(field, [TAG.OID, TAG.NULL], 1)
            const name: string | undefined = PRFS[oidText(prfIdentifier.content)]
            if (!name) throw new DerError('Unsupported PBKDF2 function')
            prf = name
        } else {
            throw new DerError('Unexpected PBKDF2 parameters')
        }
    }
    const [cipherIdentifier, iv] = sequenceOf(encryption, [TAG.OID, TAG.OCTET_STRING])
    const cipher = PBES2_CIPHERS[oidText(cipherIdentifier.content)]
    if (!cipher || iv.content.length !== cipher.ivLength || (keyLength !== undefined && keyLength !== cipher.keyLength)) throw new DerError('Unsupported PBES2 cipher')
    return {salt: fields[0].content, iterations: integerOf(fields[1].content), keyLength: keyLength, prf: prf, cipher: cipher, iv: iv.content, encrypted: encrypted.content}
}

/**
 * Decrypt an EncryptedPrivateKeyInfo of PBES2 into its PrivateKeyInfo
 * @param natives
 * @param der
 * @param passphrase
 * @throws {Error} The error of OpenSSL for a passphrase which does not decrypt it
 */
export function decryptPkcs8(natives: KeyEncryptionNatives, der: Uint8Array, passphrase: Uint8Array): Uint8Array {
    const parameters = pbes2Parameters(der)
    if (!parameters.iterations) throw badDecrypt()
    const key: Uint8Array = natives.pbkdf2Sync(passphrase, parameters.salt, parameters.iterations, parameters.cipher.keyLength, parameters.prf)
    try {
        const decryptor = natives.createDecipheriv(parameters.cipher.name, key, parameters.iv)
        return new Uint8Array(Buffer.concat([decryptor.update(parameters.encrypted), decryptor.final()]))
    } catch {
        throw badDecrypt()
    }
}

/**
 * The key and the IV of the legacy encryption: EVP_BytesToKey with MD5, one iteration, the first 8 bytes of the IV as
 * the salt
 * @param natives
 * @param passphrase
 * @param iv
 * @param keyLength
 */
function legacyKey(natives: KeyEncryptionNatives, passphrase: Uint8Array, iv: Uint8Array, keyLength: number): Uint8Array {
    const salt: Uint8Array = iv.subarray(0, 8)
    const blocks: Uint8Array[] = []
    let total: number = 0
    let previous: Uint8Array = new Uint8Array(0)
    while (total < keyLength) {
        previous = natives.createHash('md5').update(Buffer.concat([previous, passphrase, salt])).digest()
        blocks.push(previous)
        total += previous.length
    }
    return Buffer.concat(blocks).subarray(0, keyLength)
}

/**
 * The cipher of a PEM block of the legacy encryption, from its headers, or undefined when it is not encrypted
 * @param headers
 * @throws {DerError} When its encryption is not one the runtime has
 */
export function legacyEncryption(headers: Map<string, string>): { cipher: string, iv: Uint8Array } | undefined {
    if (headers.get('Proc-Type') !== '4,ENCRYPTED') return undefined
    const [name, ivHex] = (headers.get('DEK-Info') ?? '').split(',')
    const cipher: string = (name ?? '').toLowerCase()
    const entry = LEGACY_CIPHERS[cipher]
    if (!entry || !/^[0-9A-Fa-f]+$/.test(ivHex ?? '') || ivHex.length !== entry.ivLength * 2) throw new DerError('Unsupported PEM encryption')
    return {cipher: cipher, iv: new Uint8Array(Buffer.from(ivHex, 'hex'))}
}

/**
 * Decrypt the body of a PEM block of the legacy encryption
 * @param natives
 * @param body
 * @param encryption
 * @param passphrase
 * @throws {Error} The error of OpenSSL for a passphrase which does not decrypt it
 */
export function decryptLegacy(natives: KeyEncryptionNatives, body: Uint8Array, encryption: { cipher: string, iv: Uint8Array }, passphrase: Uint8Array): Uint8Array {
    const key: Uint8Array = legacyKey(natives, passphrase, encryption.iv, LEGACY_CIPHERS[encryption.cipher].keyLength)
    try {
        const decryptor = natives.createDecipheriv(encryption.cipher, key, encryption.iv)
        return new Uint8Array(Buffer.concat([decryptor.update(body), decryptor.final()]))
    } catch {
        throw badDecrypt()
    }
}

/**
 * Encrypt the body of a PEM block with the legacy encryption, as OpenSSL does: its headers and its encrypted body
 * @param natives
 * @param body
 * @param cipher
 * @param passphrase
 */
export function encryptLegacy(natives: KeyEncryptionNatives, body: Uint8Array, cipher: string, passphrase: Uint8Array): { headers: Map<string, string>, body: Uint8Array } {
    const name: string = cipher.toLowerCase()
    const entry = LEGACY_CIPHERS[name]
    if (!entry) throw nodeError(Error, 'ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher')
    const iv: Uint8Array = natives.randomBytes(entry.ivLength)
    const encryptor = natives.createCipheriv(name, legacyKey(natives, passphrase, iv, entry.keyLength), iv)
    const headers: Map<string, string> = new Map([['Proc-Type', '4,ENCRYPTED'], ['DEK-Info', `${name.toUpperCase()},${Buffer.from(iv).toString('hex').toUpperCase()}`]])
    return {headers: headers, body: new Uint8Array(Buffer.concat([encryptor.update(body), encryptor.final()]))}
}
