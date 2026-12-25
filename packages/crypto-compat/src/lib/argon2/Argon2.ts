import {argon2d, argon2dAsync, argon2i, argon2iAsync, argon2id, argon2idAsync} from '../../vendor/noble-hashes/argon2.js'
import {bytesOf, invalidArgType, invalidArgValue, nodeError, outOfRange, validateInteger} from '../internal/NodeErrors.js'
import {WorkerPool} from '../internal/WorkerPool.js'
import {argon2WorkerCode} from './Argon2WorkerCode.js'
import {type Argon2Answer} from './Argon2Worker.js'

/**
 * A variant of Argon2 (RFC 9106): `'argon2id'` for passwords, `'argon2i'` and `'argon2d'`
 */
export type Argon2Algorithm = 'argon2d' | 'argon2i' | 'argon2id'

/**
 * The input of {@link argon2} and {@link argon2Sync}, as `crypto.argon2` of Node.js takes it: the strings are read as
 * UTF-8, the other inputs as their bytes.
 */
export interface Argon2Parameters {
    /**
     * The password, or the input key material.
     */
    message: string | ArrayBuffer | NodeJS.ArrayBufferView
    /**
     * The salt, at least 8 bytes (16 are recommended).
     */
    nonce: string | ArrayBuffer | NodeJS.ArrayBufferView
    /**
     * The degree of parallelism (lanes), from 1 to 2^24 - 1.
     */
    parallelism: number
    /**
     * The length of the key derived, in bytes: at least 4.
     */
    tagLength: number
    /**
     * The memory used, in KiB blocks: at least 8 × `parallelism`.
     */
    memory: number
    /**
     * The number of passes over the memory (iterations), at least 1.
     */
    passes: number
    /**
     * A secret (a pepper) mixed into the derivation, optional.
     */
    secret?: string | ArrayBuffer | NodeJS.ArrayBufferView
    /**
     * Data bound to the derivation (Argon2's associated data), optional.
     */
    associatedData?: string | ArrayBuffer | NodeJS.ArrayBufferView
}

/**
 * The variants and their functions
 */
const VARIANTS: Record<Argon2Algorithm, { sync: typeof argon2id, async: typeof argon2idAsync }> = {
    argon2d: {sync: argon2d, async: argon2dAsync},
    argon2i: {sync: argon2i, async: argon2iAsync},
    argon2id: {sync: argon2id, async: argon2idAsync}
}

/**
 * The largest memory the implementation in JavaScript takes, in bytes: its blocks are in one typed array
 */
const MAX_MEMORY_BYTES: number = 2 ** 32 - 1

/**
 * The largest key the implementation in JavaScript derives, in bytes
 */
const MAX_TAG_LENGTH: number = 2 ** 29 - 1

/**
 * The variant and the input of a derivation, checked as `crypto.argon2` of Node.js checks them
 * @param algorithm
 * @param parameters
 */
function checked(algorithm: unknown, parameters: unknown): { variant: Argon2Algorithm, password: Uint8Array, salt: Uint8Array, options: Record<string, unknown> } {
    if (typeof algorithm !== 'string') throw invalidArgType('algorithm', 'of type string', algorithm)
    if (!Object.hasOwn(VARIANTS, algorithm)) throw invalidArgValue('algorithm', algorithm, 'must be one of: \'argon2d\', \'argon2i\', \'argon2id\'')
    if (typeof parameters !== 'object' || parameters === null || Array.isArray(parameters)) throw invalidArgType('parameters', 'of type object', parameters)
    const input: Partial<Argon2Parameters> = parameters
    const password: Uint8Array = bytesOf(input.message, 'parameters.message')
    const salt: Uint8Array = bytesOf(input.nonce, 'parameters.nonce')
    if (salt.byteLength < 8) throw outOfRange('parameters.nonce.byteLength', '>= 8 && <= 4294967295', salt.byteLength)
    const parallelism: number = validateInteger(input.parallelism, 'parameters.parallelism', 1, 2 ** 24 - 1)
    const tagLength: number = validateInteger(input.tagLength, 'parameters.tagLength', 4, 2 ** 32 - 1)
    const memory: number = validateInteger(input.memory, 'parameters.memory', 8 * parallelism, 2 ** 32 - 1)
    const passes: number = validateInteger(input.passes, 'parameters.passes', 1, 2 ** 32 - 1)
    const secret: Uint8Array | undefined = input.secret === undefined ? undefined : bytesOf(input.secret, 'parameters.secret')
    const associatedData: Uint8Array | undefined = input.associatedData === undefined ? undefined : bytesOf(input.associatedData, 'parameters.associatedData')
    if (memory * 1024 > MAX_MEMORY_BYTES) throw nodeError(RangeError, 'ERR_OUT_OF_RANGE', `The memory of argon2 in JavaScript is at most 4 GiB (${MAX_MEMORY_BYTES >>> 10} KiB blocks). Received ${memory}`)
    if (tagLength > MAX_TAG_LENGTH) throw nodeError(RangeError, 'ERR_OUT_OF_RANGE', `The key derived by argon2 in JavaScript is at most ${MAX_TAG_LENGTH} bytes. Received ${tagLength}`)
    return {
        variant: algorithm as Argon2Algorithm,
        password: password,
        salt: salt,
        options: {
            t: passes,
            m: memory,
            p: parallelism,
            dkLen: tagLength,
            maxmem: MAX_MEMORY_BYTES,
            ...secret ? {key: secret} : {},
            ...associatedData ? {personalization: associatedData} : {}
        }
    }
}

/**
 * Derive a key with Argon2 (RFC 9106, version 0x13), as `crypto.argon2Sync` of Node.js does (Node.js 24.7 and later),
 * in JavaScript: the same arguments, the same key, the same errors (their `code`) for the invalid arguments. The memory
 * is at most 4 GiB. It blocks the thread for the whole derivation: run it in a worker thread, or use {@link argon2}.
 * @param algorithm `'argon2id'` (for passwords), `'argon2i'` or `'argon2d'`.
 * @param parameters The password (`message`), the salt (`nonce`, 8 bytes at least), the costs (`passes`, `memory` in KiB,
 * `parallelism`), the length of the key (`tagLength`), and optionally a `secret` and `associatedData`.
 * @returns The key, as a `Buffer` of `tagLength` bytes.
 * @throws {TypeError} When an argument is of another type, or the algorithm is unknown (`code`
 * `'ERR_INVALID_ARG_TYPE'`, `'ERR_INVALID_ARG_VALUE'`).
 * @throws {RangeError} When a number is out of its range (`code` `'ERR_OUT_OF_RANGE'`).
 * @example
 * ```typescript
 * import {randomBytes} from 'node:crypto'
 * import {argon2Sync} from '@lakutata/crypto-compat'
 *
 * //The minimum of OWASP for passwords: 19 MiB, 2 passes, 1 lane
 * const key: Buffer = argon2Sync('argon2id', {message: 'correct horse battery staple', nonce: randomBytes(16), parallelism: 1, tagLength: 32, memory: 19456, passes: 2})
 * console.log(key.length)
 * //32
 * ```
 */
export function argon2Sync(algorithm: Argon2Algorithm, parameters: Argon2Parameters): Buffer {
    const {variant, password, salt, options} = checked(algorithm, parameters)
    const key: Uint8Array = VARIANTS[variant].sync(password, salt, options)
    return Buffer.from(key.buffer, key.byteOffset, key.byteLength)
}

/**
 * The worker threads of the derivations, started when first used
 */
let pool: WorkerPool | undefined

/**
 * The worker threads of the derivations (undefined when their code is not built: in the sources run without the build)
 */
export function argon2Pool(): WorkerPool | undefined {
    if (!argon2WorkerCode) return undefined
    return pool ??= new WorkerPool(argon2WorkerCode)
}

/**
 * Derive a key with Argon2 (RFC 9106, version 0x13), as `crypto.argon2` of Node.js does (Node.js 24.7 and later), in
 * JavaScript: the same arguments, the same key, the same errors. The invalid arguments throw at once; the derivation
 * runs in a worker thread (as the native one runs in the thread pool of Node.js), up to 4 at a time, then the callback
 * is called. The memory is at most 4 GiB.
 * @param algorithm `'argon2id'` (for passwords), `'argon2i'` or `'argon2d'`.
 * @param parameters The password (`message`), the salt (`nonce`, 8 bytes at least), the costs (`passes`, `memory` in KiB,
 * `parallelism`), the length of the key (`tagLength`), and optionally a `secret` and `associatedData`.
 * @param callback Called with `null` and the key (a `Buffer` of `tagLength` bytes), or with the error of the
 * derivation.
 * @throws {TypeError} When an argument is of another type, the algorithm is unknown or the callback is not a function.
 * @throws {RangeError} When a number is out of its range.
 * @example
 * ```typescript
 * import {randomBytes} from 'node:crypto'
 * import {argon2} from '@lakutata/crypto-compat'
 *
 * argon2('argon2id', {message: 'correct horse battery staple', nonce: randomBytes(16), parallelism: 1, tagLength: 32, memory: 19456, passes: 2}, (error: Error | null, key?: Buffer): void => {
 *     if (error) throw error
 *     console.log(key!.toString('base64'))
 * })
 * ```
 */
export function argon2(algorithm: Argon2Algorithm, parameters: Argon2Parameters, callback: (error: Error | null, derivedKey?: Buffer) => void): void {
    const {variant, password, salt, options} = checked(algorithm, parameters)
    if (typeof callback !== 'function') throw invalidArgType('callback', 'of type function', callback)
    //Called out of the promise: an error the callback throws is uncaught, as with Node.js
    const workers: WorkerPool | undefined = argon2Pool()
    const derivation: Promise<Uint8Array> = workers
        ? workers.run<Argon2Answer>({variant: variant, password: Uint8Array.from(password), salt: Uint8Array.from(salt), options: options}).then((answer: Argon2Answer): Uint8Array => {
            if (answer.error) throw Object.assign(new Error(answer.error.message), {name: answer.error.name})
            return answer.key!
        })
        : VARIANTS[variant].async(password, salt, options)
    derivation.then(
        (key: Uint8Array): void => process.nextTick(callback, null, Buffer.from(key.buffer, key.byteOffset, key.byteLength)),
        (error: Error): void => process.nextTick(callback, error)
    )
}
