import {TextDecoder} from 'node:util'

/**
 * The incremental parser of a JSON Lines text, from `JSONL.parser()`: the text pushed in chunks as it comes (strings,
 * or UTF-8 bytes), the values of the lines it completes returned at once.
 */
export interface JSONLParser {
    /**
     * Read the next chunk of the text.
     * @param chunk A string, or UTF-8 bytes (a character may be split between two chunks; the bytes which are not
     * UTF-8 are read as U+FFFD, the replacement character).
     * @returns The values of the lines this chunk ends, in their order: none while a line goes on.
     * @throws {SyntaxError} When a line it ends is not JSON (see `JSONL.parse`): the values of the lines before it
     * in the chunk are the error's `values`, the lines after it are read by the next call.
     */
    push(chunk: string | Uint8Array): unknown[]

    /**
     * End the text: read its last line, when no newline ends it.
     * @returns The value of the last line, or none (a newline ended the text, or the last line is blank).
     * @throws {SyntaxError} When the last line is not JSON (its `values` empty).
     */
    end(): unknown[]
}

/**
 * A line of white space only: blank
 */
const BLANK: RegExp = /^[ \t\r]*$/

/**
 * The lines of a JSON Lines text, read as it comes
 */
class LineParser implements JSONLParser {

    /**
     * The decoder of the bytes, which keeps the bytes of a character split between two chunks
     */
    private decoder: TextDecoder | undefined

    /**
     * The lines ended and not parsed yet, from `next`
     */
    private lines: string[] = []

    private next: number = 0

    /**
     * The line going on
     */
    private rest: string = ''

    /**
     * The number of the lines parsed
     */
    private line: number = 0

    /**
     * Whether the text started: a byte order mark before it is skipped
     */
    private started: boolean = false

    /**
     * Constructor
     * @param reviver
     */
    constructor(private readonly reviver: ((this: any, key: string, value: any) => any) | undefined) {
    }

    public push(chunk: string | Uint8Array): unknown[] {
        this.write(chunk)
        return this.collect()
    }

    public end(): unknown[] {
        this.close()
        return this.collect()
    }

    /**
     * The values of the lines ended: those read before a line which is not JSON are given to its error (its values),
     * none is lost
     */
    private collect(): unknown[] {
        const values: unknown[] = []
        try {
            for (const value of this.values()) values.push(value)
        } catch (error) {
            if (error instanceof SyntaxError) Object.assign(error, {values: values})
            throw error
        }
        return values
    }

    /**
     * Add a chunk to the text
     * @param chunk
     */
    public write(chunk: string | Uint8Array): void {
        let text: string
        if (typeof chunk === 'string') {
            text = chunk
        } else {
            //The byte order mark is kept, to be skipped as the one of a string
            this.decoder ??= new TextDecoder('utf-8', {ignoreBOM: true})
            text = this.decoder.decode(chunk, {stream: true})
        }
        if (!this.started && text) {
            this.started = true
            if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
        }
        const end: number = text.lastIndexOf('\n')
        if (end < 0) {
            this.rest += text
            return
        }
        if (this.next === this.lines.length) {
            this.lines = []
            this.next = 0
        }
        for (const line of (this.rest + text.slice(0, end)).split('\n')) this.lines.push(line)
        this.rest = text.slice(end + 1)
    }

    /**
     * End the text: its last line is ended
     */
    public close(): void {
        if (this.decoder) this.write(this.decoder.decode())
        this.lines.push(this.rest)
        this.rest = ''
    }

    /**
     * Parse the lines ended, one at a time; a line which is not JSON is read before its error is thrown
     */
    public *values(): Generator<unknown> {
        while (this.next < this.lines.length) {
            const line: string = this.lines[this.next++]
            this.line++
            if (BLANK.test(line)) continue
            let value: unknown
            try {
                value = JSON.parse(line, this.reviver)
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error
                throw Object.assign(new SyntaxError(`JSONL: invalid JSON at line ${this.line}: ${error.message}`, {cause: error}), {lineNumber: this.line})
            }
            yield value
        }
    }
}

/**
 * The chunks of a source: a web stream read by its reader (cancelled when the reading stops before its end, as its
 * own iterator does), the other sources iterated
 * @param source
 */
async function* chunksOf(source: AsyncIterable<string | Uint8Array> | ReadableStream<string | Uint8Array>): AsyncGenerator<string | Uint8Array> {
    if (typeof (source as ReadableStream).getReader !== 'function') {
        yield* source as AsyncIterable<string | Uint8Array>
        return
    }
    const reader: ReadableStreamDefaultReader<string | Uint8Array> = (source as ReadableStream<string | Uint8Array>).getReader()
    let done: boolean = false
    try {
        for (;;) {
            const result: { done: boolean, value?: string | Uint8Array } = await reader.read()
            if (result.done) break
            yield result.value!
        }
        done = true
    } finally {
        //The error of a stream which failed is the one thrown
        if (!done) await reader.cancel().catch((): void => undefined)
        reader.releaseLock()
    }
}

/**
 * Read and write JSON Lines (also called NDJSON): one JSON value per line, each line ended by a newline (`\n`, or
 * `\r\n`), the format of logs, of data exports and of streamed responses. A text is parsed at once (`parse`), in
 * chunks as it comes (`parser`), or from a stream (`read`).
 * @example
 * ```typescript
 * import {JSONL} from 'lakutata/utils'
 *
 * const text: string = JSONL.stringify([{id: 1}, {id: 2}])
 * console.log(JSON.stringify(text))
 * //"{\"id\":1}\n{\"id\":2}\n"
 * console.log(JSONL.parse(text))
 * //[{id: 1}, {id: 2}]
 * ```
 */
export class JSONL {

    /**
     * Parse a JSON Lines text: each line with `JSON.parse`. The lines are separated by `\n` (a `\r` before it is
     * white space of the line); the blank lines (empty, or of spaces and tabs) are skipped, the last line too when a
     * newline ends the text; a byte order mark at the start is skipped.
     * @param text The JSON Lines text.
     * @param reviver Passed to `JSON.parse` for each line: called for each value of the line, the innermost first.
     * @returns The values of the lines, in their order.
     * @throws {SyntaxError} When a line is not JSON: the message names its line (`JSONL: invalid JSON at line 3: …`,
     * the lines counted from 1, blank ones included), also given as the error's `lineNumber`; the error of
     * `JSON.parse` is its `cause`.
     * @example
     * ```typescript
     * import {JSONL} from 'lakutata/utils'
     *
     * console.log(JSONL.parse('{"a":1}\r\n\r\n[2]\r\n"three"'))
     * //[{a: 1}, [2], 'three']
     * ```
     */
    public static parse(text: string, reviver?: (this: any, key: string, value: any) => any): unknown[] {
        //Not Bun.JSONL.parse in the executables compiled by Bun: it gives the values before an invalid line, no error
        const parser: LineParser = new LineParser(reviver)
        parser.write(String(text))
        parser.close()
        return Array.from(parser.values())
    }

    /**
     * Write values as a JSON Lines text: each with `JSON.stringify` (which writes no newline), on a line of its own
     * ended by `\n`.
     * @param values The values, from an array or any other iterable (a generator, a `Set`…).
     * @param replacer Passed to `JSON.stringify` for each value: a function called for each value (`this` is its
     * holder) whose result is written instead, or the list of the property names to write.
     * @returns The text; `''` when there is no value.
     * @throws {TypeError} When a value has no JSON form (`undefined`, a function, a symbol, or one the replacer turns
     * into `undefined`): the message gives its index. `JSON.stringify` throws its own `TypeError` for a `bigint` and a
     * circular reference.
     * @example
     * ```typescript
     * import {JSONL} from 'lakutata/utils'
     *
     * const text: string = JSONL.stringify(new Set(['a', 'b']))
     * console.log(text === '"a"\n"b"\n')
     * //true
     * ```
     */
    public static stringify(values: Iterable<unknown>, replacer?: ((this: any, key: string, value: any) => any) | (string | number)[] | null): string {
        let text: string = ''
        let index: number = 0
        for (const value of values) {
            const line: string | undefined = JSON.stringify(value, replacer as (this: any, key: string, value: any) => any)
            if (line === undefined) throw new TypeError(`JSONL: the value at index ${index} has no JSON form`)
            text += `${line}\n`
            index++
        }
        return text
    }

    /**
     * Create an incremental parser: the chunks of a text pushed as they come (the data of a socket, of a child
     * process…), each `push` returning the values of the lines it ends, `end` the value of a last line without a
     * newline. The lines are read as by `parse`.
     * @param reviver Passed to `JSON.parse` for each line.
     * @returns The parser, for one text.
     * @example
     * ```typescript
     * import {JSONL, type JSONLParser} from 'lakutata/utils'
     *
     * const parser: JSONLParser = JSONL.parser()
     * console.log(parser.push('{"a":1}\n{"a"'))
     * //[{a: 1}]
     * console.log(parser.push(new TextEncoder().encode(':2}\n[3]')))
     * //[{a: 2}]
     * console.log(parser.end())
     * //[[3]]
     * ```
     */
    public static parser(reviver?: (this: any, key: string, value: any) => any): JSONLParser {
        return new LineParser(reviver)
    }

    /**
     * Read the values of a JSON Lines stream, as they come: each line parsed as by `parse` when it ends. A source
     * left before its end (a `break`, an invalid line) is stopped: a Node.js stream is destroyed, a web stream
     * cancelled.
     * @param source A Node.js readable stream (a file, a socket, the output of a child process), a web
     * `ReadableStream` (the body of a `fetch` response), or any async iterable of strings or UTF-8 bytes.
     * @param reviver Passed to `JSON.parse` for each line.
     * @returns The values of the lines, in their order.
     * @throws {SyntaxError} When a line is not JSON, after the values of the lines before it.
     * @example
     * ```typescript
     * import {createReadStream} from 'node:fs'
     * import {JSONL} from 'lakutata/utils'
     *
     * for await (const entry of JSONL.read(createReadStream('app.log.jsonl'))) {
     *     console.log(entry)
     * }
     * ```
     */
    public static async *read(source: AsyncIterable<string | Uint8Array> | ReadableStream<string | Uint8Array>, reviver?: (this: any, key: string, value: any) => any): AsyncIterableIterator<unknown> {
        const parser: LineParser = new LineParser(reviver)
        for await (const chunk of chunksOf(source)) {
            parser.write(chunk)
            yield* parser.values()
        }
        parser.close()
        yield* parser.values()
    }
}
