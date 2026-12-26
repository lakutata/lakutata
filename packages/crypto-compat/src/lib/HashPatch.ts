/**
 * The patch of node:crypto with the digests the runtime lacks (SM3): crypto.createHash, crypto.createHmac,
 * crypto.hash, crypto.getHashes (with the digests the runtime has and does not list), the deprecated constructors
 * crypto.Hash and crypto.Hmac, and PBKDF2 and HKDF on these digests. The other names go to the
 * runtime at once; the implementations are loaded when a name is first one of them. Their hash objects are made from
 * the prototypes of the runtime's (`instanceof crypto.Hash` holds, their streams are the same), whose methods are
 * patched (the objects of the package first) when the first one is made.
 */
import {shaped} from './Patch.js'
import {DIGEST_NAMES, type JsDigest, lackedDigest} from './hashes/HashTable.js'
import type * as Hashes from './hashes/Hashes.js'
import {recordRuntimeList, RUNTIME_HASHES} from './internal/RuntimeLists.js'

/**
 * The implementations, loaded when a name is first one of their digests
 */
export type HashImplementations = typeof Hashes

type HashState = Hashes.HashState
type AnyFunction = (...args: any[]) => any

/**
 * The node:crypto functions the patch replaces
 */
export interface PatchedHashCrypto {
    createHash: AnyFunction
    createHmac: AnyFunction
    getHashes: () => string[]
    hash?: AnyFunction
    Hash?: AnyFunction
    Hmac?: AnyFunction
    pbkdf2: AnyFunction
    pbkdf2Sync: AnyFunction
    hkdf?: AnyFunction
    hkdfSync?: AnyFunction
}

/**
 * The digests node:crypto lists that some runtimes create without listing them (Bun lists neither BLAKE2s nor SHAKE),
 * with the options that create them without a warning
 */
const UNLISTED_DIGESTS: readonly [string, object?][] = [['blake2s256'], ['shake128', {outputLength: 16}], ['shake256', {outputLength: 32}]]

/**
 * The mark of node:crypto patched with the digests
 */
const PATCHED: unique symbol = Symbol.for('lakutata.cryptoCompat.hashes')

/**
 * Replace a method of a prototype with one which serves the objects of a map first
 * @param prototype
 * @param name
 * @param map
 * @param own The call for an object of the map
 */
function serveFirst(prototype: object, name: string, map: WeakMap<object, HashState>, own: (self: object, state: HashState, args: any[]) => unknown): void {
    const descriptor: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(prototype, name)
    if (typeof descriptor?.value !== 'function') throw new Error(`The patch of node:crypto found no method ${name} on the hash objects of the runtime`)
    const original: AnyFunction = descriptor.value
    Object.defineProperty(prototype, name, {
        ...descriptor,
        value: shaped(original, (self: unknown, args: any[]): unknown => {
            const state: HashState | undefined = self !== null && typeof self === 'object' ? map.get(self) : undefined
            return state ? own(self as object, state, args) : Reflect.apply(original, self, args)
        })
    })
}

/**
 * Patch node:crypto (its module object, shared by every import and require in the thread) with the digests its
 * runtime lacks. It runs at the start of executables compiled by Bun (@lakutata/builder), in each thread, before the
 * application code; a second run does nothing.
 * @param crypto The node:crypto module object
 * @param load Loads the implementations; called when a name is first one of their digests
 */
export function patchHashes(crypto: PatchedHashCrypto, load: () => HashImplementations): void {
    if ((crypto as unknown as Record<symbol, unknown>)[PATCHED]) return
    const native = {...crypto}
    const nativeNames: string[] = Reflect.apply(native.getHashes, crypto, [])
    recordRuntimeList(crypto, RUNTIME_HASHES, nativeNames)
    const has: Set<string> = new Set(nativeNames.map((name: string): string => name.toLowerCase()))
    //The digests the runtime has stay native, by each of their names
    const routed = (name: unknown): JsDigest | undefined => lackedDigest(name, has)
    const states: WeakMap<object, HashState> = new WeakMap()
    let implementations: HashImplementations | undefined
    const implementation = (): HashImplementations => implementations ??= load()
    let prototypes: { hash: object, hmac: object } | undefined

    /**
     * Patch the methods of the prototypes of the Hash and Hmac objects, when the first one is made
     */
    const installHashObjects = (): { hash: object, hmac: object } => {
        const impl: HashImplementations = implementation()
        const hash: object = Object.getPrototypeOf(Reflect.apply(native.createHash, crypto, ['sha256']))
        const hmac: object = Object.getPrototypeOf(Reflect.apply(native.createHmac, crypto, ['sha256', '']))
        const update = (self: object, state: HashState, [data, encoding]: any[]): object => (impl.updateHash(state, data, encoding), self)
        const digest = (_self: object, state: HashState, [outputEncoding]: any[]): unknown => impl.digestHash(state, outputEncoding)
        const transform = (_self: object, state: HashState, [chunk, encoding, callback]: any[]): void => {
            impl.writeHash(state, chunk, encoding)
            callback()
        }
        const flush = (self: object, state: HashState, [callback]: any[]): void => {
            (self as { push(chunk: Buffer): void }).push(impl.flushHash(state))
            callback()
        }
        for (const prototype of [hash, hmac]) {
            serveFirst(prototype, 'update', states, update)
            serveFirst(prototype, 'digest', states, digest)
            serveFirst(prototype, '_transform', states, transform)
            serveFirst(prototype, '_flush', states, flush)
        }
        serveFirst(hash, 'copy', states, (_self: object, state: HashState, [options]: any[]): object => hashObject(impl.copyHash(state, options), options))
        return {hash: hash, hmac: hmac}
    }

    /**
     * A Hash or an Hmac of the package: an object of the runtime's prototype, its stream made when first used (as the
     * lazy transforms of Node.js are)
     * @param state
     * @param options
     */
    const hashObject = (state: HashState, options: unknown): object => {
        prototypes ??= installHashObjects()
        const object: object = Object.create(state.hmac ? prototypes.hmac : prototypes.hash)
        ;(object as { _options: unknown })._options = options
        states.set(object, state)
        return object
    }
    const createHash = (args: any[]): object | undefined => {
        const digest: JsDigest | undefined = routed(args[0])
        return digest ? hashObject(implementation().createHashState(digest, args[1]), args[1]) : undefined
    }
    const createHmac = (args: any[]): object | undefined => {
        const digest: JsDigest | undefined = routed(args[0])
        return digest ? hashObject(implementation().createHmacState(digest, args[1], args[2]), args[2]) : undefined
    }

    crypto.createHash = shaped(native.createHash, (self: unknown, args: any[]): unknown => createHash(args) ?? Reflect.apply(native.createHash, self, args))
    crypto.createHmac = shaped(native.createHmac, (self: unknown, args: any[]): unknown => createHmac(args) ?? Reflect.apply(native.createHmac, self, args))
    //The names of the runtime, those of the package, and those of the digests the runtime creates without listing them
    //(their creations tried when the names are first asked for)
    let names: string[] | undefined
    const creates = (name: string, options?: object): boolean => {
        try {
            Reflect.apply(native.createHash, crypto, [name, options])
            return true
        } catch {
            return false
        }
    }
    const listed = (): string[] => names ??= [
        ...nativeNames,
        ...DIGEST_NAMES.filter((name: string): boolean => !has.has(name.toLowerCase())),
        ...UNLISTED_DIGESTS.filter(([name, options]): boolean => !has.has(name) && creates(name, options)).map(([name]): string => name)
    ].sort()
    crypto.getHashes = shaped(native.getHashes, (): string[] => [...listed()])
    if (typeof native.hash === 'function') {
        const nativeHash: AnyFunction = native.hash
        crypto.hash = shaped(nativeHash, (self: unknown, args: any[]): unknown => {
            const digest: JsDigest | undefined = routed(args[0])
            return digest ? implementation().oneShotHash(args[0], digest, args[1], args[2]) : Reflect.apply(nativeHash, self, args)
        })
    }
    //PBKDF2 and HKDF: the digest of pbkdf2 after the four arguments (a function there is the callback), the first of hkdf
    for (const [name, position] of [['pbkdf2', 4], ['pbkdf2Sync', 4], ['hkdf', 0], ['hkdfSync', 0]] as const) {
        const derive: AnyFunction | undefined = native[name]
        if (typeof derive !== 'function') continue
        crypto[name] = shaped(derive, (self: unknown, args: any[]): unknown => {
            const digest: JsDigest | undefined = routed(args[position])
            return digest ? implementation()[name](digest, args) : Reflect.apply(derive, self, args)
        })
    }
    //The deprecated constructors, called with new or without
    for (const [name, create] of [['Hash', createHash], ['Hmac', createHmac]] as const) {
        const Constructor: AnyFunction | undefined = native[name]
        if (typeof Constructor !== 'function') continue
        crypto[name] = new Proxy(Constructor, {
            construct: (target: AnyFunction, args: any[], newTarget: AnyFunction): object => create(args) ?? Reflect.construct(target, args, newTarget),
            apply: (target: AnyFunction, self: unknown, args: any[]): unknown => create(args) ?? Reflect.apply(target, self, args)
        })
    }
    Object.defineProperty(crypto, PATCHED, {value: true})
}
