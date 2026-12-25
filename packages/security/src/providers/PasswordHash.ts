import {randomBytes, timingSafeEqual} from 'node:crypto'
import * as bcrypt from '../lib/bcrypt/index.js'
import {deriveArgon2, type Argon2Variant} from '../lib/Argon2.js'
import {DTO, Provider} from '@lakutata/core'
import {Configurable} from '@lakutata/core/decorator/di'
import {PasswordTooLongException} from '../exceptions/PasswordTooLongException.js'

/**
 * The largest password bcrypt hashes entirely, in UTF-8 bytes (it ignores the following bytes)
 */
const MAX_PASSWORD_BYTES: number = 72

/**
 * A bcrypt hash: its variant, its cost (4 to 31), then its salt and its digest in bcrypt's base64 alphabet
 */
const BCRYPT_HASH: RegExp = /^\$2[aby]\$(0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/

/**
 * An Argon2 hash in the PHC string format: its variant, version 19 (0x13), its costs, its salt and its key in base64
 * without padding
 */
const ARGON2_HASH: RegExp = /^\$(argon2id|argon2i|argon2d)\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,2})\$([A-Za-z0-9+/]{11,86})\$([A-Za-z0-9+/]{6,86})$/

/**
 * The bounds of the costs of Argon2, for the hashes made and the hashes validated (a stored hash outside them gives
 * false, rather than the memory or the time it would take): the memory in KiB (8 × parallelism at least), the passes,
 * the lanes
 */
const ARGON2_LIMITS = {maxMemory: 1048576, maxTime: 100, maxParallelism: 16}

/**
 * The salt and the key of the Argon2 hashes made, in bytes
 */
const ARGON2_SALT_BYTES: number = 16
const ARGON2_KEY_BYTES: number = 32

/**
 * An Argon2 hash read from its PHC string
 */
interface Argon2Hash {
    variant: Argon2Variant
    memory: number
    passes: number
    parallelism: number
    salt: Buffer
    key: Buffer
}

/**
 * The bytes of a field of a PHC string (base64 without padding), undefined when it is not canonical
 * @param field
 */
function phcBytes(field: string): Buffer | undefined {
    const bytes: Buffer = Buffer.from(field, 'base64')
    return bytes.toString('base64').replace(/=+$/, '') === field ? bytes : undefined
}

/**
 * An Argon2 hash, undefined when the string is not one within the bounds
 * @param hash
 */
function argon2Hash(hash: string): Argon2Hash | undefined {
    const match: RegExpExecArray | null = typeof hash === 'string' ? ARGON2_HASH.exec(hash) : null
    if (!match) return undefined
    const [memory, passes, parallelism] = [match[2], match[3], match[4]].map(Number)
    const salt: Buffer | undefined = phcBytes(match[5])
    const key: Buffer | undefined = phcBytes(match[6])
    if (!salt || !key || salt.length < 8 || salt.length > 64 || key.length < 4 || key.length > 64) return undefined
    if (parallelism < 1 || parallelism > ARGON2_LIMITS.maxParallelism || passes < 1 || passes > ARGON2_LIMITS.maxTime || memory < 8 * parallelism || memory > ARGON2_LIMITS.maxMemory) return undefined
    return {variant: match[1] as Argon2Variant, memory: memory, passes: passes, parallelism: parallelism, salt: salt, key: key}
}

/**
 * The PHC string of an Argon2 hash
 * @param hash
 */
function argon2String(hash: Argon2Hash): string {
    const field = (bytes: Buffer): string => bytes.toString('base64').replace(/=+$/, '')
    return `$${hash.variant}$v=19$m=${hash.memory},t=${hash.passes},p=${hash.parallelism}$${field(hash.salt)}$${field(hash.key)}`
}

/**
 * The password hashing provider: hashes passwords with bcrypt (the default) or Argon2id, with a new random salt per
 * hash, and checks a password against a stored hash. Use it for user passwords: both algorithms are deliberately
 * slow, so a stolen hash is costly to brute-force. Do not use it to hash tokens or keys (use {@link hmac}) or to
 * encrypt (use {@link Crypt}).
 *
 * Declare it in the application's `providers` (`{class: PasswordHash, algorithm: 'argon2id'}`) and get it with
 * `@Inject` or `getObject()`; it is scoped (the default lifetime of providers). A hash is a string that holds its own algorithm,
 * salt and costs, so it is stored as is, in one column, and {@link PasswordHash.validate} needs nothing else:
 * - bcrypt: 60 characters (`$2b$10$` followed by the salt and the digest); hashes with another cost, and the `$2a$`
 *   and `$2y$` variants from other bcrypt libraries, validate too;
 * - Argon2id: the PHC string format (`$argon2id$v=19$m=19456,t=2,p=1$` followed by the salt and the key in base64),
 *   the format libargon2, Bun and other Argon2 libraries use; their `$argon2i$` and `$argon2d$` hashes validate too.
 *
 * {@link PasswordHash.validate} identifies the algorithm by the hash prefix, regardless of the configured one: an
 * application moving from bcrypt to Argon2id keeps validating its bcrypt hashes, and {@link PasswordHash.needsRehash}
 * tells which ones to hash again after their users sign in.
 *
 * bcrypt reads only the first 72 bytes of a password (UTF-8): {@link PasswordHash.hash} rejects a longer password
 * with {@link PasswordTooLongException} rather than hashing its prefix, and {@link PasswordHash.validate} returns
 * `false` for it; Argon2id accepts passwords of any length. bcrypt runs in JavaScript on the main thread, in slices
 * of at most 100 ms, between which other requests proceed. Argon2id runs in the runtime's thread pool when the
 * runtime has Argon2 (`crypto.argon2` in Node.js 24.7 and later, and in Bun), and in worker threads otherwise
 * (`@lakutata/crypto-compat`).
 * @example
 * ```typescript
 * import {Application} from 'lakutata'
 * import {PasswordHash} from 'lakutata/provider/passwordHash'
 *
 * Application
 *     .run(() => ({
 *         id: 'auth.app',
 *         name: 'Auth',
 *         providers: {
 *             //One of the minimum configurations OWASP lists: 19 MiB, 2 passes, 1 lane
 *             passwordHash: {class: PasswordHash, algorithm: 'argon2id'}
 *         }
 *     }))
 *     .onLaunched(async (app: Application): Promise<void> => {
 *         const passwordHash: PasswordHash = await app.getObject('passwordHash')
 *         //Stored as is: the hash holds its algorithm, its salt and its costs
 *         let stored: string = await passwordHash.hash('correct horse battery staple')
 *         if (await passwordHash.validate('correct horse battery staple', stored)) {
 *             //Made with other costs (or with bcrypt): hashed again with the configured ones
 *             if (passwordHash.needsRehash(stored)) stored = await passwordHash.hash('correct horse battery staple')
 *         }
 *         console.log(stored.startsWith('$argon2id$v=19$m=19456,t=2,p=1$'))
 *         //true
 *     })
 * ```
 */
export class PasswordHash extends Provider {

    /**
     * The algorithm for new hashes: `'bcrypt'` or `'argon2id'` (RFC 9106, OWASP's first recommendation). Existing
     * hashes validate regardless of the configured algorithm; {@link PasswordHash.needsRehash} identifies those made
     * with another one.
     * @default 'bcrypt'
     */
    @Configurable(DTO.String().valid('bcrypt', 'argon2id').optional().default('bcrypt'))
    public readonly algorithm: 'bcrypt' | 'argon2id'

    /**
     * The bcrypt cost of new hashes, as a base-2 logarithm: a hash runs 2^saltRounds iterations, so each extra round
     * doubles the running time of {@link PasswordHash.hash} (and of {@link PasswordHash.validate} on the hashes it
     * makes). An integer from 4 (bcrypt's minimum) to 31. Raise it as far as login latency allows (12 is a common
     * choice); existing hashes keep the cost they were made with.
     * @default 10
     */
    @Configurable(DTO.Number().integer().min(4).max(31).optional().default(10))
    public readonly saltRounds: number

    /**
     * The memory used by new Argon2id hashes, in KiB: an integer from 8 × {@link PasswordHash.parallelism} to 1048576
     * (1 GiB). With {@link PasswordHash.timeCost}, the default is one of OWASP's minimum configurations (19 MiB,
     * 2 passes; the others are 46 MiB and 1 pass, 12 MiB and 3 passes, 9 MiB and 4 passes, 7 MiB and 5 passes).
     * @default 19456
     */
    @Configurable(DTO.Number().integer().min(8).max(ARGON2_LIMITS.maxMemory).optional().default(19456))
    public readonly memoryCost: number

    /**
     * The number of passes over memory for new Argon2id hashes: an integer from 1 to 100.
     * @default 2
     */
    @Configurable(DTO.Number().integer().min(1).max(ARGON2_LIMITS.maxTime).optional().default(2))
    public readonly timeCost: number

    /**
     * The number of lanes for new Argon2id hashes: an integer from 1 to 16; the memory must be at least 8 KiB per lane.
     * @default 1
     */
    @Configurable(DTO.Number().integer().min(1).max(ARGON2_LIMITS.maxParallelism).optional().default(1))
    public readonly parallelism: number

    /**
     * A new random bcrypt salt with the configured cost (`$2b$10$` followed by 22 characters), different on each read.
     * @deprecated Not needed: {@link PasswordHash.hash} generates a salt for each hash, and the hash holds it for
     * {@link PasswordHash.validate}.
     */
    public get salt(): string {
        return bcrypt.genSaltSync(this.saltRounds)
    }

    /**
     * Hash a password with the configured {@link PasswordHash.algorithm} and costs, and a new random salt. Two hashes of
     * the same password differ: compare them with {@link PasswordHash.validate}, never with `===`.
     * @param password The password, as typed by the user. With bcrypt, at most 72 bytes once encoded in UTF-8 (72 ASCII
     * characters, fewer with accented letters or emoji). An empty password is hashed too: reject it beforehand if needed.
     * @returns The hash, to store as is: with bcrypt, 60 characters (`$2b$<cost>$<salt><digest>`, in bcrypt's own
     * base64 alphabet); with Argon2id, the PHC string (`$argon2id$v=19$m=<memory>,t=<passes>,p=<lanes>$<salt>$<key>`,
     * a 16-byte salt and a 32-byte key in base64 without padding).
     * @throws {PasswordTooLongException} With bcrypt, when the password is longer than 72 bytes in UTF-8.
     * @throws {RangeError} When {@link PasswordHash.memoryCost} is less than 8 × {@link PasswordHash.parallelism} KiB.
     */
    public async hash(password: string): Promise<string> {
        if (this.algorithm === 'argon2id') {
            if (this.memoryCost < 8 * this.parallelism) throw new RangeError(`The memoryCost of Argon2id (${this.memoryCost} KiB) is less than 8 KiB per lane (parallelism ${this.parallelism})`)
            const salt: Buffer = randomBytes(ARGON2_SALT_BYTES)
            const key: Buffer = await deriveArgon2('argon2id', {password: password, salt: salt, memory: this.memoryCost, passes: this.timeCost, parallelism: this.parallelism, tagLength: ARGON2_KEY_BYTES})
            return argon2String({variant: 'argon2id', memory: this.memoryCost, passes: this.timeCost, parallelism: this.parallelism, salt: salt, key: key})
        }
        //bcrypt ignores the bytes beyond the 72nd: a longer password would match any password sharing its 72 first bytes
        if (bcrypt.truncates(password)) throw new PasswordTooLongException('The password is longer than {max} bytes', {max: MAX_PASSWORD_BYTES})
        return await bcrypt.hash(password, this.saltRounds)
    }

    /**
     * Check a password against a stored hash, using the algorithm, salt and costs the hash holds, regardless of the
     * configured ones: a bcrypt hash (`$2a$`, `$2b$`, `$2y$`) or an Argon2 hash in the PHC string format
     * (`$argon2id$`, `$argon2i$`, `$argon2d$`, version 19). The final comparison runs in constant time.
     * @param password The password to check. With a bcrypt hash, a password longer than 72 bytes in UTF-8 yields
     * `false`: {@link PasswordHash.hash} refuses such a password, so no hash can belong to it.
     * @param hash The stored hash. A value that is not one of these hashes yields `false`, and so does an Argon2 hash
     * whose costs are outside the configuration bounds (1 GiB of memory, at least 8 KiB per lane, 100 passes,
     * 16 lanes), whose salt is shorter than 8 or longer than 64 bytes, or whose key is shorter than 4 or longer than
     * 64 bytes: a stored value never makes the check throw or allocate beyond these bounds.
     * @returns `true` when the password matches the hash.
     */
    public async validate(password: string, hash: string): Promise<boolean> {
        //Never thrown on a malformed hash: a hash is data read from storage
        if (typeof hash !== 'string') return false
        if (BCRYPT_HASH.test(hash)) {
            //bcrypt would compare the first 72 bytes only: a longer password matches no hash made by hash()
            if (bcrypt.truncates(password)) return false
            return await bcrypt.compare(password, hash)
        }
        const stored: Argon2Hash | undefined = argon2Hash(hash)
        if (!stored || typeof password !== 'string') return false
        const key: Buffer = await deriveArgon2(stored.variant, {password: password, salt: stored.salt, memory: stored.memory, passes: stored.passes, parallelism: stored.parallelism, tagLength: stored.key.length})
        return timingSafeEqual(key, stored.key)
    }

    /**
     * Whether a hash should be recreated with the configured algorithm and costs: after the user signs in (with
     * {@link PasswordHash.validate}), hash the password again and store the new hash.
     * @param hash The stored hash.
     * @returns `true` when the hash uses an algorithm other than {@link PasswordHash.algorithm} (including Argon2i and
     * Argon2d hashes) or other costs (the bcrypt cost {@link PasswordHash.saltRounds}; the Argon2id memory, passes
     * and lanes), or is not a hash that {@link PasswordHash.validate} checks.
     */
    public needsRehash(hash: string): boolean {
        if (typeof hash !== 'string') return true
        if (this.algorithm === 'bcrypt') return !BCRYPT_HASH.test(hash) || Number(hash.slice(4, 6)) !== this.saltRounds
        const stored: Argon2Hash | undefined = argon2Hash(hash)
        return !stored || stored.variant !== 'argon2id' || stored.memory !== this.memoryCost || stored.passes !== this.timeCost || stored.parallelism !== this.parallelism
    }
}
