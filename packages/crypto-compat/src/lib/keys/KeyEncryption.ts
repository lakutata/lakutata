import {DerError, integer, integerOf, nullElement, octetString, oid, oidText, readOnly, sequence, sequenceOf, TAG, type DerElement} from './Der.js'
import {nodeError, type NodeError} from '../internal/NodeErrors.js'

/**
 * The native functions of the runtime the encryption of the keys uses (its PBKDF2, its ciphers and their names, MD5),
 * the ciphers the runtime lacks patched in
 */
export interface KeyEncryptionNatives {
    pbkdf2Sync(password: Uint8Array, salt: Uint8Array, iterations: number, keyLength: number, digest: string): Uint8Array

    createCipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array | null): { update(data: Uint8Array): Uint8Array, final(): Uint8Array }

    createDecipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array | null): { update(data: Uint8Array): Uint8Array, final(): Uint8Array }

    getCipherInfo(name: string): { name: string, keyLength: number, ivLength?: number, mode: string } | undefined

    createHash(algorithm: string): { update(data: Uint8Array): { digest(): Uint8Array } }

    randomBytes(size: number): Uint8Array
}

/**
 * A cipher of PBES2: its name in OpenSSL, its key and IV lengths
 */
interface Pbes2Cipher {
    name: string
    keyLength: number
    ivLength: number
}

/**
 * The ciphers PBES2 (RFC 8018) takes, by the object identifiers OpenSSL gives them: those of AES, ARIA, Camellia,
 * SM4, DES-EDE and DES-EDE3-CBC. The modes CFB1 and CFB8 of AES take the identifier of CFB, and encrypt as CFB, as
 * OpenSSL does.
 */
const PBES2_CIPHERS: Record<string, Pbes2Cipher> = Object.fromEntries(([
    ['2.16.840.1.101.3.4.1.1', 'aes-128-ecb', 16, 0], ['2.16.840.1.101.3.4.1.2', 'aes-128-cbc', 16, 16], ['2.16.840.1.101.3.4.1.3', 'aes-128-ofb', 16, 16], ['2.16.840.1.101.3.4.1.4', 'aes-128-cfb', 16, 16],
    ['2.16.840.1.101.3.4.1.21', 'aes-192-ecb', 24, 0], ['2.16.840.1.101.3.4.1.22', 'aes-192-cbc', 24, 16], ['2.16.840.1.101.3.4.1.23', 'aes-192-ofb', 24, 16], ['2.16.840.1.101.3.4.1.24', 'aes-192-cfb', 24, 16],
    ['2.16.840.1.101.3.4.1.41', 'aes-256-ecb', 32, 0], ['2.16.840.1.101.3.4.1.42', 'aes-256-cbc', 32, 16], ['2.16.840.1.101.3.4.1.43', 'aes-256-ofb', 32, 16], ['2.16.840.1.101.3.4.1.44', 'aes-256-cfb', 32, 16],
    ['1.2.410.200046.1.1.1', 'aria-128-ecb', 16, 0], ['1.2.410.200046.1.1.2', 'aria-128-cbc', 16, 16], ['1.2.410.200046.1.1.3', 'aria-128-cfb', 16, 16], ['1.2.410.200046.1.1.4', 'aria-128-ofb', 16, 16], ['1.2.410.200046.1.1.5', 'aria-128-ctr', 16, 16],
    ['1.2.410.200046.1.1.6', 'aria-192-ecb', 24, 0], ['1.2.410.200046.1.1.7', 'aria-192-cbc', 24, 16], ['1.2.410.200046.1.1.8', 'aria-192-cfb', 24, 16], ['1.2.410.200046.1.1.9', 'aria-192-ofb', 24, 16], ['1.2.410.200046.1.1.10', 'aria-192-ctr', 24, 16],
    ['1.2.410.200046.1.1.11', 'aria-256-ecb', 32, 0], ['1.2.410.200046.1.1.12', 'aria-256-cbc', 32, 16], ['1.2.410.200046.1.1.13', 'aria-256-cfb', 32, 16], ['1.2.410.200046.1.1.14', 'aria-256-ofb', 32, 16], ['1.2.410.200046.1.1.15', 'aria-256-ctr', 32, 16],
    ['0.3.4401.5.3.1.9.1', 'camellia-128-ecb', 16, 0], ['1.2.392.200011.61.1.1.1.2', 'camellia-128-cbc', 16, 16], ['0.3.4401.5.3.1.9.3', 'camellia-128-ofb', 16, 16], ['0.3.4401.5.3.1.9.4', 'camellia-128-cfb', 16, 16], ['0.3.4401.5.3.1.9.9', 'camellia-128-ctr', 16, 16],
    ['0.3.4401.5.3.1.9.21', 'camellia-192-ecb', 24, 0], ['1.2.392.200011.61.1.1.1.3', 'camellia-192-cbc', 24, 16], ['0.3.4401.5.3.1.9.23', 'camellia-192-ofb', 24, 16], ['0.3.4401.5.3.1.9.24', 'camellia-192-cfb', 24, 16], ['0.3.4401.5.3.1.9.29', 'camellia-192-ctr', 24, 16],
    ['0.3.4401.5.3.1.9.41', 'camellia-256-ecb', 32, 0], ['1.2.392.200011.61.1.1.1.4', 'camellia-256-cbc', 32, 16], ['0.3.4401.5.3.1.9.43', 'camellia-256-ofb', 32, 16], ['0.3.4401.5.3.1.9.44', 'camellia-256-cfb', 32, 16], ['0.3.4401.5.3.1.9.49', 'camellia-256-ctr', 32, 16],
    ['1.2.156.10197.1.104.1', 'sm4-ecb', 16, 0], ['1.2.156.10197.1.104.2', 'sm4-cbc', 16, 16], ['1.2.156.10197.1.104.3', 'sm4-ofb', 16, 16], ['1.2.156.10197.1.104.4', 'sm4-cfb', 16, 16], ['1.2.156.10197.1.104.7', 'sm4-ctr', 16, 16],
    ['1.3.14.3.2.17', 'des-ede', 16, 0], ['1.2.840.113549.3.7', 'des-ede3-cbc', 24, 8]
] as [string, string, number, number][]).map(([identifier, name, keyLength, ivLength]): [string, Pbes2Cipher] => [identifier, {name: name, keyLength: keyLength, ivLength: ivLength}]))

/**
 * The object identifiers of PBES2 by the names of their ciphers, CFB1 and CFB8 by that of CFB
 */
const PBES2_IDENTIFIERS: ReadonlyMap<string, string> = new Map([
    ...Object.entries(PBES2_CIPHERS).map(([identifier, cipher]): [string, string] => [cipher.name, identifier]),
    ...['128', '192', '256'].flatMap((size: string): [string, string][] => ['cfb1', 'cfb8'].map((mode: string): [string, string] => [`aes-${size}-${mode}`, Object.entries(PBES2_CIPHERS).find(([, cipher]): boolean => cipher.name === `aes-${size}-cfb`)![0]]))
])

/**
 * The pseudo-random functions of PBKDF2 by their object identifiers
 */
const PRFS: Record<string, string> = {
    '1.2.840.113549.2.7': 'sha1',
    '1.2.840.113549.2.8': 'sha224',
    '1.2.840.113549.2.9': 'sha256',
    '1.2.840.113549.2.10': 'sha384',
    '1.2.840.113549.2.11': 'sha512',
    '1.2.840.113549.2.12': 'sha512-224',
    '1.2.840.113549.2.13': 'sha512-256',
    '1.2.156.10197.1.401.3.1': 'sm3'
}

/**
 * The object identifiers of PBES2 and PBKDF2
 */
const PBES2: string = '1.2.840.113549.1.5.13'
const PBKDF2: string = '1.2.840.113549.1.5.12'

/**
 * The names of the ciphers in the `DEK-Info` of the legacy encryption of the PEM blocks, where OpenSSL does not write
 * their names in upper case
 */
const DEK_NAMES: Record<string, string> = {'chacha20': 'ChaCha20', 'chacha20-poly1305': 'ChaCha20-Poly1305'}

/**
 * The error of OpenSSL for a passphrase which does not decrypt the key
 */
export function badDecrypt(): Error {
    return nodeError(Error, 'ERR_OSSL_BAD_DECRYPT', 'error:1C800064:Provider routines::bad decrypt')
}

/**
 * The error of OpenSSL for an encrypted PEM block read without a passphrase
 */
export function missingPassphrase(): Error {
    return nodeError(Error, 'ERR_OSSL_CRYPTO_INTERRUPTED_OR_CANCELLED', 'error:07880109:common libcrypto routines::interrupted or cancelled')
}

/**
 * The error of Node.js for an encrypted PrivateKeyInfo of DER read without a passphrase
 */
export function missingDerPassphrase(): Error {
    return nodeError(TypeError, 'ERR_MISSING_PASSPHRASE', 'Passphrase required for encrypted key')
}

/**
 * The error of Node.js for a cipher name OpenSSL does not know
 */
function unknownCipher(): NodeError {
    return nodeError(Error, 'ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher')
}

/**
 * A cipher given to export a key, by the name OpenSSL gives it (an alias, any case: its own name)
 * @param natives
 * @param cipher
 * @throws {Error} The error of Node.js for a name it does not know
 */
function cipherInfo(natives: KeyEncryptionNatives, cipher: string): { name: string, keyLength: number, ivLength: number, mode: string } {
    const info = natives.getCipherInfo(cipher.toLowerCase())
    if (!info) throw unknownCipher()
    return {name: info.name.toLowerCase(), keyLength: info.keyLength, ivLength: info.ivLength ?? 0, mode: info.mode}
}

/**
 * The cipher of PBES2 a cipher given to export a key stands for, or the error of OpenSSL for one PBES2 cannot use
 * @param natives
 * @param cipher The name given to export()
 */
export function pbes2Cipher(natives: KeyEncryptionNatives, cipher: string): Pbes2Cipher & { identifier: string } {
    const info = cipherInfo(natives, cipher)
    const identifier: string | undefined = PBES2_IDENTIFIERS.get(info.name)
    if (identifier) return {...PBES2_CIPHERS[identifier], identifier: identifier}
    if (info.mode === 'gcm') throw nodeError(Error, 'ERR_OSSL_EVP_CIPHER_PARAMETER_ERROR', 'error:0300007A:digital envelope routines::cipher parameter error')
    if (info.mode === 'ccm' || info.mode === 'xts') throw nodeError(Error, 'ERR_OSSL_EVP_UNSUPPORTED_CIPHER', 'error:0300006B:digital envelope routines::unsupported cipher')
    if (info.mode === 'wrap') throw nodeError(Error, 'ERR_OSSL_INVALID_INPUT_LENGTH', 'error:1C8000E6:Provider routines::invalid input length')
    throw nodeError(Error, 'ERR_OSSL_ASN1_CIPHER_HAS_NO_OBJECT_IDENTIFIER', 'error:0680006C:asn1 encoding routines::cipher has no object identifier')
}

/**
 * Encrypt a PrivateKeyInfo as OpenSSL 3 does: an EncryptedPrivateKeyInfo of PBES2, PBKDF2 with HMAC-SHA256 and
 * 2048 iterations, a salt of 16 random bytes, the cipher of the identifier with a random IV (none for ECB)
 * @param natives
 * @param pkcs8
 * @param cipher
 * @param passphrase
 */
export function encryptPkcs8(natives: KeyEncryptionNatives, pkcs8: Uint8Array, cipher: string, passphrase: Uint8Array): Uint8Array {
    const entry = pbes2Cipher(natives, cipher)
    const salt: Uint8Array = natives.randomBytes(16)
    const iv: Uint8Array = entry.ivLength ? natives.randomBytes(entry.ivLength) : new Uint8Array(0)
    const key: Uint8Array = natives.pbkdf2Sync(passphrase, salt, 2048, entry.keyLength, 'sha256')
    const encryptor = natives.createCipheriv(entry.name, key, entry.ivLength ? iv : null)
    const encrypted: Uint8Array = Buffer.concat([encryptor.update(pkcs8), encryptor.final()])
    const kdf: Uint8Array = sequence(oid(PBKDF2), sequence(octetString(salt), integer(2048), sequence(oid('1.2.840.113549.2.9'), nullElement())))
    return sequence(sequence(oid(PBES2), sequence(kdf, sequence(oid(entry.identifier), octetString(iv)))), octetString(encrypted))
}

/**
 * Whether some bytes are an EncryptedPrivateKeyInfo of PBES2 with PBKDF2 and a cipher of PBES2 the runtime runs (the
 * others are left to the runtime, with its errors)
 * @param der
 * @param natives
 */
export function isPbes2(der: Uint8Array, natives: KeyEncryptionNatives): boolean {
    try {
        pbes2Parameters(der, natives)
        return true
    } catch {
        return false
    }
}

/**
 * The cipher of an EncryptedPrivateKeyInfo of PBES2 (see isPbes2)
 * @param der
 * @param natives
 */
export function pbes2CipherName(der: Uint8Array, natives: KeyEncryptionNatives): string {
    return pbes2Parameters(der, natives).cipher.name
}

/**
 * The parameters of an EncryptedPrivateKeyInfo of PBES2, with a cipher the runtime runs
 * @param der
 * @param natives
 */
function pbes2Parameters(der: Uint8Array, natives: KeyEncryptionNatives): { salt: Uint8Array, iterations: number, keyLength?: number, prf: string, cipher: Pbes2Cipher, iv: Uint8Array, encrypted: Uint8Array } {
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
            //A digest the runtime has (the digests of the package patched in)
            try {
                natives.createHash(name)
            } catch {
                throw new DerError('Unsupported PBKDF2 function')
            }
            prf = name
        } else {
            throw new DerError('Unexpected PBKDF2 parameters')
        }
    }
    const [cipherIdentifier, iv] = sequenceOf(encryption, [TAG.OID, TAG.OCTET_STRING])
    const cipher: Pbes2Cipher | undefined = PBES2_CIPHERS[oidText(cipherIdentifier.content)]
    if (!cipher || iv.content.length !== cipher.ivLength || (keyLength !== undefined && keyLength !== cipher.keyLength) || !natives.getCipherInfo(cipher.name)) throw new DerError('Unsupported PBES2 cipher')
    return {salt: fields[0].content, iterations: integerOf(fields[1].content), keyLength: keyLength, prf: prf, cipher: cipher, iv: iv.content, encrypted: encrypted.content}
}

/**
 * Decrypt an EncryptedPrivateKeyInfo of PBES2 into its PrivateKeyInfo
 * @param natives
 * @param der
 * @param passphrase
 * @throws {Error} The error of OpenSSL for a passphrase which does not decrypt it (its padding wrong)
 */
export function decryptPkcs8(natives: KeyEncryptionNatives, der: Uint8Array, passphrase: Uint8Array): Uint8Array {
    const parameters = pbes2Parameters(der, natives)
    if (!parameters.iterations) throw badDecrypt()
    const key: Uint8Array = natives.pbkdf2Sync(passphrase, parameters.salt, parameters.iterations, parameters.cipher.keyLength, parameters.prf)
    try {
        const decryptor = natives.createDecipheriv(parameters.cipher.name, key, parameters.cipher.ivLength ? parameters.iv : null)
        return new Uint8Array(Buffer.concat([decryptor.update(parameters.encrypted), decryptor.final()]))
    } catch {
        throw badDecrypt()
    }
}

/**
 * The error OpenSSL gives for the PrivateKeyInfo a wrong passphrase decrypted into (any bytes where the padding let them
 * through, or a mode without padding), as d2i reads its first header (ASN1_get_object, then the tag, then its
 * form): undefined for bytes which begin with the header of a SEQUENCE within them
 * @param bytes
 */
export function privateKeyInfoError(bytes: Uint8Array): Error | undefined {
    const headerTooLong = (): Error => nodeError(Error, 'ERR_OSSL_ASN1_HEADER_TOO_LONG', 'error:0680007B:asn1 encoding routines::header too long')
    if (!bytes.length) return nodeError(Error, 'ERR_OSSL_ASN1_TOO_SMALL', 'error:068000B0:asn1 encoding routines::too small')
    let at: number = 0
    const first: number = bytes[at++]
    const constructed: boolean = (first & 0x20) !== 0
    //The tag, and its number on the bytes which follow for the high ones (not above INT_MAX >> 7)
    if ((first & 0x1f) === 0x1f) {
        if (at >= bytes.length) return headerTooLong()
        let number: number = 0
        while (bytes[at] & 0x80) {
            number = number * 128 + (bytes[at++] & 0x7f)
            if (at >= bytes.length || number > 0xffffff) return headerTooLong()
        }
        at++
    }
    if (at >= bytes.length) return headerTooLong()
    //The length (asn1_get_length): a long one needs a byte more than its own, fits in a long
    let length: number = 0
    const lengthByte: number = bytes[at++]
    if (lengthByte === 0x80) {
        if (!constructed) return headerTooLong()
    } else if (lengthByte & 0x80) {
        let count: number = lengthByte & 0x7f
        if (bytes.length - at < count + 1) return headerTooLong()
        while (count > 0 && bytes[at] === 0) {
            at++
            count--
        }
        if (count > 8 || (count === 8 && bytes[at] & 0x80)) return headerTooLong()
        for (; count > 0; count--) length = length * 256 + bytes[at++]
    } else {
        length = lengthByte
    }
    if (length > bytes.length - at) return nodeError(Error, 'ERR_OSSL_ASN1_TOO_LONG', 'error:0680009B:asn1 encoding routines::too long')
    //The tag and its class first, then the form of a SEQUENCE
    if ((first | 0x20) !== 0x30) return nodeError(Error, 'ERR_OSSL_ASN1_WRONG_TAG', 'error:068000A8:asn1 encoding routines::wrong tag')
    if (!constructed) return nodeError(Error, 'ERR_OSSL_ASN1_SEQUENCE_NOT_CONSTRUCTED', 'error:06800095:asn1 encoding routines::sequence not constructed')
    return undefined
}

/**
 * Whether bytes are a PrivateKeyInfo by its structure (a version, an algorithm, the key, then its optional members)
 * @param bytes
 */
export function isPrivateKeyInfo(bytes: Uint8Array): boolean {
    try {
        sequenceOf(readOnly(bytes, TAG.SEQUENCE), [TAG.INTEGER, TAG.SEQUENCE, TAG.OCTET_STRING, undefined, undefined], 3)
        return true
    } catch {
        return false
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
 * @param natives
 * @throws {DerError} When its encryption is not one the runtime has
 */
export function legacyEncryption(headers: Map<string, string>, natives: KeyEncryptionNatives): { cipher: string, keyLength: number, iv: Uint8Array } | undefined {
    if (headers.get('Proc-Type') !== '4,ENCRYPTED') return undefined
    const [name, ivHex] = (headers.get('DEK-Info') ?? '').split(',')
    const info = name ? natives.getCipherInfo(name.toLowerCase()) : undefined
    if (!info || !info.ivLength || !/^[0-9A-Fa-f]+$/.test(ivHex ?? '') || ivHex.length !== info.ivLength * 2) throw new DerError('Unsupported PEM encryption')
    return {cipher: info.name.toLowerCase(), keyLength: info.keyLength, iv: new Uint8Array(Buffer.from(ivHex, 'hex'))}
}

/**
 * The name of the cipher of the `DEK-Info` of a PEM block, or undefined
 * @param headers
 */
export function legacyCipherName(headers: Map<string, string>): string | undefined {
    if (headers.get('Proc-Type') !== '4,ENCRYPTED') return undefined
    return (headers.get('DEK-Info') ?? '').split(',')[0] || undefined
}

/**
 * Decrypt the body of a PEM block of the legacy encryption
 * @param natives
 * @param body
 * @param encryption
 * @param passphrase
 * @throws {Error} The error of OpenSSL for a passphrase which does not decrypt it (its padding wrong)
 */
export function decryptLegacy(natives: KeyEncryptionNatives, body: Uint8Array, encryption: { cipher: string, keyLength: number, iv: Uint8Array }, passphrase: Uint8Array): Uint8Array {
    const key: Uint8Array = legacyKey(natives, passphrase, encryption.iv, encryption.keyLength)
    try {
        const decryptor = natives.createDecipheriv(encryption.cipher, key, encryption.iv)
        return new Uint8Array(Buffer.concat([decryptor.update(body), decryptor.final()]))
    } catch {
        throw badDecrypt()
    }
}

/**
 * A cipher of the legacy encryption: one with an IV (OpenSSL writes none of ECB)
 * @param natives
 * @param cipher
 */
function legacyCipher(natives: KeyEncryptionNatives, cipher: string): { name: string, keyLength: number, ivLength: number, mode: string } {
    const info = cipherInfo(natives, cipher)
    if (!info.ivLength) throw nodeError(Error, 'ERR_OSSL_PEM_UNSUPPORTED_CIPHER', 'error:04800071:PEM routines::unsupported cipher')
    return info
}

/**
 * Encrypt the body of a PEM block with the legacy encryption, as OpenSSL does: its headers and its encrypted body;
 * any cipher with an IV
 * @param natives
 * @param body
 * @param cipher
 * @param passphrase
 */
export function encryptLegacy(natives: KeyEncryptionNatives, body: Uint8Array, cipher: string, passphrase: Uint8Array): { headers: Map<string, string>, body: Uint8Array } {
    const info = legacyCipher(natives, cipher)
    const iv: Uint8Array = natives.randomBytes(info.ivLength)
    const encryptor = natives.createCipheriv(info.name, legacyKey(natives, passphrase, iv, info.keyLength), iv)
    const headers: Map<string, string> = new Map([['Proc-Type', '4,ENCRYPTED'], ['DEK-Info', `${DEK_NAMES[info.name] ?? info.name.toUpperCase()},${Buffer.from(iv).toString('hex').toUpperCase()}`]])
    return {headers: headers, body: new Uint8Array(Buffer.concat([encryptor.update(body), encryptor.final()]))}
}

/**
 * Check that OpenSSL knows a cipher given to encrypt a private key before the key is made, as Node.js checks it when
 * it creates the job of a generation (the other errors of the encryption come once the key is made)
 * @param natives
 * @param cipher
 */
export function checkCipherKnown(natives: KeyEncryptionNatives, cipher: string): void {
    cipherInfo(natives, cipher)
}
