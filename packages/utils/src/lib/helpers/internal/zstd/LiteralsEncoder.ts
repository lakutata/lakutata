/**
 * Derived from src/encode/literalsEncoder.ts of zstdify 05b6263 (MIT, see THIRD_PARTY_NOTICES.md): the literals
 * section of a block, raw, RLE, Huffman-compressed with its tree or treeless (the tree of the previous block). Changed
 * (marked lakutata:): the 4 streams split the literals as RFC 8878 and zstd do; the FSE-compressed Huffman weights have
 * an accuracy log of at most 6 and end as RFC 8878 and zstd decode them (an update fewer, the last state reading
 * bits); the benchmark hook (buildGeneralCompressedLiteralsForBench) is dropped
 */
import {BitWriter, encodeReverseBitstream, ReverseBitWriter} from './BitWriter.js'
import {buildFSEDecodeTable, type FSEDecodeTable, normalizeCountsForTable, readNCount, writeNCount} from './FSE.js'
import {buildHuffmanDecodeTable, type HuffmanDecodeTable, readWeightsFSE, weightsToNumBits} from './Huffman.js'

/**
 * The Huffman codes of the literals, by symbol
 */
export interface LiteralEntropyTable {
    maxNumBits: number
    codeBySymbol: Int32Array
    numBitsBySymbol: Uint8Array
}

/**
 * The Huffman table of the previous Compressed_Literals_Block of the frame, for the treeless literals
 */
export interface LiteralEntropyContext {
    prevTable: LiteralEntropyTable | null
}

export interface EncodedLiteralsSection {
    section: Uint8Array
    table: LiteralEntropyTable | null
}

interface HuffmanBuildResult {
    weights: number[]
    table: LiteralEntropyTable
}

interface FSEUpdatePath {
    states: number[]
    updateBits: number[]
    startState: number
}

let literalBitCountsScratch: Uint8Array | null = null

let literalBitValuesScratch: Uint32Array | null = null

const WEIGHT_MAX_SYMBOL: number = 11

//lakutata: the accuracy log of the FSE-compressed Huffman weights is at most 6 (RFC 8878, HUF_readStats of zstd);
//zstdify tried 7 first, which zstd rejects
const WEIGHT_MAX_TABLE_LOG: number = 6

/**
 * The scratch arrays of the codes of the literals, grown as needed
 * @param minLength
 */
function ensureLiteralBitScratch(minLength: number): { counts: Uint8Array, values: Uint32Array } {
    const counts: Uint8Array | null = literalBitCountsScratch
    const values: Uint32Array | null = literalBitValuesScratch
    if (counts && values && counts.length >= minLength && values.length >= minLength) return {counts: counts, values: values}
    let capacity: number = counts?.length ?? 0
    if (capacity === 0) capacity = 64
    while (capacity < minLength) capacity *= 2
    literalBitCountsScratch = new Uint8Array(capacity)
    literalBitValuesScratch = new Uint32Array(capacity)
    return {counts: literalBitCountsScratch, values: literalBitValuesScratch}
}

/**
 * A Raw_Literals_Block
 * @param literals
 */
function buildRawLiteralsSection(literals: Uint8Array): Uint8Array | null {
    const size: number = literals.length
    if (size <= 31) {
        const out: Uint8Array = new Uint8Array(1 + size)
        out[0] = (size << 3) | 0
        out.set(literals, 1)
        return out
    }
    if (size <= 0x0FFF) {
        const out: Uint8Array = new Uint8Array(2 + size)
        out[0] = ((size & 0x0F) << 4) | (1 << 2)
        out[1] = (size >>> 4) & 0xFF
        out.set(literals, 2)
        return out
    }
    if (size <= 0x0FFFFF) {
        const out: Uint8Array = new Uint8Array(3 + size)
        out[0] = ((size & 0x0F) << 4) | (3 << 2)
        out[1] = (size >>> 4) & 0xFF
        out[2] = (size >>> 12) & 0xFF
        out.set(literals, 3)
        return out
    }
    return null
}

/**
 * An RLE_Literals_Block, when the literals are one byte repeated
 * @param literals
 */
function buildRLELiteralsSection(literals: Uint8Array): Uint8Array | null {
    if (literals.length === 0) return null
    const value: number = literals[0] ?? 0
    for (let i: number = 1; i < literals.length; i++) {
        if ((literals[i] ?? 0) !== value) return null
    }
    const size: number = literals.length
    if (size <= 31) return new Uint8Array([(size << 3) | 1, value])
    if (size <= 0x0FFF) return new Uint8Array([((size & 0x0F) << 4) | (1 << 2) | 1, (size >>> 4) & 0xFF, value])
    if (size <= 0x0FFFFF) return new Uint8Array([((size & 0x0F) << 4) | (3 << 2) | 1, (size >>> 4) & 0xFF, (size >>> 12) & 0xFF, value])
    return null
}

/**
 * The depths of the symbols in a Huffman tree of their frequencies
 * @param freq
 */
function buildHuffmanDepths(freq: Uint32Array): Uint8Array | null {
    type Node = { freq: number, symbol: number, left: number, right: number }
    const nodes: Node[] = []
    const active: number[] = []
    for (let s: number = 0; s < freq.length; s++) {
        const f: number = freq[s] ?? 0
        if (f > 0) {
            nodes.push({freq: f, symbol: s, left: -1, right: -1})
            active.push(nodes.length - 1)
        }
    }
    if (active.length < 2) return null
    while (active.length > 1) {
        active.sort((a: number, b: number): number => {
            const fa: number = nodes[a]?.freq ?? 0
            const fb: number = nodes[b]?.freq ?? 0
            if (fa !== fb) return fa - fb
            return (nodes[a]?.symbol ?? 0) - (nodes[b]?.symbol ?? 0)
        })
        const leftIdx: number | undefined = active.shift()
        const rightIdx: number | undefined = active.shift()
        if (leftIdx === undefined || rightIdx === undefined) return null
        const merged: Node = {
            freq: (nodes[leftIdx]?.freq ?? 0) + (nodes[rightIdx]?.freq ?? 0),
            symbol: Math.min(nodes[leftIdx]?.symbol ?? 0, nodes[rightIdx]?.symbol ?? 0),
            left: leftIdx,
            right: rightIdx
        }
        nodes.push(merged)
        active.push(nodes.length - 1)
    }
    const root: number | undefined = active[0]
    if (root === undefined) return null
    const depths: Uint8Array = new Uint8Array(freq.length)
    const stack: { idx: number, depth: number }[] = [{idx: root, depth: 0}]
    while (stack.length > 0) {
        const cur: { idx: number, depth: number } | undefined = stack.pop()
        if (!cur) break
        const node: Node | undefined = nodes[cur.idx]
        if (!node) return null
        if (node.left < 0 && node.right < 0) {
            depths[node.symbol] = cur.depth === 0 ? 1 : cur.depth
            continue
        }
        if (node.left >= 0) stack.push({idx: node.left, depth: cur.depth + 1})
        if (node.right >= 0) stack.push({idx: node.right, depth: cur.depth + 1})
    }
    return depths
}

/**
 * The Huffman weights and codes of the literals (none when a code would be longer than 11 bits)
 * @param literals
 */
function buildFrequencyHuffmanTable(literals: Uint8Array): HuffmanBuildResult | null {
    if (literals.length < 8) return null
    let maxSymbol: number = 0
    const freq: Uint32Array = new Uint32Array(256)
    for (let i: number = 0; i < literals.length; i++) {
        const b: number = literals[i] ?? 0
        freq[b] = (freq[b] ?? 0) + 1
        if (b > maxSymbol) maxSymbol = b
    }
    let weights: number[]
    let maxNumBits: number
    const fullWeights: number[] = new Array<number>(256).fill(0)
    if (maxSymbol < 255) {
        const freqWithPseudo: Uint32Array = new Uint32Array(257)
        freqWithPseudo.set(freq, 0)
        const pseudoSymbol: number = maxSymbol + 1
        freqWithPseudo[pseudoSymbol] = 1
        const depths: Uint8Array | null = buildHuffmanDepths(freqWithPseudo)
        if (!depths) return null
        let maxDepth: number = 0
        for (let s: number = 0; s <= pseudoSymbol; s++) {
            const d: number = depths[s] ?? 0
            if (d > maxDepth) maxDepth = d
        }
        if (maxDepth <= 0 || maxDepth > 11) return null
        maxNumBits = maxDepth
        weights = new Array<number>(maxSymbol + 1).fill(0)
        for (let s: number = 0; s <= maxSymbol; s++) {
            const d: number = depths[s] ?? 0
            if (d > 0) weights[s] = maxDepth + 1 - d
        }
        for (let i: number = 0; i < weights.length; i++) fullWeights[i] = weights[i] ?? 0
        const pseudoDepth: number = depths[pseudoSymbol] ?? 0
        if (pseudoDepth <= 0) return null
        fullWeights[pseudoSymbol] = maxDepth + 1 - pseudoDepth
    } else {
        //For the full 0..255 byte alphabet, the weight of symbol 255 is not written: the decoder infers the weight of
        //the last symbol from the Kraft remainder
        const depths: Uint8Array | null = buildHuffmanDepths(freq)
        if (!depths) return null
        let maxDepth: number = 0
        for (let s: number = 0; s < 256; s++) {
            const d: number = depths[s] ?? 0
            if (d > maxDepth) maxDepth = d
        }
        if (maxDepth <= 0 || maxDepth > 11) return null
        maxNumBits = maxDepth
        weights = new Array<number>(255).fill(0)
        for (let s: number = 0; s < 256; s++) {
            const d: number = depths[s] ?? 0
            if (d > 0) fullWeights[s] = maxDepth + 1 - d
        }
        if ((fullWeights[255] ?? 0) <= 0) return null
        for (let s: number = 0; s < 255; s++) weights[s] = fullWeights[s] ?? 0
    }
    if (maxNumBits <= 0) return null
    const numBits: number[] = weightsToNumBits(fullWeights, maxNumBits)
    const decodeTable: HuffmanDecodeTable = buildHuffmanDecodeTable(numBits, maxNumBits)
    const codeBySymbol: Int32Array = new Int32Array(256).fill(-1)
    const numBitsBySymbol: Uint8Array = new Uint8Array(256)
    for (let i: number = 0; i < decodeTable.length; i++) {
        const bits: number = decodeTable.numBits[i]!
        if (bits === 0) continue
        const symbol: number = decodeTable.symbol[i]! >>> 0
        if (symbol >= codeBySymbol.length) return null
        if ((codeBySymbol[symbol] ?? -1) < 0) {
            codeBySymbol[symbol] = i >>> (maxNumBits - bits)
            numBitsBySymbol[symbol] = bits
        }
    }
    for (let i: number = 0; i < literals.length; i++) {
        const sym: number = literals[i] ?? 0
        if ((codeBySymbol[sym] ?? -1) < 0 || (numBitsBySymbol[sym] ?? 0) === 0) return null
    }
    return {weights: weights, table: {maxNumBits: maxNumBits, codeBySymbol: codeBySymbol, numBitsBySymbol: numBitsBySymbol}}
}

/**
 * A Huffman stream of literals
 * @param table
 * @param literals
 * @param reverseBitWriter
 */
function encodeLiteralsWithTable(table: LiteralEntropyTable, literals: Uint8Array, reverseBitWriter: ReverseBitWriter): Uint8Array | null {
    const scratch: { counts: Uint8Array, values: Uint32Array } = ensureLiteralBitScratch(literals.length)
    const bitCounts: Uint8Array = scratch.counts.subarray(0, literals.length)
    const bitValues: Uint32Array = scratch.values.subarray(0, literals.length)
    for (let i: number = 0; i < literals.length; i++) {
        const sym: number = literals[i] ?? 0
        const bits: number = table.numBitsBySymbol[sym] ?? 0
        const code: number = table.codeBySymbol[sym] ?? -1
        if (bits <= 0 || code < 0) return null
        bitCounts[i] = bits
        bitValues[i] = code
    }
    return encodeReverseBitstream(bitCounts, bitValues, reverseBitWriter)
}

/**
 * The literals of the 4 streams
 * @param literals
 */
function splitLiteralsInto4(literals: Uint8Array): [Uint8Array, Uint8Array, Uint8Array, Uint8Array] {
    const total: number = literals.length
    //lakutata: the first 3 streams have (total + 3) / 4 literals each and the 4th one the rest, as RFC 8878 (Jump_Table)
    //and HUF_decompress4X of zstd split them; zstdify gave the 2nd and the 3rd streams (total + 2) / 4 and
    //(total + 1) / 4 literals, which zstd rejects when total % 4 is 1 or 2
    const segmentSize: number = Math.floor((total + 3) / 4)
    const s1: Uint8Array = literals.subarray(0, segmentSize)
    const s2: Uint8Array = literals.subarray(segmentSize, 2 * segmentSize)
    const s3: Uint8Array = literals.subarray(2 * segmentSize, 3 * segmentSize)
    const s4: Uint8Array = literals.subarray(3 * segmentSize, total)
    return [s1, s2, s3, s4]
}

/**
 * A path of states of an FSE table emitting symbols, the last one being a given one, of a state reading bits when it
 * has to end the weights
 * @param table
 * @param updateSymbols
 * @param requiredFinalSymbol
 * @param finalNeedsBits
 */
function buildFSEUpdatePath(table: FSEDecodeTable, updateSymbols: readonly number[], requiredFinalSymbol: number | null, finalNeedsBits: boolean): FSEUpdatePath | null {
    const tableSize: number = table.length
    if (tableSize <= 0) return null
    //lakutata: the final state of the stream which ends the weights reads bits, whose overflow ends the decoding
    const isFinal = (state: number): boolean => (requiredFinalSymbol === null || (table.symbol[state] ?? -1) === requiredFinalSymbol) && (!finalNeedsBits || (table.numBits[state] ?? 0) > 0)
    if (updateSymbols.length === 0) {
        if (requiredFinalSymbol === null) return null
        for (let state: number = 0; state < tableSize; state++) {
            if (isFinal(state)) return {states: [], updateBits: [], startState: state}
        }
        return null
    }
    const rowCount: number = updateSymbols.length
    const reachable: Uint8Array = new Uint8Array((rowCount + 1) * tableSize)
    const nextChoice: Int32Array = new Int32Array(rowCount * tableSize)
    nextChoice.fill(-1)
    const rowOffset = (rowIndex: number): number => rowIndex * tableSize
    const finalRowOffset: number = rowOffset(rowCount)
    for (let state: number = 0; state < tableSize; state++) {
        if (isFinal(state)) reachable[finalRowOffset + state] = 1
    }
    for (let row: number = rowCount - 1; row >= 0; row--) {
        const symbol: number = updateSymbols[row] ?? -1
        if (symbol < 0 || symbol > WEIGHT_MAX_SYMBOL) return null
        const curOffset: number = rowOffset(row)
        const nextOffset: number = rowOffset(row + 1)
        let anyReachable: boolean = false
        for (let state: number = 0; state < tableSize; state++) {
            if ((table.symbol[state] ?? -1) !== symbol) continue
            const baseline: number = table.baseline[state] ?? 0
            const bits: number = table.numBits[state] ?? 0
            const width: number = bits > 0 ? 1 << bits : 1
            let minNext: number = baseline
            let maxNext: number = baseline + width - 1
            if (minNext < 0) minNext = 0
            if (maxNext >= tableSize) maxNext = tableSize - 1
            for (let next: number = minNext; next <= maxNext; next++) {
                if (reachable[nextOffset + next] === 0) continue
                reachable[curOffset + state] = 1
                nextChoice[curOffset + state] = next
                anyReachable = true
                break
            }
        }
        if (!anyReachable) return null
    }
    const startOffset: number = rowOffset(0)
    let startState: number = -1
    for (let state: number = 0; state < tableSize; state++) {
        if (reachable[startOffset + state] !== 0) {
            startState = state
            break
        }
    }
    if (startState < 0) return null
    const states: number[] = new Array<number>(rowCount)
    const updateBits: number[] = new Array<number>(rowCount)
    let state: number = startState
    for (let row: number = 0; row < rowCount; row++) {
        states[row] = state
        const next: number = nextChoice[rowOffset(row) + state] ?? -1
        if (next < 0) return null
        updateBits[row] = next - (table.baseline[state] ?? 0)
        state = next
    }
    return {states: states, updateBits: updateBits, startState: startState}
}

/**
 * The header of a Compressed_Literals_Block or a Treeless_Literals_Block
 * @param blockType
 * @param sizeFormat
 * @param regeneratedSize
 * @param compressedSize
 */
function buildCompressedLiteralsHeader(blockType: 2 | 3, sizeFormat: 0 | 1 | 2 | 3, regeneratedSize: number, compressedSize: number): Uint8Array {
    const bits: number = sizeFormat <= 1 ? 10 : sizeFormat === 2 ? 14 : 18
    const writer: BitWriter = new BitWriter()
    writer.writeBits(2, blockType)
    writer.writeBits(2, sizeFormat)
    writer.writeBits(bits, regeneratedSize)
    writer.writeBits(bits, compressedSize)
    return writer.flush()
}

/**
 * The smaller of the single-stream and the 4-stream Huffman sections of the literals
 * @param literals
 * @param table
 * @param blockType
 * @param treeBytes
 * @param reverseBitWriter
 */
function makeCompressedSection(literals: Uint8Array, table: LiteralEntropyTable, blockType: 2 | 3, treeBytes: Uint8Array, reverseBitWriter: ReverseBitWriter): Uint8Array | null {
    const oneStream: Uint8Array | null = encodeLiteralsWithTable(table, literals, reverseBitWriter)
    let bestPayload: Uint8Array | null = null
    let bestSizeFormat: 0 | 1 | 2 | 3 | null = null
    if (oneStream) {
        const compressedSize: number = treeBytes.length + oneStream.length
        if (literals.length <= 0x03FF && compressedSize <= 0x03FF) {
            bestPayload = new Uint8Array(treeBytes.length + oneStream.length)
            bestPayload.set(treeBytes, 0)
            bestPayload.set(oneStream, treeBytes.length)
            bestSizeFormat = 0
        }
    }
    if (literals.length >= 16) {
        const [s1, s2, s3, s4] = splitLiteralsInto4(literals)
        const e1: Uint8Array | null = encodeLiteralsWithTable(table, s1, reverseBitWriter)
        const e2: Uint8Array | null = encodeLiteralsWithTable(table, s2, reverseBitWriter)
        const e3: Uint8Array | null = encodeLiteralsWithTable(table, s3, reverseBitWriter)
        const e4: Uint8Array | null = encodeLiteralsWithTable(table, s4, reverseBitWriter)
        if (e1 && e2 && e3 && e4 && e1.length <= 0xFFFF && e2.length <= 0xFFFF && e3.length <= 0xFFFF) {
            const streamsSize: number = 6 + e1.length + e2.length + e3.length + e4.length
            const compressedSize: number = treeBytes.length + streamsSize
            let sizeFormat: 1 | 2 | 3 | null = null
            if (literals.length <= 0x03FF && compressedSize <= 0x03FF) {
                sizeFormat = 1
            } else if (literals.length <= 0x3FFF && compressedSize <= 0x3FFF) {
                sizeFormat = 2
            } else if (literals.length <= 0x3FFFF && compressedSize <= 0x3FFFF) {
                sizeFormat = 3
            }
            if (sizeFormat !== null) {
                const payload: Uint8Array = new Uint8Array(treeBytes.length + streamsSize)
                payload.set(treeBytes, 0)
                let pos: number = treeBytes.length
                payload[pos++] = e1.length & 0xFF
                payload[pos++] = (e1.length >>> 8) & 0xFF
                payload[pos++] = e2.length & 0xFF
                payload[pos++] = (e2.length >>> 8) & 0xFF
                payload[pos++] = e3.length & 0xFF
                payload[pos++] = (e3.length >>> 8) & 0xFF
                payload.set(e1, pos)
                pos += e1.length
                payload.set(e2, pos)
                pos += e2.length
                payload.set(e3, pos)
                pos += e3.length
                payload.set(e4, pos)
                if (!bestPayload || payload.length < bestPayload.length) {
                    bestPayload = payload
                    bestSizeFormat = sizeFormat
                }
            }
        }
    }
    if (!bestPayload || bestSizeFormat === null) return null
    const header: Uint8Array = buildCompressedLiteralsHeader(blockType, bestSizeFormat, literals.length, bestPayload.length)
    const out: Uint8Array = new Uint8Array(header.length + bestPayload.length)
    out.set(header, 0)
    out.set(bestPayload, header.length)
    return out
}

/**
 * The Huffman tree description of direct weights (4 bits each)
 * @param weights
 */
function createDirectWeightsTreeBytes(weights: number[]): Uint8Array | null {
    if (weights.length < 1 || weights.length > 128) return null
    const tree: Uint8Array = new Uint8Array(1 + Math.ceil(weights.length / 2))
    tree[0] = 127 + weights.length
    for (let i: number = 0; i < weights.length; i += 2) {
        const hi: number = weights[i] ?? 0
        const lo: number = weights[i + 1] ?? 0
        tree[1 + (i >>> 1)] = ((hi & 0x0F) << 4) | (lo & 0x0F)
    }
    return tree
}

/**
 * The Huffman tree description of FSE-compressed weights, checked by decoding it back
 * @param weights
 */
function createFSEWeightsTreeBytes(weights: number[]): Uint8Array | null {
    if (weights.length < 2 || weights.length > 255) return null
    let maxWeight: number = 0
    for (let i: number = 0; i < weights.length; i++) {
        const value: number = weights[i] ?? 0
        if (value < 0 || value > WEIGHT_MAX_SYMBOL) return null
        if (value > maxWeight) maxWeight = value
    }
    const histogram: number[] = new Array<number>(maxWeight + 1).fill(0)
    for (let i: number = 0; i < weights.length; i++) {
        const value: number = weights[i] ?? 0
        histogram[value] = (histogram[value] ?? 0) + 1
    }
    const stream1: number[] = []
    const stream2: number[] = []
    for (let i: number = 0; i < weights.length; i++) {
        if ((i & 1) === 0) {
            stream1.push(weights[i] ?? 0)
        } else {
            stream2.push(weights[i] ?? 0)
        }
    }
    //lakutata: as FSE_decompress of zstd decodes the weights (RFC 8878), each state is updated after each of its weights
    //but its last one: the n - 2 updates are written, then the update after the weight n - 2 overflows the stream and
    //the other state gives the last weight. The state of the weight n - 2 reads bits, for the overflow. zstdify wrote
    //n - 1 updates without this condition: decoders read one weight too many, and its own check stopped at 255 weights
    //(the full byte alphabet), the only case where it kept the tree
    const overflowOnStream1: boolean = (weights.length & 1) === 0
    const stream1Updates: number[] = stream1.slice(0, -1)
    const stream2Updates: number[] = stream2.slice(0, -1)
    const stream1Tail: number = stream1[stream1.length - 1]
    const stream2Tail: number = stream2[stream2.length - 1]
    const updateCount: number = weights.length - 2
    const usedSymbols: number[] = []
    for (let symbol: number = 0; symbol < histogram.length; symbol++) {
        if ((histogram[symbol] ?? 0) > 0) usedSymbols.push(symbol)
    }
    if (usedSymbols.length === 0) return null
    for (let tableLog: number = WEIGHT_MAX_TABLE_LOG; tableLog >= 5; tableLog--) {
        const normalizedCandidates: { normalizedCounter: number[], maxSymbolValue: number }[] = []
        normalizedCandidates.push(normalizeCountsForTable(histogram, tableLog))
        const tableSize: number = 1 << tableLog
        if (usedSymbols.length <= tableSize) {
            const uniform: number[] = new Array<number>(maxWeight + 1).fill(0)
            for (let i: number = 0; i < usedSymbols.length; i++) {
                const symbol: number = usedSymbols[i] ?? -1
                if (symbol >= 0) uniform[symbol] = 1
            }
            let remaining: number = tableSize - usedSymbols.length
            let cursor: number = 0
            while (remaining > 0) {
                const symbol: number = usedSymbols[cursor % usedSymbols.length] ?? -1
                if (symbol >= 0) uniform[symbol] = (uniform[symbol] ?? 0) + 1
                remaining--
                cursor++
            }
            normalizedCandidates.push({normalizedCounter: uniform, maxSymbolValue: maxWeight})
        }
        for (const normalized of normalizedCandidates) {
            const header: Uint8Array = writeNCount(normalized.normalizedCounter, normalized.maxSymbolValue, tableLog)
            const parsed: { normalizedCounter: number[], tableLog: number } = readNCount(header, 0, WEIGHT_MAX_SYMBOL, WEIGHT_MAX_TABLE_LOG)
            const table: FSEDecodeTable = buildFSEDecodeTable(parsed.normalizedCounter, parsed.tableLog)
            const path1: FSEUpdatePath | null = buildFSEUpdatePath(table, stream1Updates, stream1Tail, overflowOnStream1)
            if (!path1) continue
            const path2: FSEUpdatePath | null = buildFSEUpdatePath(table, stream2Updates, stream2Tail, !overflowOnStream1)
            if (!path2) continue
            const readCounts: Uint8Array = new Uint8Array(2 + updateCount)
            const readValues: Uint32Array = new Uint32Array(2 + updateCount)
            let readPos: number = 0
            readCounts[readPos] = parsed.tableLog
            readValues[readPos++] = path1.startState
            readCounts[readPos] = parsed.tableLog
            readValues[readPos++] = path2.startState
            let stream1Pos: number = 0
            let stream2Pos: number = 0
            for (let i: number = 0; i < updateCount; i++) {
                if ((i & 1) === 0) {
                    const state: number = path1.states[stream1Pos] ?? -1
                    if (state < 0) return null
                    readCounts[readPos] = table.numBits[state] ?? 0
                    readValues[readPos++] = path1.updateBits[stream1Pos] ?? 0
                    stream1Pos++
                } else {
                    const state: number = path2.states[stream2Pos] ?? -1
                    if (state < 0) return null
                    readCounts[readPos] = table.numBits[state] ?? 0
                    readValues[readPos++] = path2.updateBits[stream2Pos] ?? 0
                    stream2Pos++
                }
            }
            const bitstream: Uint8Array = encodeReverseBitstream(readCounts, readValues, new ReverseBitWriter())
            const bodySize: number = header.length + bitstream.length
            if (bodySize <= 0 || bodySize >= 128) continue
            const tree: Uint8Array = new Uint8Array(1 + bodySize)
            tree[0] = bodySize
            tree.set(header, 1)
            tree.set(bitstream, 1 + header.length)
            const roundTrip: number[] = readWeightsFSE(tree, 1, bodySize).weights
            if (roundTrip.length !== weights.length) continue
            let mismatch: boolean = false
            for (let i: number = 0; i < weights.length; i++) {
                if ((roundTrip[i] ?? -1) !== (weights[i] ?? -1)) {
                    mismatch = true
                    break
                }
            }
            if (mismatch) continue
            return tree
        }
    }
    return null
}

/**
 * The Huffman tree description of weights: direct, else FSE-compressed
 * @param weights
 */
function createWeightsTreeBytes(weights: number[]): Uint8Array | null {
    return createDirectWeightsTreeBytes(weights) ?? createFSEWeightsTreeBytes(weights)
}

/**
 * Whether the table has a code for each literal
 * @param table
 * @param literals
 */
function canEncodeTreeless(table: LiteralEntropyTable, literals: Uint8Array): boolean {
    for (let i: number = 0; i < literals.length; i++) {
        const sym: number = literals[i] ?? 0
        if ((table.codeBySymbol[sym] ?? -1) < 0 || (table.numBitsBySymbol[sym] ?? 0) === 0) return false
    }
    return true
}

/**
 * The smallest literals section of the literals of a block, with the Huffman table the next blocks may reuse
 * @param literals
 * @param context
 * @param reverseBitWriter
 */
export function encodeLiteralsSection(literals: Uint8Array, context?: LiteralEntropyContext, reverseBitWriter: ReverseBitWriter = new ReverseBitWriter()): EncodedLiteralsSection | null {
    const raw: Uint8Array | null = buildRawLiteralsSection(literals)
    if (!raw) return null
    let bestSection: Uint8Array = raw
    let bestTable: LiteralEntropyTable | null = context?.prevTable ?? null
    const rle: Uint8Array | null = buildRLELiteralsSection(literals)
    if (rle && rle.length < bestSection.length) bestSection = rle
    const huffman: HuffmanBuildResult | null = buildFrequencyHuffmanTable(literals)
    if (huffman) {
        const treeBytes: Uint8Array | null = createWeightsTreeBytes(huffman.weights)
        if (treeBytes) {
            const compressed: Uint8Array | null = makeCompressedSection(literals, huffman.table, 2, treeBytes, reverseBitWriter)
            if (compressed && compressed.length < bestSection.length) {
                bestSection = compressed
                bestTable = huffman.table
            }
        }
    }
    const prev: LiteralEntropyTable | null = context?.prevTable ?? null
    if (prev && canEncodeTreeless(prev, literals)) {
        const treeless: Uint8Array | null = makeCompressedSection(literals, prev, 3, new Uint8Array(0), reverseBitWriter)
        if (treeless && treeless.length < bestSection.length) {
            bestSection = treeless
            bestTable = prev
        }
    }
    return {section: bestSection, table: bestTable}
}
