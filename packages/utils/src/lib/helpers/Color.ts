/**
 * The conversion to the 16 and the 256 colors of terminals is derived from colour_find_rgb and the table of colour.c of
 * tmux (ISC, see THIRD_PARTY_NOTICES.md)
 */
/**
 * A color given by its channels, as {@link convertColor} reads it and returns it in the `'{rgba}'` format.
 */
export interface ColorObject {
    /**
     * The red channel, from `0` to `255`.
     */
    r: number
    /**
     * The green channel, from `0` to `255`.
     */
    g: number
    /**
     * The blue channel, from `0` to `255`.
     */
    b: number
    /**
     * The alpha channel (the opacity), from `0` (transparent) to `1` (opaque); `1` when absent.
     */
    a?: number
}

/**
 * A color given as an array of its channels, as {@link convertColor} reads it and returns it in the `'[rgba]'` format:
 * `[r, g, b]` or `[r, g, b, a]`, each from `0` to `255`, the alpha included (`255`, the default, is opaque). A typed
 * array of the same channels (`Uint8Array`, `Uint8ClampedArray`) is accepted as well.
 */
export type ColorArray = readonly number[] | Uint8Array | Uint8ClampedArray

/**
 * A color accepted by {@link convertColor}: a CSS color string, a `0xRRGGBB` number, a {@link ColorObject} or a
 * {@link ColorArray}.
 */
export type ColorInput = string | number | ColorObject | ColorArray

/**
 * The value {@link convertColor} returns for each of its formats.
 */
export interface ColorFormatOutput {
    /**
     * `'#rrggbb'`, in lower case, without the alpha.
     */
    'hex': string
    /**
     * `'#RRGGBB'`, in upper case, without the alpha.
     */
    'HEX': string
    /**
     * `'rgb(r, g, b)'`, without the alpha.
     */
    'rgb': string
    /**
     * `'rgba(r, g, b, a)'`, the alpha from `0` to `1`.
     */
    'rgba': string
    /**
     * `'hsl(h, s%, l%)'`, without the alpha: the hue in degrees from `0` to `360` (exclusive), the saturation and the
     * lightness in percent, each rounded to at most two decimals.
     */
    'hsl': string
    /**
     * The 24-bit number `0xRRGGBB`, without the alpha.
     */
    'number': number
    /**
     * `{r, g, b}`, each from `0` to `255`.
     */
    '{rgb}': {r: number, g: number, b: number}
    /**
     * `{r, g, b, a}`: the channels from `0` to `255`, the alpha from `0` to `1` (the same number as in `'rgba'`).
     */
    '{rgba}': {r: number, g: number, b: number, a: number}
    /**
     * `[r, g, b]`, each from `0` to `255`.
     */
    '[rgb]': [number, number, number]
    /**
     * `[r, g, b, a]`, each from `0` to `255`, the alpha included.
     */
    '[rgba]': [number, number, number, number]
    /**
     * The terminal escape sequence for a foreground color among the 16 standard colors: `'\x1b[3Nm'` for colors 0 to
     * 7, `'\x1b[9Nm'` for their bright variants 8 to 15.
     */
    'ansi-16': string
    /**
     * The terminal escape sequence for a foreground color among 256 colors: `'\x1b[38;5;Nm'`.
     */
    'ansi-256': string
    /**
     * The terminal escape sequence for a 24-bit foreground color: `'\x1b[38;2;r;g;bm'`.
     */
    'ansi-16m': string
}

/**
 * A format for {@link convertColor}: a key of {@link ColorFormatOutput}.
 */
export type ColorFormat = keyof ColorFormatOutput

//A color read: its red, green, blue and alpha channels, integers from 0 to 255
type Channels = [number, number, number, number]

//An argument of rgb() or hsl(): a number, a percentage, a dimension or the keyword none
interface ColorArgument {
    //The number (0 for none)
    value: number
    //'' for a number, '%' for a percentage, the unit of a dimension in lower case, 'none' for the keyword
    unit: string
}

//The arguments of rgb() or hsl(): three values and an optional alpha, separated by commas in the legacy syntax
interface ColorArguments {
    values: ColorArgument[]
    alpha: ColorArgument | undefined
    legacy: boolean
}

//The 148 named colors of CSS Color 4, as 0xRRGGBB
const NAMED_COLORS: Readonly<Record<string, number>> = {
    aliceblue: 0xf0f8ff, antiquewhite: 0xfaebd7, aqua: 0x00ffff, aquamarine: 0x7fffd4, azure: 0xf0ffff, beige: 0xf5f5dc,
    bisque: 0xffe4c4, black: 0x000000, blanchedalmond: 0xffebcd, blue: 0x0000ff, blueviolet: 0x8a2be2, brown: 0xa52a2a,
    burlywood: 0xdeb887, cadetblue: 0x5f9ea0, chartreuse: 0x7fff00, chocolate: 0xd2691e, coral: 0xff7f50,
    cornflowerblue: 0x6495ed, cornsilk: 0xfff8dc, crimson: 0xdc143c, cyan: 0x00ffff, darkblue: 0x00008b,
    darkcyan: 0x008b8b, darkgoldenrod: 0xb8860b, darkgray: 0xa9a9a9, darkgreen: 0x006400, darkgrey: 0xa9a9a9,
    darkkhaki: 0xbdb76b, darkmagenta: 0x8b008b, darkolivegreen: 0x556b2f, darkorange: 0xff8c00, darkorchid: 0x9932cc,
    darkred: 0x8b0000, darksalmon: 0xe9967a, darkseagreen: 0x8fbc8f, darkslateblue: 0x483d8b, darkslategray: 0x2f4f4f,
    darkslategrey: 0x2f4f4f, darkturquoise: 0x00ced1, darkviolet: 0x9400d3, deeppink: 0xff1493, deepskyblue: 0x00bfff,
    dimgray: 0x696969, dimgrey: 0x696969, dodgerblue: 0x1e90ff, firebrick: 0xb22222, floralwhite: 0xfffaf0,
    forestgreen: 0x228b22, fuchsia: 0xff00ff, gainsboro: 0xdcdcdc, ghostwhite: 0xf8f8ff, gold: 0xffd700,
    goldenrod: 0xdaa520, gray: 0x808080, green: 0x008000, greenyellow: 0xadff2f, grey: 0x808080, honeydew: 0xf0fff0,
    hotpink: 0xff69b4, indianred: 0xcd5c5c, indigo: 0x4b0082, ivory: 0xfffff0, khaki: 0xf0e68c, lavender: 0xe6e6fa,
    lavenderblush: 0xfff0f5, lawngreen: 0x7cfc00, lemonchiffon: 0xfffacd, lightblue: 0xadd8e6, lightcoral: 0xf08080,
    lightcyan: 0xe0ffff, lightgoldenrodyellow: 0xfafad2, lightgray: 0xd3d3d3, lightgreen: 0x90ee90, lightgrey: 0xd3d3d3,
    lightpink: 0xffb6c1, lightsalmon: 0xffa07a, lightseagreen: 0x20b2aa, lightskyblue: 0x87cefa,
    lightslategray: 0x778899, lightslategrey: 0x778899, lightsteelblue: 0xb0c4de, lightyellow: 0xffffe0, lime: 0x00ff00,
    limegreen: 0x32cd32, linen: 0xfaf0e6, magenta: 0xff00ff, maroon: 0x800000, mediumaquamarine: 0x66cdaa,
    mediumblue: 0x0000cd, mediumorchid: 0xba55d3, mediumpurple: 0x9370db, mediumseagreen: 0x3cb371,
    mediumslateblue: 0x7b68ee, mediumspringgreen: 0x00fa9a, mediumturquoise: 0x48d1cc, mediumvioletred: 0xc71585,
    midnightblue: 0x191970, mintcream: 0xf5fffa, mistyrose: 0xffe4e1, moccasin: 0xffe4b5, navajowhite: 0xffdead,
    navy: 0x000080, oldlace: 0xfdf5e6, olive: 0x808000, olivedrab: 0x6b8e23, orange: 0xffa500, orangered: 0xff4500,
    orchid: 0xda70d6, palegoldenrod: 0xeee8aa, palegreen: 0x98fb98, paleturquoise: 0xafeeee, palevioletred: 0xdb7093,
    papayawhip: 0xffefd5, peachpuff: 0xffdab9, peru: 0xcd853f, pink: 0xffc0cb, plum: 0xdda0dd, powderblue: 0xb0e0e6,
    purple: 0x800080, rebeccapurple: 0x663399, red: 0xff0000, rosybrown: 0xbc8f8f, royalblue: 0x4169e1,
    saddlebrown: 0x8b4513, salmon: 0xfa8072, sandybrown: 0xf4a460, seagreen: 0x2e8b57, seashell: 0xfff5ee,
    sienna: 0xa0522d, silver: 0xc0c0c0, skyblue: 0x87ceeb, slateblue: 0x6a5acd, slategray: 0x708090,
    slategrey: 0x708090, snow: 0xfffafa, springgreen: 0x00ff7f, steelblue: 0x4682b4, tan: 0xd2b48c, teal: 0x008080,
    thistle: 0xd8bfd8, tomato: 0xff6347, turquoise: 0x40e0d0, violet: 0xee82ee, wheat: 0xf5deb3, white: 0xffffff,
    whitesmoke: 0xf5f5f5, yellow: 0xffff00, yellowgreen: 0x9acd32
}

//The index (0 to 15) of the 16 colors nearest to each of the 256 colors, a hexadecimal digit each: the table of tmux
//(colour_256to16), which Bun.color uses too
const ANSI_256_TO_16: string = '0123456789abcdef0444cc2644cc2264cc2226ccaaaaecaaaaae1544cc3844cc2264cc2226ccaaaaecaaaaae1154cc1154cc3384cc2226ccaaaaecaaaaae1115cc1115cc1115cc3337ccaaaaecaaaaae9999dc9999dc9999dc9999dcbbbb7caaaaae99999d99999d99999d99999d99999dbbbbbf000000888888777777ffffff'

//The levels of the 6×6×6 cube of the 256 colors (16 to 231)
const CUBE_LEVELS: readonly number[] = [0x00, 0x5f, 0x87, 0xaf, 0xd7, 0xff]

//A token of the arguments of rgb() and hsl(): whitespace, a comma, a slash, a number (with the % of a percentage or
//the unit of a dimension) or an identifier; as in CSS, an identifier starts with a hyphen only before a letter, an
//underscore or a hyphen (1-2-3 is three numbers)
const ARGUMENT_TOKEN: RegExp = /([ \t\n\r\f]+)|(,)|(\/)|([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)(%|(?:[a-zA-Z_]|-[a-zA-Z_-])[\w-]*)?|((?:[a-zA-Z_]|-[a-zA-Z_-])[\w-]*)/y

/**
 * An integer channel from 0 to 255: clamped, then rounded to the nearest integer (up when halfway); NaN is 0
 * @param value
 */
function toByte(value: number): number {
    if (!(value > 0)) return 0
    return value >= 255 ? 255 : Math.floor(value + 0.5)
}

/**
 * The channels of a 0xRRGGBB number
 * @param value
 * @param alpha
 */
function unpack(value: number, alpha: number): Channels {
    return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff, alpha]
}

/**
 * The channels of the digits of a hexadecimal color (after its #): 3, 4, 6 or 8 digits
 * @param digits
 */
function parseHex(digits: string): Channels | null {
    if (!/^[0-9a-fA-F]+$/.test(digits)) return null
    const short: boolean = digits.length === 3 || digits.length === 4
    if (!short && digits.length !== 6 && digits.length !== 8) return null
    const channel = (index: number): number => short ? parseInt(digits[index], 16) * 17 : parseInt(digits.slice(index * 2, index * 2 + 2), 16)
    return [channel(0), channel(1), channel(2), digits.length === 4 || digits.length === 8 ? channel(3) : 255]
}

/**
 * The arguments of rgb() or hsl(): three values separated by commas with an optional alpha after a fourth comma (the
 * legacy syntax), or three values with an optional alpha after a slash (the modern syntax)
 * @param body The text between the parentheses
 */
function readArguments(body: string): ColorArguments | null {
    const tokens: (ColorArgument | ',' | '/')[] = []
    ARGUMENT_TOKEN.lastIndex = 0
    while (ARGUMENT_TOKEN.lastIndex < body.length) {
        const match: RegExpExecArray | null = ARGUMENT_TOKEN.exec(body)
        if (!match) return null
        if (match[2] !== undefined || match[3] !== undefined) {
            tokens.push(match[2] === undefined ? '/' : ',')
        } else if (match[4] !== undefined) {
            tokens.push({value: Number(match[4]), unit: match[5] === undefined ? '' : match[5].toLowerCase()})
        } else if (match[6] !== undefined) {
            if (match[6].toLowerCase() !== 'none') return null
            tokens.push({value: 0, unit: 'none'})
        }
    }
    const isValue = (token: ColorArgument | ',' | '/' | undefined): token is ColorArgument => typeof token === 'object'
    if (tokens.includes(',')) {
        //The legacy syntax: a value between commas
        if (tokens.length !== 5 && tokens.length !== 7) return null
        for (let index: number = 0; index < tokens.length; index++) {
            if (index % 2 === 0 ? !isValue(tokens[index]) : tokens[index] !== ',') return null
        }
        const values: ColorArgument[] = tokens.filter(isValue)
        return {values: values.slice(0, 3), alpha: values[3], legacy: true}
    }
    if (tokens.length !== 3 && (tokens.length !== 5 || tokens[3] !== '/')) return null
    const values: ColorArgument[] = tokens.filter(isValue)
    if (values.length !== (tokens.length === 3 ? 3 : 4)) return null
    return {values: values.slice(0, 3), alpha: values[3], legacy: false}
}

/**
 * The alpha channel (0 to 255) of an argument: a number from 0 to 1 or a percentage, clamped; 255 without it
 * @param alpha
 * @param legacy
 */
function readAlpha(alpha: ColorArgument | undefined, legacy: boolean): number | null {
    if (alpha === undefined) return 255
    switch (alpha.unit) {
        case '':
            return toByte(Math.min(1, Math.max(0, alpha.value)) * 255)
        case '%':
            return toByte(Math.min(100, Math.max(0, alpha.value)) * 255 / 100)
        case 'none':
            return legacy ? null : 0
        default:
            return null
    }
}

/**
 * The channels of the arguments of rgb() or rgba(): numbers from 0 to 255 or percentages, all of the same kind in the
 * legacy syntax, none allowed in the modern syntax only
 * @param args
 */
function readRGB(args: ColorArguments): Channels | null {
    const kinds: string[] = args.legacy ? [args.values[0].unit] : ['', '%', 'none']
    if (args.legacy && kinds[0] !== '' && kinds[0] !== '%') return null
    if (!args.values.every((value: ColorArgument): boolean => kinds.includes(value.unit))) return null
    const [r, g, b] = args.values.map((value: ColorArgument): number => toByte(value.unit === '%' ? value.value * 255 / 100 : value.value))
    const alpha: number | null = readAlpha(args.alpha, args.legacy)
    return alpha === null ? null : [r, g, b, alpha]
}

/**
 * The channels of the arguments of hsl() or hsla(): a hue (a number of degrees or an angle), a saturation and a
 * lightness (percentages, or numbers too in the modern syntax), converted as in CSS Color 4
 * @param args
 */
function readHSL(args: ColorArguments): Channels | null {
    const [hue, saturation, lightness] = args.values
    let degrees: number
    switch (hue.unit) {
        case '':
        case 'deg':
        case 'none':
            degrees = hue.value
            break
        case 'grad':
            degrees = hue.value * 360 / 400
            break
        case 'rad':
            degrees = hue.value * 180 / Math.PI
            break
        case 'turn':
            degrees = hue.value * 360
            break
        default:
            return null
    }
    const kinds: string[] = args.legacy ? ['%'] : ['', '%', 'none']
    if ((args.legacy && hue.unit === 'none') || !kinds.includes(saturation.unit) || !kinds.includes(lightness.unit)) return null
    const alpha: number | null = readAlpha(args.alpha, args.legacy)
    if (alpha === null) return null
    //An infinite hue is 0, the others are taken around the circle
    degrees = Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : 0
    //A negative saturation is clamped to 0, nothing else is: the channels are clamped. The percentages and the degrees
    //are kept as they are (k of CSS Color 4 in degrees), so that integer values give exact channels until the last
    //division: hsl(100 120% 50%) has the green 76.5, rounded to 77
    const sat: number = Math.max(0, saturation.value)
    const light: number = lightness.value
    const channel = (n: number): number => {
        const k: number = (n * 30 + degrees) % 360
        const m: number = Math.max(-30, Math.min(k - 90, 270 - k, 30))
        return toByte((light * 3000 - sat * Math.min(light, 100 - light) * m) * 255 / 300000)
    }
    return [channel(0), channel(8), channel(4), alpha]
}

/**
 * The channels of a CSS color string: a named color, transparent, a hexadecimal color, rgb(), rgba(), hsl() or hsla()
 * @param input
 */
function readString(input: string): Channels | null {
    //The comments of CSS separate the tokens as whitespace does
    const text: string = (input.includes('/*') ? input.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ') : input).replace(/^[ \t\n\r\f]+|[ \t\n\r\f]+$/g, '')
    if (text[0] === '#') return parseHex(text.slice(1))
    //A function: its closing parenthesis may be left out at the end, as CSS closes it there
    const fn: RegExpExecArray | null = /^([a-zA-Z]+)\(([^()]*)\)?$/.exec(text)
    if (fn) {
        const args: ColorArguments | null = readArguments(fn[2])
        if (!args) return null
        switch (fn[1].toLowerCase()) {
            case 'rgb':
            case 'rgba':
                return readRGB(args)
            case 'hsl':
            case 'hsla':
                return readHSL(args)
            default:
                return null
        }
    }
    if (!/^[a-zA-Z]+$/.test(text)) return null
    const name: string = text.toLowerCase()
    if (name === 'transparent') return [0, 0, 0, 0]
    return Object.hasOwn(NAMED_COLORS, name) ? unpack(NAMED_COLORS[name], 255) : null
}

/**
 * The channels of an input of convertColor, null when it is not a color
 * @param input
 */
function readColor(input: unknown): Channels | null {
    if (typeof input === 'string') return readString(input)
    if (typeof input === 'number') return Number.isInteger(input) && input >= 0 && input <= 0xffffff ? unpack(input, 255) : null
    if (typeof input !== 'object' || input === null) return null
    if (Array.isArray(input) || ArrayBuffer.isView(input)) {
        const array: ArrayLike<unknown> = input as ArrayLike<unknown>
        if (array.length !== 3 && array.length !== 4) return null
        const channels: number[] = []
        for (let index: number = 0; index < array.length; index++) {
            const value: unknown = array[index]
            if (typeof value !== 'number' || Number.isNaN(value)) return null
            channels.push(toByte(value))
        }
        return [channels[0], channels[1], channels[2], channels.length === 4 ? channels[3] : 255]
    }
    const {r, g, b, a} = input as Record<string, unknown>
    const channels: unknown[] = [r, g, b, a === undefined ? 1 : a]
    if (!channels.every((value: unknown): boolean => typeof value === 'number' && !Number.isNaN(value))) return null
    const [red, green, blue, alpha] = channels as number[]
    return [toByte(red), toByte(green), toByte(blue), toByte(Math.min(1, Math.max(0, alpha)) * 255)]
}

/**
 * The alpha number (0 to 1) of an alpha channel (0 to 255), as CSS Color 4 serializes an 8-bit alpha: two decimals
 * when an integer percentage gives this channel, three otherwise (rounded up when halfway)
 * @param alpha
 */
function alphaNumber(alpha: number): number {
    const percent: number = Math.round(alpha * 100 / 255)
    if (Math.floor((percent * 255 + 50) / 100) === alpha) return percent / 100
    return Math.floor((alpha * 2000 + 255) / 510) / 1000
}

/**
 * The hsl() text of the channels: the hue, the saturation and the lightness of CSS Color 4 (the hue 0 for a gray),
 * rounded to two decimals at most
 * @param r
 * @param g
 * @param b
 */
function hslText(r: number, g: number, b: number): string {
    const [red, green, blue] = [r / 255, g / 255, b / 255]
    const max: number = Math.max(red, green, blue)
    const min: number = Math.min(red, green, blue)
    const light: number = (max + min) / 2
    const delta: number = max - min
    let hue: number = 0
    let sat: number = 0
    if (delta !== 0) {
        sat = (max - light) / Math.min(light, 1 - light)
        if (max === red) hue = (green - blue) / delta + (green < blue ? 6 : 0)
        else if (max === green) hue = (blue - red) / delta + 2
        else hue = (red - green) / delta + 4
        hue *= 60
    }
    const round = (value: number): number => Math.round(value * 100) / 100
    return `hsl(${round(hue) % 360}, ${round(sat * 100)}%, ${round(light * 100)}%)`
}

/**
 * The index of the 256 colors of a terminal for the channels, found as tmux finds it (colour_find_rgb): the nearest
 * level of the 6×6×6 cube for each channel, or the nearest of the 24 grays when it is nearer
 * @param r
 * @param g
 * @param b
 */
function ansi256(r: number, g: number, b: number): number {
    const level = (value: number): number => value < 48 ? 0 : value < 114 ? 1 : Math.floor((value - 35) / 40)
    const [qr, qg, qb] = [level(r), level(g), level(b)]
    const [cr, cg, cb] = [CUBE_LEVELS[qr], CUBE_LEVELS[qg], CUBE_LEVELS[qb]]
    const cube: number = 16 + 36 * qr + 6 * qg + qb
    if (cr === r && cg === g && cb === b) return cube
    const average: number = Math.floor((r + g + b) / 3)
    const grayIndex: number = average > 238 ? 23 : Math.max(0, Math.floor((average - 3) / 10))
    const gray: number = 8 + 10 * grayIndex
    const distance = (x: number, y: number, z: number): number => (x - r) ** 2 + (y - g) ** 2 + (z - b) ** 2
    return distance(gray, gray, gray) < distance(cr, cg, cb) ? 232 + grayIndex : cube
}

const hexPair = (value: number): string => value.toString(16).padStart(2, '0')

//The output of each format
const FORMATTERS: {readonly [F in ColorFormat]: (channels: Channels) => ColorFormatOutput[F]} = {
    'hex': ([r, g, b]: Channels): string => `#${hexPair(r)}${hexPair(g)}${hexPair(b)}`,
    'HEX': ([r, g, b]: Channels): string => `#${hexPair(r)}${hexPair(g)}${hexPair(b)}`.toUpperCase(),
    'rgb': ([r, g, b]: Channels): string => `rgb(${r}, ${g}, ${b})`,
    'rgba': ([r, g, b, a]: Channels): string => `rgba(${r}, ${g}, ${b}, ${alphaNumber(a)})`,
    'hsl': ([r, g, b]: Channels): string => hslText(r, g, b),
    'number': ([r, g, b]: Channels): number => r * 0x10000 + g * 0x100 + b,
    '{rgb}': ([r, g, b]: Channels): {r: number, g: number, b: number} => ({r: r, g: g, b: b}),
    '{rgba}': ([r, g, b, a]: Channels): {r: number, g: number, b: number, a: number} => ({r: r, g: g, b: b, a: alphaNumber(a)}),
    '[rgb]': ([r, g, b]: Channels): [number, number, number] => [r, g, b],
    '[rgba]': ([r, g, b, a]: Channels): [number, number, number, number] => [r, g, b, a],
    'ansi-16': ([r, g, b]: Channels): string => {
        const index: number = parseInt(ANSI_256_TO_16[ansi256(r, g, b)], 16)
        return `\u001b[${index < 8 ? 30 + index : 82 + index}m`
    },
    'ansi-256': ([r, g, b]: Channels): string => `\u001b[38;5;${ansi256(r, g, b)}m`,
    'ansi-16m': ([r, g, b]: Channels): string => `\u001b[38;2;${r};${g};${b}m`
}

/**
 * Convert a color to another form: a CSS color string, a number, the channels as an object or an array, or a terminal
 * escape sequence for the foreground color. The formats are those of `Bun.color` (except `'css'`, `'lab'` and
 * `'ansi'`), on any runtime; colors are read and written by the CSS Color 4 rules described below.
 *
 * The input may be:
 * - a CSS color string, in any letter case and optionally surrounded by whitespace or comments: one of the 148 named
 *   colors of CSS Color 4 or `transparent`; a hexadecimal color `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`; `rgb()` or
 *   `rgba()` (the same function) with numbers from `0` to `255` or percentages, separated by commas (all numbers or
 *   all percentages, the alpha after a fourth comma) or by spaces (mixed, `none` for `0`, the alpha after a `/`);
 *   `hsl()` or `hsla()` with a hue (a number of degrees, or an angle in `deg`, `grad`, `rad` or `turn`), a saturation
 *   and a lightness, separated likewise (percentages with commas, percentages or numbers with spaces). The alpha is a
 *   number from `0` to `1` or a percentage. `currentcolor`, system colors, `calc()` and other color functions
 *   (`hwb()`, `lab()`, `oklch()`, `color()`…) are not recognized;
 * - a number `0xRRGGBB`: an integer from `0` to `0xFFFFFF`, opaque;
 * - a {@link ColorObject} `{r, g, b, a?}`, the alpha from `0` to `1`;
 * - a {@link ColorArray} `[r, g, b, a?]`, the alpha from `0` to `255`.
 *
 * The color is held as four integer channels from `0` to `255`, as in `Bun.color` and the legacy CSS colors. Each
 * channel is clamped to `0`–`255` (in `rgb()`, one percent is `2.55`) and each alpha to `0`–`1` (`0%`–`100%`,
 * `0`–`255` in an array), then rounded to the nearest integer channel, with halves rounded up: `127.5` is `128`, an
 * alpha of `0.5` is `128`, `{r: 1.5}` is `2`. The hue of `hsl()` wraps around the circle (`-120` is `240`, an infinite
 * hue is `0`); as in CSS Color 4, a negative saturation becomes `0%` while other saturations and lightnesses are
 * converted unchanged, and the resulting channels are clamped and rounded. The outputs are derived from these
 * channels: an alpha is written as CSS Color 4 serializes an 8-bit alpha (two decimals when an integer percentage
 * produces it, three otherwise: `128` is `0.5`, `236` is `0.925`), and an HSL color is rounded to at most two
 * decimals, which still gives back the same channels. `'ansi-256'` picks the color as tmux and `Bun.color` do (the
 * nearest level of the 6×6×6 cube for each channel, or the nearest of the 24 grays when that is closer), and
 * `'ansi-16'` takes the standard color that the tmux table assigns to that color.
 *
 * The outputs match those of `Bun.color` except in these cases: the alpha in `'rgba'` and `'{rgba}'` and the numbers
 * in `'hsl'`, which `Bun.color` writes with the digits of 32-bit floats (`0.5019608`, `50.000008%`); a saturation
 * above `100%`, which `Bun.color` clamps; the channels of an object or an array, which `Bun.color` truncates; and the
 * inputs that give `null` here but that `Bun.color` accepts (other color functions, `calc()`, text after a color,
 * numbers outside `0`–`0xFFFFFF`) or rejects with an error (an object or an array without its channels).
 * @param input The color: a CSS color string, a number, an object or an array.
 * @param format The output format: a key of {@link ColorFormatOutput}.
 * @returns The color in that format, or `null` when the input is not a color: a string that is not one of the forms
 * above or has more text after it (`'red blue'`), a number that is not an integer from `0` to `0xFFFFFF`, an object
 * or an array whose channels (the alpha included) are not numbers or are `NaN`, an array of another length, or any
 * other value.
 * @throws {TypeError} When `format` is not a supported format.
 * @example
 * ```typescript
 * import {convertColor} from 'lakutata/utils'
 *
 * console.log(convertColor('rebeccapurple', 'hex'), convertColor('#ff000080', 'rgba'), convertColor('hsl(120 100% 25%)', '[rgb]'))
 * //#663399 rgba(255, 0, 0, 0.5) [ 0, 128, 0 ]
 * console.log(convertColor([255, 99, 71], 'number'), convertColor({r: 255, g: 99, b: 71, a: 0.5}, '{rgba}'))
 * //16737095 { r: 255, g: 99, b: 71, a: 0.5 }
 * console.log(JSON.stringify(convertColor('red', 'ansi-256')), convertColor('red blue', 'hex'))
 * //"\u001b[38;5;196m" null
 * ```
 */
export function convertColor<F extends ColorFormat>(input: ColorInput, format: F): ColorFormatOutput[F] | null {
    if (typeof format !== 'string' || !Object.hasOwn(FORMATTERS, format)) {
        throw new TypeError(`The format must be one of ${Object.keys(FORMATTERS).map((name: string): string => `'${name}'`).join(', ')}. Received ${typeof format === 'string' ? `'${format}'` : typeof format}`)
    }
    const channels: Channels | null = readColor(input)
    return channels ? (FORMATTERS[format] as (channels: Channels) => ColorFormatOutput[F])(channels) : null
}
