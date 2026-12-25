/**
 * The data a checksum is computed on: a string is read as UTF-8
 */
export type ChecksumInput = string | Uint8Array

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
function bytesOf(data: ChecksumInput): Uint8Array {
    if (typeof data === 'string') return Buffer.from(data, 'utf8')
    if (data instanceof Uint8Array) return data
    throw new TypeError('The data of a checksum must be a string or a Uint8Array (a Buffer)')
}

/**
 * The CRC-32 of the data with a reflected polynomial, continuing the one of the data before it
 * @param data
 * @param initial
 * @param polynomial
 */
function crcOf(data: ChecksumInput, initial: number, polynomial: number): number {
    if (!Number.isInteger(initial) || initial < 0 || initial > 0xFFFFFFFF) throw new RangeError('The initial value of a checksum must be an integer from 0 to 0xFFFFFFFF')
    const bytes: Uint8Array = bytesOf(data)
    const table: Uint32Array = tableOf(polynomial)
    let crc: number = ~initial
    for (let index: number = 0; index < bytes.length; index++) crc = table[(crc ^ bytes[index]) & 0xFF] ^ (crc >>> 8)
    return ~crc >>> 0
}

/**
 * Compute the CRC-32 checksum of data (ISO-HDLC, the one of zlib, gzip, ZIP and PNG). The checksum of a long input can
 * be computed in parts: pass the checksum of the previous parts as `initial`.
 * @param data The data: a string is read as UTF-8.
 * @param initial The checksum of the data before this part, 0 for the first part.
 * @returns The checksum, an unsigned 32-bit integer.
 * @example
 * ```typescript
 * import {crc32} from 'lakutata/utils'
 *
 * console.log(crc32('123456789').toString(16)) //cbf43926
 * //The same, computed in two parts
 * console.log(crc32('6789', crc32('12345')).toString(16)) //cbf43926
 * ```
 */
export function crc32(data: ChecksumInput, initial: number = 0): number {
    return crcOf(data, initial, 0xEDB88320)
}

/**
 * Compute the CRC-32C checksum of data (Castagnoli, the one of iSCSI, ext4, Kafka record batches and Google Cloud
 * Storage). The checksum of a long input can be computed in parts: pass the checksum of the previous parts as `initial`.
 * @param data The data: a string is read as UTF-8.
 * @param initial The checksum of the data before this part, 0 for the first part.
 * @returns The checksum, an unsigned 32-bit integer.
 * @example
 * ```typescript
 * import {crc32c} from 'lakutata/utils'
 *
 * console.log(crc32c('123456789').toString(16)) //e3069283
 * ```
 */
export function crc32c(data: ChecksumInput, initial: number = 0): number {
    return crcOf(data, initial, 0x82F63B78)
}
