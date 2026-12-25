/**
 * A number of a version or a numeric identifier of a prerelease: no leading zero, at most 15 digits (the numbers semver
 * compares as numbers)
 */
const NUMBER: string = '(?:0|[1-9]\\d{0,14})'

/**
 * An identifier of a prerelease
 */
const IDENTIFIER: string = `(?:${NUMBER}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`

/**
 * The prerelease and the build metadata of a version
 */
const SUFFIX: string = `(?:-${IDENTIFIER}(?:\\.${IDENTIFIER})*)?(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?`

/**
 * A wildcard of a partial version
 */
const WILDCARD: string = '[xX*]'

/**
 * A partial version of a range: `1`, `1.2`, `1.x`, `*`, `1.2.3-beta.1`; wildcards only after the numbers (semver refuses
 * `*.0.x`), a prerelease only after three numbers
 */
const PARTIAL: string = `(?:${NUMBER}(?:\\.${NUMBER}(?:\\.${NUMBER}${SUFFIX}|\\.${WILDCARD})?|\\.${WILDCARD}(?:\\.${WILDCARD})?)?|${WILDCARD}(?:\\.${WILDCARD}(?:\\.${WILDCARD})?)?)`

/**
 * A comparator of a range: an operator and a partial version, no space between them
 */
const COMPARATOR: string = `(?:[<>]=?|=|\\^|~)?${PARTIAL}`

/**
 * An alternative of a range: a hyphen range or comparators, a single space between them
 */
const ALTERNATIVE: string = `(?:${PARTIAL} - ${PARTIAL}|${COMPARATOR}(?: ${COMPARATOR})*)`

/**
 * A version as SemVer 2.0.0 writes it
 */
const STRICT_VERSION: RegExp = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}${SUFFIX}$`)

/**
 * A range written as package.json files write them: alternatives none of which is empty, ` || ` between them
 */
const STRICT_RANGE: RegExp = new RegExp(`^${ALTERNATIVE}(?: \\|\\| ${ALTERNATIVE})*$`)

/**
 * The longest version semver takes, and the longest range the gate takes: the versions in it are not longer
 */
const MAX_LENGTH: number = 256

/**
 * Whether a version is written as SemVer 2.0.0 writes it, its numbers of at most 15 digits, at most 256 characters
 * (semver refuses longer ones): the versions Bun orders as semver does (it orders others semver refuses, `x`, `1.2`,
 * `01.2.3`)
 * @param version The version.
 */
export function isStrictVersion(version: unknown): version is string {
    return typeof version === 'string' && version.length <= MAX_LENGTH && STRICT_VERSION.test(version)
}

/**
 * Whether a range is written as package.json files write them (comparators, hyphen ranges, x-ranges, caret and tilde
 * ranges; single spaces, no empty alternative), at most 256 characters: the ranges Bun tests as semver does (it takes
 * `latest`, `!=1.2.3` and other ranges semver refuses as matching every version)
 * @param range The range.
 */
export function isStrictRange(range: unknown): range is string {
    return typeof range === 'string' && range.length <= MAX_LENGTH && STRICT_RANGE.test(range)
}

/**
 * Whether Bun tests a version against a range as semver does: both written strictly, and not a prerelease against
 * alternatives (semver takes `1.0.3-rc.2 - 1.1.0 || *` as `*`, which no prerelease satisfies; Bun tests the
 * alternatives one by one)
 * @param version The version.
 * @param range The range.
 */
export function isStrictTest(version: unknown, range: unknown): boolean {
    return isStrictVersion(version) && isStrictRange(range) && !(range.includes('||') && version.split('+')[0].includes('-'))
}
