/**
 * The information {@link getCipherInfo} returns about a cipher, as `crypto.getCipherInfo` in Node.js returns it
 */
export interface CompatCipherInfo {
    /**
     * The name OpenSSL gives the cipher (`'id-aes128-ccm'` for `'aes-128-ccm'`).
     */
    name: string
    /**
     * Its numeric identifier in OpenSSL.
     */
    nid: number
    /**
     * Its block size in bytes; absent for stream ciphers.
     */
    blockSize?: number
    /**
     * The length of its initialization vector in bytes.
     */
    ivLength: number
    /**
     * The length of its key in bytes.
     */
    keyLength: number
    /**
     * Its mode: `'ccm'`, `'stream'` or `'wrap'`.
     */
    mode: 'ccm' | 'stream' | 'wrap'
}

/**
 * The kinds of the ciphers of the package
 */
export type CipherKind = 'chacha20-poly1305' | 'chacha20' | 'ccm' | 'wrap' | 'wrap-pad'

/**
 * A cipher of the package: its kind and its information (without its implementation, loaded when it is used)
 */
export interface CipherEntry {
    kind: CipherKind
    info: CompatCipherInfo
}

/**
 * The ciphers, by their names in lower case
 */
export const CIPHER_TABLE: ReadonlyMap<string, CipherEntry> = new Map()

/**
 * The names of the ciphers, as node:crypto lists them (its getCiphers()), sorted
 */
export const CIPHER_NAMES: readonly string[] = []

/**
 * Register a cipher under its names
 * @param names
 * @param entry
 */
function register(names: string[], entry: CipherEntry): void {
    for (const name of names) {
        (CIPHER_TABLE as Map<string, CipherEntry>).set(name.toLowerCase(), entry)
        ;(CIPHER_NAMES as string[]).push(name)
    }
}

register(['chacha20-poly1305'], {kind: 'chacha20-poly1305', info: {mode: 'stream', name: 'chacha20-poly1305', nid: 1018, ivLength: 12, keyLength: 32}})
register(['chacha20'], {kind: 'chacha20', info: {mode: 'stream', name: 'chacha20', nid: 1019, ivLength: 16, keyLength: 32}})
for (const [bits, ccm, wrap, wrapPad] of [[128, 896, 788, 897], [192, 899, 789, 900], [256, 902, 790, 903]]) {
    const keyLength: number = bits / 8
    register([`aes-${bits}-ccm`, `id-aes${bits}-CCM`], {kind: 'ccm', info: {mode: 'ccm', name: `id-aes${bits}-ccm`, nid: ccm, blockSize: 1, ivLength: 12, keyLength: keyLength}})
    register([`aes${bits}-wrap`, `id-aes${bits}-wrap`], {kind: 'wrap', info: {mode: 'wrap', name: `id-aes${bits}-wrap`, nid: wrap, blockSize: 8, ivLength: 8, keyLength: keyLength}})
    register([`aes${bits}-wrap-pad`, `id-aes${bits}-wrap-pad`], {kind: 'wrap-pad', info: {mode: 'wrap', name: `id-aes${bits}-wrap-pad`, nid: wrapPad, blockSize: 8, ivLength: 4, keyLength: keyLength}})
}
(CIPHER_NAMES as string[]).sort()

/**
 * The entry of a cipher by its name (in any case) or its numeric identifier
 * @param nameOrNid
 */
export function cipherEntry(nameOrNid: string | number): CipherEntry | undefined {
    if (typeof nameOrNid === 'string') return CIPHER_TABLE.get(nameOrNid.toLowerCase())
    for (const entry of CIPHER_TABLE.values()) if (entry.info.nid === nameOrNid) return entry
    return undefined
}

/**
 * The information of a cipher, checked against the key and IV lengths given, as `crypto.getCipherInfo` of Node.js
 * checks them (AES-CCM takes IVs of 7 to 13 bytes; the other ciphers, their own length)
 * @param entry
 * @param keyLength
 * @param ivLength
 */
export function checkedInfo(entry: CipherEntry, keyLength: number | undefined, ivLength: number | undefined): CompatCipherInfo | undefined {
    const info: CompatCipherInfo = {...entry.info}
    if (keyLength !== undefined && keyLength !== info.keyLength) return undefined
    if (ivLength !== undefined) {
        if (info.mode === 'ccm' ? ivLength < 7 || ivLength > 13 : ivLength !== info.ivLength) return undefined
        info.ivLength = ivLength
    }
    return info
}
