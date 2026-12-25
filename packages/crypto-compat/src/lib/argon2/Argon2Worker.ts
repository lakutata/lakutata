import {parentPort} from 'node:worker_threads'
import {argon2d, argon2i, argon2id} from '../../vendor/noble-hashes/argon2.js'
import {type JsDigest} from '../hashes/HashTable.js'
import {pbkdf2Bytes} from '../hashes/Kdf.js'

/**
 * A derivation of Argon2 asked of the worker thread
 */
export interface Argon2Job {
    id: number
    kind?: 'argon2'
    variant: 'argon2d' | 'argon2i' | 'argon2id'
    password: Uint8Array
    salt: Uint8Array
    options: Record<string, unknown>
}

/**
 * A derivation of PBKDF2 on a digest of the package asked of the worker thread
 */
export interface Pbkdf2Job {
    id: number
    kind: 'pbkdf2'
    digest: JsDigest
    password: Uint8Array
    salt: Uint8Array
    iterations: number
    keylen: number
}

/**
 * The answer of the worker thread: the key, or the error
 */
export interface Argon2Answer {
    id: number
    key?: Uint8Array
    error?: { name: string, message: string }
}

/**
 * The answer of a derivation, of either kind
 */
export type DerivationAnswer = Argon2Answer

/**
 * The variants
 */
const VARIANTS = {argon2d: argon2d, argon2i: argon2i, argon2id: argon2id}

/**
 * The worker thread of the derivations (Argon2, PBKDF2 on the digests of the package): each message a derivation,
 * answered with its key or its error. Bundled into a
 * string by the build (scripts/workers.mjs), started from it (new Worker(code, {eval: true})).
 */
export function runArgon2Worker(): void {
    parentPort!.on('message', (job: Argon2Job | Pbkdf2Job): void => {
        let answer: Argon2Answer
        try {
            const key: Uint8Array = job.kind === 'pbkdf2' ? pbkdf2Bytes(job.digest, job.password, job.salt, job.iterations, job.keylen) : VARIANTS[job.variant](job.password, job.salt, job.options)
            answer = {id: job.id, key: key}
        } catch (error: unknown) {
            answer = {id: job.id, error: {name: (error as Error).name, message: (error as Error).message}}
        }
        parentPort!.postMessage(answer, answer.key ? [answer.key.buffer as ArrayBuffer] : [])
    })
}
