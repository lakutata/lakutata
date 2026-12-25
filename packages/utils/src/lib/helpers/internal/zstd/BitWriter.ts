/**
 * Derived from src/bitstream/bitWriter.ts and src/bitstream/reverseBitWriter.ts of zstdify 05b6263 (MIT, see
 * THIRD_PARTY_NOTICES.md): the forward bit writer of the headers and the writer of the backward bitstreams (the
 * Huffman and FSE streams), unchanged but the reset() of the forward writer, which nothing uses
 */

/**
 * A little-endian bit writer: the bits are written from the least significant one of each byte
 */
export class BitWriter {

    #chunks: number[] = []

    #currentByte: number = 0

    //The bits written in the current byte, 0 to 7
    #bitOffset: number = 0

    /**
     * Write n bits (1 to 32), the least significant first
     * @param n
     * @param bits
     */
    public writeBits(n: number, bits: number): void {
        if (n < 1 || n > 32) throw new RangeError(`BitWriter.writeBits: n must be 1-32, got ${n}`)
        const mask: number = n === 32 ? 0xFFFFFFFF : (1 << n) - 1
        let value: number = (bits >>> 0) & mask
        let bitsLeft: number = n
        while (bitsLeft > 0) {
            const spaceInByte: number = 8 - this.#bitOffset
            const take: number = Math.min(bitsLeft, spaceInByte)
            const maskTake: number = (1 << take) - 1
            this.#currentByte |= (value & maskTake) << this.#bitOffset
            this.#bitOffset += take
            bitsLeft -= take
            value >>= take
            if (this.#bitOffset >= 8) {
                this.#chunks.push(this.#currentByte & 0xFF)
                this.#currentByte = 0
                this.#bitOffset = 0
            }
        }
    }

    /**
     * The bytes written, the last one completed with zero bits
     */
    public flush(): Uint8Array {
        const result: number[] = [...this.#chunks]
        if (this.#bitOffset > 0) result.push(this.#currentByte & 0xFF)
        return new Uint8Array(result)
    }
}

/**
 * A bit writer of the backward zstd bitstreams, the least significant bit first: the symbols are written in the
 * reverse of the order they are decoded in
 */
export class ReverseBitWriter {

    #buffer: Uint8Array = new Uint8Array(0)

    #outputSize: number = 0

    #writePos: number = 0

    #bitContainer: number = 0

    #bitCount: number = 0

    /**
     * Start a stream of a number of bits
     * @param bitLength
     */
    public reset(bitLength: number): void {
        this.#outputSize = (bitLength + 7) >>> 3
        if (this.#buffer.length < this.#outputSize) this.#buffer = new Uint8Array(this.#outputSize)
        this.#buffer.fill(0, 0, this.#outputSize)
        this.#writePos = 0
        this.#bitContainer = 0
        this.#bitCount = 0
    }

    /**
     * Write n bits
     * @param n
     * @param bits
     */
    public writeBits(n: number, bits: number): void {
        let remaining: number = n
        let value: number = bits >>> 0
        while (remaining > 0) {
            //The shifts stay within 31 bits, for the bitwise operators of JavaScript
            const take: number = remaining > 24 ? 24 : remaining
            const partMask: number = ((1 << take) - 1) >>> 0
            const part: number = value & partMask
            this.#bitContainer |= part << this.#bitCount
            this.#bitCount += take
            value >>>= take
            remaining -= take
            while (this.#bitCount >= 8) {
                this.#buffer[this.#writePos++] = this.#bitContainer & 0xFF
                this.#bitContainer >>>= 8
                this.#bitCount -= 8
            }
        }
    }

    /**
     * The bytes of the stream
     */
    public finish(): Uint8Array {
        if (this.#bitCount > 0 && this.#writePos < this.#outputSize) {
            this.#buffer[this.#writePos++] = this.#bitContainer & 0xFF
            this.#bitContainer = 0
            this.#bitCount = 0
        }
        return this.#buffer.slice(0, this.#outputSize)
    }
}

/**
 * Encode a backward bitstream: the values with their numbers of bits, in the order they are decoded in, then the end
 * marker bit
 * @param bitCounts
 * @param bitValues
 * @param writer
 */
export function encodeReverseBitstream(bitCounts: ArrayLike<number>, bitValues: ArrayLike<number>, writer: ReverseBitWriter = new ReverseBitWriter()): Uint8Array {
    //The end marker bit
    let bitLength: number = 1
    for (let i: number = 0; i < bitCounts.length; i++) {
        const n: number = bitCounts[i] ?? 0
        if (n > 0) bitLength += n
    }
    writer.reset(bitLength)
    for (let i: number = bitCounts.length - 1; i >= 0; i--) {
        const n: number = bitCounts[i] ?? 0
        if (n > 0) writer.writeBits(n, bitValues[i] ?? 0)
    }
    writer.writeBits(1, 1)
    return writer.finish()
}
