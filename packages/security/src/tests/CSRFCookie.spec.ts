import {describe, it} from 'node:test'
import assert from 'node:assert'
import {randomBytes} from 'node:crypto'
import {generateCSRFToken, generateSecret, parseCookie, serializeCookie, verifyCSRFToken, type CookieSerializeOptions} from '../exports/Security.js'

/**
 * The cookie package, the reference of the cookies (it requires Node.js 22)
 */
const reference: typeof import('cookie') | undefined = Number(process.versions.node.split('.')[0]) >= 22 ? await import('cookie') : undefined

/**
 * A pseudo-random generator, seeded (mulberry32)
 * @param seed
 */
function generator(seed: number): { int: (limit: number) => number, pick: <T>(items: readonly T[]) => T, chance: (p: number) => boolean } {
    let state: number = seed >>> 0
    const next = (): number => {
        state = (state + 0x6D2B79F5) | 0
        let t: number = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const int = (limit: number): number => Math.floor(next() * limit)
    return {int: int, pick: <T>(items: readonly T[]): T => items[int(items.length)], chance: (p: number): boolean => next() < p}
}

/**
 * The outcome of a call: its result, or its error
 * @param call
 */
function outcome(call: () => unknown): string {
    try {
        return JSON.stringify(call())
    } catch (error: unknown) {
        return `${(error as Error).name}: ${(error as Error).message}`
    }
}

describe('CSRF tokens', (): void => {

    const secret: string = generateSecret()

    it('verify the tokens of their secret and session only', (): void => {
        const token: string = generateCSRFToken(secret, 'session-1')
        assert.match(token, /^v1\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/)
        assert.notStrictEqual(token, generateCSRFToken(secret, 'session-1'))
        assert.strictEqual(verifyCSRFToken(token, secret, 'session-1'), true)
        assert.strictEqual(verifyCSRFToken(token, Buffer.from(secret), Buffer.from('session-1')), true)
        assert.strictEqual(verifyCSRFToken(token, secret, 'session-2'), false)
        assert.strictEqual(verifyCSRFToken(token, generateSecret(), 'session-1'), false)
        //The session value is in the MAC, its length prefixed: no other split of the same bytes matches
        assert.strictEqual(verifyCSRFToken(generateCSRFToken(secret, 'ab'), secret, 'a'), false)
    })

    it('give false for the tokens altered or malformed, whatever their type', (): void => {
        const token: string = generateCSRFToken(secret, 'session')
        const [, random, mac] = token.split('.')
        const flip = (text: string, index: number): string => text.slice(0, index) + (text[index] === 'A' ? 'B' : 'A') + text.slice(index + 1)
        for (const altered of [
            `v1.${flip(random, 0)}.${mac}`, `v1.${random}.${flip(mac, 5)}`, `v2.${random}.${mac}`, `v1.${mac}.${random}`, `v1.${random}`, `${random}.${mac}`,
            `v1.${random}.${mac}.`, ` ${token}`, `${token} `, token.toUpperCase(), '', 'v1..',
            //The last character of 32 bytes in base64url has unused bits: another spelling of the same bytes
            `v1.${random}.${mac.slice(0, 42)}${String.fromCharCode(mac.charCodeAt(42) ^ 1)}`,
            undefined, null, 5, {}, [token], Buffer.from(token)
        ]) assert.strictEqual(verifyCSRFToken(altered, secret, 'session'), false, String(altered))
    })

    it('refuse a secret shorter than 16 bytes, an empty session value, the values of other types', (): void => {
        assert.throws((): string => generateCSRFToken('short', 'session'), RangeError)
        assert.throws((): boolean => verifyCSRFToken('token', randomBytes(15), 'session'), RangeError)
        assert.throws((): string => generateCSRFToken(secret, ''), RangeError)
        assert.throws((): string => generateCSRFToken(5 as unknown as string, 'session'), TypeError)
        assert.throws((): string => generateCSRFToken(secret, undefined as unknown as string), TypeError)
    })

    it('give false for a request without a session value: missing, empty, of another type', (): void => {
        const token: string = generateCSRFToken(secret, 'session')
        for (const session of [undefined, null, '', Buffer.alloc(0), 5, {}]) assert.strictEqual(verifyCSRFToken(token, secret, session), false, String(session))
    })
})

describe('the cookies', (): void => {

    it('parse the Cookie headers as the cookie package parses them', {skip: !reference && 'the cookie package requires Node.js 22'}, (): void => {
        const random = generator(20261226)
        const pieces: string[] = ['a', 'b', 'session', ' ', '\t', '=', ';', '%20', '%E4%BD%A0', '%', '%zz', '"quoted"', 'é', ',', 'x=y', '', '__Host-id', '+']
        for (let round: number = 0; round < 5000; round++) {
            let header: string = ''
            for (let index: number = random.int(12); index >= 0; index--) header += random.pick(pieces)
            assert.deepStrictEqual({...parseCookie(header)}, {...reference!.parseCookie(header)}, JSON.stringify(header))
        }
        assert.deepStrictEqual({...parseCookie('a=1; a=2; b= two words ; c')}, {a: '1', b: 'two words'})
        assert.strictEqual(Object.getPrototypeOf(parseCookie('a=1')), null)
        //A cookie whose decoding gives undefined: undefined, a later one of its name taken
        const decode = (value: string): string | undefined => value === '1' ? undefined : value
        assert.deepStrictEqual({...parseCookie('a=1; b=2', {decode})}, {...reference!.parseCookie('a=1; b=2', {decode})})
        assert.deepStrictEqual({...parseCookie('a=1; a=3', {decode})}, {a: '3'})
    })

    it('write the Set-Cookie headers as the cookie package writes them, with its errors', {skip: !reference && 'the cookie package requires Node.js 22'}, (): void => {
        const random = generator(1226)
        const names: string[] = ['session', '__Host-id', 'a b', 'a;b', 'a=b', '', 'é', 'x"y', 'ok_1']
        const values: (string | undefined)[] = ['abc', '', 'two words', 'a;b', '你好', '%41', '"q"', undefined, 'a,b']
        for (let round: number = 0; round < 3000; round++) {
            const options: CookieSerializeOptions = {}
            if (random.chance(0.3)) options.maxAge = random.pick([0, -1, 3600, 1.5, Number.NaN, 2 ** 60])
            if (random.chance(0.3)) options.expires = random.pick([new Date(0), new Date('2030-01-02T03:04:05Z'), new Date('1500-01-01'), new Date(Number.NaN)])
            if (random.chance(0.3)) options.domain = random.pick(['example.com', '.example.com', 'bad domain', 'a..b', 'x-.y'])
            if (random.chance(0.3)) options.path = random.pick(['/', '/app', '/a;b', '/é'])
            if (random.chance(0.3)) options.httpOnly = random.chance(0.5)
            if (random.chance(0.3)) options.secure = random.chance(0.5)
            if (random.chance(0.2)) options.partitioned = random.chance(0.5)
            if (random.chance(0.2)) options.priority = random.pick(['low', 'medium', 'high', 'HIGH', 'urgent']) as CookieSerializeOptions['priority']
            if (random.chance(0.3)) options.sameSite = random.pick([true, false, 'strict', 'lax', 'none', 'LAX', 'sometimes']) as CookieSerializeOptions['sameSite']
            if (random.chance(0.1)) options.encode = random.pick([(value: string): string => value, (value: string): string => Buffer.from(value).toString('base64url')])
            const name: string = random.pick(names)
            const value: string | undefined = random.pick(values)
            const expected: string = outcome((): string => reference!.stringifySetCookie({name: name, value: value, ...options}, {encode: options.encode}))
            assert.strictEqual(outcome((): string => serializeCookie(name, value, options)), expected, JSON.stringify({name, value, options}))
        }
    })

    it('write the attributes of a session cookie', (): void => {
        assert.strictEqual(serializeCookie('session', 'abc123', {httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 3600}), 'session=abc123; Max-Age=3600; Path=/; HttpOnly; Secure; SameSite=Lax')
        assert.strictEqual(serializeCookie('theme', 'dark blue'), 'theme=dark%20blue')
        assert.throws((): string => serializeCookie('a b', 'x'), {name: 'TypeError', message: 'cookie name is invalid: a b'})
    })
})
