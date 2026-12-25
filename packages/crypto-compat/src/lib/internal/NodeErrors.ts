/**
 * The errors are those of lib/internal/errors.js and lib/internal/validators.js of Node.js 24.11.1 (MIT, see THIRD_PARTY_NOTICES.md)
 */
import {inspect} from 'node:util'

/**
 * An error of Node.js: its class, with the code Node.js gives it (`err.code`) and in its name as Node.js shows it
 */
export type NodeError = Error & { code: string }

/**
 * An error with a code of Node.js (ERR_INVALID_ARG_TYPE…), as the errors of node:crypto are
 * @param ErrorClass
 * @param code
 * @param message
 */
export function nodeError(ErrorClass: ErrorConstructor | TypeErrorConstructor | RangeErrorConstructor, code: string, message: string): NodeError {
    const error: NodeError = Object.assign(new ErrorClass(message), {code: code})
    //Shown as Node.js shows its errors: "TypeError [ERR_INVALID_ARG_TYPE]: …"
    Object.defineProperty(error, 'stack', {value: (error.stack ?? '').replace(/^\w*Error/, `${error.name} [${code}]`), writable: true, configurable: true})
    Object.defineProperty(error, 'toString', {value: (): string => `${error.name} [${code}]: ${error.message}`, writable: true, configurable: true})
    return error
}

/**
 * The value received, as Node.js describes it in its errors (determineSpecificType of lib/internal/errors.js)
 * @param value
 */
export function received(value: unknown): string {
    if (value === null) return 'Received null'
    if (value === undefined) return 'Received undefined'
    switch (typeof value) {
        case 'bigint':
            return `Received type bigint (${value}n)`
        case 'number':
            if (value === 0) return 1 / value === -Infinity ? 'Received type number (-0)' : 'Received type number (0)'
            return `Received type number (${value})`
        case 'boolean':
            return `Received type boolean (${value})`
        case 'symbol':
            return `Received type symbol (${String(value)})`
        case 'function':
            return `Received function ${(value as { name: string }).name}`
        case 'object': {
            const constructor: unknown = (value as { constructor?: unknown }).constructor
            if (typeof constructor === 'function' && constructor.name) return `Received an instance of ${constructor.name}`
            return `Received ${inspect(value, {depth: -1})}`
        }
        case 'string': {
            const text: string = value.length > 28 ? `${value.slice(0, 25)}...` : value
            return text.includes('\'') ? `Received type string (${JSON.stringify(text)})` : `Received type string ('${text}')`
        }
        default:
            return `Received ${inspect(value, {depth: -1})}`
    }
}

/**
 * A number as Node.js writes it in its range errors: the integers above 2^32 with their thousands separated by "_"
 * @param value
 */
function rangeNumber(value: number): string {
    if (Number.isInteger(value) && Math.abs(value) > 2 ** 32) {
        const digits: string = String(Math.abs(value))
        let grouped: string = ''
        for (let end: number = digits.length; end > 0; end -= 3) grouped = `${digits.slice(Math.max(0, end - 3), end)}${grouped ? `_${grouped}` : ''}`
        return value < 0 ? `-${grouped}` : grouped
    }
    return String(value)
}

/**
 * ERR_INVALID_ARG_TYPE: an argument (or a property: "parameters.message") of another type
 * @param name The name of the argument, or of the property ("parameters.message")
 * @param expected What it must be: "of type string", "of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView"
 * @param value
 */
export function invalidArgType(name: string, expected: string, value: unknown): NodeError {
    const kind: string = name.includes('.') ? 'property' : 'argument'
    return nodeError(TypeError, 'ERR_INVALID_ARG_TYPE', `The "${name}" ${kind} must be ${expected}. ${received(value)}`)
}

/**
 * ERR_INVALID_ARG_VALUE: an argument whose value is not one of those accepted
 * @param name
 * @param value
 * @param reason "must be one of: 'a', 'b'", "is invalid"
 */
export function invalidArgValue(name: string, value: unknown, reason: string = 'is invalid'): NodeError {
    const kind: string = name.includes('.') ? 'property' : 'argument'
    return nodeError(TypeError, 'ERR_INVALID_ARG_VALUE', `The ${kind} '${name}' ${reason}. Received ${inspect(value)}`)
}

/**
 * ERR_OUT_OF_RANGE: a number outside its range, or not an integer
 * @param name
 * @param range ">= 1 && <= 16777215", "an integer"
 * @param value
 */
export function outOfRange(name: string, range: string, value: unknown): NodeError {
    return nodeError(RangeError, 'ERR_OUT_OF_RANGE', `The value of "${name}" is out of range. It must be ${range}. Received ${typeof value === 'number' ? rangeNumber(value) : inspect(value)}`)
}

/**
 * An integer of a range, checked as validateInteger of Node.js does
 * @param value
 * @param name
 * @param min
 * @param max
 */
export function validateInteger(value: unknown, name: string, min: number, max: number): number {
    if (typeof value !== 'number') throw invalidArgType(name, 'of type number', value)
    if (!Number.isInteger(value)) throw outOfRange(name, 'an integer', value)
    if (value < min || value > max) throw outOfRange(name, `>= ${min} && <= ${max}`, value)
    return value
}

/**
 * The bytes of a string (in its encoding, UTF-8 by default), an ArrayBuffer, a Buffer, a TypedArray or a DataView, as
 * getArrayBufferOrView of Node.js reads them (without a copy)
 * @param value
 * @param name
 * @param encoding
 */
export function bytesOf(value: unknown, name: string, encoding?: string): Uint8Array {
    if (typeof value === 'string') return Buffer.from(value, (encoding === undefined || encoding === 'buffer' ? 'utf8' : encoding) as BufferEncoding)
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    if (value instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && value instanceof SharedArrayBuffer)) return new Uint8Array(value)
    throw invalidArgType(name, 'of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView', value)
}

/**
 * A string option, checked as getStringOption of Node.js does: absent (undefined or null), or a string
 * @param options
 * @param key
 */
export function stringOption(options: unknown, key: string): string | undefined {
    const value: unknown = options ? (options as Record<string, unknown>)[key] : undefined
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string') throw invalidArgType(`options.${key}`, 'of type string', value)
    return value
}

/**
 * An unsigned 32-bit integer option, checked as getUIntOption of Node.js does: -1 when absent (undefined or null)
 * @param options
 * @param key
 */
export function uintOption(options: unknown, key: string): number {
    const value: unknown = options ? (options as Record<string, unknown>)[key] : undefined
    if (value === undefined || value === null) return -1
    if (typeof value !== 'number' || value >>> 0 !== value) throw invalidArgValue(`options.${key}`, value)
    return value
}
