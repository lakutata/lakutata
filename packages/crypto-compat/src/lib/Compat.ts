/**
 * node:crypto with the algorithms of the package where the runtime lacks them, for a library to call in any runtime
 * (Node.js, Bun, Electron, the executables of @lakutata/builder): the runtime's own node:crypto where it lacks none or
 * is patched already (the executables); else a copy patched in contained mode, which changes nothing of node:crypto,
 * of the prototypes of the runtime or of its globals. The implementations are compiled from the code the executables
 * use when first needed, so that importing the module costs little and no file of the package is looked for.
 */
import nodeCrypto from 'node:crypto'
import {createRequire} from 'node:module'
import nodeUtil from 'node:util'
import {type CipherImplementations, patchCrypto, type PatchedCrypto} from './Patch.js'
import {type HashImplementations, patchHashes, type PatchedHashCrypto} from './HashPatch.js'
import {type KeyImplementations, patchKeys, type PatchedKeyCrypto, type PatchedKeyUtil} from './KeyPatch.js'
import {CIPHER_NAMES, cipherEntry} from './ciphers/CipherTable.js'
import {DIGEST_NAMES, type JsDigest} from './hashes/HashTable.js'
import {JS_CURVES} from './keys/Routing.js'
import {runtimeVerifiesDsa} from './keys/Dsa.js'
import {implementationsCode} from '../executable/ImplementationsCode.js'

type AnyFunction = (...args: any[]) => any

/**
 * The functions of node:crypto a compatible node:crypto gives, each with the algorithms of the package
 */
type CompatFunctions = Pick<typeof nodeCrypto,
    'createCipheriv' | 'createDecipheriv' | 'getCiphers' | 'getCipherInfo' |
    'createHash' | 'createHmac' | 'getHashes' | 'pbkdf2' | 'pbkdf2Sync' | 'hkdf' | 'hkdfSync' |
    'generateKeyPair' | 'generateKeyPairSync' | 'createPrivateKey' | 'createPublicKey' | 'createSecretKey' |
    'sign' | 'verify' | 'diffieHellman' | 'publicEncrypt' | 'privateDecrypt' | 'privateEncrypt' | 'publicDecrypt' |
    'getCurves' | 'randomBytes' | 'timingSafeEqual' | 'scrypt' | 'scryptSync' | 'KeyObject' | 'constants'>

/**
 * A node:crypto with the algorithms of the package where the runtime lacks them: its one-shot functions, and the export
 * of key objects as a function. The key objects it makes are for its own functions: give them to the functions of
 * node:crypto exported (PEM, DER or JWK), as the runtime may not know their types.
 */
export interface CompatCrypto extends CompatFunctions {
    /**
     * `crypto.hash()`, where the runtime has it (Node.js 21.7 and later, Bun, Electron).
     */
    hash?: (algorithm: string, data: string | NodeJS.ArrayBufferView, options?: BufferEncoding | 'buffer' | { outputEncoding?: BufferEncoding | 'buffer', outputLength?: number }) => string | Buffer

    /**
     * `key.export(options)` of a key object of this node:crypto or of the runtime: a private key of the runtime may be
     * encrypted with a cipher the runtime lacks.
     * @param key The key object.
     * @param options The options of `keyObject.export()`: the type, the format (PEM, DER or JWK), the cipher and the
     * passphrase of a private key.
     * @returns The key encoded: a string (PEM), a Buffer (DER) or a JSON Web Key.
     */
    exportKey(key: nodeCrypto.KeyObject, options?: nodeCrypto.KeyExportOptions<'pem' | 'der'> | nodeCrypto.JwkKeyExportOptions): string | Buffer | nodeCrypto.JsonWebKey
}

/**
 * The names of the functions of a compatible node:crypto
 */
const FUNCTIONS: readonly (keyof CompatFunctions | 'hash')[] = [
    'createCipheriv', 'createDecipheriv', 'getCiphers', 'getCipherInfo', 'createHash', 'createHmac', 'hash', 'getHashes',
    'pbkdf2', 'pbkdf2Sync', 'hkdf', 'hkdfSync', 'generateKeyPair', 'generateKeyPairSync', 'createPrivateKey',
    'createPublicKey', 'createSecretKey', 'sign', 'verify', 'diffieHellman', 'publicEncrypt', 'privateDecrypt',
    'privateEncrypt', 'publicDecrypt', 'getCurves', 'randomBytes', 'timingSafeEqual', 'scrypt', 'scryptSync'
]

/**
 * The public keys of the types of the package, which a runtime lacking the type does not read (SPKI, base64)
 */
const PROBE_KEYS: readonly string[] = [
    //Ed448, X448, RSA-PSS (512 bits)
    'MEMwBQYDK2VxAzoAN/JzTgXyBpgBOTN16shAIPuqOdELP+yfJQYHd2dxjUzBmHOMVK0kWzzFNys3mMuEKJaCKvl/I8kA',
    'MEIwBQYDK2VvAzkA2Skr14I//UTT6wvnZhsBEFXIQ4yLQNEHB2x5LrWs3TeVKw7cwdmGgFLfxSM+gpywWk47gWkQfnw=',
    'MFowCwYJKoZIhvcNAQEKA0sAMEgCQQCgoF5fYKC/kk6LxNnnzdIzaW7suwWmhtEIw0j6fFcxo3yoZy+5pKNYsbRA3xW4kfp2JP4Yv4nSB5DrzUiIUvFVAgMBAAE='
]

/**
 * The marks of a node:crypto patched (the executables)
 */
const MARKS: readonly symbol[] = [Symbol.for('lakutata.cryptoCompat'), Symbol.for('lakutata.cryptoCompat.hashes'), Symbol.for('lakutata.cryptoCompat.keys')]

/**
 * Whether a runtime's node:crypto lacks an algorithm of the package: a cipher, a digest (listed or made), a curve, a
 * key type, the signatures of DSA
 * @param crypto
 */
export function runtimeLacksAlgorithms(crypto: typeof nodeCrypto): boolean {
    //A cipher by any of its names (OpenSSL 3.0 does not list the names aes128-wrap-pad… of the wraps with padding)
    const ciphers: Set<string> = new Set(crypto.getCiphers().map((name: string): string => name.toLowerCase()))
    if (CIPHER_NAMES.some((name: string): boolean => !ciphers.has(name.toLowerCase()) && !ciphers.has(cipherEntry(name)!.info.name.toLowerCase()))) return true
    const hashes: Set<string> = new Set(crypto.getHashes().map((name: string): string => name.toLowerCase()))
    for (const digest of Object.keys(DIGEST_NAMES) as JsDigest[]) {
        if (hashes.has(digest)) continue
        try {
            crypto.createHash(digest, digest.startsWith('shake') ? {outputLength: 16} : undefined)
        } catch {
            return true
        }
    }
    const curves: Set<string> = new Set(crypto.getCurves())
    if ([...JS_CURVES].some((curve: string): boolean => !curves.has(curve))) return true
    try {
        for (const key of PROBE_KEYS) crypto.createPublicKey({key: Buffer.from(key, 'base64'), format: 'der', type: 'spki'})
    } catch {
        return true
    }
    return !runtimeVerifiesDsa(crypto as never)
}

/**
 * The implementations, compiled from their code once
 */
let implementations: { ciphers: CipherImplementations, hashes: HashImplementations, keys: KeyImplementations } | undefined

/**
 * The implementations, compiled when first needed: their code requires the built-in modules of the runtime only
 */
function load(): NonNullable<typeof implementations> {
    if (implementations) return implementations
    if (!implementationsCode) throw new Error('The implementations of @lakutata/crypto-compat are not built (scripts/workers.mjs)')
    //The built-in modules: by process.getBuiltinModule, else by a require of any directory
    //node-compat: process.getBuiltinModule (optional: createRequire where the runtime lacks it)
    const ofRuntime: ((id: string) => unknown) | undefined = (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule
    const builtin = (name: string): unknown => ofRuntime?.call(process, name) ?? createRequire(process.execPath)(name)
    const module: { exports: Record<string, unknown> } = {exports: {}}
    new Function('module', 'exports', 'require', implementationsCode)(module, module.exports, builtin)
    return implementations = module.exports as unknown as NonNullable<typeof implementations>
}

/**
 * The view of a node:crypto: its functions and the export of key objects
 * @param crypto
 * @param exportKey
 */
function view(crypto: Record<string, unknown>, exportKey: CompatCrypto['exportKey']): CompatCrypto {
    const compat: Record<string, unknown> = {KeyObject: crypto.KeyObject, constants: crypto.constants, exportKey: exportKey}
    for (const name of FUNCTIONS) {
        const value: unknown = crypto[name]
        if (typeof value === 'function') compat[name] = (value as AnyFunction).bind(crypto)
    }
    return Object.freeze(compat) as unknown as CompatCrypto
}

/**
 * The compatible node:crypto, made once
 */
let compat: CompatCrypto | undefined

/**
 * A copy of node:crypto patched in contained mode with the algorithms of the package
 * @param crypto
 */
export function containedCrypto(crypto: typeof nodeCrypto = nodeCrypto): CompatCrypto {
    const copy: Record<string, unknown> = {...crypto}
    patchCrypto(copy as unknown as PatchedCrypto, (): CipherImplementations => load().ciphers)
    patchHashes(copy as unknown as PatchedHashCrypto, (): HashImplementations => load().hashes, {contained: true})
    //No util.types nor threads to patch: a stand-in of util, no classes of threads
    const util: PatchedKeyUtil = {types: {...nodeUtil.types}, inspect: nodeUtil.inspect} as unknown as PatchedKeyUtil
    patchKeys(copy as unknown as PatchedKeyCrypto, util, {}, (): KeyImplementations => load().keys, {contained: true})
    return view(copy, copy.exportKey as CompatCrypto['exportKey'])
}

/**
 * The node:crypto to call for the algorithms of `@lakutata/crypto-compat` in any runtime: the runtime's own where it has
 * them all, or where it is patched (the executables of `@lakutata/builder`); else a copy of `node:crypto` with the
 * algorithms the runtime lacks (Bun, Electron), which changes nothing of `node:crypto` itself. Its key objects are for
 * its own functions: give them to other code exported (PEM, DER or JWK).
 * @returns The compatible node:crypto, the same at each call.
 * @example
 * ```typescript
 * import {compatCrypto} from '@lakutata/crypto-compat'
 *
 * const crypto = compatCrypto()
 * //Ed448 and SM3 in Bun and Electron too, which lack them
 * const {privateKey, publicKey} = crypto.generateKeyPairSync('ed448')
 * const signature: Buffer = crypto.sign(null, Buffer.from('message'), privateKey)
 * console.log(crypto.verify(null, Buffer.from('message'), publicKey, signature))
 * //true
 * console.log(crypto.createHash('sm3').update('abc').digest('hex'))
 * //66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0
 * console.log(typeof crypto.exportKey(publicKey, {type: 'spki', format: 'pem'}))
 * //string
 * ```
 */
export function compatCrypto(): CompatCrypto {
    if (compat) return compat
    const patched: boolean = MARKS.every((mark: symbol): boolean => !!(nodeCrypto as unknown as Record<symbol, unknown>)[mark])
    if (patched || !runtimeLacksAlgorithms(nodeCrypto)) return compat = view(nodeCrypto as unknown as Record<string, unknown>, (key: nodeCrypto.KeyObject, options?: unknown): string | Buffer | nodeCrypto.JsonWebKey => (key.export as AnyFunction)(options))
    return compat = containedCrypto()
}
