/**
 * The Chinese algorithms of @lakutata/crypto-compat in an executable compiled by the builder, against Node.js: the
 * seeded scenarios of its tests (SM3 in the hashes, SM4 in the ciphers, the keys of Bun signing and encrypting with
 * SM3, the encryption of the keys with SM4) and a worker started from a string of code (SM3, HMAC, SM4, PBKDF2 and
 * HKDF on SM3, SM2, a key encrypted with SM4). The results are compared as the tests of the package compare them;
 * where the executable fails with an error of Bun's own OpenSSL (BoringSSL: `OPENSSL_internal` in its message), its
 * class and code alone, and the differences of the runtime, each named, are counted apart.
 */
import {execFileSync} from 'node:child_process'
import crypto from 'node:crypto'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

type AnyFunction = (...args: any[]) => any

/**
 * A module of the tests of @lakutata/crypto-compat (its dist, built with it)
 * @param name
 */
async function support(name: string): Promise<Record<string, any>> {
    const root: string = path.dirname(createRequire(import.meta.url).resolve('@lakutata/crypto-compat/package.json'))
    return import(pathToFileURL(path.join(root, 'dist', 'esm', 'tests', 'support', name)).href)
}

/**
 * The scenarios, what Node.js gives for them, and the sources of the program which runs them
 */
export interface SmComparison {
    input: Record<string, unknown>
    expected: Record<string, unknown>
    program: string
    inputModule: string
    compare(actual: Record<string, unknown>): { differences: string[], runtime: Record<string, number>, samples: Record<string, string>, compared: Record<string, number> }
}

/**
 * The worker of the program: its results in the thread of a worker started from a string of code
 */
const WORKER: string = `(input) => {
    const crypto = require('node:crypto')
    const key = Buffer.alloc(16, 7), iv = Buffer.alloc(16, 3)
    const cipher = crypto.createCipheriv('sm4-cbc', key, iv)
    const sm2 = crypto.createPrivateKey(input.sm2)
    const signature = crypto.sign('sm3', Buffer.from('signed'), sm2)
    return {
        listed: [crypto.getHashes().includes('sm3'), crypto.getCiphers().includes('sm4-cbc')],
        sm3: crypto.createHash('sm3').update('abc').digest('hex'),
        hmac: crypto.createHmac('sm3', 'key').update('data').digest('hex'),
        sm4: Buffer.concat([cipher.update('a message of a worker'), cipher.final()]).toString('hex'),
        pbkdf2: crypto.pbkdf2Sync('password', 'salt', 1000, 32, 'sm3').toString('hex'),
        hkdf: Buffer.from(crypto.hkdfSync('sm3', 'key', 'salt', 'info', 42)).toString('hex'),
        sm2: [crypto.verify('sm3', Buffer.from('signed'), crypto.createPublicKey(sm2), signature), crypto.verify('sm3', Buffer.from('signed'), crypto.createPublicKey(sm2), Buffer.from(input.sm2Signature, 'hex'))],
        rsa: crypto.sign('sm3', Buffer.from('signed'), {key: input.rsaEncrypted, passphrase: 'pw'}).toString('hex'),
        gm: crypto.sign('sm3', Buffer.from('signed'), {key: input.gmKey, passphrase: 'pw'}).toString('hex'),
        gmPublic: crypto.createPublicKey({key: input.gmKey, passphrase: 'pw'}).export({type: 'spki', format: 'der'}).toString('hex'),
        exported: crypto.createPrivateKey({key: crypto.createPrivateKey(input.sm2).export({type: 'pkcs8', format: 'pem', cipher: 'sm4-ctr', passphrase: 'pw'}), passphrase: 'pw'}).export({type: 'pkcs8', format: 'der'}).toString('hex')
    }
}`

/**
 * The differences of the runtime: an error where Node.js gives another of the same meaning, the runtime's own; named
 * @param expected
 * @param actual
 */
export function runtimeDifference(expected: string, actual: string): string | undefined {
    const error = (entry: string): { name: string, code: string, message: string } | undefined => {
        const match: RegExpExecArray | null = /^(?:callback )?(?:callback:)?error[: ](\w+) (\S+) ([\s\S]*)$/.exec(entry)
        return match ? {name: match[1], code: match[2], message: match[3]} : undefined
    }
    const theirs = error(expected), ours = error(actual)
    //Bun's crypto.hash() takes inputs Node.js refuses (an ArrayBuffer…), or checks its options first
    if (theirs?.code === 'ERR_INVALID_ARG_TYPE' && theirs.message.startsWith('The "input" argument must be')) return 'Bun hash arguments'
    //Bun's Hmac digested again gives an empty Buffer where Node.js gives an empty string
    if (expected === 'string:' && actual === 'buffer:') return 'Bun Hmac digest'
    if (!theirs || !ours) return undefined
    //Bun's own checks of the arguments of its operations (its keys with its digests): their texts, their order
    if (theirs.code === 'ERR_INVALID_ARG_TYPE' && ours.code === 'ERR_INVALID_ARG_TYPE') {
        if (/must be of type ArrayBuffer, Buffer, TypedArray, DataView, string|"signature" argument must be of type string or an instance of ArrayBuffer/.test(ours.message)) return theirs.message.split('"')[1] === ours.message.split('"')[1] ? 'Bun argument message' : 'Bun argument order'
    }
    //Bun's own errors, whose code is not an enumerable member (the members listed at the end of the message)
    const members: RegExp = / \[[^\]]*\]$/
    if (theirs.name === ours.name && theirs.code === ours.code && members.test(theirs.message) && theirs.message.replace(members, '') === ours.message.replace(members, '')) return 'Bun error members'
    //Bun's Sign and Verify objects refuse the digests of variable length (SHAKE) when created; Node.js takes them and fails
    //in sign() and verify(), with OpenSSL's malloc failure
    if (theirs.code === 'ERR_OSSL_CRYPTO_MALLOC_FAILURE' && ours.code === 'ERR_CRYPTO_INVALID_DIGEST' && /^Invalid digest: shake/i.test(ours.message)) return 'Bun SHAKE Sign object'
    //OpenSSL's own failures without a code where BoringSSL names them
    if (theirs.code === 'undefined' && theirs.message === 'error:00000000:lib(0)::reason(0)') return 'OpenSSL without a code'
    //Bun's WebCrypto has no P-224
    if (theirs.message === 'Unrecognized namedCurve' && ours.message === 'Invalid keyData') return 'Bun WebCrypto P-224'
    //Bun reads the legacy PEM blocks of its own ciphers, and asks a passphrase as Node.js does for DER
    if (theirs.code === 'ERR_OSSL_CRYPTO_INTERRUPTED_OR_CANCELLED' && ours.code === 'ERR_MISSING_PASSPHRASE') return 'Bun missing passphrase'
    //The errors of BoringSSL: their class and code alone (the errors of Node.js given to a callback have no code: their
    //reason then, OpenSSL's and BoringSSL's in their own spellings)
    if (ours.message.includes('OPENSSL_internal')) {
        if (theirs.name === ours.name && theirs.code === ours.code) return 'BoringSSL message'
        const reason = (message: string, separator: string): string => (message.split(separator).pop() ?? '').trim().toUpperCase().replace(/ /g, '_')
        if (theirs.code === 'undefined' && reason(theirs.message, '::') === reason(ours.message, ':')) return 'BoringSSL message'
        //Bytes both refuse as a key (those of a key Bun decrypts itself with a wrong passphrase): an error of OpenSSL's
        //decoders, whose reason depends on the bytes (ASN.1, DECODER routines), and BoringSSL's decode error
        if (theirs.code.startsWith('ERR_OSSL_') && ours.code === 'ERR_OSSL_EVP_DECODE_ERROR') return 'BoringSSL key data'
        //Ed25519 with a digest: OpenSSL refuses the digest, BoringSSL the command
        if (ours.code === 'ERR_OSSL_EVP_COMMAND_NOT_SUPPORTED' && theirs.message.endsWith('invalid digest')) return 'BoringSSL Ed25519 digest'
        const pairs: Record<string, string> = {
            'ERR_OSSL_ILLEGAL_OR_UNSUPPORTED_PADDING_MODE ERR_OSSL_EVP_ILLEGAL_OR_UNSUPPORTED_PADDING_MODE': 'BoringSSL padding',
            'ERR_OSSL_INVALID_PADDING_MODE ERR_OSSL_EVP_INVALID_PADDING_MODE': 'BoringSSL padding',
            //A key too small for OAEP on its digest: BoringSSL names the size of the key, OpenSSL the size of the data
            'ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE ERR_OSSL_RSA_KEY_SIZE_TOO_SMALL': 'BoringSSL message',
            'ERR_OSSL_EVP_INVALID_OPERATION ERR_OSSL_EVP_INVALID_OPERATION': 'BoringSSL message',
            'ERR_OSSL_UNSUPPORTED ERR_OSSL_PEM_NO_START_LINE': 'BoringSSL key data',
            'ERR_OSSL_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE ERR_OSSL_EVP_UNSUPPORTED_ALGORITHM': 'BoringSSL key type',
            'ERR_OSSL_EVP_PROVIDER_SIGNATURE_NOT_SUPPORTED ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE': 'BoringSSL key type'
        }
        return pairs[`${theirs.code} ${ours.code}`] ?? `BoringSSL ${theirs.code} ${ours.code}`
    }
    //The messages of the engines (V8, JavaScriptCore) for a property of undefined
    if (theirs.name === 'TypeError' && ours.name === 'TypeError' && theirs.code === 'undefined' && ours.code === 'undefined') return 'engine message'
    return undefined
}

/**
 * An SM2 key as GM tools encrypt it: PKCS #8 with SM4 and PBKDF2 on HMAC-SM3, written by the openssl command when it is
 * OpenSSL 3 or later; else encrypted by Node.js (PBKDF2 on HMAC-SHA256)
 * @param sm2 The key, PKCS #8 PEM
 */
function gmKey(sm2: string): string {
    const directory: string = mkdtempSync(path.join(tmpdir(), 'lakutata-builder-gm-'))
    try {
        if (!/^OpenSSL [3-9]\./.test(execFileSync('openssl', ['version']).toString())) throw new Error('OpenSSL 3 or later')
        execFileSync('openssl', ['pkcs8', '-topk8', '-v2', 'sm4-cbc', '-v2prf', 'hmacWithSM3', '-iter', '3000', '-passout', 'pass:pw', '-out', 'gm.pem'], {cwd: directory, input: sm2, stdio: ['pipe', 'ignore', 'ignore']})
        return readFileSync(path.join(directory, 'gm.pem'), 'utf8')
    } catch {
        return crypto.createPrivateKey(sm2).export({type: 'pkcs8', format: 'pem', cipher: 'sm4-cbc', passphrase: 'pw'}) as string
    } finally {
        rmSync(directory, {recursive: true, force: true})
    }
}

/**
 * The comparison of the Chinese algorithms: the scenarios made, Node.js run on them
 * @param seed
 */
export async function smComparison(seed: number): Promise<SmComparison> {
    const hashes = await support('HashScenarios.js')
    const ciphers = await support('CipherScenarios.js')
    const digests = await support('KeyDigestScenarios.js')
    const encryption = await support('KeyEncryptionScenarios.js')
    const evaluate = (source: string): AnyFunction => new Function(`return ${source}`)()
    const digestKeys = digests.keyDigestKeys(crypto)
    const encryptionKeys = encryption.keyEncryptionKeys(crypto)
    const sm2 = crypto.generateKeyPairSync('ec', {namedCurve: 'SM2'}).privateKey.export({type: 'pkcs8', format: 'pem'}) as string
    const rsa = crypto.generateKeyPairSync('rsa', {modulusLength: 1024}).privateKey
    const input = {
        //SM3; the other digests are compared by the test of the gaps (GapScenarios)
        hashes: hashes.hashScenarios(seed, 3000).filter((scenario: { algorithm: unknown }): boolean => /sm3|1\.2\.156\.10197/i.test(String(scenario.algorithm))),
        ciphers: [...ciphers.seededScenarios(seed, 4000)].filter((scenario: { algorithm: string }): boolean => /sm4|1\.2\.156\.10197/i.test(scenario.algorithm)),
        digests: {scenarios: digests.prepareKeyDigestScenarios(crypto, digests.keyDigestScenarios(seed, 2000), digestKeys), keys: digestKeys},
        //SM4, and the ciphers of AES Bun's own encoder of the keys takes (the others in the third batch of the ciphers)
        encryption: {scenarios: encryption.prepareKeyEncryptionScenarios(crypto, encryption.keyEncryptionScenarios(seed, 1500, ['sm4-cbc', 'sm4-cbc', 'SM4', 'SM4-CBC', 'sm4-ecb', 'sm4-ofb', 'sm4-cfb', 'sm4-cfb128', 'sm4-ctr', 'sm4-ctr', 'sm4-gcm', 'aes-128-cbc', 'aes-256-cbc', 'nope', 5]), encryptionKeys), keys: encryptionKeys},
        worker: {sm2: sm2, sm2Signature: crypto.sign('sm3', Buffer.from('signed'), crypto.createPrivateKey(sm2)).toString('hex'), rsaEncrypted: rsa.export({type: 'pkcs8', format: 'pem', cipher: 'sm4-cbc', passphrase: 'pw'}), gmKey: gmKey(sm2)}
    }
    const expected: Record<string, unknown> = {
        hashes: await evaluate(hashes.HASH_EVALUATOR)(crypto, input.hashes),
        ciphers: input.ciphers.map((scenario: unknown): string[] => ciphers.afterFinalNormalized(scenario, ciphers.run(crypto, scenario))),
        digests: digests.normalizeKeyDigestResults(crypto, input.digests.scenarios, digestKeys, await evaluate(digests.KEY_DIGEST_EVALUATOR)(crypto, input.digests.scenarios, digestKeys)),
        encryption: encryption.normalizeKeyEncryptionResults(crypto, input.encryption.scenarios, encryptionKeys, await evaluate(encryption.KEY_ENCRYPTION_EVALUATOR)(crypto, input.encryption.scenarios, encryptionKeys)),
        worker: new Function('require', `return ${WORKER}`)(createRequire(import.meta.url))(input.worker)
    }
    //The SM2 signature of the GM key (random) checked by Node.js
    const checked = (worker: Record<string, unknown>): Record<string, unknown> => ({...worker, gm: crypto.verify('sm3', Buffer.from('signed'), crypto.createPublicKey(crypto.createPrivateKey({key: input.worker.gmKey, passphrase: 'pw'})), Buffer.from(String(worker.gm), 'hex'))})
    expected.worker = checked(expected.worker as Record<string, unknown>)
    const program: string = `const crypto = require('node:crypto')
const {Worker} = require('node:worker_threads')
const input = require('./input.js')
${ciphers.outcome.toString()}
${ciphers.run.toString()}
const hashes = ${hashes.HASH_EVALUATOR}
const digests = ${digests.KEY_DIGEST_EVALUATOR}
const encryption = ${encryption.KEY_ENCRYPTION_EVALUATOR}
const work = ${WORKER}
;(async () => {
    const results = {
        hashes: await hashes(crypto, input.hashes),
        ciphers: input.ciphers.map((scenario) => run(crypto, scenario)),
        digests: await digests(crypto, input.digests.scenarios, input.digests.keys),
        encryption: await encryption(crypto, input.encryption.scenarios, input.encryption.keys),
        worker: await new Promise((resolve, reject) => {
            const worker = new Worker("const {parentPort, workerData} = require('node:worker_threads'); parentPort.postMessage((" + work.toString() + ")(workerData))", {eval: true, workerData: input.worker})
            worker.once('message', resolve)
            worker.once('error', reject)
        })
    }
    //Exits once the results are written: a pipe takes them by parts
    process.stdout.write('RESULTS ' + JSON.stringify(results) + '\\n', () => process.exit(0))
})()
`
    //The scenarios hold Buffers and undefined members: written as marks, restored once read
    const marked: string = JSON.stringify(input, (_key: string, value: unknown): unknown => value === undefined ? {$undefined: true} : value)
    const inputModule: string = `const restore = (value) => {
    if (value === null || typeof value !== 'object') return value
    if (value.$undefined === true) return undefined
    if (value.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data)
    for (const key of Object.keys(value)) value[key] = restore(value[key])
    return value
}
module.exports = restore(JSON.parse(${JSON.stringify(marked)}))
`
    return {
        input: input,
        expected: expected,
        program: program,
        inputModule: inputModule,
        compare: (actual: Record<string, unknown>): { differences: string[], runtime: Record<string, number>, samples: Record<string, string>, compared: Record<string, number> } => {
            const differences: string[] = []
            const runtime: Record<string, number> = {}
            const samples: Record<string, string> = {}
            const compared: Record<string, number> = {}
            const normalized: Record<string, unknown> = {
                ...actual,
                ciphers: (actual.ciphers as string[][]).map((outcomes: string[], index: number): string[] => ciphers.afterFinalNormalized(input.ciphers[index], outcomes)),
                digests: digests.normalizeKeyDigestResults(crypto, input.digests.scenarios, digestKeys, actual.digests),
                encryption: encryption.normalizeKeyEncryptionResults(crypto, input.encryption.scenarios, encryptionKeys, actual.encryption)
            }
            for (const kind of ['hashes', 'ciphers', 'digests', 'encryption'] as const) {
                const theirs: string[][] = expected[kind] as string[][], ours: string[][] = normalized[kind] as string[][]
                const scenarios: unknown[] = kind === 'digests' || kind === 'encryption' ? (input[kind] as { scenarios: unknown[] }).scenarios : input[kind] as unknown[]
                compared[kind] = theirs.length
                if (ours.length !== theirs.length) differences.push(`${kind}: ${ours.length} results for ${theirs.length} scenarios`)
                theirs.forEach((outcomes: string[], index: number): void => {
                    const mine: string[] = ours[index] ?? []
                    if (JSON.stringify(outcomes) === JSON.stringify(mine)) return
                    const names: (string | undefined)[] = outcomes.map((entry: string, position: number): string | undefined => entry === mine[position] ? 'same' : runtimeDifference(entry, mine[position] ?? ''))
                    if (outcomes.length === mine.length && names.every((name: string | undefined): boolean => name !== undefined)) {
                        for (const name of names.filter((entry: string | undefined): boolean => entry !== 'same')) {
                            runtime[name!] = (runtime[name!] ?? 0) + 1
                            samples[name!] ??= `${kind} ${JSON.stringify(scenarios[index]).slice(0, 300)}: ${JSON.stringify(outcomes).slice(0, 200)} / ${JSON.stringify(mine).slice(0, 200)}`
                        }
                        return
                    }
                    differences.push(`${kind} ${JSON.stringify(scenarios[index]).slice(0, 300)}\n  expected ${JSON.stringify(outcomes).slice(0, 400)}\n  actual   ${JSON.stringify(mine).slice(0, 400)}`)
                })
            }
            normalized.worker = checked(normalized.worker as Record<string, unknown>)
            if (JSON.stringify(normalized.worker) !== JSON.stringify(expected.worker)) differences.push(`worker: expected ${JSON.stringify(expected.worker)}\n  actual ${JSON.stringify(normalized.worker)}`)
            return {differences: differences, runtime: runtime, samples: samples, compared: compared}
        }
    }
}
