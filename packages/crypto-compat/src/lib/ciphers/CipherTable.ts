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
     * Its mode: `'ccm'`, `'gcm'`, `'ocb'`, `'xts'`, `'stream'`, `'wrap'`, or the mode of a block cipher (`'ecb'`, `'cbc'`,
     * `'cfb'`, `'ofb'`, `'ctr'`).
     */
    mode: 'ccm' | 'gcm' | 'ocb' | 'xts' | 'stream' | 'wrap' | 'ecb' | 'cbc' | 'cfb' | 'ofb' | 'ctr'
}

/**
 * The kinds of the ciphers of the package
 */
export type CipherKind = 'chacha20-poly1305' | 'chacha20' | 'ccm' | 'gcm' | 'wrap' | 'wrap-pad' | 'block' | 'ocb' | 'xts'

/**
 * The block ciphers of the modes (AES on the runtime's ECB, the others in JavaScript)
 */
export type BlockAlgorithm = 'aes' | 'aria' | 'camellia' | 'sm4'

/**
 * A cipher of the package: its kind and its information (without its implementation, loaded when it is used)
 */
export interface CipherEntry {
    kind: CipherKind
    info: CompatCipherInfo
    /**
     * The block cipher of a mode of block ciphers, of CCM and of GCM (AES when absent)
     */
    algorithm?: BlockAlgorithm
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
 * @param names The names node:crypto lists (getCiphers())
 * @param entry
 * @param hidden The aliases and the object identifiers OpenSSL takes besides, which node:crypto does not list
 */
function register(names: string[], entry: CipherEntry, hidden: string[] = []): void {
    for (const name of [...names, ...hidden]) (CIPHER_TABLE as Map<string, CipherEntry>).set(name.toLowerCase(), entry)
    ;(CIPHER_NAMES as string[]).push(...names)
}

register(['chacha20-poly1305'], {kind: 'chacha20-poly1305', info: {mode: 'stream', name: 'chacha20-poly1305', nid: 1018, ivLength: 12, keyLength: 32}})
register(['chacha20'], {kind: 'chacha20', info: {mode: 'stream', name: 'chacha20', nid: 1019, ivLength: 16, keyLength: 32}})
//AES-CCM and the key wraps of AES, under the object identifiers of NIST (2.16.840.1.101.3.4.1) too
for (const [bits, ccm, wrap, wrapPad, arc] of [[128, 896, 788, 897, 0], [192, 899, 789, 900, 20], [256, 902, 790, 903, 40]]) {
    const keyLength: number = bits / 8
    register([`aes-${bits}-ccm`, `id-aes${bits}-CCM`], {kind: 'ccm', info: {mode: 'ccm', name: `id-aes${bits}-ccm`, nid: ccm, blockSize: 1, ivLength: 12, keyLength: keyLength}}, [`2.16.840.1.101.3.4.1.${arc + 7}`])
    //The names of the provider of OpenSSL too (aes-128-wrap), which Node.js 24.24 takes and writes in the DEK-Info
    register([`aes${bits}-wrap`, `id-aes${bits}-wrap`], {kind: 'wrap', info: {mode: 'wrap', name: `id-aes${bits}-wrap`, nid: wrap, blockSize: 8, ivLength: 8, keyLength: keyLength}}, [`2.16.840.1.101.3.4.1.${arc + 5}`, `aes-${bits}-wrap`])
    register([`aes${bits}-wrap-pad`, `id-aes${bits}-wrap-pad`], {kind: 'wrap-pad', info: {mode: 'wrap', name: `id-aes${bits}-wrap-pad`, nid: wrapPad, blockSize: 8, ivLength: 4, keyLength: keyLength}}, [`2.16.840.1.101.3.4.1.${arc + 8}`, `aes-${bits}-wrap-pad`])
}
//AES-OCB (RFC 7253)
for (const [bits, nid] of [[128, 958], [192, 959], [256, 960]]) register([`aes-${bits}-ocb`], {kind: 'ocb', info: {mode: 'ocb', name: `aes-${bits}-ocb`, nid: nid, blockSize: 16, ivLength: 12, keyLength: bits / 8}})
//AES-XTS: two AES keys; the object identifiers of IEEE 1619 (1.3.111.2.1619.0.1)
register(['aes-128-xts'], {kind: 'xts', info: {mode: 'xts', name: 'aes-128-xts', nid: 913, blockSize: 1, ivLength: 16, keyLength: 32}}, ['1.3.111.2.1619.0.1.1'])
register(['aes-256-xts'], {kind: 'xts', info: {mode: 'xts', name: 'aes-256-xts', nid: 914, blockSize: 1, ivLength: 16, keyLength: 64}}, ['1.3.111.2.1619.0.1.2'])
//AES in the modes of CFB some runtimes lack (CFB1, CFB8; CFB with a 192-bit key), on the runtime's ECB; CFB under
//its object identifier of NIST too
for (const [bits, cfb, cfb1, cfb8, arc] of [[128, 421, 650, 653, 0], [192, 425, 651, 654, 20], [256, 429, 652, 655, 40]]) {
    const keyLength: number = bits / 8
    register([`aes-${bits}-cfb`], {kind: 'block', algorithm: 'aes', info: {mode: 'cfb', name: `aes-${bits}-cfb`, nid: cfb, blockSize: 1, ivLength: 16, keyLength: keyLength}}, [`2.16.840.1.101.3.4.1.${arc + 4}`])
    register([`aes-${bits}-cfb1`], {kind: 'block', algorithm: 'aes', blockMode: 'cfb1', info: {mode: 'cfb', name: `aes-${bits}-cfb1`, nid: cfb1, blockSize: 1, ivLength: 16, keyLength: keyLength}})
    register([`aes-${bits}-cfb8`], {kind: 'block', algorithm: 'aes', blockMode: 'cfb8', info: {mode: 'cfb', name: `aes-${bits}-cfb8`, nid: cfb8, blockSize: 1, ivLength: 16, keyLength: keyLength}})
}
//SM4 in the modes OpenSSL gives it, under its names and object identifiers (the plain name is CBC)
register(['sm4-ecb'], {kind: 'block', algorithm: 'sm4', info: {mode: 'ecb', name: 'sm4-ecb', nid: 1133, blockSize: 16, keyLength: 16}}, ['1.2.156.10197.1.104.1'])
register(['sm4-cbc', 'sm4'], {kind: 'block', algorithm: 'sm4', info: {mode: 'cbc', name: 'sm4-cbc', nid: 1134, blockSize: 16, ivLength: 16, keyLength: 16}}, ['1.2.156.10197.1.104.2'])
register(['sm4-ofb'], {kind: 'block', algorithm: 'sm4', info: {mode: 'ofb', name: 'sm4-ofb', nid: 1135, blockSize: 1, ivLength: 16, keyLength: 16}}, ['sm4-ofb128', '1.2.156.10197.1.104.3'])
register(['sm4-cfb'], {kind: 'block', algorithm: 'sm4', info: {mode: 'cfb', name: 'sm4-cfb', nid: 1137, blockSize: 1, ivLength: 16, keyLength: 16}}, ['sm4-cfb128', '1.2.156.10197.1.104.4'])
register(['sm4-ctr'], {kind: 'block', algorithm: 'sm4', info: {mode: 'ctr', name: 'sm4-ctr', nid: 1139, blockSize: 1, ivLength: 16, keyLength: 16}}, ['1.2.156.10197.1.104.7'])

/**
 * The modes of ARIA and Camellia, by the information OpenSSL gives them: [mode, blockSize, ivLength]
 */
const MODES: Record<string, ['ecb' | 'cbc' | 'cfb' | 'ofb' | 'ctr' | 'ccm' | 'gcm', number, number | undefined]> = {
    ecb: ['ecb', 16, undefined], cbc: ['cbc', 16, 16], cfb: ['cfb', 1, 16], cfb1: ['cfb', 1, 16], cfb8: ['cfb', 1, 16], ofb: ['ofb', 1, 16], ctr: ['ctr', 1, 16], ccm: ['ccm', 1, 12], gcm: ['gcm', 1, 12]
}

/**
 * Register a mode of ARIA or Camellia
 * @param algorithm
 * @param bits
 * @param mode
 * @param nid
 * @param hidden Its object identifier, and any alias OpenSSL takes besides
 * @param listed Its other names node:crypto lists
 */
function registerMode(algorithm: 'aria' | 'camellia', bits: number, mode: string, nid: number, hidden: string[], listed: string[] = []): void {
    const [infoMode, blockSize, ivLength] = MODES[mode]
    const name: string = `${algorithm}-${bits}-${mode}`
    const kind: CipherKind = infoMode === 'ccm' || infoMode === 'gcm' ? infoMode : 'block'
    register([name, ...listed], {
        kind: kind,
        algorithm: algorithm,
        ...mode === 'cfb1' || mode === 'cfb8' ? {blockMode: mode} : {},
        info: {mode: infoMode, name: name, nid: nid, blockSize: blockSize, ...ivLength ? {ivLength: ivLength} : {}, keyLength: bits / 8}
    }, hidden)
}

//ARIA (RFC 5794): its modes, the names aria128… of CBC, the object identifiers of RFC 5794 (1.2.410.200046.1.1)
for (const [index, bits] of [128, 192, 256].entries()) {
    const nids: Record<string, number> = [
        {ecb: 1065, cbc: 1066, cfb: 1067, ofb: 1068, ctr: 1069, cfb1: 1080, cfb8: 1083, ccm: 1120, gcm: 1123},
        {ecb: 1070, cbc: 1071, cfb: 1072, ofb: 1073, ctr: 1074, cfb1: 1081, cfb8: 1084, ccm: 1121, gcm: 1124},
        {ecb: 1075, cbc: 1076, cfb: 1077, ofb: 1078, ctr: 1079, cfb1: 1082, cfb8: 1085, ccm: 1122, gcm: 1125}
    ][index]
    const identifiers: Record<string, number> = {ecb: 1 + index * 5, cbc: 2 + index * 5, cfb: 3 + index * 5, ofb: 4 + index * 5, ctr: 5 + index * 5, gcm: 34 + index, ccm: 37 + index}
    for (const mode of Object.keys(nids)) registerMode('aria', bits, mode, nids[mode], identifiers[mode] ? [`1.2.410.200046.1.1.${identifiers[mode]}`] : [], mode === 'cbc' ? [`aria${bits}`] : [])
}
//Camellia (RFC 3713): its modes, the names camellia128… of CBC, the object identifiers of CBC (RFC 3657) and of the
//other modes (0.3.4401.5.3.1.9)
for (const [index, bits] of [128, 192, 256].entries()) {
    const nids: Record<string, number> = [
        {ecb: 754, cbc: 751, cfb: 757, ofb: 766, ctr: 963, cfb1: 760, cfb8: 763},
        {ecb: 755, cbc: 752, cfb: 758, ofb: 767, ctr: 967, cfb1: 761, cfb8: 764},
        {ecb: 756, cbc: 753, cfb: 759, ofb: 768, ctr: 971, cfb1: 762, cfb8: 765}
    ][index]
    const identifiers: Record<string, string> = {ecb: `0.3.4401.5.3.1.9.${1 + index * 20}`, cbc: `1.2.392.200011.61.1.1.1.${2 + index}`, ofb: `0.3.4401.5.3.1.9.${3 + index * 20}`, cfb: `0.3.4401.5.3.1.9.${4 + index * 20}`, ctr: `0.3.4401.5.3.1.9.${9 + index * 20}`}
    for (const mode of Object.keys(nids)) registerMode('camellia', bits, mode, nids[mode], identifiers[mode] ? [identifiers[mode]] : [], mode === 'cbc' ? [`camellia${bits}`] : [])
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
 * checks them (CCM takes IVs of 7 to 13 bytes, OCB of 1 to 15, GCM of any length; the other ciphers, their own length)
 * @param entry
 * @param keyLength
 * @param ivLength
 */
export function checkedInfo(entry: CipherEntry, keyLength: number | undefined, ivLength: number | undefined): CompatCipherInfo | undefined {
    const info: CompatCipherInfo = {...entry.info}
    if (keyLength !== undefined && keyLength !== info.keyLength) return undefined
    if (ivLength !== undefined) {
        //GCM takes any length there (Node.js does not check it), and describes a length of 0 as none
        if (info.mode === 'gcm') {
            if (ivLength) info.ivLength = ivLength
            else delete info.ivLength
            return info
        }
        if (info.mode === 'ccm' ? ivLength < 7 || ivLength > 13 : info.mode === 'ocb' ? ivLength < 1 || ivLength > 15 : ivLength !== (info.ivLength ?? 0)) return undefined
        //A cipher without an IV (ECB) is described without one
        if (info.ivLength !== undefined) info.ivLength = ivLength
    }
    return info
}
