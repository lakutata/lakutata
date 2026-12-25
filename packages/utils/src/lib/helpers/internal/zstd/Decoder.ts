/**
 * Derived from lib/index.js of fzstd 0.1.1 (MIT, see THIRD_PARTY_NOTICES.md): the one-shot decompress(), not the
 * streaming Decompress class. Its reading of the frame header (rzfh), of the FSE tables (rfse), of the Huffman trees
 * and streams (rhu, dhu, dhu4) and of the blocks (rzb) is kept; the rest is restructured and checked (marked
 * lakutata:):
 * - the frames are walked first (zstdFrames): a truncated frame, a reserved bit or block type, a block over the block
 *   maximum, a frame needing a dictionary, a content size its blocks cannot give and bytes after the last frame throw;
 *   the content size is read on 8 bytes too, the skippable frames are skipped
 * - the frames are decoded into one output, the matches copied from it (fzstd copied a window per block, of the size
 *   the header declares): a match before the start of its frame, an offset of 0, a block over the block maximum and a
 *   frame over its content size throw, the content size is checked at the end of the frame
 * - each block is read from its own bytes, the bit positions relative to the block (they overflowed 32 bits in frames
 *   over 256 MiB, fzstd issue #21), every section checked to end within its block (fzstd issues #22, #24)
 * - the sequences bitstream is read exactly to its start, without the state updates after the last sequence; the
 *   extra bits of the offsets are read up to 31 bits (fzstd read 25); the symbols of the RLE and FSE tables and the
 *   Huffman weights are checked to be in their ranges, the reading of FSE-compressed weights stops at 255 weights
 *   (a table of 0-bit states looped forever)
 * - the content checksum is verified (the low 32 bits of the XXH64 of the content)
 * - the predefined tables are built at their first use
 */
import {xxHash64} from '../../XXHash.js'

/**
 * A frame of the data, as the walk over the frames finds it: its bounds, its header and the bounds of its content
 */
export interface ZstdFrame {
    //A skippable frame (magic numbers 0x184D2A50 to 0x184D2A5F), skipped
    skippable: boolean
    //The offsets in the data of the frame, of its first block, after its last block and after the frame
    start: number
    blocksStart: number
    blocksEnd: number
    end: number
    //The Frame_Content_Size, -1 when the header does not declare it
    contentSize: number
    //The Block_Maximum_Size: the smallest of the window and 128 KiB
    blockMax: number
    checksum: boolean
    //The size of the content its raw and RLE blocks give, and the most all its blocks can give
    minContent: number
    maxContent: number
}

/**
 * A decoding table of FSE (an RLE table has an accuracy log of 0 and one state): by state, its symbol, its number of
 * bits and the baseline of the next state
 */
interface FSETable {
    log: number
    symbol: Uint8Array
    bits: Uint8Array
    next: Uint16Array
}

/**
 * A decoding table of Huffman codes, by prefix of log bits: its symbol and its number of bits
 */
interface HuffmanTable {
    log: number
    symbol: Uint8Array
    bits: Uint8Array
}

/**
 * The state kept from a block to the next ones of a frame
 */
interface FrameState {
    repeatOffsets: [number, number, number]
    huffman: HuffmanTable | null
    //The tables of the literals lengths, the offsets and the match lengths of the previous sequences (Repeat_Mode)
    tables: [FSETable, FSETable, FSETable] | null
}

/**
 * The output of the frames: its bytes (grown as needed), its length, the most its frames can give
 */
interface Output {
    bytes: Uint8Array
    length: number
    limit: number
}

/**
 * The literals of a block: in the block (raw) or in the scratch array (RLE, Huffman)
 */
interface Literals {
    bytes: Uint8Array
    start: number
    length: number
    //The offset in the block after the literals section
    end: number
}

const ZSTD_MAGIC: number = 0xFD2FB528

const BLOCK_MAX: number = 128 * 1024

//The highest symbols and accuracy logs of the literals lengths, the offsets and the match lengths
const LL_MAX_SYMBOL: number = 35

const OF_MAX_SYMBOL: number = 31

const ML_MAX_SYMBOL: number = 52

const LL_MAX_LOG: number = 9

const OF_MAX_LOG: number = 8

const ML_MAX_LOG: number = 9

//The baselines and the numbers of extra bits of the codes of the literals lengths and the match lengths (RFC 8878)
const LL_BITS: Uint8Array = new Uint8Array([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
])

const LL_BASE: Int32Array = new Int32Array([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024,
    2048, 4096, 8192, 16384, 32768, 65536
])

const ML_BITS: Uint8Array = new Uint8Array([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3,
    3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
])

const ML_BASE: Int32Array = new Int32Array([
    3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33,
    34, 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539
])

//lakutata: the predefined tables of the literals lengths, the offsets and the match lengths, built at their first use
//from the distributions of RFC 8878 (fzstd built them at its load from descriptions which end past their bytes)
let predefinedTables: [FSETable, FSETable, FSETable] | null = null

/**
 * An error of invalid data
 * @param reason
 */
function corrupt(reason: string): Error {
    return new Error(`Invalid zstd data: ${reason}`)
}

/**
 * The index of the highest bit set of a positive integer
 * @param value
 */
function msb(value: number): number {
    return 31 - Math.clz32(value)
}

/**
 * A little-endian 32-bit value
 * @param data
 * @param pos
 */
function readU32(data: Uint8Array, pos: number): number {
    return (data[pos] | (data[pos + 1] << 8) | (data[pos + 2] << 16) | (data[pos + 3] << 24)) >>> 0
}

/**
 * The n bits (0 to 25) at a bit position of the data, the least significant first; the bits out of the data are 0
 * @param data
 * @param pos
 * @param n
 */
function readBits(data: Uint8Array, pos: number, n: number): number {
    const byte: number = pos >> 3
    return ((data[byte] | (data[byte + 1] << 8) | (data[byte + 2] << 16) | (data[byte + 3] << 24)) >>> (pos & 7)) & ((1 << n) - 1)
}

/**
 * Read the description of an FSE table (fzstd rfse): the accuracy log and the normalized counts
 * @param data
 * @param pos
 * @param maxLog
 * @param maxSymbol
 * @param end
 */
function readFSETable(data: Uint8Array, pos: number, maxLog: number, maxSymbol: number, end: number): [number, FSETable] {
    if (pos >= end) throw corrupt('an FSE table description is missing')
    let bitPos: number = (pos << 3) + 4
    const log: number = (data[pos] & 15) + 5
    if (log > maxLog) throw corrupt('the accuracy log of an FSE table is too high')
    let remaining: number = 1 << log
    let symbol: number = -1
    const counts: Int16Array = new Int16Array(256)
    while (symbol < 255 && remaining > 0) {
        const n: number = msb(remaining + 1)
        const byte: number = bitPos >> 3
        const mask: number = (1 << (n + 1)) - 1
        let value: number = ((data[byte] | (data[byte + 1] << 8) | (data[byte + 2] << 16)) >> (bitPos & 7)) & mask
        const smallMask: number = (1 << n) - 1
        const maxSmall: number = mask - remaining - 1
        const small: number = value & smallMask
        if (small < maxSmall) {
            bitPos += n
            value = small
        } else {
            bitPos += n + 1
            if (value > smallMask) value -= maxSmall
        }
        counts[++symbol] = --value
        if (value === -1) {
            remaining += value
        } else {
            remaining -= value
        }
        if (!value) {
            let repeat: number
            do {
                const repeatByte: number = bitPos >> 3
                repeat = ((data[repeatByte] | (data[repeatByte + 1] << 8)) >> (bitPos & 7)) & 3
                bitPos += 2
                symbol += repeat
            } while (repeat === 3)
        }
    }
    const tableEnd: number = (bitPos + 7) >> 3
    //lakutata: the description ends within its section, its symbols are within the alphabet
    if (tableEnd > end) throw corrupt('an FSE table description is truncated')
    if (remaining !== 0 || symbol > maxSymbol) throw corrupt('an FSE table description is invalid')
    return [tableEnd, buildFSETable(counts, symbol, log)]
}

/**
 * Build an FSE table of normalized counts (-1 for a probability lower than 1): the spread of the symbols over the
 * states (the ones of probability -1 at the end), then the bits and the next states
 * @param counts
 * @param lastSymbol
 * @param log
 */
function buildFSETable(counts: ArrayLike<number>, lastSymbol: number, log: number): FSETable {
    const size: number = 1 << log
    const symbols: Uint8Array = new Uint8Array(size)
    const bits: Uint8Array = new Uint8Array(size)
    const next: Uint16Array = new Uint16Array(size)
    let high: number = size
    for (let s: number = 0; s <= lastSymbol; s++) {
        if (counts[s] === -1) symbols[--high] = s
    }
    const nextState: Uint16Array = new Uint16Array(lastSymbol + 1)
    const step: number = (size >> 1) + (size >> 3) + 3
    const tableMask: number = size - 1
    let position: number = 0
    for (let s: number = 0; s <= lastSymbol; s++) {
        const count: number = counts[s]
        if (count < 1) {
            nextState[s] = -count
            continue
        }
        nextState[s] = count
        for (let i: number = 0; i < count; i++) {
            symbols[position] = s
            do {
                position = (position + step) & tableMask
            } while (position >= high)
        }
    }
    //After the spread of the symbols, the position is back at 0
    if (position) throw corrupt('an FSE table description is invalid')
    for (let i: number = 0; i < size; i++) {
        const state: number = nextState[symbols[i]]++
        const nb: number = log - msb(state)
        bits[i] = nb
        next[i] = (state << nb) - size
    }
    return {log: log, symbol: symbols, bits: bits, next: next}
}

/**
 * The table of an RLE mode: one state, the symbol repeated
 * @param symbol
 */
function rleTable(symbol: number): FSETable {
    return {log: 0, symbol: new Uint8Array([symbol]), bits: new Uint8Array(1), next: new Uint16Array(1)}
}

/**
 * The predefined tables of the literals lengths, the offsets and the match lengths (Predefined_Mode)
 */
function getPredefinedTables(): [FSETable, FSETable, FSETable] {
    if (!predefinedTables) {
        const ll: number[] = [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1]
        const of: number[] = [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1]
        const ml: number[] = [
            1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
            1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1
        ]
        predefinedTables = [buildFSETable(ll, ll.length - 1, 6), buildFSETable(of, of.length - 1, 5), buildFSETable(ml, ml.length - 1, 6)]
    }
    return predefinedTables
}

/**
 * Read a Huffman tree description (fzstd rhu): the weights, direct or FSE-compressed, then the table of the codes
 * @param data
 * @param pos
 * @param end
 */
function readHuffmanTree(data: Uint8Array, pos: number, end: number): [number, HuffmanTable] {
    if (pos >= end) throw corrupt('a Huffman tree description is missing')
    const header: number = data[pos]
    const weights: Uint8Array = new Uint8Array(256)
    let count: number = 0
    let treeEnd: number
    if (header < 128) {
        //FSE-compressed weights, in 2 interleaved states
        treeEnd = pos + 1 + header
        if (header === 0 || treeEnd > end) throw corrupt('a Huffman tree description is truncated')
        const [tableEnd, table] = readFSETable(data, pos + 1, 6, 255, treeEnd)
        const lastByte: number = data[treeEnd - 1]
        if (tableEnd >= treeEnd || !lastByte) throw corrupt('the Huffman weights are invalid')
        const startBit: number = tableEnd << 3
        let bitPos: number = (treeEnd << 3) - 8 + msb(lastByte)
        let state1: number = 0
        let state2: number = 0
        let bits1: number = table.log
        let bits2: number = table.log
        for (; ;) {
            bitPos -= bits1
            if (bitPos < startBit) break
            state1 += readBits(data, bitPos, bits1)
            //lakutata: at most 255 weights are written (the last symbol has the remaining weight)
            if (count === 255) throw corrupt('there are too many Huffman weights')
            weights[count++] = table.symbol[state1]
            bitPos -= bits2
            if (bitPos < startBit) break
            state2 += readBits(data, bitPos, bits2)
            if (count === 255) throw corrupt('there are too many Huffman weights')
            weights[count++] = table.symbol[state2]
            bits1 = table.bits[state1]
            state1 = table.next[state1]
            bits2 = table.bits[state2]
            state2 = table.next[state2]
        }
    } else {
        //Direct weights, 4 bits each
        count = header - 127
        treeEnd = pos + 1 + ((count + 1) >> 1)
        if (treeEnd > end) throw corrupt('a Huffman tree description is truncated')
        for (let i: number = 0; i < count; i += 2) {
            const byte: number = data[pos + 1 + (i >> 1)]
            weights[i] = byte >> 4
            weights[i + 1] = byte & 15
        }
    }
    let total: number = 0
    for (let i: number = 0; i < count; i++) {
        const weight: number = weights[i]
        if (weight > 11) throw corrupt('a Huffman weight is over 11')
        if (weight) total += 1 << (weight - 1)
    }
    if (!total) throw corrupt('the Huffman weights are all 0')
    const log: number = msb(total) + 1
    //lakutata: the codes are at most 11 bits long
    if (log > 11) throw corrupt('the Huffman codes are longer than 11 bits')
    const size: number = 1 << log
    const rest: number = size - total
    //The weight of the last symbol completes the tree: the rest is a power of 2
    if (rest & (rest - 1)) throw corrupt('the Huffman weights do not complete a tree')
    weights[count++] = msb(rest) + 1
    const rankCount: Uint16Array = new Uint16Array(12)
    for (let i: number = 0; i < count; i++) {
        const weight: number = weights[i]
        const numBits: number = weight && log + 1 - weight
        weights[i] = numBits
        rankCount[numBits]++
    }
    const symbol: Uint8Array = new Uint8Array(size)
    const bits: Uint8Array = new Uint8Array(size)
    const rankIndex: Uint32Array = new Uint32Array(12)
    rankIndex[log] = 0
    for (let i: number = log; i > 0; i--) {
        const start: number = rankIndex[i]
        rankIndex[i - 1] = start + rankCount[i] * (1 << (log - i))
        bits.fill(i, start, rankIndex[i - 1])
    }
    if (rankIndex[0] !== size) throw corrupt('the Huffman weights do not complete a tree')
    for (let i: number = 0; i < count; i++) {
        const numBits: number = weights[i]
        if (numBits) {
            const code: number = rankIndex[numBits]
            rankIndex[numBits] = code + (1 << (log - numBits))
            symbol.fill(i, code, rankIndex[numBits])
        }
    }
    return [treeEnd, {log: log, symbol: symbol, bits: bits}]
}

/**
 * Decode a Huffman stream (fzstd dhu): the stream read backward from its end marker, exactly to its start, gives the
 * literals of the output
 * @param data
 * @param out
 * @param table
 */
function decodeHuffmanStream(data: Uint8Array, out: Uint8Array, table: HuffmanTable): void {
    const length: number = data.length
    const lastByte: number = length ? data[length - 1] : 0
    if (!lastByte) throw corrupt('a Huffman stream has no end marker')
    const count: number = out.length
    const mask: number = (1 << table.log) - 1
    const endPos: number = -table.log
    let numBits: number = table.log
    let pos: number = (length << 3) - 8 + msb(lastByte) - numBits
    let state: number = 0
    let i: number = 0
    while (pos > endPos && i < count) {
        const byte: number = pos >> 3
        const value: number = (data[byte] | (data[byte + 1] << 8) | (data[byte + 2] << 16)) >> (pos & 7)
        state = ((state << numBits) | value) & mask
        out[i++] = table.symbol[state]
        numBits = table.bits[state]
        pos -= numBits
    }
    if (pos !== endPos || i !== count) throw corrupt('a Huffman stream does not give its literals')
}

/**
 * Decode 4 Huffman streams (fzstd dhu4): the jump table, then the streams of (count + 3) / 4 literals each, the last
 * one the rest
 * @param data
 * @param out
 * @param table
 */
function decodeHuffmanStreams(data: Uint8Array, out: Uint8Array, table: HuffmanTable): void {
    if (data.length < 10) throw corrupt('the Huffman streams are truncated')
    const segment: number = (out.length + 3) >> 2
    const size1: number = data[0] | (data[1] << 8)
    const size2: number = data[2] | (data[3] << 8)
    const size3: number = data[4] | (data[5] << 8)
    //lakutata: the 3 streams of the jump table end within the literals, before the 4th one
    if (6 + size1 + size2 + size3 >= data.length) throw corrupt('the jump table of the Huffman streams is invalid')
    let pos: number = 6
    decodeHuffmanStream(data.subarray(pos, pos += size1), out.subarray(0, segment), table)
    decodeHuffmanStream(data.subarray(pos, pos += size2), out.subarray(segment, 2 * segment), table)
    decodeHuffmanStream(data.subarray(pos, pos += size3), out.subarray(2 * segment, 3 * segment), table)
    decodeHuffmanStream(data.subarray(pos), out.subarray(3 * segment), table)
}

/**
 * Read the literals section of a compressed block (from fzstd rzb)
 * @param block
 * @param state
 * @param scratch
 * @param blockMax
 */
function readLiterals(block: Uint8Array, state: FrameState, scratch: Uint8Array, blockMax: number): Literals {
    if (!block.length) throw corrupt('a compressed block is empty')
    const b0: number = block[0]
    const type: number = b0 & 3
    const sizeFormat: number = (b0 >> 2) & 3
    let pos: number
    let regenerated: number
    let compressed: number = 0
    if (type < 2) {
        if (sizeFormat === 1) {
            pos = 2
            regenerated = (b0 >> 4) | (block[1] << 4)
        } else if (sizeFormat === 3) {
            pos = 3
            regenerated = (b0 >> 4) | (block[1] << 4) | (block[2] << 12)
        } else {
            pos = 1
            regenerated = b0 >> 3
        }
    } else if (sizeFormat < 2) {
        pos = 3
        regenerated = (b0 >> 4) | ((block[1] & 63) << 4)
        compressed = (block[1] >> 6) | (block[2] << 2)
    } else if (sizeFormat === 2) {
        pos = 4
        regenerated = (b0 >> 4) | (block[1] << 4) | ((block[2] & 3) << 12)
        compressed = (block[2] >> 2) | (block[3] << 6)
    } else {
        pos = 5
        regenerated = (b0 >> 4) | (block[1] << 4) | ((block[2] & 63) << 12)
        compressed = (block[2] >> 6) | (block[3] << 2) | (block[4] << 10)
    }
    if (pos > block.length) throw corrupt('a literals section header is truncated')
    if (regenerated > blockMax) throw corrupt('the literals are larger than the block maximum')
    if (type === 0) {
        if (pos + regenerated > block.length) throw corrupt('the raw literals are truncated')
        return {bytes: block, start: pos, length: regenerated, end: pos + regenerated}
    }
    if (type === 1) {
        if (pos >= block.length) throw corrupt('the RLE literals are truncated')
        scratch.fill(block[pos], 0, regenerated)
        return {bytes: scratch, start: 0, length: regenerated, end: pos + 1}
    }
    const end: number = pos + compressed
    if (end > block.length) throw corrupt('the compressed literals are truncated')
    //As zstd: 4 streams decode at least 6 literals
    if (sizeFormat && regenerated < 6) throw corrupt('there are too few literals for 4 Huffman streams')
    let table: HuffmanTable | null = state.huffman
    if (type === 2) {
        const [treeEnd, tree] = readHuffmanTree(block, pos, end)
        pos = treeEnd
        table = tree
        state.huffman = tree
    } else if (!table) {
        throw corrupt('treeless literals have no previous Huffman tree')
    }
    const literals: Uint8Array = scratch.subarray(0, regenerated)
    if (sizeFormat) {
        decodeHuffmanStreams(block.subarray(pos, end), literals, table)
    } else {
        decodeHuffmanStream(block.subarray(pos, end), literals, table)
    }
    return {bytes: scratch, start: 0, length: regenerated, end: end}
}

/**
 * Make room in the output up to a length
 * @param out
 * @param needed
 */
function reserve(out: Output, needed: number): void {
    if (needed <= out.bytes.length) return
    const bytes: Uint8Array = new Uint8Array(Math.min(out.limit, Math.max(needed, out.bytes.length * 2)))
    bytes.set(out.bytes.subarray(0, out.length))
    out.bytes = bytes
}

/**
 * Decode a compressed block (from fzstd rzb): its literals, its sequences, the literals and the matches they give
 * @param block
 * @param frame
 * @param frameStart
 * @param frameLimit
 * @param out
 * @param state
 * @param scratch
 */
function decodeCompressedBlock(block: Uint8Array, frame: ZstdFrame, frameStart: number, frameLimit: number, out: Output, state: FrameState, scratch: Uint8Array): void {
    const literals: Literals = readLiterals(block, state, scratch, frame.blockMax)
    let pos: number = literals.end
    let op: number = out.length
    const blockLimit: number = Math.min(op + frame.blockMax, frameLimit)
    const lit: Uint8Array = literals.bytes
    let litPos: number = literals.start
    const litEnd: number = literals.start + literals.length
    if (pos >= block.length) throw corrupt('a sequences section is missing')
    let count: number = block[pos++]
    if (count > 127) {
        if (count === 255) {
            if (pos + 2 > block.length) throw corrupt('a sequences section header is truncated')
            count = (block[pos] | (block[pos + 1] << 8)) + 0x7F00
            pos += 2
        } else {
            if (pos >= block.length) throw corrupt('a sequences section header is truncated')
            count = ((count - 128) << 8) | block[pos++]
        }
    }
    if (count) {
        if (pos >= block.length) throw corrupt('a sequences section header is truncated')
        const modes: number = block[pos++]
        if (modes & 3) throw corrupt('the reserved bits of the symbol compression modes are set')
        const previous: [FSETable, FSETable, FSETable] | null = state.tables
        const predefined: [FSETable, FSETable, FSETable] = getPredefinedTables()
        const tables: [FSETable, FSETable, FSETable] = [predefined[0], predefined[1], predefined[2]]
        const maxSymbols: number[] = [LL_MAX_SYMBOL, OF_MAX_SYMBOL, ML_MAX_SYMBOL]
        const maxLogs: number[] = [LL_MAX_LOG, OF_MAX_LOG, ML_MAX_LOG]
        //The modes of the literals lengths, the offsets and the match lengths, in the order of their descriptions
        for (let i: number = 0; i < 3; i++) {
            const mode: number = (modes >> (6 - 2 * i)) & 3
            if (mode === 1) {
                if (pos >= block.length) throw corrupt('an RLE symbol is missing')
                const symbol: number = block[pos++]
                if (symbol > maxSymbols[i]) throw corrupt('an RLE symbol is out of its alphabet')
                tables[i] = rleTable(symbol)
            } else if (mode === 2) {
                const [tableEnd, table] = readFSETable(block, pos, maxLogs[i], maxSymbols[i], block.length)
                pos = tableEnd
                tables[i] = table
            } else if (mode === 3) {
                if (!previous) throw corrupt('a repeat mode has no previous table')
                tables[i] = previous[i]
            }
        }
        state.tables = tables
        const [llTable, ofTable, mlTable] = tables
        const lastByte: number = block[block.length - 1]
        if (pos >= block.length || !lastByte) throw corrupt('a sequences bitstream has no end marker')
        reserve(out, blockLimit)
        const o: Uint8Array = out.bytes
        const repeat: [number, number, number] = state.repeatOffsets
        const startBit: number = pos << 3
        let bitPos: number = (block.length << 3) - 8 + msb(lastByte)
        bitPos -= llTable.log
        let llState: number = readBits(block, bitPos, llTable.log)
        bitPos -= ofTable.log
        let ofState: number = readBits(block, bitPos, ofTable.log)
        bitPos -= mlTable.log
        let mlState: number = readBits(block, bitPos, mlTable.log)
        for (let i: number = 0; i < count; i++) {
            const llCode: number = llTable.symbol[llState]
            const mlCode: number = mlTable.symbol[mlState]
            const ofCode: number = ofTable.symbol[ofState]
            bitPos -= ofCode
            //lakutata: the extra bits of the offsets over 25 bits are read in 2 parts
            let offset: number = ofCode > 24 ? 2 ** ofCode + readBits(block, bitPos, 24) + readBits(block, bitPos + 24, ofCode - 24) * 0x1000000 : (1 << ofCode) + readBits(block, bitPos, ofCode)
            const mlBits: number = ML_BITS[mlCode]
            bitPos -= mlBits
            let ml: number = ML_BASE[mlCode] + readBits(block, bitPos, mlBits)
            const llBits: number = LL_BITS[llCode]
            bitPos -= llBits
            const ll: number = LL_BASE[llCode] + readBits(block, bitPos, llBits)
            //lakutata: no state update after the last sequence
            if (i + 1 < count) {
                let n: number = llTable.bits[llState]
                bitPos -= n
                llState = llTable.next[llState] + readBits(block, bitPos, n)
                n = mlTable.bits[mlState]
                bitPos -= n
                mlState = mlTable.next[mlState] + readBits(block, bitPos, n)
                n = ofTable.bits[ofState]
                bitPos -= n
                ofState = ofTable.next[ofState] + readBits(block, bitPos, n)
            }
            if (bitPos < startBit) throw corrupt('a sequences bitstream is overread')
            //The repeat offsets
            if (offset > 3) {
                repeat[2] = repeat[1]
                repeat[1] = repeat[0]
                repeat[0] = offset -= 3
            } else {
                const index: number = offset - (ll !== 0 ? 1 : 0)
                if (index) {
                    offset = index === 3 ? repeat[0] - 1 : repeat[index]
                    if (index > 1) repeat[2] = repeat[1]
                    repeat[1] = repeat[0]
                    repeat[0] = offset
                } else {
                    offset = repeat[0]
                }
            }
            //lakutata: the literals, the output and the match are checked before the copies
            if (ll > litEnd - litPos) throw corrupt('a sequence has more literals than the block')
            if (op + ll + ml > blockLimit) throw corrupt('a block is larger than the block maximum or the content size')
            if (offset < 1 || offset > op + ll - frameStart) throw corrupt('a match starts before the frame')
            for (let j: number = 0; j < ll; j++) o[op + j] = lit[litPos + j]
            op += ll
            litPos += ll
            let from: number = op - offset
            if (offset >= ml && ml > 32) {
                o.copyWithin(op, from, from + ml)
                op += ml
            } else {
                for (; ml > 0; ml--) o[op++] = o[from++]
            }
        }
        //lakutata: the bitstream is read exactly to its start
        if (bitPos !== startBit) throw corrupt('a sequences bitstream is not read to its start')
    } else if (pos !== block.length) {
        throw corrupt('bytes follow an empty sequences section')
    }
    const rest: number = litEnd - litPos
    if (op + rest > blockLimit) throw corrupt('a block is larger than the block maximum or the content size')
    reserve(out, op + rest)
    out.bytes.set(lit.subarray(litPos, litEnd), op)
    out.length = op + rest
}

/**
 * Decode a frame into the output: its blocks, then its content size and its checksum are checked
 * @param data
 * @param frame
 * @param out
 * @param scratch
 * @param verifyChecksum
 */
function decodeFrame(data: Uint8Array, frame: ZstdFrame, out: Output, scratch: Uint8Array, verifyChecksum: boolean): void {
    const frameStart: number = out.length
    const frameLimit: number = frameStart + (frame.contentSize >= 0 ? frame.contentSize : frame.maxContent)
    const state: FrameState = {repeatOffsets: [1, 4, 8], huffman: null, tables: null}
    let pos: number = frame.blocksStart
    let last: number = 0
    while (!last) {
        const header: number = data[pos] | (data[pos + 1] << 8) | (data[pos + 2] << 16)
        pos += 3
        last = header & 1
        const type: number = (header >> 1) & 3
        const size: number = header >>> 3
        if (type === 2) {
            decodeCompressedBlock(data.subarray(pos, pos + size), frame, frameStart, frameLimit, out, state, scratch)
            pos += size
            continue
        }
        if (out.length + size > frameLimit) throw corrupt('a frame is larger than its content size')
        reserve(out, out.length + size)
        if (type === 0) {
            out.bytes.set(data.subarray(pos, pos + size), out.length)
            pos += size
        } else {
            out.bytes.fill(data[pos], out.length, out.length + size)
            pos += 1
        }
        out.length += size
    }
    if (frame.contentSize >= 0 && out.length - frameStart !== frame.contentSize) throw corrupt('a frame is smaller than its content size')
    //lakutata: the content checksum, the low 32 bits of the XXH64 of the content
    if (verifyChecksum && frame.checksum && Number(xxHash64(out.bytes.subarray(frameStart, out.length)) & 0xFFFFFFFFn) !== readU32(data, pos)) throw corrupt('the content checksum does not match')
}

/**
 * Walk a zstd frame: its header, then the headers of its blocks
 * @param data
 * @param start
 */
function walkFrame(data: Uint8Array, start: number): ZstdFrame {
    let pos: number = start + 4
    if (pos >= data.length) throw corrupt('a frame header is truncated')
    const descriptor: number = data[pos++]
    const fcsFlag: number = descriptor >> 6
    const singleSegment: number = (descriptor >> 5) & 1
    const dictionaryFlag: number = descriptor & 3
    if (descriptor & 8) throw corrupt('the reserved bit of a frame header is set')
    const dictionarySize: number = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeSize: number = fcsFlag ? 1 << fcsFlag : singleSegment
    if (pos + 1 - singleSegment + dictionarySize + contentSizeSize > data.length) throw corrupt('a frame header is truncated')
    let windowSize: number = 0
    if (!singleSegment) {
        const windowDescriptor: number = data[pos++]
        const windowBase: number = 2 ** (10 + (windowDescriptor >> 3))
        windowSize = windowBase + (windowBase / 8) * (windowDescriptor & 7)
    }
    let dictionaryId: number = 0
    for (let i: number = 0; i < dictionarySize; i++) dictionaryId += data[pos + i] * 2 ** (8 * i)
    pos += dictionarySize
    if (dictionaryId) throw new Error(`The zstd frame needs the dictionary ${dictionaryId}: dictionaries are not supported`)
    let contentSize: number = -1
    if (contentSizeSize === 1) {
        contentSize = data[pos]
    } else if (contentSizeSize === 2) {
        contentSize = (data[pos] | (data[pos + 1] << 8)) + 256
    } else if (contentSizeSize === 4) {
        contentSize = readU32(data, pos)
    } else if (contentSizeSize === 8) {
        //lakutata: the 8-byte content size, up to 2^53 - 1
        const high: number = readU32(data, pos + 4)
        if (high > 0x1FFFFF) throw corrupt('a frame content size is too large')
        contentSize = high * 0x100000000 + readU32(data, pos)
    }
    pos += contentSizeSize
    if (singleSegment) windowSize = contentSize
    const blockMax: number = Math.min(windowSize, BLOCK_MAX)
    const blocksStart: number = pos
    let minContent: number = 0
    let maxContent: number = 0
    let last: number = 0
    while (!last) {
        if (pos + 3 > data.length) throw corrupt('a block header is truncated')
        const header: number = data[pos] | (data[pos + 1] << 8) | (data[pos + 2] << 16)
        pos += 3
        last = header & 1
        const type: number = (header >> 1) & 3
        const size: number = header >>> 3
        if (type === 3) throw corrupt('a block has the reserved type')
        if (size > blockMax) throw corrupt('a block is larger than the block maximum')
        if (type === 1) {
            if (pos >= data.length) throw corrupt('a block is truncated')
            pos += 1
        } else {
            if (pos + size > data.length) throw corrupt('a block is truncated')
            pos += size
        }
        if (type === 2) {
            maxContent += blockMax
        } else {
            minContent += size
            maxContent += size
        }
    }
    const blocksEnd: number = pos
    const checksum: boolean = !!(descriptor & 4)
    if (checksum) {
        if (pos + 4 > data.length) throw corrupt('a content checksum is truncated')
        pos += 4
    }
    if (contentSize >= 0 && (contentSize < minContent || contentSize > maxContent)) throw corrupt('a frame content size does not match its blocks')
    return {
        skippable: false,
        start: start,
        blocksStart: blocksStart,
        blocksEnd: blocksEnd,
        end: pos,
        contentSize: contentSize,
        blockMax: blockMax,
        checksum: checksum,
        minContent: minContent,
        maxContent: maxContent
    }
}

/**
 * Walk the frames of zstd data: the zstd frames and the skippable frames, which must make up the whole data
 * @param data
 */
export function zstdFrames(data: Uint8Array): ZstdFrame[] {
    const frames: ZstdFrame[] = []
    let pos: number = 0
    while (pos < data.length) {
        if (pos + 4 > data.length) throw corrupt(pos ? 'bytes follow the last frame' : 'the data is too short for a frame')
        const magic: number = readU32(data, pos)
        if ((magic & 0xFFFFFFF0) >>> 0 === 0x184D2A50) {
            if (pos + 8 > data.length) throw corrupt('a skippable frame is truncated')
            const end: number = pos + 8 + readU32(data, pos + 4)
            if (end > data.length) throw corrupt('a skippable frame is truncated')
            frames.push({skippable: true, start: pos, blocksStart: pos + 8, blocksEnd: end, end: end, contentSize: 0, blockMax: 0, checksum: false, minContent: 0, maxContent: 0})
            pos = end
            continue
        }
        if (magic !== ZSTD_MAGIC) throw corrupt(pos ? 'bytes follow the last frame' : 'the data does not start with a frame')
        const frame: ZstdFrame = walkFrame(data, pos)
        frames.push(frame)
        pos = frame.end
    }
    return frames
}

/**
 * Decompress zstd data: its frames, concatenated (the skippable frames skipped)
 * @param data
 * @param verifyChecksum Whether the content checksums are verified (true by default); the check of the encoder, which
 * compares the content with its data, does not need them
 */
export function zstdDecode(data: Uint8Array, verifyChecksum: boolean = true): Uint8Array {
    const frames: ZstdFrame[] = zstdFrames(data)
    let known: number = 0
    let limit: number = 0
    for (const frame of frames) {
        if (frame.skippable) continue
        known += frame.contentSize >= 0 ? frame.contentSize : frame.minContent
        limit += frame.contentSize >= 0 ? frame.contentSize : frame.maxContent
    }
    //The declared content sizes are allocated at once, the output of the frames without one grows as needed
    const out: Output = {bytes: new Uint8Array(known), length: 0, limit: limit}
    let scratch: Uint8Array | null = null
    for (const frame of frames) {
        if (frame.skippable) continue
        if (!scratch && frame.maxContent > frame.minContent) scratch = new Uint8Array(BLOCK_MAX)
        decodeFrame(data, frame, out, scratch as Uint8Array, verifyChecksum)
    }
    return out.length === out.bytes.length ? out.bytes : out.bytes.slice(0, out.length)
}
