import {checkedInfo, CIPHER_NAMES, cipherEntry, type CipherEntry} from './ciphers/CipherTable.js'
import {nodeError, type NodeError} from './internal/NodeErrors.js'
import {recordRuntimeList, RUNTIME_CIPHERS} from './internal/RuntimeLists.js'

/**
 * The package's ciphers, loaded when one of them is first used
 */
export type CipherImplementations = Pick<typeof import('./ciphers/Ciphers.js'), 'createCipheriv' | 'createDecipheriv'>

/**
 * The node:crypto functions the patch replaces
 */
export interface PatchedCrypto {
    createCipheriv: (...args: any[]) => any
    createDecipheriv: (...args: any[]) => any
    getCiphers: () => string[]
    getCipherInfo: (nameOrNid: string | number, options?: { keyLength?: number, ivLength?: number }) => unknown
}

/**
 * The names OpenSSL gives ciphers BoringSSL (Bun) has under other names, by their names in lower case: the alias and
 * the native cipher
 */
const ALIASES: ReadonlyMap<string, { name: string, native: string }> = new Map([
    ['aes128', 'aes-128-cbc'], ['aes192', 'aes-192-cbc'], ['aes256', 'aes-256-cbc'], ['des3', 'des-ede3-cbc'],
    ['des-ede3-ecb', 'des-ede3'], ['des-ede-ecb', 'des-ede'],
    ['id-aes128-GCM', 'aes-128-gcm'], ['id-aes192-GCM', 'aes-192-gcm'], ['id-aes256-GCM', 'aes-256-gcm']
].map(([name, native]: string[]): [string, { name: string, native: string }] => [name.toLowerCase(), {name: name, native: native}]))

/**
 * The ciphers of Node.js the executables leave out on purpose, by their names in lower case
 */
const UNSUPPORTED: ReadonlySet<string> = new Set([
    'des-ede-cfb', 'des-ede-ofb', 'des-ede3-cfb', 'des-ede3-cfb1', 'des-ede3-cfb8', 'des-ede3-ofb', 'des3-wrap', 'id-smime-alg-cms3deswrap'
])

/**
 * The mark of a patched node:crypto
 */
const PATCHED: unique symbol = Symbol.for('lakutata.cryptoCompat')

/**
 * The error of a cipher left out of the executables: its code the one of an unknown cipher, its message the reason
 * @param name
 */
function unsupportedCipher(name: string): NodeError {
    return nodeError(Error, 'ERR_CRYPTO_UNKNOWN_CIPHER', `The cipher ${name} is not available in the executables compiled by Bun: Triple DES in this mode is obsolete. Use AES-GCM or ChaCha20-Poly1305`)
}

/**
 * A function with the shape of the native one it replaces, so that the patch is not seen: its name and its length,
 * its own symbols (the arguments util.promisify resolves to), and no prototype (a method, as the native functions of
 * Bun have none)
 * @param native The native function
 * @param call The implementation, given the receiver and the arguments
 */
export function shaped(native: (...args: any[]) => any, call: (self: unknown, args: any[]) => any): (...args: any[]) => any {
    const name: string = native.name
    const wrapper: (...args: any[]) => any = {
        [name](this: unknown, ...args: any[]): any {
            return call(this, args)
        }
    }[name]
    for (const symbol of Object.getOwnPropertySymbols(native)) Object.defineProperty(wrapper, symbol, Object.getOwnPropertyDescriptor(native, symbol)!)
    return Object.defineProperty(wrapper, 'length', {value: native.length})
}

/**
 * Patch node:crypto (its module object, shared by every import and require in the thread) with the ciphers its
 * runtime lacks: the package's ciphers, implemented in JavaScript; the OpenSSL names of ciphers the runtime has under
 * other names; and, for the ciphers left out on purpose, an error that gives the reason. The ciphers the runtime has
 * stay native. It runs at the start of executables compiled by Bun (@lakutata/builder), in each thread, before the
 * application code; a second run does nothing.
 * @param crypto The node:crypto module object
 * @param load Loads the package's ciphers; called when one of them is first used
 */
export function patchCrypto(crypto: PatchedCrypto, load: () => CipherImplementations): void {
    if ((crypto as unknown as Record<symbol, unknown>)[PATCHED]) return
    const native: PatchedCrypto = {createCipheriv: crypto.createCipheriv, createDecipheriv: crypto.createDecipheriv, getCiphers: crypto.getCiphers, getCipherInfo: crypto.getCipherInfo}
    const nativeNames: string[] = native.getCiphers.call(crypto)
    recordRuntimeList(crypto, RUNTIME_CIPHERS, nativeNames)
    const has: Set<string> = new Set(nativeNames.map((name: string): string => name.toLowerCase()))
    let implementations: CipherImplementations | undefined
    //Where a cipher goes: native, the package, a native cipher by its other name, or an error
    const route = (algorithm: unknown): 'native' | 'package' | 'unsupported' | { native: string } => {
        if (typeof algorithm !== 'string') return 'native'
        const name: string = algorithm.toLowerCase()
        if (has.has(name)) return 'native'
        if (cipherEntry(name)) return 'package'
        const alias: { name: string, native: string } | undefined = ALIASES.get(name)
        if (alias && has.has(alias.native)) return {native: alias.native}
        if (UNSUPPORTED.has(name)) return 'unsupported'
        return 'native'
    }
    const creation = (decrypt: boolean): (...args: any[]) => any => {
        const nativeCreate: (...args: any[]) => any = decrypt ? native.createDecipheriv : native.createCipheriv
        return shaped(nativeCreate, (self: unknown, args: any[]): any => {
            const to: ReturnType<typeof route> = route(args[0])
            if (to === 'package') {
                implementations ??= load()
                return decrypt ? implementations.createDecipheriv(args[0], args[1], args[2], args[3]) : implementations.createCipheriv(args[0], args[1], args[2], args[3])
            }
            if (to === 'unsupported') throw unsupportedCipher(args[0])
            if (to !== 'native') return Reflect.apply(nativeCreate, self, [to.native, ...args.slice(1)])
            return Reflect.apply(nativeCreate, self, args)
        })
    }
    const names: string[] = [
        ...nativeNames,
        ...CIPHER_NAMES.filter((name: string): boolean => !has.has(name.toLowerCase())),
        ...[...ALIASES.values()].filter((alias: { name: string, native: string }): boolean => has.has(alias.native) && !has.has(alias.name.toLowerCase())).map((alias: { name: string, native: string }): string => alias.name)
    ].sort()
    crypto.createCipheriv = creation(false)
    crypto.createDecipheriv = creation(true)
    crypto.getCiphers = shaped(native.getCiphers, (): string[] => [...names])
    crypto.getCipherInfo = shaped(native.getCipherInfo, (self: unknown, args: any[]): unknown => {
        //The native checks of the arguments first
        const info: unknown = Reflect.apply(native.getCipherInfo, self, args)
        if (info !== undefined) return info
        const [nameOrNid, options] = args as [string | number, { keyLength?: number, ivLength?: number } | undefined]
        if (typeof nameOrNid === 'string') {
            const alias: { name: string, native: string } | undefined = ALIASES.get(nameOrNid.toLowerCase())
            if (alias && has.has(alias.native)) return Reflect.apply(native.getCipherInfo, self, [alias.native, ...args.slice(1)])
        }
        const entry: CipherEntry | undefined = cipherEntry(nameOrNid)
        if (!entry || has.has(entry.info.name)) return undefined
        return checkedInfo(entry, options?.keyLength, options?.ivLength)
    })
    Object.defineProperty(crypto, PATCHED, {value: true})
}
