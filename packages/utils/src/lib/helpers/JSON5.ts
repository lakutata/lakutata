import {compiledBun} from './internal/BunNative.js'

/**
 * Derived from lib/parse.js and lib/stringify.js of json5 2.2.3 (MIT, see THIRD_PARTY_NOTICES.md): its grammar, its
 * choice of quotes and its error messages, rewritten as a parser with its own stack
 */
import {
    isDigit,
    isHexDigit,
    isIdentifierPart,
    isIdentifierStart,
    isSpaceSeparator,
    JSONTextParser
} from './internal/JSONText.js'

/**
 * The parser of JSON5: its white space, its comments, its identifiers as property names (with their `\u` escapes),
 * its strings in single or double quotes (all the escapes of ECMAScript, the line continuations), its numbers (a sign,
 * hexadecimal, a leading or trailing decimal point, `Infinity`, `NaN`)
 */
class JSON5Parser extends JSONTextParser {

    constructor(text: string) {
        super('JSON5', text)
    }

    protected isSpace(code: number): boolean {
        switch (code) {
            case 0x09:
            case 0x0A:
            case 0x0B:
            case 0x0C:
            case 0x0D:
            case 0x20:
            case 0xA0:
            case 0x2028:
            case 0x2029:
            case 0xFEFF:
                return true
        }
        return isSpaceSeparator(code)
    }

    protected endsLineComment(code: number): boolean {
        return code === 0x0A || code === 0x0D || code === 0x2028 || code === 0x2029
    }

    protected readName(c: string): string {
        if (c === '"' || c === "'") {
            this.read()
            return this.readString(c)
        }
        let name: string
        if (c === '\\') {
            this.read()
            name = this.identifierEscape(isIdentifierStart)
        } else if (isIdentifierStart(c.codePointAt(0)!)) {
            name = this.read()!
        } else {
            throw this.invalidChar(this.read())
        }
        for (;;) {
            const next: string | undefined = this.peek()
            if (next === '\\') {
                this.read()
                name += this.identifierEscape(isIdentifierPart)
            } else if (next !== undefined && isIdentifierPart(next.codePointAt(0)!)) {
                name += this.read()
            } else {
                return name
            }
        }
    }

    protected readPrimitive(c: string): any {
        switch (c) {
            case 'n':
                return this.literal('null', null)
            case 't':
                return this.literal('true', true)
            case 'f':
                return this.literal('false', false)
            case 'I':
                return this.literal('Infinity', Infinity)
            case 'N':
                return this.literal('NaN', NaN)
            case '"':
            case "'":
                this.read()
                return this.readString(c)
            case '-':
            case '+': {
                this.read()
                const sign: number = c === '-' ? -1 : 1
                switch (this.peek()) {
                    case 'I':
                        return sign * this.literal('Infinity', Infinity)
                    case 'N':
                        return this.literal('NaN', NaN)
                }
                const code: number = this.source.charCodeAt(this.pos)
                if (code === 0x2E || isDigit(code)) return sign * this.readNumber()
                throw this.invalidChar(this.read())
            }
        }
        const code: number = c.charCodeAt(0)
        if (code === 0x2E || isDigit(code)) return this.readNumber()
        throw this.invalidChar(this.read())
    }

    /**
     * Read a number without its sign, starting at its first digit or at its decimal point
     */
    private readNumber(): number {
        const source: string = this.source
        const start: number = this.pos
        const first: number = source.charCodeAt(this.pos)
        this.read()
        if (first === 0x30 && (source.charCodeAt(this.pos) | 0x20) === 0x78) {
            this.read()
            if (!isHexDigit(source.charCodeAt(this.pos))) throw this.invalidChar(this.read())
            while (isHexDigit(source.charCodeAt(this.pos))) this.read()
            //Through a BigInt above 2^52: JavaScriptCore (Bun) rounds Number('0x…') of more digits inexactly
            const digits: string = source.slice(start + 2, this.pos)
            return digits.length > 13 ? Number(BigInt(`0x${digits}`)) : Number(`0x${digits}`)
        }
        if (first === 0x2E) {
            this.readDigits()
        } else {
            //No digit after a leading zero: the next one is an invalid character after the number
            if (first !== 0x30) this.skipDigits()
            if (source.charCodeAt(this.pos) === 0x2E) {
                this.read()
                this.skipDigits()
            }
        }
        if ((source.charCodeAt(this.pos) | 0x20) === 0x65) {
            this.read()
            const sign: number = source.charCodeAt(this.pos)
            if (sign === 0x2B || sign === 0x2D) this.read()
            this.readDigits()
        }
        return Number(source.slice(start, this.pos))
    }

    /**
     * Read a string, after its opening quote
     * @param quote
     */
    private readString(quote: string): string {
        const source: string = this.source
        const quoteCode: number = quote.charCodeAt(0)
        let value: string = ''
        let run: number = this.pos
        for (;;) {
            const code: number = source.charCodeAt(this.pos)
            if (code === quoteCode || code === 0x5C || code === 0x0A || code === 0x0D || this.pos >= source.length) {
                //The characters before, on the same line
                value += source.slice(run, this.pos)
                this.column += this.pos - run
                if (code === quoteCode) {
                    this.read()
                    return value
                }
                if (code !== 0x5C) throw this.invalidChar(this.read())
                this.read()
                value += this.escape()
                run = this.pos
            } else {
                this.pos++
            }
        }
    }

    /**
     * Read an escape of a string, after its backslash
     */
    private escape(): string {
        const c: string | undefined = this.read()
        switch (c) {
            case 'b':
                return '\b'
            case 'f':
                return '\f'
            case 'n':
                return '\n'
            case 'r':
                return '\r'
            case 't':
                return '\t'
            case 'v':
                return '\v'
            case '0':
                if (isDigit(this.source.charCodeAt(this.pos))) throw this.invalidChar(this.read())
                return '\0'
            case 'x':
                return this.hexEscape(2)
            case 'u':
                return this.hexEscape(4)
            case '\n':
                return ''
            case '\r':
                if (this.peek() === '\n') this.read()
                return ''
            case '1':
            case '2':
            case '3':
            case '4':
            case '5':
            case '6':
            case '7':
            case '8':
            case '9':
            case undefined:
                throw this.invalidChar(c)
        }
        //The line and paragraph separators continue the line, any other character stands for itself
        const code: number = c.charCodeAt(0)
        return code === 0x2028 || code === 0x2029 ? '' : c
    }

    /**
     * Read a `\u` escape of an identifier, after its backslash
     * @param accepts Whether the character may be at the place of the escape
     */
    private identifierEscape(accepts: (codePoint: number) => boolean): string {
        if (this.peek() !== 'u') throw this.invalidChar(this.read())
        this.read()
        const c: string = this.hexEscape(4)
        if (accepts(c.charCodeAt(0))) return c
        //The column of the escape's "u"
        this.column -= 5
        throw this.syntaxError(`JSON5: invalid identifier character at ${this.line}:${this.column}`)
    }
}

/**
 * Pass the values to a reviver, the innermost first, as json5 does: the properties of an object listed by `for…in`,
 * the elements of an array up to its current length; a property is removed when the reviver returns `undefined`
 * @param holder
 * @param name
 * @param reviver
 */
function internalize(holder: any, name: string, reviver: (this: any, key: string, value: any) => any): any {
    const value: any = holder[name]
    if (value !== null && typeof value === 'object') {
        if (Array.isArray(value)) {
            for (let index: number = 0; index < value.length; index++) revive(value, String(index), reviver)
        } else {
            for (const key in value) revive(value, key, reviver)
        }
    }
    return reviver.call(holder, name, value)
}

/**
 * Replace a property by what the reviver returns for it
 * @param holder
 * @param key
 * @param reviver
 */
function revive(holder: any, key: string, reviver: (this: any, key: string, value: any) => any): void {
    const replacement: any = internalize(holder, key, reviver)
    if (replacement === undefined) {
        Reflect.deleteProperty(holder, key)
    } else {
        Object.defineProperty(holder, key, {value: replacement, writable: true, enumerable: true, configurable: true})
    }
}

/**
 * The writer of a JSON5 text, as json5 2.2.3 writes it
 */
class JSON5Writer {

    private readonly stack: object[] = []

    private readonly replacer: ((this: any, key: string, value: any) => any) | undefined

    private readonly propertyList: string[] | undefined

    private readonly gap: string = ''

    private readonly quote: string | undefined

    private indent: string = ''

    /**
     * Constructor
     * @param replacer
     * @param space
     * @param quote
     */
    constructor(replacer: unknown, space: unknown, quote: string | undefined) {
        if (typeof replacer === 'function') {
            this.replacer = replacer as (this: any, key: string, value: any) => any
        } else if (Array.isArray(replacer)) {
            const propertyList: string[] = []
            for (const item of replacer as unknown[]) {
                const name: string | undefined = typeof item === 'string' ? item : (typeof item === 'number' || item instanceof String || item instanceof Number) ? String(item) : undefined
                if (name !== undefined && !propertyList.includes(name)) propertyList.push(name)
            }
            this.propertyList = propertyList
        }
        if (space instanceof Number) {
            space = Number(space)
        } else if (space instanceof String) {
            space = String(space)
        }
        if (typeof space === 'number') {
            if (space > 0) this.gap = ' '.repeat(Math.min(10, Math.floor(space)))
        } else if (typeof space === 'string') {
            this.gap = space.slice(0, 10)
        }
        this.quote = quote
    }

    /**
     * Write a value
     * @param value
     */
    public write(value: any): string | undefined {
        return this.property('', {'': value})
    }

    /**
     * Write a property of an object or an element of an array
     * @param key
     * @param holder
     */
    private property(key: string, holder: any): string | undefined {
        let value: any = holder[key]
        if (value !== null && value !== undefined) {
            if (typeof value.toJSON5 === 'function') {
                value = value.toJSON5(key)
            } else if (typeof value.toJSON === 'function') {
                value = value.toJSON(key)
            }
        }
        if (this.replacer) value = this.replacer.call(holder, key, value)
        if (value instanceof Number) {
            value = Number(value)
        } else if (value instanceof String) {
            value = String(value)
        } else if (value instanceof Boolean) {
            value = value.valueOf()
        }
        switch (value) {
            case null:
                return 'null'
            case true:
                return 'true'
            case false:
                return 'false'
        }
        if (typeof value === 'string') return this.string(value)
        if (typeof value === 'number') return String(value)
        if (typeof value === 'object') return Array.isArray(value) ? this.array(value) : this.object(value)
        return undefined
    }

    /**
     * Write a string, in the quotes given or in the ones it holds fewer of (single when as many)
     * @param value
     */
    private string(value: string): string {
        let singles: number = 0
        let doubles: number = 0
        let product: string = ''
        for (let index: number = 0; index < value.length; index++) {
            const code: number = value.charCodeAt(index)
            switch (code) {
                case 0x27:
                    singles++
                    break
                case 0x22:
                    doubles++
                    break
                case 0x5C:
                    product += '\\\\'
                    continue
                case 0x08:
                    product += '\\b'
                    continue
                case 0x0C:
                    product += '\\f'
                    continue
                case 0x0A:
                    product += '\\n'
                    continue
                case 0x0D:
                    product += '\\r'
                    continue
                case 0x09:
                    product += '\\t'
                    continue
                case 0x0B:
                    product += '\\v'
                    continue
                case 0x00:
                    //Not \0 before a digit, which would make an octal escape
                    product += isDigit(value.charCodeAt(index + 1)) ? '\\x00' : '\\0'
                    continue
                case 0x2028:
                case 0x2029:
                    product += `\\u${code.toString(16)}`
                    continue
                default:
                    if (code < 0x20) {
                        product += `\\x${code.toString(16).padStart(2, '0')}`
                        continue
                    }
            }
            product += value[index]
        }
        const quote: string = this.quote || (singles <= doubles ? "'" : '"')
        return quote + product.replaceAll(quote, `\\${quote}`) + quote
    }

    /**
     * Write a property name: unquoted when it is an identifier (each code unit after the first code point read as the
     * start of a code point, as json5 does: a name with a character out of the BMP after its first is quoted)
     * @param key
     */
    private key(key: string): string {
        if (!key.length) return this.string(key)
        const first: number = key.codePointAt(0)!
        if (!isIdentifierStart(first)) return this.string(key)
        for (let index: number = first > 0xFFFF ? 2 : 1; index < key.length; index++) {
            if (!isIdentifierPart(key.codePointAt(index)!)) return this.string(key)
        }
        return key
    }

    /**
     * Write an object: its own enumerable properties, or the ones of the replacer's list
     * @param value
     */
    private object(value: object): string {
        if (this.stack.includes(value)) throw new TypeError('Converting circular structure to JSON5')
        this.stack.push(value)
        const stepback: string = this.indent
        this.indent += this.gap
        const members: string[] = []
        for (const key of this.propertyList ?? Object.keys(value)) {
            const property: string | undefined = this.property(key, value)
            if (property !== undefined) members.push(`${this.key(key)}:${this.gap ? ' ' : ''}${property}`)
        }
        let text: string
        if (!members.length) {
            text = '{}'
        } else if (!this.gap) {
            text = `{${members.join(',')}}`
        } else {
            text = `{\n${this.indent}${members.join(`,\n${this.indent}`)},\n${stepback}}`
        }
        this.stack.pop()
        this.indent = stepback
        return text
    }

    /**
     * Write an array, `null` for the elements without a JSON5 form
     * @param value
     */
    private array(value: any[]): string {
        if (this.stack.includes(value)) throw new TypeError('Converting circular structure to JSON5')
        this.stack.push(value)
        const stepback: string = this.indent
        this.indent += this.gap
        const elements: string[] = []
        for (let index: number = 0; index < value.length; index++) elements.push(this.property(String(index), value) ?? 'null')
        let text: string
        if (!elements.length) {
            text = '[]'
        } else if (!this.gap) {
            text = `[${elements.join(',')}]`
        } else {
            text = `[\n${this.indent}${elements.join(`,\n${this.indent}`)},\n${stepback}]`
        }
        this.stack.pop()
        this.indent = stepback
        return text
    }
}

/**
 * Read and write JSON5 (the JSON5 1.0.0 specification), JSON for hand-written configuration files: comments,
 * unquoted property names, strings in single quotes, trailing commas, hexadecimal numbers, `Infinity` and `NaN`. Its
 * static methods work like `JSON.parse` and `JSON.stringify`, and like json5 2.2.3, the reference implementation: the
 * same values, the same text and the same error messages.
 * @example
 * ```typescript
 * import {JSON5} from 'lakutata/utils'
 *
 * const config: any = JSON5.parse(`{
 *     //The port of the server
 *     port: 0x1F90,
 *     hosts: ['localhost', '127.0.0.1',],
 * }`)
 * console.log(config.port, config.hosts)
 * //8080 ['localhost', '127.0.0.1']
 * console.log(JSON5.stringify({name: "it's", ratio: .5, max: Infinity}))
 * //{name:"it's",ratio:0.5,max:Infinity}
 * ```
 */
export class JSON5 {

    /**
     * Parse JSON5 text into a value, as `JSON.parse` parses JSON. The properties are own properties of the objects
     * created, including a `__proto__` key; of several properties with the same name, the last wins.
     * @param text The JSON5 text: one value, optionally surrounded by white space and comments.
     * @param reviver Called for each value, innermost first (`this` is the object or array holding it; the root's
     * holder is `{'': root}`); its return value replaces the value, and `undefined` removes the property.
     * @returns The value.
     * @throws {SyntaxError} When the text is not valid JSON5: the message names the character and its position
     * (`JSON5: invalid character 'x' at 3:7`, or `JSON5: invalid end of input at 1:12`); the position is also given as
     * the error's `lineNumber` and `columnNumber`, with lines counted from 1 and columns counted from 1 in UTF-16 code
     * units (a line break is reported as column 0 of the line it starts).
     * @example
     * ```typescript
     * import {JSON5} from 'lakutata/utils'
     *
     * console.log(JSON5.parse("{a: +1, b: .5, c: 'x', d: [1, 2,],}"))
     * //{a: 1, b: 0.5, c: 'x', d: [1, 2]}
     * //A reviver, as for JSON.parse
     * console.log(JSON5.parse('{at: "1970-01-01T00:00:00.000Z"}', (key: string, value: any): any => key === 'at' ? new Date(value) : value))
     * //{at: 1970-01-01T00:00:00.000Z}
     * ```
     */
    public static parse(text: string, reviver?: (this: any, key: string, value: any) => any): any {
        const source: string = String(text)
        //Bun gives U+FFFD for a lone surrogate (isWellFormed(), which Bun has); the errors are the ones of the implementation in JavaScript
        //node-compat: String.prototype.isWellFormed (in the executables compiled by Bun only)
        if (compiledBun && typeof reviver !== 'function' && (source as unknown as { isWellFormed(): boolean }).isWellFormed()) {
            try {
                return compiledBun.JSON5.parse(source)
            } catch {
                //Thrown below
            }
        }
        const value: any = new JSON5Parser(source).parse()
        return typeof reviver === 'function' ? internalize({'': value}, '', reviver) : value
    }

    /**
     * Write a value as JSON5 text, as `JSON.stringify` writes JSON: property names are unquoted when they are
     * identifiers, strings are in single quotes unless they contain more single quotes than double quotes, `Infinity`,
     * `NaN` and `-Infinity` are written as they are (`-0` as `0`), and the last member is followed by a trailing comma
     * when the output is indented. `toJSON5()` is called on a value that has it, otherwise `toJSON()`. Functions,
     * symbols, `bigint` values and `undefined` have no JSON5 form: properties holding them are left out, and in an
     * array they become `null`.
     * @param value The value to write.
     * @param replacer A function called for each value (`this` is its holder) whose result is written instead, or the
     * list of property names to write (strings and numbers); `null` or omitted writes all properties.
     * @param space The indentation: a number of spaces (up to 10), or a string (its first 10 characters); when it is
     * omitted, 0 or `''`, the text is written on one line.
     * @param options `quote`: the quote character for all strings and quoted property names, `'"'` or `"'"`.
     * @returns The JSON5 text; `undefined` when the value itself has no JSON5 form.
     * @throws {TypeError} When the value holds a circular reference.
     * @example
     * ```typescript
     * import {JSON5} from 'lakutata/utils'
     *
     * console.log(JSON5.stringify({'a b': 1, c: [NaN, -Infinity]}, null, 2))
     * //{
     * //  'a b': 1,
     * //  c: [
     * //    NaN,
     * //    -Infinity,
     * //  ],
     * //}
     * console.log(JSON5.stringify({s: 'x'}, null, 0, {quote: '"'}))
     * //{s:"x"}
     * ```
     */
    public static stringify(value: any, replacer?: ((this: any, key: string, value: any) => any) | (string | number)[] | null, space?: string | number, options?: { quote?: '"' | "'" }): string {
        return new JSON5Writer(replacer, space, options?.quote).write(value) as string
    }
}
