import zlib from 'node:zlib'
import {bytesOf, checkInitial, crcOf} from './internal/Crc.js'

/**
 * The data a checksum is computed on: a string is read as UTF-8
 */
export type ChecksumInput = string | Uint8Array

/**
 * The CRC-32 of node:zlib (Node.js 22.2, 20.15 and later, Bun), the same checksums as the one in JavaScript
 */
const nativeCrc32: ((data: Uint8Array, value: number) => number) | undefined = typeof (zlib as { crc32?: unknown }).crc32 === 'function' ? (zlib as unknown as { crc32: (data: Uint8Array, value: number) => number }).crc32 : undefined

/**
 * Compute the CRC-32 checksum of data (ISO-HDLC, the one of zlib, gzip, ZIP and PNG). The checksum of a long input can
 * be computed in parts: pass the checksum of the previous parts as `initial`.
 * @param data The data: a string is read as UTF-8.
 * @param initial The checksum of the data before this part, 0 for the first part.
 * @returns The checksum, an unsigned 32-bit integer.
 * @throws {TypeError} When the data is neither a string nor a `Uint8Array`.
 * @throws {RangeError} When `initial` is not an integer from 0 to 0xFFFFFFFF.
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
    if (!nativeCrc32) return crcOf(data, initial, 0xEDB88320)
    checkInitial(initial)
    return nativeCrc32(bytesOf(data), initial)
}

/**
 * Compute the CRC-32C checksum of data (Castagnoli, the one of iSCSI, ext4, Kafka record batches and Google Cloud
 * Storage). The checksum of a long input can be computed in parts: pass the checksum of the previous parts as `initial`.
 * @param data The data: a string is read as UTF-8.
 * @param initial The checksum of the data before this part, 0 for the first part.
 * @returns The checksum, an unsigned 32-bit integer.
 * @throws {TypeError} When the data is neither a string nor a `Uint8Array`.
 * @throws {RangeError} When `initial` is not an integer from 0 to 0xFFFFFFFF.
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
