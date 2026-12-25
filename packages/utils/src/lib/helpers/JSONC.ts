import {isDigit, JSONTextParser} from './internal/JSONText.js'

/**
 * The parser of JSONC: JSON (its white space, its strings in double quotes, its numbers, `true`, `false` and `null`)
 * with comments and trailing commas
 */
class JSONCParser extends JSONTextParser {

    constructor(text: string) {
        super('JSONC', text)
    }

    protected isSpace(code: number): boolean {
        return code === 0x20 || code === 0x0A || code === 0x0D || code === 0x09
    }

    protected endsLineComment(code: number): boolean {
        return code === 0x0A || code === 0x0D
    }

    protected readName(c: string): string {
        this.read()
        if (c !== '"') throw this.invalidChar(c)
        return this.readString()
    }

    protected readPrimitive(c: string): any {
        switch (c) {
            case '"':
                this.read()
                return this.readString()
            case 't':
                return this.literal('true', true)
            case 'f':
                return this.literal('false', false)
            case 'n':
                return this.literal('null', null)
        }
        const code: number = c.charCodeAt(0)
        if (code === 0x2D || isDigit(code)) return this.readNumber()
        throw this.invalidChar(this.read())
    }

    /**
     * Read a number: a minus sign, an integer without leading zero, a fraction and an exponent, the sign and these
     * two optional
     */
    private readNumber(): number {
        const source: string = this.source
        const start: number = this.pos
        if (source.charCodeAt(this.pos) === 0x2D) this.read()
        if (source.charCodeAt(this.pos) === 0x30) {
            this.read()
        } else {
            this.readDigits()
        }
        if (source.charCodeAt(this.pos) === 0x2E) {
            this.read()
            this.readDigits()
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
     */
    private readString(): string {
        const source: string = this.source
        let value: string = ''
        let run: number = this.pos
        for (;;) {
            const code: number = source.charCodeAt(this.pos)
            if (code === 0x22 || code === 0x5C || code < 0x20 || this.pos >= source.length) {
                //The characters before, on the same line
                value += source.slice(run, this.pos)
                this.column += this.pos - run
                if (code === 0x22) {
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
            case '"':
            case '\\':
            case '/':
                return c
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
            case 'u':
                return this.hexEscape(4)
        }
        throw this.invalidChar(c)
    }
}

/**
 * Pass the values to a reviver, the innermost first, as `JSON.parse` does: the own enumerable properties of an object
 * and the elements of an array as they were before; a property is removed when the reviver returns `undefined`
 * @param holder
 * @param name
 * @param reviver
 */
function internalize(holder: any, name: string, reviver: (this: any, key: string, value: any) => any): any {
    const value: any = holder[name]
    if (value !== null && typeof value === 'object') {
        const keys: string[] = Array.isArray(value) ? Array.from({length: value.length}, (_: unknown, index: number): string => String(index)) : Object.keys(value)
        for (const key of keys) {
            const replacement: any = internalize(value, key, reviver)
            if (replacement === undefined) {
                Reflect.deleteProperty(value, key)
            } else {
                Reflect.defineProperty(value, key, {value: replacement, writable: true, enumerable: true, configurable: true})
            }
        }
    }
    return reviver.call(holder, name, value)
}

/**
 * Read JSONC (JSON with comments), the dialect of `tsconfig.json` and of the VS Code settings: JSON with `//` line
 * comments, `/*` block comments, and a trailing comma allowed after the last element of an array and the last
 * property of an object. Everything else is JSON: strings and property names in double quotes, no `Infinity`, no
 * hexadecimal numbers.
 * @example
 * ```typescript
 * import {JSONC} from 'lakutata/utils'
 *
 * const tsconfig: any = JSONC.parse(`{
 *     "compilerOptions": {
 *         //Emitted for Node.js 18
 *         "target": "ES2022",
 *         "strict": true,
 *     },
 * }`)
 * console.log(tsconfig.compilerOptions.target)
 * //ES2022
 * ```
 */
export class JSONC {

    /**
     * Parse JSONC text into a value, as `JSON.parse` parses JSON: the same JSON gives the same values, the last of
     * several properties with the same name wins, and `__proto__` is an own property.
     * @param text The JSONC text: one value, optionally surrounded by white space and comments.
     * @param reviver Called for each value, innermost first (`this` is the object or array holding it; the root's
     * holder is `{'': root}`); its return value replaces the value, and `undefined` removes the property.
     * @returns The value.
     * @throws {SyntaxError} When the text is not valid JSONC: the message names the character and its position
     * (`JSONC: invalid character 'x' at 3:7`, or `JSONC: invalid end of input at 1:12`); the position is also given as
     * the error's `lineNumber` and `columnNumber`, with lines counted from 1 and columns counted from 1 in UTF-16 code
     * units (a line break is reported as column 0 of the line it starts).
     * @example
     * ```typescript
     * import {JSONC} from 'lakutata/utils'
     *
     * console.log(JSONC.parse('[1, 2, 3,] //A trailing comma'))
     * //[1, 2, 3]
     * try {
     *     JSONC.parse("{'single': 1}")
     * } catch (error) {
     *     console.log((error as Error).message)
     *     //JSONC: invalid character '\'' at 1:2
     * }
     * ```
     */
    public static parse(text: string, reviver?: (this: any, key: string, value: any) => any): any {
        //Not Bun.JSONC.parse in the executables compiled by Bun: it takes strings in single quotes
        //A leading BOM is skipped, as TypeScript skips it in a tsconfig.json
        const source: string = String(text)
        const value: any = new JSONCParser(source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source).parse()
        return typeof reviver === 'function' ? internalize({'': value}, '', reviver) : value
    }
}
