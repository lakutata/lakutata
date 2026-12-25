import os from 'node:os'
import {Worker} from 'node:worker_threads'

/**
 * A job waiting for its answer
 */
interface Pending {
    resolve: (answer: any) => void
    reject: (error: Error) => void
}

/**
 * A worker of the pool: its job in progress
 */
interface PoolWorker {
    worker: Worker
    job?: number
}

/**
 * A pool of worker threads started from a string of code (new Worker(code, {eval: true}): no file of the package is
 * looked for, whatever bundles the application), each one running one job at a time. The workers are started when the
 * jobs need them, up to the size of the pool, and kept for the next jobs; an idle worker does not keep the process
 * alive. A job whose worker fails or exits is rejected; the worker is replaced by the next job.
 */
export class WorkerPool {

    readonly #code: string

    readonly #size: number

    readonly #workers: PoolWorker[] = []

    readonly #queue: { message: { id: number }, transfer: ArrayBuffer[] }[] = []

    readonly #pending: Map<number, Pending> = new Map()

    #next: number = 0

    /**
     * @param code The code of the workers: a CommonJS script answering each message {id, …} with a message {id, …}
     * @param size The largest number of workers, by default the number of CPUs up to 4 (the threads of libuv)
     */
    constructor(code: string, size: number = Math.max(1, Math.min(4, os.cpus().length))) {
        this.#code = code
        this.#size = size
    }

    /**
     * Run a job: its answer once a worker gave it
     * @param message The job, given its identifier
     * @param transfer The buffers moved to the worker
     */
    public run<T>(message: Record<string, unknown>, transfer: ArrayBuffer[] = []): Promise<T> {
        const id: number = this.#next++
        return new Promise((resolve: (answer: T) => void, reject: (error: Error) => void): void => {
            this.#pending.set(id, {resolve: resolve, reject: reject})
            this.#queue.push({message: {...message, id: id}, transfer: transfer})
            this.#dispatch()
        })
    }

    /**
     * Give the waiting jobs to the idle workers, starting workers as needed
     */
    #dispatch(): void {
        while (this.#queue.length) {
            let idle: PoolWorker | undefined = this.#workers.find((candidate: PoolWorker): boolean => candidate.job === undefined)
            if (!idle && this.#workers.length < this.#size) idle = this.#start()
            if (!idle) return
            const {message, transfer} = this.#queue.shift()!
            idle.job = message.id
            idle.worker.ref()
            idle.worker.postMessage(message, transfer)
        }
    }

    /**
     * A new worker
     */
    #start(): PoolWorker {
        //Without the options of the command line of the process, which a worker inherits: with --input-type=module, its
        //code (CommonJS) would run as an ES module
        const entry: PoolWorker = {worker: new Worker(this.#code, {eval: true, execArgv: []})}
        entry.worker.unref()
        entry.worker.on('message', (answer: { id: number }): void => {
            const pending: Pending | undefined = this.#pending.get(answer.id)
            this.#pending.delete(answer.id)
            entry.job = undefined
            entry.worker.unref()
            pending?.resolve(answer)
            this.#dispatch()
        })
        const fail = (error: Error): void => {
            const index: number = this.#workers.indexOf(entry)
            if (index < 0) return
            this.#workers.splice(index, 1)
            if (entry.job !== undefined) {
                const pending: Pending | undefined = this.#pending.get(entry.job)
                this.#pending.delete(entry.job)
                pending?.reject(error)
            }
            this.#dispatch()
        }
        entry.worker.on('error', fail)
        entry.worker.on('exit', (code: number): void => fail(new Error(`The worker thread exited (code ${code})`)))
        this.#workers.push(entry)
        return entry
    }

    /**
     * The workers running (for the tests)
     */
    public get workers(): Worker[] {
        return this.#workers.map((entry: PoolWorker): Worker => entry.worker)
    }
}
