/**
 * The outcomes of the package and of node:crypto compared by what they do: their results, and whether (and at which
 * step) a call fails; not how an error is worded (its class, code and message), which the releases of Node.js change.
 * The outcomes are recorded with their errors in full, so that a difference shows them
 */
import assert from 'node:assert'
import {isDeepStrictEqual} from 'node:util'

/**
 * An error in the outcomes of the scenarios: `error …`, `error:…`, after a step (`update: error …`) or a callback
 * (`callback error:…`, `callback:error:…`)
 */
const ERROR: RegExp = /^((?:[\w-]+: )?(?:callback[ :])?)error(?:[: ][\s\S]*)?$/

/**
 * An outcome with its errors made alike: each error entry becomes `error` (after its step, or its callback), the
 * `error` member of an object (an outcome `{value?, error?}`, the result of a WebCrypto call) `'error'`; the results
 * are kept as they are
 * @param outcome
 */
export function functional<T>(outcome: T): T {
    if (typeof outcome === 'string') {
        const match: RegExpExecArray | null = ERROR.exec(outcome)
        return (match ? `${match[1]}error` : outcome) as T
    }
    if (Array.isArray(outcome)) return outcome.map((entry: unknown): unknown => functional(entry)) as T
    if (outcome !== null && typeof outcome === 'object' && Object.getPrototypeOf(outcome) === Object.prototype) {
        const made: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(outcome)) made[key] = key === 'error' && value !== undefined ? 'error' : functional(value)
        return made as T
    }
    return outcome
}

/**
 * Whether two outcomes are the same functionally (see functional)
 * @param actual
 * @param expected
 */
export function sameOutcome(actual: unknown, expected: unknown): boolean {
    return isDeepStrictEqual(functional(actual), functional(expected))
}

/**
 * Assert that the package does what node:crypto does: the same results, failing where it fails. The difference is
 * shown with the outcomes in full
 * @param actual
 * @param expected
 * @param message
 */
export function assertSameOutcome(actual: unknown, expected: unknown, message?: string): void {
    if (sameOutcome(actual, expected)) return
    assert.deepStrictEqual(actual, expected, message)
    //Equal in full but not functionally cannot be: the outcomes differ in a result
    assert.fail(message ?? 'the outcomes differ')
}
