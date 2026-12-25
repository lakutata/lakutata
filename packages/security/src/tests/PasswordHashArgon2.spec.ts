import {after, describe, it} from 'node:test'
import assert from 'node:assert'
import {execFileSync} from 'node:child_process'
import {Container} from '@lakutata/core'
import {PasswordHash} from '../exports/Security.js'
import {argon2Implementation, useArgon2} from '../lib/Argon2.js'

/**
 * Whether the runtime has a native Argon2 (crypto.argon2 of Node.js 24.7 and later)
 */
const NATIVE: boolean = argon2Implementation() === 'native'

/**
 * The bun command, when installed: the hashes of Bun.password, compared
 */
const BUN: string | undefined = ((): string | undefined => {
    try {
        execFileSync('bun', ['--version'], {stdio: 'ignore'})
        return 'bun'
    } catch {
        return undefined
    }
})()

/**
 * The containers of the providers, destroyed after the tests
 */
const containers: Container[] = []

/**
 * A provider of the configuration given, in a container of its own
 * @param configuration
 */
async function provider(configuration: Record<string, unknown>): Promise<PasswordHash> {
    const container: Container = new Container()
    containers.push(container)
    return await container.set(PasswordHash, configuration)
}

describe('PasswordHash with Argon2id', (): void => {

    after(async (): Promise<void> => {
        useArgon2(NATIVE ? 'native' : 'javascript')
        for (const container of containers) await container.destroy()
    })

    it('hashes with the costs of OWASP by default, in the PHC string format, and validates', async (): Promise<void> => {
        const passwordHash: PasswordHash = await provider({algorithm: 'argon2id'})
        assert.deepStrictEqual([passwordHash.memoryCost, passwordHash.timeCost, passwordHash.parallelism], [19456, 2, 1])
        const hash: string = await passwordHash.hash('correct horse battery staple')
        assert.match(hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/)
        assert.notStrictEqual(hash, await passwordHash.hash('correct horse battery staple'))
        assert.strictEqual(await passwordHash.validate('correct horse battery staple', hash), true)
        assert.strictEqual(await passwordHash.validate('correct horse battery stapl', hash), false)
        //No limit of 72 bytes
        const long: string = 'é'.repeat(200)
        assert.strictEqual(await passwordHash.validate(long, await passwordHash.hash(long)), true)
    })

    it('gives the same keys natively and in JavaScript (in worker threads), each validating the hashes of the other', {skip: !NATIVE && 'the runtime has no native Argon2'}, async (): Promise<void> => {
        const passwordHash: PasswordHash = await provider({algorithm: 'argon2id', memoryCost: 1024, timeCost: 1, parallelism: 2})
        useArgon2('native')
        const native: string = await passwordHash.hash('p@ssw0rd')
        useArgon2('javascript')
        const javascript: string = await passwordHash.hash('p@ssw0rd')
        assert.strictEqual(await passwordHash.validate('p@ssw0rd', native), true)
        assert.strictEqual(await passwordHash.validate('wrong', native), false)
        useArgon2('native')
        assert.strictEqual(await passwordHash.validate('p@ssw0rd', javascript), true)
        assert.strictEqual(await passwordHash.validate('wrong', javascript), false)
    })

    for (const kind of ['native', 'javascript'] as const) {
        it(`validates the hashes of libargon2 (its README), ${kind}`, {skip: kind === 'native' && !NATIVE && 'the runtime has no native Argon2'}, async (): Promise<void> => {
            useArgon2(kind)
            const passwordHash: PasswordHash = await provider({})
            assert.strictEqual(await passwordHash.validate('password', '$argon2i$v=19$m=65536,t=2,p=4$c29tZXNhbHQ$RdescudvJCsgt3ub+b+dWRWJTmaaJObG'), true)
            assert.strictEqual(await passwordHash.validate('passwore', '$argon2i$v=19$m=65536,t=2,p=4$c29tZXNhbHQ$RdescudvJCsgt3ub+b+dWRWJTmaaJObG'), false)
        })
    }

    it('gives false for the strings which are not Argon2 hashes within the bounds, quickly', async (): Promise<void> => {
        const passwordHash: PasswordHash = await provider({algorithm: 'argon2id'})
        const salt: string = 'c29tZXNhbHQ'
        const key: string = 'RdescudvJCsgt3ub+b+dWRWJTmaaJObG'
        const started: number = Date.now()
        for (const hash of [
            //Costs beyond the bounds: 1 GiB, 100 passes, 16 lanes, 8 KiB per lane
            `$argon2id$v=19$m=1048577,t=2,p=1$${salt}$${key}`, `$argon2id$v=19$m=9999999,t=2,p=1$${salt}$${key}`, `$argon2id$v=19$m=65536,t=101,p=1$${salt}$${key}`,
            `$argon2id$v=19$m=65536,t=2,p=17$${salt}$${key}`, `$argon2id$v=19$m=31,t=2,p=4$${salt}$${key}`, `$argon2id$v=19$m=65536,t=0,p=1$${salt}$${key}`,
            //Another version, another variant, a missing or malformed field
            `$argon2id$v=16$m=65536,t=2,p=4$${salt}$${key}`, `$argon2x$v=19$m=65536,t=2,p=4$${salt}$${key}`, `$argon2id$m=65536,t=2,p=4$${salt}$${key}`,
            `$argon2id$v=19$m=65536,t=2,p=4$${salt}`, `$argon2id$v=19$m=65536,p=4,t=2$${salt}$${key}`, `$argon2id$v=19$m=65536,t=2,p=4$${salt}$${key}==`,
            //A salt of fewer than 8 bytes, a key of fewer than 4 bytes, base64 which is not canonical
            `$argon2id$v=19$m=65536,t=2,p=4$c29tZXNhbA$${key}`, `$argon2id$v=19$m=65536,t=2,p=4$${salt}$YWJj`, `$argon2id$v=19$m=65536,t=2,p=4$c29tZXNhbHR$${key}`,
            '', '$argon2id$', 5 as unknown as string, undefined as unknown as string
        ]) assert.strictEqual(await passwordHash.validate('password', hash), false, String(hash))
        assert.ok(Date.now() - started < 1000)
    })

    it('tells the hashes to make again: another algorithm, other costs, not a hash', async (): Promise<void> => {
        const argon2id: PasswordHash = await provider({algorithm: 'argon2id', memoryCost: 1024, timeCost: 1})
        const bcrypt: PasswordHash = await provider({saltRounds: 4})
        const hash: string = await argon2id.hash('secret')
        const bcryptHash: string = await bcrypt.hash('secret')
        assert.strictEqual(argon2id.needsRehash(hash), false)
        assert.strictEqual(argon2id.needsRehash(bcryptHash), true)
        assert.strictEqual(bcrypt.needsRehash(bcryptHash), false)
        assert.strictEqual(bcrypt.needsRehash(hash), true)
        assert.strictEqual((await provider({saltRounds: 5})).needsRehash(bcryptHash), true)
        for (const configuration of [{memoryCost: 2048, timeCost: 1}, {memoryCost: 1024, timeCost: 2}, {memoryCost: 1024, timeCost: 1, parallelism: 2}]) {
            assert.strictEqual((await provider({algorithm: 'argon2id', ...configuration})).needsRehash(hash), true, JSON.stringify(configuration))
        }
        assert.strictEqual(argon2id.needsRehash('$argon2i$v=19$m=1024,t=1,p=1$c29tZXNhbHQ$RdescudvJCsgt3ub+b+dWRWJTmaaJObG'), true)
        assert.strictEqual(argon2id.needsRehash('not a hash'), true)
        assert.strictEqual(argon2id.needsRehash(undefined as unknown as string), true)
    })

    it('refuses less than 8 KiB of memory per lane, and the costs beyond the bounds', async (): Promise<void> => {
        await assert.rejects((await provider({algorithm: 'argon2id', memoryCost: 8, parallelism: 2})).hash('secret'), RangeError)
        for (const configuration of [{memoryCost: 1048577}, {timeCost: 0}, {timeCost: 101}, {parallelism: 17}, {algorithm: 'scrypt'}]) {
            await assert.rejects(provider(configuration), JSON.stringify(configuration))
        }
    })

    it('validates the Argon2id hashes of Bun.password, and Bun.password validates its own', {skip: !BUN && 'bun is not installed'}, async (): Promise<void> => {
        const passwordHash: PasswordHash = await provider({algorithm: 'argon2id'})
        const ours: string = await passwordHash.hash('shared secret')
        const script: string = `const hash = await Bun.password.hash('shared secret', {algorithm: 'argon2id', memoryCost: 19456, timeCost: 2}); console.log(JSON.stringify({hash, ours: await Bun.password.verify('shared secret', ${JSON.stringify(ours)}), wrong: await Bun.password.verify('other', ${JSON.stringify(ours)})}))`
        const result: { hash: string, ours: boolean, wrong: boolean } = JSON.parse(execFileSync(BUN!, ['-e', script]).toString())
        assert.match(result.hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
        assert.strictEqual(await passwordHash.validate('shared secret', result.hash), true)
        assert.strictEqual(await passwordHash.validate('other', result.hash), false)
        assert.deepStrictEqual([result.ours, result.wrong], [true, false])
        assert.strictEqual(passwordHash.needsRehash(result.hash), false)
    })
})
