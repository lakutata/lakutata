/**
 * Derived from src/encode/sequencePlanner.ts and src/encode/fastMatcher.ts of zstdify 05b6263 (MIT, see
 * THIRD_PARTY_NOTICES.md): the match finder of the fast strategy (levels 2 and 3 of zstdify), a hash chain of 3-byte
 * prefixes over the block and the 128 KiB before it. Changed: the options of the fast matcher are constants (chain
 * limit 8, the repeat offsets scored 48/24/12) and the code of the lazy and optimal matchers (the lazy depth and the
 * search window over the next positions) is dropped; the Sequence type of the decoder of zstdify is declared here
 */

/**
 * A sequence: the literals before the match, the Offset_Value of the match (its offset + 3: no repeat offset code is
 * written) and its length
 */
export interface Sequence {
    literalsLength: number
    offset: number
    matchLength: number
}

/**
 * The sequences of a block, its literals and the repeat offsets after it
 */
export interface GreedyEncodeResult {
    literals: Uint8Array
    sequences: Sequence[]
    trailingLiterals: number
    finalRepOffsets: [number, number, number]
}

/**
 * The hash chain of the history kept from a block to the next one
 */
export interface SequencePlannerState {
    historyBytes: Uint8Array
    historyChainPrev: Int32Array
    historyHeads: Int32Array
}

export interface FastMatcherOptions {
    history?: Uint8Array
    repOffsets?: [number, number, number]
    plannerState?: SequencePlannerState
}

interface MatchCandidate {
    pos: number
    offset: number
    length: number
    score: number
}

interface ParseState {
    input: Uint8Array
    chainPrev: Int32Array
    repOffsets: [number, number, number]
}

const WINDOW_SIZE: number = 128 * 1024

const MIN_MATCH: number = 3

const HASH_BITS: number = 16

const HASH_SIZE: number = 1 << HASH_BITS

//lakutata: the options of the fast matcher of zstdify (buildFastMatcherSequences), as constants
const CHAIN_LIMIT: number = 8

const REP_SCORE_BONUS: [number, number, number] = [48, 24, 12]

/**
 * A state without history
 */
export function createSequencePlannerState(): SequencePlannerState {
    const historyHeads: Int32Array = new Int32Array(HASH_SIZE)
    historyHeads.fill(-1)
    return {
        historyBytes: new Uint8Array(0),
        historyChainPrev: new Int32Array(0),
        historyHeads: historyHeads
    }
}

/**
 * The hash of the 3 bytes at a position
 * @param data
 * @param pos
 */
function hash3(data: Uint8Array, pos: number): number {
    const a: number = data[pos]!
    const b: number = data[pos + 1]!
    const c: number = data[pos + 2]!
    return ((a * 2654435761 + b * 2246822519 + c * 3266489917) >>> 0) >>> (32 - HASH_BITS)
}

/**
 * Whether two byte arrays are equal
 * @param a
 * @param b
 */
function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false
    for (let i: number = 0; i < a.length; i++) {
        if ((a[i] ?? 0) !== (b[i] ?? 0)) return false
    }
    return true
}

/**
 * The previous position of each position with the same hash, the chain of the history reused when it is unchanged
 * @param data
 * @param historyLength
 * @param plannerState
 */
function buildChainPrev(data: Uint8Array, historyLength: number, plannerState?: SequencePlannerState): Int32Array {
    const heads: Int32Array = new Int32Array(HASH_SIZE)
    heads.fill(-1)
    const chainPrev: Int32Array = new Int32Array(data.length)
    chainPrev.fill(-1)
    let startPos: number = 0
    if (
        plannerState &&
        historyLength > 0 &&
        plannerState.historyBytes.length === historyLength &&
        plannerState.historyChainPrev.length === historyLength &&
        bytesEqual(data.subarray(0, historyLength), plannerState.historyBytes)
    ) {
        chainPrev.set(plannerState.historyChainPrev, 0)
        heads.set(plannerState.historyHeads)
        startPos = historyLength
    }
    for (let pos: number = startPos; pos + MIN_MATCH <= data.length; pos++) {
        const h: number = hash3(data, pos)
        const prev: number = heads[h]!
        chainPrev[pos] = prev
        heads[h] = pos
    }
    return chainPrev
}

/**
 * Keep the last 128 KiB of the history and of the block, with their chain, for the next block
 * @param plannerState
 * @param combined
 * @param chainPrev
 */
function updatePlannerState(plannerState: SequencePlannerState | undefined, combined: Uint8Array, chainPrev: Int32Array): void {
    if (!plannerState) return
    const historyStart: number = Math.max(0, combined.length - WINDOW_SIZE)
    const historyLength: number = combined.length - historyStart
    const historyBytes: Uint8Array = new Uint8Array(historyLength)
    historyBytes.set(combined.subarray(historyStart), 0)
    const historyChainPrev: Int32Array = new Int32Array(historyLength)
    for (let pos: number = 0; pos < historyLength; pos++) {
        const globalPos: number = historyStart + pos
        const prev: number = chainPrev[globalPos] ?? -1
        historyChainPrev[pos] = prev >= historyStart ? prev - historyStart : -1
    }
    const historyHeads: Int32Array = new Int32Array(HASH_SIZE)
    historyHeads.fill(-1)
    for (let pos: number = 0; pos + MIN_MATCH <= historyLength; pos++) {
        const h: number = hash3(historyBytes, pos)
        historyHeads[h] = pos
    }
    plannerState.historyBytes = historyBytes
    plannerState.historyChainPrev = historyChainPrev
    plannerState.historyHeads = historyHeads
}

/**
 * The length of the match of two positions
 * @param data
 * @param pos
 * @param candidate
 * @param maxLength
 */
function longestMatch(data: Uint8Array, pos: number, candidate: number, maxLength: number): number {
    let len: number = 0
    while (len + 8 <= maxLength) {
        if (
            data[pos + len] !== data[candidate + len] ||
            data[pos + len + 1] !== data[candidate + len + 1] ||
            data[pos + len + 2] !== data[candidate + len + 2] ||
            data[pos + len + 3] !== data[candidate + len + 3] ||
            data[pos + len + 4] !== data[candidate + len + 4] ||
            data[pos + len + 5] !== data[candidate + len + 5] ||
            data[pos + len + 6] !== data[candidate + len + 6] ||
            data[pos + len + 7] !== data[candidate + len + 7]
        ) {
            break
        }
        len += 8
    }
    while (len < maxLength && data[pos + len] === data[candidate + len]) len++
    return len
}

/**
 * The score of a match: its length, with a bonus for a repeat offset
 * @param length
 * @param offset
 * @param repOffsets
 */
function scoreMatch(length: number, offset: number, repOffsets: [number, number, number]): number {
    let score: number = length * 16
    if (offset === repOffsets[0]) {
        score += REP_SCORE_BONUS[0]
    } else if (offset === repOffsets[1]) {
        score += REP_SCORE_BONUS[1]
    } else if (offset === repOffsets[2]) {
        score += REP_SCORE_BONUS[2]
    }
    return score
}

/**
 * The best match at a position, along its hash chain within the window
 * @param parse
 * @param pos
 * @param repOffsets
 */
function findBestMatchAt(parse: ParseState, pos: number, repOffsets: [number, number, number]): MatchCandidate | null {
    const data: Uint8Array = parse.input
    if (pos + MIN_MATCH > data.length) return null
    let candidate: number = parse.chainPrev[pos] ?? -1
    if (candidate < 0) return null
    const minCandidate: number = Math.max(0, pos - WINDOW_SIZE)
    const maxLength: number = data.length - pos
    let depth: number = 0
    let best: MatchCandidate | null = null
    while (candidate >= minCandidate && depth < CHAIN_LIMIT) {
        const offset: number = pos - candidate
        if (
            offset > 0 &&
            data[pos] === data[candidate] &&
            data[pos + 1] === data[candidate + 1] &&
            data[pos + 2] === data[candidate + 2]
        ) {
            const length: number = longestMatch(data, pos, candidate, maxLength)
            if (length >= MIN_MATCH) {
                const score: number = scoreMatch(length, offset, repOffsets)
                if (!best || score > best.score || (score === best.score && length > best.length)) {
                    best = {pos: pos, offset: offset, length: length, score: score}
                    if (length >= maxLength) break
                }
            }
        }
        candidate = parse.chainPrev[candidate] ?? -1
        depth++
    }
    return best
}

/**
 * The repeat offsets after a sequence of an Offset_Value
 * @param repOffsets
 * @param offsetValue
 * @param literalsLength
 */
function applyRepOffsetUpdate(repOffsets: [number, number, number], offsetValue: number, literalsLength: number): [number, number, number] {
    const next: [number, number, number] = [repOffsets[0], repOffsets[1], repOffsets[2]]
    const ll0: boolean = literalsLength === 0
    const isNonRepeat: boolean = offsetValue > 3 || (offsetValue === 3 && ll0)
    if (isNonRepeat) {
        const actualOffset: number = offsetValue === 3 ? next[0] - 1 : offsetValue - 3
        next[2] = next[1]
        next[1] = next[0]
        next[0] = actualOffset
        return next
    }
    let repeatIndex: 0 | 1 | 2
    if (ll0) {
        repeatIndex = offsetValue === 1 ? 1 : 2
    } else {
        repeatIndex = (offsetValue - 1) as 0 | 1 | 2
    }
    if (repeatIndex === 1) {
        next[1] = next[0]
        next[0] = repOffsets[1]
    } else if (repeatIndex === 2) {
        next[2] = next[1]
        next[1] = next[0]
        next[0] = repOffsets[2]
    }
    return next
}

/**
 * The Offset_Value of an offset: always the offset + 3 (a new offset, for interoperability), the repeat offsets only
 * score the matches
 * @param offset
 * @param literalsLength
 * @param repOffsets
 */
function toOffsetValue(offset: number, literalsLength: number, repOffsets: [number, number, number]): { offsetValue: number, nextRepOffsets: [number, number, number] } {
    const offsetValue: number = offset + 3
    return {
        offsetValue: offsetValue,
        nextRepOffsets: applyRepOffsetUpdate(repOffsets, offsetValue, literalsLength)
    }
}

/**
 * Copy literals
 * @param dst
 * @param dstOffset
 * @param data
 * @param srcStart
 * @param srcEnd
 */
function copyLiterals(dst: Uint8Array, dstOffset: number, data: Uint8Array, srcStart: number, srcEnd: number): number {
    if (srcEnd <= srcStart) return dstOffset
    dst.set(data.subarray(srcStart, srcEnd), dstOffset)
    return dstOffset + (srcEnd - srcStart)
}

/**
 * The sequences and the literals of a block with the fast matcher: the best match at each position, greedily
 * @param input
 * @param options
 */
export function buildFastMatcherSequences(input: Uint8Array, options?: FastMatcherOptions): GreedyEncodeResult {
    if (input.length < MIN_MATCH) {
        return {
            literals: input.slice(),
            sequences: [],
            trailingLiterals: input.length,
            finalRepOffsets: options?.repOffsets ?? [1, 4, 8]
        }
    }
    const history: Uint8Array = options?.history && options.history.length > 0 ? options.history.subarray(Math.max(0, options.history.length - WINDOW_SIZE)) : new Uint8Array(0)
    const historyLength: number = history.length
    const combined: Uint8Array = new Uint8Array(historyLength + input.length)
    if (historyLength > 0) combined.set(history, 0)
    combined.set(input, historyLength)
    const parse: ParseState = {
        input: combined,
        chainPrev: buildChainPrev(combined, historyLength, options?.plannerState),
        repOffsets: options?.repOffsets ? [options.repOffsets[0], options.repOffsets[1], options.repOffsets[2]] : [1, 4, 8]
    }
    const sequences: Sequence[] = []
    const literals: Uint8Array = new Uint8Array(input.length)
    let literalOut: number = 0
    let anchor: number = historyLength
    let pos: number = historyLength
    while (pos + MIN_MATCH <= combined.length) {
        const best: MatchCandidate | null = findBestMatchAt(parse, pos, parse.repOffsets)
        if (!best || best.length < MIN_MATCH) {
            pos++
            continue
        }
        const matchPos: number = best.pos
        const literalsLength: number = matchPos - anchor
        literalOut = copyLiterals(literals, literalOut, combined, anchor, matchPos)
        const {offsetValue, nextRepOffsets} = toOffsetValue(best.offset, literalsLength, parse.repOffsets)
        sequences.push({
            literalsLength: literalsLength,
            offset: offsetValue,
            matchLength: best.length
        })
        parse.repOffsets = nextRepOffsets
        anchor = matchPos + best.length
        pos = anchor
    }
    const trailingLiterals: number = combined.length - anchor
    literalOut = copyLiterals(literals, literalOut, combined, anchor, combined.length)
    updatePlannerState(options?.plannerState, combined, parse.chainPrev)
    return {
        literals: literalOut < literals.length ? literals.subarray(0, literalOut) : literals,
        sequences: sequences,
        trailingLiterals: trailingLiterals,
        finalRepOffsets: [parse.repOffsets[0], parse.repOffsets[1], parse.repOffsets[2]]
    }
}
