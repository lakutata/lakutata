/**
 * The patch of node:crypto with the digests the runtime lacks (SM3, SHA-3, SHAKE, BLAKE2): crypto.createHash, crypto.createHmac,
 * crypto.hash, crypto.getHashes (with the digests the runtime has and does not list), the deprecated constructors
 * crypto.Hash and crypto.Hmac, and PBKDF2 and HKDF on these digests. The other names go to the
 * runtime at once; the implementations are loaded when a name is first one of them. Their hash objects are made from
 * the prototypes of the runtime's (`instanceof crypto.Hash` holds, their streams are the same), whose methods are
 * patched (the objects of the package first) when the first one is made.
 */
import {shaped} from './Patch.js'
import {canonicalDigest, DIGEST_NAMES, identifiedDigest, type JsDigest, jsDigest, lackedDigest, RUNTIME_DIGEST_NAMES} from './hashes/HashTable.js'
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
 * Replace a method of a prototype with one which serves the objects of a map first, or define it so on another object
 * (a prototype of the objects of the package, made of the runtime's)
 * @param prototype
 * @param name
 * @param map
 * @param own The call for an object of the map
 * @param target Where the method is defined: the prototype by default
 */
function serveFirst(prototype: object, name: string, map: WeakMap<object, HashState>, own: (self: object, state: HashState, args: any[]) => unknown, target: object = prototype): void {
    let holder: object | null = prototype
    while (holder && !Object.hasOwn(holder, name)) holder = Object.getPrototypeOf(holder)
    const descriptor: PropertyDescriptor | undefined = holder ? Object.getOwnPropertyDescriptor(holder, name) : undefined
    if (typeof descriptor?.value !== 'function') throw new Error(`The patch of node:crypto found no method ${name} on the hash objects of the runtime`)
    const original: AnyFunction = descriptor.value
    Object.defineProperty(target, name, {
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
export function patchHashes(crypto: PatchedHashCrypto, load: () => HashImplementations, options: { contained?: boolean } = {}): void {
    if ((crypto as unknown as Record<symbol, unknown>)[PATCHED]) return
    //Contained: the hash objects of the package on prototypes of their own, made of the runtime's
    const contained: boolean = options.contained === true
    const native = {...crypto}
    const nativeNames: string[] = Reflect.apply(native.getHashes, crypto, [])
    recordRuntimeList(crypto, RUNTIME_HASHES, nativeNames)
    const has: Set<string> = new Set(nativeNames.map((name: string): string => name.toLowerCase()))
    //The digests the runtime creates without listing them, tried once each
    const unlisted: Map<string, boolean> = new Map()
    const creates = (name: string, options?: object): boolean => {
        try {
            Reflect.apply(native.createHash, crypto, [name, options])
            return true
        } catch {
            return false
        }
    }
    const runtimeHas = (digest: JsDigest): boolean => {
        if (has.has(digest)) return true
        const entry: readonly [string, object?] | undefined = UNLISTED_DIGESTS.find(([name]): boolean => name === digest)
        if (!entry) return false
        let created: boolean | undefined = unlisted.get(digest)
        if (created === undefined) unlisted.set(digest, created = creates(...entry))
        return created
    }
    //The digests the runtime has stay native, by each of their names
    const routed = (name: unknown): JsDigest | undefined => lackedDigest(name, runtimeHas)
    //The HMACs (and PBKDF2 and HKDF on them) of the digests whose HMAC the runtime refuses though it has the digest (Bun:
    //BLAKE2s, SHAKE), tried once each
    const hmacs: Map<JsDigest, boolean> = new Map()
    const runtimeHmacs = (digest: JsDigest): boolean => {
        if (!runtimeHas(digest)) return false
        let made: boolean | undefined = hmacs.get(digest)
        if (made === undefined) {
            try {
                Reflect.apply(native.createHmac, crypto, [digest, ''])
                made = true
            } catch {
                made = false
            }
            hmacs.set(digest, made)
        }
        return made
    }
    const routedHmac = (name: unknown): JsDigest | undefined => {
        const digest: JsDigest | undefined = jsDigest(name)
        return digest !== undefined && !runtimeHmacs(digest) ? digest : undefined
    }
    //The object identifiers and the other names OpenSSL takes (SHA-256, SHA2-256) of the digests the runtime has, given
    //to it by the names of their digests when it takes them not (Bun takes no identifier, BoringSSL none of them)
    //(each kind tried once: the identifier of SHA-256, its name SHA-256)
    let takesIdentifiers: boolean | undefined
    let takesAliases: boolean | undefined
    const named = (name: unknown): unknown => {
        const digest: string | undefined = canonicalDigest(name)
        if (digest === undefined) return name
        if (identifiedDigest(name) !== undefined) {
            takesIdentifiers ??= creates('2.16.840.1.101.3.4.2.1')
            return takesIdentifiers ? name : digest
        }
        takesAliases ??= creates('SHA-256')
        return takesAliases ? name : digest
    }
    const withName = (args: any[], position: number): any[] => {
        const name: unknown = named(args[position])
        if (name === args[position]) return args
        const given: any[] = [...args]
        given[position] = name
        return given
    }
    const states: WeakMap<object, HashState> = new WeakMap()
    let implementations: HashImplementations | undefined
    const implementation = (): HashImplementations => implementations ??= load()
    let prototypes: { hash: object, hmac: object } | undefined

    /**
     * Patch the methods of the prototypes of the Hash and Hmac objects, when the first one is made
     */
    const installHashObjects = (): { hash: object, hmac: object } => {
        const impl: HashImplementations = implementation()
        const runtimeHash: object = Object.getPrototypeOf(Reflect.apply(native.createHash, crypto, ['sha256']))
        const runtimeHmac: object = Object.getPrototypeOf(Reflect.apply(native.createHmac, crypto, ['sha256', '']))
        const hash: object = contained ? Object.create(runtimeHash) : runtimeHash
        const hmac: object = contained ? Object.create(runtimeHmac) : runtimeHmac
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
        for (const [prototype, target] of [[runtimeHash, hash], [runtimeHmac, hmac]]) {
            serveFirst(prototype, 'update', states, update, target)
            serveFirst(prototype, 'digest', states, digest, target)
            serveFirst(prototype, '_transform', states, transform, target)
            serveFirst(prototype, '_flush', states, flush, target)
        }
        serveFirst(runtimeHash, 'copy', states, (_self: object, state: HashState, [given]: any[]): object => hashObject(impl.copyHash(state, given), given), hash)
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
        const digest: JsDigest | undefined = routedHmac(args[0])
        return digest ? hashObject(implementation().createHmacState(digest, args[1], args[2]), args[2]) : undefined
    }

    crypto.createHash = shaped(native.createHash, (self: unknown, args: any[]): unknown => createHash(args) ?? Reflect.apply(native.createHash, self, withName(args, 0)))
    crypto.createHmac = shaped(native.createHmac, (self: unknown, args: any[]): unknown => createHmac(args) ?? Reflect.apply(native.createHmac, self, withName(args, 0)))
    //The names of the runtime, those of the digests it lacks (the package's), and those of the digests it creates without
    //listing them (their creations tried when the names are first asked for): the names of Node.js the runtime takes
    //(BoringSSL lists none of RSA-SHA256, sha256WithRSAEncryption…), or which reach it by the names of their digests
    let names: string[] | undefined
    const listed = (): string[] => names ??= [...new Set([
        ...nativeNames,
        ...RUNTIME_DIGEST_NAMES.filter((name: string): boolean => !has.has(name.toLowerCase()) && creates(named(name) as string)),
        ...(Object.entries(DIGEST_NAMES) as [JsDigest, readonly string[]][]).flatMap(([digest, digestNames]): readonly string[] => runtimeHas(digest) ? [] : digestNames.filter((name: string): boolean => !has.has(name.toLowerCase()))),
        ...UNLISTED_DIGESTS.filter(([name]): boolean => !has.has(name) && runtimeHas(name as JsDigest)).map(([name]): string => name)
    ])].sort()
    crypto.getHashes = shaped(native.getHashes, (): string[] => [...listed()])
    if (typeof native.hash === 'function') {
        const nativeHash: AnyFunction = native.hash
        crypto.hash = shaped(nativeHash, (self: unknown, args: any[]): unknown => {
            const digest: JsDigest | undefined = routed(args[0])
            if (digest) return implementation().oneShotHash(args[0], digest, args[1], args[2])
            const given: any[] = withName(args, 0)
            if (given === args) return Reflect.apply(nativeHash, self, args)
            try {
                return Reflect.apply(nativeHash, self, given)
            } catch (error) {
                //The error which names the digest names it as it was given
                const message: unknown = (error as { message?: unknown } | null)?.message
                if (typeof message === 'string' && message.startsWith('Output length ') && message.endsWith(` is invalid for ${given[0]}, which does not support XOF`)) (error as Error).message = message.replace(` for ${given[0]},`, ` for ${args[0]},`)
                throw error
            }
        })
    }
    //PBKDF2 and HKDF: the digest of pbkdf2 after the four arguments (a function there is the callback), the first of hkdf
    for (const [name, position] of [['pbkdf2', 4], ['pbkdf2Sync', 4], ['hkdf', 0], ['hkdfSync', 0]] as const) {
        const derive: AnyFunction | undefined = native[name]
        if (typeof derive !== 'function') continue
        crypto[name] = shaped(derive, (self: unknown, args: any[]): unknown => {
            const digest: JsDigest | undefined = routedHmac(args[position])
            return digest ? implementation()[name](digest, args) : Reflect.apply(derive, self, withName(args, position))
        })
    }
    //The deprecated constructors, called with new or without
    for (const [name, create] of [['Hash', createHash], ['Hmac', createHmac]] as const) {
        const Constructor: AnyFunction | undefined = native[name]
        if (typeof Constructor !== 'function') continue
        crypto[name] = new Proxy(Constructor, {
            construct: (target: AnyFunction, args: any[], newTarget: AnyFunction): object => create(args) ?? Reflect.construct(target, withName(args, 0), newTarget),
            apply: (target: AnyFunction, self: unknown, args: any[]): unknown => create(args) ?? Reflect.apply(target, self, withName(args, 0))
        })
    }
    Object.defineProperty(crypto, PATCHED, {value: true})
}
