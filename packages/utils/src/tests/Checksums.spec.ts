import {describe, it} from 'node:test'
import assert from 'node:assert'
import zlib from 'node:zlib'
import {crcOf} from '../lib/helpers/internal/Crc.js'
import {xxHash64Reference} from './support/XXH64Reference.js'
import {crc32, crc32c} from '../lib/helpers/CRC32.js'
import {xxHash32, xxHash64} from '../lib/helpers/XXHash.js'

/**
 * A pseudo random generator with a seed (mulberry32)
 * @param seed
 */
function seededRandom(seed: number): () => number {
    return (): number => {
        seed = (seed + 0x6D2B79F5) | 0
        let t: number = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

const random: () => number = seededRandom(20261225)

const bytes = (length: number): Uint8Array => Uint8Array.from({length: length}, (): number => Math.floor(random() * 256))

/**
 * The reference values (the xxHash ones as Bun 1.5.0 gives them, the CRC ones as zlib gives them)
 */
const VECTORS: { text: string, xxh32: number, xxh32Seed1: number, xxh64: bigint, xxh64Seed1: bigint }[] = [
    {text: '', xxh32: 0x02CC5D05, xxh32Seed1: 0x0B2CB792, xxh64: 0xEF46DB3751D8E999n, xxh64Seed1: 0xD5AFBA1336A3BE4Bn},
    {text: 'a', xxh32: 0x550D7456, xxh32Seed1: 0xF514706F, xxh64: 0xD24EC4F1A98C6E5Bn, xxh64Seed1: 0xDEC2BC81C3CD46C6n},
    {text: 'abc', xxh32: 0x32D153FF, xxh32Seed1: 0xAA3DA8FF, xxh64: 0x44BC2CF5AD770999n, xxh64Seed1: 0xBEA9CA8199328908n},
    {text: '123456789', xxh32: 0x937BAD67, xxh32Seed1: 0xF261918C, xxh64: 0x8CB841DB40E6AE83n, xxh64Seed1: 0x1A4CC2C9E8079790n},
    {text: 'The quick brown fox jumps over the lazy dog', xxh32: 0xE85EA4DE, xxh32Seed1: 0x234F8471, xxh64: 0x0B242D361FDA71BCn, xxh64Seed1: 0xDF5091B6DAD2C6DBn},
    {text: 'x'.repeat(100), xxh32: 0x4BD30D3A, xxh32Seed1: 0x92F34D28, xxh64: 0x92F0DE5A88A3C094n, xxh64Seed1: 0xA27AEC103FA2BDAEn}
]

describe('The checksums and the non-cryptographic hashes', (): void => {

    it('give the standard check values of CRC-32 and CRC-32C', (): void => {
        assert.strictEqual(crc32('123456789'), 0xCBF43926)
        assert.strictEqual(crc32c('123456789'), 0xE3069283)
        assert.strictEqual(crc32(''), 0)
        assert.strictEqual(crc32c(''), 0)
        //A string is read as UTF-8
        assert.strictEqual(crc32('中文'), crc32(Buffer.from('中文', 'utf8')))
        assert.strictEqual(crc32('中文'), 0x5A09ED37)
    })

    it('compute a checksum in parts, each continuing the previous ones', (): void => {
        for (let round: number = 0; round < 50; round++) {
            const data: Uint8Array = bytes(Math.floor(random() * 2000))
            const cut: number = Math.floor(random() * (data.length + 1))
            assert.strictEqual(crc32(data.subarray(cut), crc32(data.subarray(0, cut))), crc32(data))
            assert.strictEqual(crc32c(data.subarray(cut), crc32c(data.subarray(0, cut))), crc32c(data))
        }
    })

    it('give the CRC-32 of zlib, and its CRC-32C where it has one', (): void => {
        const native = zlib as unknown as { crc32?: (data: Uint8Array, value?: number) => number, crc32c?: (data: Uint8Array, value?: number) => number }
        for (let round: number = 0; round < 200; round++) {
            const data: Uint8Array = bytes(Math.floor(random() * 5000))
            const initial: number = round % 3 ? 0 : Math.floor(random() * 0xFFFFFFFF)
            //The one in JavaScript too (crc32 uses the native one where there is one)
            if (native.crc32) assert.strictEqual(crcOf(data, initial, 0xEDB88320), native.crc32(data, initial))
            if (native.crc32) assert.strictEqual(crc32(data, initial), native.crc32(data, initial))
            if (native.crc32c) assert.strictEqual(crc32c(data, initial), native.crc32c(data, initial))
        }
    })

    it('give the XXH64 of the implementation on BigInt, on 32-bit halves, for random data and seeds', (): void => {
        for (let round: number = 0; round < 3000; round++) {
            //Every length up to 300 (the stripes of 32 bytes, the lanes of 8 and 4, the bytes left), then longer ones
            const data: Uint8Array = bytes(round < 1500 ? round % 301 : Math.floor(random() * 20000))
            const seed: bigint = round % 4 === 0 ? 0n : (BigInt(Math.floor(random() * 2 ** 32)) << 32n) | BigInt(Math.floor(random() * 2 ** 32))
            assert.strictEqual(xxHash64(data, seed), xxHash64Reference(data, seed), `${data.length} ${seed}`)
        }
        //The largest seed, and a seed given as a number
        const data: Uint8Array = bytes(100)
        assert.strictEqual(xxHash64(data, 0xFFFFFFFFFFFFFFFFn), xxHash64Reference(data, 0xFFFFFFFFFFFFFFFFn))
        assert.strictEqual(xxHash64(data, Number.MAX_SAFE_INTEGER), xxHash64Reference(data, BigInt(Number.MAX_SAFE_INTEGER)))
    })

    it('give the reference values of XXH32 and XXH64, with and without a seed', (): void => {
        for (const vector of VECTORS) {
            assert.strictEqual(xxHash32(vector.text), vector.xxh32, vector.text)
            assert.strictEqual(xxHash32(vector.text, 1), vector.xxh32Seed1, vector.text)
            assert.strictEqual(xxHash64(vector.text), vector.xxh64, vector.text)
            assert.strictEqual(xxHash64(vector.text, 1n), vector.xxh64Seed1, vector.text)
            assert.strictEqual(xxHash64(vector.text, 1), vector.xxh64Seed1, vector.text)
            assert.strictEqual(xxHash64(Buffer.from(vector.text)), vector.xxh64, vector.text)
        }
    })

    it('hash the bytes a Uint8Array views, not its whole buffer', (): void => {
        const whole: Uint8Array = bytes(64)
        const part: Uint8Array = whole.subarray(5, 50)
        assert.strictEqual(xxHash32(part), xxHash32(Uint8Array.from(part)))
        assert.strictEqual(xxHash64(part), xxHash64(Uint8Array.from(part)))
        assert.strictEqual(crc32(part), crc32(Uint8Array.from(part)))
    })

    it('refuse the inputs and the seeds out of their ranges', (): void => {
        assert.throws((): number => crc32(42 as unknown as string), TypeError)
        assert.throws((): number => crc32('x', -1), RangeError)
        assert.throws((): number => xxHash32('x', 2 ** 32), RangeError)
        assert.throws((): bigint => xxHash64('x', -1n), RangeError)
        assert.throws((): bigint => xxHash64('x', 2 ** 64), RangeError)
    })
})
