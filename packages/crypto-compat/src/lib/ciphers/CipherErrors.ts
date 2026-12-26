/**
 * The errors follow src/crypto/crypto_cipher.cc and lib/internal/errors.js of Node.js 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md)
 */
import {nodeError, type NodeError} from '../internal/NodeErrors.js'

/**
 * The errors of the ciphers, as node:crypto (Node.js 24) throws them: the codes of Node.js, and the errors of OpenSSL
 * without a code
 */

/**
 * A cipher no implementation knows
 */
export function unknownCipher(): NodeError {
    return nodeError(Error, 'ERR_CRYPTO_UNKNOWN_CIPHER', 'Unknown cipher')
}

/**
 * An initialization vector of a length the cipher does not take
 */
export function invalidIV(): NodeError {
    return nodeError(TypeError, 'ERR_CRYPTO_INVALID_IV', 'Invalid initialization vector')
}

/**
 * A key of a length the cipher does not take
 */
export function invalidKeyLength(): NodeError {
    return nodeError(RangeError, 'ERR_CRYPTO_INVALID_KEYLEN', 'Invalid key length')
}

/**
 * An authentication tag (or its length) the cipher does not take
 * @param message
 */
export function invalidAuthTag(message: string): NodeError {
    return nodeError(TypeError, 'ERR_CRYPTO_INVALID_AUTH_TAG', message)
}

/**
 * An operation the cipher refuses in its state: "Invalid state for operation getAuthTag", "Invalid state"
 * @param operation
 */
export function invalidState(operation?: string): NodeError {
    return nodeError(Error, 'ERR_CRYPTO_INVALID_STATE', operation ? `Invalid state for operation ${operation}` : 'Invalid state')
}

/**
 * A message longer than the cipher takes (CCM)
 */
export function invalidMessageLength(): NodeError {
    return nodeError(RangeError, 'ERR_CRYPTO_INVALID_MESSAGELEN', 'Invalid message length')
}

/**
 * An argument the cipher needs (the plaintext length of CCM)
 * @param message
 */
export function missingArgs(message: string): NodeError {
    return nodeError(TypeError, 'ERR_MISSING_ARGS', message)
}

/**
 * The error OpenSSL gives without a code: "Trying to add data in unsupported state", "Unsupported state or unable to
 * authenticate data"
 * @param message
 */
export function cipherFailure(message: string): Error {
    return new Error(message)
}

/**
 * An error of OpenSSL with its code: "error:1C800077:Provider routines::tag not set" (ERR_OSSL_TAG_NOT_SET)
 * @param code
 * @param message
 */
export function opensslError(code: string, message: string): NodeError {
    return nodeError(Error, code, message)
}

/**
 * The failure of an update
 */
export const UPDATE_FAILURE: string = 'Trying to add data in unsupported state'

/**
 * The failure of the final of an authenticated cipher
 */
export const AUTHENTICATION_FAILURE: string = 'Unsupported state or unable to authenticate data'

/**
 * The failure of the final of a cipher which is not authenticated
 */
export const FINAL_FAILURE: string = 'Unsupported state'
