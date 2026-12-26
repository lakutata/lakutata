import {type CipherGCM, createCipheriv, createDecipheriv, type DecipherGCM, hkdfSync, randomBytes, scrypt as scryptCallback, type ScryptOptions, timingSafeEqual} from 'node:crypto'
import {compatCrypto, type CompatCrypto} from '@lakutata/crypto-compat/compat'
import {DecryptionFailedException} from '../exceptions/DecryptionFailedException.js'
import {assertKey} from '../lib/AssertKey.js'

/**
 * The algorithms of the encryption with a key or a password: AES-256-GCM (the default), ChaCha20-Poly1305, and SM4
 * (in CBC, authenticated by HMAC-SM3, for the Chinese commercial cryptography)
 */
export type EncryptionAlgorithm = 'aes-256-gcm' | 'chacha20-poly1305' | 'sm4'

/**
 * The options of {@link encryptByKey} and {@link encryptByPassword}
 */
export interface EncryptionOptions {
    /**
     * The algorithm: `'aes-256-gcm'` by default, `'chacha20-poly1305'`, or `'sm4'`. The decryption reads it from the
     * encrypted data.
     */
    algorithm?: EncryptionAlgorithm
}

/**
 * The versions of the encrypted data: the key derivation and the algorithm. The versions after the first two put
 * their number into their derivation, so that a key and a salt never give the same key to two algorithms
 */
const VERSIONS = {
    key: {'aes-256-gcm': 1, 'chacha20-poly1305': 3, 'sm4': 5},
    password: {'aes-256-gcm': 2, 'chacha20-poly1305': 4, 'sm4': 6}
} as const

const SALT_LENGTH: number = 16
const IV_LENGTH: number = 12
const TAG_LENGTH: number = 16
const HEADER_LENGTH: number = 1 + SALT_LENGTH + IV_LENGTH
const KEY_LENGTH: number = 32

/**
 * SM4 in CBC, authenticated by HMAC-SM3: its IV, its MAC, its keys (16 bytes to encrypt, 32 to authenticate)
 */
const SM4_IV_LENGTH: number = 16
const SM4_MAC_LENGTH: number = 32
const SM4_KEY_LENGTH: number = 16
const SM4_MAC_KEY_LENGTH: number = 32

/**
 * The iterations of PBKDF2-HMAC-SM3 of the passwords (version 6), stored in the encrypted data: the figure of OWASP
 * for PBKDF2-HMAC-SHA256; the data read take at most MAX_ITERATIONS
 */
const SM4_ITERATIONS: number = 600000
const MAX_ITERATIONS: number = 10000000

/**
 * The scrypt parameters of the password versions (about 16 MB and a few tens of milliseconds)
 */
const SCRYPT_OPTIONS: ScryptOptions = {N: 16384, r: 8, p: 1}

/**
 * The info of HKDF and the prefix of the salts of the passwords of a version (the first two keep their own)
 * @param version
 */
function label(version: number): string {
    return version === 1 ? 'lakutata-encryption' : `lakutata-encryption-${version}`
}

/**
 * The node:crypto of the algorithms the runtime may lack (ChaCha20-Poly1305, SM4, SM3)
 */
function compat(): CompatCrypto {
    return compatCrypto()
}

/**
 * The key of a message: derived from the key with the salt of the message (HKDF-SHA256; HKDF-SM3 for SM4)
 * @param version
 * @param key
 * @param salt
 * @param length
 */
function deriveKey(version: number, key: string | Uint8Array, salt: Uint8Array, length: number = KEY_LENGTH): Buffer {
    if (version === VERSIONS.key.sm4) return Buffer.from(compat().hkdfSync('sm3', key, salt, label(version), length))
    return Buffer.from(hkdfSync('sha256', key, salt, label(version), length))
}

/**
 * The key of a message: derived from the password with the salt of the message (scrypt; PBKDF2-HMAC-SM3 for SM4)
 * @param version
 * @param password
 * @param salt
 * @param iterations The iterations of PBKDF2
 */
function derivePasswordKey(version: number, password: string | Uint8Array, salt: Uint8Array, iterations: number = SM4_ITERATIONS): Promise<Buffer> {
    const input: Buffer = version === VERSIONS.password['aes-256-gcm'] ? Buffer.from(salt) : Buffer.concat([Buffer.from(label(version)), salt])
    return new Promise((resolve, reject): void => {
        const done = (error: Error | null, key: Buffer): void => error ? reject(error) : resolve(key)
        if (version === VERSIONS.password.sm4) compat().pbkdf2(password, input, iterations, SM4_KEY_LENGTH + SM4_MAC_KEY_LENGTH, 'sm3', done)
        else scryptCallback(password, input, KEY_LENGTH, SCRYPT_OPTIONS, done)
    })
}

/**
 * Encrypt with a key of an authenticated cipher (AES-256-GCM, ChaCha20-Poly1305): version, salt, iv, tag and
 * ciphertext, base64url encoded
 * @param version
 * @param salt
 * @param key
 * @param data
 */
function seal(version: number, salt: Buffer, key: Buffer, data: string | Uint8Array): string {
    const iv: Buffer = randomBytes(IV_LENGTH)
    const header: Buffer = Buffer.concat([Buffer.from([version]), salt, iv])
    const cipher = aeadCipher(version, key, iv)
    //The header is authenticated too
    cipher.setAAD(header)
    const ciphertext: Buffer = Buffer.concat([cipher.update(data), cipher.final()])
    return Buffer.concat([header, cipher.getAuthTag(), ciphertext]).toString('base64url')
}

/**
 * The cipher of an authenticated version
 * @param version
 * @param key
 * @param iv
 */
function aeadCipher(version: number, key: Buffer, iv: Buffer): CipherGCM {
    if (version === 1 || version === 2) return createCipheriv('aes-256-gcm', key, iv)
    return compat().createCipheriv('chacha20-poly1305', key, iv, {authTagLength: TAG_LENGTH}) as unknown as CipherGCM
}

/**
 * The parts of encrypted data of an authenticated cipher (undefined: not encrypted data of the version)
 * @param buffer
 */
function aeadParts(buffer: Buffer): { header: Buffer, salt: Buffer, iv: Buffer, tag: Buffer, ciphertext: Buffer } | undefined {
    if (buffer.length < HEADER_LENGTH + TAG_LENGTH) return undefined
    return {
        header: buffer.subarray(0, HEADER_LENGTH),
        salt: buffer.subarray(1, 1 + SALT_LENGTH),
        iv: buffer.subarray(1 + SALT_LENGTH, HEADER_LENGTH),
        tag: buffer.subarray(HEADER_LENGTH, HEADER_LENGTH + TAG_LENGTH),
        ciphertext: buffer.subarray(HEADER_LENGTH + TAG_LENGTH)
    }
}

/**
 * Decrypt the parts of an authenticated cipher with a key (undefined: the key does not decrypt them, or they were
 * changed)
 * @param version
 * @param part
 * @param key
 */
function open(version: number, part: { header: Buffer, iv: Buffer, tag: Buffer, ciphertext: Buffer }, key: Buffer): Buffer | undefined {
    try {
        const decipher = version === 1 || version === 2 ? createDecipheriv('aes-256-gcm', key, part.iv) : compat().createDecipheriv('chacha20-poly1305', key, part.iv, {authTagLength: TAG_LENGTH}) as unknown as DecipherGCM
        decipher.setAAD(part.header)
        decipher.setAuthTag(part.tag)
        return Buffer.concat([decipher.update(part.ciphertext), decipher.final()])
    } catch {
        return undefined
    }
}

/**
 * Encrypt with SM4 in CBC and authenticate with HMAC-SM3 (encrypt then MAC): the header (version, the iterations of
 * a password, salt, iv), the MAC of the header and the ciphertext, then the ciphertext, base64url encoded
 * @param prefix The version and the iterations of a password
 * @param salt
 * @param keys The key of SM4 then the key of the MAC
 * @param data
 */
function sealSm4(prefix: Buffer, salt: Buffer, keys: Buffer, data: string | Uint8Array): string {
    const iv: Buffer = randomBytes(SM4_IV_LENGTH)
    const header: Buffer = Buffer.concat([prefix, salt, iv])
    const cipher = compat().createCipheriv('sm4-cbc', keys.subarray(0, SM4_KEY_LENGTH), iv)
    const ciphertext: Buffer = Buffer.concat([cipher.update(typeof data === 'string' ? Buffer.from(data, 'utf8') : data), cipher.final()])
    const mac: Buffer = compat().createHmac('sm3', keys.subarray(SM4_KEY_LENGTH)).update(header).update(ciphertext).digest()
    return Buffer.concat([header, mac, ciphertext]).toString('base64url')
}

/**
 * The parts of data encrypted with SM4 (undefined: not encrypted data of the version)
 * @param buffer
 * @param prefixLength The length of the version and the iterations of a password
 */
function sm4Parts(buffer: Buffer, prefixLength: number): { header: Buffer, salt: Buffer, iv: Buffer, mac: Buffer, ciphertext: Buffer } | undefined {
    const headerLength: number = prefixLength + SALT_LENGTH + SM4_IV_LENGTH
    //One block of ciphertext at least
    if (buffer.length < headerLength + SM4_MAC_LENGTH + 16 || (buffer.length - headerLength - SM4_MAC_LENGTH) % 16) return undefined
    return {
        header: buffer.subarray(0, headerLength),
        salt: buffer.subarray(prefixLength, prefixLength + SALT_LENGTH),
        iv: buffer.subarray(prefixLength + SALT_LENGTH, headerLength),
        mac: buffer.subarray(headerLength, headerLength + SM4_MAC_LENGTH),
        ciphertext: buffer.subarray(headerLength + SM4_MAC_LENGTH)
    }
}

/**
 * Decrypt the parts of SM4 with keys, once their MAC matches (undefined: the keys do not decrypt them, or they were
 * changed)
 * @param part
 * @param keys
 */
function openSm4(part: { header: Buffer, iv: Buffer, mac: Buffer, ciphertext: Buffer }, keys: Buffer): Buffer | undefined {
    const mac: Buffer = compat().createHmac('sm3', keys.subarray(SM4_KEY_LENGTH)).update(part.header).update(part.ciphertext).digest()
    if (!timingSafeEqual(mac, part.mac)) return undefined
    try {
        const decipher = compat().createDecipheriv('sm4-cbc', keys.subarray(0, SM4_KEY_LENGTH), part.iv)
        return Buffer.concat([decipher.update(part.ciphertext), decipher.final()])
    } catch {
        return undefined
    }
}

/**
 * The bytes of encrypted data and its version (0: none)
 * @param encrypted
 */
function versionOf(encrypted: string): { buffer: Buffer, version: number } {
    const buffer: Buffer = typeof encrypted === 'string' ? Buffer.from(encrypted, 'base64url') : Buffer.alloc(0)
    return {buffer: buffer, version: buffer.length ? buffer[0] : 0}
}

/**
 * The algorithm of the options, checked
 * @param options
 */
function algorithmOf(options: EncryptionOptions | undefined): EncryptionAlgorithm {
    const algorithm: unknown = options?.algorithm ?? 'aes-256-gcm'
    if (algorithm !== 'aes-256-gcm' && algorithm !== 'chacha20-poly1305' && algorithm !== 'sm4') throw new TypeError(`Unknown encryption algorithm: ${String(algorithm)} (aes-256-gcm, chacha20-poly1305 or sm4)`)
    return algorithm
}

/**
 * Encrypt data with a secret key, by authenticated encryption: the output is confidential and tamper-proof. The
 * algorithm is AES-256-GCM by default; ChaCha20-Poly1305 or SM4 (in CBC, authenticated by HMAC-SM3, for the Chinese
 * commercial cryptography) by `options.algorithm`, in every runtime (Node.js, Bun, Electron). Each call derives a fresh
 * key from the key and a random 16-byte salt (HKDF-SHA256; HKDF-SM3 for SM4) and uses a random IV, so encrypting the
 * same data twice gives different outputs. The {@link Crypt} provider does the same with configured keys and key
 * rotation.
 *
 * The key must be random (see {@link generateSecret}): its derivation is fast, so a password used as a key is open to
 * brute force; use {@link encryptByPassword} for passwords. The function refuses an empty key, but does not check
 * the key's length or strength otherwise.
 * @param data The data to encrypt: a string (encrypted as its UTF-8 bytes) or bytes.
 * @param key The secret key: a string (used as its UTF-8 bytes, not decoded from base64) or bytes, not empty; 32
 * random bytes recommended.
 * @param options `algorithm`: `'aes-256-gcm'` (the default), `'chacha20-poly1305'` or `'sm4'`.
 * @returns The encrypted data, base64url encoded without padding: 1 version byte (which names the algorithm), the
 * salt, the IV, the authentication tag (16 bytes; the 32-byte HMAC-SM3 for SM4) and the ciphertext. AES-256-GCM and
 * ChaCha20-Poly1305 add 45 bytes to the data, SM4 65 to 80 (its blocks), before base64url.
 * @throws {RangeError} When the key is empty.
 * @throws {TypeError} When the algorithm is not one of these.
 * @example
 * ```typescript
 * import {decryptByKey, encryptByKey, generateSecret} from 'lakutata/security'
 *
 * const key: string = process.env.CRYPT_KEY ?? generateSecret()
 * const encrypted: string = encryptByKey('card ending 4242', key)
 * console.log(decryptByKey(encrypted, key).toString('utf8'))
 * //SM4 and HMAC-SM3, where a project requires the Chinese commercial cryptography
 * const sm4: string = encryptByKey('card ending 4242', key, {algorithm: 'sm4'})
 * console.log(decryptByKey(sm4, key).toString('utf8'))
 * ```
 */
export function encryptByKey(data: string | Uint8Array, key: string | Uint8Array, options?: EncryptionOptions): string {
    assertKey(key)
    const version: number = VERSIONS.key[algorithmOf(options)]
    const salt: Buffer = randomBytes(SALT_LENGTH)
    if (version === VERSIONS.key.sm4) return sealSm4(Buffer.from([version]), salt, deriveKey(version, key, salt, SM4_KEY_LENGTH + SM4_MAC_KEY_LENGTH), data)
    return seal(version, salt, deriveKey(version, key, salt), data)
}

/**
 * Decrypt data encrypted by {@link encryptByKey} (or the {@link Crypt} provider), with one key or with several tried in
 * order (key rotation: the current key first, then the previous ones). The algorithm is the one the data was
 * encrypted with.
 * @param encrypted The encrypted data, base64url as {@link encryptByKey} returns it.
 * @param keys The key, or the keys to try: strings (used as their UTF-8 bytes) or bytes, none empty.
 * @returns The decrypted bytes (call `.toString('utf8')` for a string).
 * @throws {DecryptionFailedException} When no key decrypts the data, or it was changed, truncated or not produced by
 * {@link encryptByKey} (data encrypted by {@link encryptByPassword} included).
 * @throws {RangeError} When a key is empty.
 * @example
 * ```typescript
 * import {decryptByKey, DecryptionFailedException} from 'lakutata/security'
 *
 * declare const encrypted: string
 * declare const currentKey: string
 * declare const previousKey: string
 *
 * try {
 *     const secret: string = decryptByKey(encrypted, [currentKey, previousKey]).toString('utf8')
 *     console.log(secret)
 * } catch (error) {
 *     if (error instanceof DecryptionFailedException) console.log('Changed, or encrypted with an unknown key')
 * }
 * ```
 */
export function decryptByKey(encrypted: string, keys: string | Uint8Array | (string | Uint8Array)[]): Buffer {
    const candidates: (string | Uint8Array)[] = Array.isArray(keys) ? keys : [keys]
    candidates.forEach(assertKey)
    const {buffer, version} = versionOf(encrypted)
    if (version === VERSIONS.key.sm4) {
        const part: ReturnType<typeof sm4Parts> = sm4Parts(buffer, 1)
        for (const key of part ? candidates : []) {
            const decrypted: Buffer | undefined = openSm4(part!, deriveKey(version, key, part!.salt, SM4_KEY_LENGTH + SM4_MAC_KEY_LENGTH))
            if (decrypted) return decrypted
        }
    } else if (version === VERSIONS.key['aes-256-gcm'] || version === VERSIONS.key['chacha20-poly1305']) {
        const part: ReturnType<typeof aeadParts> = aeadParts(buffer)
        for (const key of part ? candidates : []) {
            const decrypted: Buffer | undefined = open(version, part!, deriveKey(version, key, part!.salt))
            if (decrypted) return decrypted
        }
    }
    throw new DecryptionFailedException('The data cannot be decrypted')
}

/**
 * Encrypt data with a password chosen by a person, by authenticated encryption with a key derived from the password
 * and a random 16-byte salt, off the main thread. The derivation is scrypt (N = 16384, r = 8, p = 1: about 16 MB of
 * memory and a few tens of milliseconds per call) with AES-256-GCM (the default) or ChaCha20-Poly1305; PBKDF2-HMAC-SM3
 * (600,000 iterations, stored in the data) with SM4 (in CBC, authenticated by HMAC-SM3). The slow derivation makes
 * guessing the password costly; a strong password still matters. For a random key, {@link encryptByKey} is faster. To
 * check a login password, use {@link PasswordHash} instead.
 * @param data The data to encrypt: a string (encrypted as its UTF-8 bytes) or bytes.
 * @param password The password: a string (used as its UTF-8 bytes) or bytes. Its length is not checked.
 * @param options `algorithm`: `'aes-256-gcm'` (the default), `'chacha20-poly1305'` or `'sm4'`.
 * @returns The encrypted data, base64url encoded without padding, in the format of {@link encryptByKey} with another
 * version byte (for SM4, the 4 bytes of the iterations after it): the two are not interchangeable.
 * @throws {TypeError} When the algorithm is not one of these.
 * @example
 * ```typescript
 * import {decryptByPassword, encryptByPassword} from 'lakutata/security'
 *
 * const encrypted: string = await encryptByPassword('backup contents', 'a long passphrase of the user')
 * console.log((await decryptByPassword(encrypted, 'a long passphrase of the user')).toString('utf8'))
 * ```
 */
export async function encryptByPassword(data: string | Uint8Array, password: string | Uint8Array, options?: EncryptionOptions): Promise<string> {
    const version: number = VERSIONS.password[algorithmOf(options)]
    const salt: Buffer = randomBytes(SALT_LENGTH)
    if (version === VERSIONS.password.sm4) {
        const prefix: Buffer = Buffer.alloc(5)
        prefix[0] = version
        prefix.writeUInt32BE(SM4_ITERATIONS, 1)
        return sealSm4(prefix, salt, await derivePasswordKey(version, password, salt, SM4_ITERATIONS), data)
    }
    return seal(version, salt, await derivePasswordKey(version, password, salt), data)
}

/**
 * Decrypt data encrypted by {@link encryptByPassword}, deriving the key from the password and the salt stored in the
 * data (the same derivation and cost: the algorithm and, for SM4, the iterations are read from the data).
 * @param encrypted The encrypted data, base64url as {@link encryptByPassword} returns it.
 * @param password The password it was encrypted with: a string (used as its UTF-8 bytes) or bytes.
 * @returns The decrypted bytes (call `.toString('utf8')` for a string).
 * @throws {DecryptionFailedException} When the password is wrong, or the data was changed, truncated or not produced
 * by {@link encryptByPassword} (data encrypted by {@link encryptByKey} included).
 * @example
 * ```typescript
 * import {decryptByPassword, DecryptionFailedException} from 'lakutata/security'
 *
 * declare const encrypted: string
 * declare const passphrase: string
 *
 * try {
 *     console.log((await decryptByPassword(encrypted, passphrase)).toString('utf8'))
 * } catch (error) {
 *     if (error instanceof DecryptionFailedException) console.log('Wrong passphrase, or changed data')
 * }
 * ```
 */
export async function decryptByPassword(encrypted: string, password: string | Uint8Array): Promise<Buffer> {
    const {buffer, version} = versionOf(encrypted)
    let decrypted: Buffer | undefined
    if (version === VERSIONS.password.sm4) {
        const part: ReturnType<typeof sm4Parts> = sm4Parts(buffer, 5)
        const iterations: number = part ? buffer.readUInt32BE(1) : 0
        if (part && iterations >= 1 && iterations <= MAX_ITERATIONS) decrypted = openSm4(part, await derivePasswordKey(version, password, part.salt, iterations))
    } else if (version === VERSIONS.password['aes-256-gcm'] || version === VERSIONS.password['chacha20-poly1305']) {
        const part: ReturnType<typeof aeadParts> = aeadParts(buffer)
        if (part) decrypted = open(version, part, await derivePasswordKey(version, password, part.salt))
    }
    if (decrypted) return decrypted
    throw new DecryptionFailedException('The data cannot be decrypted')
}
