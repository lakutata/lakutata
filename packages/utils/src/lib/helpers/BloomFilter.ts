import {type ChecksumInput} from './CRC32.js'
import {xxHash32} from './XXHash.js'

/**
 * The seed of the second hash of an element (the first one has the seed 0)
 */
const SECOND_SEED: number = 0x9E3779B9

/**
 * The most bits a filter holds (256 MiB)
 */
const MAX_BITS: number = 2 ** 31

/**
 * The bytes of a filter: `LKBF`, a version, the number of hashes, two reserved bytes, the number of bits, the capacity
 * and the error rate it was made for, then its bits
 */
const MAGIC: number[] = [0x4C, 0x4B, 0x42, 0x46]
const VERSION: number = 1
const HEADER_LENGTH: number = 24

/**
 * The options of a `BloomFilter`
 */
export interface BloomFilterOptions {
    /**
     * The number of distinct elements the filter is made for: past it, the false positive rate grows beyond the one
     * asked.
     */
    capacity: number
    /**
     * The probability that `has()` answers true for an element never added, once `capacity` elements are added (from 0
     * to 1, exclusive).
     * @default 0.01
     */
    errorRate?: number
}

/**
 * The bytes of an element: a string as UTF-8
 * @param element
 */
function bytesOf(element: ChecksumInput): Uint8Array {
    if (typeof element === 'string') return Buffer.from(element, 'utf8')
    if (element instanceof Uint8Array) return element
    throw new TypeError('The element of a filter must be a string or a Uint8Array (a Buffer)')
}

/**
 * The positions of an element in a filter: enhanced double hashing of two 32-bit xxHash values
 * @param element
 * @param bits
 * @param hashes
 * @param visit Called with each position.
 * @returns Whether every call returned true (stopping at the first false).
 */
function positions(element: ChecksumInput, bits: number, hashes: number, visit: (position: number) => boolean): boolean {
    const bytes: Uint8Array = bytesOf(element)
    const first: number = xxHash32(bytes, 0)
    const second: number = xxHash32(bytes, SECOND_SEED)
    for (let index: number = 0; index < hashes; index++) {
        if (!visit((first + index * second + (index * index * index - index) / 6) % bits)) return false
    }
    return true
}

/**
 * A Bloom filter: a compact set that answers whether an element may have been added. `has()` never answers false for
 * an element added; for an element never added, it answers true with the error rate the filter was made for (about
 * 9.6 bits per element at 1%, 14.4 at 0.1%, whatever the size of the elements). Elements cannot be removed: a
 * `CuckooFilter` can. Elements are strings (read as UTF-8) or bytes, hashed with xxHash32, so a filter written by
 * `toBytes()` reads the same on every runtime.
 * @example
 * ```typescript
 * import {BloomFilter} from 'lakutata/utils'
 *
 * const seen: BloomFilter = new BloomFilter({capacity: 100000, errorRate: 0.001})
 * seen.add('https://example.com/a')
 * console.log(seen.has('https://example.com/a'), seen.has('https://example.com/b'))
 * //true false (true for 0.1% of the URLs never added)
 * console.log(seen.bits, seen.hashes)
 * //1437759 10
 * ```
 */
export class BloomFilter {

    #bits: number
    #hashes: number
    #capacity: number
    #errorRate: number
    #array: Uint8Array

    /**
     * Make an empty filter sized for a number of elements and an error rate: `bits` = ⌈−n·ln p / (ln 2)²⌉, `hashes` =
     * round(bits / n · ln 2).
     * @param options `capacity` and `errorRate`.
     * @throws {RangeError} When the capacity is not an integer from 1 to 2^32 − 1, the error rate is not between 0 and 1,
     * or the filter would need more than 2^31 bits or more than 255 hashes.
     * @example
     * ```typescript
     * import {BloomFilter} from 'lakutata/utils'
     *
     * const filter: BloomFilter = new BloomFilter({capacity: 1000})
     * console.log(filter.bits, filter.hashes, filter.errorRate)
     * //9586 7 0.01
     * ```
     */
    constructor(options: BloomFilterOptions) {
        const capacity: number = options?.capacity
        const errorRate: number = options?.errorRate ?? 0.01
        if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 0xFFFFFFFF) throw new RangeError('The capacity of a BloomFilter must be an integer from 1 to 2^32 - 1')
        if (typeof errorRate !== 'number' || !(errorRate > 0 && errorRate < 1)) throw new RangeError('The error rate of a BloomFilter must be between 0 and 1')
        const bits: number = Math.max(8, Math.ceil(-capacity * Math.log(errorRate) / (Math.LN2 * Math.LN2)))
        if (bits > MAX_BITS) throw new RangeError(`A BloomFilter of this capacity and error rate needs ${bits} bits, more than ${MAX_BITS}`)
        const hashes: number = Math.max(1, Math.round(bits / capacity * Math.LN2))
        if (hashes > 255) throw new RangeError(`A BloomFilter of this error rate needs ${hashes} hashes, more than 255`)
        this.#bits = bits
        this.#hashes = hashes
        this.#capacity = capacity
        this.#errorRate = errorRate
        this.#array = new Uint8Array(Math.ceil(bits / 8))
    }

    /**
     * Read a filter written by `toBytes()`.
     * @param bytes The bytes.
     * @returns The filter, with the elements it held.
     * @throws {TypeError} When the bytes are not those of a `BloomFilter`.
     * @example
     * ```typescript
     * import {BloomFilter} from 'lakutata/utils'
     *
     * const filter: BloomFilter = new BloomFilter({capacity: 1000})
     * filter.add('a')
     * console.log(BloomFilter.fromBytes(filter.toBytes()).has('a'))
     * //true
     * ```
     */
    public static fromBytes(bytes: Uint8Array): BloomFilter {
        const invalid = (): TypeError => new TypeError('The bytes are not those of a BloomFilter')
        if (!(bytes instanceof Uint8Array) || bytes.length < HEADER_LENGTH || MAGIC.some((byte: number, index: number): boolean => bytes[index] !== byte)) throw invalid()
        const view: DataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const hashes: number = bytes[5]
        const bits: number = view.getUint32(8, true)
        const capacity: number = view.getUint32(12, true)
        const errorRate: number = view.getFloat64(16, true)
        if (bytes[4] !== VERSION || hashes < 1 || bits < 8 || bits > MAX_BITS || capacity < 1 || !(errorRate > 0 && errorRate < 1) || bytes.length !== HEADER_LENGTH + Math.ceil(bits / 8)) throw invalid()
        //The filter as it was written: its bits and hashes are those of its bytes, not computed again
        const filter: BloomFilter = new BloomFilter({capacity: 1})
        filter.#bits = bits
        filter.#hashes = hashes
        filter.#capacity = capacity
        filter.#errorRate = errorRate
        filter.#array = bytes.slice(HEADER_LENGTH)
        return filter
    }

    /**
     * The number of distinct elements the filter was made for.
     */
    public get capacity(): number {
        return this.#capacity
    }

    /**
     * The false positive rate the filter was made for, reached at `capacity` elements.
     */
    public get errorRate(): number {
        return this.#errorRate
    }

    /**
     * The number of bits of the filter.
     */
    public get bits(): number {
        return this.#bits
    }

    /**
     * The number of positions an element sets and checks.
     */
    public get hashes(): number {
        return this.#hashes
    }

    /**
     * An estimate of the number of distinct elements added (−bits / hashes · ln(1 − set bits / bits)), rounded; it
     * cannot be exact, since elements share bits.
     */
    public get count(): number {
        let set: number = 0
        for (const byte of this.#array) {
            let value: number = byte
            while (value) {
                value &= value - 1
                set++
            }
        }
        if (!set) return 0
        if (set >= this.#bits) return Infinity
        return Math.round(-this.#bits / this.#hashes * Math.log(1 - set / this.#bits))
    }

    /**
     * Add an element.
     * @param element A string (read as UTF-8) or bytes.
     * @returns The filter.
     * @throws {TypeError} When the element is neither a string nor a `Uint8Array`.
     * @example
     * ```typescript
     * import {BloomFilter} from 'lakutata/utils'
     *
     * const filter: BloomFilter = new BloomFilter({capacity: 1000}).add('a').add(Buffer.from('b'))
     * console.log(filter.has('b'))
     * //true
     * ```
     */
    public add(element: ChecksumInput): this {
        positions(element, this.#bits, this.#hashes, (position: number): boolean => {
            this.#array[position >>> 3] |= 1 << (position & 7)
            return true
        })
        return this
    }

    /**
     * Whether an element may have been added: false means never added; true means added, or (at the error rate) never
     * added.
     * @param element A string (read as UTF-8) or bytes.
     * @returns Whether the element may have been added.
     * @throws {TypeError} When the element is neither a string nor a `Uint8Array`.
     * @example
     * ```typescript
     * import {BloomFilter} from 'lakutata/utils'
     *
     * const filter: BloomFilter = new BloomFilter({capacity: 1000}).add('a')
     * console.log(filter.has('a'), filter.has('z'))
     * //true false
     * ```
     */
    public has(element: ChecksumInput): boolean {
        return positions(element, this.#bits, this.#hashes, (position: number): boolean => (this.#array[position >>> 3] & (1 << (position & 7))) !== 0)
    }

    /**
     * Add the elements of another filter made with the same capacity and error rate (the same bits and hashes): the
     * filter then answers for the elements of both.
     * @param other The other filter.
     * @returns The filter.
     * @throws {RangeError} When the other filter has other bits or hashes.
     * @example
     * ```typescript
     * import {BloomFilter} from 'lakutata/utils'
     *
     * const a: BloomFilter = new BloomFilter({capacity: 1000}).add('a')
     * const b: BloomFilter = new BloomFilter({capacity: 1000}).add('b')
     * console.log(a.union(b).has('b'))
     * //true
     * ```
     */
    public union(other: BloomFilter): this {
        if (!(other instanceof BloomFilter) || other.#bits !== this.#bits || other.#hashes !== this.#hashes) throw new RangeError('Only BloomFilters with the same bits and hashes can be united')
        for (let index: number = 0; index < this.#array.length; index++) this.#array[index] |= other.#array[index]
        return this
    }

    /**
     * Remove every element.
     * @returns The filter.
     * @example
     * ```typescript
     * import {BloomFilter} from 'lakutata/utils'
     *
     * console.log(new BloomFilter({capacity: 1000}).add('a').clear().has('a'))
     * //false
     * ```
     */
    public clear(): this {
        this.#array.fill(0)
        return this
    }

    /**
     * The filter as bytes, to store or send it: `BloomFilter.fromBytes()` reads them back, on any runtime.
     * @returns The bytes: a header of 24 bytes, then the bits.
     * @example
     * ```typescript
     * import {BloomFilter} from 'lakutata/utils'
     *
     * console.log(new BloomFilter({capacity: 1000}).toBytes().length)
     * //1223
     * ```
     */
    public toBytes(): Uint8Array {
        const bytes: Uint8Array = new Uint8Array(HEADER_LENGTH + this.#array.length)
        const view: DataView = new DataView(bytes.buffer)
        bytes.set(MAGIC, 0)
        bytes[4] = VERSION
        bytes[5] = this.#hashes
        view.setUint32(8, this.#bits, true)
        view.setUint32(12, this.#capacity >>> 0, true)
        view.setFloat64(16, this.#errorRate, true)
        bytes.set(this.#array, HEADER_LENGTH)
        return bytes
    }
}
