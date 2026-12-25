import zlib from 'node:zlib'
import {compressChecked} from './internal/zstd/Codec.js'
import {type ZstdFrame, zstdDecode, zstdFrames} from './internal/zstd/Decoder.js'

/**
 * Whether the runtime has the zstd of node:zlib (Node.js 22.15, 23.8 and later, Bun): older runtimes use the encoder
 * and the decoder in JavaScript
 */
const nativeZstd: boolean = typeof zlib.zstdCompressSync === 'function' && typeof zlib.zstdDecompressSync === 'function' && typeof zlib.zstdCompress === 'function' && typeof zlib.zstdDecompress === 'function'

/**
 * The bytes of the data to compress
 * @param data
 */
function uncompressedOf(data: string | Uint8Array): Uint8Array {
    if (typeof data === 'string') return Buffer.from(data, 'utf8')
    if (data instanceof Uint8Array) return data
    throw new TypeError('The data to compress must be a string or a Uint8Array (a Buffer)')
}

/**
 * The bytes of the data to decompress
 * @param data
 */
function compressedOf(data: Uint8Array): Uint8Array {
    if (data instanceof Uint8Array) return data
    throw new TypeError('The data to decompress must be a Uint8Array (a Buffer)')
}

/**
 * The level (3 by default) and the checksum flag (true by default) of the options
 * @param options
 */
function settingsOf(options: { level?: number, checksum?: boolean } | undefined): { level: number, checksum: boolean } {
    const level: number = options?.level ?? 3
    if (!Number.isInteger(level)) throw new RangeError('The level of zstd must be an integer')
    return {level: level, checksum: options?.checksum ?? true}
}

/**
 * The options of the zstd of node:zlib: the compression level and the checksum flag
 * @param settings
 */
function nativeOptions(settings: { level: number, checksum: boolean }): zlib.ZstdOptions {
    return {
        params: {
            [zlib.constants.ZSTD_c_compressionLevel]: settings.level,
            [zlib.constants.ZSTD_c_checksumFlag]: settings.checksum ? 1 : 0
        }
    }
}

/**
 * The bytes as a Buffer, without a copy
 * @param bytes
 */
function asBuffer(bytes: Uint8Array): Buffer {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

/**
 * The zstd frames of the data, each one decompressed on its own by node:zlib: its zstd decompresses the first frame
 * only and gives the content decompressed so far of a truncated frame without an error. The walk over the frames throws
 * on a truncated frame and on bytes after the last frame, and skips the skippable frames.
 * @param data
 */
function nativeFramesOf(data: Uint8Array): Uint8Array[] {
    return zstdFrames(data).filter((frame: ZstdFrame): boolean => !frame.skippable).map((frame: ZstdFrame): Uint8Array => data.subarray(frame.start, frame.end))
}

/**
 * Compress data with Zstandard (zstd, RFC 8878) into a single frame that any zstd decoder can read: the `zstd`
 * command, `node:zlib`, zstd libraries in other languages. When `node:zlib` supports zstd (Node.js 22.15 and 23.8
 * onward, and Bun), it compresses the data; on older runtimes, an encoder written in JavaScript does.
 * @param data The data: a string is compressed as UTF-8.
 * @param options `level`: the compression level, 3 by default, from 1 (the fastest) to 22 (the smallest output);
 * negative levels are faster still, and levels above 22 or below zstd's minimum (-131072) are clamped. The level is
 * used only when `node:zlib` compresses: the JavaScript encoder always compresses at level 3. `checksum`: whether the
 * frame carries a checksum of its content, which decompression verifies (`true` by default).
 * @returns The compressed frame, as a `Buffer`.
 * @throws {TypeError} When the data is neither a string nor a `Uint8Array`.
 * @throws {RangeError} When the level is not an integer.
 * @example
 * ```typescript
 * import {zstdCompressSync, zstdDecompressSync} from 'lakutata/utils'
 *
 * const text: string = 'All work and no play makes Jack a dull boy. '.repeat(100)
 * const compressed: Buffer = zstdCompressSync(text, {level: 19})
 * console.log(compressed.length < text.length, zstdDecompressSync(compressed).toString() === text)
 * //true true
 * ```
 */
export function zstdCompressSync(data: string | Uint8Array, options?: { level?: number, checksum?: boolean }): Buffer {
    const bytes: Uint8Array = uncompressedOf(data)
    const settings: { level: number, checksum: boolean } = settingsOf(options)
    if (nativeZstd) return zlib.zstdCompressSync(bytes, nativeOptions(settings))
    return asBuffer(compressChecked(bytes, settings.checksum))
}

/**
 * Decompress Zstandard (zstd) data: a single frame, or several consecutive frames whose contents are concatenated;
 * skippable frames are skipped. When `node:zlib` supports zstd (Node.js 22.15 and 23.8 onward, and Bun), it
 * decompresses the frames; on older runtimes, a decoder written in JavaScript does. Frames that need a dictionary are
 * not supported.
 * @param data The compressed data; empty data gives an empty `Buffer`.
 * @returns The decompressed content, as a `Buffer`.
 * @throws {TypeError} When the data is not a `Uint8Array`.
 * @throws {Error} When the data is not zstd data, is truncated or corrupt, has bytes after its last frame, or does not
 * match the checksum of its content.
 * @example
 * ```typescript
 * import {zstdCompressSync, zstdDecompressSync} from 'lakutata/utils'
 *
 * //Two consecutive frames decompress into a single result
 * const frames: Buffer = Buffer.concat([zstdCompressSync('Hello, '), zstdCompressSync('world')])
 * console.log(zstdDecompressSync(frames).toString())
 * //Hello, world
 * ```
 */
export function zstdDecompressSync(data: Uint8Array): Buffer {
    const bytes: Uint8Array = compressedOf(data)
    if (!nativeZstd) return asBuffer(zstdDecode(bytes))
    const frames: Uint8Array[] = nativeFramesOf(bytes)
    if (frames.length === 1 && frames[0].length === bytes.length) return zlib.zstdDecompressSync(bytes)
    return Buffer.concat(frames.map((frame: Uint8Array): Buffer => zlib.zstdDecompressSync(frame)))
}

/**
 * Compress data with Zstandard (zstd, RFC 8878) into a single frame, as {@link zstdCompressSync} does, without
 * blocking the thread when `node:zlib` supports zstd (Node.js 22.15 and 23.8 onward, and Bun): `node:zlib` compresses
 * in its thread pool. On older runtimes, the JavaScript encoder compresses on the calling thread.
 * @param data The data: a string is compressed as UTF-8.
 * @param options `level`: the compression level, 3 by default, from 1 (the fastest) to 22 (the smallest output);
 * negative levels are faster still, and levels above 22 or below zstd's minimum (-131072) are clamped. The level is
 * used only when `node:zlib` compresses: the JavaScript encoder always compresses at level 3. `checksum`: whether the
 * frame carries a checksum of its content, which decompression verifies (`true` by default).
 * @returns A promise that resolves to the compressed frame, as a `Buffer`.
 * @throws {TypeError} When the data is neither a string nor a `Uint8Array` (the promise rejects).
 * @throws {RangeError} When the level is not an integer (the promise rejects).
 * @example
 * ```typescript
 * import {zstdCompress, zstdDecompress} from 'lakutata/utils'
 *
 * const compressed: Buffer = await zstdCompress(JSON.stringify({items: Array.from({length: 1000}, (_: unknown, id: number) => ({id: id}))}))
 * const items: { id: number }[] = JSON.parse((await zstdDecompress(compressed)).toString()).items
 * console.log(items.length)
 * //1000
 * ```
 */
export async function zstdCompress(data: string | Uint8Array, options?: { level?: number, checksum?: boolean }): Promise<Buffer> {
    const bytes: Uint8Array = uncompressedOf(data)
    const settings: { level: number, checksum: boolean } = settingsOf(options)
    if (nativeZstd) {
        return await new Promise((resolve: (value: Buffer) => void, reject: (reason: Error) => void): void => {
            zlib.zstdCompress(bytes, nativeOptions(settings), (error: Error | null, result: Buffer): void => error ? reject(error) : resolve(result))
        })
    }
    //The encoder in JavaScript computes on the calling thread
    return asBuffer(compressChecked(bytes, settings.checksum))
}

/**
 * Decompress Zstandard (zstd) data, as {@link zstdDecompressSync} does, without blocking the thread when `node:zlib`
 * supports zstd (Node.js 22.15 and 23.8 onward, and Bun): `node:zlib` decompresses in its thread pool. On older
 * runtimes, the JavaScript decoder decompresses on the calling thread.
 * @param data The compressed data: one or more frames, skippable frames included; empty data gives an empty `Buffer`.
 * @returns A promise that resolves to the decompressed content, as a `Buffer`.
 * @throws {TypeError} When the data is not a `Uint8Array` (the promise rejects).
 * @throws {Error} When the data is not zstd data, is truncated or corrupt, has bytes after its last frame, or does not
 * match the checksum of its content (the promise rejects).
 * @example
 * ```typescript
 * import {readFile} from 'node:fs/promises'
 * import {zstdDecompress} from 'lakutata/utils'
 *
 * //A file compressed by the zstd command (zstd notes.txt)
 * const text: string = (await zstdDecompress(await readFile('notes.txt.zst'))).toString()
 * console.log(text.length)
 * ```
 */
export async function zstdDecompress(data: Uint8Array): Promise<Buffer> {
    const bytes: Uint8Array = compressedOf(data)
    if (!nativeZstd) {
        //The decoder in JavaScript computes on the calling thread
        return asBuffer(zstdDecode(bytes))
    }
    const parts: Buffer[] = await Promise.all(nativeFramesOf(bytes).map((frame: Uint8Array): Promise<Buffer> => new Promise((resolve: (value: Buffer) => void, reject: (reason: Error) => void): void => {
        zlib.zstdDecompress(frame, (error: Error | null, result: Buffer): void => error ? reject(error) : resolve(result))
    })))
    return parts.length === 1 ? parts[0] : Buffer.concat(parts)
}
