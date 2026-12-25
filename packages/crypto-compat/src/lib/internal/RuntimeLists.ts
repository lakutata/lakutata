/**
 * The ciphers and the digests of the runtime itself, recorded on node:crypto by the patches before they replace
 * getCiphers() and getHashes(): the other patches read what the runtime lacks whichever ran first
 */

/**
 * The names of the runtime's getCiphers()
 */
export const RUNTIME_CIPHERS: unique symbol = Symbol.for('lakutata.cryptoCompat.runtimeCiphers')

/**
 * The names of the runtime's getHashes()
 */
export const RUNTIME_HASHES: unique symbol = Symbol.for('lakutata.cryptoCompat.runtimeHashes')

/**
 * Record a list of the runtime on node:crypto, once
 * @param crypto
 * @param key
 * @param names
 */
export function recordRuntimeList(crypto: object, key: symbol, names: readonly string[]): void {
    if (!Object.hasOwn(crypto, key)) Object.defineProperty(crypto, key, {value: Object.freeze([...names])})
}

/**
 * A list of the runtime in lower case: the one a patch recorded, or the one the runtime gives (no patch replaced it)
 * @param crypto
 * @param key
 * @param list
 */
export function runtimeList(crypto: object, key: symbol, list: () => string[]): Set<string> {
    const recorded: readonly string[] | undefined = (crypto as Record<symbol, readonly string[] | undefined>)[key]
    return new Set((recorded ?? list()).map((name: string): string => name.toLowerCase()))
}
