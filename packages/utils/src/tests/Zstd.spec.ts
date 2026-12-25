import {describe, it} from 'node:test'
import assert from 'node:assert'
import zlib from 'node:zlib'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {compressChecked, verifiedFrame} from '../lib/helpers/internal/zstd/Codec.js'
import {type ZstdFrame, zstdDecode, zstdFrames} from '../lib/helpers/internal/zstd/Decoder.js'
import {encodeFrame, rawBlocksFrame} from '../lib/helpers/internal/zstd/Encoder.js'
import {zstdCompress, zstdCompressSync, zstdDecompress, zstdDecompressSync} from '../lib/helpers/Zstd.js'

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

const integer = (below: number): number => Math.floor(random() * below)

const pick = <T>(values: T[]): T => values[integer(values.length)]

/**
 * Whether the runtime has the zstd of node:zlib (Node.js 22.15, 23.8 and later, Bun)
 */
const native: boolean = typeof zlib.zstdCompressSync === 'function'

/**
 * The zstd command, when it is installed
 */
const zstdCommand: string | undefined = ['/opt/homebrew/bin/zstd', '/usr/local/bin/zstd', '/usr/bin/zstd'].find((file: string): boolean => existsSync(file))

const WORDS: string[] = 'the quick brown fox jumps over a lazy dog while zstd compresses blocks of literals and sequences with offsets'.split(' ')

const KINDS: string[] = ['random', 'text', 'periodic', 'runs', 'skewed', 'mixed']

/**
 * Data of a kind: random bytes, text-like words, a random unit repeated, runs of bytes, random bytes of a few values,
 * or a mix of chunks of the other kinds
 * @param kind
 * @param size
 */
function sample(kind: string, size: number): Buffer {
    const data: Buffer = Buffer.alloc(size)
    if (kind === 'random') {
        for (let i: number = 0; i < size; i++) data[i] = integer(256)
    } else if (kind === 'text') {
        let text: string = ''
        while (text.length < size) text += pick(WORDS) + (random() < 0.1 ? '\n' : ' ')
        data.write(text.slice(0, size), 'latin1')
    } else if (kind === 'periodic') {
        const unit: Buffer = sample('random', 1 + integer(300))
        for (let i: number = 0; i < size; i++) data[i] = unit[i % unit.length]
    } else if (kind === 'runs') {
        for (let i: number = 0; i < size;) {
            const end: number = Math.min(size, i + 1 + integer(500))
            data.fill(integer(256), i, end)
            i = end
        }
    } else if (kind === 'skewed') {
        const values: number = 2 + integer(20)
        for (let i: number = 0; i < size; i++) data[i] = 32 + Math.floor(values * random() * random())
    } else {
        for (let i: number = 0; i < size;) {
            const length: number = Math.min(size - i, 1 + integer(20000))
            sample(pick(KINDS.slice(0, 5)), length).copy(data, i)
            i += length
        }
    }
    return data
}

/**
 * A size: an edge (the empty data, the block boundaries, the content size formats) or a random one up to about 1 MB
 */
function randomSize(): number {
    if (random() < 0.6) return pick([0, 1, 2, 3, 4, 7, 15, 16, 17, 100, 255, 256, 1000, 4096, 65535, 65791, 65792, 131071, 131072, 131073, 262144, 262145])
    return random() < 0.8 ? integer(300000) : integer(1 << 20)
}

/**
 * Compress with the zstd of node:zlib
 * @param data
 * @param level
 * @param checksum
 * @param contentSize
 */
function nativeCompress(data: Uint8Array, level: number, checksum: boolean, contentSize: boolean = true): Buffer {
    return zlib.zstdCompressSync(data, {
        params: {
            [zlib.constants.ZSTD_c_compressionLevel]: level,
            [zlib.constants.ZSTD_c_checksumFlag]: checksum ? 1 : 0,
            [zlib.constants.ZSTD_c_contentSizeFlag]: contentSize ? 1 : 0
        }
    })
}

/**
 * Assert that two byte arrays are equal
 * @param actual
 * @param expected
 * @param message
 */
function assertSame(actual: Uint8Array, expected: Uint8Array, message: string): void {
    assert.ok(Buffer.from(actual.buffer, actual.byteOffset, actual.byteLength).equals(expected), `${message}: ${actual.length} bytes instead of ${expected.length}, or different bytes`)
}

/**
 * The outcome of a decoding: the error it threw, or its output
 * @param data
 */
function decodingOf(data: Uint8Array): Error | Uint8Array {
    try {
        return zstdDecode(data)
    } catch (error) {
        return error as Error
    }
}

/**
 * A skippable frame of a magic number (0x184D2A50 to 0x184D2A5F) and its content
 * @param content
 * @param magic
 */
function skippableFrame(content: Uint8Array, magic: number = 0x184D2A50): Buffer {
    const header: Buffer = Buffer.alloc(8)
    header.writeUInt32LE(magic, 0)
    header.writeUInt32LE(content.length, 4)
    return Buffer.concat([header, content])
}

/**
 * The data of the differential tests, the same in each run
 */
const cases: { kind: string, data: Buffer, checksum: boolean }[] = Array.from({length: 240}, (_: unknown, index: number): { kind: string, data: Buffer, checksum: boolean } => {
    const kind: string = KINDS[index % KINDS.length]
    return {kind: kind, data: sample(kind, randomSize()), checksum: index % 2 === 0}
})

describe('zstd', (): void => {

    it('round-trips data through the JavaScript encoder and decoder', (): void => {
        let compressed: number = 0
        let total: number = 0
        for (const {kind, data, checksum} of cases) {
            const frame: Uint8Array = encodeFrame(data, checksum)
            assertSame(zstdDecode(frame), data, `${kind} of ${data.length} bytes`)
            //The frames of the encoder pass its check: no frame of raw blocks replaces them
            assert.strictEqual(verifiedFrame(data, frame, checksum), frame, `${kind} of ${data.length} bytes`)
            compressed += frame.length
            total += data.length
        }
        assert.ok(compressed < total, `${compressed} bytes compressed from ${total}`)
    })

    it('compresses data that node:zlib decompresses', {skip: !native && 'node:zlib has no zstd'}, (): void => {
        for (const {kind, data, checksum} of cases) {
            const frame: Uint8Array = encodeFrame(data, checksum)
            assertSame(zlib.zstdDecompressSync(frame), data, `${kind} of ${data.length} bytes`)
        }
    })

    it('decompresses the frames of node:zlib at levels 1 to 19', {skip: !native && 'node:zlib has no zstd'}, (): void => {
        let count: number = 0
        for (let level: number = 1; level <= 19; level++) {
            for (const checksum of [true, false]) {
                for (let run: number = 0; run < 8; run++) {
                    const kind: string = KINDS[(level + run) % KINDS.length]
                    const size: number = level >= 16 && random() < 0.7 ? integer(100000) : randomSize()
                    const data: Buffer = sample(kind, size)
                    const frame: Buffer = nativeCompress(data, level, checksum, run % 4 !== 3)
                    assertSame(zstdDecode(frame), data, `${kind} of ${size} bytes at level ${level}, checksum ${checksum}`)
                    count++
                }
            }
        }
        assert.strictEqual(count, 304)
    })

    it('decompresses matches far back in large windows', {skip: !native && !zstdCommand && 'neither node:zlib nor the zstd command has zstd'}, (): void => {
        //An offset of more than 2^26 bytes: its extra bits are read in 2 parts
        const unit: Buffer = sample('random', 256 * 1024)
        const data: Buffer = Buffer.concat([unit, Buffer.alloc(70 << 20, 7), unit])
        const frame: Buffer = native ? zlib.zstdCompressSync(data, {
            params: {
                [zlib.constants.ZSTD_c_compressionLevel]: 1,
                [zlib.constants.ZSTD_c_windowLog]: 27,
                [zlib.constants.ZSTD_c_enableLongDistanceMatching]: 1
            }
        }) : execFileSync(zstdCommand as string, ['-1', '--long=27', '-c'], {input: data, maxBuffer: 64 << 20, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000})
        assert.ok(frame.length < unit.length * 1.5, `the second unit is a match of the first one (${frame.length} bytes)`)
        assertSame(zstdDecode(frame), data, 'a frame of 70 MiB')
    })

    it('throws on truncated and corrupt data, and on a wrong checksum', (): void => {
        const frames: { name: string, data: Buffer, frame: Uint8Array }[] = []
        for (let run: number = 0; run < 24; run++) {
            const kind: string = KINDS[run % KINDS.length]
            const data: Buffer = sample(kind, pick([1, 50, 1000, 20000, 131073, 300000]))
            frames.push({name: `${kind} of ${data.length} bytes (JavaScript)`, data: data, frame: encodeFrame(data, true)})
            if (native) frames.push({name: `${kind} of ${data.length} bytes (node:zlib)`, data: data, frame: nativeCompress(data, 1 + integer(19), true, run % 2 === 0)})
        }
        let flips: number = 0
        let thrown: number = 0
        for (const {name, data, frame} of frames) {
            //Truncated: every cut throws
            for (let run: number = 0; run < 20; run++) {
                const cut: number = run === 0 ? frame.length - 1 : 1 + integer(frame.length - 1)
                assert.throws((): Uint8Array => zstdDecode(frame.subarray(0, cut)), Error, `${name} cut at ${cut}`)
            }
            //A wrong checksum
            const wrong: Uint8Array = Uint8Array.from(frame)
            wrong[wrong.length - 1 - integer(4)] ^= 1 << integer(8)
            assert.throws((): Uint8Array => zstdDecode(wrong), /checksum/, name)
            //Bytes after the frame
            assert.throws((): Uint8Array => zstdDecode(Buffer.concat([frame, sample('random', 1 + integer(12))])), Error, name)
            //A byte changed: an error, or the data itself when the change is in a bit the format ignores
            for (let run: number = 0; run < 40; run++) {
                const changed: Uint8Array = Uint8Array.from(frame)
                const at: number = integer(changed.length)
                changed[at] ^= 1 + integer(255)
                const outcome: Error | Uint8Array = decodingOf(changed)
                flips++
                if (outcome instanceof Error) {
                    thrown++
                } else {
                    assertSame(outcome, data, `${name} changed at ${at}`)
                }
            }
        }
        assert.ok(thrown / flips > 0.97, `${thrown} of ${flips} changed frames threw`)
    })

    it('fails safely on corrupt frames without a checksum', (): void => {
        //Without a checksum, a changed literal is undetectable: the decoding throws an Error or gives bytes, and ends
        for (let run: number = 0; run < 400; run++) {
            const data: Buffer = sample(pick(KINDS), pick([10, 500, 5000, 140000]))
            const frame: Uint8Array = native && run % 2 ? nativeCompress(data, 1 + integer(19), false) : encodeFrame(data, false)
            const changed: Uint8Array = Uint8Array.from(frame)
            for (let count: number = 1 + integer(3); count > 0; count--) changed[integer(changed.length)] = integer(256)
            const outcome: Error | Uint8Array = decodingOf(changed)
            assert.ok(outcome instanceof Error || outcome instanceof Uint8Array)
        }
    })

    it('decompresses concatenated and skippable frames', (): void => {
        const a: Buffer = sample('text', 5000)
        const b: Buffer = sample('mixed', 200000)
        const c: Buffer = sample('random', 3000)
        const d: Buffer = Buffer.from('the last frame')
        const data: Buffer = Buffer.concat([
            skippableFrame(sample('random', 5)),
            encodeFrame(a, true),
            skippableFrame(new Uint8Array(0), 0x184D2A5F),
            native ? nativeCompress(b, 5, false, false) : encodeFrame(b, false),
            rawBlocksFrame(c, true),
            compressChecked(d, false),
            skippableFrame(sample('random', 100), 0x184D2A57)
        ])
        const expected: Buffer = Buffer.concat([a, b, c, d])
        assert.deepStrictEqual(zstdFrames(data).map((frame: ZstdFrame): boolean => frame.skippable), [true, false, true, false, false, false, true])
        assertSame(zstdDecode(data), expected, 'the frames')
        assertSame(zstdDecompressSync(data), expected, 'the frames (zstdDecompressSync)')
        //Skippable frames only, no frame
        assert.strictEqual(zstdDecode(Buffer.concat([skippableFrame(c), skippableFrame(d)])).length, 0)
        assert.strictEqual(zstdDecode(new Uint8Array(0)).length, 0)
        //A truncated skippable frame, bytes which are not a frame
        assert.throws((): Uint8Array => zstdDecode(skippableFrame(c).subarray(0, 1000)), /skippable frame is truncated/)
        assert.throws((): Uint8Array => zstdDecode(Buffer.concat([encodeFrame(a, false), Buffer.from([1, 2, 3, 4, 5])])), /bytes follow the last frame/)
        assert.throws((): Uint8Array => zstdDecode(Buffer.from('not zstd data')), /does not start with a frame/)
    })

    it('writes the frame headers of RFC 8878', (): void => {
        //Up to 128 KiB, a single segment; above, a window of 128 KiB (the reach of the encoder) and the content size
        for (const size of [0, 255, 256, 65791, 65792, 131072]) {
            const frame: Uint8Array = encodeFrame(sample('text', size), false)
            assert.strictEqual(frame[4] & 0x20, 0x20, `${size} bytes`)
        }
        const large: Uint8Array = encodeFrame(sample('text', 131073), true)
        assert.strictEqual(large[4], (2 << 6) | (1 << 2))
        assert.strictEqual(large[5], 7 << 3)
        assert.strictEqual(Buffer.from(large).readUInt32LE(6), 131073)
        //A content size of 8 bytes, a dictionary of ID 0
        const header: Buffer = Buffer.from([0x28, 0xB5, 0x2F, 0xFD, (3 << 6) | 1, 0x38, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0x29, 0, 0])
        assert.strictEqual(Buffer.from(zstdDecode(Buffer.concat([header, Buffer.from('hello')]))).toString(), 'hello')
        //A dictionary, a reserved bit, a reserved block type
        assert.throws((): Uint8Array => zstdDecode(Buffer.from([0x28, 0xB5, 0x2F, 0xFD, 0x21, 1, 0, 1, 0, 0])), /dictionar/)
        assert.throws((): Uint8Array => zstdDecode(Buffer.from([0x28, 0xB5, 0x2F, 0xFD, 0x28, 0, 1, 0, 0])), /reserved bit/)
        assert.throws((): Uint8Array => zstdDecode(Buffer.from([0x28, 0xB5, 0x2F, 0xFD, 0x20, 1, 7, 0, 0, 0])), /reserved type/)
    })

    it('replaces a frame that does not give the data back by a frame of raw blocks', (): void => {
        for (const size of [0, 1000, 131072, 300000]) {
            const data: Buffer = sample('mixed', size)
            for (const checksum of [true, false]) {
                const raw: Uint8Array = rawBlocksFrame(data, checksum)
                //The frame of raw blocks: the header, a block of up to 128 KiB each, the checksum
                assert.strictEqual(raw.length, (size > 131072 ? 10 : size > 65791 ? 9 : size > 255 ? 7 : 6) + 3 * Math.max(1, Math.ceil(size / 131072)) + size + (checksum ? 4 : 0))
                assertSame(zstdDecode(raw), data, `raw blocks of ${size} bytes`)
                if (native) assertSame(zlib.zstdDecompressSync(raw), data, `raw blocks of ${size} bytes (node:zlib)`)
                //No frame (the encoder threw), a frame of other data, a corrupt frame
                assert.deepStrictEqual(verifiedFrame(data, undefined, checksum), raw)
                assert.deepStrictEqual(verifiedFrame(data, encodeFrame(sample('text', size + 1), checksum), checksum), raw)
                const broken: Uint8Array = encodeFrame(data, checksum)
                broken[Math.floor(broken.length / 2)] ^= 0x5A
                assert.deepStrictEqual(verifiedFrame(data, broken, checksum), raw)
                //A good frame is kept
                const good: Uint8Array = encodeFrame(data, checksum)
                assert.strictEqual(verifiedFrame(data, good, checksum), good)
            }
        }
    })

    it('interoperates with the zstd command', {skip: !zstdCommand && 'the zstd command is not installed'}, (): void => {
        const command: string = zstdCommand as string
        const run = (args: string[], input: Uint8Array): Buffer => execFileSync(command, args, {input: input, maxBuffer: 64 << 20, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000})
        const directory: string = mkdtempSync(path.join(os.tmpdir(), 'lakutata-zstd-'))
        try {
            for (const size of [0, 1000, 131073, 400000, 1 << 20]) {
                const data: Buffer = sample(pick(KINDS), size)
                //The frames of the JavaScript encoder, decoded by zstd
                for (const checksum of [true, false]) assertSame(run(['-d', '-c'], encodeFrame(data, checksum)), data, `zstd -d of ${size} bytes`)
                //The frames of zstd: from the standard input (no content size), from a file (with the content size)
                assertSame(zstdDecode(run(['-19', '-c'], data)), data, `zstd -19 of ${size} bytes`)
                assertSame(zstdDecode(run(['--ultra', '-22', '-c', '--no-check'], data)), data, `zstd --ultra -22 of ${size} bytes`)
                const file: string = path.join(directory, `data-${size}`)
                writeFileSync(file, data)
                assertSame(zstdDecode(run(['-19', '-c', file], new Uint8Array(0))), data, `zstd -19 of the file of ${size} bytes`)
            }
        } finally {
            rmSync(directory, {recursive: true, force: true})
        }
    })

    it('compresses and decompresses with the public functions', async (): Promise<void> => {
        const text: string = 'All work and no play makes Jack a dull boy. '.repeat(500)
        for (const options of [undefined, {level: 1}, {level: 19, checksum: false}, {checksum: true}]) {
            const compressed: Buffer = zstdCompressSync(text, options)
            assert.ok(Buffer.isBuffer(compressed) && compressed.length < text.length / 10)
            //The checksum flag of the frame header
            assert.strictEqual((compressed[4] >> 2) & 1, options?.checksum === false ? 0 : 1)
            assert.strictEqual(zstdDecompressSync(compressed).toString(), text)
            assert.strictEqual((await zstdDecompress(await zstdCompress(text, options))).toString(), text)
            //The JavaScript codec reads the frames of the public functions, and the other way around
            assert.strictEqual(Buffer.from(zstdDecode(compressed)).toString(), text)
            assert.strictEqual(zstdDecompressSync(compressChecked(Buffer.from(text), true)).toString(), text)
        }
        const bytes: Buffer = sample('mixed', 300000)
        assertSame(zstdDecompressSync(zstdCompressSync(bytes)), bytes, 'bytes')
        assertSame(await zstdDecompress(Buffer.concat([zstdCompressSync(bytes), await zstdCompress(bytes)])), Buffer.concat([bytes, bytes]), 'two frames')
        assert.strictEqual(zstdDecompressSync(new Uint8Array(0)).length, 0)
        //Truncated data and bytes after the frame throw whichever zstd decompresses
        const frame: Buffer = zstdCompressSync(bytes)
        assert.throws((): Buffer => zstdDecompressSync(frame.subarray(0, frame.length - 1)), Error)
        await assert.rejects(zstdDecompress(frame.subarray(0, 100)), Error)
        assert.throws((): Buffer => zstdDecompressSync(Buffer.concat([frame, Buffer.from([0])])), /bytes follow the last frame/)
        //The arguments
        assert.throws((): Buffer => zstdCompressSync(text, {level: 2.5}), RangeError)
        await assert.rejects(zstdCompress(text, {level: NaN}), RangeError)
        assert.throws((): Buffer => zstdCompressSync(5 as any), TypeError)
        assert.throws((): Buffer => zstdDecompressSync('text' as any), TypeError)
        await assert.rejects(zstdDecompress([1, 2, 3] as any), TypeError)
    })
})
