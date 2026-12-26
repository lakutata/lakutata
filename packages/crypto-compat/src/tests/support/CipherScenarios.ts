import crypto from 'node:crypto'

/**
 * The scenarios of the ciphers: random uses (mostly valid, with invalid arguments and misuses) and decryptions of what the
 * native ciphers encrypted, run on an implementation call by call. Shared by Ciphers.spec and by the comparison run in
 * an executable compiled by Bun (its digest against the one of Node.js).
 */

/**
 * A step of a scenario, run on a cipher object
 */
export type Step =
    | { op: 'update', data: Buffer | string, inputEncoding?: string, outputEncoding?: string }
    | { op: 'final', outputEncoding?: string }
    | { op: 'setAAD', data: Buffer | string, options?: Record<string, unknown> }
    | { op: 'getAuthTag' }
    | { op: 'setAuthTag', tag: Buffer | string, encoding?: string }
    | { op: 'setAutoPadding', value?: boolean }

/**
 * A scenario: the creation of a cipher object, then its steps
 */
export interface Scenario {
    decrypt: boolean
    algorithm: string
    key: unknown
    iv: unknown
    options?: Record<string, unknown>
    steps: Step[]
}

/**
 * The creation functions of an implementation
 */
export interface Implementation {
    createCipheriv: (...args: any[]) => any
    createDecipheriv: (...args: any[]) => any
}

/**
 * The outcome of a call: its result, or its error (class, code, message)
 * @param call
 */
export function outcome(call: () => unknown): string {
    try {
        const result: unknown = call()
        if (Buffer.isBuffer(result)) return `buffer ${result.toString('hex')}`
        if (typeof result === 'string') return `string ${JSON.stringify(result)}`
        if (result && typeof result === 'object') return 'this'
        return `value ${String(result)}`
    } catch (error: unknown) {
        const {name, code, message} = error as Error & { code?: string }
        return `error ${name} ${code} ${message}`
    }
}

/**
 * The outcomes of a scenario with the errors of node:crypto for the data after the end of a cipher made alike: Node.js
 * reads OpenSSL's queue of errors for them, which may hold a stale error of an earlier call (a cipher created with an
 * invalid key, in another scenario), so their message is that error's or its own ("Trying to add data in unsupported
 * state")
 * @param scenario
 * @param outcomes
 */
export function afterFinalNormalized(scenario: Scenario, outcomes: string[]): string[] {
    let ended: boolean = false
    return outcomes.map((outcome: string, index: number): string => {
        const step: Step | undefined = scenario.steps[index - 1]
        const normalized: string = ended && step?.op === 'update' && outcome.startsWith('update: error Error ') ? 'update: error after the end' : outcome
        if (step?.op === 'final') ended = true
        return normalized
    })
}

/**
 * The outcomes of a scenario, up to its first error (after an error, the state of OpenSSL is not reproduced)
 * @param implementation
 * @param scenario
 */
export function run(implementation: Implementation, scenario: Scenario): string[] {
    let cipher: any
    const outcomes: string[] = [outcome((): unknown => cipher = (scenario.decrypt ? implementation.createDecipheriv : implementation.createCipheriv)(scenario.algorithm, scenario.key, scenario.iv, scenario.options))]
    if (outcomes[0].startsWith('error')) return outcomes
    for (const step of scenario.steps) {
        const result: string = outcome((): unknown => {
            switch (step.op) {
                case 'update':
                    return cipher.update(step.data, step.inputEncoding, step.outputEncoding)
                case 'final':
                    return cipher.final(step.outputEncoding)
                case 'setAAD':
                    return cipher.setAAD(step.data, step.options)
                case 'getAuthTag':
                    return typeof cipher.getAuthTag === 'function' ? cipher.getAuthTag() : 'no method'
                case 'setAuthTag':
                    return typeof cipher.setAuthTag === 'function' ? cipher.setAuthTag(step.tag, step.encoding) : 'no method'
                case 'setAutoPadding':
                    return cipher.setAutoPadding(step.value)
            }
        })
        outcomes.push(`${step.op}: ${result}`)
        if (result.startsWith('error')) break
    }
    return outcomes
}

/**
 * A pseudo-random generator, seeded (mulberry32)
 * @param seed
 */
export function generator(seed: number): { int: (limit: number) => number, pick: <T>(items: readonly T[]) => T, chance: (p: number) => boolean, bytes: (length: number) => Buffer } {
    let state: number = seed >>> 0
    const next = (): number => {
        state = (state + 0x6D2B79F5) | 0
        let t: number = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const int = (limit: number): number => Math.floor(next() * limit)
    return {
        int: int,
        pick: <T>(items: readonly T[]): T => items[int(items.length)],
        chance: (p: number): boolean => next() < p,
        bytes: (length: number): Buffer => Buffer.from(Array.from({length: length}, (): number => int(256)))
    }
}

/**
 * The ciphers tested, with their key and IV lengths
 */
export const CIPHERS: { name: string, key: number, iv: number, kind: 'aead' | 'ccm' | 'gcm' | 'ocb' | 'xts' | 'stream' | 'wrap' | 'wrap-pad' | 'block' }[] = [
    {name: 'chacha20-poly1305', key: 32, iv: 12, kind: 'aead'},
    {name: 'chacha20', key: 32, iv: 16, kind: 'stream'},
    ...[16, 24, 32].flatMap((key: number) => [
        {name: `aes-${key * 8}-ccm`, key: key, iv: 12, kind: 'ccm' as const},
        {name: `id-aes${key * 8}-CCM`, key: key, iv: 12, kind: 'ccm' as const},
        {name: `id-aes${key * 8}-wrap`, key: key, iv: 8, kind: 'wrap' as const},
        {name: `aes${key * 8}-wrap`, key: key, iv: 8, kind: 'wrap' as const},
        {name: `id-aes${key * 8}-wrap-pad`, key: key, iv: 4, kind: 'wrap-pad' as const},
        {name: `aes${key * 8}-wrap-pad`, key: key, iv: 4, kind: 'wrap-pad' as const}
    ]),
    //AES-OCB
    {name: 'aes-128-ocb', key: 16, iv: 12, kind: 'ocb'},
    {name: 'aes-192-ocb', key: 24, iv: 12, kind: 'ocb'},
    {name: 'aes-256-ocb', key: 32, iv: 12, kind: 'ocb'},
    //AES-XTS
    {name: 'aes-128-xts', key: 32, iv: 16, kind: 'xts'},
    {name: 'aes-256-xts', key: 64, iv: 16, kind: 'xts'},
    //AES in CFB, CFB1 and CFB8 (on the runtime's ECB)
    {name: 'aes-128-cfb1', key: 16, iv: 16, kind: 'stream'},
    {name: 'aes-192-cfb', key: 24, iv: 16, kind: 'stream'},
    {name: 'aes-192-cfb8', key: 24, iv: 16, kind: 'stream'},
    {name: 'aes-256-cfb1', key: 32, iv: 16, kind: 'stream'},
    {name: 'aes-128-cfb8', key: 16, iv: 16, kind: 'stream'},
    //SM4: ECB and CBC with their padding, the other modes as streams, under their names and identifiers
    {name: 'sm4-ecb', key: 16, iv: 0, kind: 'block'},
    {name: '1.2.156.10197.1.104.1', key: 16, iv: 0, kind: 'block'},
    {name: 'sm4-cbc', key: 16, iv: 16, kind: 'block'},
    {name: 'sm4', key: 16, iv: 16, kind: 'block'},
    {name: 'SM4-CBC', key: 16, iv: 16, kind: 'block'},
    {name: 'sm4-cfb', key: 16, iv: 16, kind: 'stream'},
    {name: 'sm4-cfb128', key: 16, iv: 16, kind: 'stream'},
    {name: 'sm4-ofb', key: 16, iv: 16, kind: 'stream'},
    {name: 'sm4-ofb128', key: 16, iv: 16, kind: 'stream'},
    {name: 'sm4-ctr', key: 16, iv: 16, kind: 'stream'},
    {name: '1.2.156.10197.1.104.7', key: 16, iv: 16, kind: 'stream'},
    //ARIA: ECB and CBC with each length of key (their decryption), the stream modes, GCM and CCM, under their names and
    //identifiers
    {name: 'aria-128-ecb', key: 16, iv: 0, kind: 'block'},
    {name: 'aria-192-ecb', key: 24, iv: 0, kind: 'block'},
    {name: 'aria-256-cbc', key: 32, iv: 16, kind: 'block'},
    {name: 'aria192', key: 24, iv: 16, kind: 'block'},
    {name: '1.2.410.200046.1.1.2', key: 16, iv: 16, kind: 'block'},
    {name: 'aria-128-cfb', key: 16, iv: 16, kind: 'stream'},
    {name: 'aria-256-cfb1', key: 32, iv: 16, kind: 'stream'},
    {name: 'aria-192-cfb8', key: 24, iv: 16, kind: 'stream'},
    {name: 'aria-128-ofb', key: 16, iv: 16, kind: 'stream'},
    {name: 'ARIA-256-CTR', key: 32, iv: 16, kind: 'stream'},
    {name: 'aria-128-gcm', key: 16, iv: 12, kind: 'gcm'},
    {name: 'aria-256-gcm', key: 32, iv: 12, kind: 'gcm'},
    {name: '1.2.410.200046.1.1.35', key: 24, iv: 12, kind: 'gcm'},
    {name: 'aria-128-ccm', key: 16, iv: 12, kind: 'ccm'},
    {name: 'aria-256-ccm', key: 32, iv: 12, kind: 'ccm'},
    //Camellia: the same
    {name: 'camellia-128-ecb', key: 16, iv: 0, kind: 'block'},
    {name: 'camellia-256-ecb', key: 32, iv: 0, kind: 'block'},
    {name: 'camellia-192-cbc', key: 24, iv: 16, kind: 'block'},
    {name: 'camellia128', key: 16, iv: 16, kind: 'block'},
    {name: '1.2.392.200011.61.1.1.1.4', key: 32, iv: 16, kind: 'block'},
    {name: 'camellia-128-cfb', key: 16, iv: 16, kind: 'stream'},
    {name: 'camellia-192-cfb1', key: 24, iv: 16, kind: 'stream'},
    {name: 'camellia-256-cfb8', key: 32, iv: 16, kind: 'stream'},
    {name: 'camellia-256-ofb', key: 32, iv: 16, kind: 'stream'},
    {name: '0.3.4401.5.3.1.9.49', key: 32, iv: 16, kind: 'stream'}
]

/**
 * The IV lengths of GCM the scenarios take (1 to 128 bytes; 12 the most)
 */
const GCM_IVS: number[] = [1, 7, 12, 12, 12, 12, 16, 17, 60, 128]

/**
 * The tag lengths of GCM (4, 8, and 12 to 16 bytes)
 */
const GCM_TAGS: number[] = [4, 8, 12, 13, 14, 15, 16, 16, 16]

/**
 * A random scenario of a cipher: mostly valid uses, with invalid arguments and misuses now and then
 * @param random
 * @param cipher
 */
export function scenarioOf(random: ReturnType<typeof generator>, cipher: typeof CIPHERS[number]): Scenario {
    const keyLength: number = random.chance(0.06) ? random.pick([0, 15, 16, 24, 31, 32, 33]) : cipher.key
    const ivLength: number = random.chance(0.08) ? random.pick([0, 4, 6, 7, 8, 11, 12, 13, 14, 16, ...cipher.kind === 'gcm' ? [129, 200] : []]) : cipher.kind === 'ccm' ? random.pick([7, 8, 10, 11, 12, 13]) : cipher.kind === 'ocb' ? random.pick([1, 7, 12, 12, 15]) : cipher.kind === 'gcm' ? random.pick(GCM_IVS) : cipher.iv
    const key: unknown = random.chance(0.1) ? random.bytes(keyLength).toString('hex') : random.bytes(keyLength)
    const options: Record<string, unknown> = {...random.chance(0.1) && typeof key === 'string' ? {encoding: 'hex'} : {}}
    if (typeof key === 'string' && !options.encoding) options.encoding = 'hex'
    if (cipher.kind === 'ccm') options.authTagLength = random.chance(0.06) ? random.pick([undefined, 0, 5, 18, 3]) : random.pick([4, 6, 8, 10, 12, 14, 16])
    else if (cipher.kind === 'ocb') options.authTagLength = random.chance(0.06) ? random.pick([undefined, 0, 17]) : random.pick([1, 4, 8, 12, 15, 16, 16, 16])
    else if (cipher.kind === 'aead' && random.chance(0.5)) options.authTagLength = random.chance(0.06) ? random.pick([0, 17, 1.5, -1]) : 1 + random.int(16)
    else if (cipher.kind === 'gcm' && random.chance(0.5)) options.authTagLength = random.chance(0.1) ? random.pick([0, 1, 5, 9, 11, 17]) : random.pick(GCM_TAGS)
    const iv: unknown = random.chance(0.03) ? null : random.bytes(ivLength)
    const steps: Step[] = []
    const encodings: string[] = ['hex', 'base64', 'latin1', 'utf8']
    const data = (length: number): { data: Buffer | string, inputEncoding?: string } => {
        if (random.chance(0.15)) {
            const encoding: string = random.pick(encodings)
            return {data: random.bytes(length).toString(encoding as BufferEncoding), inputEncoding: encoding}
        }
        return {data: random.bytes(length)}
    }
    const outputEncoding: string | undefined = random.chance(0.15) ? random.pick(['hex', 'base64', 'latin1']) : undefined
    if (cipher.kind === 'aead' || cipher.kind === 'gcm' || cipher.kind === 'ocb' || cipher.kind === 'stream') {
        const count: number = random.int(6)
        if (random.chance(0.5)) steps.push({op: 'setAAD', data: random.bytes(random.int(40))})
        for (let index: number = 0; index < count; index++) {
            if (random.chance(0.1)) steps.push({op: 'setAAD', data: random.bytes(random.int(20))})
            steps.push({op: 'update', ...data(random.pick([0, 1, 7, 15, 16, 17, 63, 64, 65, 100, 300])), outputEncoding: outputEncoding})
        }
    } else if (cipher.kind === 'ccm') {
        const length: number = random.pick([0, 1, 15, 16, 17, 40, 100])
        const aad = (): Step => ({op: 'setAAD', data: random.bytes(random.pick([0, 1, 16, 30, 300])), options: random.chance(0.1) ? {} : {plaintextLength: random.chance(0.1) ? length + 1 : length}})
        if (random.chance(0.6)) steps.push(aad())
        //The misuses OpenSSL takes: the additional data again, after the message, an empty message after the message
        if (random.chance(0.1)) steps.push(aad())
        if (random.chance(0.9)) steps.push({op: 'update', ...data(length), outputEncoding: outputEncoding})
        if (random.chance(0.1)) steps.push(aad())
        if (random.chance(0.1)) steps.push({op: 'update', data: random.chance(0.5) ? Buffer.alloc(0) : random.bytes(3)})
    } else if (cipher.kind === 'xts') {
        //Each update a data unit (16 bytes at least); now and then two equal halves of the key
        if (random.chance(0.05) && key instanceof Buffer) key.copy(key, cipher.key / 2, 0, cipher.key / 2)
        for (let index: number = random.int(4); index >= 0; index--) steps.push({op: 'update', ...data(random.pick([0, 5, 15, 16, 17, 31, 32, 37, 64, 100, 513])), outputEncoding: outputEncoding})
    } else if (cipher.kind === 'block') {
        if (random.chance(0.3)) steps.push({op: 'setAutoPadding', value: random.chance(0.3)})
        for (let index: number = random.int(6); index > 0; index--) steps.push({op: 'update', ...data(random.pick([0, 1, 7, 15, 16, 17, 31, 32, 33, 48, 64, 100])), outputEncoding: outputEncoding})
    } else {
        const lengths: number[] = cipher.kind === 'wrap' ? [16, 24, 32, 40, 8, 12, 0] : [1, 5, 8, 9, 16, 20, 33, 0]
        for (let index: number = random.int(3); index >= 0; index--) steps.push({op: 'update', data: random.bytes(random.pick(lengths)), outputEncoding: outputEncoding})
    }
    if (random.chance(0.1)) steps.push({op: 'getAuthTag'})
    if (random.chance(0.05)) steps.push({op: 'setAutoPadding', value: random.chance(0.5)})
    if (random.chance(0.95)) steps.push({op: 'final', outputEncoding: outputEncoding})
    if (random.chance(0.8)) steps.push({op: 'getAuthTag'})
    if (random.chance(0.1)) steps.push(random.pick([{op: 'final'}, {op: 'update', data: Buffer.alloc(1)}, {op: 'setAAD', data: Buffer.alloc(1)}, {op: 'setAutoPadding', value: true}] as Step[]))
    return {decrypt: false, algorithm: cipher.name, key: key, iv: iv, options: options, steps: steps}
}

/**
 * A random decryption of what the native cipher encrypted: the data split, the tag set before or after, the tag or
 * the data altered now and then
 * @param random
 * @param cipher
 */
export function decryptionOf(random: ReturnType<typeof generator>, cipher: typeof CIPHERS[number]): Scenario | undefined {
    const key: Buffer = random.bytes(cipher.key)
    const iv: Buffer = random.bytes(cipher.kind === 'ccm' ? random.pick([7, 9, 12, 13]) : cipher.kind === 'ocb' ? random.pick([1, 8, 12, 15]) : cipher.kind === 'gcm' ? random.pick(GCM_IVS) : cipher.iv)
    const options: Record<string, unknown> = cipher.kind === 'ccm' || cipher.kind === 'ocb' ? {authTagLength: random.pick([4, 8, 12, 16])} : (cipher.kind === 'aead' || cipher.kind === 'gcm') && random.chance(0.3) ? {authTagLength: cipher.kind === 'gcm' ? random.pick(GCM_TAGS) : 1 + random.int(16)} : {}
    const authenticated: boolean = cipher.kind === 'aead' || cipher.kind === 'ccm' || cipher.kind === 'gcm' || cipher.kind === 'ocb'
    //A block cipher encrypted with its padding, or without on whole blocks
    const padded: boolean = cipher.kind !== 'block' || random.chance(0.7)
    const plaintext: Buffer = random.bytes(cipher.kind === 'wrap' ? 8 * (2 + random.int(5)) : cipher.kind === 'wrap-pad' ? 1 + random.int(40) : cipher.kind === 'xts' ? random.pick([16, 17, 31, 33, 64, 200]) : !padded ? 16 * random.int(5) : random.pick([0, 1, 16, 33, 64, 200]))
    const aad: Buffer | undefined = authenticated && random.chance(0.6) ? random.bytes(random.pick([1, 16, 30])) : undefined
    const encrypt: crypto.Cipher = crypto.createCipheriv(cipher.name, key, iv, options as unknown as crypto.CipherCCMOptions)
    if (!padded) encrypt.setAutoPadding(false)
    if (aad) (encrypt as crypto.CipherCCM).setAAD(aad, {plaintextLength: plaintext.length})
    let ciphertext: Buffer = Buffer.concat([encrypt.update(plaintext), encrypt.final()])
    let tag: Buffer | undefined = authenticated ? (encrypt as crypto.CipherCCM).getAuthTag() : undefined
    //GCM: a tag cut short when no length was given (the decryption compares its bytes), now and then of another
    //length than the one given
    if (tag && cipher.kind === 'gcm' && options.authTagLength === undefined && random.chance(0.3)) tag = tag.subarray(0, random.pick(GCM_TAGS))
    if (tag && cipher.kind === 'gcm' && options.authTagLength !== undefined && random.chance(0.05)) tag = Buffer.concat([tag, Buffer.alloc(1)]).subarray(0, random.pick([4, 8, 12, 16, 17]))
    if (random.chance(0.15) && ciphertext.length) {
        ciphertext = Buffer.from(ciphertext)
        ciphertext[random.int(ciphertext.length)] ^= 1 << random.int(8)
    }
    if (tag && random.chance(0.15)) {
        tag = Buffer.from(tag)
        tag[random.int(tag.length)] ^= 1
    }
    const steps: Step[] = []
    //Decrypted with the padding it was encrypted with, now and then without (the padding then in the plaintext)
    if (cipher.kind === 'block' && (!padded || random.chance(0.1))) steps.push({op: 'setAutoPadding', value: false})
    const tagFirst: boolean = random.chance(0.8)
    if (tag && tagFirst && random.chance(0.95)) steps.push({op: 'setAuthTag', tag: random.chance(0.1) ? tag.toString('hex') : tag, encoding: undefined})
    if (aad) steps.push({op: 'setAAD', data: aad, options: {plaintextLength: plaintext.length}})
    if (cipher.kind === 'ccm' || cipher.kind === 'wrap' || cipher.kind === 'wrap-pad' || cipher.kind === 'xts') {
        if (cipher.kind === 'ccm' && random.chance(0.05)) steps.push({op: 'update', data: Buffer.alloc(0)})
        steps.push({op: 'update', data: ciphertext})
        if (random.chance(0.05)) steps.push({op: 'update', data: ciphertext})
    } else {
        let offset: number = 0
        while (offset < ciphertext.length) {
            const length: number = 1 + random.int(80)
            steps.push({op: 'update', data: ciphertext.subarray(offset, offset + length)})
            offset += length
        }
    }
    if (tag && !tagFirst) steps.push({op: 'setAuthTag', tag: tag})
    //The additional data after the message: refused once a CCM decryption succeeded
    if (aad && random.chance(0.1)) steps.push({op: 'setAAD', data: aad, options: {plaintextLength: plaintext.length}})
    steps.push({op: 'final'})
    if (random.chance(0.1)) steps.push({op: 'setAuthTag', tag: Buffer.alloc(16)})
    return {decrypt: true, algorithm: cipher.name, key: key, iv: iv, options: options, steps: steps}
}

/**
 * The seeded scenarios of a comparison: encryptions and decryptions alternating
 * @param seed
 * @param count
 */
export function* seededScenarios(seed: number, count: number): Generator<Scenario> {
    const random = generator(seed)
    for (let round: number = 0; round < count; round++) {
        const cipher = random.pick(CIPHERS)
        const scenario: Scenario | undefined = round % 2 ? scenarioOf(random, cipher) : decryptionOf(random, cipher)
        if (scenario) yield scenario
    }
}
