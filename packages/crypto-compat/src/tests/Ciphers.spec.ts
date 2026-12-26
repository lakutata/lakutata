import {describe, it} from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import {createCipheriv, createDecipheriv, getCipherInfo, getCiphers, hasCipher} from '../exports/CryptoCompat.js'
import {decryptionOf, generator, CIPHERS, run, scenarioOf, type Scenario, type Step} from './support/CipherScenarios.js'
import {assertSameOutcome, sameOutcome} from './support/Functional.js'
import {cipherBehaviour, LeftOut, NEW_CIPHERS, plainInfo, REFERENCE} from './support/Reference.js'
import {Sm4} from '../lib/ciphers/Sm4.js'
import {GcmCipher} from '../lib/ciphers/Gcm.js'
import {NativeAesBlock} from '../lib/ciphers/AesModes.js'

/**
 * Whether node:crypto takes any IV length for GCM in getCipherInfo, as Node.js 24 does (the package follows it; older
 * versions take 1 to 128 bytes only)
 */
const GCM_IV_UNCHECKED: boolean = Number(process.versions.node.split('.')[0]) >= 24

/**
 * The object identifiers of ARIA (RFC 5794) and Camellia (RFC 3657, and 0.3.4401.5.3.1.9), which OpenSSL takes and
 * node:crypto does not list
 */
const HIDDEN_NAMES: string[] = [
    ...[...Array.from({length: 15}, (_: unknown, i: number): number => i + 1), 34, 35, 36, 37, 38, 39].map((arc: number): string => `1.2.410.200046.1.1.${arc}`),
    ...[2, 3, 4].map((arc: number): string => `1.2.392.200011.61.1.1.1.${arc}`),
    ...[1, 3, 4, 9, 21, 23, 24, 29, 41, 43, 44, 49].map((arc: number): string => `0.3.4401.5.3.1.9.${arc}`)
]

describe('the ciphers', (): void => {

    it('give the outcomes of node:crypto, call by call, for random uses', (): void => {
        const random = generator(20261226)
        const leftOut: LeftOut = new LeftOut()
        const differences: string[] = []
        //The outcomes met: each kind is met often enough for the comparison to mean something
        const met: Record<string, number> = {created: 0, refused: 0, finished: 0, tags: 0, authentication: 0, update: 0, state: 0}
        for (let round: number = 0; round < 9000; round++) {
            const cipher = random.pick(CIPHERS)
            const scenario: Scenario | undefined = round % 2 ? scenarioOf(random, cipher) : decryptionOf(random, cipher)
            if (!scenario) continue
            const behaviour: string | undefined = cipherBehaviour(scenario)
            if (behaviour) {
                leftOut.add(behaviour)
                continue
            }
            const expected: string[] = run(crypto, scenario)
            const actual: string[] = run({createCipheriv, createDecipheriv}, scenario)
            if (!sameOutcome(actual, expected)) differences.push(`${JSON.stringify({round, algorithm: scenario.algorithm, decrypt: scenario.decrypt, options: scenario.options, steps: scenario.steps.map((step: Step): string => step.op)})}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
            met[expected[0].startsWith('error') ? 'refused' : 'created']++
            if (expected.some((line: string): boolean => /^final: (buffer|string)/.test(line))) met.finished++
            if (expected.some((line: string): boolean => /^getAuthTag: buffer/.test(line))) met.tags++
            if (expected.some((line: string): boolean => line.includes('unable to authenticate data'))) met.authentication++
            if (expected.some((line: string): boolean => line.includes('Trying to add data in unsupported state'))) met.update++
            if (expected.some((line: string): boolean => line.includes('ERR_CRYPTO_INVALID_STATE'))) met.state++
        }
        for (const [kind, minimum] of Object.entries({created: 4500, refused: 150, finished: 3000, tags: 250, authentication: 250, update: 150, state: 150})) {
            assert.ok(met[kind] >= minimum, `${kind}: ${met[kind]} of ${JSON.stringify(met)}`)
        }
        assert.deepStrictEqual(differences.slice(0, 8), [], `${differences.length} differences`)
        leftOut.report('behaviours of Node.js 24.24 this Node.js lacks')
        assert.ok(leftOut.total < 1500, String(leftOut))
    })

    it('refuse the invalid arguments node:crypto refuses', (): void => {
        const key: Buffer = Buffer.alloc(32, 1)
        const scenarios: Scenario[] = [
            {decrypt: false, algorithm: 'nope', key: key, iv: Buffer.alloc(12), steps: []},
            {decrypt: false, algorithm: 5 as unknown as string, key: key, iv: Buffer.alloc(12), steps: []},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: 5, iv: Buffer.alloc(12), steps: []},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: crypto.createSecretKey(key), iv: Buffer.alloc(12), steps: [{op: 'update', data: 'a'}, {op: 'final'}, {op: 'getAuthTag'}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: 5, steps: []},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: 'abcdefghijkl', steps: [{op: 'update', data: 'abc'}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), options: {authTagLength: '16'}, steps: []},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), options: {authTagLength: null}, steps: [{op: 'final'}, {op: 'getAuthTag'}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), options: {encoding: 5}, steps: []},
            {decrypt: false, algorithm: 'CHACHA20-POLY1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'update', data: 5 as unknown as Buffer}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'update', data: 'abc', inputEncoding: 'hex'}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'update', data: 'abcd', inputEncoding: 'nope'}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'update', data: 'abcd', outputEncoding: 'base64'}, {op: 'update', data: 'a', outputEncoding: 'hex'}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'update', data: 'abcd', outputEncoding: 'nope'}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'setAAD', data: Buffer.alloc(2), options: {plaintextLength: -2}}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'setAAD', data: 'ab', options: {encoding: 'hex'}}, {op: 'final'}, {op: 'getAuthTag'}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'setAAD', data: 5 as unknown as Buffer}]},
            {decrypt: true, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'setAuthTag', tag: '00'.repeat(16), encoding: 'hex'}, {op: 'setAuthTag', tag: Buffer.alloc(16)}]},
            {decrypt: true, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'setAuthTag', tag: 5 as unknown as Buffer}]},
            {decrypt: false, algorithm: 'chacha20-poly1305', key: key, iv: Buffer.alloc(12), steps: [{op: 'final'}, {op: 'setAutoPadding', value: true}]},
            {decrypt: false, algorithm: 'aes-128-ccm', key: Buffer.alloc(16), iv: Buffer.alloc(13), options: {authTagLength: 16}, steps: [{op: 'update', data: Buffer.alloc(65536)}]},
            {decrypt: false, algorithm: 'aes-128-ccm', key: Buffer.alloc(16), iv: Buffer.alloc(13), options: {authTagLength: 16}, steps: [{op: 'setAAD', data: Buffer.alloc(1), options: {plaintextLength: 65536}}]},
            {decrypt: false, algorithm: 'AES-128-CCM', key: Buffer.alloc(16), iv: Buffer.alloc(12), steps: []},
            {decrypt: false, algorithm: 'aes-128-ccm', key: Buffer.alloc(16), iv: Buffer.alloc(12), options: {authTagLength: 8}, steps: [{op: 'final'}]},
            {decrypt: true, algorithm: 'aes-128-ccm', key: Buffer.alloc(16), iv: Buffer.alloc(12), options: {authTagLength: 8}, steps: [{op: 'final'}]},
            {decrypt: false, algorithm: 'chacha20', key: key, iv: Buffer.alloc(16), options: {authTagLength: 16}, steps: [{op: 'setAAD', data: Buffer.alloc(1)}]},
            {decrypt: true, algorithm: 'id-aes128-wrap', key: Buffer.alloc(16), iv: Buffer.alloc(8), steps: [{op: 'setAuthTag', tag: Buffer.alloc(16)}]},
            {decrypt: false, algorithm: 'id-aes128-wrap', key: Buffer.alloc(16), iv: null, steps: []}
        ]
        for (const scenario of scenarios) {
            if (cipherBehaviour(scenario)) continue
            assertSameOutcome(run({createCipheriv, createDecipheriv}, scenario), run(crypto, scenario), JSON.stringify(scenario.algorithm) + ' ' + JSON.stringify(scenario.steps))
        }
    })

    it('unwrap with padding only the keys whose length field is within their last block (RFC 5649 §4.2)', (): void => {
        const kek: Buffer = crypto.randomBytes(16)
        const iv: Buffer = Buffer.from('a65959a6', 'hex')
        //A wrapped key of its blocks, its length field as given: one block encrypted alone, more by the W function
        const wrapped = (length: number, plaintext: Buffer): Buffer => {
            const check: Buffer = Buffer.concat([iv, Buffer.alloc(4)])
            check.writeUInt32BE(length, 4)
            if (plaintext.length === 8) {
                const ecb: crypto.Cipher = crypto.createCipheriv('aes-128-ecb', kek, null)
                ecb.setAutoPadding(false)
                return ecb.update(Buffer.concat([check, plaintext]))
            }
            return crypto.createCipheriv('id-aes128-wrap', kek, check).update(plaintext)
        }
        for (const [length, size] of [[0, 8], [1, 8], [8, 8], [9, 8], [8, 16], [9, 16], [16, 16], [17, 16], [15, 16]]) {
            for (const fill of [0, 1]) {
                const plaintext: Buffer = Buffer.alloc(size, fill)
                const scenario: Scenario = {decrypt: true, algorithm: 'id-aes128-wrap-pad', key: kek, iv: iv, steps: [{op: 'update', data: wrapped(length, plaintext)}, {op: 'final'}]}
                assertSameOutcome(run({createCipheriv, createDecipheriv}, scenario), run(crypto, scenario), `${length} ${size} ${fill}`)
            }
        }
    })

    it('carry the overflow of the block counter of ChaCha20 into the nonce, as OpenSSL does', (): void => {
        const key: Buffer = crypto.randomBytes(32)
        for (const counter of [0xffffffff, 0xfffffffe]) {
            const iv: Buffer = crypto.randomBytes(16)
            iv.writeUInt32LE(counter, 0)
            iv.writeUInt32LE(0xffffffff, 4)
            const data: Buffer = crypto.randomBytes(300)
            const expected: Buffer = crypto.createCipheriv('chacha20', key, iv).update(data)
            const cipher = createCipheriv('chacha20', key, iv)
            const actual: Buffer = Buffer.concat([cipher.update(data.subarray(0, 70)) as Buffer, cipher.update(data.subarray(70)) as Buffer])
            assert.strictEqual(actual.toString('hex'), expected.toString('hex'))
        }
    })

    it('give the outputs of the test vectors of RFC 8439, RFC 3610, RFC 3394 and RFC 5649', (): void => {
        //RFC 8439 §2.8.2
        const key: Buffer = Buffer.from('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f', 'hex')
        const aead = createCipheriv('chacha20-poly1305', key, Buffer.from('070000004041424344454647', 'hex'))
        aead.setAAD(Buffer.from('50515253c0c1c2c3c4c5c6c7', 'hex'))
        const text: string = 'Ladies and Gentlemen of the class of \'99: If I could offer you only one tip for the future, sunscreen would be it.'
        const sealed: Buffer = Buffer.concat([aead.update(text) as Buffer, aead.final() as Buffer])
        assert.strictEqual(sealed.subarray(0, 16).toString('hex'), 'd31a8d34648e60db7b86afbc53ef7ec2')
        assert.strictEqual(aead.getAuthTag().toString('hex'), '1ae10b594f09e26a7e902ecbd0600691')
        //RFC 3610, packet vector #1
        const ccm = createCipheriv('aes-128-ccm', Buffer.from('c0c1c2c3c4c5c6c7c8c9cacbcccdcecf', 'hex'), Buffer.from('00000003020100a0a1a2a3a4a5', 'hex'), {authTagLength: 8})
        ccm.setAAD(Buffer.from('0001020304050607', 'hex'), {plaintextLength: 23})
        const ccmOutput: Buffer = Buffer.concat([ccm.update(Buffer.from('08090a0b0c0d0e0f101112131415161718191a1b1c1d1e', 'hex')) as Buffer, ccm.final() as Buffer])
        assert.strictEqual(ccmOutput.toString('hex'), '588c979a61c663d2f066d0c2c0f989806d5f6b61dac384')
        assert.strictEqual(ccm.getAuthTag().toString('hex'), '17e8d12cfdf926e0')
        //RFC 3394 §4.1
        const kw = createCipheriv('id-aes128-wrap', Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'), Buffer.from('a6a6a6a6a6a6a6a6', 'hex'))
        assert.strictEqual((kw.update(Buffer.from('00112233445566778899aabbccddeeff', 'hex')) as Buffer).toString('hex'), '1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5')
        //RFC 5649 §6
        const kek: Buffer = Buffer.from('5840df6e29b02af1ab493b705bf16ea1ae8338f4dcc176a8', 'hex')
        assert.strictEqual((createCipheriv('id-aes192-wrap-pad', kek, Buffer.from('a65959a6', 'hex')).update(Buffer.from('c37b7e6492584340bed12207808941155068f738', 'hex')) as Buffer).toString('hex'), '138bdeaa9b8fa7fc61f97742e72248ee5ae6ae5360d1ae6a5f54f373fa543b6a')
        assert.strictEqual((createCipheriv('id-aes192-wrap-pad', kek, Buffer.from('a65959a6', 'hex')).update(Buffer.from('466f7250617369', 'hex')) as Buffer).toString('hex'), 'afbeb0f07dfbf5419200f2ccb50bb24f')
    })

    it('stream through pipes, as the ciphers of node:crypto do', async (): Promise<void> => {
        const key: Buffer = crypto.randomBytes(32)
        const iv: Buffer = crypto.randomBytes(12)
        const data: Buffer = crypto.randomBytes(10000)
        const {Readable, Writable} = await import('node:stream')
        const {pipeline} = await import('node:stream/promises')
        const chunks: Buffer[] = []
        const cipher = createCipheriv('chacha20-poly1305', key, iv)
        await pipeline(Readable.from([data.subarray(0, 3000), data.subarray(3000)]), cipher, new Writable({
            write(chunk: Buffer, encoding: BufferEncoding, callback: () => void): void {
                chunks.push(chunk)
                callback()
            }
        }))
        const native: crypto.DecipherChaCha20Poly1305 = crypto.createDecipheriv('chacha20-poly1305', key, iv)
        native.setAuthTag(cipher.getAuthTag())
        assert.ok(Buffer.concat([native.update(Buffer.concat(chunks)), native.final()]).equals(data))
    })

    it('give the outputs of the examples of GB/T 32907-2016 for SM4', (): void => {
        const key: Buffer = Buffer.from('0123456789abcdeffedcba9876543210', 'hex')
        const cipher = createCipheriv('sm4-ecb', key, null)
        cipher.setAutoPadding(false)
        assert.strictEqual((cipher.update(key) as Buffer).toString('hex'), '681edf34d206965e86b3e94f536e4246')
        //The plaintext encrypted a million times
        const sm4: Sm4 = new Sm4(key, false)
        const block: Buffer = Buffer.from(key)
        for (let round: number = 0; round < 1000000; round++) sm4.block(block, 0, block, 0)
        assert.strictEqual(block.toString('hex'), '595298c7c6fd271f0402f804c33d3f66')
        const decipher = createDecipheriv('sm4-ecb', key, null)
        decipher.setAutoPadding(false)
        assert.strictEqual((decipher.update(Buffer.from('681edf34d206965e86b3e94f536e4246', 'hex')) as Buffer).toString('hex'), key.toString('hex'))
    })

    it('give the samples of RFC 7253 for AES-OCB', (): void => {
        const key: Buffer = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex')
        for (const [nonce, aad, plaintext, expected] of [
            ['bbaa99887766554433221100', '', '', '785407bfffc8ad9edcc5520ac9111ee6'],
            ['bbaa99887766554433221101', '0001020304050607', '0001020304050607', '6820b3657b6f615a5725bda0d3b4eb3a257c9af1f8f03009'],
            ['bbaa99887766554433221104', '000102030405060708090a0b0c0d0e0f', '000102030405060708090a0b0c0d0e0f', '571d535b60b277188be5147170a9a22c3ad7a4ff3835b8c5701c1ccec8fc3358']
        ]) {
            const cipher = createCipheriv('aes-128-ocb', key, Buffer.from(nonce, 'hex'), {authTagLength: 16})
            cipher.setAAD(Buffer.from(aad, 'hex'))
            const ciphertext: Buffer = Buffer.concat([cipher.update(Buffer.from(plaintext, 'hex')) as Buffer, cipher.final() as Buffer])
            assert.strictEqual(Buffer.concat([ciphertext, cipher.getAuthTag()]).toString('hex'), expected, nonce)
        }
    })

    it('give the outcomes of node:crypto for each name of ARIA and Camellia', (): void => {
        const random = generator(5794)
        //The ciphers of Node.js 24.24 the package does not implement yet (Camellia in CBC-CTS) left out
        const names: string[] = [...crypto.getCiphers().filter((name: string): boolean => /^(aria|camellia)/.test(name) && !NEW_CIPHERS.test(name)), ...HIDDEN_NAMES]
        for (const name of names) {
            const info: crypto.CipherInfo = crypto.getCipherInfo(name)!
            const kind = info.mode === 'ecb' || info.mode === 'cbc' ? 'block' : info.mode === 'gcm' || info.mode === 'ccm' ? info.mode : 'stream'
            const cipher = {name: name, key: info.keyLength, iv: info.ivLength ?? 0, kind: kind as 'block'}
            for (let round: number = 0; round < 12; round++) {
                const scenario: Scenario | undefined = round % 2 ? scenarioOf(random, cipher) : decryptionOf(random, cipher)
                if (!scenario) continue
                //Node.js first: once the package read an empty input's buffer, node:crypto gives OpenSSL a null pointer for it,
                //which CCM takes for its end
                if (cipherBehaviour(scenario)) continue
                const expected: string[] = run(crypto, scenario)
                assertSameOutcome(run({createCipheriv, createDecipheriv}, scenario), expected, `${name} ${round}`)
            }
        }
    })

    it('give the outcomes of node:crypto under the object identifiers of AES-CCM, the AES key wraps, AES-XTS and AES-CFB', (): void => {
        const random = generator(3394)
        const identifiers: [string, typeof CIPHERS[number]['kind']][] = [
            ...[0, 20, 40].flatMap((arc: number): [string, typeof CIPHERS[number]['kind']][] => [
                [`2.16.840.1.101.3.4.1.${arc + 4}`, 'stream'], [`2.16.840.1.101.3.4.1.${arc + 5}`, 'wrap'],
                [`2.16.840.1.101.3.4.1.${arc + 7}`, 'ccm'], [`2.16.840.1.101.3.4.1.${arc + 8}`, 'wrap-pad']
            ]),
            ['1.3.111.2.1619.0.1.1', 'xts'], ['1.3.111.2.1619.0.1.2', 'xts']
        ]
        for (const [name, kind] of identifiers) {
            const info: crypto.CipherInfo = crypto.getCipherInfo(name)!
            assert.ok(hasCipher(name), name)
            assert.deepStrictEqual(plainInfo(getCipherInfo(name)), plainInfo(crypto.getCipherInfo(name)), name)
            const cipher = {name: name, key: info.keyLength, iv: info.ivLength ?? 0, kind: kind}
            for (let round: number = 0; round < 12; round++) {
                const scenario: Scenario | undefined = round % 2 ? scenarioOf(random, cipher) : decryptionOf(random, cipher)
                if (!scenario) continue
                if (cipherBehaviour(scenario)) continue
                const expected: string[] = run(crypto, scenario)
                assertSameOutcome(run({createCipheriv, createDecipheriv}, scenario), expected, `${name} ${round}`)
            }
        }
        //Not listed, as node:crypto does not list them
        assert.ok(!getCiphers().some((name: string): boolean => /^\d+(\.\d+)+$/.test(name)))
    })

    it('give the outputs of the examples of RFC 5794 for ARIA and RFC 3713 for Camellia', (): void => {
        for (const [name, key, plaintext, expected] of [
            ['aria-128-ecb', '000102030405060708090a0b0c0d0e0f', '00112233445566778899aabbccddeeff', 'd718fbd6ab644c739da95f3be6451778'],
            ['aria-192-ecb', '000102030405060708090a0b0c0d0e0f1011121314151617', '00112233445566778899aabbccddeeff', '26449c1805dbe7aa25a468ce263a9e79'],
            ['aria-256-ecb', '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f', '00112233445566778899aabbccddeeff', 'f92bd7c79fb72e2f2b8f80c1972d24fc'],
            ['camellia-128-ecb', '0123456789abcdeffedcba9876543210', '0123456789abcdeffedcba9876543210', '67673138549669730857065648eabe43'],
            ['camellia-192-ecb', '0123456789abcdeffedcba98765432100011223344556677', '0123456789abcdeffedcba9876543210', 'b4993401b3e996f84ee5cee7d79b09b9'],
            ['camellia-256-ecb', '0123456789abcdeffedcba987654321000112233445566778899aabbccddeeff', '0123456789abcdeffedcba9876543210', '9acc237dff16d76c20ef7c919e3a7509']
        ]) {
            const cipher = createCipheriv(name, Buffer.from(key, 'hex'), null)
            cipher.setAutoPadding(false)
            assert.strictEqual((cipher.update(Buffer.from(plaintext, 'hex')) as Buffer).toString('hex'), expected, name)
            const decipher = createDecipheriv(name, Buffer.from(key, 'hex'), null)
            decipher.setAutoPadding(false)
            assert.strictEqual((decipher.update(Buffer.from(expected, 'hex')) as Buffer).toString('hex'), plaintext, name)
        }
    })

    it('count the blocks of GCM modulo 2^32, as OpenSSL does', (): void => {
        //IVs of 16 bytes whose first counter is 525 (AES) and 98 (ARIA) blocks before 2^32, under the key 00..0f
        const key: Buffer = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex')
        const data: Buffer = crypto.randomBytes(16 * 700 + 5)
        for (const [name, iv] of [['aes-128-gcm', '000000000000000000000000001a2ee0'], ['aria-128-gcm', '000000000000000000000000000dbab8']]) {
            const native: crypto.CipherGCM = crypto.createCipheriv(name as crypto.CipherGCMTypes, key, Buffer.from(iv, 'hex'))
            const expected: Buffer = Buffer.concat([native.update(data), native.final(), native.getAuthTag()])
            //AES-GCM of the mode here on the runtime's AES, ARIA-GCM of the package
            if (name === 'aes-128-gcm') {
                const handle: GcmCipher = new GcmCipher({name: name, decrypt: false, key: key, iv: Buffer.from(iv, 'hex'), authTagLength: -1}, 16, (k: Uint8Array): NativeAesBlock => new NativeAesBlock(k))
                assert.strictEqual(Buffer.concat([handle.update(data.subarray(0, 3000)), handle.update(data.subarray(3000)), handle.final(), handle.getAuthTag()!]).toString('hex'), expected.toString('hex'), name)
            } else {
                const cipher = createCipheriv(name, key, Buffer.from(iv, 'hex'))
                assert.strictEqual(Buffer.concat([cipher.update(data) as Buffer, cipher.final() as Buffer, cipher.getAuthTag()]).toString('hex'), expected.toString('hex'), name)
            }
        }
    })

    it('list their names and give their information as node:crypto does', (): void => {
        const names: string[] = crypto.getCiphers().filter((name: string): boolean => /^(aes-(128|192|256)-(ccm|cfb|cfb1|cfb8|ocb|xts|wrap|wrap-pad)|id-aes(128|192|256)-(ccm|wrap|wrap-pad)|aes(128|192|256)-wrap(-pad)?|chacha20(-poly1305)?|sm4(-(ecb|cbc|cfb|ofb|ctr|cfb128|ofb128))?|aria-(128|192|256)-(ecb|cbc|cfb|cfb1|cfb8|ofb|ctr|ccm|gcm)|aria(128|192|256)|camellia-(128|192|256)-(ecb|cbc|cfb|cfb1|cfb8|ofb|ctr)|camellia(128|192|256))$/i.test(name))
        //The names each lists are ciphers of the other (which of its names a cipher is listed by, and their case, are
        //not compared: Node.js 24.24 lists the names of the provider of OpenSSL, in lower case)
        for (const name of names) assert.ok(getCipherInfo(name), `listed by node:crypto: ${name}`)
        for (const name of getCiphers()) assert.ok(crypto.getCipherInfo(name), `listed by the package: ${name}`)
        assert.ok(getCiphers().length >= 80, String(getCiphers().length))
        for (const name of names) {
            assert.deepStrictEqual(plainInfo(getCipherInfo(name)), plainInfo(crypto.getCipherInfo(name)), name)
            assert.deepStrictEqual(plainInfo(getCipherInfo(name.toUpperCase())), plainInfo(crypto.getCipherInfo(name.toUpperCase())), name)
            assert.deepStrictEqual(plainInfo(getCipherInfo(crypto.getCipherInfo(name)!.nid)), plainInfo(crypto.getCipherInfo(crypto.getCipherInfo(name)!.nid)), name)
            for (const ivLength of [...REFERENCE.cipherInfoRangeChecked ? [] : [-1], 0, 1, 4, 7, 8, 12, 13, 14, 16, 128, 129, 1000].filter((length: number): boolean => GCM_IV_UNCHECKED || crypto.getCipherInfo(name)!.mode !== 'gcm' || (length >= 1 && length <= 128))) assert.deepStrictEqual(plainInfo(getCipherInfo(name, {ivLength})), plainInfo(crypto.getCipherInfo(name, {ivLength})), `${name} ${ivLength}`)
            for (const keyLength of [16, 24, 32]) assert.deepStrictEqual(plainInfo(getCipherInfo(name, {keyLength})), plainInfo(crypto.getCipherInfo(name, {keyLength})), `${name} ${keyLength}`)
        }
        //The other names and the object identifiers of SM4, ARIA and Camellia, which OpenSSL takes and does not list
        for (const name of ['sm4-cfb128', '1.2.156.10197.1.104.1', '1.2.156.10197.1.104.2', '1.2.156.10197.1.104.3', '1.2.156.10197.1.104.4', '1.2.156.10197.1.104.7', ...HIDDEN_NAMES]) assert.deepStrictEqual(plainInfo(getCipherInfo(name)), plainInfo(crypto.getCipherInfo(name)), name)
        assert.strictEqual(getCipherInfo('aes-128-gcm'), undefined)
        assert.strictEqual(hasCipher('ID-AES128-WRAP'), true)
        assert.strictEqual(hasCipher('id-aes128-GCM'), false)
    })
})
