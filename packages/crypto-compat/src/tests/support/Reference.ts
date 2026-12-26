/**
 * The behaviours of node:crypto in Node.js 24.24 the package follows, and the ones of Node.js 24.24 it does not follow
 * yet, each probed on the Node.js running the tests (the reference of the comparisons). Where the reference lacks a
 * behaviour the package follows, or has one the package does not follow yet, the scenarios meeting it are not compared
 * with it, and counted; each followed behaviour has its tests of fixed expectations besides.
 */
import crypto from 'node:crypto'

/**
 * The outcome of a call: whether it throws
 * @param call
 */
function throws(call: () => unknown): boolean {
    try {
        call()
        return false
    } catch {
        return true
    }
}

/**
 * Whether the WebCrypto of the reference refuses the raw-secret format for the keys of Ed25519 (Node.js 24.24 refuses
 * it for the keys of the CFRG curves)
 */
async function refusesRawSecret(): Promise<boolean> {
    try {
        await crypto.webcrypto.subtle.importKey('raw-secret' as 'raw', new Uint8Array(32), 'Ed25519', true, ['verify'])
        return false
    } catch {
        return true
    }
}

/**
 * Whether the WebCrypto of the reference keeps the usages of a key in the order of the Web Cryptography API, each once
 */
async function canonicalUsages(): Promise<boolean> {
    try {
        const key: crypto.webcrypto.CryptoKey = await crypto.webcrypto.subtle.importKey('raw', new Uint8Array(16), 'AES-GCM', true, ['decrypt', 'encrypt', 'encrypt'])
        return key.usages.join(',') === 'encrypt,decrypt'
    } catch {
        return false
    }
}

/**
 * Whether the WebCrypto of the reference writes the members of the JWK of an OKP key in the order of Node.js 24.24
 * (key_ops, ext, alg, kty, crv, x, d)
 */
async function jwkOrder(): Promise<boolean> {
    try {
        const pair = await crypto.webcrypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as crypto.webcrypto.CryptoKeyPair
        return Object.keys(await crypto.webcrypto.subtle.exportKey('jwk', pair.privateKey)).join(',') === 'key_ops,ext,alg,kty,crv,x,d'
    } catch {
        return false
    }
}

/**
 * Whether the key pairs the WebCrypto of the reference generates are objects of Object.prototype (Node.js 24.24; of no
 * prototype before)
 */
async function plainKeyPairs(): Promise<boolean> {
    const pair: object = await crypto.webcrypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
    return Object.getPrototypeOf(pair) === Object.prototype
}

/**
 * Whether SubtleCrypto.supports of the reference limits the bits X25519 derives (to 256; Node.js 24.24)
 */
async function limitsDerivedBits(): Promise<boolean> {
    const SubtleCrypto = (globalThis as { SubtleCrypto?: { supports?: (...args: unknown[]) => boolean } }).SubtleCrypto
    if (typeof SubtleCrypto?.supports !== 'function') return false
    const pair = await crypto.webcrypto.subtle.generateKey('X25519', true, ['deriveBits']) as crypto.webcrypto.CryptoKeyPair
    return SubtleCrypto.supports('deriveBits', {name: 'X25519', public: pair.publicKey}, 512) === false
}

/**
 * Whether deriveBits of the WebCrypto of the reference enforces the range of its length (Node.js 24.24)
 */
async function deriveBitsRange(): Promise<boolean> {
    const pair = await crypto.webcrypto.subtle.generateKey('X25519', true, ['deriveBits']) as crypto.webcrypto.CryptoKeyPair
    try {
        await crypto.webcrypto.subtle.deriveBits({name: 'X25519', public: pair.publicKey} as crypto.webcrypto.EcdhKeyDeriveParams, pair.privateKey, -8)
        return false
    } catch {
        return true
    }
}

/**
 * Whether the WebCrypto of the reference imports HMAC keys of a length which is not a whole number of bytes (Node.js
 * 24.24; the package does not follow it yet: the HMAC of the runtime refuses them)
 */
async function oddHmacLengths(): Promise<boolean> {
    try {
        await crypto.webcrypto.subtle.importKey('raw', new Uint8Array(2), {name: 'HMAC', hash: 'SHA-256', length: 12}, true, ['sign'])
        return true
    } catch {
        return false
    }
}

const KEY_WRAP_IV: Buffer = Buffer.from('a6a6a6a6a6a6a6a6', 'hex')

/**
 * The behaviours of the reference
 */
export const REFERENCE = {
    /**
     * The key wraps, XTS and the decryption of CCM take a single update, and fail at their end without it (Node.js
     * 24.24)
     */
    singleUpdate: throws((): unknown => {
        const cipher: crypto.Cipher = crypto.createCipheriv('id-aes128-wrap', Buffer.alloc(16), KEY_WRAP_IV)
        cipher.update(Buffer.alloc(16))
        return cipher.update(Buffer.alloc(16))
    }),
    /**
     * An encryption of CCM without the update encrypts an empty message at its end (OpenSSL 3.5.10)
     */
    ccmEmptyMessage: !throws((): unknown => {
        const cipher = crypto.createCipheriv('aes-128-ccm', Buffer.alloc(16), Buffer.alloc(12), {authTagLength: 16})
        cipher.final()
        return cipher.getAuthTag()
    }),
    /**
     * ChaCha20-Poly1305 takes its additional data before the text only (OpenSSL 3.5.10)
     */
    aadBeforeText: throws((): unknown => {
        const cipher: crypto.Cipher = crypto.createCipheriv('chacha20-poly1305' as string, Buffer.alloc(32), Buffer.alloc(12))
        cipher.update(Buffer.alloc(1))
        return (cipher as unknown as { setAAD(data: Buffer): unknown }).setAAD(Buffer.alloc(1))
    }),
    /**
     * Not followed: a decryption of ChaCha20-Poly1305 given neither the tag nor its length succeeds at its end without
     * checking a tag (Node.js 24.24 sets no tag length then; the package refuses it, as earlier versions do)
     */
    chachaWithoutTag: !throws((): unknown => {
        const decipher: crypto.Decipher = crypto.createDecipheriv('chacha20-poly1305' as string, Buffer.alloc(32), Buffer.alloc(12))
        decipher.update(Buffer.alloc(4))
        return decipher.final()
    }),
    /**
     * Node.js 26, not followed: GCM refuses the tags shorter than 16 bytes without an authTagLength
     */
    gcmShortTagsRefused: throws((): unknown => (crypto.createDecipheriv('aes-128-gcm', Buffer.alloc(16), Buffer.alloc(12)) as crypto.DecipherGCM).setAuthTag(Buffer.alloc(4))),
    /**
     * Node.js 26, not followed: getCipherInfo() throws for a length out of range
     */
    cipherInfoRangeChecked: throws((): unknown => crypto.getCipherInfo('aes-128-cbc', {ivLength: -1})),
    /**
     * An ECDH object refuses the secret on SM2 (Node.js 24.24)
     */
    sm2EcdhRefused: throws((): unknown => {
        const ours: crypto.ECDH = crypto.createECDH('SM2')
        ours.generateKeys()
        const theirs: crypto.ECDH = crypto.createECDH('SM2')
        return ours.computeSecret(theirs.generateKeys())
    }),
    /**
     * crypto.hash() takes SHAKE by its object identifier (Node.js 24; Node.js 22 fails)
     */
    hashXofByIdentifier: !throws((): unknown => crypto.hash('2.16.840.1.101.3.4.2.11', 'a')),
    /**
     * The PSS padding without a salt length signs with the largest one (Node.js 24.24)
     */
    pssLargestSalt: ((): boolean => {
        const {privateKey, publicKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 1024})
        const signature: Buffer = crypto.sign('sha256', Buffer.from('m'), {key: privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING})
        return crypto.verify('sha256', Buffer.from('m'), {key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 128 - 32 - 2}, signature)
    })(),
    /**
     * The JWK of an OKP key (Ed25519, Ed448, X25519, X448) has its kty first (Node.js 24.24; its last before)
     */
    okpJwkKtyFirst: Object.keys(crypto.generateKeyPairSync('ed25519').publicKey.export({format: 'jwk'}))[0] === 'kty',
    /**
     * crypto.verify() takes a signature given as a string or an ArrayBuffer (Node.js 24.24)
     */
    verifyTakesStrings: ((): boolean => {
        const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519')
        const signature: Buffer = crypto.sign(null, Buffer.from('m'), privateKey)
        return !throws((): unknown => crypto.verify(null, Buffer.from('m'), publicKey, signature.toString('latin1') as unknown as Buffer))
    })()
} as const

/**
 * The behaviours of the WebCrypto of the reference (probed when a test asks: the test runner of Node.js 18 does not
 * wait for a module awaiting at its top)
 */
export interface WebReference {
    rawSecretRefused: boolean
    canonicalUsages: boolean
    jwkOrder: boolean
    plainKeyPairs: boolean
    derivedBitsLimited: boolean
    deriveBitsRange: boolean
    /**
     * Not followed yet: HMAC keys of bit lengths which are not whole bytes (Node.js 24.24)
     */
    oddHmacLengths: boolean
}

let probedWeb: Promise<WebReference> | undefined

/**
 * The behaviours of the WebCrypto of the reference, probed once
 */
export function webReference(): Promise<WebReference> {
    probedWeb ??= (async (): Promise<WebReference> => ({
        rawSecretRefused: await refusesRawSecret(),
        canonicalUsages: await canonicalUsages(),
        jwkOrder: await jwkOrder(),
        plainKeyPairs: await plainKeyPairs(),
        derivedBitsLimited: await limitsDerivedBits(),
        deriveBitsRange: await deriveBitsRange(),
        oddHmacLengths: await oddHmacLengths()
    }))()
    return probedWeb
}

/**
 * The scenarios left out of a comparison, by the behaviour they meet: reported by the tests
 */
export class LeftOut {

    readonly #counts: Map<string, number> = new Map()

    /**
     * Count a scenario left out
     * @param behaviour
     */
    public add(behaviour: string): void {
        this.#counts.set(behaviour, (this.#counts.get(behaviour) ?? 0) + 1)
    }

    /**
     * The number left out
     */
    public get total(): number {
        let total: number = 0
        for (const count of this.#counts.values()) total += count
        return total
    }

    public toString(): string {
        return [...this.#counts].map(([behaviour, count]: [string, number]): string => `${behaviour}: ${count}`).join(', ') || 'none'
    }

    /**
     * Tell them, as a comment of the output of the tests (the tests of Node.js 18 take no context)
     * @param what
     */
    public report(what: string): void {
        process.stdout.write(`# left out (${what}): ${this}\n`)
    }
}

/**
 * The behaviour of Node.js 24.24 a scenario of the ciphers meets which the reference lacks: a second update, or an end
 * without the update, of a key wrap, of XTS or of the decryption of CCM; the end of an encryption of CCM without the
 * update; additional data of ChaCha20-Poly1305 after its text. And the ones the package does not follow: a decryption
 * of ChaCha20-Poly1305 without its tag (Node.js 24.24), the short tags of GCM refused (Node.js 26)
 * @param scenario
 */
export function cipherBehaviour(scenario: { algorithm: unknown, decrypt: boolean, options?: unknown, steps: { op: string, data?: unknown }[] }): string | undefined {
    const info: crypto.CipherInfo | undefined = typeof scenario.algorithm === 'string' ? crypto.getCipherInfo(scenario.algorithm) : undefined
    const mode: string | undefined = info?.mode
    if (!mode) return undefined
    if (REFERENCE.chachaWithoutTag && info!.name === 'chacha20-poly1305' && scenario.decrypt && (scenario.options as { authTagLength?: unknown } | undefined)?.authTagLength === undefined) {
        const end: number = scenario.steps.findIndex((step: { op: string }): boolean => step.op === 'final')
        if (end >= 0 && !scenario.steps.slice(0, end).some((step: { op: string }): boolean => step.op === 'setAuthTag')) return 'not followed: ChaCha20-Poly1305 decrypted without a tag'
    }
    if (REFERENCE.gcmShortTagsRefused && mode === 'gcm' && scenario.decrypt && (scenario.options as { authTagLength?: unknown } | undefined)?.authTagLength === undefined && scenario.steps.some((step: { op: string, tag?: unknown }): boolean => step.op === 'setAuthTag')) return 'Node.js 26: the short tags of GCM refused'
    if (!REFERENCE.aadBeforeText && info!.name === 'chacha20-poly1305') {
        const text: number = scenario.steps.findIndex((step: { op: string, data?: unknown }): boolean => step.op === 'update' && (step.data as { length?: number } | undefined)?.length !== 0)
        if (text >= 0 && scenario.steps.slice(text + 1).some((step: { op: string, data?: unknown }): boolean => step.op === 'setAAD' && (step.data as { length?: number } | undefined)?.length !== 0)) return 'the additional data before the text'
    }
    const ends: number = scenario.steps.findIndex((step: { op: string }): boolean => step.op === 'final')
    const updates: number = scenario.steps.filter((step: { op: string }, index: number): boolean => step.op === 'update' && (ends < 0 || index < ends)).length
    const endsAlone: boolean = ends >= 0 && updates === 0
    if (!REFERENCE.singleUpdate && (mode === 'wrap' || mode === 'xts' || (mode === 'ccm' && scenario.decrypt)) && (updates > 1 || endsAlone)) return 'a single update'
    if (!REFERENCE.ccmEmptyMessage && mode === 'ccm' && !scenario.decrypt && endsAlone) return 'the empty message of CCM'
    return undefined
}

/**
 * The ciphers of Node.js 24.24 the package does not implement yet: AES-SIV, AES-GCM-SIV, CBC-CTS, the inverse key
 * wraps, SM4-GCM, SM4-CCM and SM4-XTS
 */
export const NEW_CIPHERS: RegExp = /-(siv|cts)$|-wrap(-pad)?-inv$|^sm4-(gcm|ccm|xts)$/i

/**
 * The behaviour of a scenario encrypting a key with one of the ciphers the package does not implement yet
 * (NEW_CIPHERS), where the reference has it; undefined otherwise (the reference refuses the cipher as the package does)
 * @param scenario
 */
export function keyCipherBehaviour(scenario: { encoding?: { cipher?: unknown } }): string | undefined {
    const cipher: unknown = scenario.encoding?.cipher
    return typeof cipher === 'string' && NEW_CIPHERS.test(cipher) && crypto.getCipherInfo(cipher) !== undefined ? 'not followed yet: the keys encrypted with the ciphers new in Node.js 24.24' : undefined
}

/**
 * The digests of Node.js 24.24 the package does not implement yet: Keccak, the Keccak of KMAC, SHA-256/192
 */
export const NEW_DIGESTS: RegExp = /^(keccak-|sha-?2?-?256\/192$|sha256-192$)/i

/**
 * Information of a cipher compared as an object of its members (Node.js 26 gives one of no prototype, its members
 * without a value too)
 * @param info
 */
export function plainInfo(info: object | undefined): object | undefined {
    return info === undefined ? undefined : Object.fromEntries(Object.entries(info).filter(([, value]: [string, unknown]): boolean => value !== undefined))
}
