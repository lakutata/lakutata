/**
 * Seeded scenarios of the digests of the package (SM3, SHA-3, SHAKE, BLAKE2), run by one evaluator through two node:crypto and compared:
 * Node.js and the patch (in Node.js by the test of this package, the patch given a node:crypto whose getHashes()
 * leaves SM3 out; in an executable compiled by Bun by the test of the builder). Hash and Hmac objects (created in every
 * way, updated with strings and views in their encodings, digested, copied, written as streams), crypto.hash(),
 * getHashes(), and their errors (class, name, code, message).
 */

/**
 * A value given to a call: data in an encoding or a view, or another value
 */
export type ScenarioValue = { text: string, encoding?: string } | { hex: string, view: string } | { value: unknown } | { secret: string } | { privateKey: true }

/**
 * A step of a scenario on the object it made (or its copy)
 */
export interface HashStep {
    op: 'update' | 'digest' | 'copy' | 'write' | 'end'
    target?: number
    data?: ScenarioValue
    encoding?: unknown
    options?: unknown
}

/**
 * A scenario: how its object is made, then its steps
 */
export interface HashScenario {
    make: 'createHash' | 'createHmac' | 'Hash' | 'newHash' | 'Hmac' | 'hash'
    algorithm: unknown
    key?: ScenarioValue
    options?: unknown
    input?: ScenarioValue
    steps: HashStep[]
}

/**
 * The evaluator, as source: run(crypto, scenarios) gives a promise of the results (a list of strings for each
 * scenario: the values of its steps, or their errors)
 */
export const HASH_EVALUATOR: string = `async (crypto, scenarios) => {
    const decode = (value) => {
        if (value === undefined) return undefined
        if ('text' in value) return value.text
        if ('secret' in value) return crypto.createSecretKey(Buffer.from(value.secret, 'hex'))
        if ('privateKey' in value) return crypto.generateKeyPairSync('ed25519').privateKey
        if ('value' in value) return value.value
        const bytes = Buffer.from(value.hex, 'hex')
        const copy = new Uint8Array(bytes)
        switch (value.view) {
            case 'Buffer': return bytes
            case 'DataView': return new DataView(copy.buffer)
            case 'Float32Array': return new Float32Array(copy.buffer, 0, copy.length >> 2)
            case 'ArrayBuffer': return copy.buffer
            default: return copy
        }
    }
    const show = (value) => Buffer.isBuffer(value) ? 'buffer:' + value.toString('hex') : typeof value === 'string' ? 'string:' + value : value && typeof value === 'object' ? 'object:' + (value === undefined ? '' : Object.getPrototypeOf(value)?.constructor?.name) : String(value)
    const failure = (error) => 'error:' + error?.constructor?.name + ' ' + error?.code + ' ' + error?.message
    const results = []
    for (const scenario of scenarios) {
        const out = []
        const objects = []
        try {
            const key = decode(scenario.key)
            if (scenario.make === 'hash') out.push(show(crypto.hash(scenario.algorithm, decode(scenario.input), scenario.options)))
            else if (scenario.make === 'createHash') objects.push(crypto.createHash(scenario.algorithm, scenario.options))
            else if (scenario.make === 'createHmac') objects.push(crypto.createHmac(scenario.algorithm, key, scenario.options))
            else if (scenario.make === 'Hash') objects.push(crypto.Hash(scenario.algorithm, scenario.options))
            else if (scenario.make === 'newHash') objects.push(new crypto.Hash(scenario.algorithm, scenario.options))
            else objects.push(new crypto.Hmac(scenario.algorithm, key, scenario.options))
            if (objects.length) out.push('made:' + (objects[0] instanceof crypto.Hash) + (objects[0] instanceof crypto.Hmac) + Object.getPrototypeOf(objects[0]).constructor.name)
        } catch (error) {
            out.push(failure(error))
            results.push(out)
            continue
        }
        const streamed = []
        const listen = (object, label) => {
            object.on('data', (chunk) => streamed.push(label + show(chunk)))
            object.on('error', (error) => streamed.push(label + 'stream ' + failure(error)))
        }
        for (const object of objects) listen(object, '')
        for (const step of scenario.steps) {
            const object = objects[Math.min(step.target ?? 0, objects.length - 1)]
            try {
                if (step.op === 'update') out.push(show(object.update(decode(step.data), step.encoding) === object))
                else if (step.op === 'digest') out.push(show(object.digest(step.encoding)))
                else if (step.op === 'copy') { const copy = object.copy(step.options); listen(copy, 'copy '); objects.push(copy); out.push('copied') }
                else if (step.op === 'write') out.push(show(object.write(decode(step.data), step.encoding)))
                else { object.end(); out.push('ended') }
            } catch (error) {
                out.push(failure(error))
            }
        }
        await new Promise((resolve) => setImmediate(resolve))
        await new Promise((resolve) => setImmediate(resolve))
        out.push('streamed:' + streamed.join(','))
        results.push(out)
    }
    return results
}`

/**
 * The seeded scenarios
 * @param seed
 * @param count
 */
export function hashScenarios(seed: number, count: number): HashScenario[] {
    const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]
    const bytes = (length: number): string => Buffer.from(Array.from({length: length}, (): number => Math.floor(random() * 256))).toString('hex')
    const sm3Names: unknown[] = ['sm3', 'SM3', 'RSA-SM3', 'rsa-sm3', 'sm3WithRSAEncryption', 'Sm3', '1.2.156.10197.1.401']
    const otherNames: unknown[] = [
        'sha3-224', 'sha3-256', 'SHA3-256', 'sha3-384', 'sha3-512', 'RSA-SHA3-256', 'id-rsassa-pkcs1-v1_5-with-sha3-512', '2.16.840.1.101.3.4.2.8',
        'shake128', 'shake256', 'SHAKE128', 'shake-256', '2.16.840.1.101.3.4.2.11', 'shake128', 'shake256',
        'blake2b512', 'BLAKE2b512', 'blake2b-512', 'blake2s256', 'blake2s-256', '1.3.6.1.4.1.1722.12.2.2.8',
        'sha512-224', 'SHA512-256', 'RSA-SHA512/224', 'sha512-256WithRSAEncryption', '2.16.840.1.101.3.4.2.5', '2.16.840.1.101.3.4.2.6',
        //The other names OpenSSL takes for the digests of the runtime (BoringSSL takes none of them)
        'SHA-256', 'sha2-384', 'SHA-512/256', 'sha-1', 'SHA2-512/224'
    ]
    const data = (): ScenarioValue => {
        const choice: number = random()
        if (choice < 0.3) return {text: pick(['abc', '', 'héllo wörld', '中文消息', 'a'.repeat(1 + Math.floor(random() * 200)), 'abcd'.repeat(16)])}
        if (choice < 0.45) return {text: pick(['616263', '61626', 'YWJj', 'YWJj=', 'zz', '00ff10']), encoding: pick(['hex', 'base64', 'base64url', 'latin1', 'binary', 'utf8', 'UTF-8', 'ucs2', 'utf16le', 'ascii', 'foo', 'HEX', undefined])}
        if (choice < 0.9) return {hex: bytes(Math.floor(random() * 300)), view: pick(['Buffer', 'Uint8Array', 'DataView', 'Float32Array', 'Buffer'])}
        return pick<ScenarioValue>([{value: 5}, {value: null}, {value: {}}, {hex: '0102', view: 'ArrayBuffer'}, {value: [1, 2]}])
    }
    const encodings: unknown[] = [undefined, 'hex', 'base64', 'base64url', 'latin1', 'binary', 'buffer', 'utf8', 'ucs2', 'ascii', 'foo', '', 'HEX', 5]
    const outputLength = (): unknown => random() < 0.7 ? undefined : pick([32, 16, 0, -1, 1.5, '32', 64, 4294967296, 20, 1, 100, 28, 48])
    const scenarios: HashScenario[] = []
    for (let index: number = 0; index < count; index++) {
        const make: HashScenario['make'] = pick(['createHash', 'createHash', 'createHash', 'createHmac', 'createHmac', 'Hash', 'newHash', 'Hmac', 'hash', 'hash'])
        //SM3 in half of them (the test of the builder keeps those)
        const algorithm: unknown = random() < 0.97 ? pick(random() < 0.5 ? sm3Names : otherNames) : pick([5, undefined])
        const scenario: HashScenario = {make: make, algorithm: algorithm, steps: []}
        if (make === 'hash') {
            scenario.input = random() < 0.95 ? data() : {value: 5}
            const form: number = random()
            if (form < 0.3) scenario.options = pick(encodings)
            else if (form < 0.6) scenario.options = {outputEncoding: pick(encodings), outputLength: outputLength()}
            else if (form < 0.65) scenario.options = pick([null, 5, [1]])
            scenarios.push(scenario)
            continue
        }
        if (make === 'createHmac' || make === 'Hmac') {
            scenario.key = random() < 0.9 ? pick<() => ScenarioValue>([() => ({text: 'key'}), () => ({text: '6b6579', encoding: 'hex'}), () => ({hex: bytes(pick([0, 1, 16, 64, 65, 200])), view: 'Buffer'}), () => ({secret: bytes(pick([1, 32, 100]))})])() : pick<ScenarioValue>([{value: 5}, {privateKey: true}, {value: undefined}])
            if (random() < 0.3) scenario.options = random() < 0.8 ? {encoding: pick(['hex', 'utf8', 'base64', 5])} : pick([null, 'x'])
        } else if (random() < 0.3) {
            scenario.options = {outputLength: outputLength()}
        }
        const steps: number = Math.floor(random() * 7)
        let copies: number = 0
        //After the end of its stream, an object is only written (an error of the stream): Node.js leaves the error of an
        //update then in the queue of OpenSSL, where a later error reads it; an Hmac digested then ended streams memory
        //Node.js did not set
        const ended: Set<number> = new Set()
        const digested: Set<number> = new Set()
        for (let step: number = 0; step < steps; step++) {
            const target: number = Math.floor(random() * (copies + 1))
            if (ended.has(target)) {
                scenario.steps.push({op: 'write', target: target, data: data()})
                continue
            }
            const op: number = random()
            if (op < 0.45) scenario.steps.push({op: 'update', target: target, data: data(), encoding: random() < 0.2 ? pick(encodings) : undefined})
            else if (op < 0.7) {
                scenario.steps.push({op: 'digest', target: target, encoding: pick(encodings)})
                digested.add(target)
            }
            else if (op < 0.8 && make !== 'createHmac' && make !== 'Hmac') {
                const options: unknown = random() < 0.3 ? {outputLength: outputLength()} : undefined
                scenario.steps.push({op: 'copy', target: target, options: options})
                //A copy is made of an object not digested, without an invalid length (the later steps on the copy
                //would reach another object)
                const length: unknown = (options as { outputLength?: unknown } | undefined)?.outputLength
                if (!digested.has(target) && (length === undefined || length === 32)) copies++
            } else if (op < 0.92 && !digested.has(target)) {
                //Written after a digest: Node.js ignores the update which fails, its error left in the queue too
                //Hex of an odd length written to the stream of an Hmac aborts Node.js (an assertion of its StringBytes):
                //the strings written in hex are even
                const encoding: string | undefined = random() < 0.3 ? pick(['hex', 'latin1', 'utf8']) : undefined
                scenario.steps.push({op: 'write', target: target, data: encoding === 'hex' ? {text: bytes(Math.floor(random() * 40))} : data(), encoding: encoding})
            }
            else if (!(digested.has(target) && (make === 'createHmac' || make === 'Hmac'))) {
                scenario.steps.push({op: 'end', target: target})
                ended.add(target)
            }
        }
        scenarios.push(scenario)
    }
    return scenarios
}
