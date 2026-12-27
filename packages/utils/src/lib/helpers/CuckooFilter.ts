import {type ChecksumInput} from './CRC32.js'
import {xxHash32} from './XXHash.js'

/**
 * The fingerprints a bucket holds
 */
const BUCKET_SIZE: number = 4

/**
 * The share of the slots a filter of its capacity fills, from which the number of buckets follows
 */
const LOAD_FACTOR: number = 0.95

/**
 * The relocations an addition tries before the filter counts as full
 */
const MAX_KICKS: number = 500

/**
 * The most buckets a filter has (2^26: 512 MiB of 16-bit fingerprints, the bit of every slot below 2^32)
 */
const MAX_BUCKETS: number = 2 ** 26

/**
 * The seed of the hash of the fingerprint of an element (its bucket comes from the hash with the seed 0)
 */
const FINGERPRINT_SEED: number = 0x9E3779B9

/**
 * The seed of the generator choosing the fingerprints to relocate
 */
const RANDOM_SEED: number = 0x2545F491

/**
 * The bytes of a filter: `LKCF`, a version, the bits of a fingerprint, the bucket size, a reserved byte, the number of
 * buckets, the capacity and the error rate it was made for, the number of fingerprints, the state of its generator,
 * whether a fingerprint waits (and its bucket and value), then its slots, each of the bits of a fingerprint, packed from
 * the low bits of the first byte
 */
const MAGIC: number[] = [0x4C, 0x4B, 0x43, 0x46]
const VERSION: number = 1
const HEADER_LENGTH: number = 40

/**
 * The options of a `CuckooFilter`
 */
export interface CuckooFilterOptions {
    /**
     * The number of elements the filter holds at least (it is sized with room to spare; past them, additions may
     * fail).
     */
    capacity: number
    /**
     * The probability that `has()` answers true for an element never added, which the filter keeps to about this or
     * less (from 0.000123 to 1, exclusive): it sets the bits of the fingerprints, the least number from 8 to 16 for which
     * 8 / 2^bits is at most the error rate.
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
 * The hash of a fingerprint, for its alternate bucket (the finalizer of MurmurHash3)
 * @param fingerprint
 */
function mix(fingerprint: number): number {
    let hash: number = fingerprint
    hash = Math.imul(hash ^ (hash >>> 16), 0x85EBCA6B)
    hash = Math.imul(hash ^ (hash >>> 13), 0xC2B2AE35)
    return (hash ^ (hash >>> 16)) >>> 0
}

/**
 * A cuckoo filter (Fan, Andersen, Kaminsky and Mitzenmacher, 2014): a compact set that answers whether an element may
 * have been added, and from which added elements can be removed. Each element is kept as a short fingerprint in one of
 * two buckets of four (the second bucket of a fingerprint is its hash minus the first, modulo the number of buckets,
 * which needs no power of two); `has()` never answers false for an element added, and for an element never added it
 * answers true at about the error rate or less. The filter holds at least its capacity; when both buckets of an element
 * are full, fingerprints are moved to their other bucket, and when that fails the last one waits in a victim slot,
 * after which `add()` returns false (unlike `BloomFilter.add()`, which returns the filter) until a deletion makes room.
 * An element added several times is kept several times: about eight copies fill its two buckets, and a further copy
 * fills the filter until one is deleted. `delete()` removes one copy; deleting an element that was never added may
 * remove the fingerprint of another.
 * Elements are strings (read as UTF-8) or bytes, hashed with xxHash32, and the moves follow a generator with a fixed
 * seed, so the same additions give the same filter, and the same `toBytes()`, on every runtime.
 * @example
 * ```typescript
 * import {CuckooFilter} from 'lakutata/utils'
 *
 * const sessions: CuckooFilter = new CuckooFilter({capacity: 10000})
 * sessions.add('session-1')
 * console.log(sessions.has('session-1'), sessions.delete('session-1'), sessions.has('session-1'))
 * //true true false
 * ```
 */
export class CuckooFilter {

    #capacity: number
    #errorRate: number
    #fingerprintBits: number
    #buckets: number
    #slotCount: number
    #packed: Uint8Array
    #count: number = 0
    #random: number = RANDOM_SEED
    #victim: { bucket: number, fingerprint: number } | undefined

    /**
     * Make an empty filter for a number of elements and an error rate: fingerprints of 8 to 16 bits (8 / 2^bits at most
     * the error rate), and buckets of four for the capacity plus 3·√capacity elements at 95% load, so that the capacity is
     * held even in small filters.
     * @param options `capacity` and `errorRate`.
     * @throws {RangeError} When the capacity is not a positive integer, the error rate is not between 0.000123 and 1, or
     * the filter would need more than 2^26 buckets.
     * @example
     * ```typescript
     * import {CuckooFilter} from 'lakutata/utils'
     *
     * const filter: CuckooFilter = new CuckooFilter({capacity: 1000, errorRate: 0.001})
     * console.log(filter.buckets, filter.fingerprintBits)
     * //289 13
     * ```
     */
    constructor(options: CuckooFilterOptions) {
        const capacity: number = options?.capacity
        const errorRate: number = options?.errorRate ?? 0.01
        if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError('The capacity of a CuckooFilter must be a positive integer')
        if (typeof errorRate !== 'number' || !(errorRate > 0 && errorRate < 1)) throw new RangeError('The error rate of a CuckooFilter must be between 0 and 1')
        let fingerprintBits: number = 8
        while (2 ** fingerprintBits * errorRate < 2 * BUCKET_SIZE) fingerprintBits++
        if (fingerprintBits > 16) throw new RangeError('The error rate of a CuckooFilter must be at least 0.000123 (8 / 2^16, fingerprints of 16 bits)')
        const buckets: number = Math.max(2, Math.ceil((capacity + 3 * Math.sqrt(capacity)) / (BUCKET_SIZE * LOAD_FACTOR)))
        if (buckets > MAX_BUCKETS) throw new RangeError(`A CuckooFilter of this capacity needs ${buckets} buckets, more than ${MAX_BUCKETS}`)
        this.#capacity = capacity
        this.#errorRate = errorRate
        this.#fingerprintBits = fingerprintBits
        this.#buckets = buckets
        this.#slotCount = buckets * BUCKET_SIZE
        //Two bytes more, so that reading a slot always reads three bytes
        this.#packed = new Uint8Array(Math.ceil(this.#slotCount * fingerprintBits / 8) + 2)
    }

    /**
     * The number of bytes of the slots
     */
    get #slotBytes(): number {
        return this.#packed.length - 2
    }

    /**
     * The fingerprint of a slot (0 for a free one)
     * @param slot
     */
    #get(slot: number): number {
        const bit: number = slot * this.#fingerprintBits
        const byte: number = Math.floor(bit / 8)
        const window: number = this.#packed[byte] | (this.#packed[byte + 1] << 8) | (this.#packed[byte + 2] << 16)
        return (window >>> (bit & 7)) & ((1 << this.#fingerprintBits) - 1)
    }

    /**
     * Set the fingerprint of a slot
     * @param slot
     * @param fingerprint 0 frees it.
     */
    #set(slot: number, fingerprint: number): void {
        const bit: number = slot * this.#fingerprintBits
        const byte: number = Math.floor(bit / 8)
        const shift: number = bit % 8
        const mask: number = ((1 << this.#fingerprintBits) - 1) << shift
        const window: number = ((this.#packed[byte] | (this.#packed[byte + 1] << 8) | (this.#packed[byte + 2] << 16)) & ~mask) | (fingerprint << shift)
        this.#packed[byte] = window & 0xFF
        this.#packed[byte + 1] = (window >>> 8) & 0xFF
        this.#packed[byte + 2] = (window >>> 16) & 0xFF
    }

    /**
     * Read a filter written by `toBytes()`.
     * @param bytes The bytes.
     * @returns The filter, with the elements it held.
     * @throws {TypeError} When the bytes are not those of a `CuckooFilter`.
     * @example
     * ```typescript
     * import {CuckooFilter} from 'lakutata/utils'
     *
     * const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
     * filter.add('a')
     * console.log(CuckooFilter.fromBytes(filter.toBytes()).has('a'))
     * //true
     * ```
     */
    public static fromBytes(bytes: Uint8Array): CuckooFilter {
        const invalid = (): TypeError => new TypeError('The bytes are not those of a CuckooFilter')
        if (!(bytes instanceof Uint8Array) || bytes.length < HEADER_LENGTH || MAGIC.some((byte: number, index: number): boolean => bytes[index] !== byte)) throw invalid()
        const view: DataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        const fingerprintBits: number = bytes[5]
        const buckets: number = view.getUint32(8, true)
        const capacity: number = view.getUint32(12, true)
        const errorRate: number = view.getFloat64(16, true)
        if (bytes[4] !== VERSION || bytes[6] !== BUCKET_SIZE || fingerprintBits < 8 || fingerprintBits > 16 || buckets < 2 || buckets > MAX_BUCKETS || capacity < 1 || !(errorRate > 0 && errorRate < 1)) throw invalid()
        //The filter as it was written: its fingerprints and buckets are those of its bytes, not computed again
        const filter: CuckooFilter = new CuckooFilter({capacity: 1})
        filter.#capacity = capacity
        filter.#errorRate = errorRate
        filter.#fingerprintBits = fingerprintBits
        filter.#buckets = buckets
        filter.#slotCount = buckets * BUCKET_SIZE
        filter.#packed = new Uint8Array(Math.ceil(filter.#slotCount * fingerprintBits / 8) + 2)
        if (bytes.length !== HEADER_LENGTH + filter.#slotBytes) throw invalid()
        const maximum: number = 2 ** filter.#fingerprintBits - 1
        filter.#packed.set(bytes.subarray(HEADER_LENGTH))
        let stored: number = 0
        for (let slot: number = 0; slot < filter.#slotCount; slot++) {
            if (filter.#get(slot)) stored++
        }
        if (bytes[32]) {
            const bucket: number = view.getUint32(33, true)
            const fingerprint: number = view.getUint16(37, true)
            if (bucket >= filter.#buckets || fingerprint < 1 || fingerprint > maximum) throw invalid()
            filter.#victim = {bucket: bucket, fingerprint: fingerprint}
            stored++
        }
        if (view.getUint32(24, true) !== stored) throw invalid()
        filter.#count = stored
        filter.#random = view.getUint32(28, true) || RANDOM_SEED
        return filter
    }

    /**
     * The number of elements the filter was made for.
     */
    public get capacity(): number {
        return this.#capacity
    }

    /**
     * The false positive rate the filter was made for.
     */
    public get errorRate(): number {
        return this.#errorRate
    }

    /**
     * The number of buckets of four fingerprints.
     */
    public get buckets(): number {
        return this.#buckets
    }

    /**
     * The number of bits of a fingerprint.
     */
    public get fingerprintBits(): number {
        return this.#fingerprintBits
    }

    /**
     * The number of elements the filter holds, an element added several times counted each time.
     */
    public get count(): number {
        return this.#count
    }

    /**
     * The bucket, the fingerprint (never 0) and the alternate bucket of an element
     * @param element
     */
    #locate(element: ChecksumInput): [number, number, number] {
        const bytes: Uint8Array = bytesOf(element)
        const bucket: number = xxHash32(bytes, 0) % this.#buckets
        const fingerprint: number = xxHash32(bytes, FINGERPRINT_SEED) % (2 ** this.#fingerprintBits - 1) + 1
        return [bucket, fingerprint, this.#alternate(bucket, fingerprint)]
    }

    /**
     * The other bucket of a fingerprint in a bucket: the hash of the fingerprint minus the bucket, modulo the number of
     * buckets, so that the other bucket of the other bucket is the bucket
     * @param bucket
     * @param fingerprint
     */
    #alternate(bucket: number, fingerprint: number): number {
        return ((mix(fingerprint) % this.#buckets) - bucket + this.#buckets) % this.#buckets
    }

    /**
     * Put a fingerprint in a free slot of a bucket
     * @param bucket
     * @param fingerprint
     * @returns Whether the bucket had a free slot.
     */
    #put(bucket: number, fingerprint: number): boolean {
        const start: number = bucket * BUCKET_SIZE
        for (let slot: number = start; slot < start + BUCKET_SIZE; slot++) {
            if (!this.#get(slot)) {
                this.#set(slot, fingerprint)
                return true
            }
        }
        return false
    }

    /**
     * Whether a bucket holds a fingerprint
     * @param bucket
     * @param fingerprint
     */
    #holds(bucket: number, fingerprint: number): boolean {
        const start: number = bucket * BUCKET_SIZE
        for (let slot: number = start; slot < start + BUCKET_SIZE; slot++) {
            if (this.#get(slot) === fingerprint) return true
        }
        return false
    }

    /**
     * Remove a fingerprint from a bucket
     * @param bucket
     * @param fingerprint
     * @returns Whether the bucket held it.
     */
    #take(bucket: number, fingerprint: number): boolean {
        const start: number = bucket * BUCKET_SIZE
        for (let slot: number = start; slot < start + BUCKET_SIZE; slot++) {
            if (this.#get(slot) === fingerprint) {
                this.#set(slot, 0)
                return true
            }
        }
        return false
    }

    /**
     * The next number of the generator choosing the fingerprints to move (xorshift32)
     */
    #next(): number {
        let state: number = this.#random
        state ^= state << 13
        state ^= state >>> 17
        state ^= state << 5
        this.#random = state >>> 0
        return this.#random
    }

    /**
     * Add an element.
     * @param element A string (read as UTF-8) or bytes.
     * @returns True when it is added; false when the filter is full (it is then not added, and the filter is
     * unchanged).
     * @throws {TypeError} When the element is neither a string nor a `Uint8Array`.
     * @example
     * ```typescript
     * import {CuckooFilter} from 'lakutata/utils'
     *
     * const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
     * console.log(filter.add('a'), filter.count)
     * //true 1
     * ```
     */
    public add(element: ChecksumInput): boolean {
        const [first, fingerprint, second] = this.#locate(element)
        if (this.#victim) return false
        this.#count++
        if (this.#put(first, fingerprint) || this.#put(second, fingerprint)) return true
        this.#kick(this.#next() & 1 ? first : second, fingerprint)
        return true
    }

    /**
     * Place a fingerprint whose buckets are full: move fingerprints to their other bucket, up to 500 times; the last one
     * moved then waits in the victim slot
     * @param bucket The bucket to start from.
     * @param fingerprint
     */
    #kick(bucket: number, fingerprint: number): void {
        let moving: number = fingerprint
        for (let kick: number = 0; kick < MAX_KICKS; kick++) {
            const slot: number = bucket * BUCKET_SIZE + (this.#next() & (BUCKET_SIZE - 1))
            const evicted: number = this.#get(slot)
            this.#set(slot, moving)
            moving = evicted
            bucket = this.#alternate(bucket, moving)
            if (this.#put(bucket, moving)) return
        }
        this.#victim = {bucket: bucket, fingerprint: moving}
    }

    /**
     * Whether an element may have been added: false means not held; true means held, or (at about the error rate or
     * less) never added.
     * @param element A string (read as UTF-8) or bytes.
     * @returns Whether the element may be held.
     * @throws {TypeError} When the element is neither a string nor a `Uint8Array`.
     * @example
     * ```typescript
     * import {CuckooFilter} from 'lakutata/utils'
     *
     * const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
     * filter.add('a')
     * console.log(filter.has('a'), filter.has('z'))
     * //true false
     * ```
     */
    public has(element: ChecksumInput): boolean {
        const [first, fingerprint, second] = this.#locate(element)
        if (this.#holds(first, fingerprint) || this.#holds(second, fingerprint)) return true
        return !!this.#victim && this.#victim.fingerprint === fingerprint && (this.#victim.bucket === first || this.#victim.bucket === second)
    }

    /**
     * Remove an element added before (one of its copies when it was added several times).
     * @param element A string (read as UTF-8) or bytes.
     * @returns Whether a fingerprint of the element was found and removed.
     * @throws {TypeError} When the element is neither a string nor a `Uint8Array`.
     * @example
     * ```typescript
     * import {CuckooFilter} from 'lakutata/utils'
     *
     * const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
     * filter.add('a')
     * console.log(filter.delete('a'), filter.delete('a'))
     * //true false
     * ```
     */
    public delete(element: ChecksumInput): boolean {
        const [first, fingerprint, second] = this.#locate(element)
        if (this.#take(first, fingerprint) || this.#take(second, fingerprint)) {
            this.#count--
            //A fingerprint waiting in the victim slot is placed again, moving others towards the room freed
            if (this.#victim) {
                const victim: { bucket: number, fingerprint: number } = this.#victim
                this.#victim = undefined
                if (!this.#put(victim.bucket, victim.fingerprint) && !this.#put(this.#alternate(victim.bucket, victim.fingerprint), victim.fingerprint)) this.#kick(victim.bucket, victim.fingerprint)
            }
            return true
        }
        if (this.#victim && this.#victim.fingerprint === fingerprint && (this.#victim.bucket === first || this.#victim.bucket === second)) {
            this.#victim = undefined
            this.#count--
            return true
        }
        return false
    }

    /**
     * Remove every element.
     * @returns The filter.
     * @example
     * ```typescript
     * import {CuckooFilter} from 'lakutata/utils'
     *
     * const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
     * filter.add('a')
     * console.log(filter.clear().count)
     * //0
     * ```
     */
    public clear(): this {
        this.#packed.fill(0)
        this.#count = 0
        this.#victim = undefined
        this.#random = RANDOM_SEED
        return this
    }

    /**
     * The filter as bytes, to store or send it: `CuckooFilter.fromBytes()` reads them back, on any runtime, and the
     * filter goes on as the original would.
     * @returns The bytes: a header of 40 bytes, then the slots, packed.
     * @example
     * ```typescript
     * import {CuckooFilter} from 'lakutata/utils'
     *
     * console.log(new CuckooFilter({capacity: 1000}).toBytes().length)
     * //1485
     * ```
     */
    public toBytes(): Uint8Array {
        const bytes: Uint8Array = new Uint8Array(HEADER_LENGTH + this.#slotBytes)
        const view: DataView = new DataView(bytes.buffer)
        bytes.set(MAGIC, 0)
        bytes[4] = VERSION
        bytes[5] = this.#fingerprintBits
        bytes[6] = BUCKET_SIZE
        view.setUint32(8, this.#buckets, true)
        view.setUint32(12, this.#capacity >>> 0, true)
        view.setFloat64(16, this.#errorRate, true)
        view.setUint32(24, this.#count, true)
        view.setUint32(28, this.#random, true)
        if (this.#victim) {
            bytes[32] = 1
            view.setUint32(33, this.#victim.bucket, true)
            view.setUint16(37, this.#victim.fingerprint, true)
        }
        bytes.set(this.#packed.subarray(0, this.#slotBytes), HEADER_LENGTH)
        return bytes
    }
}
