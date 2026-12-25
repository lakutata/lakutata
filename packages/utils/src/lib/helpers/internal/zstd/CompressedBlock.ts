/**
 * Derived from src/encode/compressedBlock.ts of zstdify 05b6263 (MIT, see THIRD_PARTY_NOTICES.md): the Compressed_Block
 * of literals and sequences, each sequence stream predefined, FSE-compressed with its table or repeating the table of
 * the previous block, whichever is the smallest. Changed: Array.prototype.toSorted (Node.js 20) is replaced by a sort
 * of a copy, the cache of the normalized tables is in the context of a compression instead of the module (it grew
 * without bound), the path of the states of a stream is built backward, a state per code, instead of a search over
 * the states of the table for each code (marked lakutata:), the benchmark hooks (__benchInternals) are dropped
 */
import {encodeReverseBitstream, ReverseBitWriter} from './BitWriter.js'
import {
    buildFSEDecodeTable,
    type FSEDecodeTable,
    LITERALS_LENGTH_DEFAULT_DISTRIBUTION,
    LITERALS_LENGTH_TABLE_LOG,
    MATCH_LENGTH_DEFAULT_DISTRIBUTION,
    MATCH_LENGTH_TABLE_LOG,
    normalizeCountsForTable,
    OFFSET_CODE_DEFAULT_DISTRIBUTION,
    OFFSET_CODE_TABLE_LOG,
    readNCount,
    writeNCount
} from './FSE.js'
import {encodeLiteralsSection, type EncodedLiteralsSection, type LiteralEntropyContext, type LiteralEntropyTable} from './LiteralsEncoder.js'
import {type Sequence} from './SequencePlanner.js'

interface PrecomputedPathTable {
    tableSize: number
    wordCount: number
    statesBySymbol: number[][]
    symbolMasks: Uint32Array[]
    avgBitsBySymbol: Float64Array
    baselineByState: Int32Array
    minNextByState: Int32Array
    maxNextByState: Int32Array
    //lakutata: by symbol, the state of each next state (predecessorsOf)
    predecessors: (Int16Array | undefined)[]
}

interface SequenceTablesState {
    llTable: FSEDecodeTable
    llTableLog: number
    ofTable: FSEDecodeTable
    ofTableLog: number
    mlTable: FSEDecodeTable
    mlTableLog: number
}

interface NormalizedTableCacheEntry {
    histogram: Uint32Array
    table: FSEDecodeTable
    tableLog: number
    header: Uint8Array
}

/**
 * The tables of the previous Compressed_Block of the frame (the repeat modes), and the cache of the normalized tables
 * of the compression
 */
export interface SequenceEntropyContext {
    prevTables: SequenceTablesState | null
    prevLiteralsTable?: LiteralEntropyTable | null
    //lakutata: the cache of the normalized tables, by accuracy log, alphabet size and hash of the histogram
    normalizedTables?: Map<string, NormalizedTableCacheEntry[]>
}

interface SymbolizedSequences {
    llCodes: Uint8Array
    llExtraN: Uint8Array
    llExtraValue: Uint32Array
    mlCodes: Uint8Array
    mlExtraN: Uint8Array
    mlExtraValue: Uint32Array
    ofCodes: Uint8Array
    ofExtraN: Uint8Array
    ofExtraValue: Uint32Array
}

interface StatePath {
    states: number[]
    updateBits: number[]
}

interface StreamChoice {
    mode: 0 | 2 | 3
    table: FSEDecodeTable
    tableLog: number
    path: StatePath
    tableHeader: Uint8Array
}

interface TableCandidate {
    table: FSEDecodeTable
    tableLog: number
    header: Uint8Array
}

//The predefined FSE tables, built at their first use
let cachedLLTable: FSEDecodeTable | null = null

let cachedOFTable: FSEDecodeTable | null = null

let cachedMLTable: FSEDecodeTable | null = null

const LL_BASELINE: readonly number[] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048,
    4096, 8192, 16384, 32768, 65536
]

const LL_NUMBITS: readonly number[] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
]

const ML_BASELINE: readonly number[] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33,
    34, 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539
]

const ML_NUMBITS: readonly number[] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3,
    3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
]

const pathTableCache: WeakMap<FSEDecodeTable, PrecomputedPathTable> = new WeakMap()

let sequenceReadCountsScratch: Uint8Array | null = null

let sequenceReadValuesScratch: Uint32Array | null = null

let symbolizedScratch: SymbolizedSequences | null = null

/**
 * The predefined FSE tables
 */
function getPredefinedFSETables(): { ll: FSEDecodeTable, of: FSEDecodeTable, ml: FSEDecodeTable } {
    if (!cachedLLTable || !cachedOFTable || !cachedMLTable) {
        cachedLLTable = buildFSEDecodeTable(LITERALS_LENGTH_DEFAULT_DISTRIBUTION, LITERALS_LENGTH_TABLE_LOG)
        cachedOFTable = buildFSEDecodeTable(OFFSET_CODE_DEFAULT_DISTRIBUTION, OFFSET_CODE_TABLE_LOG)
        cachedMLTable = buildFSEDecodeTable(MATCH_LENGTH_DEFAULT_DISTRIBUTION, MATCH_LENGTH_TABLE_LOG)
    }
    return {ll: cachedLLTable, of: cachedOFTable, ml: cachedMLTable}
}

/**
 * The states of a table by symbol and the ranges of their next states
 * @param table
 */
function getPrecomputedPathTable(table: FSEDecodeTable): PrecomputedPathTable {
    const cached: PrecomputedPathTable | undefined = pathTableCache.get(table)
    if (cached) return cached
    const tableSize: number = table.length
    const wordCount: number = Math.max(1, Math.ceil(tableSize / 32))
    const baselineByState: Int32Array = new Int32Array(tableSize)
    const minNextByState: Int32Array = new Int32Array(tableSize)
    const maxNextByState: Int32Array = new Int32Array(tableSize)
    let maxSymbol: number = -1
    for (let s: number = 0; s < tableSize; s++) {
        const baseline: number = table.baseline[s]!
        const bits: number = table.numBits[s]!
        baselineByState[s] = baseline
        const width: number = bits > 0 ? 1 << bits : 1
        const minNext: number = baseline
        const maxNext: number = baseline + width - 1
        minNextByState[s] = minNext < 0 ? 0 : minNext
        maxNextByState[s] = maxNext >= tableSize ? tableSize - 1 : maxNext
        const symbol: number = table.symbol[s]!
        if (symbol > maxSymbol) maxSymbol = symbol
    }
    const statesBySymbol: number[][] = Array.from({length: maxSymbol + 1}, (): number[] => [])
    const symbolMasks: Uint32Array[] = Array.from({length: maxSymbol + 1}, (): Uint32Array => new Uint32Array(wordCount))
    const bitTotalsBySymbol: Float64Array = new Float64Array(maxSymbol + 1)
    const stateCountsBySymbol: Uint32Array = new Uint32Array(maxSymbol + 1)
    for (let s: number = 0; s < tableSize; s++) {
        const sym: number = table.symbol[s]!
        const stateList: number[] | undefined = statesBySymbol[sym]
        const stateMask: Uint32Array | undefined = symbolMasks[sym]
        if (!stateList || !stateMask) continue
        stateList.push(s)
        stateMask[s >>> 5] = (stateMask[s >>> 5]! | (1 << (s & 31))) >>> 0
        bitTotalsBySymbol[sym] = (bitTotalsBySymbol[sym] ?? 0) + (table.numBits[s] ?? 0)
        stateCountsBySymbol[sym] = (stateCountsBySymbol[sym] ?? 0) + 1
    }
    const avgBitsBySymbol: Float64Array = new Float64Array(maxSymbol + 1)
    for (let sym: number = 0; sym < avgBitsBySymbol.length; sym++) {
        const count: number = stateCountsBySymbol[sym] ?? 0
        avgBitsBySymbol[sym] = count > 0 ? (bitTotalsBySymbol[sym] ?? 0) / count : Number.POSITIVE_INFINITY
    }
    const precomputed: PrecomputedPathTable = {
        tableSize: tableSize,
        wordCount: wordCount,
        statesBySymbol: statesBySymbol,
        symbolMasks: symbolMasks,
        avgBitsBySymbol: avgBitsBySymbol,
        baselineByState: baselineByState,
        minNextByState: minNextByState,
        maxNextByState: maxNextByState,
        predecessors: []
    }
    pathTableCache.set(table, precomputed)
    return precomputed
}

/**
 * The scratch array of the numbers of bits of a sequence section, grown as needed
 * @param requiredLength
 */
function getSequenceReadCountsScratch(requiredLength: number): Uint8Array {
    if (!sequenceReadCountsScratch || sequenceReadCountsScratch.length < requiredLength) sequenceReadCountsScratch = new Uint8Array(requiredLength)
    return sequenceReadCountsScratch
}

/**
 * The scratch array of the values of a sequence section, grown as needed
 * @param requiredLength
 */
function getSequenceReadValuesScratch(requiredLength: number): Uint32Array {
    if (!sequenceReadValuesScratch || sequenceReadValuesScratch.length < requiredLength) sequenceReadValuesScratch = new Uint32Array(requiredLength)
    return sequenceReadValuesScratch
}

/**
 * The code of a length and its extra bits
 * @param value
 * @param baseline
 * @param extraBits
 * @param directMax
 * @param directBias
 */
function findLengthCode(value: number, baseline: readonly number[], extraBits: readonly number[], directMax: number, directBias: number): { code: number, extra: number, extraN: number } | null {
    if (value <= directMax) {
        const code: number = value - directBias
        if (code < 0) return null
        return {code: code, extra: 0, extraN: 0}
    }
    for (let code: number = 0; code < baseline.length; code++) {
        const base: number = baseline[code] ?? 0
        const n: number = extraBits[code] ?? 0
        if (value >= base && value < base + (1 << n)) return {code: code, extra: value - base, extraN: n}
    }
    return null
}

/**
 * The Number_of_Sequences field
 * @param numSequences
 */
function encodeNumSequences(numSequences: number): Uint8Array | null {
    if (numSequences < 0 || numSequences > 0xFFFF + 0x7F00) return null
    if (numSequences < 128) return new Uint8Array([numSequences & 0xFF])
    if (numSequences < 0x7F00) {
        const hi: number = ((numSequences >>> 8) & 0x7F) + 0x80
        const lo: number = numSequences & 0xFF
        return new Uint8Array([hi, lo])
    }
    const value: number = numSequences - 0x7F00
    return new Uint8Array([0xFF, value & 0xFF, (value >>> 8) & 0xFF])
}

/**
 * The state of each next state for a symbol: the next states the bits of its states reach make up the table, each
 * one reached by one state (built at its first use)
 * @param pre
 * @param symbol
 */
function predecessorsOf(pre: PrecomputedPathTable, symbol: number): Int16Array | null {
    const cached: Int16Array | undefined = pre.predecessors[symbol]
    if (cached) return cached
    const states: number[] | undefined = pre.statesBySymbol[symbol]
    if (!states || states.length === 0) return null
    const predecessors: Int16Array = new Int16Array(pre.tableSize).fill(-1)
    for (const state of states) predecessors.fill(state, pre.minNextByState[state], pre.maxNextByState[state] + 1)
    for (let next: number = 0; next < pre.tableSize; next++) {
        if (predecessors[next] < 0) return null
    }
    pre.predecessors[symbol] = predecessors
    return predecessors
}

/**
 * A path of states of a table emitting the codes: each state has the symbol of its code and the next state is in the
 * range its bits reach
 * @param codes
 * @param table
 */
function buildStatePath(codes: ArrayLike<number>, table: FSEDecodeTable): StatePath | null {
    if (codes.length === 0) return {states: [], updateBits: []}
    const pre: PrecomputedPathTable = getPrecomputedPathTable(table)
    const {tableSize, statesBySymbol, baselineByState} = pre
    if (tableSize <= 0) return null
    //lakutata: the path is built backward from a state of the last code, the state of each code being the one whose
    //bits reach the state of the next code (as FSE encoders do), instead of a search of the reachable states of each
    //code (rows of the size of the table, most of the time of the encoder)
    const rowCount: number = codes.length
    const lastCode: number = codes[rowCount - 1] ?? -1
    if (lastCode < 0 || lastCode >= statesBySymbol.length) return null
    const lastStates: number[] | undefined = statesBySymbol[lastCode]
    if (!lastStates || lastStates.length === 0) return null
    const states: number[] = new Array(rowCount)
    const updateBits: number[] = new Array(Math.max(0, rowCount - 1))
    let state: number = lastStates[0]
    states[rowCount - 1] = state
    for (let row: number = rowCount - 2; row >= 0; row--) {
        const code: number = codes[row] ?? -1
        if (code < 0 || code >= statesBySymbol.length) return null
        const predecessors: Int16Array | null = predecessorsOf(pre, code)
        if (!predecessors) return null
        const previous: number = predecessors[state]
        updateBits[row] = state - baselineByState[previous]
        states[row] = previous
        state = previous
    }
    return {states: states, updateBits: updateBits}
}

/**
 * The scratch arrays of the codes of the sequences, grown as needed
 * @param minLength
 */
function ensureSymbolizedScratch(minLength: number): SymbolizedSequences {
    const existing: SymbolizedSequences | null = symbolizedScratch
    if (existing && existing.llCodes.length >= minLength) return existing
    let capacity: number = existing?.llCodes.length ?? 0
    if (capacity === 0) capacity = 32
    while (capacity < minLength) capacity *= 2
    symbolizedScratch = {
        llCodes: new Uint8Array(capacity),
        llExtraN: new Uint8Array(capacity),
        llExtraValue: new Uint32Array(capacity),
        mlCodes: new Uint8Array(capacity),
        mlExtraN: new Uint8Array(capacity),
        mlExtraValue: new Uint32Array(capacity),
        ofCodes: new Uint8Array(capacity),
        ofExtraN: new Uint8Array(capacity),
        ofExtraValue: new Uint32Array(capacity)
    }
    return symbolizedScratch
}

/**
 * The number of symbols of the codes (the highest one + 1)
 * @param codes
 */
function symbolRange(codes: ArrayLike<number>): number {
    let max: number = 0
    for (let i: number = 0; i < codes.length; i++) {
        const value: number = codes[i] ?? 0
        if (value > max) max = value
    }
    return max + 1
}

/**
 * The histogram of the codes
 * @param codes
 * @param alphabetSize
 */
function buildHistogram(codes: ArrayLike<number>, alphabetSize: number): Uint32Array {
    const out: Uint32Array = new Uint32Array(alphabetSize)
    for (let i: number = 0; i < codes.length; i++) {
        const c: number = codes[i] ?? 0
        if (c < 0 || c >= alphabetSize) continue
        out[c] = (out[c] ?? 0) + 1
    }
    return out
}

/**
 * The bits of a path of states
 * @param path
 * @param table
 * @param tableLog
 */
function scorePath(path: { states: number[] }, table: FSEDecodeTable, tableLog: number): number {
    if (path.states.length === 0) return 0
    let bits: number = tableLog
    for (let i: number = 0; i < path.states.length - 1; i++) {
        const state: number = path.states[i] ?? -1
        if (state < 0 || state >= table.length) return Number.POSITIVE_INFINITY
        bits += table.numBits[state]!
    }
    return bits
}

/**
 * An estimate of the bits of the codes of a histogram with a table
 * @param histogram
 * @param table
 * @param tableLog
 * @param extraHeaderBits
 */
function estimatePathBitsFromHistogram(histogram: Uint32Array, table: FSEDecodeTable, tableLog: number, extraHeaderBits: number): number {
    const pre: PrecomputedPathTable = getPrecomputedPathTable(table)
    const avgBits: Float64Array = pre.avgBitsBySymbol
    let bits: number = tableLog + extraHeaderBits
    for (let sym: number = 0; sym < histogram.length; sym++) {
        const freq: number = histogram[sym] ?? 0
        if (freq <= 0) continue
        const avg: number = avgBits[sym] ?? Number.POSITIVE_INFINITY
        if (!Number.isFinite(avg)) return Number.POSITIVE_INFINITY
        bits += avg * freq
    }
    return bits
}

/**
 * The FNV-1a hash of a histogram
 * @param histogram
 */
function hashHistogram(histogram: Uint32Array): number {
    let hash: number = 2166136261 >>> 0
    for (let i: number = 0; i < histogram.length; i++) {
        hash ^= histogram[i] ?? 0
        hash = Math.imul(hash, 16777619) >>> 0
    }
    return hash >>> 0
}

/**
 * Whether two histograms are equal
 * @param a
 * @param b
 */
function histogramsEqual(a: Uint32Array, b: Uint32Array): boolean {
    if (a.length !== b.length) return false
    for (let i: number = 0; i < a.length; i++) {
        if ((a[i] ?? 0) !== (b[i] ?? 0)) return false
    }
    return true
}

/**
 * The FSE tables of the histogram of the codes, by accuracy log, with their headers
 * @param codes
 * @param maxTableLog
 * @param decodeMaxSymbolValue
 * @param cache
 */
function getNormalizedTableCandidates(codes: ArrayLike<number>, maxTableLog: number, decodeMaxSymbolValue: number, cache: Map<string, NormalizedTableCacheEntry[]>): TableCandidate[] {
    const alphabetSize: number = symbolRange(codes)
    if (alphabetSize <= 0) return []
    const histogram: Uint32Array = buildHistogram(codes, alphabetSize)
    let distinct: number = 0
    for (let i: number = 0; i < histogram.length; i++) {
        if ((histogram[i] ?? 0) > 0) distinct++
    }
    if (distinct <= 1) return []
    let minTableLog: number = 5
    while (1 << minTableLog < distinct && minTableLog < maxTableLog) minTableLog++
    if (1 << minTableLog < distinct) return []
    const maxLogFromSamples: number = codes.length > 1 ? 31 - Math.clz32(codes.length - 1) : 5
    const limit: number = Math.max(minTableLog, Math.min(maxTableLog, maxLogFromSamples + 1))
    const results: TableCandidate[] = []
    const histogramHash: number = hashHistogram(histogram)
    for (let tableLog: number = minTableLog; tableLog <= limit; tableLog++) {
        const key: string = `${tableLog}:${alphabetSize}:${histogramHash}`
        const cachedBucket: NormalizedTableCacheEntry[] | undefined = cache.get(key)
        if (cachedBucket) {
            let matched: boolean = false
            for (const cached of cachedBucket) {
                if (histogramsEqual(cached.histogram, histogram)) {
                    results.push(cached)
                    matched = true
                    break
                }
            }
            if (matched) continue
        }
        const {normalizedCounter, maxSymbolValue: normalizedMaxSymbolValue} = normalizeCountsForTable(Array.from(histogram), tableLog)
        const header: Uint8Array = writeNCount(normalizedCounter, normalizedMaxSymbolValue, tableLog)
        //The table is rebuilt from the header written, so the path of states matches what the decoders build
        const parsed: { normalizedCounter: number[], tableLog: number } = readNCount(header, 0, decodeMaxSymbolValue, maxTableLog)
        const table: FSEDecodeTable = buildFSEDecodeTable(parsed.normalizedCounter, parsed.tableLog)
        const out: NormalizedTableCacheEntry = {
            histogram: histogram.slice(0),
            table: table,
            tableLog: parsed.tableLog,
            header: header
        }
        if (!cachedBucket) {
            cache.set(key, [out])
        } else {
            cachedBucket.push(out)
        }
        results.push(out)
    }
    return results
}

/**
 * The highest symbol of a table
 * @param table
 */
function getTableMaxSymbol(table: FSEDecodeTable): number {
    let max: number = 0
    for (let i: number = 0; i < table.length; i++) {
        const symbol: number = table.symbol[i] ?? 0
        if (symbol > max) max = symbol
    }
    return max
}

/**
 * The codes and the extra bits of the sequences
 * @param sequences
 */
function symbolizedSequences(sequences: readonly Sequence[]): SymbolizedSequences | null {
    if (sequences.length === 0) return null
    const numSequences: number = sequences.length
    const scratch: SymbolizedSequences = ensureSymbolizedScratch(numSequences)
    const llCodes: Uint8Array = scratch.llCodes.subarray(0, numSequences)
    const llExtraN: Uint8Array = scratch.llExtraN.subarray(0, numSequences)
    const llExtraValue: Uint32Array = scratch.llExtraValue.subarray(0, numSequences)
    const mlCodes: Uint8Array = scratch.mlCodes.subarray(0, numSequences)
    const mlExtraN: Uint8Array = scratch.mlExtraN.subarray(0, numSequences)
    const mlExtraValue: Uint32Array = scratch.mlExtraValue.subarray(0, numSequences)
    const ofCodes: Uint8Array = scratch.ofCodes.subarray(0, numSequences)
    const ofExtraN: Uint8Array = scratch.ofExtraN.subarray(0, numSequences)
    const ofExtraValue: Uint32Array = scratch.ofExtraValue.subarray(0, numSequences)
    for (let i: number = 0; i < numSequences; i++) {
        const sequence: Sequence = sequences[i]!
        const ll: { code: number, extra: number, extraN: number } | null = findLengthCode(sequence.literalsLength, LL_BASELINE, LL_NUMBITS, 15, 0)
        const ml: { code: number, extra: number, extraN: number } | null = findLengthCode(sequence.matchLength, ML_BASELINE, ML_NUMBITS, 34, 3)
        if (!ll || !ml) return null
        const offsetValue: number = sequence.offset
        if (offsetValue < 1) return null
        const ofCode: number = 31 - Math.clz32(offsetValue)
        if (ofCode < 0 || ofCode > 28) return null
        const ofEx: number = offsetValue - (1 << ofCode)
        llCodes[i] = ll.code
        llExtraN[i] = ll.extraN
        llExtraValue[i] = ll.extra
        mlCodes[i] = ml.code
        mlExtraN[i] = ml.extraN
        mlExtraValue[i] = ml.extra
        ofCodes[i] = ofCode
        ofExtraN[i] = ofCode
        ofExtraValue[i] = ofEx
    }
    return {
        llCodes: llCodes,
        llExtraN: llExtraN,
        llExtraValue: llExtraValue,
        mlCodes: mlCodes,
        mlExtraN: mlExtraN,
        mlExtraValue: mlExtraValue,
        ofCodes: ofCodes,
        ofExtraN: ofExtraN,
        ofExtraValue: ofExtraValue
    }
}

/**
 * The cheapest mode of a stream of codes: predefined, repeating the previous table or FSE-compressed
 * @param codes
 * @param predefinedTable
 * @param predefinedTableLog
 * @param maxTableLog
 * @param prevTable
 * @param prevTableLog
 * @param cache
 */
function chooseStreamMode(codes: ArrayLike<number>, predefinedTable: FSEDecodeTable, predefinedTableLog: number, maxTableLog: number, prevTable: FSEDecodeTable | null, prevTableLog: number | null, cache: Map<string, NormalizedTableCacheEntry[]>): StreamChoice | null {
    const alphabetSize: number = symbolRange(codes)
    const histogram: Uint32Array = alphabetSize > 0 ? buildHistogram(codes, alphabetSize) : new Uint32Array(0)
    const predefinedPath: StatePath | null = buildStatePath(codes, predefinedTable)
    if (!predefinedPath) return null
    let best: StreamChoice = {
        mode: 0,
        table: predefinedTable,
        tableLog: predefinedTableLog,
        path: predefinedPath,
        tableHeader: new Uint8Array(0)
    }
    let bestScore: number = scorePath(predefinedPath, predefinedTable, predefinedTableLog)
    if (prevTable && prevTableLog !== null) {
        const repeatEstimate: number = estimatePathBitsFromHistogram(histogram, prevTable, prevTableLog, 0)
        if (repeatEstimate < bestScore + 16) {
            const repeatPath: StatePath | null = buildStatePath(codes, prevTable)
            if (repeatPath) {
                const repeatScore: number = scorePath(repeatPath, prevTable, prevTableLog)
                if (repeatScore < bestScore) {
                    best = {
                        mode: 3,
                        table: prevTable,
                        tableLog: prevTableLog,
                        path: repeatPath,
                        tableHeader: new Uint8Array(0)
                    }
                    bestScore = repeatScore
                }
            }
        }
    }
    const compressedCandidates: TableCandidate[] = getNormalizedTableCandidates(codes, maxTableLog, getTableMaxSymbol(predefinedTable), cache)
    if (compressedCandidates.length > 0) {
        //lakutata: a sort of a copy instead of Array.prototype.toSorted, which Node.js 18 lacks
        const ranked: { compressed: TableCandidate, estimate: number }[] = compressedCandidates
            .map((compressed: TableCandidate): { compressed: TableCandidate, estimate: number } => ({
                compressed: compressed,
                estimate: estimatePathBitsFromHistogram(histogram, compressed.table, compressed.tableLog, compressed.header.length * 8)
            }))
            .sort((a: { estimate: number }, b: { estimate: number }): number => a.estimate - b.estimate)
        const evalCount: number = Math.min(2, ranked.length)
        for (let i: number = 0; i < evalCount; i++) {
            const candidate: { compressed: TableCandidate, estimate: number } | undefined = ranked[i]
            if (!candidate || candidate.estimate >= bestScore + 16) continue
            const compressedPath: StatePath | null = buildStatePath(codes, candidate.compressed.table)
            if (compressedPath) {
                const compressedScore: number = scorePath(compressedPath, candidate.compressed.table, candidate.compressed.tableLog) + candidate.compressed.header.length * 8
                if (compressedScore < bestScore) {
                    best = {
                        mode: 2,
                        table: candidate.compressed.table,
                        tableLog: candidate.compressed.tableLog,
                        path: compressedPath,
                        tableHeader: candidate.compressed.header
                    }
                    bestScore = compressedScore
                }
            }
        }
    }
    return best
}

/**
 * The sequences section of a block, with the tables it uses
 * @param sequences
 * @param context
 * @param reverseBitWriter
 */
function buildSequenceSection(sequences: readonly Sequence[], context?: SequenceEntropyContext, reverseBitWriter: ReverseBitWriter = new ReverseBitWriter()): { section: Uint8Array, tables: SequenceTablesState } | null {
    const encoded: SymbolizedSequences | null = symbolizedSequences(sequences)
    if (!encoded) return null
    const numSequences: number = sequences.length
    const numSequencesBytes: Uint8Array | null = encodeNumSequences(numSequences)
    if (!numSequencesBytes) return null
    const {ll: llTable, of: ofTable, ml: mlTable} = getPredefinedFSETables()
    const cache: Map<string, NormalizedTableCacheEntry[]> = context?.normalizedTables ?? new Map()
    const llChoice: StreamChoice | null = chooseStreamMode(encoded.llCodes, llTable, LITERALS_LENGTH_TABLE_LOG, 9, context?.prevTables?.llTable ?? null, context?.prevTables?.llTableLog ?? null, cache)
    const ofChoice: StreamChoice | null = chooseStreamMode(encoded.ofCodes, ofTable, OFFSET_CODE_TABLE_LOG, 8, context?.prevTables?.ofTable ?? null, context?.prevTables?.ofTableLog ?? null, cache)
    const mlChoice: StreamChoice | null = chooseStreamMode(encoded.mlCodes, mlTable, MATCH_LENGTH_TABLE_LOG, 9, context?.prevTables?.mlTable ?? null, context?.prevTables?.mlTableLog ?? null, cache)
    if (!llChoice || !ofChoice || !mlChoice) return null
    const chunkCount: number = numSequences * 6
    const readCounts: Uint8Array = getSequenceReadCountsScratch(chunkCount).subarray(0, chunkCount)
    const readValues: Uint32Array = getSequenceReadValuesScratch(chunkCount).subarray(0, chunkCount)
    const llStates: number[] = llChoice.path.states
    const llUpdates: number[] = llChoice.path.updateBits
    const ofStates: number[] = ofChoice.path.states
    const ofUpdates: number[] = ofChoice.path.updateBits
    const mlStates: number[] = mlChoice.path.states
    const mlUpdates: number[] = mlChoice.path.updateBits
    const ofExtraN: Uint8Array = encoded.ofExtraN
    const ofExtraValue: Uint32Array = encoded.ofExtraValue
    const mlExtraN: Uint8Array = encoded.mlExtraN
    const mlExtraValue: Uint32Array = encoded.mlExtraValue
    const llExtraN: Uint8Array = encoded.llExtraN
    const llExtraValue: Uint32Array = encoded.llExtraValue
    let readPos: number = 0
    readCounts[readPos] = llChoice.tableLog
    readValues[readPos++] = llStates[0]!
    readCounts[readPos] = ofChoice.tableLog
    readValues[readPos++] = ofStates[0]!
    readCounts[readPos] = mlChoice.tableLog
    readValues[readPos++] = mlStates[0]!
    for (let i: number = 0; i < numSequences; i++) {
        readCounts[readPos] = ofExtraN[i]!
        readValues[readPos++] = ofExtraValue[i]!
        readCounts[readPos] = mlExtraN[i]!
        readValues[readPos++] = mlExtraValue[i]!
        readCounts[readPos] = llExtraN[i]!
        readValues[readPos++] = llExtraValue[i]!
        if (i !== numSequences - 1) {
            const llState: number = llStates[i]!
            const mlState: number = mlStates[i]!
            const ofState: number = ofStates[i]!
            if (
                llState < 0 ||
                llState >= llChoice.table.length ||
                mlState < 0 ||
                mlState >= mlChoice.table.length ||
                ofState < 0 ||
                ofState >= ofChoice.table.length
            ) {
                return null
            }
            readCounts[readPos] = llChoice.table.numBits[llState]!
            readValues[readPos++] = llUpdates[i]!
            readCounts[readPos] = mlChoice.table.numBits[mlState]!
            readValues[readPos++] = mlUpdates[i]!
            readCounts[readPos] = ofChoice.table.numBits[ofState]!
            readValues[readPos++] = ofUpdates[i]!
        }
    }
    const bitstream: Uint8Array = encodeReverseBitstream(readCounts, readValues, reverseBitWriter)
    const tableHeaderSize: number = llChoice.tableHeader.length + ofChoice.tableHeader.length + mlChoice.tableHeader.length
    const out: Uint8Array = new Uint8Array(numSequencesBytes.length + 1 + tableHeaderSize + bitstream.length)
    out.set(numSequencesBytes, 0)
    const modeByte: number = (llChoice.mode << 6) | (ofChoice.mode << 4) | (mlChoice.mode << 2)
    out[numSequencesBytes.length] = modeByte & 0xFF
    let pos: number = numSequencesBytes.length + 1
    out.set(llChoice.tableHeader, pos)
    pos += llChoice.tableHeader.length
    out.set(ofChoice.tableHeader, pos)
    pos += ofChoice.tableHeader.length
    out.set(mlChoice.tableHeader, pos)
    pos += mlChoice.tableHeader.length
    out.set(bitstream, pos)
    return {
        section: out,
        tables: {
            llTable: llChoice.table,
            llTableLog: llChoice.tableLog,
            ofTable: ofChoice.table,
            ofTableLog: ofChoice.tableLog,
            mlTable: mlChoice.table,
            mlTableLog: mlChoice.tableLog
        }
    }
}

/**
 * The content of a Compressed_Block: its literals section and its sequences section. The tables used are recorded in
 * the context, for the repeat modes of the next block.
 * @param literals
 * @param sequences
 * @param context
 */
export function buildCompressedBlockPayload(literals: Uint8Array, sequences: Sequence[], context?: SequenceEntropyContext): Uint8Array | null {
    const reverseBitWriter: ReverseBitWriter = new ReverseBitWriter()
    const literalsContext: LiteralEntropyContext = {prevTable: context?.prevLiteralsTable ?? null}
    const encodedLiterals: EncodedLiteralsSection | null = encodeLiteralsSection(literals, literalsContext, reverseBitWriter)
    if (!encodedLiterals) return null
    const literalsSection: Uint8Array = encodedLiterals.section
    const seqSection: { section: Uint8Array, tables: SequenceTablesState } | null = buildSequenceSection(sequences, context, reverseBitWriter)
    if (!seqSection) return null
    const out: Uint8Array = new Uint8Array(literalsSection.length + seqSection.section.length)
    out.set(literalsSection, 0)
    out.set(seqSection.section, literalsSection.length)
    if (context) {
        context.prevTables = seqSection.tables
        context.prevLiteralsTable = encodedLiterals.table
    }
    return out
}

/**
 * A Compressed_Block of a content
 * @param payload
 * @param last
 */
export function writeCompressedBlock(payload: Uint8Array, last: boolean): Uint8Array {
    const blockHeader: number = (last ? 1 : 0) | (2 << 1) | (payload.length << 3)
    const out: Uint8Array = new Uint8Array(3 + payload.length)
    out[0] = blockHeader & 0xFF
    out[1] = (blockHeader >> 8) & 0xFF
    out[2] = (blockHeader >> 16) & 0xFF
    out.set(payload, 3)
    return out
}
