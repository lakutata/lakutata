import {describe, it} from 'node:test'
import assert from 'node:assert'
import tty from 'node:tty'
import util from 'node:util'
import {type ColorFormat, type ColorInput, convertColor} from '../lib/helpers/Color.js'
import {type StyleTextFormat, styleText} from '../lib/helpers/StyleText.js'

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

const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]

const integer = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1))

//An exact fraction (a numerator and a positive denominator), for the expected channels
type Fraction = readonly [bigint, bigint]

const fraction = (numerator: number | bigint, denominator: number | bigint = 1n): Fraction => BigInt(denominator) < 0n ? [-BigInt(numerator), -BigInt(denominator)] : [BigInt(numerator), BigInt(denominator)]
const add = (a: Fraction, b: Fraction): Fraction => fraction(a[0] * b[1] + b[0] * a[1], a[1] * b[1])
const subtract = (a: Fraction, b: Fraction): Fraction => add(a, [-b[0], b[1]])
const multiply = (a: Fraction, b: Fraction): Fraction => fraction(a[0] * b[0], a[1] * b[1])
const divide = (a: Fraction, b: Fraction): Fraction => fraction(a[0] * b[1], a[1] * b[0])
const compare = (a: Fraction, b: Fraction): number => Math.sign(Number(a[0] * b[1] - b[0] * a[1]))
const smallest = (...values: Fraction[]): Fraction => values.reduce((a: Fraction, b: Fraction): Fraction => compare(a, b) <= 0 ? a : b)
const largest = (...values: Fraction[]): Fraction => values.reduce((a: Fraction, b: Fraction): Fraction => compare(a, b) >= 0 ? a : b)
const floor = (a: Fraction): bigint => a[0] / a[1] - (a[0] < 0n && a[0] % a[1] !== 0n ? 1n : 0n)
const modulo = (a: Fraction, m: number): Fraction => subtract(a, multiply(fraction(floor(divide(a, fraction(m)))), fraction(m)))

/**
 * The exact value of a double, as a fraction
 * @param value
 */
function exactFraction(value: number): Fraction {
    let denominator: bigint = 1n
    while (!Number.isInteger(value)) {
        value *= 2
        denominator *= 2n
    }
    return fraction(BigInt(value), denominator)
}

/**
 * A channel from 0 to 255: clamped, then rounded to the nearest integer (up when halfway)
 * @param value
 */
function byte(value: Fraction): number {
    if (compare(value, fraction(0)) <= 0) return 0
    if (compare(value, fraction(255)) >= 0) return 255
    return Number(floor(add(value, fraction(1, 2))))
}

//A number written in a CSS string: its text and its exact value
interface Decimal {
    text: string
    value: Fraction
}

/**
 * A random number from min to max with up to digits decimals
 * @param min
 * @param max
 * @param digits
 */
function decimal(min: number, max: number, digits: number): Decimal {
    const scale: number = 10 ** digits
    const units: number = integer(Math.round(min * scale), Math.round(max * scale))
    return {text: String(units / scale), value: fraction(units, scale)}
}

//The 148 named colors of CSS Color 4 (from the table of the specification)
const NAMED: string = 'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd ' +
    'blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed ' +
    'cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 ' +
    'darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f ' +
    'darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 ' +
    'dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 ' +
    'goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 ' +
    'khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff ' +
    'lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa ' +
    'lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 ' +
    'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 ' +
    'mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 ' +
    'moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 ' +
    'palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd ' +
    'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 ' +
    'seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa ' +
    'springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff ' +
    'whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32'

//The 16 colors of each of the 256 colors in tmux (colour_256to16)
const TMUX_256_TO_16: readonly number[] = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    0, 4, 4, 4, 12, 12, 2, 6, 4, 4, 12, 12, 2, 2, 6, 4,
    12, 12, 2, 2, 2, 6, 12, 12, 10, 10, 10, 10, 14, 12, 10, 10,
    10, 10, 10, 14, 1, 5, 4, 4, 12, 12, 3, 8, 4, 4, 12, 12,
    2, 2, 6, 4, 12, 12, 2, 2, 2, 6, 12, 12, 10, 10, 10, 10,
    14, 12, 10, 10, 10, 10, 10, 14, 1, 1, 5, 4, 12, 12, 1, 1,
    5, 4, 12, 12, 3, 3, 8, 4, 12, 12, 2, 2, 2, 6, 12, 12,
    10, 10, 10, 10, 14, 12, 10, 10, 10, 10, 10, 14, 1, 1, 1, 5,
    12, 12, 1, 1, 1, 5, 12, 12, 1, 1, 1, 5, 12, 12, 3, 3,
    3, 7, 12, 12, 10, 10, 10, 10, 14, 12, 10, 10, 10, 10, 10, 14,
    9, 9, 9, 9, 13, 12, 9, 9, 9, 9, 13, 12, 9, 9, 9, 9,
    13, 12, 9, 9, 9, 9, 13, 12, 11, 11, 11, 11, 7, 12, 10, 10,
    10, 10, 10, 14, 9, 9, 9, 9, 9, 13, 9, 9, 9, 9, 9, 13,
    9, 9, 9, 9, 9, 13, 9, 9, 9, 9, 9, 13, 9, 9, 9, 9,
    9, 13, 11, 11, 11, 11, 11, 15, 0, 0, 0, 0, 0, 0, 8, 8,
    8, 8, 8, 8, 7, 7, 7, 7, 7, 7, 15, 15, 15, 15, 15, 15
]

/**
 * The 256 color of tmux (colour_find_rgb in colour.c), in its integer arithmetic
 * @param r
 * @param g
 * @param b
 */
function tmux256(r: number, g: number, b: number): number {
    const q2c: number[] = [0x00, 0x5f, 0x87, 0xaf, 0xd7, 0xff]
    const to6cube = (v: number): number => v < 48 ? 0 : v < 114 ? 1 : Math.trunc((v - 35) / 40)
    const [qr, qg, qb] = [to6cube(r), to6cube(g), to6cube(b)]
    const [cr, cg, cb] = [q2c[qr], q2c[qg], q2c[qb]]
    if (cr === r && cg === g && cb === b) return 16 + 36 * qr + 6 * qg + qb
    const greyAvg: number = Math.trunc((r + g + b) / 3)
    const greyIdx: number = greyAvg > 238 ? 23 : Math.trunc((greyAvg - 3) / 10)
    const grey: number = 8 + 10 * greyIdx
    const distSq = (R: number, G: number, B: number): number => (R - r) * (R - r) + (G - g) * (G - g) + (B - b) * (B - b)
    return distSq(grey, grey, grey) < distSq(cr, cg, cb) ? 232 + greyIdx : 16 + 36 * qr + 6 * qg + qb
}

/**
 * The alpha number of CSS Color 4 for an 8-bit alpha: the integer percentage giving it (rounded up when halfway), or
 * three decimals
 * @param alpha
 */
function cssAlpha(alpha: number): number {
    for (let percent: number = 0; percent <= 100; percent++) if (byte(fraction(percent * 255, 100)) === alpha) return percent / 100
    return Number(floor(add(fraction(alpha * 1000, 255), fraction(1, 2)))) / 1000
}

/**
 * The hsl() text of CSS Color 4 (rgbToHsl of the specification) of the channels, rounded to two decimals
 * @param r
 * @param g
 * @param b
 */
function cssHsl(r: number, g: number, b: number): string {
    const [red, green, blue] = [r / 255, g / 255, b / 255]
    const max: number = Math.max(red, green, blue)
    const min: number = Math.min(red, green, blue)
    let [hue, sat] = [NaN, 0]
    const light: number = (min + max) / 2
    const d: number = max - min
    if (d !== 0) {
        sat = (light === 0 || light === 1) ? 0 : (max - light) / Math.min(light, 1 - light)
        switch (max) {
            case red:
                hue = (green - blue) / d + (green < blue ? 6 : 0)
                break
            case green:
                hue = (blue - red) / d + 2
                break
            case blue:
                hue = (red - green) / d + 4
        }
        hue = hue * 60
    }
    const round = (value: number): number => Math.round(value * 100) / 100
    return `hsl(${Number.isNaN(hue) ? 0 : round(hue) % 360}, ${round(sat * 100)}%, ${round(light * 100)}%)`
}

/**
 * Every format of a color of these channels
 * @param channels
 */
function expectedFormats([r, g, b, a]: readonly number[]): Record<ColorFormat, unknown> {
    const hex: string = `#${(r * 65536 + g * 256 + b).toString(16).padStart(6, '0')}`
    const index16: number = TMUX_256_TO_16[tmux256(r, g, b)]
    return {
        'hex': hex,
        'HEX': hex.toUpperCase(),
        'rgb': `rgb(${r}, ${g}, ${b})`,
        'rgba': `rgba(${r}, ${g}, ${b}, ${cssAlpha(a)})`,
        'hsl': cssHsl(r, g, b),
        'number': r * 65536 + g * 256 + b,
        '{rgb}': {r: r, g: g, b: b},
        '{rgba}': {r: r, g: g, b: b, a: cssAlpha(a)},
        '[rgb]': [r, g, b],
        '[rgba]': [r, g, b, a],
        'ansi-16': `\u001b[${index16 < 8 ? 30 + index16 : 90 + index16 - 8}m`,
        'ansi-256': `\u001b[38;5;${tmux256(r, g, b)}m`,
        'ansi-16m': `\u001b[38;2;${r};${g};${b}m`
    }
}

const FORMATS: readonly ColorFormat[] = ['hex', 'HEX', 'rgb', 'rgba', 'hsl', 'number', '{rgb}', '{rgba}', '[rgb]', '[rgba]', 'ansi-16', 'ansi-256', 'ansi-16m']

/**
 * Check every format of an input against the channels expected (null: no color)
 * @param input
 * @param channels
 */
function check(input: ColorInput, channels: readonly number[] | null): void {
    const expected: Record<ColorFormat, unknown> | null = channels && expectedFormats(channels)
    for (const format of FORMATS) {
        assert.deepStrictEqual(convertColor(input, format), expected ? expected[format] : null, `${util.inspect(input)} ${format}`)
    }
}

/**
 * The 8-bit alpha of an alpha argument: a number from 0 to 1 or a percentage, clamped
 * @param alpha
 * @param percent
 */
function alphaByte(alpha: Fraction, percent: boolean): number {
    const ratio: Fraction = percent ? divide(alpha, fraction(100)) : alpha
    return byte(multiply(largest(fraction(0), smallest(fraction(1), ratio)), fraction(255)))
}

/**
 * The channels of hsl() in exact arithmetic (hslToRgb of CSS Color 4), the hue in degrees, the saturation and the
 * lightness in percent, the negative saturations clamped to 0
 * @param hue
 * @param saturation
 * @param lightness
 */
function hslChannels(hue: Fraction, saturation: Fraction, lightness: Fraction): number[] {
    const h: Fraction = modulo(hue, 360)
    const sat: Fraction = divide(largest(fraction(0), saturation), fraction(100))
    const light: Fraction = divide(lightness, fraction(100))
    const f = (n: number): number => {
        const k: Fraction = modulo(add(fraction(n), divide(h, fraction(30))), 12)
        const a: Fraction = multiply(sat, smallest(light, subtract(fraction(1), light)))
        const m: Fraction = largest(fraction(-1), smallest(subtract(k, fraction(3)), subtract(fraction(9), k), fraction(1)))
        return byte(multiply(subtract(light, multiply(a, m)), fraction(255)))
    }
    return [f(0), f(8), f(4)]
}

describe('convertColor', (): void => {

    it('converts the 148 named colors and transparent, in any case and with whitespace around', (): void => {
        const words: string[] = NAMED.split(' ')
        assert.strictEqual(words.length, 296)
        for (let index: number = 0; index < words.length; index += 2) {
            const [name, hex] = [words[index], words[index + 1]]
            const channels: number[] = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4), 16), 255]
            check(name, channels)
            check(name.toUpperCase(), channels)
            check(` \t${name[0].toUpperCase()}${name.slice(1)}\n `, channels)
        }
        check('transparent', [0, 0, 0, 0])
        check('TransParent', [0, 0, 0, 0])
        for (const text of ['currentcolor', 'currentColor', 'canvas', 'inherit', 'initial', 'none', 'reds', 'grey50', 'dark grey', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) check(text, null)
        //The case is the ASCII one: the Kelvin sign is not k
        check('blac\u212A', null)
    })

    it('converts the hexadecimal colors of 3, 4, 6 and 8 digits', (): void => {
        const digits: string = '0123456789abcdefABCDEF'
        for (let run: number = 0; run < 1500; run++) {
            const length: number = pick([3, 4, 6, 8])
            const text: string = Array.from({length: length}, (): string => pick([...digits])).join('')
            const pairs: string[] = length <= 4 ? [...text].map((digit: string): string => digit + digit) : text.match(/../g) as string[]
            const channels: number[] = pairs.map((pair: string): number => parseInt(pair, 16))
            check(`#${text}`, length === 3 || length === 6 ? [...channels, 255] : channels)
        }
        for (const text of ['#', '#f', '#ff', '#fffff', '#fffffff', '#fffffffff', '#ffg', '#fffg', '#fffffg', '# fff', '#ff f', 'fff', 'ff0000', '##fff', '#0x123']) check(text, null)
    })

    it('converts rgb() and rgba() in the legacy and the modern syntax, clamping and rounding the values', (): void => {
        for (let run: number = 0; run < 3000; run++) {
            const legacy: boolean = random() < 0.5
            const percentAll: boolean = random() < 0.4
            const values: { text: string, channel: number }[] = []
            for (let index: number = 0; index < 3; index++) {
                const percent: boolean = legacy ? percentAll : random() < 0.4
                if (!legacy && random() < 0.05) {
                    values.push({text: pick(['none', 'NONE']), channel: 0})
                    continue
                }
                const value: Decimal = percent ? pick([decimal(0, 100, 0), decimal(-20, 150, 1), decimal(0, 100, 2)]) : pick([decimal(0, 255, 0), decimal(0, 255, 1), decimal(-50, 400, 0), decimal(0, 255, 2)])
                values.push({text: `${value.text}${percent ? '%' : ''}`, channel: byte(percent ? multiply(value.value, fraction(255, 100)) : value.value)})
            }
            let alphaText: string | undefined
            let alpha: number = 255
            if (random() < 0.6) {
                const percent: boolean = random() < 0.3
                const value: Decimal = percent ? pick([decimal(0, 100, 0), decimal(-10, 120, 1)]) : pick([decimal(0, 1, 2), decimal(0, 1, 3), decimal(-1, 2, 2), decimal(0, 1, 1)])
                alphaText = `${value.text}${percent ? '%' : ''}`
                alpha = alphaByte(value.value, percent)
            }
            const fn: string = pick(['rgb', 'rgba', 'RGB', 'Rgba'])
            const text: string = legacy
                ? `${fn}(${values.map((value: { text: string }): string => value.text).join(pick([', ', ',', ' ,\t']))}${alphaText === undefined ? '' : `, ${alphaText}`})`
                : `${fn}(${values.map((value: { text: string }): string => value.text).join(pick([' ', '  ', '\n']))}${alphaText === undefined ? '' : `${pick([' / ', '/'])}${alphaText}`})`
            check(text, [...values.map((value: { channel: number }): number => value.channel), alpha])
        }
    })

    it('converts hsl() and hsla() in the legacy and the modern syntax with every unit of the hue', (): void => {
        for (let run: number = 0; run < 3000; run++) {
            const legacy: boolean = random() < 0.5
            let hueText: string
            let hue: Fraction
            const unit: string = pick(['', 'deg', 'DEG', 'grad', 'rad', 'turn', 'Turn'])
            if (unit.toLowerCase() === 'rad') {
                const value: Decimal = decimal(-7, 13, 3)
                hueText = `${value.text}${unit}`
                hue = exactFraction(Number(value.text) * 180 / Math.PI)
            } else {
                const value: Decimal = unit.toLowerCase() === 'turn' ? decimal(-1, 3, 3) : unit === 'grad' ? decimal(-400, 800, 1) : pick([decimal(0, 360, 0), decimal(-720, 1080, 1)])
                hueText = `${value.text}${unit}`
                hue = unit.toLowerCase() === 'turn' ? multiply(value.value, fraction(360)) : unit === 'grad' ? multiply(value.value, fraction(360, 400)) : value.value
            }
            const percentValue = (): { text: string, value: Fraction } => {
                const value: Decimal = pick([decimal(0, 100, 0), decimal(0, 100, 1), decimal(-20, 140, 1)])
                const percent: boolean = legacy || random() < 0.7
                return {text: `${value.text}${percent ? '%' : ''}`, value: value.value}
            }
            const [saturation, lightness] = [percentValue(), percentValue()]
            let alphaText: string | undefined
            let alpha: number = 255
            if (random() < 0.5) {
                const percent: boolean = random() < 0.3
                const value: Decimal = percent ? decimal(-10, 120, 1) : pick([decimal(0, 1, 2), decimal(-1, 2, 3)])
                alphaText = `${value.text}${percent ? '%' : ''}`
                alpha = alphaByte(value.value, percent)
            }
            const fn: string = pick(['hsl', 'hsla', 'HSL', 'hsLA'])
            const text: string = legacy
                ? `${fn}(${hueText}, ${saturation.text}, ${lightness.text}${alphaText === undefined ? '' : `, ${alphaText}`})`
                : `${fn}(${hueText} ${saturation.text} ${lightness.text}${alphaText === undefined ? '' : ` / ${alphaText}`})`
            check(text, [...hslChannels(hue, saturation.value, lightness.value), alpha])
        }
    })

    it('reads the edge values as CSS Color 4 does', (): void => {
        //Vectors of the Web Platform Tests (css/css-color/parsing), the computed values of the browsers
        const vectors: [string, number[]][] = [
            ['rgb(-51, 306, 0)', [0, 255, 0, 255]], ['rgb(42%, 3%, 50%)', [107, 8, 128, 255]], ['rgB(10%, 20%, 30%)', [26, 51, 77, 255]],
            ['rgb(-12%, 110%, 1400%)', [0, 255, 255, 255]], ['rgba(0, 51, 255, 37)', [0, 51, 255, 255]], ['rgba(0, 51, 255, -139)', [0, 51, 255, 0]],
            ['rgba(204, 0, 102, 0.3)', [204, 0, 102, 77]], ['rgb(2.5, 3.4, 4.6)', [3, 3, 5, 255]], ['rgb(250% 51 40%)', [255, 51, 102, 255]],
            ['rgb(0\t,  51 ,255)', [0, 51, 255, 255]], ['rgb(/* R */0, /* G */51, /* B */255)', [0, 51, 255, 255]],
            ['hsl(120 30% 50%)', [89, 166, 89, 255]], ['hsl(60, 100%, 37.5%)', [191, 191, 0, 255]], ['hsl(780, 100%, 37.5%)', [191, 191, 0, 255]],
            ['hsl(-300, 100%, 37.5%)', [191, 191, 0, 255]], ['hsLA(-300, 100%, 37.5%, 12)', [191, 191, 0, 255]], ['hsl(30deg, 100%, 100%)', [255, 255, 255, 255]],
            ['hsl(0 -50% 40%)', [102, 102, 102, 255]], ['hsl(30 -50 60)', [153, 153, 153, 255]], ['hsl(120 30 50 / 0.5)', [89, 166, 89, 128]],
            ['hsl(120 0% 50%)', [128, 128, 128, 255]], ['#FEDCBA', [254, 220, 186, 255]], ['#234', [34, 51, 68, 255]]
        ]
        for (const [text, channels] of vectors) check(text, channels)
        //The ties of the channels are rounded up exactly
        check('hsl(100 120% 50%)', [77, 255, 0, 255])
        check('hsla(4.822rad, 75%, 60%, 1)', [169, 77, 230, 255])
        check('hsl(120deg 100% 25%)', [0, 128, 0, 255])
        check('rgb(127.5 0 0 / 50%)', [128, 0, 0, 128])
        //A saturation above 100% is not clamped (CSS Color 4): only the channels are
        check('hsl(100 150% 50%)', [64, 255, 0, 255])
        check('hsl(120 100% 150%)', [255, 255, 255, 255])
        check('hsl(120 100% -5%)', [0, 0, 0, 255])
        //The numbers of CSS: signs, exponents, a leading dot, tokens without whitespace between them
        check('rgb(1e2 1E1 1e0)', [100, 10, 1, 255])
        check('rgb(+5 .5 0.5)', [5, 1, 1, 255])
        check('rgb(1-2-3)', [1, 0, 0, 255])
        check('rgb(1e400 -1e400 0 / 1e400)', [255, 0, 0, 255])
        check('hsl(1e400 100% 50%)', [255, 0, 0, 255])
        check('hsl(0.5TURN 50% 50%)', [64, 191, 191, 255])
        check('hsl(200GRAD 50% 50%)', [64, 191, 191, 255])
        check('hsl(3.14159265rad 50% 50%)', [64, 191, 191, 255])
        //none is 0 in the modern syntax
        check('rgb(none 128 none / none)', [0, 128, 0, 0])
        check('hsl(none 100% 50%)', [255, 0, 0, 255])
        //A comment is whitespace; the closing parenthesis may be left out at the end, as in CSS
        check('/* a */red/* b */', [255, 0, 0, 255])
        check('rgb(1/**/2/**/3)', [1, 2, 3, 255])
        check('rgb(255, 0, 0', [255, 0, 0, 255])
        check('hsl(120 100% 50% / 0.5', [0, 255, 0, 128])
        check('rgb(255 0 0 /* unclosed', [255, 0, 0, 255])
    })

    it('gives null for the strings which are not colors of its syntaxes', (): void => {
        const invalid: string[] = [
            //The Web Platform Tests
            'rgb(none, none, none)', 'rgb(128, 0, none)', 'rgb(255, 255, 255, none)', 'rgb(10%, 50%, 0)', 'rgb(255, 50%, 0%)', 'rgb(0, 0 0)',
            'rgb(0 0, 0)', 'rgb(,0, 0, 0)', 'rgb(0, 0, 0,)', 'rgb(0, 0,, 0)', 'rgb(0, 0, 0deg)', 'rgb(0, 0, light)', 'rgb()', 'rgb(0)', 'rgb(0, 0)',
            'rgba(0, 0, 0, 0, 0)', 'rgb(257, 0, 5 / 0)', 'hsl(none, 100%, 50%)', 'hsla(120, 100%, 50%, none)', 'hsl(10, 50%, 0)', 'hsl(50%, 50%, 0%)',
            'hsl(0, 0% 0%)', 'hsl(0, 50, 30%)', 'hsl(0, 50%, 30)', 'hsla(0, 0%, 0%, 1, 0%)',
            //More
            '', ' ', 'red blue', 'red;', 'red,', 'rgb(1,2,3))', 'rgb(1,2,3)x', 'rgb (1, 2, 3)', 'rgb(1., 2, 3)', 'rgb(50 %, 0, 0)', 'rgb(1 2 3 /)',
            'rgb(1 2 3 / 4 / 5)', 'rgb(/ 1 2 3)', 'rgb(1 2 3 4)', 'rgb(1px 2 3)', 'rgb(1, 2, 3 / 0.5)', 'rgb(1 2, 3)', 'hsl(120deg2 50% 50%)',
            'hsl(120 50% 50% 0.5)', 'hsl(120x 50% 50%)', 'hsl(120 50deg 50%)', 'rgb(calc(1) 2 3)', 'rgb(var(--x), 2, 3)', 'hwb(120 0% 0%)',
            'lab(50% 50 50)', 'oklch(70% 0.1 120)', 'color(srgb 1 0 0)', 'r\\gb(1, 2, 3)', 'rgb(1, 2, 3', '#fff;', '-red', 'rgb(--1 2 3)', 'rgb(- 1 2 3)'
        ]
        //An unclosed function closes at the end only: 'rgb(1, 2, 3' is valid
        for (const text of invalid.filter((text: string): boolean => text !== 'rgb(1, 2, 3')) check(text, null)
    })

    it('converts the numbers 0xRRGGBB, the objects and the arrays, clamping and rounding their channels', (): void => {
        for (let run: number = 0; run < 1500; run++) {
            const value: number = integer(0, 0xffffff)
            check(value, [value >> 16, (value >> 8) & 255, value & 255, 255])
        }
        for (const value of [-1, 0x1000000, 0xff000000, 1.5, -0, NaN, Infinity, -Infinity, 2 ** 40]) check(value, Object.is(value, -0) ? [0, 0, 0, 255] : null)
        for (let run: number = 0; run < 2000; run++) {
            const channels: Decimal[] = [0, 1, 2].map((): Decimal => pick([decimal(0, 255, 0), decimal(0, 255, 2), decimal(-30, 300, 1)]))
            const [r, g, b] = channels.map((channel: Decimal): number => Number(channel.text))
            const expected: number[] = channels.map((channel: Decimal): number => byte(channel.value))
            switch (integer(0, 3)) {
                case 0:
                    check({r: r, g: g, b: b}, [...expected, 255])
                    break
                case 1: {
                    const alpha: Decimal = pick([decimal(0, 1, 2), decimal(0, 1, 3), decimal(-0.5, 1.5, 2)])
                    check({r: r, g: g, b: b, a: Number(alpha.text)}, [...expected, alphaByte(alpha.value, false)])
                    break
                }
                case 2:
                    check([r, g, b], [...expected, 255])
                    break
                default: {
                    const alpha: Decimal = pick([decimal(0, 255, 0), decimal(0, 255, 1), decimal(-10, 300, 0)])
                    check([r, g, b, Number(alpha.text)], [...expected, byte(alpha.value)])
                }
            }
        }
        check(new Uint8Array([1, 2, 3]), [1, 2, 3, 255])
        check(new Uint8ClampedArray([9, 8, 7, 128]), [9, 8, 7, 128])
        check({r: 1, g: 2, b: 3, a: undefined}, [1, 2, 3, 255])
        const invalid: unknown[] = [{r: 1, g: 2}, {}, {r: '1', g: 2, b: 3}, {r: NaN, g: 0, b: 0}, {r: null, g: 0, b: 0}, {r: 1, g: 2, b: 3, a: '0.5'},
            {r: 1, g: 2, b: 3, a: null}, {r: 1, g: 2, b: 3, a: NaN}, [1, 2], [1, 2, 3, 4, 5], ['1', 2, 3], [], [1, 2, NaN], new Float64Array([1, 2]),
            new BigInt64Array(3), new DataView(new ArrayBuffer(4)), null, undefined, true, Symbol('red'), (): string => 'red', new String('red')]
        for (const value of invalid) check(value as ColorInput, null)
    })

    it('maps the colors to the 256 and the 16 colors of a terminal as tmux does', (): void => {
        //The 256 colors of the palette are themselves
        const levels: number[] = [0x00, 0x5f, 0x87, 0xaf, 0xd7, 0xff]
        for (let index: number = 16; index < 256; index++) {
            const channels: number[] = index < 232 ? [levels[Math.floor((index - 16) / 36)], levels[Math.floor((index - 16) / 6) % 6], levels[(index - 16) % 6]] : Array(3).fill(8 + 10 * (index - 232))
            assert.strictEqual(convertColor(channels, 'ansi-256'), `\u001b[38;5;${index}m`, String(channels))
        }
        //The cube near its levels and thresholds, the grays, a grid
        const values: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 47, 48, 113, 114, 238, 239, 95, 135, 175, 215, 255]
        for (const r of values) for (const g of values) for (const b of values) check([r, g, b], [r, g, b, 255])
        for (let value: number = 0; value < 256; value++) check([value, value, value], [value, value, value, 255])
        for (let r: number = 0; r < 256; r += 17) for (let g: number = 0; g < 256; g += 17) for (let b: number = 0; b < 256; b += 17) check([r, g, b], [r, g, b, 255])
        //The outputs of Bun.color 1.5
        const bun: [string, string, string][] = [['red', '\u001b[91m', '\u001b[38;5;196m'], ['rebeccapurple', '\u001b[34m', '\u001b[38;5;60m'],
            ['#123', '\u001b[30m', '\u001b[38;5;235m'], ['hsl(210 40% 30%)', '\u001b[90m', '\u001b[38;5;239m'], ['rgb(128, 128, 128)', '\u001b[37m', '\u001b[38;5;244m'],
            ['#bf9540', '\u001b[31m', '\u001b[38;5;137m'], ['#40bfbf', '\u001b[36m', '\u001b[38;5;73m'], ['#0f0', '\u001b[92m', '\u001b[38;5;46m'],
            ['#050505', '\u001b[30m', '\u001b[38;5;232m'], ['#fafafa', '\u001b[97m', '\u001b[38;5;231m'], ['#efefef', '\u001b[97m', '\u001b[38;5;255m']]
        for (const [input, ansi16, ansi256] of bun) {
            assert.strictEqual(convertColor(input, 'ansi-16'), ansi16, input)
            assert.strictEqual(convertColor(input, 'ansi-256'), ansi256, input)
        }
    })

    it('writes the alpha as CSS Color 4 and the HSL colors with two decimals at most', (): void => {
        assert.strictEqual(convertColor('#ff000080', 'rgba'), 'rgba(255, 0, 0, 0.5)')
        assert.strictEqual(convertColor('#ff00ffed', 'rgba'), 'rgba(255, 0, 255, 0.93)')
        assert.strictEqual(convertColor([0, 0, 0, 236], 'rgba'), 'rgba(0, 0, 0, 0.925)')
        assert.strictEqual(convertColor([0, 0, 0, 127], 'rgba'), 'rgba(0, 0, 0, 0.498)')
        assert.deepStrictEqual(convertColor({r: 1, g: 2, b: 3, a: 0.5}, '{rgba}'), {r: 1, g: 2, b: 3, a: 0.5})
        assert.strictEqual(convertColor('rebeccapurple', 'hsl'), 'hsl(270, 50%, 40%)')
        assert.strictEqual(convertColor('#2e4d6b', 'hsl'), 'hsl(209.51, 39.87%, 30%)')
        assert.strictEqual(convertColor('#808080', 'hsl'), 'hsl(0, 0%, 50.2%)')
        assert.strictEqual(convertColor('#ff0001', 'hsl'), 'hsl(359.76, 100%, 50%)')
        //Two decimals give back the same channels
        for (let run: number = 0; run < 20000; run++) {
            const value: number = integer(0, 0xffffff)
            assert.strictEqual(convertColor(convertColor(value, 'hsl') as string, 'number'), value)
        }
    })

    it('refuses an unknown format', (): void => {
        for (const format of ['css', 'ansi', 'lab', 'HSL', 'toString', '__proto__', '', undefined, 5]) {
            assert.throws((): unknown => convertColor('red', format as ColorFormat), TypeError, String(format))
            assert.throws((): unknown => convertColor('not a color', format as ColorFormat), TypeError, String(format))
        }
    })
})

//The codes of util.inspect.colors of Node.js 24.11, its aliases after them
const INSPECT_COLORS: Readonly<Record<string, readonly [number, number]>> = {
    reset: [0, 0], bold: [1, 22], dim: [2, 22], italic: [3, 23], underline: [4, 24], blink: [5, 25], inverse: [7, 27], hidden: [8, 28],
    strikethrough: [9, 29], doubleunderline: [21, 24], black: [30, 39], red: [31, 39], green: [32, 39], yellow: [33, 39], blue: [34, 39],
    magenta: [35, 39], cyan: [36, 39], white: [37, 39], bgBlack: [40, 49], bgRed: [41, 49], bgGreen: [42, 49], bgYellow: [43, 49],
    bgBlue: [44, 49], bgMagenta: [45, 49], bgCyan: [46, 49], bgWhite: [47, 49], framed: [51, 54], overlined: [53, 55], gray: [90, 39],
    redBright: [91, 39], greenBright: [92, 39], yellowBright: [93, 39], blueBright: [94, 39], magentaBright: [95, 39], cyanBright: [96, 39],
    whiteBright: [97, 39], bgGray: [100, 49], bgRedBright: [101, 49], bgGreenBright: [102, 49], bgYellowBright: [103, 49],
    bgBlueBright: [104, 49], bgMagentaBright: [105, 49], bgCyanBright: [106, 49], bgWhiteBright: [107, 49],
    grey: [90, 39], blackBright: [90, 39], bgGrey: [100, 49], bgBlackBright: [100, 49], faint: [2, 22], crossedout: [9, 29],
    strikeThrough: [9, 29], crossedOut: [9, 29], conceal: [8, 28], swapColors: [7, 27], swapcolors: [7, 27], doubleUnderline: [21, 24]
}

const NAMES: readonly string[] = Object.keys(INSPECT_COLORS)

const noValidation: { validateStream: false } = {validateStream: false}

//The environment variables of the colors
const COLOR_ENV: readonly string[] = ['FORCE_COLOR', 'NO_COLOR', 'NODE_DISABLE_COLORS', 'TERM']

/**
 * Run a function with these environment variables of the colors (undefined: not set), then restore them
 * @param env
 * @param fn
 */
function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
    const saved: Record<string, string | undefined> = Object.fromEntries(COLOR_ENV.map((name: string): [string, string | undefined] => [name, process.env[name]]))
    const set = (values: Record<string, string | undefined>): void => {
        for (const name of COLOR_ENV) {
            if (values[name] === undefined) delete process.env[name]
            else process.env[name] = values[name]
        }
    }
    set(env)
    try {
        return fn()
    } finally {
        set(saved)
    }
}

/**
 * The result or the error of a function: its name, code and message (the message only when messages are compared)
 * @param fn
 * @param messages
 */
function outcomeOf(fn: () => unknown, messages: boolean = true): { value?: unknown, error?: unknown } {
    try {
        return {value: fn()}
    } catch (error) {
        const {name, code, message} = error as { name: string, code?: string, message: string }
        return {error: messages ? {name: name, code: code, message: message} : {name: name, code: code}}
    }
}

//The streams checked: of Node.js, web streams, terminals or not, with their color depths, and values which are not streams
const writeOn: { write: () => void, on: () => void } = {write: (): void => undefined, on: (): void => undefined}
const STREAMS: [string, unknown][] = [
    ['default', undefined],
    ['terminal', {...writeOn, isTTY: true}],
    ['not a terminal', {...writeOn, isTTY: false}],
    ['terminal of 2 colors', {...writeOn, isTTY: true, getColorDepth: (): number => 1}],
    ['terminal of 16 colors', {...writeOn, isTTY: true, getColorDepth: (): number => 4}],
    ['terminal of Node.js', {...writeOn, isTTY: true, getColorDepth: tty.WriteStream.prototype.getColorDepth}],
    ['terminal without colors but hasColors', {...writeOn, isTTY: true, getColorDepth: (): number => 1, hasColors: (): boolean => true}],
    ['terminal with hasColors false', {...writeOn, isTTY: true, hasColors: (): boolean => false}],
    ['readable', {pipe: (): void => undefined, on: (): void => undefined, isTTY: true}],
    ['writable state', {_writableState: {}, isTTY: true}],
    ['web writable', new WritableStream()],
    ['web readable', new ReadableStream()],
    ['plain object', {isTTY: true}],
    ['null', null],
    ['string', 'stdout'],
    ['number', 1],
    ['function', function stream(): void {
        return undefined
    }],
    ['null prototype', Object.create(null)]
]

const ENVS: Record<string, string | undefined>[] = []
for (const force of [undefined, '', '0', '1', '2', '3', 'true', 'false', '4', 'TRUE']) {
    for (const noColor of [undefined, '', '1']) {
        for (const disable of [undefined, '1']) {
            for (const term of [undefined, 'dumb', 'xterm-256color']) ENVS.push({FORCE_COLOR: force, NO_COLOR: noColor, NODE_DISABLE_COLORS: disable, TERM: term})
        }
    }
}

/**
 * A random text, with styled texts nested in it
 * @param depth
 */
function nestedText(depth: number): string {
    const parts: string[] = []
    for (let index: number = integer(1, 3); index > 0; index--) {
        if (depth > 0 && random() < 0.5) {
            const formats: string[] = Array.from({length: integer(1, 3)}, (): string => pick([...NAMES, 'bold', 'dim', 'reset', 'none']))
            parts.push(styleText(formats as StyleTextFormat[], nestedText(depth - 1), noValidation))
        } else {
            parts.push(pick(['', 'a', 'text', ' ', '\u001b[39m', '\u001b[22m']))
        }
    }
    return parts.join('')
}

//util.styleText of Node.js, read at run time (Node.js 18.10 has none)
const nodeStyleText: ((...args: unknown[]) => string) | undefined = (util as any).styleText
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number)
//The differential checks: with util.styleText of Node.js 24.8 to 24.14, the code of 24.11 (24.15 rewrote it: its options
//and the list of its error are read otherwise), the messages of its errors compared on Node.js 24.11 only
const differential: boolean = typeof nodeStyleText === 'function' && nodeMajor === 24 && nodeMinor >= 8 && nodeMinor <= 14 && !('Bun' in globalThis)
const sameMessages: boolean = differential && nodeMinor === 11

describe('styleText', (): void => {

    it('styles with the codes of every format of util.inspect.colors, from left to right', (): void => {
        for (const name of NAMES) {
            const [open, close] = INSPECT_COLORS[name]
            assert.strictEqual(styleText(name as StyleTextFormat, 'text', noValidation), `\u001b[${open}mtext\u001b[${close}m`, name)
            assert.strictEqual(styleText([name as StyleTextFormat], 'text', noValidation), `\u001b[${open}mtext\u001b[${close}m`, name)
        }
        assert.strictEqual(styleText(['bold', 'red', 'bgBlue'], 'x', noValidation), '\u001b[1m\u001b[31m\u001b[44mx\u001b[49m\u001b[39m\u001b[22m')
        assert.strictEqual(styleText('none', 'x', noValidation), 'x')
        assert.strictEqual(styleText([], 'x', noValidation), 'x')
        assert.strictEqual(styleText(['none', 'italic', 'none'], 'x', noValidation), '\u001b[3mx\u001b[23m')
    })

    it('reopens the outer styles after the nested ones as Node.js 24 does', (): void => {
        const s = (format: StyleTextFormat | StyleTextFormat[], text: string): string => styleText(format, text, noValidation)
        assert.strictEqual(s('red', `a${s('blue', 'b')}c`), '\u001b[31ma\u001b[34mb\u001b[31mc\u001b[39m')
        assert.strictEqual(s('dim', `a${s('bold', 'b')}c`), '\u001b[2ma\u001b[1mb\u001b[22m\u001b[2mc\u001b[22m')
        assert.strictEqual(s(['bold', 'underline'], `a${s('bold', 'b')}c${s('underline', 'd')}`), '\u001b[1m\u001b[4ma\u001b[1mb\u001b[22m\u001b[1mc\u001b[4md\u001b[24m\u001b[24m\u001b[22m')
        assert.strictEqual(s(['red', 'green'], `a${s('blue', 'b')}c`), '\u001b[31m\u001b[32ma\u001b[34mb\u001b[31mc\u001b[39m\u001b[39m')
        assert.strictEqual(s('bgRed', s('red', 'x')), '\u001b[41m\u001b[31mx\u001b[39m\u001b[49m')
        assert.strictEqual(s('reset', `a${s('reset', 'b')}c`), '\u001b[0ma\u001b[0mb\u001b[0mc\u001b[0m')
        assert.strictEqual(s('red', ''), '\u001b[31m\u001b[39m')
    })

    it('styles with hexadecimal foreground colors as 24-bit colors', (): void => {
        assert.strictEqual(styleText('#ff8800', 'x', noValidation), '\u001b[38;2;255;136;0mx\u001b[39m')
        assert.strictEqual(styleText('#F80', 'x', noValidation), '\u001b[38;2;255;136;0mx\u001b[39m')
        assert.strictEqual(styleText(['bold', '#00Ff7f'], 'x', noValidation), '\u001b[1m\u001b[38;2;0;255;127mx\u001b[39m\u001b[22m')
        assert.strictEqual(styleText('#123456', `a${styleText('red', 'b', noValidation)}c`, noValidation), '\u001b[38;2;18;52;86ma\u001b[31mb\u001b[38;2;18;52;86mc\u001b[39m')
        for (const format of ['#', '#f', '#ff', '#ffff', '#fffff', '#fffffff', '#ggg', '#ff 00 00', '# fff']) {
            assert.throws((): unknown => styleText(format as StyleTextFormat, 'x', noValidation), {
                name: 'TypeError',
                code: 'ERR_INVALID_ARG_VALUE',
                message: `The argument 'format' must be a valid hex color (#RGB or #RRGGBB). Received ${util.inspect(format)}`
            })
        }
        //Not styled for a stream without colors, still checked
        withEnv({}, (): void => {
            assert.strictEqual(styleText('#ff8800', 'x', {stream: {...writeOn, isTTY: false} as any}), 'x')
            assert.throws((): unknown => styleText('#ff88', 'x', {stream: {...writeOn, isTTY: false} as any}), {code: 'ERR_INVALID_ARG_VALUE'})
        })
        //The hexadecimal colors of util.styleText (Node.js 24.16 and 26.1), when it has them
        if (typeof nodeStyleText === 'function' && outcomeOf((): unknown => nodeStyleText('#fff', 'x', noValidation)).error === undefined) {
            for (const format of ['#ff8800', '#F80', '#000', '#abcdef']) {
                assert.strictEqual(styleText(format as StyleTextFormat, `a${styleText('red', 'b', noValidation)}c`, noValidation), nodeStyleText(format, `a${nodeStyleText('red', 'b', noValidation)}c`, noValidation))
            }
        }
    })

    it('refuses the unknown formats and the invalid arguments with the errors of Node.js', (): void => {
        const list: string = NAMES.slice(0, 44).map((name: string): string => `'${name}'`).join(', ')
        for (const format of ['nope', 'Red', 'toString', '__proto__', 'constructor', 'hasOwnProperty', '', 5, null, undefined, Symbol('red'), {}, ['bold', 'red']]) {
            assert.throws((): unknown => styleText([format] as any, 'x', noValidation), {
                name: 'TypeError',
                code: 'ERR_INVALID_ARG_VALUE',
                message: `The argument 'format' must be one of: ${list}. Received ${util.inspect(format)}`
            }, util.inspect(format))
        }
        //An array in an array names its format by its string, as a property key
        assert.strictEqual(styleText([['bold']] as any, 'x', noValidation), '\u001b[1mx\u001b[22m')
        assert.throws((): unknown => styleText('red', 5 as any), {name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "text" argument must be of type string. Received type number (5)'})
        assert.throws((): unknown => styleText('red', 'x', {validateStream: 'yes' as any}), {code: 'ERR_INVALID_ARG_TYPE', message: 'The "options.validateStream" property must be of type boolean. Received type string (\'yes\')'})
        assert.throws((): unknown => styleText('red', 'x', {stream: {isTTY: true} as any}), {
            code: 'ERR_INVALID_ARG_TYPE',
            message: 'The "stream" argument must be an instance of ReadableStream, WritableStream, or Stream. Received an instance of Object'
        })
        assert.strictEqual(styleText('red', 'x', {validateStream: false, stream: 'not a stream' as any}), '\u001b[31mx\u001b[39m')
        //The errors show their codes as those of Node.js
        const error: Error = outcomeOf((): unknown => styleText('nope' as StyleTextFormat, 'x')).error as Error
        assert.ok(error)
        const thrown: unknown = ((): unknown => {
            try {
                styleText('nope' as StyleTextFormat, 'x')
            } catch (caught) {
                return caught
            }
        })()
        assert.ok(thrown instanceof TypeError)
        assert.ok(String(thrown).startsWith('TypeError [ERR_INVALID_ARG_VALUE]: The argument \'format\''))
    })

    it('styles for a stream by FORCE_COLOR, or by its terminal and its color depth', (): void => {
        const red: string = '\u001b[31mx\u001b[39m'
        const stream = (properties: Record<string, unknown>): any => ({...writeOn, ...properties})
        withEnv({}, (): void => {
            assert.strictEqual(styleText('red', 'x', {stream: stream({isTTY: true})}), red)
            assert.strictEqual(styleText('red', 'x', {stream: stream({isTTY: false})}), 'x')
            assert.strictEqual(styleText('red', 'x', {stream: stream({})}), 'x')
            assert.strictEqual(styleText('red', 'x', {stream: stream({isTTY: true, getColorDepth: (): number => 1})}), 'x')
            assert.strictEqual(styleText('red', 'x', {stream: stream({isTTY: true, getColorDepth: (): number => 8})}), red)
            //hasColors() is not read, as in Node.js 24.11
            assert.strictEqual(styleText('red', 'x', {stream: stream({isTTY: true, hasColors: (): boolean => false})}), red)
            //Not checked, as in Node.js 24.11: unknown formats still throw
            assert.throws((): unknown => styleText('nope' as StyleTextFormat, 'x', {stream: stream({isTTY: false})}), {code: 'ERR_INVALID_ARG_VALUE'})
        })
        for (const force of ['', '1', 'true', '2', '3']) withEnv({FORCE_COLOR: force, NO_COLOR: '1'}, (): void => assert.strictEqual(styleText('red', 'x', {stream: stream({isTTY: false})}), red, force))
        for (const force of ['0', 'false', '4', 'TRUE', ' 1']) withEnv({FORCE_COLOR: force}, (): void => assert.strictEqual(styleText('red', 'x', {stream: stream({isTTY: true})}), 'x', force))
        //NO_COLOR, NODE_DISABLE_COLORS and TERM=dumb are read by the color depth of a terminal of Node.js
        const terminal: unknown = stream({isTTY: true, getColorDepth: tty.WriteStream.prototype.getColorDepth})
        for (const env of [{NO_COLOR: '1'}, {NO_COLOR: 'false'}, {NODE_DISABLE_COLORS: '1'}, {TERM: 'dumb'}]) withEnv(env, (): void => assert.strictEqual(styleText('red', 'x', {stream: terminal as any}), 'x', JSON.stringify(env)))
        //Otherwise as the color depth of the terminal reads the environment (CI, TMUX, the platform; an empty NO_COLOR is
        //ignored from Node.js 24)
        for (const env of [{TERM: 'xterm-256color'}, {TERM: 'xterm-256color', NO_COLOR: ''}]) {
            withEnv(env, (): void => {
                assert.strictEqual(styleText('red', 'x', {stream: terminal as any}), tty.WriteStream.prototype.getColorDepth(process.env) > 2 ? red : 'x', JSON.stringify(env))
            })
        }
    })

    it('gives the outputs and the errors of util.styleText of Node.js 24.11', {skip: differential ? false : 'util.styleText of Node.js 24.8 to 24.14 is not there'}, (): void => {
        const node: (...args: unknown[]) => string = nodeStyleText as (...args: unknown[]) => string
        const same = (args: unknown[], label: string): void => {
            assert.deepStrictEqual(outcomeOf((): unknown => (styleText as (...args: unknown[]) => string)(...args), sameMessages), outcomeOf((): unknown => node(...args), sameMessages), label)
        }
        //Every name, alone and in arrays, nested in each other
        for (const name of [...NAMES, 'none']) {
            same([name, 'text', noValidation], name)
            same([[name, 'none', name], 'text', noValidation], name)
        }
        for (let run: number = 0; run < 3000; run++) {
            const formats: string[] = Array.from({length: integer(0, 4)}, (): string => pick([...NAMES, 'bold', 'dim', 'reset', 'none']))
            const text: string = nestedText(3)
            same([random() < 0.2 && formats.length === 1 ? formats[0] : formats, text, noValidation], `${formats} ${JSON.stringify(text)}`)
        }
        //The streams and the environments (Node.js warns once when FORCE_COLOR overrides NO_COLOR: its warning is muted)
        const emitWarning: typeof process.emitWarning = process.emitWarning
        process.emitWarning = (): void => undefined
        try {
            for (const env of ENVS) {
                withEnv(env, (): void => {
                    for (const [label, stream] of STREAMS) {
                        same(['bold', 'x', stream === undefined ? {} : {stream: stream}], `${label} ${JSON.stringify(env)}`)
                        same([['red', 'nope'], 'x', {stream: stream}], `${label} ${JSON.stringify(env)}`)
                        same([['italic', 'none'], 'x', {validateStream: false, stream: stream}], `${label} ${JSON.stringify(env)}`)
                    }
                })
            }
        } finally {
            process.emitWarning = emitWarning
        }
        //The invalid arguments
        for (const format of ['nope', 'toString', '__proto__', '', 5, null, undefined, Symbol('s'), {}, [['bold']], ['bold', 'x'.repeat(200)], 'grey', 'faint', 'swapcolors']) {
            same([format, 'x', noValidation], util.inspect(format))
        }
        for (const text of [5, null, undefined, {}, Symbol('t'), 10n, -0, NaN, true, (): void => undefined, 'x'.repeat(40), 'it\'s', Object.create(null)]) same(['red', text], util.inspect(text))
        for (const options of [{validateStream: 'yes'}, {validateStream: 1}, {validateStream: null}, {validateStream: undefined}, {}, 5, 'x', null]) same(['red', 'x', options], util.inspect(options))
    })
})
