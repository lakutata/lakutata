/**
 * Derived from src/entropy/fse.ts and src/entropy/predefined.ts of zstdify 05b6263 (MIT, see THIRD_PARTY_NOTICES.md):
 * the FSE tables of the encoder (the decoding tables it walks to choose the states, the normalized counts and their
 * headers) and the predefined distributions of RFC 8878. Changed: the decoding of a symbol (decodeFSESymbol, a part of
 * the decoder of zstdify) is dropped, the errors are Error instead of ZstdError, and writeNCount counts the 16 bits of
 * a run of 24 zero counts before flushing them (marked lakutata:)
 */

/**
 * A decoding table of FSE: by state, its symbol, its number of bits and its baseline
 */
export interface FSEDecodeTable {
    symbol: Uint16Array
    numBits: Uint8Array
    baseline: Int32Array
    tableLog: number
    length: number
}

/**
 * The predefined distributions of RFC 8878 (Predefined_Mode) and their accuracy logs
 */
export const LITERALS_LENGTH_DEFAULT_DISTRIBUTION: readonly number[] = [
    4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1
]

export const MATCH_LENGTH_DEFAULT_DISTRIBUTION: readonly number[] = [
    1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1
]

export const OFFSET_CODE_DEFAULT_DISTRIBUTION: readonly number[] = [
    1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1
]

export const LITERALS_LENGTH_TABLE_LOG: number = 6

export const MATCH_LENGTH_TABLE_LOG: number = 6

export const OFFSET_CODE_TABLE_LOG: number = 5

const FSE_MIN_TABLELOG: number = 5

/**
 * The step of the spread of the symbols in a table
 * @param tableSize
 */
function tableStep(tableSize: number): number {
    return (tableSize >> 1) + (tableSize >> 3) + 3
}

/**
 * Build the decoding table of normalized counts (-1 for a probability lower than 1, a full reset of the state), as
 * FSE_buildDTable of zstd
 * @param normalizedCounter
 * @param tableLog
 */
export function buildFSEDecodeTable(normalizedCounter: readonly number[], tableLog: number): FSEDecodeTable {
    if (!normalizedCounter || normalizedCounter.length === 0) throw new Error('FSE: invalid normalized counter')
    if (!Number.isInteger(tableLog) || tableLog < 1 || tableLog > 15) throw new Error('FSE: invalid tableLog')
    if (normalizedCounter.length > 0xFFFF + 1) throw new Error('FSE: symbol value out of range')
    const tableSize: number = 1 << tableLog
    let totalProbability: number = 0
    for (let s: number = 0; s < normalizedCounter.length; s++) {
        const n: number = normalizedCounter[s]
        if (!Number.isInteger(n) || n === undefined || n < -1) throw new Error('FSE: invalid normalized count')
        totalProbability += n < 0 ? 1 : n
        if (totalProbability > tableSize) throw new Error('FSE: invalid normalized sum')
    }
    if (totalProbability !== tableSize) throw new Error('FSE: invalid normalized sum')
    const tableSymbol: number[] = new Array(tableSize)
    const maxSymbolValue: number = normalizedCounter.length - 1
    const symbolNext: number[] = new Array(maxSymbolValue + 1)
    let highThreshold: number = tableSize - 1
    for (let s: number = 0; s <= maxSymbolValue; s++) {
        const n: number = normalizedCounter[s] ?? 0
        if (n === -1) {
            tableSymbol[highThreshold] = s
            highThreshold--
            symbolNext[s] = 1
        } else {
            symbolNext[s] = n
        }
    }
    const step: number = tableStep(tableSize)
    const tableMask: number = tableSize - 1
    let position: number = 0
    for (let s: number = 0; s <= maxSymbolValue; s++) {
        const n: number = normalizedCounter[s] ?? 0
        if (n <= 0) continue
        for (let i: number = 0; i < n; i++) {
            tableSymbol[position] = s
            do {
                position = (position + step) & tableMask
            } while (position > highThreshold)
        }
    }
    const symbolByState: Uint16Array = new Uint16Array(tableSize)
    const numBitsByState: Uint8Array = new Uint8Array(tableSize)
    const baselineByState: Int32Array = new Int32Array(tableSize)
    for (let u: number = 0; u < tableSize; u++) {
        const symbol: number | undefined = tableSymbol[u]
        if (symbol === undefined) throw new Error('FSE invalid decode table')
        const nextState: number | undefined = symbolNext[symbol]
        if (nextState === undefined) throw new Error('FSE invalid symbol')
        symbolNext[symbol] = nextState + 1
        const nbBits: number = tableLog - 31 + Math.clz32(nextState)
        const baseline: number = (nextState << nbBits) - tableSize
        symbolByState[u] = symbol
        numBitsByState[u] = nbBits
        baselineByState[u] = baseline
    }
    return {
        symbol: symbolByState,
        numBits: numBitsByState,
        baseline: baselineByState,
        tableLog: tableLog,
        length: tableSize
    }
}

/**
 * A little-endian 32-bit value, the bytes out of the data read as 0
 * @param data
 * @param offset
 */
function readU32LESafe(data: Uint8Array, offset: number): number {
    return (data[offset]! | (data[offset + 1]! << 8) | (data[offset + 2]! << 16) | (data[offset + 3]! << 24)) >>> 0
}

/**
 * The index of the highest bit set
 * @param v
 */
function highbit32(v: number): number {
    return 31 - Math.clz32(v >>> 0)
}

/**
 * The number of trailing zero bits
 * @param v
 */
function ctz32(v: number): number {
    const x: number = v >>> 0
    if (x === 0) return 32
    return 31 - Math.clz32((x & -x) >>> 0)
}

/**
 * Read the normalized counts of a table header (FSE_readNCount of zstd): the bitstream is read forward,
 * little-endian. The encoder reads its own headers back, so the table it encodes with is the one decoders build.
 * @param data
 * @param offset
 * @param maxSymbolValue
 * @param maxTableLog
 */
export function readNCount(data: Uint8Array, offset: number, maxSymbolValue: number, maxTableLog: number): { normalizedCounter: number[], tableLog: number, maxSymbolValue: number, bytesRead: number } {
    const remainingInput: number = data.length - offset
    if (remainingInput <= 0) throw new Error('FSE readNCount: truncated input')
    const parseBody = (buf: Uint8Array, hbSize: number): { normalizedCounter: number[], tableLog: number, maxSymbolValue: number, bytesRead: number } => {
        const normalizedCounter: number[] = new Array<number>(maxSymbolValue + 1).fill(0)
        let ip: number = 0
        const iend: number = hbSize
        const maxSV1: number = maxSymbolValue + 1
        let previous0: boolean = false
        let charnum: number = 0
        let bitStream: number = readU32LESafe(buf, ip)
        let nbBits: number = (bitStream & 0x0F) + 5
        if (nbBits > maxTableLog) throw new Error('FSE readNCount: tableLog too large')
        const tableLog: number = nbBits
        bitStream >>>= 4
        let bitCount: number = 4
        let remaining: number = (1 << nbBits) + 1
        let threshold: number = 1 << nbBits
        nbBits += 1
        const reload = (): void => {
            if (ip <= iend - 7 || ip + (bitCount >> 3) <= iend - 4) {
                ip += bitCount >> 3
                bitCount &= 7
            } else {
                bitCount -= 8 * (iend - 4 - ip)
                bitCount &= 31
                ip = iend - 4
            }
            bitStream = readU32LESafe(buf, ip) >>> bitCount
        }
        while (true) {
            if (previous0) {
                let repeats: number = ctz32((~bitStream | 0x80000000) >>> 0) >> 1
                while (repeats >= 12) {
                    charnum += 3 * 12
                    if (ip <= iend - 7) {
                        ip += 3
                    } else {
                        bitCount -= 8 * (iend - 7 - ip)
                        bitCount &= 31
                        ip = iend - 4
                    }
                    bitStream = readU32LESafe(buf, ip) >>> bitCount
                    repeats = ctz32((~bitStream | 0x80000000) >>> 0) >> 1
                }
                charnum += 3 * repeats
                bitStream >>>= 2 * repeats
                bitCount += 2 * repeats
                const lastRepeat: number = bitStream & 3
                if (lastRepeat >= 3) throw new Error('FSE readNCount: invalid zero repeat')
                charnum += lastRepeat
                bitCount += 2
                if (charnum >= maxSV1) break
                reload()
            }
            const max: number = 2 * threshold - 1 - remaining
            let count: number
            if ((bitStream & (threshold - 1)) < max) {
                count = bitStream & (threshold - 1)
                bitCount += nbBits - 1
            } else {
                count = bitStream & (2 * threshold - 1)
                if (count >= threshold) count -= max
                bitCount += nbBits
            }
            count -= 1
            if (count >= 0) {
                remaining -= count
            } else {
                remaining += count
            }
            normalizedCounter[charnum] = count
            charnum += 1
            previous0 = count === 0
            if (remaining < threshold) {
                if (remaining <= 1) break
                nbBits = highbit32(remaining) + 1
                threshold = 1 << (nbBits - 1)
            }
            if (charnum >= maxSV1) break
            reload()
        }
        if (remaining !== 1) throw new Error('FSE readNCount: invalid probability sum')
        if (charnum > maxSV1 || bitCount > 32) throw new Error('FSE readNCount: corrupted header')
        ip += (bitCount + 7) >> 3
        const outMaxSymbol: number = charnum - 1
        for (let i: number = charnum; i <= maxSymbolValue; i++) normalizedCounter[i] = 0
        return {normalizedCounter: normalizedCounter, tableLog: tableLog, maxSymbolValue: outMaxSymbol, bytesRead: ip}
    }
    if (remainingInput < 8) {
        const scratch: Uint8Array = new Uint8Array(8)
        scratch.set(data.subarray(offset))
        const parsed: { normalizedCounter: number[], tableLog: number, maxSymbolValue: number, bytesRead: number } = parseBody(scratch, 8)
        if (parsed.bytesRead > remainingInput) throw new Error('FSE readNCount: truncated input')
        return parsed
    }
    return parseBody(data.subarray(offset), remainingInput)
}

/**
 * The normalized counts of a histogram for a table of an accuracy log
 * @param counts
 * @param tableLog
 */
export function normalizeCountsForTable(counts: readonly number[], tableLog: number): { normalizedCounter: number[], maxSymbolValue: number } {
    const tableSize: number = 1 << tableLog
    if (tableSize <= 0) throw new Error('FSE normalize: invalid tableLog')
    const maxSymbolValue: number = counts.length - 1
    if (maxSymbolValue < 0) throw new Error('FSE normalize: empty counts')
    const normalizedCounter: number[] = new Array<number>(counts.length).fill(0)
    let total: number = 0
    let nonZero: number = 0
    for (let s: number = 0; s < counts.length; s++) {
        const c: number = counts[s] ?? 0
        if (c > 0) {
            total += c
            nonZero++
        }
    }
    if (total <= 0 || nonZero === 0) throw new Error('FSE normalize: empty distribution')
    if (nonZero > tableSize) throw new Error('FSE normalize: table too small for distribution')
    const remainders: number[] = new Array<number>(counts.length).fill(0)
    let assigned: number = 0
    for (let s: number = 0; s < counts.length; s++) {
        const c: number = counts[s] ?? 0
        if (c <= 0) continue
        const scaled: number = (c * tableSize) / total
        let value: number = Math.floor(scaled)
        if (value < 1) value = 1
        normalizedCounter[s] = value
        remainders[s] = scaled - Math.floor(scaled)
        assigned += value
    }
    while (assigned > tableSize) {
        let bestSymbol: number = -1
        let bestCount: number = 0
        for (let s: number = 0; s < normalizedCounter.length; s++) {
            const n: number = normalizedCounter[s] ?? 0
            if (n > 1 && n > bestCount) {
                bestCount = n
                bestSymbol = s
            }
        }
        if (bestSymbol < 0) throw new Error('FSE normalize: failed to reduce distribution')
        normalizedCounter[bestSymbol] = (normalizedCounter[bestSymbol] ?? 1) - 1
        assigned--
    }
    while (assigned < tableSize) {
        let bestSymbol: number = -1
        let bestRemainder: number = -1
        let bestCount: number = -1
        for (let s: number = 0; s < normalizedCounter.length; s++) {
            const n: number = normalizedCounter[s] ?? 0
            if (n <= 0) continue
            const rem: number = remainders[s] ?? 0
            if (rem > bestRemainder || (rem === bestRemainder && n > bestCount)) {
                bestRemainder = rem
                bestCount = n
                bestSymbol = s
            }
        }
        if (bestSymbol < 0) throw new Error('FSE normalize: failed to complete distribution')
        normalizedCounter[bestSymbol] = (normalizedCounter[bestSymbol] ?? 0) + 1
        assigned++
    }
    return {normalizedCounter: normalizedCounter, maxSymbolValue: maxSymbolValue}
}

/**
 * Write the header of normalized counts (FSE_writeNCount of zstd)
 * @param normalizedCounter
 * @param maxSymbolValue
 * @param tableLog
 */
export function writeNCount(normalizedCounter: readonly number[], maxSymbolValue: number, tableLog: number): Uint8Array {
    if (tableLog < FSE_MIN_TABLELOG) throw new Error('FSE writeNCount: tableLog too small')
    if (maxSymbolValue < 0 || maxSymbolValue >= normalizedCounter.length) throw new Error('FSE writeNCount: invalid max symbol')
    const tableSize: number = 1 << tableLog
    const out: number[] = []
    let bitStream: number = 0
    let bitCount: number = 0
    let nbBits: number = tableLog + 1
    let remaining: number = tableSize + 1
    let threshold: number = tableSize
    let symbol: number = 0
    const alphabetSize: number = maxSymbolValue + 1
    let previousIs0: boolean = false
    const flush16 = (): void => {
        out.push(bitStream & 0xFF, (bitStream >>> 8) & 0xFF)
        bitStream >>>= 16
        bitCount -= 16
    }
    bitStream = (bitStream + ((tableLog - FSE_MIN_TABLELOG) << bitCount)) >>> 0
    bitCount += 4
    while (symbol < alphabetSize && remaining > 1) {
        if (previousIs0) {
            let start: number = symbol
            while (symbol < alphabetSize && (normalizedCounter[symbol] ?? 0) === 0) symbol++
            if (symbol === alphabetSize) break
            while (symbol >= start + 24) {
                start += 24
                bitStream = (bitStream + ((0xFFFF << bitCount) >>> 0)) >>> 0
                //lakutata: 16 bits written, then 16 bits flushed (bitCount unchanged, as in zstd's FSE_writeNCount_generic)
                bitCount += 16
                flush16()
            }
            while (symbol >= start + 3) {
                start += 3
                bitStream = (bitStream + ((3 << bitCount) >>> 0)) >>> 0
                bitCount += 2
            }
            bitStream = (bitStream + ((symbol - start) << bitCount)) >>> 0
            bitCount += 2
            while (bitCount > 16) flush16()
        }
        let count: number = normalizedCounter[symbol] ?? 0
        symbol++
        const max: number = 2 * threshold - 1 - remaining
        remaining -= count < 0 ? -count : count
        count += 1
        if (count >= threshold) count += max
        bitStream = (bitStream + (((count >>> 0) << bitCount) >>> 0)) >>> 0
        bitCount += nbBits
        if (count < max) bitCount -= 1
        previousIs0 = count === 1
        if (remaining < 1) throw new Error('FSE writeNCount: invalid normalized distribution')
        while (remaining < threshold) {
            nbBits--
            threshold >>= 1
        }
        while (bitCount > 16) flush16()
    }
    if (remaining !== 1) throw new Error('FSE writeNCount: invalid normalized sum')
    out.push(bitStream & 0xFF, (bitStream >>> 8) & 0xFF)
    const finalSize: number = out.length - (2 - ((bitCount + 7) >> 3))
    return new Uint8Array(out.slice(0, finalSize))
}
