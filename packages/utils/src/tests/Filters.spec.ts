import {describe, it} from 'node:test'
import assert from 'node:assert'
import {BloomFilter} from '../lib/helpers/BloomFilter.js'
import {CuckooFilter} from '../lib/helpers/CuckooFilter.js'
import {xxHash64} from '../lib/helpers/XXHash.js'

/**
 * The share of elements never added a filter answers true for
 * @param has
 * @param queries
 */
function falsePositiveRate(has: (element: string) => boolean, queries: number): number {
    let positives: number = 0
    for (let index: number = 0; index < queries; index++) {
        if (has(`absent-${index}`)) positives++
    }
    return positives / queries
}

describe('BloomFilter', (): void => {
    it('is sized by its capacity and error rate', (): void => {
        const filter: BloomFilter = new BloomFilter({capacity: 1000})
        assert.deepStrictEqual([filter.bits, filter.hashes, filter.capacity, filter.errorRate], [9586, 7, 1000, 0.01])
        const precise: BloomFilter = new BloomFilter({capacity: 100000, errorRate: 0.001})
        assert.deepStrictEqual([precise.bits, precise.hashes], [1437759, 10])
    })

    it('never forgets an element, and answers true for absent ones at about the error rate', (): void => {
        for (const errorRate of [0.01, 0.001]) {
            const filter: BloomFilter = new BloomFilter({capacity: 20000, errorRate: errorRate})
            for (let index: number = 0; index < 20000; index++) filter.add(`present-${index}`)
            for (let index: number = 0; index < 20000; index++) assert.ok(filter.has(`present-${index}`))
            const rate: number = falsePositiveRate((element: string): boolean => filter.has(element), 100000)
            assert.ok(rate < errorRate * 1.5, `${rate} for ${errorRate}`)
            assert.ok(Math.abs(filter.count - 20000) < 20000 * 0.05, `count ${filter.count}`)
        }
    })

    it('reads a string as its UTF-8 bytes', (): void => {
        const filter: BloomFilter = new BloomFilter({capacity: 100}).add('é😀')
        assert.ok(filter.has(Buffer.from('é😀', 'utf8')))
        assert.ok(filter.has(new TextEncoder().encode('é😀')))
        assert.throws((): unknown => filter.add(1 as any), TypeError)
    })

    it('unites filters of the same size, and is cleared', (): void => {
        const a: BloomFilter = new BloomFilter({capacity: 1000}).add('a')
        const b: BloomFilter = new BloomFilter({capacity: 1000}).add('b')
        assert.ok(a.union(b).has('b') && a.has('a'))
        assert.throws((): unknown => a.union(new BloomFilter({capacity: 2000})), RangeError)
        assert.strictEqual(a.clear().has('a'), false)
        assert.strictEqual(a.count, 0)
    })

    it('is written as bytes and read back, the same on every runtime', (): void => {
        const filter: BloomFilter = new BloomFilter({capacity: 1000})
        for (let index: number = 0; index < 500; index++) filter.add(`e${index}`)
        const bytes: Uint8Array = filter.toBytes()
        assert.strictEqual(bytes.length, 1223)
        assert.strictEqual(xxHash64(bytes).toString(16), '8f2f19b6cb891aa0')
        const read: BloomFilter = BloomFilter.fromBytes(bytes)
        assert.deepStrictEqual(read.toBytes(), bytes)
        assert.ok(read.has('e42') && read.capacity === 1000 && read.errorRate === 0.01)
        for (const invalid of [new Uint8Array(10), bytes.slice(0, 100), Uint8Array.from(bytes, (byte: number, index: number): number => index === 0 ? 0 : byte), Uint8Array.from(bytes, (byte: number, index: number): number => index === 5 ? 0 : byte)]) {
            assert.throws((): unknown => BloomFilter.fromBytes(invalid), TypeError)
        }
    })

    it('refuses a capacity or an error rate it cannot be made for', (): void => {
        for (const options of [{capacity: 0}, {capacity: 1.5}, {capacity: 10, errorRate: 0}, {capacity: 10, errorRate: 1}, {capacity: 1e9, errorRate: 1e-9}, {capacity: 10, errorRate: 1e-100}, {capacity: 2 ** 33, errorRate: 0.99}]) {
            assert.throws((): unknown => new BloomFilter(options), RangeError, JSON.stringify(options))
        }
    })
})

describe('CuckooFilter', (): void => {
    it('is sized by its capacity and error rate', (): void => {
        const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
        assert.deepStrictEqual([filter.buckets, filter.fingerprintBits, filter.capacity, filter.errorRate], [289, 10, 1000, 0.01])
        assert.strictEqual(new CuckooFilter({capacity: 1000, errorRate: 0.001}).fingerprintBits, 13)
        assert.strictEqual(new CuckooFilter({capacity: 10, errorRate: 0.4}).fingerprintBits, 8)
    })

    it('never forgets an element held, and answers true for absent ones at about the error rate or less', (): void => {
        for (const errorRate of [0.01, 0.001]) {
            const filter: CuckooFilter = new CuckooFilter({capacity: 20000, errorRate: errorRate})
            for (let index: number = 0; index < 20000; index++) assert.ok(filter.add(`present-${index}`))
            assert.strictEqual(filter.count, 20000)
            for (let index: number = 0; index < 20000; index++) assert.ok(filter.has(`present-${index}`))
            const rate: number = falsePositiveRate((element: string): boolean => filter.has(element), 100000)
            assert.ok(rate < errorRate * 1.5, `${rate} for ${errorRate}`)
        }
    })

    it('holds at least its capacity, small filters and short fingerprints included', (): void => {
        for (const errorRate of [0.5, 0.05, 0.01, 0.001]) {
            for (const capacity of [1, 2, 3, 5, 8, 13, 20, 30, 50, 80, 130, 200, 300, 500]) {
                for (let set: number = 0; set < 40; set++) {
                    const filter: CuckooFilter = new CuckooFilter({capacity: capacity, errorRate: errorRate})
                    for (let index: number = 0; index < capacity; index++) assert.ok(filter.add(`${set}-${index}`), `${errorRate} ${capacity} ${set} ${index}`)
                }
            }
        }
    })

    it('removes elements, one copy at a time', (): void => {
        const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
        for (let index: number = 0; index < 1000; index++) filter.add(`e${index}`)
        for (let index: number = 0; index < 1000; index += 2) assert.ok(filter.delete(`e${index}`))
        assert.strictEqual(filter.count, 500)
        for (let index: number = 1; index < 1000; index += 2) assert.ok(filter.has(`e${index}`))
        assert.ok(falsePositiveRate((element: string): boolean => filter.has(element), 20000) < 0.01)
        filter.add('twice')
        filter.add('twice')
        assert.ok(filter.delete('twice') && filter.has('twice'))
        assert.ok(filter.delete('twice') && !filter.has('twice'))
        assert.strictEqual(filter.delete('never added'), false)
    })

    it('fills past its capacity until both buckets of an element and the victim slot are full, losing nothing', (): void => {
        const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
        let added: number = 0
        while (filter.add(`f${added}`)) added++
        assert.ok(added >= 1000 && added <= filter.buckets * 4, `${added}`)
        const bytes: Uint8Array = filter.toBytes()
        assert.strictEqual(filter.add('more'), false)
        assert.deepStrictEqual(filter.toBytes(), bytes)
        for (let index: number = 0; index < added; index++) assert.ok(filter.has(`f${index}`))
        //Deletions make room again: the fingerprint waiting in the victim slot is placed, and additions succeed
        for (let index: number = 0; index < 30; index++) assert.ok(filter.delete(`f${index}`))
        assert.ok(filter.add('more') && filter.has('more'))
        for (let index: number = 30; index < added; index++) assert.ok(filter.has(`f${index}`))
        const copies: CuckooFilter = new CuckooFilter({capacity: 100})
        let held: number = 0
        while (copies.add('same') && held < 20) held++
        assert.strictEqual(held, 9)
    })

    it('reads a string as its UTF-8 bytes', (): void => {
        const filter: CuckooFilter = new CuckooFilter({capacity: 100})
        filter.add('é😀')
        assert.ok(filter.has(Buffer.from('é😀', 'utf8')) && filter.delete(new TextEncoder().encode('é😀')))
        assert.throws((): unknown => filter.has(1 as any), TypeError)
    })

    it('is written as bytes and read back, the same on every runtime, going on as the original would', (): void => {
        const filter: CuckooFilter = new CuckooFilter({capacity: 1000})
        for (let index: number = 0; index < 1000; index++) filter.add(`e${index}`)
        for (let index: number = 0; index < 100; index++) filter.delete(`e${index * 3}`)
        const bytes: Uint8Array = filter.toBytes()
        assert.strictEqual(bytes.length, 1485)
        assert.strictEqual(xxHash64(bytes).toString(16), '4c4672458300b2ea')
        const read: CuckooFilter = CuckooFilter.fromBytes(bytes)
        assert.deepStrictEqual(read.toBytes(), bytes)
        assert.strictEqual(read.count, 900)
        for (let index: number = 0; index < 100; index++) {
            filter.add(`x${index}`)
            read.add(`x${index}`)
        }
        assert.deepStrictEqual(read.toBytes(), filter.toBytes())
        for (const invalid of [new Uint8Array(10), bytes.slice(0, 100), Uint8Array.from(bytes, (byte: number, index: number): number => index === 0 ? 0 : byte), Uint8Array.from(bytes, (byte: number, index: number): number => index === 24 ? byte ^ 1 : byte)]) {
            assert.throws((): unknown => CuckooFilter.fromBytes(invalid), TypeError)
        }
        assert.strictEqual(filter.clear().count, 0)
        assert.strictEqual(filter.has('e1'), false)
    })

    it('refuses a capacity or an error rate it cannot be made for', (): void => {
        for (const options of [{capacity: 0}, {capacity: 2.5}, {capacity: 10, errorRate: 0}, {capacity: 10, errorRate: 1}, {capacity: 10, errorRate: 0.0001}, {capacity: 2 ** 30}]) {
            assert.throws((): unknown => new CuckooFilter(options), RangeError, JSON.stringify(options))
        }
    })
})
