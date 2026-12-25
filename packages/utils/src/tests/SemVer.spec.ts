import {describe, it} from 'node:test'
import assert from 'node:assert'
import semver from 'semver'
import {SemVer, type SemVerParts} from '../lib/helpers/SemVer.js'
import {isStrictRange, isStrictVersion} from '../lib/helpers/internal/StrictSemVer.js'

//The reference is semver 7.8.5 (npm's), in its strict mode. Outside the API of SemVer, so not compared: the SemVer,
//Range and Comparator objects semver also takes, and its loose mode. The one difference, on values outside the types
//of the API: a version which is not a string and not falsy (5, {}), which semver.satisfies(), maxSatisfying() and
//minSatisfying() read as a SemVer object, throwing a TypeError when the range is valid, where SemVer takes it as an
//invalid version (false, skipped), as for the other invalid versions.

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

const pick = <T>(values: T[]): T => values[Math.floor(random() * values.length)]

const chance = (probability: number): boolean => random() < probability

//The whitespace trimmed by String.prototype.trim() and matched by \s, and a zero width space which is not whitespace
const SPACES: string[] = [' ', '\t', '\n', '\r', String.fromCharCode(0x0b), String.fromCharCode(0xa0), String.fromCharCode(0x1680),
    String.fromCharCode(0x2003), String.fromCharCode(0x2028), String.fromCharCode(0x3000), String.fromCharCode(0xfeff)]
const ZERO_WIDTH_SPACE: string = String.fromCharCode(0x200b)

//Mostly small values, so that the versions and the ranges meet; sometimes values at the limits, or invalid
const SMALL_NUMBERS: string[] = ['0', '0', '1', '1', '2', '2', '3', '10']
const EDGE_NUMBERS: string[] = ['01', '00', '9007199254740991', '9007199254740992', '99999999999999999999999']
const SMALL_PRERELEASES: string[] = ['alpha', 'beta', 'rc', '0', '1', '2']
const EDGE_PRERELEASES: string[] = ['10', 'alpha1', '-', 'x', '1a', 'a-1', 'A', '01', '9007199254740991', '9007199254740993', '']
const BUILDS: string[] = ['build', '1', '01', 'sha-5', 'x', '1', 'build', '']
const OPERATORS: string[] = ['<', '<=', '>', '>=', '=', '']
const INVALID_OPERATORS: string[] = ['==', '=>', '<>', '!=', '>>', '=<']
const number = (): string => chance(0.95) ? pick(SMALL_NUMBERS) : pick(EDGE_NUMBERS)
const prereleaseIdentifier = (): string => chance(0.9) ? pick(SMALL_PRERELEASES) : pick(EDGE_PRERELEASES)
const MUTATIONS: string[] = [...' \tv=<>~^-+.xX*|0a']

/**
 * The result or the error of a function
 * @param fn
 */
function outcomeOf(fn: () => unknown): { value?: unknown, error?: string } {
    try {
        return {value: fn()}
    } catch (error) {
        return {error: `${(error as Error).name}: ${(error as Error).message}`}
    }
}

/**
 * The parts of a version parsed by semver, as SemVer gives them
 * @param version
 */
function upstreamParts(version: string): SemVerParts | null {
    const parsed: any = semver.parse(version)
    return parsed ? {
        major: parsed.major,
        minor: parsed.minor,
        patch: parsed.patch,
        prerelease: parsed.prerelease,
        build: parsed.build,
        version: parsed.version
    } : null
}

/**
 * Identifiers joined by dots
 * @param identifier
 * @param max
 */
function identifiers(identifier: () => string, max: number): string {
    return Array.from({length: 1 + Math.floor(random() * max)}, identifier).join('.')
}

/**
 * A character inserted, removed or replaced
 * @param text
 */
function mutate(text: string): string {
    const index: number = Math.floor(random() * (text.length + 1))
    switch (Math.floor(random() * 3)) {
        case 0:
            return text.slice(0, index) + pick(MUTATIONS) + text.slice(index)
        case 1:
            return text.slice(0, index) + text.slice(index + 1)
        default:
            return text.slice(0, index) + pick(MUTATIONS) + text.slice(index + 1)
    }
}

/**
 * A random version: mostly valid, with prereleases, builds, prefixes and whitespace, and invalid ones
 */
function randomVersion(): string {
    let version: string = Array.from({length: chance(0.96) ? 3 : pick([1, 2, 4])}, number).join('.')
    if (chance(0.4)) version += `-${identifiers(prereleaseIdentifier, 3)}`
    if (chance(0.2)) version += `+${identifiers((): string => pick(BUILDS), 2)}`
    if (chance(0.1)) version = pick(['v', 'v', 'v', '=', 'V', 'vv', 'v ']) + version
    if (chance(0.06)) version = pick(SPACES) + version + pick(['', ...SPACES])
    if (chance(0.005)) version = ZERO_WIDTH_SPACE + version
    if (chance(0.04)) version = mutate(version)
    //Near the limit of 256 characters, whitespace included
    if (chance(0.01)) version = `${pick(['', ' '])}1.2.3-${'a'.repeat(pick([240, 249, 250, 251]))}`
    return version
}

/**
 * A random valid version (by semver)
 */
function randomValidVersion(): string {
    for (; ;) {
        const version: string = randomVersion()
        if (semver.valid(version) !== null) return version
    }
}

/**
 * A random partial version of a range: x-ranges, prereleases, builds, prefixes
 */
function randomPartial(): string {
    const count: number = pick([1, 2, 3, 3, 3])
    //The numbers before the wildcards, sometimes a number after a wildcard (invalid)
    const numbers: number = chance(0.75) ? count : Math.floor(random() * count)
    const parts: string[] = Array.from({length: count}, (_: unknown, index: number): string => index < numbers || chance(0.03) ? pick(chance(0.98) ? SMALL_NUMBERS : EDGE_NUMBERS) : pick(['x', 'X', '*']))
    let partial: string = parts.join('.')
    //A prerelease is only valid after three parts
    if (chance(parts.length === 3 ? 0.25 : 0.02)) partial += `-${identifiers((): string => pick(SMALL_PRERELEASES), 2)}`
    if (chance(0.08)) partial += `+${identifiers((): string => pick(BUILDS), 2)}`
    if (chance(0.08)) partial = pick(['v', 'v', '=', 'v=', '= ', 'v', '=', 'v ']) + partial
    return partial
}

/**
 * A random comparator of a range, of every kind but the hyphen ranges, sometimes invalid
 */
function randomComparator(): string {
    const space = (): string => pick(['', '', '', '', ' ', '  '])
    switch (Math.floor(random() * 8)) {
        case 0:
        case 1:
            return `${pick(OPERATORS)}${space()}${randomPartial()}`
        case 2:
            return `^${space()}${randomPartial()}`
        case 3:
            return `${pick(['~', '~', '~>'])}${space()}${randomPartial()}`
        case 4:
            return randomPartial()
        case 5:
            return chance(0.5) ? `${pick(OPERATORS)}${randomVersion()}` : `${pick(['>', '>=', '<', '<='])}${space()}${randomPartial()}`
        case 6:
            return pick(['*', 'x', 'X', '', '>=0.0.0', '>=0.0.0-0', '<0.0.0-0', '>*', '<*', '<=*', '>=*', '=*', '~*', '^*', '~>*', '>=x.1', '1.x.2', '*.1'])
        default:
            if (chance(0.7)) return `${pick(OPERATORS)}${randomPartial()}`
            return chance(0.5) ? `${pick(INVALID_OPERATORS)}${randomPartial()}` : pick(['foo', '1.2.3foo', '1.2.3*', '*1.2.3', '|', '-', '>=', '~>', '^',
                '1.2.3--1', '>=1.2.3<2', '^~1.2', '~^1.2', '<=>1', 'latest'])
    }
}

/**
 * A random alternative of a range: comparators separated by spaces, or a hyphen range
 */
function randomAlternative(): string {
    if (chance(0.15)) return `${randomPartial()}${chance(0.9) ? pick([' - ', ' - ', '  -  ', '\t-\t']) : pick(['-', ' -', '- '])}${randomPartial()}`
    return Array.from({length: pick([1, 1, 2, 2, 3])}, randomComparator).join(pick([' ', ' ', ' ', '  ', '\t', pick(SPACES)]))
}

/**
 * A random range: alternatives separated by ||, with odd whitespace, sometimes invalid
 */
function randomRange(): string {
    let range: string = Array.from({length: pick([1, 1, 1, 2, 2, 3])}, randomAlternative).join(chance(0.97) ? pick([' || ', ' || ', '||', ' ||', '  ||  ', '|| ']) : ' | ')
    if (chance(0.1)) range = pick(SPACES) + range + pick(SPACES)
    if (chance(0.04)) range = mutate(range)
    //Longer than the bounds of the regular expressions of semver
    if (chance(0.005)) range = `>=1.2.3-${'a'.repeat(pick([250, 251, 300]))}`
    if (chance(0.005)) range = `^${'9'.repeat(pick([20, 22, 257, 300]))}`
    return range
}

const HAND_VERSIONS: string[] = [
    '1.2.3', 'v1.2.3', '=1.2.3', 'V1.2.3', ' 1.2.3 ', '\t1.2.3\n', 'vv1.2.3', 'v 1.2.3', '1.2', '1', '1.2.3.4', '01.2.3', '1.02.3',
    '1.2.03', '0.0.0', '1.2.3-0', '1.2.3-00', '1.2.3-01', '1.2.3-0a', '1.2.3-a0', '1.2.3--', '1.2.3-', '1.2.3+', '1.2.3-+',
    '1.2.3-beta..1', '1.2.3-beta.', '1.2.3+01', '1.2.3+build..1', '1.2.3-beta+build+x', '1.2.3-alpha.1+001', '1.2.3_4', '1.2.3 4',
    '1.2.3-be ta', '-1.2.3', '1.-2.3', '9007199254740991.9007199254740991.9007199254740991', '9007199254740992.0.0', '0.9007199254740992.0',
    '0.0.9007199254740992', '1.2.3-9007199254740990', '1.2.3-9007199254740991', '1.2.3-9007199254740992', '1.2.3-9007199254740993',
    `1${'0'.repeat(30)}.0.0`, `1.2.3-${'a'.repeat(250)}`, `1.2.3-${'a'.repeat(251)}`, ` 1.2.3-${'a'.repeat(250)}`,
    `1.2.3+${'b'.repeat(250)}`, `1.2.3-${'1'.repeat(250)}`, '', ' ', 'x', '*', 'a.b.c', '1.2.x', '^1.2.3', '>=1.2.3',
    ZERO_WIDTH_SPACE + '1.2.3', ...SPACES.map((space: string): string => `${space}1.2.3${space}`), ...SPACES.map((space: string): string => `1.2.3${space}-beta`)
]

const HAND_RANGES: string[] = [
    //The alternative only matching any version replaces the range: the prerelease of another alternative no longer matches
    '>=1.0.0-alpha', '* || >=1.0.0-alpha', '>=0.0.0 || >=1.0.0-alpha', 'x || >=1.0.0-alpha', '>=0.0.0-0 || >=1.0.0-alpha',
    '* * || >=1.0.0-alpha', '* >=0.0.0 || 1.2.3-beta', '<* || >=1.0.0-alpha', '* || 1.2.3-beta', '1.2.3-beta || *',
    //Stars and wildcards in odd places
    '1.2.3*', '*1.2.3', '1.*.3', '1.x.3', '^1.x.3', '~1.x.3', 'x.1', '*.1.x', '>*', '<*', '>=*', '<=*', '=*', '~*', '^*', '>x', '<X',
    '* *', '**', '1.2.* *',
    //Hyphen ranges
    '=1.2.3 - 2', 'v1.2.3 - 2', '1.2.3 - 2.3.4', '1.2 - 2.3', '1.2.3-beta - 2', '1.2.3 - 2.3.4-rc.1', '1.2.3 -2', '1.2.3- 2',
    '1.2.3 - 2 - 3', '* - 2', '1.2.3 - *', 'x - x', '1.2.3+b - 2.3.4+c', ' 1.2.3 - 2.3.4 ', '1.2.3  -  2.3.4', '1.2.3\t-\t2.3.4',
    '1.2.3 - 2.3.4 || 3', '>=1.2.3 - 2', '1.x - 2.x', '1.2.x - 2.3.x', 'v1 - v2',
    //Spaces after the operators, tildes and carets
    '> 1.2.3', '>= 1.2.3', '~ 1.2.3', '^ 1.2.3', '~> 1.2', '<   1.2.3', '> =1.2.3', '>= v1.2.3', '>=v1.2.3', '>==1.2.3', '>= = 1.2.3',
    '~ > 1.2', '^ ^1.2', '~~1.2', '< 1.2.3 > 1.0.0', '>1.0.0<1.2.3', '>=1.2.3+build', '>=1.2.3+build <2+b', '1.2.3+build.1+x',
    //Carets and tildes
    '^0.0.1', '^0.0', '^0', '^0.1.2', '^0.0.0', '^0.0.x', '^0.x', '^1.2.3-beta.2', '~1.2.3-beta.2', '^0.0.1-beta', '^0.1.2-beta',
    '^1', '^1.2', '^1.2.x', '~1', '~1.2', '~>1.2.3', '~>1', '~0.0.1', '^v1.2.3', '^=1.2.3', '~v1.2', '^1.2.3-0',
    //x-ranges with operators
    '>1', '>1.2', '>=1.2', '<1.2', '<=1.2', '=1.2', '<=1', '>=1.x', '<1.x.x', '>1.2.x-beta', '1.2.x-beta', '=1', '1', '1.2',
    //The limits of the numbers
    '^9007199254740991', '~9007199254740991.1', '>9007199254740991', '^1.9007199254740991', '<=9999999999999999999999.x',
    '>99999999999999999999.x', '^9007199254740990.0.0', '<=9007199254740991.x', `>=1.2.3-${'a'.repeat(250)}`,
    `>=1.2.3-${'a'.repeat(251)}`, `^${'1'.repeat(257)}`, `1.2.3 - ${'9'.repeat(25)}`,
    //The bounds of the regular expressions: a prerelease dropped by an x-range, too long to match
    `1.2.x-${'a'.repeat(251)}`, `1.2.x-${'a'.repeat(252)}`, `1.2.x-${'a'.repeat(300)}`, `~1.2.x-${'a'.repeat(300)}`, `^1.2.x-${'a'.repeat(300)}`,
    `1.2.3 - 2.3.x-${'a'.repeat(300)}`, `>=1.2.x-${'1'.repeat(257)}`, `>=1.2.x-${'1'.repeat(258)}`, `1.x.x-${'1'.repeat(256)}a${'b'.repeat(250)}`,
    `1.x.x-${'1'.repeat(256)}a${'b'.repeat(251)}`,
    //Invalid or empty
    '', ' ', '||', '|| ||', '1.2.3 ||', '|| 1.2.3', '1 | 2', 'foo', '>=1.2.3 foo', 'foo || 1.2.3', '>=', '<=>1', '1.2.3 >', '!1.2.3',
    'latest', '1.2.3 && 2', '>=1.2.3,<2', '1.2.3-', '1.2.3+',
    //Exact versions and prereleases
    '1.2.3', '=1.2.3', 'v1.2.3', '1.2.3-beta', '1.2.3-beta.2', '>1.2.3-beta', '<1.2.4-0', '<1.2.3', '>=1.2.3-beta <1.2.4',
    '>1.2.3-beta.1 <1.2.3-beta.5', '>=1.2.3-0 <1.2.3', '<0.0.0-0', '>=0.0.0', '>=0.0.0-0', '>0.0.0-0',
    ...SPACES.map((space: string): string => `>=1.2.3${space}<2.0.0`), ...SPACES.map((space: string): string => `${space}^1.2${space}||${space}~2${space}`),
    `>=1.2.3${ZERO_WIDTH_SPACE}<2`
]

const HAND_SATISFYING: string[] = [
    '0.0.0', '0.0.0-0', '0.0.1', '0.0.1-beta', '0.0.2-0', '0.1.0', '0.1.2', '0.1.2-beta.1', '0.2.0', '1.0.0-alpha', '1.0.0-beta', '1.0.0',
    '1.2.0', '1.2.2', '1.2.3-0', '1.2.3-beta', '1.2.3-beta.2', '1.2.3-beta.3', '1.2.3', '1.2.4-beta', '1.2.4', '1.3.0-0', '1.3.0',
    '1.9.9', '2.0.0-0', '2.0.0-rc.1', '2.0.0', '2.3.4-rc.1', '2.3.4', '2.3.5', '2.4.0-0', '3.0.0', '9007199254740990.0.0',
    '9007199254740991.0.0', 'v1.2.3', '1.2.3+build', ' 1.2.3', 'foo', '', `1.2.3-${'a'.repeat(250)}`
]

const HAND_PAIRS: [string, string][] = [
    ['1.2.3-9007199254740992', '1.2.3-9007199254740993'], ['1.2.3-alpha.9007199254740993', '1.2.3-alpha.9007199254740992'],
    ['1.2.3-9007199254740991', '1.2.3-9007199254740990'], ['1.2.3-9007199254740991', '1.2.3-alpha'], ['1.2.3-9007199254740991', '1.2.3-1'],
    ['1.0.0-alpha', '1.0.0-alpha.1'], ['1.0.0-alpha.1', '1.0.0-alpha.beta'], ['1.0.0-alpha.beta', '1.0.0-beta'], ['1.0.0-beta', '1.0.0-beta.2'],
    ['1.0.0-beta.2', '1.0.0-beta.11'], ['1.0.0-beta.11', '1.0.0-rc.1'], ['1.0.0-rc.1', '1.0.0'], ['1.0.0-1', '1.0.0-a'], ['1.0.0-A', '1.0.0-a'],
    ['1.0.0--', '1.0.0-0'], ['1.0.0-1a', '1.0.0-2'], ['1.0.0+1', '1.0.0+2'], ['v1.0.0', '1.0.0'], ['1.0.0', '1.0.0-0'], ['2.0.0', '10.0.0'],
    ['1.10.0', '1.9.0'], ['1.0.0', 'foo'], ['foo', '1.0.0'], ['foo', 'bar'], ['1.0.0', ''], [`1.2.3-${'a'.repeat(251)}`, '1.0.0'],
    ['9007199254740992.0.0', '1.0.0'], ['1.0.9007199254740992', '1.0.0'], ['0.9007199254740992.0', '1.0.0']
]

const HAND_LISTS: string[][] = [
    [], ['foo'], ['1.0.0'], ['1.0.0', 'foo'], ['foo', '1.0.0'], ['foo', 'bar', '1.0.0'], ['1.0.0+01.b', '1.0.0+1.a'], ['1.0.0+1.a', '1.0.0+01.b'],
    ['1.0.0', 'v1.0.0', '1.0.0+b', ' 1.0.0'], ['1.0.0+2', '1.0.0+10', '1.0.0+a', '1.0.0', '1.0.0+1.1', '1.0.0+1'],
    ['1.0.0-rc.1', '1.0.0-beta.11', '1.0.0-beta.2', '1.0.0-beta', '1.0.0-alpha.beta', '1.0.0-alpha.1', '1.0.0-alpha', '1.0.0'],
    ['1.2.3-9007199254740993', '1.2.3-9007199254740992', '1.2.3-alpha', '1.2.3-1'], ['1.0.0+9007199254740993', '1.0.0+9007199254740992']
]

describe('SemVer', (): void => {

    it('parses and normalizes versions as semver', (): void => {
        const versions: string[] = [...HAND_VERSIONS, ...Array.from({length: 20000}, randomVersion)]
        let valid: number = 0
        for (const version of versions) {
            assert.deepStrictEqual(SemVer.parse(version), upstreamParts(version), JSON.stringify(version))
            assert.strictEqual(SemVer.valid(version), semver.valid(version), JSON.stringify(version))
            if (semver.valid(version) !== null) valid++
        }
        assert.ok(valid > versions.length / 2 && valid < versions.length * 0.95, `${valid} valid`)
    })

    it('compares versions as semver, throwing on the invalid ones', (): void => {
        const close = (): string => chance(0.25) ? pick(['1.0.0', 'v1.0.0', '1.0.0+b', ' 1.0.0', '1.0.0-0', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0+01']) : randomVersion()
        const pairs: [string, string][] = [...HAND_PAIRS, ...Array.from({length: 20000}, (): [string, string] => [close(), close()])]
        const counts: Record<string, number> = {}
        for (const [a, b] of pairs) {
            const outcome: { value?: unknown, error?: string } = outcomeOf((): unknown => SemVer.compare(a, b))
            assert.deepStrictEqual(outcome, outcomeOf((): unknown => semver.compare(a, b)), `${JSON.stringify(a)} ${JSON.stringify(b)}`)
            const key: string = outcome.error === undefined ? String(outcome.value) : 'error'
            counts[key] = (counts[key] ?? 0) + 1
        }
        for (const key of ['-1', '0', '1', 'error']) assert.ok(counts[key] > 500, `${key}: ${counts[key]}`)
    })

    it('sorts versions as semver, in both orders, throwing on the invalid ones', (): void => {
        const element = (): string => chance(0.04) ? mutate(randomValidVersion()) : chance(0.3) ? pick(['1.0.0', 'v1.0.0', '1.0.0+b', '1.0.0+01', '1.0.0+1', '1.0.0-0']) : randomValidVersion()
        const lists: string[][] = [...HAND_LISTS, ...Array.from({length: 5000}, (): string[] => Array.from({length: Math.floor(random() * 12)}, element))]
        let sorted: number = 0
        let thrown: number = 0
        for (const list of lists) {
            const copy: string[] = [...list]
            const ascending: { value?: unknown, error?: string } = outcomeOf((): unknown => SemVer.sort(list))
            assert.deepStrictEqual(ascending, outcomeOf((): unknown => semver.sort([...list])), JSON.stringify(list))
            assert.deepStrictEqual(outcomeOf((): unknown => SemVer.sort(list, 'asc')), ascending, JSON.stringify(list))
            const descending: { value?: unknown, error?: string } = outcomeOf((): unknown => SemVer.sort(list, 'desc'))
            assert.deepStrictEqual(descending, outcomeOf((): unknown => semver.rsort([...list])), JSON.stringify(list))
            assert.deepStrictEqual(list, copy)
            if (ascending.error !== undefined) thrown++
            else if (list.length > 1) sorted++
        }
        assert.ok(sorted > 3000 && thrown > 200, `${sorted} sorted, ${thrown} thrown`)
    })

    it('matches versions against ranges as semver, with and without includePrerelease', (): void => {
        const counts: Record<string, number> = {cases: 0, satisfied: 0, unsatisfied: 0, invalidRanges: 0, prereleasesSatisfied: 0, includePrereleaseChanges: 0}
        const check = (version: string, range: string): void => {
            const results: boolean[] = []
            for (const options of [undefined, {}, {includePrerelease: false}, {includePrerelease: true}]) {
                const result: boolean = SemVer.satisfies(version, range, options)
                assert.strictEqual(result, semver.satisfies(version, range, options), `${JSON.stringify(version)} ${JSON.stringify(range)} ${JSON.stringify(options)}`)
                counts.cases++
                counts[result ? 'satisfied' : 'unsatisfied']++
                if (result && semver.prerelease(version)) counts.prereleasesSatisfied++
                results.push(result)
            }
            if (results[0] !== results[3]) counts.includePrereleaseChanges++
        }
        const ranges: string[] = [...HAND_RANGES, ...Array.from({length: 6000}, randomRange)]
        for (const range of ranges) {
            if (semver.validRange(range) === null) counts.invalidRanges++
            const versions: string[] = HAND_RANGES.includes(range) ? HAND_SATISFYING : Array.from({length: 12}, (): string => chance(0.7) ? pick(HAND_SATISFYING) : randomVersion())
            for (const version of versions) check(version, range)
        }
        assert.ok(counts.satisfied > 20000, `${counts.satisfied} satisfied`)
        assert.ok(counts.unsatisfied > 20000, `${counts.unsatisfied} unsatisfied`)
        assert.ok(counts.invalidRanges > 500 && counts.invalidRanges < ranges.length / 2, `${counts.invalidRanges} invalid ranges`)
        assert.ok(counts.prereleasesSatisfied > 3000, `${counts.prereleasesSatisfied} prereleases satisfied`)
        assert.ok(counts.includePrereleaseChanges > 1000, `${counts.includePrereleaseChanges} changed by includePrerelease`)
    })

    it('finds the highest and the lowest satisfying versions as semver', (): void => {
        const counts: Record<string, number> = {cases: 0, found: 0, none: 0}
        const ranges: string[] = [...HAND_RANGES, ...Array.from({length: 4000}, randomRange)]
        for (const range of ranges) {
            const lists: string[][] = [HAND_SATISFYING, ['1.2.3', 'v1.2.3', '1.2.3+b', ' 1.2.3 ', '1.2.4-beta', '1.2.4-beta+x', 'v1.2.4-beta'],
                Array.from({length: Math.floor(random() * 12)}, (): string => chance(0.6) ? pick(HAND_SATISFYING) : randomVersion())]
            for (const versions of lists) {
                for (const options of [undefined, {includePrerelease: true}]) {
                    for (const method of ['maxSatisfying', 'minSatisfying'] as const) {
                        const result: string | null = SemVer[method](versions, range, options)
                        assert.strictEqual(result, semver[method](versions, range, options), `${method} ${JSON.stringify(versions)} ${JSON.stringify(range)} ${JSON.stringify(options)}`)
                        counts.cases++
                        counts[result === null ? 'none' : 'found']++
                    }
                }
            }
        }
        assert.ok(counts.found > 10000 && counts.none > 10000, JSON.stringify(counts))
    })

    it('gives the results of its documentation', (): void => {
        assert.deepStrictEqual([SemVer.valid('v1.2.3-beta.1+exp.5'), SemVer.valid('1.2')], ['1.2.3-beta.1', null])
        assert.deepStrictEqual(SemVer.parse('v1.2.3-beta.1+exp.5'), {major: 1, minor: 2, patch: 3, prerelease: ['beta', 1], build: ['exp', '5'], version: '1.2.3-beta.1'})
        assert.strictEqual(SemVer.parse('1.2'), null)
        assert.deepStrictEqual([SemVer.valid(' v1.2.3-rc.1+build.7 '), SemVer.valid('01.2.3'), SemVer.valid('1.2.3.4')], ['1.2.3-rc.1', null, null])
        assert.deepStrictEqual([SemVer.compare('1.2.3-beta.1', '1.2.3'), SemVer.compare('1.10.0', '1.9.0'), SemVer.compare('1.0.0-alpha.10', '1.0.0-alpha.9'),
            SemVer.compare('1.0.0-beta', '1.0.0'), SemVer.compare('1.0.0+build.1', 'v1.0.0')], [-1, 1, 1, -1, 0])
        assert.throws((): unknown => SemVer.compare('1.2', '1.2.0'), TypeError)
        assert.deepStrictEqual(SemVer.sort(['1.10.0', '1.2.0', '1.2.0-rc.1', 'v1.9.0']), ['1.2.0-rc.1', '1.2.0', 'v1.9.0', '1.10.0'])
        assert.deepStrictEqual(SemVer.sort(['1.0.0', '2.0.0-beta', '1.5.0'], 'desc'), ['2.0.0-beta', '1.5.0', '1.0.0'])
        assert.deepStrictEqual([SemVer.satisfies('1.4.0', '^1.2.0'), SemVer.satisfies('2.0.0', '^1.2.0'), SemVer.satisfies('1.4.2', '^1.2.3'),
            SemVer.satisfies('0.3.0', '^0.2.3'), SemVer.satisfies('2.1.0', '>=1.2.7 <1.3.0 || >=2.0.0'), SemVer.satisfies('1.3.0-beta.1', '^1.2.3'),
            SemVer.satisfies('1.3.0-beta.1', '^1.2.3', {includePrerelease: true})], [true, false, true, false, true, false, true])
        assert.deepStrictEqual([SemVer.satisfies('1.2.3-beta.2', '>=1.2.3-beta.1'), SemVer.satisfies('1.2.4-beta.1', '>=1.2.3-beta.1')], [true, false])
        assert.strictEqual(SemVer.maxSatisfying(['1.2.3', '1.3.0', '2.0.0'], '~1.2 || ~1.3'), '1.3.0')
        assert.strictEqual(SemVer.maxSatisfying(['1.2.3', '1.2.4', '1.3.0', '2.0.0'], '~1.2.0'), '1.2.4')
        assert.strictEqual(SemVer.maxSatisfying(['1.2.3', '1.2.4'], '>=2'), null)
        assert.strictEqual(SemVer.minSatisfying(['1.2.3', '1.2.4', '1.3.0', '2.0.0'], '^1.2.4'), '1.2.4')
        assert.strictEqual(SemVer.minSatisfying(['2.0.0-rc.1', '2.0.0'], '>=2.0.0-rc.0'), '2.0.0-rc.1')
    })

    it('gives the natives of Bun only the versions and ranges semver takes', (): void => {
        //The gates of the executables compiled by Bun (the test of the builder compares the results): random versions and ranges
        //of their grammar, the same with a character inserted, removed or replaced, and long ones
        let seed: number = 20261226
        const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
        const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)]
        const number = (): string => pick(['0', '1', '2', '10', '999999999999999', '9999999999999999', '01'])
        const prerelease = (): string => random() < 0.4 ? '-' + Array.from({length: 1 + Math.floor(random() * 3)}, (): string => pick(['alpha', '0', '1', '01', '1a', '-', 'x', 'a'.repeat(250)])).join('.') : ''
        const version = (): string => [number(), number(), number()].join('.') + prerelease() + (random() < 0.1 ? '+' + pick(['b', '0a', '']) : '')
        const partial = (): string => Array.from({length: pick([1, 2, 3])}, (): string => random() < 0.2 ? pick(['x', 'X', '*']) : number()).join('.') + (random() < 0.3 ? prerelease() : '')
        const comparator = (): string => pick(['', '=', '<', '<=', '>', '>=', '^', '~']) + partial()
        const alternative = (): string => random() < 0.15 ? partial() + ' - ' + partial() : Array.from({length: 1 + Math.floor(random() * 3)}, comparator).join(' ')
        const range = (): string => Array.from({length: 1 + Math.floor(random() * 3)}, alternative).join(' || ')
        const characters: string[] = ['0', '1', '9', '.', '-', '+', 'x', '*', '^', '~', '<', '>', '=', ' ', '|', 'a', 'v', '\t']
        const mutate = (text: string): string => {
            const at: number = Math.floor(random() * (text.length + 1))
            const kind: number = Math.floor(random() * 3)
            return kind === 0 ? text.slice(0, at) + pick(characters) + text.slice(at) : kind === 1 ? text.slice(0, at) + text.slice(at + 1) : text.slice(0, at) + pick(characters) + text.slice(at + 1)
        }
        const counts: Record<string, number> = {versions: 0, ranges: 0}
        for (let index: number = 0; index < 40000; index++) {
            for (const text of [version(), mutate(version()), mutate(mutate(version()))]) {
                if (!isStrictVersion(text)) continue
                counts.versions++
                assert.ok(semver.valid(text) !== null && SemVer.parse(text) !== null, `version ${JSON.stringify(text)}`)
            }
            for (const text of [range(), mutate(range()), mutate(mutate(range()))]) {
                if (!isStrictRange(text)) continue
                counts.ranges++
                assert.ok(semver.validRange(text) !== null, `range ${JSON.stringify(text)}`)
            }
        }
        assert.ok(counts.versions > 10000 && counts.ranges > 5000, JSON.stringify(counts))
    })
})
