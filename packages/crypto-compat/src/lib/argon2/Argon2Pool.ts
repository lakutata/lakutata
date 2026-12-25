import {WorkerPool} from '../internal/WorkerPool.js'
import {argon2WorkerCode} from './Argon2WorkerCode.js'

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
