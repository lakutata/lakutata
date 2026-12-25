/**
 * A text without the spaces, tabs and newlines at its ends
 * @param text
 */
function trimSpaces(text: string): string {
    let start: number = 0
    let end: number = text.length
    while (start < end && (text[start] === ' ' || text[start] === '\t' || text[start] === '\n')) start++
    while (end > start && (text[end - 1] === ' ' || text[end - 1] === '\t' || text[end - 1] === '\n')) end--
    return text.slice(start, end)
}

/**
 * Parse the content of a `.env` file into its variables, as Node.js parses it (`util.parseEnv`, `--env-file`,
 * `process.loadEnvFile`). The rules:
 * - one `NAME=value` per line; spaces around the name and the value are removed; `export NAME=value` is accepted;
 *   a value ends at the end of its line, so `NAME=` followed only by spaces is an empty value;
 * - empty lines and lines starting with `#` are skipped, and so are the lines without `=`; in a line with an empty
 *   name, the text up to the first `=` is dropped and the rest is parsed as a new line (`=A=1` sets `A`, as Node.js
 *   does);
 * - an unquoted value ends at the first `#` (a comment);
 * - a value in single quotes, double quotes or backticks may span several lines; in double quotes, `\n` becomes a
 *   newline; whatever follows the closing quote on its line is ignored; with an unclosed quote, the value is the rest
 *   of the line, including the quote;
 * - `\r` is removed everywhere, so Windows line endings work;
 * - a name given several times keeps its last value; names are returned in the order Node.js gives them (sorted by
 *   their UTF-8 bytes).
 *
 * The variables are only returned: `process.env` is not changed.
 * @param content The content of the file.
 * @returns The variables, keyed by name.
 * @throws {TypeError} When the content is not a string.
 * @example
 * ```typescript
 * import {parseEnv} from 'lakutata/utils'
 *
 * const variables: Record<string, string> = parseEnv('# The service\nPORT=8080\nexport GREETING="Hello\\nWorld" # two lines\n')
 * console.log(variables.PORT, JSON.stringify(variables.GREETING))
 * //8080 "Hello\nWorld"
 * ```
 */
export function parseEnv(content: string): Record<string, string> {
    if (typeof content !== 'string') throw new TypeError('The content of an environment file must be a string')
    const store: Map<string, string> = new Map()
    let rest: string = trimSpaces(content.replace(/\r/g, ''))
    while (rest.length) {
        //Every line starts trimmed, whichever branch consumed the previous one
        rest = trimSpaces(rest)
        if (!rest.length) break
        //Empty lines and comments
        if (rest[0] === '\n' || rest[0] === '#') {
            const newline: number = rest.indexOf('\n')
            rest = newline >= 0 ? rest.slice(newline + 1) : ''
            continue
        }
        //The first equals sign or newline: a newline first makes the line invalid
        const equalOrNewline: number = rest.search(/[=\n]/)
        if (equalOrNewline < 0) break
        if (rest[equalOrNewline] === '\n') {
            rest = rest.slice(equalOrNewline + 1)
            continue
        }
        let key: string = trimSpaces(rest.slice(0, equalOrNewline))
        rest = rest.slice(equalOrNewline + 1)
        if (!key.length) continue
        if (key.startsWith('export ')) key = trimSpaces(key.slice(7))
        //Spaces and tabs before the value, not a newline: in "KEY=   \nNEXT=value" the value of KEY is empty
        let skipped: number = 0
        while (skipped < rest.length && (rest[skipped] === ' ' || rest[skipped] === '\t')) skipped++
        rest = rest.slice(skipped)
        if (!rest.length || rest[0] === '\n') {
            store.set(key, '')
            continue
        }
        //Double quotes, closed: their newlines expanded
        if (rest[0] === '"') {
            const closing: number = rest.indexOf('"', 1)
            if (closing >= 0) {
                store.set(key, rest.slice(1, closing).replace(/\\n/g, '\n'))
                const newline: number = rest.indexOf('\n', closing + 1)
                rest = newline >= 0 ? rest.slice(newline + 1) : ''
                continue
            }
        }
        if (rest[0] === '\'' || rest[0] === '"' || rest[0] === '`') {
            const closing: number = rest.indexOf(rest[0], 1)
            if (closing < 0) {
                //Unclosed: the rest of the line, the quote included
                const newline: number = rest.indexOf('\n')
                if (newline >= 0) {
                    store.set(key, rest.slice(0, newline))
                    rest = rest.slice(newline + 1)
                    continue
                }
                store.set(key, rest)
                break
            }
            store.set(key, rest.slice(1, closing))
            const newline: number = rest.indexOf('\n', closing + 1)
            rest = newline >= 0 ? rest.slice(newline + 1) : ''
            continue
        }
        //Unquoted: the line, up to a comment
        const newline: number = rest.indexOf('\n')
        let value: string = newline >= 0 ? rest.slice(0, newline) : rest
        const hash: number = value.indexOf('#')
        if (hash >= 0) value = value.slice(0, hash)
        store.set(key, trimSpaces(value))
        rest = newline >= 0 ? rest.slice(newline + 1) : ''
    }
    const variables: Record<string, string> = {}
    for (const key of [...store.keys()].sort((a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b)))) variables[key] = store.get(key)!
    return variables
}
