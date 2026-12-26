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
     * The length of its initialization vector in bytes; absent for ECB, which takes none.
     */
    ivLength?: number
    /**
     * The length of its key in bytes.
     */
    keyLength: number
    /**
     * Its mode: `'ccm'`, `'ocb'`, `'xts'`, `'stream'`, `'wrap'`, or the mode of a block cipher (`'ecb'`, `'cbc'`, `'cfb'`, `'ofb'`,
     * `'ctr'`).
     */
    mode: 'ccm' | 'ocb' | 'xts' | 'stream' | 'wrap' | 'ecb' | 'cbc' | 'cfb' | 'ofb' | 'ctr'
}

/**
 * The kinds of the ciphers of the package
 */
export type CipherKind = 'chacha20-poly1305' | 'chacha20' | 'ccm' | 'wrap' | 'wrap-pad' | 'sm4' | 'aes' | 'ocb' | 'xts'

/**
 * A cipher of the package: its kind and its information (without its implementation, loaded when it is used)
 */
export interface CipherEntry {
    kind: CipherKind
    info: CompatCipherInfo
    /**
     * The mode of a block cipher where its information names another (CFB1 and CFB8 are CFB there)
     */
    blockMode?: 'cfb1' | 'cfb8'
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
//AES-OCB (RFC 7253)
for (const [bits, nid] of [[128, 958], [192, 959], [256, 960]]) register([`aes-${bits}-ocb`], {kind: 'ocb', info: {mode: 'ocb', name: `aes-${bits}-ocb`, nid: nid, blockSize: 16, ivLength: 12, keyLength: bits / 8}})
//AES-XTS: two AES keys
register(['aes-128-xts'], {kind: 'xts', info: {mode: 'xts', name: 'aes-128-xts', nid: 913, blockSize: 1, ivLength: 16, keyLength: 32}})
register(['aes-256-xts'], {kind: 'xts', info: {mode: 'xts', name: 'aes-256-xts', nid: 914, blockSize: 1, ivLength: 16, keyLength: 64}})
//AES in the modes of CFB some runtimes lack (CFB1, CFB8; CFB with a 192-bit key), on the runtime's ECB
for (const [bits, cfb, cfb1, cfb8] of [[128, 421, 650, 653], [192, 425, 651, 654], [256, 429, 652, 655]]) {
    const keyLength: number = bits / 8
    register([`aes-${bits}-cfb`], {kind: 'aes', info: {mode: 'cfb', name: `aes-${bits}-cfb`, nid: cfb, blockSize: 1, ivLength: 16, keyLength: keyLength}})
    register([`aes-${bits}-cfb1`], {kind: 'aes', blockMode: 'cfb1', info: {mode: 'cfb', name: `aes-${bits}-cfb1`, nid: cfb1, blockSize: 1, ivLength: 16, keyLength: keyLength}})
    register([`aes-${bits}-cfb8`], {kind: 'aes', blockMode: 'cfb8', info: {mode: 'cfb', name: `aes-${bits}-cfb8`, nid: cfb8, blockSize: 1, ivLength: 16, keyLength: keyLength}})
}
//SM4 in the modes OpenSSL gives it, under its names and object identifiers (the plain name is CBC)
register(['sm4-ecb', '1.2.156.10197.1.104.1'], {kind: 'sm4', info: {mode: 'ecb', name: 'sm4-ecb', nid: 1133, blockSize: 16, keyLength: 16}})
register(['sm4-cbc', 'sm4', '1.2.156.10197.1.104.2'], {kind: 'sm4', info: {mode: 'cbc', name: 'sm4-cbc', nid: 1134, blockSize: 16, ivLength: 16, keyLength: 16}})
register(['sm4-ofb', 'sm4-ofb128', '1.2.156.10197.1.104.3'], {kind: 'sm4', info: {mode: 'ofb', name: 'sm4-ofb', nid: 1135, blockSize: 1, ivLength: 16, keyLength: 16}})
register(['sm4-cfb', 'sm4-cfb128', '1.2.156.10197.1.104.4'], {kind: 'sm4', info: {mode: 'cfb', name: 'sm4-cfb', nid: 1137, blockSize: 1, ivLength: 16, keyLength: 16}})
register(['sm4-ctr', '1.2.156.10197.1.104.7'], {kind: 'sm4', info: {mode: 'ctr', name: 'sm4-ctr', nid: 1139, blockSize: 1, ivLength: 16, keyLength: 16}})
//The names node:crypto lists (getCiphers()): not the aliases and the object identifiers OpenSSL takes besides
for (const hidden of ['1.2.156.10197.1.104.1', '1.2.156.10197.1.104.2', '1.2.156.10197.1.104.3', 'sm4-ofb128', 'sm4-cfb128', '1.2.156.10197.1.104.4', '1.2.156.10197.1.104.7']) (CIPHER_NAMES as string[]).splice((CIPHER_NAMES as string[]).indexOf(hidden), 1)
;(CIPHER_NAMES as string[]).sort()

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
 * checks them (AES-CCM takes IVs of 7 to 13 bytes, AES-OCB of 1 to 15; the other ciphers, their own length)
 * @param entry
 * @param keyLength
 * @param ivLength
 */
export function checkedInfo(entry: CipherEntry, keyLength: number | undefined, ivLength: number | undefined): CompatCipherInfo | undefined {
    const info: CompatCipherInfo = {...entry.info}
    if (keyLength !== undefined && keyLength !== info.keyLength) return undefined
    if (ivLength !== undefined) {
        if (info.mode === 'ccm' ? ivLength < 7 || ivLength > 13 : info.mode === 'ocb' ? ivLength < 1 || ivLength > 15 : ivLength !== (info.ivLength ?? 0)) return undefined
        //A cipher without an IV (ECB) is described without one
        if (info.ivLength !== undefined) info.ivLength = ivLength
    }
    return info
}
