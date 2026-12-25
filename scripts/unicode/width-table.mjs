// Generates packages/utils/src/lib/helpers/internal/WidthTable.ts: the classes of the code points that stringWidth,
// wrapAnsi and sliceAnsi of @lakutata/utils need, from the Unicode Character Database of a fixed version. The regular
// expressions have no East_Asian_Width property, and their \p{} classes and Intl follow the Unicode version of each
// runtime: the table gives the same widths on every runtime.
//
// The table is a list of runs of code points of the same class, sorted: the distance from the end of the previous run
// (base 36), the letter of the class, the length of the run minus one (base 36, left out for 0), separated by commas.
// The code points of no run are of class 0 (a width of 1, no emoji property).
//
// Run: node scripts/unicode/width-table.mjs [--version 16.0.0]

import {writeFileSync} from 'node:fs'
import {dirname, join, relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'

const {values: args} = parseArgs({
    options: {
        version: {type: 'string', default: '16.0.0'}
    }
})

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const output = join(root, 'packages', 'utils', 'src', 'lib', 'helpers', 'internal', 'WidthTable.ts')
const base = `https://www.unicode.org/Public/${args.version}/ucd/`
const sources = {
    eastAsianWidth: 'EastAsianWidth.txt',
    generalCategory: 'extracted/DerivedGeneralCategory.txt',
    coreProperties: 'DerivedCoreProperties.txt',
    graphemeBreak: 'auxiliary/GraphemeBreakProperty.txt',
    emoji: 'emoji/emoji-data.txt'
}

/**
 * The text of a file of the database
 * @param name
 */
async function download(name) {
    const response = await fetch(base + name)
    if (response.status !== 200) throw new Error(`${base + name}: HTTP ${response.status}`)
    const text = await response.text()
    //The files name their version in their header (# EastAsianWidth-16.0.0.txt; # Used with Emoji Version 16.0)
    const header = text.slice(0, 1000)
    if (!header.includes(`-${args.version}.txt`) && !header.includes(`Emoji Version ${args.version.split('.').slice(0, 2).join('.')}`)) throw new Error(`${name} is not of Unicode ${args.version}`)
    return text
}

/**
 * The data lines of a file: their range of code points and their value (the first field after the code points)
 * @param text
 */
function* entries(text) {
    for (const line of text.split('\n')) {
        const data = line.replace(/#.*$/, '').trim()
        if (!data) continue
        const fields = data.split(';').map(field => field.trim())
        const [first, last] = fields[0].split('..').map(code => Number.parseInt(code, 16))
        yield {first: first, last: last ?? first, value: fields[1]}
    }
}

/**
 * The @missing lines of a file (the values of the code points no data line lists), in their order
 * @param text
 */
function* missing(text) {
    for (const match of text.matchAll(/^#\s*@missing:\s*([0-9A-F]+)\.\.([0-9A-F]+)\s*;\s*(\w+)/gm)) {
        yield {first: Number.parseInt(match[1], 16), last: Number.parseInt(match[2], 16), value: match[3]}
    }
}

//The classes, combined as bits (the names are those of internal/WidthTable.ts)
const ZERO = 1
const WIDE = 2
const SPACING_MARK = 4
const EMOJI = 8
const PICTOGRAPHIC = 16
const MODIFIER_BASE = 32
const EXTEND = 64
const PREPEND = 128

//The Hangul_Syllable_Type (Grapheme_Cluster_Break L, V, T) StringWidth.ts reads from ranges (hangulType and
//conjoiningType): checked against the database, so that a new version changing them is not missed
const CONJOINING = {
    L: [[0x1100, 0x115F], [0xA960, 0xA97C]],
    V: [[0x1160, 0x11A7], [0xD7B0, 0xD7C6], [0x16D63, 0x16D63], [0x16D67, 0x16D6A]],
    T: [[0x11A8, 0x11FF], [0xD7CB, 0xD7FB]]
}

const texts = Object.fromEntries(await Promise.all(Object.entries(sources).map(async ([key, name]) => [key, await download(name)])))
const classes = new Uint8Array(0x110000)
const set = (first, last, bit) => {
    for (let codePoint = first; codePoint <= last; codePoint++) classes[codePoint] |= bit
}

//East_Asian_Width W and F; the unassigned code points of the blocks of the ideographs default to W (@missing)
const eastAsianWidth = new Array(0x110000).fill('N')
for (const {first, last, value} of [...missing(texts.eastAsianWidth), ...entries(texts.eastAsianWidth)]) eastAsianWidth.fill(value, first, last + 1)
for (let codePoint = 0; codePoint < 0x110000; codePoint++) if (eastAsianWidth[codePoint] === 'W' || eastAsianWidth[codePoint] === 'F') classes[codePoint] |= WIDE

//No width of their own: Default_Ignorable_Code_Point, the controls (Cc), the formats (Cf), the nonspacing and enclosing
//marks (Mn, Me) and the surrogates (Cs); the spacing marks (Mc, and the Grapheme_Cluster_Break SpacingMark: the Thai
//and Lao AM) add their width to the grapheme they are in
const zeroCategories = new Set(['Cc', 'Cf', 'Mn', 'Me', 'Cs'])
for (const {first, last, value} of entries(texts.generalCategory)) {
    if (zeroCategories.has(value)) set(first, last, ZERO)
    if (value === 'Mc') set(first, last, SPACING_MARK)
}
for (const {first, last, value} of entries(texts.coreProperties)) if (value === 'Default_Ignorable_Code_Point') set(first, last, ZERO)
//Grapheme_Cluster_Break Extend and Prepend: what the segmentation without Intl.Segmenter attaches to the code point
//before, and to the code point after
const conjoining = {L: [], V: [], T: []}
for (const {first, last, value} of entries(texts.graphemeBreak)) {
    if (value === 'SpacingMark') set(first, last, SPACING_MARK)
    if (value === 'Extend') set(first, last, EXTEND)
    if (value === 'Prepend') set(first, last, PREPEND)
    if (conjoining[value]) conjoining[value].push([first, last])
}
for (const type of Object.keys(CONJOINING)) {
    const ranges = conjoining[type].sort((a, b) => a[0] - b[0]).reduce((merged, range) => {
        const previous = merged[merged.length - 1]
        if (previous && previous[1] + 1 === range[0]) previous[1] = range[1]
        else merged.push([...range])
        return merged
    }, [])
    if (JSON.stringify(ranges) !== JSON.stringify(CONJOINING[type])) throw new Error(`Grapheme_Cluster_Break ${type} is ${JSON.stringify(ranges.map(range => range.map(code => code.toString(16))))}: update CONJOINING here and hangulType / conjoiningType of StringWidth.ts`)
}

const emojiBits = {Emoji: EMOJI, Extended_Pictographic: PICTOGRAPHIC, Emoji_Modifier_Base: MODIFIER_BASE}
const presentation = []
for (const {first, last, value} of entries(texts.emoji)) {
    if (emojiBits[value]) set(first, last, emojiBits[value])
    if (value === 'Emoji_Presentation') for (let codePoint = first; codePoint <= last; codePoint++) presentation.push(codePoint)
}
//A single code point of Emoji_Presentation is two columns wide by East_Asian_Width, but the regional indicators (a
//single one is no emoji: stringWidth counts them by pairs)
const narrow = presentation.filter(codePoint => !(classes[codePoint] & WIDE) && !(codePoint >= 0x1F1E6 && codePoint <= 0x1F1FF))
if (narrow.length) throw new Error(`Emoji_Presentation not W: ${narrow.map(codePoint => codePoint.toString(16)).join(' ')}`)
//The unassigned code points of planes 2 and 3 are W (listed by EastAsianWidth.txt since 15.1, @missing before)
if (!(classes[0x2FFFD] & WIDE) || !(classes[0x3FFFD] & WIDE)) throw new Error('U+2FFFD and U+3FFFD are not W')

//The runs of code points of the same class (but 0)
const runs = []
for (let codePoint = 0; codePoint < 0x110000; codePoint++) {
    const value = classes[codePoint]
    if (!value) continue
    const last = runs[runs.length - 1]
    if (last && last.last === codePoint - 1 && last.value === value) last.last = codePoint
    else runs.push({first: codePoint, last: codePoint, value: value})
}
const values = [...new Set(runs.map(run => run.value))].sort((a, b) => a - b)
if (values.length > 26) throw new Error(`${values.length} classes: more than the letters`)
let end = -1
const encoded = runs.map(run => {
    const token = `${(run.first - end - 1).toString(36)}${String.fromCharCode(65 + values.indexOf(run.value))}${run.last > run.first ? (run.last - run.first).toString(36) : ''}`
    end = run.last
    return token
})
//Lines of at most 116 characters, each of whole runs
const lines = []
for (const token of encoded) {
    if (lines.length && lines[lines.length - 1].length + token.length + 1 <= 116) lines[lines.length - 1] += `,${token}`
    else lines.push(token)
}

const script = relative(root, fileURLToPath(import.meta.url)).split('\\').join('/')
const source = `/*
 * Generated by ${script} from the Unicode Character Database ${args.version}: ${Object.values(sources).join(', ')}.
 * Do not edit: run the script again (node ${script} --version <version>).
 */

/**
 * The Unicode version of the table
 */
export const UNICODE_VERSION: string = '${args.version}'

/**
 * No width when nothing else of its grapheme has one: Default_Ignorable_Code_Point, the General_Category Cc, Cf, Mn,
 * Me and Cs
 */
export const ZERO: number = ${ZERO}

/**
 * Two columns: East_Asian_Width W or F
 */
export const WIDE: number = ${WIDE}

/**
 * A spacing mark (General_Category Mc, or Grapheme_Cluster_Break SpacingMark): its width adds to the grapheme it is in
 */
export const SPACING_MARK: number = ${SPACING_MARK}

/**
 * The Emoji property
 */
export const EMOJI: number = ${EMOJI}

/**
 * The Extended_Pictographic property
 */
export const PICTOGRAPHIC: number = ${PICTOGRAPHIC}

/**
 * The Emoji_Modifier_Base property
 */
export const MODIFIER_BASE: number = ${MODIFIER_BASE}

/**
 * The Grapheme_Cluster_Break Extend (the graphemes without Intl.Segmenter)
 */
export const EXTEND: number = ${EXTEND}

/**
 * The Grapheme_Cluster_Break Prepend (the graphemes without Intl.Segmenter)
 */
export const PREPEND: number = ${PREPEND}

/**
 * The classes of the runs, by the letter of the run (A for the first)
 */
const CLASSES: number[] = [${values.join(', ')}]

/**
 * The runs of code points of a class, sorted (${runs.length} runs): the distance from the end of the previous run (base
 * 36), the letter of the class, the length of the run minus one (base 36, left out for 0), separated by commas
 */
const RUNS: string[] = [
${lines.map(line => `    '${line}'`).join(',\n')}
]

/**
 * The runs decoded: their first and last code points, their class
 */
interface Table {
    starts: Uint32Array
    ends: Uint32Array
    classes: Uint8Array
}

let table: Table | undefined

/**
 * Decode the runs (at the first lookup)
 */
function decode(): Table {
    const tokens: string[] = RUNS.join(',').split(',')
    const decoded: Table = {
        starts: new Uint32Array(tokens.length),
        ends: new Uint32Array(tokens.length),
        classes: new Uint8Array(tokens.length)
    }
    let end: number = -1
    tokens.forEach((token: string, index: number): void => {
        const letter: number = token.search(/[A-Z]/)
        const start: number = end + 1 + parseInt(token.slice(0, letter), 36)
        end = start + (letter + 1 < token.length ? parseInt(token.slice(letter + 1), 36) : 0)
        decoded.starts[index] = start
        decoded.ends[index] = end
        decoded.classes[index] = CLASSES[token.charCodeAt(letter) - 65]
    })
    return decoded
}

/**
 * The classes of a code point: a combination of ZERO, WIDE, SPACING_MARK, EMOJI, PICTOGRAPHIC, MODIFIER_BASE, EXTEND
 * and PREPEND (0 for a code point of one column, of no emoji property, not joining a grapheme)
 * @param codePoint
 */
export function widthClass(codePoint: number): number {
    const {starts, ends, classes}: Table = table ??= decode()
    let low: number = 0
    let high: number = starts.length - 1
    while (low <= high) {
        const middle: number = (low + high) >>> 1
        if (starts[middle] > codePoint) {
            high = middle - 1
        } else if (ends[middle] < codePoint) {
            low = middle + 1
        } else {
            return classes[middle]
        }
    }
    return 0
}
`
if (/[\u0080-\uFFFF]/.test(source)) throw new Error('The table is not ASCII')
writeFileSync(output, source)
console.log(`${relative(root, output)}: ${runs.length} runs, ${values.length} classes, ${Buffer.byteLength(source)} bytes`)
