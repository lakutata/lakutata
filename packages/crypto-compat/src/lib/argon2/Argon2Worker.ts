import {parentPort} from 'node:worker_threads'
import {argon2d, argon2i, argon2id} from '../../vendor/noble-hashes/argon2.js'

/**
 * A derivation asked of the worker thread
 */
export interface Argon2Job {
    id: number
    variant: 'argon2d' | 'argon2i' | 'argon2id'
    password: Uint8Array
    salt: Uint8Array
    options: Record<string, unknown>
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
 * The variants
 */
const VARIANTS = {argon2d: argon2d, argon2i: argon2i, argon2id: argon2id}

/**
 * The worker thread of the derivations: each message a derivation, answered with its key or its error. Bundled into a
 * string by the build (scripts/workers.mjs), started from it (new Worker(code, {eval: true})).
 */
export function runArgon2Worker(): void {
    parentPort!.on('message', (job: Argon2Job): void => {
        let answer: Argon2Answer
        try {
            const key: Uint8Array = VARIANTS[job.variant](job.password, job.salt, job.options)
            answer = {id: job.id, key: key}
        } catch (error: unknown) {
            answer = {id: job.id, error: {name: (error as Error).name, message: (error as Error).message}}
        }
        parentPort!.postMessage(answer, answer.key ? [answer.key.buffer as ArrayBuffer] : [])
    })
}
