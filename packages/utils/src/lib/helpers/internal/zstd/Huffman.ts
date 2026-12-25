/**
 * Derived from src/entropy/huffman.ts and src/entropy/weights.ts of zstdify 05b6263 (MIT, see THIRD_PARTY_NOTICES.md):
 * the Huffman tables of the encoder (the codes of the weights, the FSE-compressed weights read back to check them).
 * Changed: the decoding of the symbols and of the direct weights (decodeHuffmanSymbol, readWeightsDirect, parts of the
 * decoder of zstdify) are dropped, the errors are Error instead of ZstdError, the weights are read back with the
 * accuracy log of RFC 8878 and without a limit of 255 weights (marked lakutata:)
 */
import {buildFSEDecodeTable, type FSEDecodeTable, readNCount} from './FSE.js'

/**
 * A decoding table of Huffman codes, by prefix: its symbol and its number of bits
 */
export interface HuffmanDecodeTable {
    symbol: Uint8Array
    numBits: Uint8Array
    maxNumBits: number
    length: number
}

const MAX_WEIGHT_SYMBOL: number = 11

//lakutata: 6, the accuracy log of the Huffman weights of RFC 8878 (7 in zstdify)
const MAX_WEIGHT_TABLE_LOG: number = 6

/**
 * The numbers of bits of the symbols of their weights: 0 for an absent symbol, Max_Number_of_Bits + 1 - Weight
 * otherwise
 * @param weights
 * @param maxNumBits
 */
export function weightsToNumBits(weights: readonly number[], maxNumBits: number): number[] {
    const result: number[] = []
    for (let i: number = 0; i < weights.length; i++) {
        const w: number = weights[i] ?? 0
        result.push(w ? maxNumBits + 1 - w : 0)
    }
    return result
}

/**
 * Build the decoding table of the numbers of bits of the symbols, indexed by the prefix of maxNumBits bits
 * @param numBits
 * @param maxNumBits
 */
export function buildHuffmanDecodeTable(numBits: readonly number[], maxNumBits: number): HuffmanDecodeTable {
    const tableSize: number = 1 << maxNumBits
    const symbolByPrefix: Uint8Array = new Uint8Array(tableSize)
    const bitsByPrefix: Uint8Array = new Uint8Array(tableSize)
    const rankCount: number[] = new Array<number>(maxNumBits + 1).fill(0)
    for (let s: number = 0; s < numBits.length; s++) {
        const len: number = numBits[s] ?? 0
        if (len < 0 || len > maxNumBits) throw new Error('Huffman invalid bit length')
        rankCount[len] = (rankCount[len] ?? 0) + 1
    }
    const rankIdx: number[] = new Array<number>(maxNumBits + 1).fill(0)
    rankIdx[maxNumBits] = 0
    for (let len: number = maxNumBits; len >= 1; len--) {
        const current: number = rankIdx[len] ?? 0
        rankIdx[len - 1] = current + (rankCount[len] ?? 0) * (1 << (maxNumBits - len))
    }
    if (rankIdx[0] !== tableSize) throw new Error('Huffman invalid tree')
    for (let symbol: number = 0; symbol < numBits.length; symbol++) {
        const len: number = numBits[symbol] ?? 0
        if (len === 0) continue
        const code: number = rankIdx[len] ?? 0
        const span: number = 1 << (maxNumBits - len)
        for (let i: number = 0; i < span; i++) {
            symbolByPrefix[code + i] = symbol
            bitsByPrefix[code + i] = len
        }
        rankIdx[len] = code + span
    }
    return {
        symbol: symbolByPrefix,
        numBits: bitsByPrefix,
        maxNumBits: maxNumBits,
        length: tableSize
    }
}

/**
 * Read FSE-compressed Huffman weights: 2 interleaved states decoding the weights (0 to 11)
 * @param data
 * @param offset
 * @param compressedSize
 */
export function readWeightsFSE(data: Uint8Array, offset: number, compressedSize: number): { weights: number[], bytesRead: number } {
    if (compressedSize < 2) throw new Error('FSE-compressed weights: need at least 2 bytes')
    if (offset + compressedSize > data.length) throw new Error('FSE-compressed weights truncated')
    const header: Uint8Array = data.subarray(offset, offset + compressedSize)
    const {normalizedCounter, tableLog, bytesRead: ncountBytes} = readNCount(header, 0, MAX_WEIGHT_SYMBOL, MAX_WEIGHT_TABLE_LOG)
    const table: FSEDecodeTable = buildFSEDecodeTable(normalizedCounter, tableLog)
    const streamStart: number = ncountBytes
    const streamLength: number = compressedSize - ncountBytes
    if (streamLength <= 0) throw new Error('FSE-compressed weights: no stream after header')
    const stream: Uint8Array = header.subarray(streamStart, streamStart + streamLength)
    const lastByte: number = stream[stream.length - 1] ?? 0
    if (lastByte === 0) throw new Error('FSE-compressed weights: invalid end marker')
    const highestSetBit: number = 31 - Math.clz32(lastByte)
    const paddingBits: number = 8 - highestSetBit
    let bitOffset: number = streamLength * 8 - paddingBits
    const readBitsZeroExtended = (numBits: number): number => {
        if (numBits <= 0) return 0
        bitOffset -= numBits
        let value: number = 0
        for (let i: number = 0; i < numBits; i++) {
            const abs: number = bitOffset + i
            if (abs < 0) continue
            const byteIndex: number = abs >>> 3
            const bitInByte: number = abs & 7
            const bit: number = ((stream[byteIndex] ?? 0) >>> bitInByte) & 1
            value |= bit << i
        }
        return value
    }
    const weights: number[] = []
    const state1: { value: number } = {value: readBitsZeroExtended(tableLog)}
    const state2: { value: number } = {value: readBitsZeroExtended(tableLog)}
    //lakutata: the weights are read up to the overflow of the stream, as zstd reads them: more than 255 weights is an
    //error (zstdify stopped at 255, which hid a stream zstd rejects)
    while (true) {
        if (weights.length >= 255) throw new Error('FSE-compressed weights: more than 255 weights')
        if (state1.value < 0 || state1.value >= table.length) throw new Error('FSE-compressed weights: invalid state')
        const sym1: number = table.symbol[state1.value]!
        const bits1: number = table.numBits[state1.value]!
        const baseline1: number = table.baseline[state1.value]!
        weights.push(sym1)
        state1.value = baseline1 + readBitsZeroExtended(bits1)
        if (bitOffset < 0) {
            if (state2.value < 0 || state2.value >= table.length) throw new Error('FSE-compressed weights: invalid state')
            weights.push(table.symbol[state2.value]!)
            break
        }
        if (weights.length >= 255) throw new Error('FSE-compressed weights: more than 255 weights')
        if (state2.value < 0 || state2.value >= table.length) throw new Error('FSE-compressed weights: invalid state')
        const sym2: number = table.symbol[state2.value]!
        const bits2: number = table.numBits[state2.value]!
        const baseline2: number = table.baseline[state2.value]!
        weights.push(sym2)
        state2.value = baseline2 + readBitsZeroExtended(bits2)
        if (bitOffset < 0) {
            if (state1.value < 0 || state1.value >= table.length) throw new Error('FSE-compressed weights: invalid state')
            weights.push(table.symbol[state1.value]!)
            break
        }
    }
    if (weights.length > 255) throw new Error('FSE-compressed weights: more than 255 weights')
    if (weights.length < 2) throw new Error('FSE-compressed weights: need at least 2 weights')
    return {weights: weights, bytesRead: compressedSize}
}
