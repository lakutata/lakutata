/**
 * The encryption of the private keys as OpenSSL behind node:crypto makes and reads it: PKCS #8 with PBES2, the legacy
 * encryption of the PEM blocks (PEM_do_header of crypto/pem/pem_lib.c), and the checks of a PrivateKeyInfo decrypted
 * with a wrong passphrase (the DER decoder of OpenSSL on the template of crypto/asn1/p8_pkey.c); Apache License 2.0, see
 * THIRD_PARTY_NOTICES.md
 */
import {DerError, integer, integerOf, nullElement, octetString, oid, oidText, readElement, readOnly, sequence, sequenceOf, TAG, type DerElement} from './Der.js'
import {nodeError, type NodeError} from '../internal/NodeErrors.js'

/**
 * The native functions of the runtime the encryption of the keys uses (its PBKDF2, its ciphers and their names, MD5),
 * the ciphers the runtime lacks patched in
 */
export interface KeyEncryptionNatives {
    pbkdf2Sync(password: Uint8Array, salt: Uint8Array, iterations: number, keyLength: number, digest: string): Uint8Array

    createCipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array | null, options?: { authTagLength?: number }): { update(data: Uint8Array): Uint8Array, final(): Uint8Array }

    createDecipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array | null): { update(data: Uint8Array): Uint8Array, final(): Uint8Array }

    getCipherInfo(name: string): { name: string, keyLength: number, ivLength?: number, mode: string } | undefined

    createHash(algorithm: string): { update(data: Uint8Array): { digest(): Uint8Array } }

    randomBytes(size: number): Uint8Array
}

/**
 * A cipher of PBES2: its name in OpenSSL, its key and IV lengths; a key wrap of AES takes no IV in its parameters
 */
interface Pbes2Cipher {
    name: string
    keyLength: number
    ivLength: number
    wrap?: boolean
}

/**
 * The ciphers PBES2 (RFC 8018) takes, by the object identifiers OpenSSL gives them: those of AES (its key wraps
 * among them), ARIA, Camellia, SM4, DES-EDE and DES-EDE3-CBC. The modes CFB1 and CFB8 of AES take the identifier of
 * CFB, and encrypt as CFB, as OpenSSL does.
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
    ['1.3.14.3.2.17', 'des-ede', 16, 0], ['1.2.840.113549.3.7', 'des-ede3-cbc', 24, 8],
    ['2.16.840.1.101.3.4.1.5', 'id-aes128-wrap', 16, 0, true], ['2.16.840.1.101.3.4.1.25', 'id-aes192-wrap', 24, 0, true], ['2.16.840.1.101.3.4.1.45', 'id-aes256-wrap', 32, 0, true],
    ['2.16.840.1.101.3.4.1.8', 'id-aes128-wrap-pad', 16, 0, true], ['2.16.840.1.101.3.4.1.28', 'id-aes192-wrap-pad', 24, 0, true], ['2.16.840.1.101.3.4.1.48', 'id-aes256-wrap-pad', 32, 0, true]
] as [string, string, number, number, boolean?][]).map(([identifier, name, keyLength, ivLength, wrap]): [string, Pbes2Cipher] => [identifier, {name: name, keyLength: keyLength, ivLength: ivLength, ...wrap ? {wrap: true} : {}}]))

/**
 * The parameters OpenSSL writes for a key wrap in PBES2, where it sets none (an element of no type, which it ignores
 * when it reads them back)
 */
const WRAP_PARAMETERS: Uint8Array = Uint8Array.of(0x3f, 0x80, 0x00, 0x00)

/**
 * The IV of a key wrap of AES, by its name: the default of RFC 3394, or of RFC 5649 with padding
 * @param name
 */
function wrapIv(name: string): Uint8Array {
    return name.endsWith('-pad') ? Uint8Array.of(0xa6, 0x59, 0x59, 0xa6) : new Uint8Array(8).fill(0xa6)
}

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
 * The name OpenSSL writes in the `DEK-Info` for a cipher (its short name): in upper case, but for ChaCha20 and the
 * names of the identifiers of AES (`id-aes128-CCM`, `id-aes128-wrap`)
 * @param name The name of the cipher, in lower case
 */
function dekName(name: string): string {
    if (DEK_NAMES[name]) return DEK_NAMES[name]
    if (!name.startsWith('id-')) return name.toUpperCase()
    return name.replace(/-(ccm|gcm)$/, (mode: string): string => mode.toUpperCase())
}

/**
 * The error of OpenSSL for a passphrase which does not decrypt the key
 */
export function badDecrypt(): Error {
    return nodeError(Error, 'ERR_OSSL_BAD_DECRYPT', 'error:1C800064:Provider routines::bad decrypt')
}

/**
 * The error of the PEM routines of OpenSSL for a block they do not decrypt, where the cipher raised no error of its own
 * (the final of GCM and OCB without their tag)
 */
function pemBadDecrypt(): Error {
    return nodeError(Error, 'ERR_OSSL_PEM_BAD_DECRYPT', 'error:04800065:PEM routines::bad decrypt')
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
    throw nodeError(Error, 'ERR_OSSL_ASN1_CIPHER_HAS_NO_OBJECT_IDENTIFIER', 'error:0680006C:asn1 encoding routines::cipher has no object identifier')
}

/**
 * The error of the key wrap of OpenSSL for data it does not take (without padding: fewer than 16 bytes, or not a
 * multiple of 8)
 */
function invalidInputLength(): Error {
    return nodeError(Error, 'ERR_OSSL_INVALID_INPUT_LENGTH', 'error:1C8000E6:Provider routines::invalid input length')
}

/**
 * The error of the providers of OpenSSL for data the cipher refuses (a key wrap whose check fails, CCM without its tag)
 */
function cipherOperationFailed(): Error {
    return nodeError(Error, 'ERR_OSSL_CIPHER_OPERATION_FAILED', 'error:1C800066:Provider routines::cipher operation failed')
}

/**
 * Check that the key wrap of AES without padding takes some data, as the provider of OpenSSL checks it
 * @param name
 * @param data
 */
function checkWrapped(name: string, data: Uint8Array): void {
    if (!name.endsWith('-pad') && (data.length < 16 || data.length % 8)) throw invalidInputLength()
}

/**
 * Encrypt a PrivateKeyInfo as OpenSSL 3 does: an EncryptedPrivateKeyInfo of PBES2, PBKDF2 with HMAC-SHA256 and
 * 2048 iterations, a salt of 16 random bytes, the cipher of the identifier with a random IV (none for ECB; a key wrap
 * with its default IV, and the parameters OpenSSL writes for it)
 * @param natives
 * @param pkcs8
 * @param cipher
 * @param passphrase
 */
export function encryptPkcs8(natives: KeyEncryptionNatives, pkcs8: Uint8Array, cipher: string, passphrase: Uint8Array): Uint8Array {
    const entry = pbes2Cipher(natives, cipher)
    const salt: Uint8Array = natives.randomBytes(16)
    const iv: Uint8Array = entry.wrap ? wrapIv(entry.name) : entry.ivLength ? natives.randomBytes(entry.ivLength) : new Uint8Array(0)
    const key: Uint8Array = natives.pbkdf2Sync(passphrase, salt, 2048, entry.keyLength, 'sha256')
    if (entry.wrap) checkWrapped(entry.name, pkcs8)
    const encryptor = natives.createCipheriv(entry.name, key, iv.length ? iv : null)
    const encrypted: Uint8Array = Buffer.concat([encryptor.update(pkcs8), encryptor.final()])
    const kdf: Uint8Array = sequence(oid(PBKDF2), sequence(octetString(salt), integer(2048), sequence(oid('1.2.840.113549.2.9'), nullElement())))
    return sequence(sequence(oid(PBES2), sequence(kdf, sequence(oid(entry.identifier), entry.wrap ? WRAP_PARAMETERS : octetString(iv)))), octetString(encrypted))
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
    //The parameters of a key wrap ignored, as OpenSSL ignores them: its default IV
    const cipherIdentifier: DerElement = readElement(encryption.content, 0)
    if (encryption.tag !== TAG.SEQUENCE || cipherIdentifier.tag !== TAG.OID) throw new DerError('Unexpected DER tag')
    const cipher: Pbes2Cipher | undefined = PBES2_CIPHERS[oidText(cipherIdentifier.content)]
    const iv: Uint8Array = cipher?.wrap ? wrapIv(cipher.name) : sequenceOf(encryption, [TAG.OID, TAG.OCTET_STRING])[1].content
    if (!cipher || (!cipher.wrap && iv.length !== cipher.ivLength) || (keyLength !== undefined && keyLength !== cipher.keyLength) || !natives.getCipherInfo(cipher.name)) throw new DerError('Unsupported PBES2 cipher')
    return {salt: fields[0].content, iterations: integerOf(fields[1].content), keyLength: keyLength, prf: prf, cipher: cipher, iv: iv, encrypted: encrypted.content}
}

/**
 * Decrypt an EncryptedPrivateKeyInfo of PBES2 into its PrivateKeyInfo
 * @param natives
 * @param der
 * @param passphrase
 * @throws {Error} The error of OpenSSL for a passphrase which does not decrypt it (its padding wrong, the check of a
 * key wrap failed)
 */
export function decryptPkcs8(natives: KeyEncryptionNatives, der: Uint8Array, passphrase: Uint8Array): Uint8Array {
    const parameters = pbes2Parameters(der, natives)
    if (!parameters.iterations) throw badDecrypt()
    const key: Uint8Array = natives.pbkdf2Sync(passphrase, parameters.salt, parameters.iterations, parameters.cipher.keyLength, parameters.prf)
    try {
        const decryptor = natives.createDecipheriv(parameters.cipher.name, key, parameters.iv.length ? parameters.iv : null)
        return new Uint8Array(Buffer.concat([decryptor.update(parameters.encrypted), decryptor.final()]))
    } catch {
        throw parameters.cipher.wrap ? cipherOperationFailed() : badDecrypt()
    }
}

/**
 * An error of the ASN.1 decoder of OpenSSL (its library 13), as Node.js gives it
 * @param name
 * @param reason
 * @param text
 */
function asn1Error(name: string, reason: number, text: string): Error {
    return nodeError(Error, `ERR_OSSL_ASN1_${name}`, `error:0680${reason.toString(16).toUpperCase().padStart(4, '0')}:asn1 encoding routines::${text}`)
}

/**
 * The header of a DER (or BER) element, as ASN1_get_object of OpenSSL reads it
 */
interface Asn1Header {
    tag: number
    tagClass: number
    constructed: boolean
    indefinite: boolean
    contentStart: number
    length: number
    tooLong: boolean
}

/**
 * The class of the universal tags, and of the context-specific ones
 */
const UNIVERSAL: number = 0x00
const CONTEXT: number = 0x80

/**
 * The bytes of a long of C, which holds the length of an element in OpenSSL: 4 on Windows (LLP64), 8 elsewhere
 */
const LONG_BYTES: number = process.platform === 'win32' ? 4 : 8

/**
 * Read the header of an element as ASN1_get_object and asn1_get_length of OpenSSL do: the tag (high numbers on the
 * bytes which follow, up to INT_MAX >> 7), the length (a long one needs a byte more than its own and fits in a long of
 * LONG_BYTES), indefinite for constructed elements only; a length beyond the bytes is told, not refused
 * (asn1_check_tlen refuses it)
 * @param bytes
 * @param at
 * @param end
 */
function asn1Header(bytes: Uint8Array, at: number, end: number): Asn1Header | Error {
    const headerTooLong = (): Error => asn1Error('HEADER_TOO_LONG', 0x7B, 'header too long')
    let max: number = end - at
    if (max <= 0) return asn1Error('TOO_SMALL', 0xE0, 'too small')
    const first: number = bytes[at]
    const constructed: boolean = (first & 0x20) !== 0
    let p: number = at + 1
    let tag: number = first & 0x1f
    if (--max === 0) return headerTooLong()
    if (tag === 0x1f) {
        let number: number = 0
        while (bytes[p] & 0x80) {
            number = number * 128 + (bytes[p++] & 0x7f)
            if (--max === 0 || number > 0xffffff) return headerTooLong()
        }
        tag = number * 128 + (bytes[p++] & 0x7f)
        if (--max === 0) return headerTooLong()
    }
    max--
    let indefinite: boolean = false
    let length: number = 0
    if (bytes[p] === 0x80) {
        indefinite = true
        p++
    } else {
        let count: number = bytes[p] & 0x7f
        if (bytes[p++] & 0x80) {
            if (max < count + 1) return headerTooLong()
            while (count > 0 && bytes[p] === 0) {
                p++
                count--
            }
            if (count > LONG_BYTES || (count === LONG_BYTES && bytes[p] & 0x80)) return headerTooLong()
            for (; count > 0; count--) length = length * 256 + bytes[p++]
        } else {
            length = count
        }
    }
    if (indefinite && !constructed) return headerTooLong()
    return {tag: tag, tagClass: first & 0xc0, constructed: constructed, indefinite: indefinite, contentStart: p, length: length, tooLong: length > end - p}
}

/**
 * The header of an element of an expected tag, as asn1_check_tlen of OpenSSL checks it: absent when the element is
 * optional and of another tag
 * @param bytes
 * @param at
 * @param end
 * @param tag The tag expected, or -1 for any
 * @param tagClass
 * @param optional
 */
function checkedHeader(bytes: Uint8Array, at: number, end: number, tag: number, tagClass: number, optional: boolean): Asn1Header | Error | 'absent' {
    const header: Asn1Header | Error = asn1Header(bytes, at, end)
    if (header instanceof Error) return header
    if (header.tooLong) return asn1Error('TOO_LONG', 0x9B, 'too long')
    if (tag >= 0 && (header.tag !== tag || header.tagClass !== tagClass)) return optional ? 'absent' : asn1Error('WRONG_TAG', 0xA8, 'wrong tag')
    return header
}

/**
 * Whether the bytes at a place are an end-of-contents (asn1_check_eoc)
 * @param bytes
 * @param at
 * @param length
 */
function isEoc(bytes: Uint8Array, at: number, length: number): boolean {
    return length >= 2 && bytes[at] === 0 && bytes[at + 1] === 0
}

/**
 * The end of the contents of an element of indefinite length (asn1_find_end): its nested elements of indefinite
 * length counted until their end-of-contents
 * @param bytes
 * @param at
 * @param length
 */
function indefiniteEnd(bytes: Uint8Array, at: number, length: number): number | Error {
    let expected: number = 1
    let p: number = at
    while (length > 0) {
        if (isEoc(bytes, p, length)) {
            p += 2
            if (--expected === 0) return p
            length -= 2
            continue
        }
        const header = checkedHeader(bytes, p, p + length, -1, UNIVERSAL, false) as Asn1Header | Error
        if (header instanceof Error) return header
        const start: number = p
        if (header.indefinite) {
            expected++
            p = header.contentStart
        } else {
            p = header.contentStart + header.length
        }
        length -= p - start
    }
    return asn1Error('MISSING_EOC', 0x89, 'missing eoc')
}

/**
 * The parts of a constructed string (asn1_collect): each one read (their tags not checked), nested ones within, an
 * end-of-contents only in the indefinite form; their contents put together
 * @param bytes
 * @param at
 * @param length
 * @param indefinite
 * @param depth
 * @param parts The contents collected
 */
function collectedEnd(bytes: Uint8Array, at: number, length: number, indefinite: boolean, depth: number, parts: Uint8Array[]): number | Error {
    let p: number = at
    while (length > 0) {
        if (isEoc(bytes, p, length)) {
            if (!indefinite) return asn1Error('UNEXPECTED_EOC', 0x9F, 'unexpected eoc')
            return p + 2
        }
        const header = checkedHeader(bytes, p, p + length, -1, UNIVERSAL, false) as Asn1Header | Error
        if (header instanceof Error) return header
        const start: number = p
        if (header.constructed) {
            if (depth >= 5) return asn1Error('NESTED_ASN1_STRING', 0xC5, 'nested asn1 string')
            const inner: number | Error = collectedEnd(bytes, header.contentStart, header.indefinite ? p + length - header.contentStart : header.length, header.indefinite, depth + 1, parts)
            if (inner instanceof Error) return inner
            p = inner
        } else {
            parts.push(bytes.subarray(header.contentStart, header.contentStart + header.length))
            p = header.contentStart + header.length
        }
        length -= p - start
    }
    if (indefinite) return asn1Error('MISSING_EOC', 0x89, 'missing eoc')
    return p
}

/**
 * The checks of the contents of a primitive of a universal type (asn1_ex_c2i: c2i_ASN1_OBJECT, c2i_ibuf…)
 * @param type
 * @param content
 */
function contentError(type: number, content: Uint8Array): Error | undefined {
    const length: number = content.length
    switch (type) {
        case 1:
            return length !== 1 ? asn1Error('BOOLEAN_IS_WRONG_LENGTH', 0x6A, 'boolean is wrong length') : undefined
        case 2:
        case 10: {
            if (!length) return asn1Error('ILLEGAL_ZERO_CONTENT', 0xDE, 'illegal zero content')
            if (length === 1) return undefined
            const negative: number = content[0] & 0x80
            let padded: boolean = content[0] === 0
            if (content[0] === 0xff) padded = content.subarray(1).some((byte: number): boolean => byte !== 0)
            return padded && negative === (content[1] & 0x80) ? asn1Error('ILLEGAL_PADDING', 0xDD, 'illegal padding') : undefined
        }
        case 3:
            if (length < 1) return asn1Error('STRING_TOO_SHORT', 0x98, 'string too short')
            return content[0] > 7 ? asn1Error('INVALID_BIT_STRING_BITS_LEFT', 0xDC, 'invalid bit string bits left') : undefined
        case 5:
            return length ? asn1Error('NULL_IS_WRONG_LENGTH', 0x90, 'null is wrong length') : undefined
        case 6: {
            if (!length || content[length - 1] & 0x80) return asn1Error('INVALID_OBJECT_ENCODING', 0xD8, 'invalid object encoding')
            for (let i: number = 0; i < length; i++) if (content[i] === 0x80 && (!i || !(content[i - 1] & 0x80))) return asn1Error('INVALID_OBJECT_ENCODING', 0xD8, 'invalid object encoding')
            return undefined
        }
        case 23:
            return length < 13 ? asn1Error('UTCTIME_IS_TOO_SHORT', 0xE9, 'utctime is too short') : undefined
        case 24:
            return length < 15 ? asn1Error('GENERALIZEDTIME_IS_TOO_SHORT', 0xE8, 'generalizedtime is too short') : undefined
        case 28:
            return length & 3 ? asn1Error('UNIVERSALSTRING_IS_WRONG_LENGTH', 0xD7, 'universalstring is wrong length') : undefined
        case 30:
            return length & 1 ? asn1Error('BMPSTRING_IS_WRONG_LENGTH', 0xD6, 'bmpstring is wrong length') : undefined
        default:
            return undefined
    }
}

/**
 * A field of a template: its decoder, whether it may be absent
 */
interface Asn1Field {
    decode(bytes: Uint8Array, at: number, end: number, optional: boolean): number | Error | 'absent'
    optional?: boolean
}

/**
 * A primitive of a universal type, or ANY (-1: its type from its tag), as asn1_d2i_ex_primitive decodes it
 * @param type
 * @param implicit The number of its context-specific tag, when it is tagged implicitly
 */
function primitiveField(type: number, implicit?: number): Asn1Field {
    return {
        decode: (bytes: Uint8Array, at: number, end: number, optional: boolean): number | Error | 'absent' => {
            let utype: number = type
            if (type === -1) {
                const any = checkedHeader(bytes, at, end, -1, UNIVERSAL, false) as Asn1Header | Error
                if (any instanceof Error) return any
                utype = any.tagClass !== UNIVERSAL ? -2 : any.tag
            }
            const header = implicit !== undefined ? checkedHeader(bytes, at, end, implicit, CONTEXT, optional) : checkedHeader(bytes, at, end, type === -1 ? (utype === -2 ? -1 : utype) : type, UNIVERSAL, optional)
            if (header === 'absent' || header instanceof Error) return header
            //SEQUENCE, SET and the other classes left encoded
            if (utype === 16 || utype === 17 || utype === -2) {
                if (utype !== -2 && !header.constructed) return asn1Error('TYPE_NOT_CONSTRUCTED', 0x9C, 'type not constructed')
                return header.indefinite ? indefiniteEnd(bytes, header.contentStart, end - header.contentStart) : header.contentStart + header.length
            }
            if (header.constructed) {
                if ([1, 2, 5, 6, 10].includes(utype)) return asn1Error('TYPE_NOT_PRIMITIVE', 0xC3, 'type not primitive')
                const parts: Uint8Array[] = []
                const next: number | Error = collectedEnd(bytes, header.contentStart, header.indefinite ? end - header.contentStart : header.length, header.indefinite, 0, parts)
                if (next instanceof Error) return next
                return contentError(utype, Buffer.concat(parts)) ?? next
            }
            const error: Error | undefined = contentError(utype, bytes.subarray(header.contentStart, header.contentStart + header.length))
            return error ?? header.contentStart + header.length
        }
    }
}

/**
 * A SEQUENCE of fields, as asn1_item_embed_d2i decodes it: its header, each field (the last one read as required when
 * there are bytes left), an end-of-contents in the indefinite form, no bytes after its fields, the required fields
 * present
 * @param fields
 * @param tag
 * @param tagClass
 */
function sequenceField(fields: Asn1Field[], tag: number = 16, tagClass: number = UNIVERSAL): Asn1Field {
    return {
        decode: (bytes: Uint8Array, at: number, end: number, optional: boolean): number | Error | 'absent' => {
            const header = checkedHeader(bytes, at, end, tag, tagClass, optional)
            if (header === 'absent' || header instanceof Error) return header
            if (!header.constructed) return asn1Error('SEQUENCE_NOT_CONSTRUCTED', 0x95, 'sequence not constructed')
            let p: number = header.contentStart
            let length: number = header.indefinite ? end - p : header.length
            let eoc: boolean = header.indefinite
            let index: number = 0
            for (; index < fields.length; index++) {
                if (!length) break
                if (isEoc(bytes, p, length)) {
                    if (!eoc) return asn1Error('UNEXPECTED_EOC', 0x9F, 'unexpected eoc')
                    p += 2
                    length -= 2
                    eoc = false
                    break
                }
                const result: number | Error | 'absent' = fields[index].decode(bytes, p, p + length, index === fields.length - 1 ? false : !!fields[index].optional)
                if (result instanceof Error) return result
                if (result === 'absent') continue
                length -= result - p
                p = result
            }
            if (eoc) {
                if (!isEoc(bytes, p, length)) return asn1Error('MISSING_EOC', 0x89, 'missing eoc')
                p += 2
                length -= 2
            }
            if (!header.indefinite && length) return asn1Error('SEQUENCE_LENGTH_MISMATCH', 0x94, 'sequence length mismatch')
            for (; index < fields.length; index++) if (!fields[index].optional) return asn1Error('FIELD_MISSING', 0x79, 'field missing')
            return header.indefinite ? p : header.contentStart + header.length
        }
    }
}

/**
 * A SET OF (or SEQUENCE OF) items, as asn1_template_noexp_d2i decodes it: its header (of the tag of the set, or of its
 * implicit tag; constructed or not), each item to its end, an end-of-contents in the indefinite form
 * @param item
 * @param tag
 * @param tagClass
 */
function setOfField(item: Asn1Field, tag: number, tagClass: number): Asn1Field {
    return {
        decode: (bytes: Uint8Array, at: number, end: number, optional: boolean): number | Error | 'absent' => {
            const header = checkedHeader(bytes, at, end, tag, tagClass, optional)
            if (header === 'absent' || header instanceof Error) return header
            let p: number = header.contentStart
            let length: number = header.indefinite ? end - p : header.length
            let eoc: boolean = header.indefinite
            while (length > 0) {
                if (isEoc(bytes, p, length)) {
                    if (!eoc) return asn1Error('UNEXPECTED_EOC', 0x9F, 'unexpected eoc')
                    p += 2
                    eoc = false
                    break
                }
                const result: number | Error | 'absent' = item.decode(bytes, p, p + length, false)
                if (result instanceof Error) return result
                length -= (result as number) - p
                p = result as number
            }
            if (eoc) return asn1Error('MISSING_EOC', 0x89, 'missing eoc')
            return p
        }
    }
}

/**
 * The template of an attribute in OpenSSL (X509_ATTRIBUTE): its type, a SET OF its values (any)
 */
const ATTRIBUTE: Asn1Field = sequenceField([primitiveField(6), setOfField(primitiveField(-1), 17, UNIVERSAL)])

/**
 * The template of a PrivateKeyInfo in OpenSSL (PKCS8_PRIV_KEY_INFO of crypto/asn1/p8_pkey.c): its version, its algorithm
 * (an identifier, any parameters), its key, its attributes ([0], a SET OF them), its public key ([1], a BIT STRING of
 * RFC 5958)
 */
const PRIVATE_KEY_INFO: Asn1Field = sequenceField([
    primitiveField(2),
    sequenceField([primitiveField(6), {...primitiveField(-1), optional: true}]),
    primitiveField(4),
    {...setOfField(ATTRIBUTE, 0, CONTEXT), optional: true},
    {
        optional: true,
        decode: (bytes: Uint8Array, at: number, end: number, optional: boolean): number | Error | 'absent' => {
            const result: number | Error | 'absent' = PUBLIC_KEY.decode(bytes, at, end, optional)
            if (typeof result === 'number') publicKeyRead = true
            return result
        }
    }
])

/**
 * The public key of a PrivateKeyInfo ([1], a BIT STRING), and whether the last one decoded has one
 */
const PUBLIC_KEY: Asn1Field = primitiveField(3, 1)
let publicKeyRead: boolean = false

/**
 * The error OpenSSL gives for the PrivateKeyInfo a wrong passphrase decrypted into (any bytes where the padding let them
 * through, or a mode without padding), as d2i_PKCS8_PRIV_KEY_INFO decodes it with its template: undefined for bytes of
 * its structure (the runtime reads their key)
 * @param bytes
 */
export function privateKeyInfoError(bytes: Uint8Array): Error | undefined {
    publicKeyRead = false
    const result: number | Error | 'absent' = PRIVATE_KEY_INFO.decode(bytes, 0, bytes.length, false)
    if (result instanceof Error) return result
    //Then the callback of the structure: the versions 1 and 2 (0 and 1) only, a public key in the version 2 only
    const outer = asn1Header(bytes, 0, bytes.length) as Asn1Header
    const version = asn1Header(bytes, outer.contentStart, bytes.length) as Asn1Header
    const value: number = version.length === 1 ? bytes[version.contentStart] : -1
    return value === 1 || value === 0 && !publicKeyRead ? undefined : asn1Error('AUX_ERROR', 0x64, 'aux error')
}

/**
 * The key of the legacy encryption: EVP_BytesToKey with MD5, one iteration, a salt of 8 bytes
 * @param natives
 * @param passphrase
 * @param salt
 * @param keyLength
 */
function legacyKey(natives: KeyEncryptionNatives, passphrase: Uint8Array, salt: Uint8Array, keyLength: number): Uint8Array {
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
 * The salt of the legacy encryption: the first 8 bytes of the buffer of the IV, as OpenSSL reads it (a shorter IV, of
 * the key wrap with padding, followed by zeros)
 * @param iv
 */
function legacySalt(iv: Uint8Array): Uint8Array {
    const salt: Uint8Array = new Uint8Array(8)
    salt.set(iv.subarray(0, 8))
    return salt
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
 * Decrypt the body of a PEM block of the legacy encryption, as PEM_do_header of OpenSSL does: the body in one update,
 * without the tag of an authenticated mode (which the PEM block has not: CCM refuses the data, GCM and OCB fail at
 * their end, ChaCha20-Poly1305 gives its stream)
 * @param natives
 * @param body
 * @param encryption
 * @param passphrase
 * @throws {Error} The error of OpenSSL for a passphrase which does not decrypt it (its padding wrong, the check of a
 * key wrap failed), or a mode it does not decrypt without a tag
 */
export function decryptLegacy(natives: KeyEncryptionNatives, body: Uint8Array, encryption: { cipher: string, keyLength: number, iv: Uint8Array }, passphrase: Uint8Array): Uint8Array {
    const mode: string | undefined = natives.getCipherInfo(encryption.cipher)?.mode
    if (mode === 'ccm') throw cipherOperationFailed()
    if (mode === 'gcm' || mode === 'ocb') throw pemBadDecrypt()
    const key: Uint8Array = legacyKey(natives, passphrase, legacySalt(encryption.iv), encryption.keyLength)
    try {
        //ChaCha20-Poly1305: its stream, ChaCha20 from the block 1
        const decryptor = encryption.cipher === 'chacha20-poly1305'
            ? natives.createDecipheriv('chacha20', key, Buffer.concat([Uint8Array.of(1, 0, 0, 0), encryption.iv]))
            : natives.createDecipheriv(encryption.cipher, key, encryption.iv)
        return new Uint8Array(Buffer.concat([decryptor.update(body), decryptor.final()]))
    } catch {
        throw mode === 'wrap' ? cipherOperationFailed() : badDecrypt()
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
 * Encrypt the body of a PEM block with the legacy encryption, as PEM_ASN1_write_bio of OpenSSL does: its headers and
 * its encrypted body; any cipher with an IV, the random IV of its length. The authenticated modes encrypt without
 * their tag, in the lengths their provider sets (CCM takes the first 7 bytes of the IV and a tag of 12 bytes, OCB a
 * tag of 16). The key wrap with padding has an IV of 4 bytes: OpenSSL takes the other 4 bytes of the salt from its
 * buffer, which it does not set; they are zeros here, as OpenSSL reads them, so that the block is read back.
 * @param natives
 * @param body
 * @param cipher
 * @param passphrase
 */
export function encryptLegacy(natives: KeyEncryptionNatives, body: Uint8Array, cipher: string, passphrase: Uint8Array): { headers: Map<string, string>, body: Uint8Array } {
    const info = legacyCipher(natives, cipher)
    const iv: Uint8Array = natives.randomBytes(info.ivLength)
    const key: Uint8Array = legacyKey(natives, passphrase, legacySalt(iv), info.keyLength)
    if (info.mode === 'wrap') checkWrapped(info.name, body)
    const encryptor = info.mode === 'ccm'
        ? natives.createCipheriv(info.name, key, iv.subarray(0, 7), {authTagLength: 12})
        : natives.createCipheriv(info.name, key, iv, info.mode === 'ocb' ? {authTagLength: 16} : undefined)
    const headers: Map<string, string> = new Map([['Proc-Type', '4,ENCRYPTED'], ['DEK-Info', `${dekName(info.name)},${Buffer.from(iv).toString('hex').toUpperCase()}`]])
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
