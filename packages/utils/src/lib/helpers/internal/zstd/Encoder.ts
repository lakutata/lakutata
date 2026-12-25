/**
 * Derived from src/compress.ts, src/encode/blockWriter.ts, src/encode/frameWriter.ts and src/frame/checksum.ts of
 * zstdify 05b6263 (MIT, see THIRD_PARTY_NOTICES.md): the frame of zstdify at its level 3 (the fast strategy), its
 * blocks compressed, raw or RLE. Changed (marked lakutata:): the level is 3 only (no strategy to choose, no
 * dictionary); the entropy tables of a block are kept for the next blocks only when the block is written compressed
 * (zstdify kept the ones of a block written raw, which the decoders never see); a frame of more than 128 KiB declares
 * a window of 128 KiB (the reach of the matcher) instead of a single segment (a window of the content size, which the
 * streaming decoders refuse above 128 MiB); the content size is written on 8 bytes above 4 GiB; the content checksum
 * is computed by xxHash64; a frame of raw blocks only (rawBlocksFrame) is added
 */
import {xxHash64} from '../../XXHash.js'
import {buildCompressedBlockPayload, type SequenceEntropyContext, writeCompressedBlock} from './CompressedBlock.js'
import {buildFastMatcherSequences, createSequencePlannerState, type GreedyEncodeResult, type SequencePlannerState} from './SequencePlanner.js'

const ZSTD_MAGIC: number = 0xFD2FB528

const BLOCK_MAX: number = 128 * 1024

const WINDOW_SIZE: number = 128 * 1024

//lakutata: the Window_Descriptor of a window of 128 KiB: exponent 7 (2^(10 + 7)), mantissa 0
const WINDOW_DESCRIPTOR: number = 7 << 3

/**
 * The 128 KiB before the next block: the history and the block appended
 * @param history
 * @param chunk
 */
function appendHistory(history: Uint8Array, chunk: Uint8Array): Uint8Array {
    if (chunk.length === 0) return history
    if (chunk.length >= WINDOW_SIZE) {
        const out: Uint8Array = new Uint8Array(WINDOW_SIZE)
        out.set(chunk.subarray(chunk.length - WINDOW_SIZE), 0)
        return out
    }
    const total: number = history.length + chunk.length
    if (total <= WINDOW_SIZE) {
        const out: Uint8Array = new Uint8Array(total)
        out.set(history, 0)
        out.set(chunk, history.length)
        return out
    }
    const keepFromHistory: number = WINDOW_SIZE - chunk.length
    const out: Uint8Array = new Uint8Array(WINDOW_SIZE)
    out.set(history.subarray(history.length - keepFromHistory), 0)
    out.set(chunk, keepFromHistory)
    return out
}

/**
 * A 24-bit little-endian value
 * @param arr
 * @param offset
 * @param value
 */
function writeU24LE(arr: Uint8Array, offset: number, value: number): void {
    arr[offset] = value & 0xFF
    arr[offset + 1] = (value >> 8) & 0xFF
    arr[offset + 2] = (value >> 16) & 0xFF
}

/**
 * A Raw_Block
 * @param data
 * @param offset
 * @param size
 * @param last
 */
function writeRawBlock(data: Uint8Array, offset: number, size: number, last: boolean): Uint8Array {
    const result: Uint8Array = new Uint8Array(3 + size)
    writeU24LE(result, 0, (last ? 1 : 0) | (0 << 1) | (size << 3))
    result.set(data.subarray(offset, offset + size), 3)
    return result
}

/**
 * An RLE_Block
 * @param byte
 * @param size
 * @param last
 */
function writeRLEBlock(byte: number, size: number, last: boolean): Uint8Array {
    const result: Uint8Array = new Uint8Array(4)
    writeU24LE(result, 0, (last ? 1 : 0) | (1 << 1) | (size << 3))
    result[3] = byte & 0xFF
    return result
}

/**
 * The frame header: the magic number, the frame header descriptor, the window descriptor of a frame larger than the
 * window, the content size
 * @param contentSize
 * @param hasChecksum
 */
function writeFrameHeader(contentSize: number, hasChecksum: boolean): Uint8Array {
    if (!Number.isSafeInteger(contentSize) || contentSize < 0) throw new Error('contentSize must be a non-negative safe integer')
    const chunks: number[] = [ZSTD_MAGIC & 0xFF, (ZSTD_MAGIC >> 8) & 0xFF, (ZSTD_MAGIC >> 16) & 0xFF, (ZSTD_MAGIC >>> 24) & 0xFF]
    const checksumFlag: number = (hasChecksum ? 1 : 0) << 2
    if (contentSize <= WINDOW_SIZE) {
        //Single_Segment: the window is the content
        if (contentSize <= 255) {
            chunks.push((0 << 6) | (1 << 5) | checksumFlag, contentSize & 0xFF)
        } else if (contentSize <= 256 + 65535 - 1) {
            chunks.push((1 << 6) | (1 << 5) | checksumFlag, (contentSize - 256) & 0xFF, ((contentSize - 256) >> 8) & 0xFF)
        } else {
            chunks.push((2 << 6) | (1 << 5) | checksumFlag, contentSize & 0xFF, (contentSize >> 8) & 0xFF, (contentSize >> 16) & 0xFF, (contentSize >>> 24) & 0xFF)
        }
        return new Uint8Array(chunks)
    }
    //lakutata: a window of 128 KiB, the content size on 4 bytes, or 8 bytes above 4 GiB
    if (contentSize <= 0xFFFFFFFF) {
        chunks.push((2 << 6) | checksumFlag, WINDOW_DESCRIPTOR, contentSize & 0xFF, (contentSize >> 8) & 0xFF, (contentSize >> 16) & 0xFF, (contentSize >>> 24) & 0xFF)
    } else {
        const high: number = Math.floor(contentSize / 0x100000000)
        chunks.push((3 << 6) | checksumFlag, WINDOW_DESCRIPTOR, contentSize & 0xFF, (contentSize >> 8) & 0xFF, (contentSize >> 16) & 0xFF, (contentSize >>> 24) & 0xFF, high & 0xFF, (high >> 8) & 0xFF, (high >> 16) & 0xFF, (high >>> 24) & 0xFF)
    }
    return new Uint8Array(chunks)
}

/**
 * The Content_Checksum: the low 32 bits of the XXH64 of the content (seed 0), little-endian
 * @param input
 */
function writeContentChecksum(input: Uint8Array): Uint8Array {
    //lakutata: xxHash64 of lakutata instead of the xxh64 of zstdify
    const checksum: number = Number(xxHash64(input) & 0xFFFFFFFFn)
    return new Uint8Array([checksum & 0xFF, (checksum >>> 8) & 0xFF, (checksum >>> 16) & 0xFF, (checksum >>> 24) & 0xFF])
}

/**
 * The bytes of the chunks, concatenated
 * @param chunks
 */
function concatenate(chunks: Uint8Array[]): Uint8Array {
    let total: number = 0
    for (const chunk of chunks) total += chunk.length
    const result: Uint8Array = new Uint8Array(total)
    let pos: number = 0
    for (const chunk of chunks) {
        result.set(chunk, pos)
        pos += chunk.length
    }
    return result
}

/**
 * Compress data into a zstd frame, as zstdify does at level 3: each block of 128 KiB is compressed (the fast matcher
 * over the block and the 128 KiB before it), else written as an RLE block when it is one byte repeated, else raw
 * @param input
 * @param hasChecksum
 */
export function encodeFrame(input: Uint8Array, hasChecksum: boolean): Uint8Array {
    const chunks: Uint8Array[] = [writeFrameHeader(input.length, hasChecksum)]
    let offset: number = 0
    const blockCount: number = input.length === 0 ? 1 : Math.ceil(input.length / BLOCK_MAX)
    let blockIndex: number = 0
    let history: Uint8Array = new Uint8Array(0)
    let repOffsets: [number, number, number] = [1, 4, 8]
    let sequenceEntropyContext: SequenceEntropyContext = {prevTables: null, normalizedTables: new Map()}
    const sequencePlannerState: SequencePlannerState = createSequencePlannerState()
    while (offset < input.length || blockIndex < blockCount) {
        const size: number = Math.min(BLOCK_MAX, input.length - offset)
        const last: boolean = blockIndex === blockCount - 1
        const block: Uint8Array = input.subarray(offset, offset + size)
        if (size > 0) {
            const plan: GreedyEncodeResult = buildFastMatcherSequences(block, {
                history: history,
                repOffsets: repOffsets,
                plannerState: sequencePlannerState
            })
            if (plan.sequences.length > 0) {
                //lakutata: the tables of the block go to a copy of the context, which replaces it only when the block
                //is written compressed
                const blockEntropyContext: SequenceEntropyContext = {...sequenceEntropyContext}
                const payload: Uint8Array | null = buildCompressedBlockPayload(plan.literals, plan.sequences, blockEntropyContext)
                if (payload) {
                    const compressed: Uint8Array = writeCompressedBlock(payload, last)
                    if (compressed.length < 3 + size) {
                        chunks.push(compressed)
                        sequenceEntropyContext = blockEntropyContext
                        repOffsets = plan.finalRepOffsets
                        history = appendHistory(history, block)
                        offset += size
                        blockIndex++
                        continue
                    }
                }
            }
            const first: number = input[offset] ?? 0
            let isRLE: boolean = true
            for (let i: number = offset + 1; i < offset + size; i++) {
                if ((input[i] ?? 0) !== first) {
                    isRLE = false
                    break
                }
            }
            if (isRLE) {
                chunks.push(writeRLEBlock(first, size, last))
            } else {
                chunks.push(writeRawBlock(input, offset, size, last))
            }
        } else {
            chunks.push(writeRawBlock(input, offset, size, last))
        }
        history = appendHistory(history, block)
        offset += size
        blockIndex++
    }
    if (hasChecksum) chunks.push(writeContentChecksum(input))
    return concatenate(chunks)
}

/**
 * A zstd frame of raw blocks only (RFC 8878 Raw_Block): the data stored as it is, which every decoder reads
 * @param input
 * @param hasChecksum
 */
export function rawBlocksFrame(input: Uint8Array, hasChecksum: boolean): Uint8Array {
    const chunks: Uint8Array[] = [writeFrameHeader(input.length, hasChecksum)]
    let offset: number = 0
    do {
        const size: number = Math.min(BLOCK_MAX, input.length - offset)
        chunks.push(writeRawBlock(input, offset, size, offset + size >= input.length))
        offset += size
    } while (offset < input.length)
    if (hasChecksum) chunks.push(writeContentChecksum(input))
    return concatenate(chunks)
}
