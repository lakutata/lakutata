import {compiledBun} from './internal/BunNative.js'
import {isStrictTest, isStrictVersion} from './internal/StrictSemVer.js'

/**
 * Derived from classes/semver.js, classes/comparator.js, classes/range.js, internal/re.js and internal/identifiers.js
 * of semver 7.8.5 (ISC, see THIRD_PARTY_NOTICES.md): its strict parsing (no loose mode), its precedence and its range
 * matching, the ranges rewritten into comparators by the same steps and regular expressions
 */

/**
 * The parts of a version, as `SemVer.parse()` returns them.
 */
export interface SemVerParts {
    /**
     * The major version.
     */
    major: number
    /**
     * The minor version.
     */
    minor: number
    /**
     * The patch version.
     */
    patch: number
    /**
     * The prerelease identifiers (`1.2.3-beta.1` gives `['beta', 1]`), empty for a release; numeric identifiers are
     * numbers unless they reach `Number.MAX_SAFE_INTEGER`.
     */
    prerelease: (string | number)[]
    /**
     * The build metadata identifiers (`1.2.3+exp.5` gives `['exp', '5']`), as strings.
     */
    build: string[]
    /**
     * The normalized version: `major.minor.patch` and the prerelease, without a leading `v`, surrounding whitespace or
     * build metadata.
     */
    version: string
}

/**
 * How a version is matched against a range.
 */
export interface SemVerRangeOptions {
    /**
     * Let a prerelease version satisfy a range whenever it is within the range's bounds. Without this option, a
     * prerelease version satisfies a range only through a comparator that has a prerelease with the same
     * `major.minor.patch`: `1.2.3-beta.2` satisfies `>=1.2.3-beta.1`, but `1.2.4-beta.1` does not.
     * @default false
     */
    includePrerelease?: boolean
}

/**
 * A comparator of a range: its operator (`''` for equality) and its version, `null` for the comparator matching any
 * version
 */
type Comparator = {
    operator: string
    semver: SemVerParts | null
}

/**
 * The longest version string accepted
 */
const MAX_LENGTH: number = 256

//The regular expressions of semver in their bounded form, as semver uses them: the bounds also limit what a range
//(of any length) matches
const NUMERIC: string = '0|[1-9]\\d{0,256}'
const LOOSE_NUMERIC: string = '\\d{1,256}'
const NON_NUMERIC: string = '\\d{0,256}[a-zA-Z-][a-zA-Z0-9-]{0,250}'
const PRERELEASE_IDENTIFIER: string = `(?:${NON_NUMERIC}|${NUMERIC})`
const LOOSE_PRERELEASE_IDENTIFIER: string = `(?:${NON_NUMERIC}|${LOOSE_NUMERIC})`
const PRERELEASE: string = `(?:-(${PRERELEASE_IDENTIFIER}(?:\\.${PRERELEASE_IDENTIFIER})*))`
const BUILD_IDENTIFIER: string = '[a-zA-Z0-9-]{1,250}'
const BUILD: string = `(?:\\+(${BUILD_IDENTIFIER}(?:\\.${BUILD_IDENTIFIER})*))`
const FULL_PLAIN: string = `v?(${NUMERIC})\\.(${NUMERIC})\\.(${NUMERIC})${PRERELEASE}?${BUILD}?`
const LOOSE_PLAIN: string = `[v=\\s]*(${LOOSE_NUMERIC})\\.(${LOOSE_NUMERIC})\\.(${LOOSE_NUMERIC})(?:-?(${LOOSE_PRERELEASE_IDENTIFIER}(?:\\.${LOOSE_PRERELEASE_IDENTIFIER})*))?${BUILD}?`
const GTLT: string = '((?:<|>)?=?)'
const X_IDENTIFIER: string = `${NUMERIC}|x|X|\\*`
const X_PLAIN: string = `[v=\\s]*(${X_IDENTIFIER})(?:\\.(${X_IDENTIFIER})(?:\\.(${X_IDENTIFIER})(?:${PRERELEASE})?${BUILD}?)?)?`

const VERSION_REGEXP: RegExp = new RegExp(`^${FULL_PLAIN}$`)
const COMPARATOR_REGEXP: RegExp = new RegExp(`^${GTLT}\\s{0,1}(${FULL_PLAIN})$|^$`)
const HYPHEN_RANGE_REGEXP: RegExp = new RegExp(`^\\s{0,1}(${X_PLAIN})\\s{1,1}-\\s{1,1}(${X_PLAIN})\\s{0,1}$`)
//The trims are global (used by replace() only); the comparator trim matches the loose versions too, in strict mode
const COMPARATOR_TRIM_REGEXP: RegExp = new RegExp(`(\\s{0,1})${GTLT}\\s{0,1}(${LOOSE_PLAIN}|${X_PLAIN})`, 'g')
const TILDE_TRIM_REGEXP: RegExp = /(\s{0,1})(?:~>?)\s{1,1}/g
const CARET_TRIM_REGEXP: RegExp = /(\s{0,1})(?:\^)\s{1,1}/g
const TILDE_REGEXP: RegExp = new RegExp(`^(?:~>?)${X_PLAIN}$`)
const CARET_REGEXP: RegExp = new RegExp(`^(?:\\^)${X_PLAIN}$`)
const X_RANGE_REGEXP: RegExp = new RegExp(`^${GTLT}\\s{0,1}${X_PLAIN}$`)
const STAR_REGEXP: RegExp = /(<|>)?=?\s{0,1}\*/
const GTE0_REGEXP: RegExp = /^\s{0,1}>=\s{0,1}0\.0\.0\s{0,1}$/
const GTE0_PRERELEASE_REGEXP: RegExp = /^\s{0,1}>=\s{0,1}0\.0\.0-0\s{0,1}$/
const BUILD_REGEXP: RegExp = new RegExp(BUILD)
//The build metadata stripped from a range first, unbounded
const BUILD_STRIP_REGEXP: RegExp = /(?:\+([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))/g
const NUMERIC_IDENTIFIER_REGEXP: RegExp = /^[0-9]+$/
const WHITESPACE_REGEXP: RegExp = /\s+/
const WHITESPACES_REGEXP: RegExp = /\s+/g

/**
 * The parts of a version; a TypeError (with the message of semver) when it is invalid
 * @param version
 */
function parseVersion(version: string): SemVerParts {
    if (typeof version !== 'string') throw new TypeError(`Invalid version. Must be a string. Got type "${typeof version}".`)
    if (version.length > MAX_LENGTH) throw new TypeError(`version is longer than ${MAX_LENGTH} characters`)
    const match: RegExpMatchArray | null = version.trim().match(VERSION_REGEXP)
    if (!match) throw new TypeError(`Invalid Version: ${version}`)
    const major: number = +match[1]
    const minor: number = +match[2]
    const patch: number = +match[3]
    if (major > Number.MAX_SAFE_INTEGER) throw new TypeError('Invalid major version')
    if (minor > Number.MAX_SAFE_INTEGER) throw new TypeError('Invalid minor version')
    if (patch > Number.MAX_SAFE_INTEGER) throw new TypeError('Invalid patch version')
    const prerelease: (string | number)[] = match[4] ? match[4].split('.').map((identifier: string): string | number => {
        if (NUMERIC_IDENTIFIER_REGEXP.test(identifier) && +identifier < Number.MAX_SAFE_INTEGER) return +identifier
        return identifier
    }) : []
    return {
        major: major,
        minor: minor,
        patch: patch,
        prerelease: prerelease,
        build: match[5] ? match[5].split('.') : [],
        version: `${major}.${minor}.${patch}${prerelease.length ? `-${prerelease.join('.')}` : ''}`
    }
}

/**
 * The parts of a version, null when it is invalid
 * @param version
 */
function tryParseVersion(version: string): SemVerParts | null {
    try {
        return parseVersion(version)
    } catch {
        return null
    }
}

/**
 * The order of two identifiers: the numeric ones by their values and before the others, which are in ASCII order
 * @param a
 * @param b
 */
function compareIdentifiers(a: string | number, b: string | number): -1 | 0 | 1 {
    if (typeof a === 'number' && typeof b === 'number') return a === b ? 0 : a < b ? -1 : 1
    const aNumeric: boolean = NUMERIC_IDENTIFIER_REGEXP.test(String(a))
    const bNumeric: boolean = NUMERIC_IDENTIFIER_REGEXP.test(String(b))
    if (aNumeric && bNumeric) return +a === +b ? 0 : +a < +b ? -1 : 1
    if (aNumeric) return -1
    if (bNumeric) return 1
    return a === b ? 0 : String(a) < String(b) ? -1 : 1
}

/**
 * The order of two lists of identifiers, decided by the first pair which differs (a longer list after its prefix)
 * @param a
 * @param b
 */
function compareIdentifierLists(a: (string | number)[], b: (string | number)[]): -1 | 0 | 1 {
    for (let index: number = 0; ; index++) {
        const left: string | number | undefined = a[index]
        const right: string | number | undefined = b[index]
        if (left === undefined && right === undefined) return 0
        if (right === undefined) return 1
        if (left === undefined) return -1
        if (left !== right) return compareIdentifiers(left, right)
    }
}

/**
 * The precedence of two versions (SemVer 2.0.0): major, minor, patch, then a release after its prereleases, which are
 * ordered by their identifiers; the build metadata is ignored
 * @param a
 * @param b
 */
function compareVersions(a: SemVerParts, b: SemVerParts): -1 | 0 | 1 {
    if (a.version === b.version) return 0
    if (a.major !== b.major) return a.major < b.major ? -1 : 1
    if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
    if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
    if (a.prerelease.length && !b.prerelease.length) return -1
    if (!a.prerelease.length && b.prerelease.length) return 1
    return compareIdentifierLists(a.prerelease, b.prerelease)
}

/**
 * The order of two versions by precedence, then by their build metadata
 * @param a
 * @param b
 */
function compareVersionsAndBuilds(a: SemVerParts, b: SemVerParts): -1 | 0 | 1 {
    return compareVersions(a, b) || compareIdentifierLists(a.build, b.build)
}

/**
 * Whether a part of a range is a wildcard: `x`, `X`, `*` or missing
 * @param identifier
 */
function isX(identifier: string | undefined): boolean {
    return !identifier || identifier.toLowerCase() === 'x' || identifier === '*'
}

/**
 * A caret range as comparators: `^1.2.3` is `>=1.2.3 <2.0.0-0`, `^0.2.3` is `>=0.2.3 <0.3.0-0`, `^0.0.3` is
 * `>=0.0.3 <0.0.4-0`
 * @param comparator
 * @param includePrerelease
 */
function replaceCaret(comparator: string, includePrerelease: boolean): string {
    const z: string = includePrerelease ? '-0' : ''
    return comparator.replace(CARET_REGEXP, (_: string, major: string, minor: string | undefined, patch: string | undefined, prerelease: string | undefined): string => {
        if (isX(major)) return ''
        if (isX(minor)) return `>=${major}.0.0${z} <${+major + 1}.0.0-0`
        if (isX(patch)) return major === '0' ? `>=${major}.${minor}.0${z} <${major}.${+minor! + 1}.0-0` : `>=${major}.${minor}.0${z} <${+major + 1}.0.0-0`
        const from: string = prerelease ? `>=${major}.${minor}.${patch}-${prerelease}` : `>=${major}.${minor}.${patch}`
        if (major !== '0') return `${from} <${+major + 1}.0.0-0`
        return minor === '0' ? `${from} <${major}.${minor}.${+patch! + 1}-0` : `${from} <${major}.${+minor! + 1}.0-0`
    })
}

/**
 * A tilde range as comparators: `~1.2.3` is `>=1.2.3 <1.3.0-0`, `~1` is `>=1.0.0 <2.0.0-0`
 * @param comparator
 * @param includePrerelease
 */
function replaceTilde(comparator: string, includePrerelease: boolean): string {
    const z: string = includePrerelease ? '-0' : ''
    return comparator.replace(TILDE_REGEXP, (_: string, major: string, minor: string | undefined, patch: string | undefined, prerelease: string | undefined): string => {
        if (isX(major)) return ''
        if (isX(minor)) return `>=${major}.0.0${z} <${+major + 1}.0.0-0`
        if (isX(patch)) return `>=${major}.${minor}.0${z} <${major}.${+minor! + 1}.0-0`
        if (prerelease) return `>=${major}.${minor}.${patch}-${prerelease} <${major}.${+minor! + 1}.0-0`
        return `>=${major}.${minor}.${patch} <${major}.${+minor! + 1}.0-0`
    })
}

/**
 * An x-range (with an operator or not) as comparators: `1.2.x` is `>=1.2.0 <1.3.0-0`, `>1.2` is `>=1.3.0`, `<=1.2` is
 * `<1.3.0-0`; a wildcard before a number leaves it unchanged (an invalid comparator)
 * @param comparator
 * @param includePrerelease
 */
function replaceXRange(comparator: string, includePrerelease: boolean): string {
    const trimmed: string = comparator.trim()
    return trimmed.replace(X_RANGE_REGEXP, (match: string, gtlt: string, major: string, minor: string | undefined, patch: string | undefined): string => {
        if ((isX(major) && !isX(minor)) || (isX(minor) && !!patch && !isX(patch))) return trimmed
        const xMajor: boolean = isX(major)
        const xMinor: boolean = xMajor || isX(minor)
        const xPatch: boolean = xMinor || isX(patch)
        const operator: string = gtlt === '=' && xPatch ? '' : gtlt
        const z: string = includePrerelease ? '-0' : ''
        if (xMajor) return operator === '>' || operator === '<' ? '<0.0.0-0' : '*'
        if (operator && xPatch) {
            if (operator === '>') return xMinor ? `>=${+major + 1}.0.0${z}` : `>=${major}.${+minor! + 1}.0${z}`
            if (operator === '<=') return xMinor ? `<${+major + 1}.0.0-0` : `<${major}.${+minor! + 1}.0-0`
            return `${operator}${major}.${xMinor ? 0 : minor}.0${operator === '<' ? '-0' : z}`
        }
        if (xMinor) return `>=${major}.0.0${z} <${+major + 1}.0.0-0`
        if (xPatch) return `>=${major}.${minor}.0${z} <${major}.${+minor! + 1}.0-0`
        return match
    })
}

/**
 * A hyphen range as comparators: `1.2.3 - 2.3.4` is `>=1.2.3 <=2.3.4`, a partial upper bound an x-range
 * (`1.2 - 2.3` is `>=1.2.0 <2.4.0-0`)
 * @param range
 * @param includePrerelease
 */
function replaceHyphen(range: string, includePrerelease: boolean): string {
    const z: string = includePrerelease ? '-0' : ''
    return range.replace(HYPHEN_RANGE_REGEXP, (_: string,
        from: string, fromMajor: string, fromMinor: string | undefined, fromPatch: string | undefined, fromPrerelease: string | undefined, _fromBuild: string | undefined,
        to: string, toMajor: string, toMinor: string | undefined, toPatch: string | undefined, toPrerelease: string | undefined): string => {
        let lower: string
        if (isX(fromMajor)) lower = ''
        else if (isX(fromMinor)) lower = `>=${fromMajor}.0.0${z}`
        else if (isX(fromPatch)) lower = `>=${fromMajor}.${fromMinor}.0${z}`
        else if (fromPrerelease) lower = `>=${from}`
        else lower = `>=${from}${z}`
        let upper: string
        if (isX(toMajor)) upper = ''
        else if (isX(toMinor)) upper = `<${+toMajor + 1}.0.0-0`
        else if (isX(toPatch)) upper = `<${toMajor}.${+toMinor! + 1}.0-0`
        else if (toPrerelease) upper = `<=${toMajor}.${toMinor}.${toPatch}-${toPrerelease}`
        else if (includePrerelease) upper = `<${toMajor}.${toMinor}.${+toPatch! + 1}-0`
        else upper = `<=${to}`
        return `${lower} ${upper}`.trim()
    })
}

/**
 * A part of a range, between spaces, as plain comparators (carets, tildes, x-ranges and stars replaced)
 * @param part
 * @param includePrerelease
 */
function desugar(part: string, includePrerelease: boolean): string {
    let text: string = part.replace(BUILD_REGEXP, '')
    text = text.trim().split(WHITESPACE_REGEXP).map((comparator: string): string => replaceCaret(comparator, includePrerelease)).join(' ')
    text = text.trim().split(WHITESPACE_REGEXP).map((comparator: string): string => replaceTilde(comparator, includePrerelease)).join(' ')
    text = text.split(WHITESPACE_REGEXP).map((comparator: string): string => replaceXRange(comparator, includePrerelease)).join(' ')
    //A star (with its operator) means any version: removed, the first one only
    return text.trim().replace(STAR_REGEXP, '')
}

/**
 * A comparator: an operator and a version, or the empty string (any version)
 * @param comparator
 */
function parseComparator(comparator: string): Comparator {
    const text: string = comparator.trim().split(WHITESPACE_REGEXP).join(' ')
    const match: RegExpMatchArray | null = text.match(COMPARATOR_REGEXP)
    if (!match) throw new TypeError(`Invalid comparator: ${text}`)
    return {
        operator: match[1] === undefined || match[1] === '=' ? '' : match[1],
        semver: match[2] ? parseVersion(match[2]) : null
    }
}

/**
 * The comparators of an alternative of a range (the comparators separated by spaces)
 * @param alternative
 * @param includePrerelease
 */
function parseAlternative(alternative: string, includePrerelease: boolean): Comparator[] {
    let text: string = alternative.replace(BUILD_STRIP_REGEXP, '')
    text = replaceHyphen(text, includePrerelease)
    //The spaces after an operator, a tilde and a caret removed: `> 1.2.3` is `>1.2.3`
    text = text.replace(COMPARATOR_TRIM_REGEXP, '$1$2$3')
    text = text.replace(TILDE_TRIM_REGEXP, '$1~')
    text = text.replace(CARET_TRIM_REGEXP, '$1^')
    return text
        .split(' ')
        .map((part: string): string => desugar(part, includePrerelease))
        .join(' ')
        .split(WHITESPACE_REGEXP)
        //>=0.0.0 (>=0.0.0-0 with the prereleases) is any version
        .map((comparator: string): string => comparator.trim().replace(includePrerelease ? GTE0_PRERELEASE_REGEXP : GTE0_REGEXP, ''))
        .map((comparator: string): Comparator => parseComparator(comparator))
}

/**
 * The alternatives of a range, null when it is invalid. semver drops the duplicate comparators, the comparators
 * matching any version beside others and the alternatives matching no version, which changes no result; when an
 * alternative is only comparators matching any version, the range is that alternative alone, which does: a prerelease
 * version then satisfies no other alternative.
 * @param range
 * @param includePrerelease
 */
function parseRange(range: string, includePrerelease: boolean): Comparator[][] | null {
    let alternatives: Comparator[][]
    try {
        alternatives = range
            .trim()
            .replace(WHITESPACES_REGEXP, ' ')
            .split('||')
            .map((alternative: string): Comparator[] => parseAlternative(alternative.trim(), includePrerelease))
    } catch {
        return null
    }
    if (alternatives.length > 1) {
        const any: Comparator[] | undefined = alternatives.find((comparators: Comparator[]): boolean => comparators.every((comparator: Comparator): boolean => comparator.semver === null))
        if (any) return [any]
    }
    return alternatives
}

/**
 * Whether a version satisfies a comparator
 * @param comparator
 * @param version
 */
function testComparator(comparator: Comparator, version: SemVerParts): boolean {
    if (comparator.semver === null) return true
    const order: number = compareVersions(version, comparator.semver)
    switch (comparator.operator) {
        case '<':
            return order < 0
        case '<=':
            return order <= 0
        case '>':
            return order > 0
        case '>=':
            return order >= 0
        default:
            return order === 0
    }
}

/**
 * Whether a version satisfies one of the alternatives of a range: all its comparators, and a prerelease version only
 * through a comparator with a prerelease of the same major, minor and patch (unless includePrerelease)
 * @param alternatives
 * @param version
 * @param includePrerelease
 */
function testRange(alternatives: Comparator[][], version: SemVerParts, includePrerelease: boolean): boolean {
    return alternatives.some((comparators: Comparator[]): boolean => {
        if (!comparators.every((comparator: Comparator): boolean => testComparator(comparator, version))) return false
        if (!version.prerelease.length || includePrerelease) return true
        return comparators.some((comparator: Comparator): boolean => comparator.semver !== null && comparator.semver.prerelease.length > 0
            && comparator.semver.major === version.major && comparator.semver.minor === version.minor && comparator.semver.patch === version.patch)
    })
}

/**
 * The first of the versions satisfying a range which comes before (`-1`) or after (`1`) all the others
 * @param versions
 * @param range
 * @param options
 * @param direction
 */
function extremeSatisfying(versions: string[], range: string, options: SemVerRangeOptions | undefined, direction: -1 | 1): string | null {
    const includePrerelease: boolean = !!options?.includePrerelease
    const alternatives: Comparator[][] | null = parseRange(range, includePrerelease)
    if (!alternatives) return null
    let extreme: string | null = null
    let extremeParts: SemVerParts | null = null
    for (const version of versions) {
        const parts: SemVerParts | null = tryParseVersion(version)
        if (!parts || !testRange(alternatives, parts, includePrerelease)) continue
        if (extremeParts && compareVersions(extremeParts, parts) !== -direction) continue
        extreme = version
        extremeParts = parts
    }
    return extreme
}

/**
 * Parse, compare and sort semantic versions (SemVer 2.0.0), and match them against ranges, with static methods. The
 * versions and ranges are those of npm, parsed and matched as npm's `semver` package does in strict mode. A version is
 * `major.minor.patch`, with an optional prerelease (`-beta.1`) and build metadata (`+exp.5`); a leading `v` and
 * surrounding whitespace are allowed. A range is a set of alternatives separated by `||`, each a list of comparators
 * separated by spaces: `<`, `<=`, `>`, `>=`, `=`, caret (`^1.2.3`), tilde (`~1.2.3`), x-ranges (`1.2.x`, `1.x`, `*`)
 * and hyphen ranges (`1.2.3 - 2.3.4`).
 * @example
 * ```typescript
 * import {SemVer} from 'lakutata/utils'
 *
 * console.log(SemVer.valid('v1.2.3-beta.1+exp.5'), SemVer.valid('1.2'))
 * //1.2.3-beta.1 null
 * console.log(SemVer.compare('1.2.3-beta.1', '1.2.3'))
 * //-1
 * console.log(SemVer.satisfies('1.4.0', '^1.2.0'), SemVer.satisfies('2.0.0', '^1.2.0'))
 * //true false
 * console.log(SemVer.maxSatisfying(['1.2.3', '1.3.0', '2.0.0'], '~1.2 || ~1.3'))
 * //1.3.0
 * ```
 */
export class SemVer {

    /**
     * Parse a version into its parts.
     * @param version The version: `major.minor.patch`, with an optional prerelease (`-beta.1`) and build metadata
     * (`+exp.5`); a leading `v` and surrounding whitespace are allowed; at most 256 characters.
     * @returns Its parts, or `null` when it is not a valid version.
     * @example
     * ```typescript
     * import {SemVer, type SemVerParts} from 'lakutata/utils'
     *
     * const parts: SemVerParts | null = SemVer.parse('v1.2.3-beta.1+exp.5')
     * console.log(parts?.major, parts?.minor, parts?.patch, parts?.version)
     * //1 2 3 1.2.3-beta.1
     * console.log(parts?.prerelease, parts?.build)
     * //[ 'beta', 1 ] [ 'exp', '5' ]
     * console.log(SemVer.parse('1.2'))
     * //null
     * ```
     */
    public static parse(version: string): SemVerParts | null {
        return tryParseVersion(version)
    }

    /**
     * Normalize a version: remove a leading `v`, surrounding whitespace and build metadata.
     * @param version The version (see `parse()`).
     * @returns The normalized version, or `null` when it is not a valid version.
     * @example
     * ```typescript
     * import {SemVer} from 'lakutata/utils'
     *
     * console.log(SemVer.valid(' v1.2.3-rc.1+build.7 '))
     * //1.2.3-rc.1
     * console.log(SemVer.valid('01.2.3'), SemVer.valid('1.2.3.4'))
     * //null null
     * ```
     */
    public static valid(version: string): string | null {
        return tryParseVersion(version)?.version ?? null
    }

    /**
     * Compare two versions by precedence (SemVer 2.0.0): major, minor and patch as numbers, then a prerelease before
     * its release, and prereleases by their identifiers (numeric identifiers as numbers and before the others, which
     * are in ASCII order; a longer list after its prefix). Build metadata is ignored.
     * @param a The first version.
     * @param b The second version.
     * @returns `-1` when `a` comes before `b`, `1` when it comes after, `0` when they have the same precedence.
     * @throws {TypeError} When `a` or `b` is not a valid version.
     * @example
     * ```typescript
     * import {SemVer} from 'lakutata/utils'
     *
     * console.log(SemVer.compare('1.10.0', '1.9.0'), SemVer.compare('1.0.0-alpha.10', '1.0.0-alpha.9'))
     * //1 1
     * console.log(SemVer.compare('1.0.0-beta', '1.0.0'), SemVer.compare('1.0.0+build.1', 'v1.0.0'))
     * //-1 0
     * ```
     */
    public static compare(a: string, b: string): -1 | 0 | 1 {
        if (compiledBun && isStrictVersion(a) && isStrictVersion(b)) return compiledBun.semver.order(a, b)
        return compareVersions(parseVersion(a), parseVersion(b))
    }

    /**
     * Sort versions by precedence (see `compare()`), and versions of the same precedence by their build metadata
     * (also compared as identifiers). Versions that tie keep their original order.
     * @param versions The versions; the array is not modified.
     * @param order `'asc'` (the default) or `'desc'`.
     * @returns A new array of the versions, as given (not normalized).
     * @throws {TypeError} When one of the versions is invalid (a single version is returned without being checked).
     * @example
     * ```typescript
     * import {SemVer} from 'lakutata/utils'
     *
     * console.log(SemVer.sort(['1.10.0', '1.2.0', '1.2.0-rc.1', 'v1.9.0']))
     * //[ '1.2.0-rc.1', '1.2.0', 'v1.9.0', '1.10.0' ]
     * console.log(SemVer.sort(['1.0.0', '2.0.0-beta', '1.5.0'], 'desc'))
     * //[ '2.0.0-beta', '1.5.0', '1.0.0' ]
     * ```
     */
    public static sort(versions: string[], order: 'asc' | 'desc' = 'asc'): string[] {
        const parsed: Map<string, SemVerParts> = new Map()
        const partsOf = (version: string): SemVerParts => {
            let parts: SemVerParts | undefined = parsed.get(version)
            if (!parts) {
                parts = parseVersion(version)
                parsed.set(version, parts)
            }
            return parts
        }
        const ascending = (a: string, b: string): number => {
            const left: SemVerParts = partsOf(a)
            return compareVersionsAndBuilds(left, partsOf(b))
        }
        return [...versions].sort(order === 'desc' ? (a: string, b: string): number => ascending(b, a) : ascending)
    }

    /**
     * Tell whether a version satisfies a range, as npm matches a dependency's range. The range is a set of
     * alternatives separated by `||`, and the version must satisfy one of them; an alternative is a list of
     * comparators separated by spaces, and the version must satisfy all of them:
     * - `<1.2.3`, `<=1.2.3`, `>1.2.3`, `>=1.2.3`, `=1.2.3` or `1.2.3`: compared by precedence (see `compare()`);
     * - an x-range, `1.2.x`, `1.x` or `*` (`x`, `X` and `*` are equivalent, and a missing part counts as `x`: `1.2` is
     * `1.2.x`): any value in that position, so `1.x` is `>=1.0.0 <2.0.0-0`; with an operator, `>1.2` is `>=1.3.0` and
     * `<=1.2` is `<1.3.0-0`;
     * - `~1.2.3` (or `~>1.2.3`): the patch updates, `>=1.2.3 <1.3.0-0`; `~1` is `>=1.0.0 <2.0.0-0`;
     * - `^1.2.3`: updates that keep the leftmost non-zero part, `>=1.2.3 <2.0.0-0`; `^0.2.3` is
     * `>=0.2.3 <0.3.0-0` and `^0.0.3` is `>=0.0.3 <0.0.4-0`;
     * - `1.2.3 - 2.3.4`: from the first version to the second, both inclusive; a partial bound acts as an x-range
     * (`1.2 - 2.3` is `>=1.2.0 <2.4.0-0`).
     *
     * A prerelease version satisfies an alternative only when one of its comparators has a prerelease with the same
     * `major.minor.patch` (`1.2.3-beta.2` satisfies `>=1.2.3-beta.1`, but `1.2.4-beta.1` does not), unless
     * `includePrerelease` is set. Build metadata is ignored in both the version and the range.
     * @param version The version (see `parse()`).
     * @param range The range.
     * @param options How prerelease versions are matched (see `SemVerRangeOptions`).
     * @returns `true` when the version satisfies the range; `false` when it does not, or when the version or the range
     * is invalid.
     * @example
     * ```typescript
     * import {SemVer} from 'lakutata/utils'
     *
     * console.log(SemVer.satisfies('1.4.2', '^1.2.3'), SemVer.satisfies('0.3.0', '^0.2.3'))
     * //true false
     * console.log(SemVer.satisfies('2.1.0', '>=1.2.7 <1.3.0 || >=2.0.0'))
     * //true
     * console.log(SemVer.satisfies('1.3.0-beta.1', '^1.2.3'), SemVer.satisfies('1.3.0-beta.1', '^1.2.3', {includePrerelease: true}))
     * //false true
     * ```
     */
    public static satisfies(version: string, range: string, options?: SemVerRangeOptions): boolean {
        if (compiledBun && !options?.includePrerelease && isStrictTest(version, range)) return compiledBun.semver.satisfies(version, range)
        const includePrerelease: boolean = !!options?.includePrerelease
        const alternatives: Comparator[][] | null = parseRange(range, includePrerelease)
        const parts: SemVerParts | null = tryParseVersion(version)
        return !!alternatives && !!parts && testRange(alternatives, parts, includePrerelease)
    }

    /**
     * Find the highest version that satisfies a range (see `satisfies()`).
     * @param versions The versions; invalid ones are skipped.
     * @param range The range.
     * @param options How prerelease versions are matched (see `SemVerRangeOptions`).
     * @returns The highest version that satisfies the range, as given (not normalized), and the first of those with
     * the same precedence; `null` when none does or when the range is invalid.
     * @example
     * ```typescript
     * import {SemVer} from 'lakutata/utils'
     *
     * console.log(SemVer.maxSatisfying(['1.2.3', '1.2.4', '1.3.0', '2.0.0'], '~1.2.0'))
     * //1.2.4
     * console.log(SemVer.maxSatisfying(['1.2.3', '1.2.4'], '>=2'))
     * //null
     * ```
     */
    public static maxSatisfying(versions: string[], range: string, options?: SemVerRangeOptions): string | null {
        return extremeSatisfying(versions, range, options, 1)
    }

    /**
     * Find the lowest version that satisfies a range (see `satisfies()`).
     * @param versions The versions; invalid ones are skipped.
     * @param range The range.
     * @param options How prerelease versions are matched (see `SemVerRangeOptions`).
     * @returns The lowest version that satisfies the range, as given (not normalized), and the first of those with
     * the same precedence; `null` when none does or when the range is invalid.
     * @example
     * ```typescript
     * import {SemVer} from 'lakutata/utils'
     *
     * console.log(SemVer.minSatisfying(['1.2.3', '1.2.4', '1.3.0', '2.0.0'], '^1.2.4'))
     * //1.2.4
     * console.log(SemVer.minSatisfying(['2.0.0-rc.1', '2.0.0'], '>=2.0.0-rc.0'))
     * //2.0.0-rc.1
     * ```
     */
    public static minSatisfying(versions: string[], range: string, options?: SemVerRangeOptions): string | null {
        return extremeSatisfying(versions, range, options, -1)
    }
}
