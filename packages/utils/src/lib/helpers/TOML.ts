/**
 * TOML 1.1 read and written back with the values and the text of `Bun.TOML` (Bun 1.5), its dates and times as
 * `TOMLDateTime` values that keep what they say (Bun gives Temporal objects, which Node.js lacks). The reader is derived
 * from src/parse.ts, src/struct.ts, src/extract.ts, src/primitive.ts and src/util.ts of smol-toml 1.9.1 (BSD-3-Clause,
 * see THIRD_PARTY_NOTICES.md): its grammar and its checks of redefined tables, rewritten; its dates are read here. The
 * writer follows src/runtime/api/TOMLObject.rs of Bun (MIT).
 */

import {compiledBun} from './internal/BunNative.js'

/**
 * The kind of a date or time of TOML
 */
export type TOMLDateTimeKind = 'offset-date-time' | 'local-date-time' | 'local-date' | 'local-time'

const DATE_TIME: RegExp = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?([Zz]|[+-]\d{2}:\d{2})?)?$/
const TIME: RegExp = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/

/**
 * The number of days of a month of the proleptic Gregorian calendar
 * @param year
 * @param month From 1.
 */
function daysInMonth(year: number, month: number): number {
    if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
    return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

/**
 * Two digits
 * @param value
 */
function pad2(value: number): string {
    return String(value).padStart(2, '0')
}

/**
 * A date or a time of TOML, as it is written: an offset date-time (`1979-05-27T07:32:00-07:00`), a local date-time
 * (`1979-05-27T07:32:00`), a local date (`1979-05-27`) or a local time (`07:32:00.999999`). It keeps the offset and
 * every digit of the fraction of a second, which `Date` cannot; `TOML.parse` gives one for each date and time, and
 * `TOML.stringify` writes it back.
 * @example
 * ```typescript
 * import {TOML, TOMLDateTime} from 'lakutata/utils'
 *
 * const released: TOMLDateTime = TOML.parse('released = 1979-05-27T00:32:00.5-07:00').released
 * console.log(released.kind, released.year, released.offset, released.toString())
 * //offset-date-time 1979 -07:00 1979-05-27T00:32:00.5-07:00
 * console.log(released.toDate().toISOString())
 * //1979-05-27T07:32:00.500Z
 * console.log(TOML.stringify({at: new TOMLDateTime('07:32')}))
 * //at = 07:32:00
 * ```
 */
export class TOMLDateTime {

    /**
     * The kind of date or time.
     */
    public readonly kind: TOMLDateTimeKind

    /**
     * The year (0 to 9999), undefined for a local time.
     */
    public readonly year: number | undefined

    /**
     * The month (1 to 12), undefined for a local time.
     */
    public readonly month: number | undefined

    /**
     * The day of the month (from 1), undefined for a local time.
     */
    public readonly day: number | undefined

    /**
     * The hour (0 to 23), undefined for a local date.
     */
    public readonly hour: number | undefined

    /**
     * The minute (0 to 59), undefined for a local date.
     */
    public readonly minute: number | undefined

    /**
     * The second (0 to 60, a leap second included; 0 when the text omits it), undefined for a local date.
     */
    public readonly second: number | undefined

    /**
     * The digits of the fraction of a second as written (`''` without a fraction), undefined for a local date.
     */
    public readonly fraction: string | undefined

    /**
     * The offset from UTC of an offset date-time: `'Z'` or `'+HH:MM'`/`'-HH:MM'`; undefined for the local kinds.
     */
    public readonly offset: string | undefined

    /**
     * Read a date or a time written as TOML writes them: the date and the time separated by `T`, `t` or a space, the
     * seconds optional (TOML 1.1), the offset `Z`, `z` or `±HH:MM`.
     * @param text The date or time.
     * @throws {SyntaxError} When the text is not a date or time of TOML, or names a day, an hour, a minute or an offset
     * that does not exist (`2023-02-29`, `24:00:00`).
     * @example
     * ```typescript
     * import {TOMLDateTime} from 'lakutata/utils'
     *
     * console.log(new TOMLDateTime('1979-05-27 07:32Z').toString())
     * //1979-05-27T07:32:00Z
     * console.log(new TOMLDateTime('1979-05-27').kind)
     * //local-date
     * ```
     */
    constructor(text: string) {
        const invalid = (reason: string): SyntaxError => new SyntaxError(`Invalid TOML date or time '${text}': ${reason}`)
        const dateTime: RegExpExecArray | null = DATE_TIME.exec(text)
        const time: RegExpExecArray | null = dateTime ? null : TIME.exec(text)
        if (!dateTime && !time) throw invalid('not a date or time')
        if (dateTime) {
            this.year = Number(dateTime[1])
            this.month = Number(dateTime[2])
            this.day = Number(dateTime[3])
            if (this.month < 1 || this.month > 12) throw invalid('the month is out of range')
            if (this.day < 1 || this.day > daysInMonth(this.year, this.month)) throw invalid('the day is out of range for the month')
        }
        const timeParts: (string | undefined)[] | undefined = dateTime ? (dateTime[4] === undefined ? undefined : dateTime.slice(4, 8)) : time!.slice(1, 5)
        if (timeParts) {
            this.hour = Number(timeParts[0])
            this.minute = Number(timeParts[1])
            this.second = timeParts[2] === undefined ? 0 : Number(timeParts[2])
            this.fraction = timeParts[3] ?? ''
            if (this.hour > 23) throw invalid('the hour is out of range')
            if (this.minute > 59) throw invalid('the minute is out of range')
            if (this.second > 60) throw invalid('the second is out of range')
        }
        const offset: string | undefined = dateTime?.[8]
        if (offset !== undefined) {
            if (offset === 'Z' || offset === 'z') {
                this.offset = 'Z'
            } else {
                if (Number(offset.slice(1, 3)) > 23) throw invalid('the hours of the offset are out of range')
                if (Number(offset.slice(4, 6)) > 59) throw invalid('the minutes of the offset are out of range')
                this.offset = offset
            }
        }
        this.kind = !dateTime ? 'local-time' : !timeParts ? 'local-date' : offset === undefined ? 'local-date-time' : 'offset-date-time'
    }

    /**
     * The date or time as TOML writes it: `T` between the date and the time, the seconds always written, the fraction
     * as written, `Z` in capitals.
     * @returns The text, which `new TOMLDateTime()` reads back.
     * @example
     * ```typescript
     * import {TOMLDateTime} from 'lakutata/utils'
     *
     * console.log(new TOMLDateTime('1979-05-27t07:32z').toString())
     * //1979-05-27T07:32:00Z
     * ```
     */
    public toString(): string {
        const date: string = this.year === undefined ? '' : `${String(this.year).padStart(4, '0')}-${pad2(this.month!)}-${pad2(this.day!)}`
        const time: string = this.hour === undefined ? '' : `${pad2(this.hour)}:${pad2(this.minute!)}:${pad2(this.second!)}${this.fraction ? `.${this.fraction}` : ''}`
        return date && time ? `${date}T${time}${this.offset ?? ''}` : date || time
    }

    /**
     * The text of `toString()`, for `JSON.stringify`.
     * @returns The text.
     * @example
     * ```typescript
     * import {TOML} from 'lakutata/utils'
     *
     * console.log(JSON.stringify(TOML.parse('day = 1979-05-27')))
     * //{"day":"1979-05-27"}
     * ```
     */
    public toJSON(): string {
        return this.toString()
    }

    /**
     * The date as a `Date`, to the millisecond: an offset date-time is the instant it names; a local date-time or a
     * local date is taken in the local time zone of the process (a local date at midnight). A leap second (`:60`) is
     * the first second of the next minute.
     * @returns The `Date`.
     * @throws {TypeError} For a local time, which names no date.
     * @example
     * ```typescript
     * import {TOMLDateTime} from 'lakutata/utils'
     *
     * console.log(new TOMLDateTime('1979-05-27T00:32:00-07:00').toDate().toISOString())
     * //1979-05-27T07:32:00.000Z
     * ```
     */
    public toDate(): Date {
        if (this.year === undefined) throw new TypeError('A TOML local time names no date')
        const milliseconds: number = this.fraction ? Number(this.fraction.slice(0, 3).padEnd(3, '0')) : 0
        const date: Date = new Date(0)
        if (this.offset === undefined) {
            date.setFullYear(this.year, this.month! - 1, this.day!)
            date.setHours(this.hour ?? 0, this.minute ?? 0, this.second ?? 0, milliseconds)
            return date
        }
        date.setUTCFullYear(this.year, this.month! - 1, this.day!)
        date.setUTCHours(this.hour!, this.minute!, this.second!, milliseconds)
        if (this.offset !== 'Z') {
            const minutes: number = Number(this.offset.slice(1, 3)) * 60 + Number(this.offset.slice(4, 6))
            date.setTime(date.getTime() - (this.offset[0] === '-' ? -minutes : minutes) * 60000)
        }
        return date
    }
}

/**
 * How a key of a table was defined: by a dotted key, by a `[table]` header, by a `[[table]]` header, or as a table
 * a dotted `[[table]]` header goes through
 */
const enum Definition {
    Dotted,
    Explicit,
    Array,
    ArrayDotted
}

/**
 * What is known of a key of a table: how it was defined, whether its table is closed to further definitions, the
 * number of tables of an array of tables, and the same for the keys below it
 */
interface KeyState {
    definition: Definition
    defined: boolean
    count: number
    children: Map<string | number, KeyState>
}

/**
 * Set a property as an own property, `__proto__` included
 * @param object
 * @param key
 * @param value
 */
function defineOwn(object: Record<string, unknown>, key: string, value: unknown): void {
    if (key === '__proto__') {
        Object.defineProperty(object, key, {value: value, writable: true, enumerable: true, configurable: true})
    } else {
        object[key] = value
    }
}

/**
 * Whether an object has an own property
 * @param object
 * @param key
 */
function hasOwn(object: object, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(object, key)
}

/**
 * A UTF-16 code unit of a surrogate pair without its other half
 */
const LONE_SURROGATE: RegExp = /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g

/**
 * The largest and the smallest integers of TOML (64 bits, signed)
 */
const MAX_INT64: bigint = 0x7FFFFFFFFFFFFFFFn
const MIN_INT64: bigint = -0x8000000000000000n

/**
 * The deepest nesting of inline arrays and tables
 */
const MAX_DEPTH: number = 1000

/**
 * Whether a character code is a digit of a base
 * @param code
 * @param base
 */
function isDigit(code: number, base: 2 | 8 | 10 | 16 = 10): boolean {
    return base === 16 ? (code > 0x2F && code < 0x3A) || (code > 0x40 && code < 0x47) || (code > 0x60 && code < 0x67) : code > 0x2F && code < 0x30 + base
}

/**
 * The reader of a TOML document
 */
class TOMLReader {
    readonly #text: string
    readonly #bigint: boolean
    #position: number = 0
    #depth: number = MAX_DEPTH

    /**
     * @param text
     * @param bigint Whether integers beyond the safe range of numbers are read as `bigint` (otherwise refused).
     */
    constructor(text: string, bigint: boolean) {
        this.#text = text
        this.#bigint = bigint
    }

    /**
     * Throw the error of the current position
     * @param message
     * @param position
     */
    #fail(message: string, position: number = this.#position): never {
        const lines: string[] = this.#text.slice(0, position).split(/\r?\n/)
        throw new SyntaxError(`TOML Parse error: ${message} at line ${lines.length}, column ${lines[lines.length - 1].length + 1}`)
    }

    #code(offset: number = 0): number {
        return this.#text.charCodeAt(this.#position + offset)
    }

    /**
     * The document as a table
     */
    public read(): Record<string, unknown> {
        const text: string = this.#text
        const root: Record<string, unknown> = {}
        const meta: Map<string | number, KeyState> = new Map()
        let table: Record<string, unknown> = root
        let tableMeta: Map<string | number, KeyState> = meta
        if (text.charCodeAt(0) === 0xFEFF) this.#position++
        this.#skipVoid()
        while (this.#position < text.length) {
            if (this.#code() === 0x5B) {
                const array: boolean = this.#text.charCodeAt(++this.#position) === 0x5B
                const start: number = this.#position += array ? 1 : 0
                const key: string[] = this.#key(0x5D)
                if (array) {
                    if (this.#code() !== 0x5D) this.#fail('expected the end of the declaration of an array of tables')
                    this.#position++
                }
                const peek: [string, Record<string, unknown>, Map<string | number, KeyState>] | null = this.#peekTable(key, root, meta, array ? Definition.Array : Definition.Explicit)
                if (!peek) this.#fail('trying to redefine an already defined table or value', start)
                tableMeta = peek[2]
                table = peek[1]
            } else {
                const start: number = this.#position
                const key: string[] = this.#key()
                const peek: [string, Record<string, unknown>, Map<string | number, KeyState>] | null = this.#peekTable(key, table, tableMeta, Definition.Dotted)
                if (!peek) this.#fail('trying to redefine an already defined table or value', start)
                this.#skipVoid(true, true)
                defineOwn(peek[1], peek[0], this.#value(undefined))
            }
            this.#skipVoid(true)
            const code: number = this.#code()
            if (this.#position < text.length && code !== 0x0A && (code !== 0x0D || this.#code(1) !== 0x0A)) this.#fail('each key-value declaration must be followed by an end-of-line')
            this.#skipVoid()
        }
        return root
    }

    /**
     * Find, and create when needed, the table a key designates
     * @param key The parts of the key.
     * @param table The table the key starts from.
     * @param meta What is known of its keys.
     * @param definition How the key is defined.
     * @returns The last part of the key, the table it belongs to and what is known of its keys; null when the key
     * redefines a table or a value.
     */
    #peekTable(key: string[], table: Record<string, unknown>, meta: Map<string | number, KeyState>, definition: Definition): [string, Record<string, unknown>, Map<string | number, KeyState>] | null {
        let current: any = table
        let currentMeta: Map<string | number, KeyState> = meta
        let name: string = ''
        let own: boolean = false
        let state: KeyState
        for (let index: number = 0; index < key.length; index++) {
            if (index) {
                if (!own) defineOwn(current, name, {})
                current = current[name]
                state = currentMeta.get(name)!
                currentMeta = state.children
                if (definition === Definition.Dotted && (state.definition === Definition.Explicit || state.definition === Definition.Array)) return null
                if (state.definition === Definition.Array) {
                    const last: number = current.length - 1
                    current = current[last]
                    currentMeta = currentMeta.get(last)!.children
                }
            }
            name = key[index]
            own = hasOwn(current, name)
            const known: KeyState | undefined = currentMeta.get(name)
            if (own && known?.definition === Definition.Dotted && known.defined) return null
            if (!own) {
                currentMeta.set(name, {
                    definition: index < key.length - 1 && definition === Definition.Array ? Definition.ArrayDotted : definition,
                    defined: false,
                    count: 0,
                    children: new Map()
                })
            }
        }
        state = currentMeta.get(name)!
        if (state.definition !== definition && !(definition === Definition.Explicit && state.definition === Definition.ArrayDotted)) return null
        if (definition === Definition.Array) {
            if (!state.defined) {
                state.defined = true
                defineOwn(current, name, [])
            }
            const created: Record<string, unknown> = {}
            current[name].push(created)
            current = created
            const element: KeyState = {definition: Definition.Explicit, defined: false, count: 0, children: new Map()}
            state.children.set(state.count++, element)
            state = element
        }
        if (state.defined) return null
        state.defined = true
        if (definition === Definition.Explicit) {
            if (!own) defineOwn(current, name, {})
            current = current[name]
        } else if (definition === Definition.Dotted && own) {
            return null
        }
        return [name, current, state.children]
    }

    /**
     * Skip a comment, refusing control characters
     */
    #skipComment(): void {
        for (; this.#position < this.#text.length; this.#position++) {
            const code: number = this.#code()
            if (code === 0x0A) break
            if (code === 0x0D && this.#code(1) === 0x0A) {
                this.#position++
                break
            }
            if ((code < 0x20 && code !== 0x09) || code === 0x7F) this.#fail('control characters are not allowed in comments')
        }
    }

    /**
     * Skip white space, and line breaks and comments unless refused
     * @param noLineBreaks
     * @param noComments
     */
    #skipVoid(noLineBreaks?: boolean, noComments?: boolean): void {
        let code: number = 0
        while (this.#position < this.#text.length) {
            while (this.#position < this.#text.length && ((code = this.#code()) === 0x20 || code === 0x09 || (!noLineBreaks && (code === 0x0A || (code === 0x0D && this.#code(1) === 0x0A))))) this.#position++
            if (noComments || code !== 0x23) break
            this.#skipComment()
        }
    }

    /**
     * Read a key: its bare and quoted parts, separated by dots
     * @param end The character after the key.
     */
    #key(end: number = 0x3D): string[] {
        const start: number = this.#position
        //0: before a part, 1: in a bare part, 2: after a part
        let state: number = 0
        const parts: string[] = []
        let partStart: number = 0
        let code: number = this.#code()
        do {
            if (code === end) {
                if (!state) this.#fail('unexpected end of key')
                if (state === 1) parts.push(this.#text.slice(partStart, this.#position))
                this.#position++
                return parts
            } else if (code === 0x2E) {
                if (!state) this.#fail('illegal empty bare key')
                if (state === 1) parts.push(this.#text.slice(partStart, this.#position))
                state = 0
            } else if (!state && (code === 0x22 || code === 0x27)) {
                if (code === this.#code(1) && code === this.#code(2)) this.#fail('illegal quoted key: multiline strings are not allowed')
                parts.push(this.#string())
                state = 2
                this.#position--
            } else if (code === 0x20 || code === 0x09) {
                if (state === 1) {
                    parts.push(this.#text.slice(partStart, this.#position))
                    state = 2
                }
            } else if (state === 2 || (code < 0x30 && code !== 0x2D) || (code > 0x39 && code < 0x41) || (code > 0x5A && code < 0x61 && code !== 0x5F) || code > 0x7A) {
                this.#fail('illegal character in key')
            } else if (!state) {
                state = 1
                partStart = this.#position
            }
        } while ((code = this.#text.charCodeAt(++this.#position)))
        this.#fail('incomplete key-value: cannot find the end of the key', start)
    }

    /**
     * Read a string: basic or literal, on one line or several
     */
    #string(): string {
        const text: string = this.#text
        const start: number = this.#position
        let code: number = text.charCodeAt(this.#position++)
        const quote: number = code
        const literal: boolean = code === 0x27
        const multiline: boolean = code === this.#code() && code === this.#code(1)
        if (multiline) {
            //The line break right after the quotes is not part of the string
            if ((code = text.charCodeAt(this.#position += 2)) === 0x0A) this.#position++
            else if (code === 0x0D && this.#code(1) === 0x0A) this.#position += 2
        }
        let parsed: string = ''
        let sliceStart: number = this.#position
        //0: text, 1: after a backslash, 2: an escaped line ending before its line break, 3: after it
        let state: number = 0
        for (; this.#position < text.length; this.#position++) {
            code = this.#code()
            if (multiline && (code === 0x0A || (code === 0x0D && this.#code(1) === 0x0A))) {
                state = state && 3
            } else if ((code < 0x20 && code !== 0x09) || code === 0x7F) {
                this.#fail('control characters are not allowed in strings')
            } else if ((!state || state === 3) && code === quote && (!multiline || (this.#code(1) === quote && this.#code(2) === quote))) {
                if (multiline) {
                    //Four or five quotes end the string: the first one or two are part of it
                    if (this.#code(3) === quote) this.#position++
                    if (this.#code(3) === quote) this.#position++
                }
                if (!state) parsed += text.slice(sliceStart, this.#position)
                this.#position += multiline ? 3 : 1
                return parsed
            } else if (!state) {
                if (!literal && code === 0x5C) {
                    parsed += text.slice(sliceStart, (sliceStart = this.#position))
                    state = 1
                }
            } else if (state === 1) {
                if (code === 0x78 || code === 0x75 || code === 0x55) {
                    const escapeStart: number = this.#position++ - 1
                    let value: number = 0
                    const length: number = code === 0x78 ? 2 : code === 0x75 ? 4 : 8
                    for (let digit: number = 0; digit < length; digit++, this.#position++) {
                        const hex: number = this.#code()
                        const nibble: number = hex >= 0x30 && hex <= 0x39 ? hex - 0x30 : hex >= 0x41 && hex <= 0x46 ? hex - 0x37 : hex >= 0x61 && hex <= 0x66 ? hex - 0x57 : -1
                        if (nibble < 0) this.#fail('invalid non-hex character in unicode escape')
                        value = value * 16 + nibble
                    }
                    if (value > 0x10FFFF || (value >= 0xD800 && value <= 0xDFFF)) this.#fail('invalid unicode escape', escapeStart)
                    parsed += String.fromCodePoint(value)
                    sliceStart = this.#position--
                    state = 0
                } else if (multiline && (code === 0x20 || code === 0x09)) {
                    state = 2
                } else {
                    switch (code) {
                        case 0x62:
                            parsed += '\b'
                            break
                        case 0x74:
                            parsed += '\t'
                            break
                        case 0x6E:
                            parsed += '\n'
                            break
                        case 0x66:
                            parsed += '\f'
                            break
                        case 0x72:
                            parsed += '\r'
                            break
                        case 0x65:
                            parsed += '\x1B'
                            break
                        case 0x22:
                            parsed += '"'
                            break
                        case 0x5C:
                            parsed += '\\'
                            break
                        default:
                            this.#fail('unrecognised escape sequence')
                    }
                    sliceStart = this.#position + 1
                    state = 0
                }
            } else if (code !== 0x20 && code !== 0x09) {
                if (state === 2) this.#fail('invalid escape: only line-ending whitespace may be escaped', sliceStart)
                state = !literal && code === 0x5C ? 1 : 0
                sliceStart = this.#position
            }
        }
        this.#fail('unfinished string', start)
    }

    /**
     * Whether a character ends a value
     * @param code
     * @param end The character ending the structure the value is in, if any.
     */
    #isEndOfValue(code: number, end: number | undefined): boolean {
        return code === 0x20 || code === 0x09 || code === 0x0A || code === 0x0D || (!!end && (code === end || code === 0x2C)) || code === 0x23
    }

    /**
     * Read a value
     * @param end The character ending the structure the value is in, if any.
     */
    #value(end: number | undefined): unknown {
        const start: number = this.#position
        const code: number = this.#code()
        if (code === 0x5B || code === 0x7B) {
            if (!this.#depth--) this.#fail('the document holds structures nested too deeply')
            const value: unknown = code === 0x5B ? this.#array() : this.#inlineTable()
            this.#depth++
            return value
        }
        if (code === 0x22 || code === 0x27) return this.#string()
        if (code === 0x74) {
            if (!this.#text.startsWith('true', this.#position)) this.#fail('invalid value', start)
            this.#position += 4
            return true
        }
        if (code === 0x66) {
            if (!this.#text.startsWith('false', this.#position)) this.#fail('invalid value', start)
            this.#position += 5
            return false
        }
        if (code === 0x2B || code === 0x2D) return this.#number(start, this.#text.charCodeAt(++this.#position), 0x2C - code, end)
        //A date or a time when the text looks like one; a number otherwise
        if (this.#code(4) === 0x2D && this.#code(7) === 0x2D) return this.#date(code, end)
        if (this.#code(2) === 0x3A) return this.#time(code, end)
        return this.#number(start, code, 0, end)
    }

    /**
     * Read a number: an integer in base 10, 16, 8 or 2, a float, `inf` or `nan`
     * @param start The position of the number, its sign included.
     * @param first The code of its first character after the sign.
     * @param sign 1 after `+`, -1 after `-`, 0 without a sign.
     * @param end The character ending the structure the value is in, if any.
     */
    #number(start: number, first: number, sign: number, end: number | undefined): number | bigint {
        let code: number = first
        //0: start, 1: integer, 2: dot, 3: fraction, 4: exponent letter, 5: exponent, 6: exponent sign; +11 after an
        //underscore (allowed in the odd states only)
        let state: number = 0
        let underscores: boolean = false
        if (code === 0x69) {
            if (!this.#text.startsWith('inf', this.#position)) this.#fail('invalid value', start)
            this.#position += 3
            return sign === -1 ? -Infinity : Infinity
        }
        if (code === 0x6E) {
            if (!this.#text.startsWith('nan', this.#position)) this.#fail('invalid value', start)
            this.#position += 3
            return NaN
        }
        if (code === 0x30) {
            if (++this.#position >= this.#text.length || this.#isEndOfValue(code = this.#code(), end)) return 0
            if (!sign) {
                if (code === 0x78) return this.#integerInBase(start, 16, end)
                if (code === 0x62) return this.#integerInBase(start, 2, end)
                if (code === 0x6F) return this.#integerInBase(start, 8, end)
            }
            if (code === 0x2E) state = 2
            else if (code === 0x65 || code === 0x45) state = 4
            else this.#fail('illegal leading zero', start)
        } else if (!isDigit(code)) {
            this.#fail('invalid value', start)
        }
        while (++this.#position < this.#text.length && (code = this.#code(), !this.#isEndOfValue(code, end))) {
            if (!state) state = 1
            if (code === 0x5F) {
                if (!(state & 1)) this.#fail('illegal underscore')
                state += 11
                underscores = true
            } else if (state === 1 && code === 0x2E) {
                state = 2
            } else if ((state === 1 || state === 3) && (code === 0x65 || code === 0x45)) {
                state = 4
            } else if (state === 4 && (code === 0x2B || code === 0x2D)) {
                state = 6
            } else if (!isDigit(code)) {
                this.#fail('illegal character in numeric literal')
            } else if (state > 9) {
                state -= 11
            } else if (!(state & 1)) {
                state++
            }
        }
        if (!state) return (first - 0x30) * (sign === -1 ? -1 : 1)
        if (!(state & 1)) this.#fail('unfinished numeric value', start)
        let digits: string = this.#text.slice(start, this.#position)
        if (underscores) digits = digits.split('_').join('')
        return state > 1 ? parseFloat(digits) : this.#integer(digits, 10, start)
    }

    /**
     * Read an integer in base 16, 8 or 2 (after its `0x`, `0o` or `0b`)
     * @param start
     * @param base
     * @param end
     */
    #integerInBase(start: number, base: 2 | 8 | 16, end: number | undefined): number | bigint {
        let code: number
        let underscore: number = 1
        while (++this.#position < this.#text.length && (code = this.#code(), !this.#isEndOfValue(code, end))) {
            if (code === 0x5F) {
                if (underscore & 1) this.#fail('illegal underscore')
                underscore = 3
            } else if (!isDigit(code, base)) {
                this.#fail('illegal character in numeric literal')
            } else if (underscore & 1) {
                underscore--
            }
        }
        if (underscore & 1) this.#fail('unfinished numeric value')
        let digits: string = this.#text.slice(start + 2, this.#position)
        if (underscore) digits = digits.split('_').join('')
        return this.#integer(digits, base, start)
    }

    /**
     * The value of an integer: a number in the safe range; beyond it a `bigint` when asked (within 64 bits), an error
     * otherwise
     * @param digits
     * @param base
     * @param start
     */
    #integer(digits: string, base: 2 | 8 | 10 | 16, start: number): number | bigint {
        const value: number = parseInt(digits, base)
        if (Number.isSafeInteger(value)) return value
        if (!this.#bigint) this.#fail('integer value cannot be represented losslessly as a number', start)
        const integer: bigint = base === 10 ? BigInt(digits) : BigInt(`${base === 2 ? '0b' : base === 8 ? '0o' : '0x'}${digits}`)
        if (integer > MAX_INT64 || integer < MIN_INT64) this.#fail('integer value out of the range of 64 bits', start)
        return integer
    }

    /**
     * Read a date, a date-time or, when the text is not one after all, a number
     * @param first
     * @param end
     */
    #date(first: number, end: number | undefined): unknown {
        const start: number = this.#position++
        if (!isDigit(first) || !isDigit(this.#text.charCodeAt(this.#position++)) || !isDigit(this.#text.charCodeAt(this.#position++)) || !isDigit(this.#text.charCodeAt(this.#position++))) {
            return this.#number(this.#position = start, first, 0, end)
        }
        this.#position += 5
        if (!isDigit(this.#text.charCodeAt(this.#position++))) this.#fail('invalid date-time: the date part is malformed', start)
        let code: number = this.#code()
        if (this.#position >= this.#text.length || ((code !== 0x20 || !isDigit(this.#code(1))) && code !== 0x54 && code !== 0x74)) return this.#dateTime(start)
        if (this.#text.charCodeAt(this.#position += 3) !== 0x3A) this.#fail('invalid date-time: the time part is malformed', start)
        if (this.#text.charCodeAt(this.#position += 3) === 0x3A) this.#position += 3
        if (this.#code() === 0x2E) {
            while (isDigit(this.#text.charCodeAt(++this.#position))) {
                //The digits of the fraction
            }
        }
        code = this.#code()
        if (code === 0x5A || code === 0x7A) this.#position++
        else if (code === 0x2B || code === 0x2D) this.#position += 6
        return this.#dateTime(start)
    }

    /**
     * Read a local time or, when the text is not one after all, a number
     * @param first
     * @param end
     */
    #time(first: number, end: number | undefined): unknown {
        const start: number = this.#position
        if (!isDigit(first) || !isDigit(this.#text.charCodeAt(++this.#position))) return this.#number(--this.#position, first, 0, end)
        if (this.#text.charCodeAt(this.#position += 4) === 0x3A) this.#position += 3
        if (this.#code() === 0x2E) {
            while (isDigit(this.#text.charCodeAt(++this.#position))) {
                //The digits of the fraction
            }
        }
        return this.#dateTime(start)
    }

    /**
     * The date or time from a position to the current one
     * @param start
     */
    #dateTime(start: number): TOMLDateTime {
        try {
            return new TOMLDateTime(this.#text.slice(start, this.#position))
        } catch (error) {
            this.#fail((error as Error).message, start)
        }
    }

    /**
     * Read an inline table: its keys may be dotted, may not redefine a value, and line breaks, comments and a trailing
     * comma are allowed (TOML 1.1)
     */
    #inlineTable(): Record<string, unknown> {
        const start: number = this.#position++
        const table: Record<string, unknown> = {}
        const closed: Set<unknown> = new Set()
        while (this.#position < this.#text.length) {
            this.#skipVoid()
            if (this.#code() === 0x7D) {
                this.#position++
                return table
            }
            let current: any = table
            let name: string = ''
            let own: boolean = false
            const keyStart: number = this.#position
            const key: string[] = this.#key()
            for (let index: number = 0; index < key.length; index++) {
                if (index) {
                    if (!own) defineOwn(current, name, {})
                    current = current[name]
                }
                name = key[index]
                own = hasOwn(current, name)
                if (own && (typeof current[name] !== 'object' || closed.has(current[name]))) this.#fail('trying to redefine an already defined value', keyStart)
            }
            if (own) this.#fail('trying to redefine an already defined value', keyStart)
            this.#skipVoid(true, true)
            const value: unknown = this.#value(0x7D)
            defineOwn(current, name, value)
            if (typeof value === 'object') closed.add(value)
            this.#skipVoid()
            const code: number = this.#text.charCodeAt(this.#position++)
            if (code === 0x7D) return table
            if (code !== 0x2C) this.#fail('expected a comma or the end of the table', this.#position - 1)
        }
        this.#fail('unfinished table', start)
    }

    /**
     * Read an array
     */
    #array(): unknown[] {
        const start: number = this.#position++
        const array: unknown[] = []
        while (this.#position < this.#text.length) {
            this.#skipVoid()
            if (this.#code() === 0x5D) {
                this.#position++
                return array
            }
            array.push(this.#value(0x5D))
            this.#skipVoid()
            const code: number = this.#text.charCodeAt(this.#position++)
            if (code === 0x5D) return array
            if (code !== 0x2C) this.#fail('expected a comma or the end of the array', this.#position - 1)
        }
        this.#fail('unfinished array', start)
    }
}

/**
 * The Temporal objects TOML writes, by the name of their class
 */
const TEMPORAL_WITH_TOML_FORM: Set<string> = new Set(['Instant', 'PlainDateTime', 'PlainDate', 'PlainTime', 'ZonedDateTime'])
const TEMPORAL_WITHOUT_TOML_FORM: Set<string> = new Set(['PlainYearMonth', 'PlainMonthDay', 'Duration'])

/**
 * The name of the Temporal class of a value (`Instant`, `PlainDate`…), when the runtime has Temporal
 * @param value
 */
function temporalType(value: object): string | undefined {
    const temporal: Record<string, unknown> | undefined = (globalThis as { Temporal?: Record<string, unknown> }).Temporal
    if (!temporal) return undefined
    for (const name of [...TEMPORAL_WITH_TOML_FORM, ...TEMPORAL_WITHOUT_TOML_FORM]) {
        const constructor: unknown = temporal[name]
        if (typeof constructor === 'function' && value instanceof constructor) return name
    }
    return undefined
}

/**
 * A primitive in its object (`new Number(1)`, `new String('a')`, `new Boolean(true)`, `Object(1n)`) as the primitive
 * @param value
 */
function unwrapBoxed(value: unknown): unknown {
    if (value === null || typeof value !== 'object') return value
    for (const valueOf of [Number.prototype.valueOf, String.prototype.valueOf, Boolean.prototype.valueOf, BigInt.prototype.valueOf] as ((this: unknown) => unknown)[]) {
        try {
            return valueOf.call(value)
        } catch {
            //Not a primitive of this type
        }
    }
    return value
}

/**
 * Whether a value is a table TOML writes: an object that is not an array, a date, a time or a function
 * @param value
 */
function isTable(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && !(value instanceof TOMLDateTime) && temporalType(value) === undefined
}

/**
 * Whether a value is left out of a table
 * @param value
 */
function isSkipped(value: unknown): boolean {
    return value === undefined || typeof value === 'symbol' || typeof value === 'function'
}

/**
 * Whether a key can be written bare
 * @param name
 */
function isBareKey(name: string): boolean {
    return /^[A-Za-z0-9_-]+$/.test(name)
}

/**
 * A string in double quotes with the escapes of TOML; a lone surrogate becomes U+FFFD
 * @param text
 */
function basicQuoted(text: string): string {
    let quoted: string = '"'
    for (let position: number = 0; position < text.length; position++) {
        const code: number = text.charCodeAt(position)
        switch (code) {
            case 0x08:
                quoted += '\\b'
                break
            case 0x09:
                quoted += '\\t'
                break
            case 0x0A:
                quoted += '\\n'
                break
            case 0x0C:
                quoted += '\\f'
                break
            case 0x0D:
                quoted += '\\r'
                break
            case 0x22:
                quoted += '\\"'
                break
            case 0x5C:
                quoted += '\\\\'
                break
            default:
                if (code <= 0x1F || code === 0x7F) {
                    quoted += `\\u00${code.toString(16).padStart(2, '0')}`
                } else if (code >= 0xD800 && code <= 0xDBFF) {
                    const next: number = text.charCodeAt(position + 1)
                    if (next >= 0xDC00 && next <= 0xDFFF) {
                        quoted += text[position] + text[position + 1]
                        position++
                    } else {
                        quoted += '\uFFFD'
                    }
                } else if (code >= 0xDC00 && code <= 0xDFFF) {
                    quoted += '\uFFFD'
                } else {
                    quoted += text[position]
                }
        }
    }
    return `${quoted}"`
}

/**
 * A key, bare when it can be
 * @param name
 */
function keySegment(name: string): string {
    return isBareKey(name) ? name : basicQuoted(name)
}

/**
 * The layout of a value in a table
 */
type Layout = 'keyval' | 'table' | 'array-of-tables' | 'skip'

/**
 * The writer of TOML documents: the keys and values of a table first, then its tables and arrays of tables
 */
class TOMLWriter {
    readonly #visiting: Set<object> = new Set()
    #text: string = ''
    #wrote: boolean = false

    /**
     * The document of a table
     * @param root
     */
    public write(root: Record<string, unknown>): string {
        this.#mark(root)
        this.#tableBody(root, [], false)
        this.#visiting.delete(root)
        return this.#text
    }

    #mark(value: object): void {
        if (this.#visiting.has(value)) throw new TypeError('Converting circular structure to TOML')
        this.#visiting.add(value)
    }

    /**
     * The layout of a value (its primitive taken out of its object)
     * @param value
     */
    #layout(value: unknown): Layout {
        if (isSkipped(value)) return 'skip'
        if (Array.isArray(value)) {
            if (value.length === 0) return 'keyval'
            for (let index: number = 0; index < value.length; index++) {
                if (!isTable(unwrapBoxed(value[index]))) return 'keyval'
            }
            return 'array-of-tables'
        }
        return isTable(value) ? 'table' : 'keyval'
    }

    /**
     * Write a header: `[a.b]` or `[[a.b]]`, after a blank line when the document has content
     * @param path
     * @param arrayOfTables
     */
    #header(path: string[], arrayOfTables: boolean): void {
        if (this.#wrote) this.#text += '\n'
        const keys: string = path.map(keySegment).join('.')
        this.#text += arrayOfTables ? `[[${keys}]]\n` : `[${keys}]\n`
        this.#wrote = true
    }

    /**
     * Write the body of a table: its keys and values, then its tables and arrays of tables
     * @param table
     * @param path
     * @param ownHeader Whether the table still needs its header (written before its first key and value, or for an
     * empty table, at the end).
     */
    #tableBody(table: Record<string, unknown>, path: string[], ownHeader: boolean): void {
        let headerPending: boolean = ownHeader
        for (const name of Object.keys(table)) {
            const value: unknown = unwrapBoxed(table[name])
            if (value === null) throw new TypeError(`TOML cannot represent null (key '${name}'); remove the key or use a sentinel value`)
            if (this.#layout(value) !== 'keyval') continue
            if (headerPending) {
                headerPending = false
                this.#header(path, false)
            }
            this.#text += `${keySegment(name)} = `
            this.#inline(value)
            this.#text += '\n'
            this.#wrote = true
        }
        for (const name of Object.keys(table)) {
            const value: unknown = unwrapBoxed(table[name])
            const layout: Layout = this.#layout(value)
            if (layout === 'table') {
                headerPending = false
                this.#mark(value as object)
                this.#tableBody(value as Record<string, unknown>, [...path, name], true)
                this.#visiting.delete(value as object)
            } else if (layout === 'array-of-tables') {
                headerPending = false
                this.#mark(value as object)
                for (const element of value as unknown[]) {
                    const item: unknown = unwrapBoxed(element)
                    if (!isTable(item)) throw new TypeError('TOML.stringify cannot serialize a value that changed during serialization')
                    this.#mark(item)
                    this.#header([...path, name], true)
                    this.#tableBody(item, [...path, name], false)
                    this.#visiting.delete(item)
                }
                this.#visiting.delete(value as object)
            }
        }
        if (headerPending) this.#header(path, false)
    }

    /**
     * Write a value after `=` or in an inline array or table
     * @param value The value, its primitive taken out of its object.
     */
    #inline(value: unknown): void {
        if (typeof value === 'boolean') {
            this.#text += value ? 'true' : 'false'
            return
        }
        if (typeof value === 'number') {
            this.#number(value)
            return
        }
        if (typeof value === 'bigint') {
            if (value > MAX_INT64 || value < MIN_INT64) throw new TypeError('TOML.stringify cannot serialize a bigint beyond 64 bits')
            this.#text += String(value)
            return
        }
        if (typeof value === 'string') {
            this.#text += basicQuoted(value)
            return
        }
        if (value instanceof TOMLDateTime) {
            this.#text += value.toString()
            return
        }
        if (value instanceof Date) {
            this.#date(value)
            return
        }
        const temporal: string | undefined = temporalType(value as object)
        if (temporal) {
            this.#temporal(value as any, temporal)
            return
        }
        if (Array.isArray(value)) {
            this.#mark(value)
            this.#text += '['
            for (let index: number = 0; index < value.length; index++) {
                if (index) this.#text += ', '
                const item: unknown = unwrapBoxed(value[index])
                if (item === null || isSkipped(item)) throw new TypeError(`TOML cannot represent ${item === null ? 'null' : item === undefined ? 'undefined' : typeof item === 'symbol' ? 'a symbol' : 'a function'} in an array`)
                this.#inline(item)
            }
            this.#text += ']'
            this.#visiting.delete(value)
            return
        }
        const table: Record<string, unknown> = value as Record<string, unknown>
        this.#mark(table)
        let first: boolean = true
        for (const name of Object.keys(table)) {
            const property: unknown = unwrapBoxed(table[name])
            if (isSkipped(property)) continue
            if (property === null) throw new TypeError(`TOML cannot represent null (key '${name}'); remove the key or use a sentinel value`)
            this.#text += first ? '{ ' : ', '
            first = false
            this.#text += `${keySegment(name)} = `
            this.#inline(property)
        }
        this.#text += first ? '{}' : ' }'
        this.#visiting.delete(table)
    }

    /**
     * Write a number: an integer as an integer, a float as a float (`-0.0`, `inf`, `nan`; an integral float beyond
     * the safe range with `.0`)
     * @param value
     */
    #number(value: number): void {
        if (Number.isNaN(value)) {
            this.#text += 'nan'
        } else if (!Number.isFinite(value)) {
            this.#text += value < 0 ? '-inf' : 'inf'
        } else if (value === 0) {
            this.#text += Object.is(value, -0) ? '-0.0' : '0'
        } else {
            this.#text += String(value)
            if (Number.isInteger(value) && Math.abs(value) > Number.MAX_SAFE_INTEGER && Math.abs(value) < 1e21) this.#text += '.0'
        }
    }

    /**
     * Write a `Date` as an offset date-time in UTC, the trailing zeros of its milliseconds left out
     * @param value
     */
    #date(value: Date): void {
        if (Number.isNaN(value.getTime())) throw new TypeError('TOML.stringify cannot serialize an invalid Date')
        const iso: string = value.toISOString()
        if (!/^\d/.test(iso)) throw new TypeError('TOML.stringify cannot serialize a Date outside years 0000-9999')
        this.#text += `${iso.slice(0, 23).replace(/\.?0+$/, '')}Z`
    }

    /**
     * Write a Temporal object as the date or time of its type
     * @param value
     * @param type
     */
    #temporal(value: any, type: string): void {
        if (!TEMPORAL_WITH_TOML_FORM.has(type)) throw new TypeError(`TOML.stringify cannot serialize Temporal.${type} (it has no TOML representation)`)
        const year: number = type === 'Instant' ? value.toZonedDateTimeISO('UTC').year : type === 'PlainTime' ? 0 : value.year
        if (year < 0 || year > 9999) throw new TypeError(`TOML.stringify cannot serialize a Temporal.${type} outside years 0000-9999`)
        switch (type) {
            case 'Instant':
                this.#text += value.toString()
                return
            case 'ZonedDateTime':
                this.#text += `${value.toPlainDateTime().toString({calendarName: 'never'})}${value.offset}`
                return
            case 'PlainTime':
                this.#text += value.toString()
                return
            default:
                this.#text += value.toString({calendarName: 'never'})
        }
    }
}

/**
 * The text of a TOML input: a string (its lone surrogates read as U+FFFD), or the bytes of UTF-8 text, which must be
 * valid UTF-8
 * @param input
 */
function textOf(input: string | ArrayBufferView | ArrayBuffer): string {
    if (typeof input === 'string') return input.replace(LONE_SURROGATE, '\uFFFD')
    const bytes: Uint8Array | undefined = input instanceof ArrayBuffer ? new Uint8Array(input) : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : undefined
    if (!bytes) return String(input)
    try {
        return new TextDecoder('utf-8', {ignoreBOM: true, fatal: true}).decode(bytes)
    } catch {
        throw new SyntaxError('TOML Parse error: Invalid UTF-8 byte sequence')
    }
}

/**
 * Whether a value holds a `TOMLDateTime` or a `bigint`, which only the writer here writes
 * @param value
 * @param seen The objects already looked at (a circular structure ends there).
 */
function holdsOwnValues(value: unknown, seen: Set<object>): boolean {
    const unwrapped: unknown = unwrapBoxed(value)
    if (typeof unwrapped === 'bigint' || unwrapped instanceof TOMLDateTime) return true
    if (unwrapped === null || typeof unwrapped !== 'object' || seen.has(unwrapped)) return false
    seen.add(unwrapped)
    if (Array.isArray(unwrapped)) {
        for (let index: number = 0; index < unwrapped.length; index++) {
            if (holdsOwnValues(unwrapped[index], seen)) return true
        }
        return false
    }
    for (const name of Object.keys(unwrapped)) {
        if (holdsOwnValues((unwrapped as Record<string, unknown>)[name], seen)) return true
    }
    return false
}

/**
 * The options of `TOML.parse`
 */
export interface TOMLParseOptions {
    /**
     * Read the integers beyond the safe range of numbers (±(2^53 − 1)) as `bigint` values, up to 64 bits; without it
     * they are refused, since a number would not hold them exactly. The other integers stay numbers.
     */
    bigint?: boolean
}

/**
 * Read and write TOML 1.1: configuration files such as `Cargo.toml`, `pyproject.toml` or `bunfig.toml`. The values
 * and the text written are the ones of `Bun.TOML` in Bun 1.5, in every runtime; dates and times are `TOMLDateTime`
 * values.
 * @example
 * ```typescript
 * import {TOML} from 'lakutata/utils'
 *
 * const config: any = TOML.parse(`
 * title = "app"
 * [server]
 * port = 8080
 * hosts = ["localhost", "127.0.0.1"]
 * `)
 * console.log(config.server.port, config.server.hosts)
 * //8080 ['localhost', '127.0.0.1']
 * console.log(TOML.stringify({title: 'app', server: {port: 8080}}))
 * //title = "app"
 * //
 * //[server]
 * //port = 8080
 * ```
 */
export class TOML {

    /**
     * Parse a TOML document into a table: tables, inline tables and arrays of tables are plain objects (a
     * `__proto__` key is an own property), integers and floats are numbers (`inf`, `-inf`, `nan`, `-0.0`), dates and
     * times are `TOMLDateTime` values. An integer beyond the safe range of numbers is refused unless `bigint` is set.
     * @param text The TOML text, or the bytes of its UTF-8 text.
     * @param options `bigint`: read the integers beyond the safe range as `bigint` values.
     * @returns The table of the document.
     * @throws {SyntaxError} When the text is not valid TOML (the message gives the line and the column), a table or a
     * value is defined twice, or a date or time does not exist.
     * @example
     * ```typescript
     * import {TOML} from 'lakutata/utils'
     *
     * console.log(TOML.parse('a = 1\nb.c = [1.5, "x", true]\n[[d]]\ne = 2\n[[d]]\ne = 3'))
     * //{a: 1, b: {c: [1.5, 'x', true]}, d: [{e: 2}, {e: 3}]}
     * console.log(TOML.parse('big = 9223372036854775807', {bigint: true}).big)
     * //9223372036854775807n
     * ```
     */
    public static parse(text: string | ArrayBufferView | ArrayBuffer, options?: TOMLParseOptions): any {
        return new TOMLReader(textOf(text), !!options?.bigint).read()
    }

    /**
     * Write a table as a TOML document: in each table its keys and values first, then its tables (`[a.b]`) and its
     * arrays of tables (`[[a.b]]`, for a non-empty array of plain objects), a blank line before each header. Keys are
     * bare when they can be and double-quoted otherwise; strings are double-quoted with escapes; numbers are written as
     * JavaScript writes them (an integral float beyond the safe range with `.0`, `-0.0`, `inf`, `nan`); a `bigint` is an
     * integer (up to 64 bits); a `TOMLDateTime` is written as `toString()` gives it, a `Date` as an offset date-time in
     * UTC, a Temporal date or time (where the runtime has Temporal) as the date or time of its type. Objects inside
     * arrays are inline tables. Properties holding `undefined`, functions or symbols are left out.
     * @param value The table: an object that is not an array, a date or a time.
     * @param replacer Not supported: only `null` or omitted.
     * @returns The TOML document; `undefined` when the value is `undefined`, a function or a symbol.
     * @throws {TypeError} When a `replacer` is given, the value is not a table, a key holds `null` (TOML has no null),
     * an array holds `null` or `undefined`, the value holds a circular reference, or a date is outside the years 0000 to
     * 9999.
     * @example
     * ```typescript
     * import {TOML, TOMLDateTime} from 'lakutata/utils'
     *
     * console.log(TOML.stringify({name: 'app', 'my key': [1, 2.5], at: new TOMLDateTime('1979-05-27'), owner: {id: 1}, items: [{a: 1}, {a: 2}]}))
     * //name = "app"
     * //"my key" = [1, 2.5]
     * //at = 1979-05-27
     * //
     * //[owner]
     * //id = 1
     * //
     * //[[items]]
     * //a = 1
     * //
     * //[[items]]
     * //a = 2
     * ```
     */
    public static stringify(value: unknown, replacer?: null): string | undefined {
        if (isSkipped(value)) return undefined
        if (replacer !== undefined && replacer !== null) throw new TypeError('TOML.stringify does not support the replacer argument')
        const unwrapped: unknown = unwrapBoxed(value)
        if (!isTable(unwrapped)) throw new TypeError('TOML.stringify expects an object at the top level (a TOML document is a table)')
        //Bun writes the same text, but a TOMLDateTime would be a table to it, and it refuses bigint values
        if (compiledBun && !holdsOwnValues(unwrapped, new Set())) {
            try {
                return compiledBun.TOML.stringify(unwrapped)
            } catch {
                //Thrown below, with the errors of the writer
            }
        }
        return new TOMLWriter().write(unwrapped)
    }
}
