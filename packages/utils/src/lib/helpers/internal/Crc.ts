import {type ChecksumInput} from '../CRC32.js'

/**
 * The CRC-32 in JavaScript of utils (crc32 uses the native one of node:zlib where it has one)
 */

/**
 * The lookup tables of the CRC polynomials, by their reflected polynomial: built at their first use
 */
const tables: Map<number, Uint32Array> = new Map()

/**
 * The lookup table of a reflected CRC-32 polynomial
 * @param polynomial
 */
function tableOf(polynomial: number): Uint32Array {
    let table: Uint32Array | undefined = tables.get(polynomial)
    if (table) return table
    table = new Uint32Array(256)
    for (let byte: number = 0; byte < 256; byte++) {
        let crc: number = byte
        for (let bit: number = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ polynomial : crc >>> 1
        table[byte] = crc >>> 0
    }
    tables.set(polynomial, table)
    return table
}

/**
 * The bytes of the data
 * @param data
 */
export function bytesOf(data: ChecksumInput): Uint8Array {
    if (typeof data === 'string') return Buffer.from(data, 'utf8')
    if (data instanceof Uint8Array) return data
    throw new TypeError('The data of a checksum must be a string or a Uint8Array (a Buffer)')
}

/**
 * The initial value of a checksum, checked
 * @param initial
 */
export function checkInitial(initial: number): void {
    if (!Number.isInteger(initial) || initial < 0 || initial > 0xFFFFFFFF) throw new RangeError('The initial value of a checksum must be an integer from 0 to 0xFFFFFFFF')
}

/**
 * The CRC-32 of the data with a reflected polynomial, continuing the one of the data before it
 * @param data
 * @param initial
 * @param polynomial
 */
export function crcOf(data: ChecksumInput, initial: number, polynomial: number): number {
    checkInitial(initial)
    const bytes: Uint8Array = bytesOf(data)
    const table: Uint32Array = tableOf(polynomial)
    let crc: number = ~initial
    for (let index: number = 0; index < bytes.length; index++) crc = table[(crc ^ bytes[index]) & 0xFF] ^ (crc >>> 8)
    return ~crc >>> 0
}
