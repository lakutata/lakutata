import {Composer} from '../../vendor/yaml/compose/composer.js'
import {Parser} from '../../vendor/yaml/parse/parser.js'
import {isAlias, isMap, isScalar, isSeq} from '../../vendor/yaml/nodes/identity.js'
import {compiledBun} from './internal/BunNative.js'

/**
 * YAML 1.2 read with the core schema and written back, with the values, the merges, the aliases and the text of
 * `Bun.YAML` (Bun 1.5): the syntax is read by yaml 2.9.1 (ISC, see THIRD_PARTY_NOTICES.md, in src/vendor/yaml as it is
 * published), its nodes are made into values here, and the writer follows src/runtime/api/YAMLObject.rs of Bun (MIT)
 */

/**
 * The most nodes the aliases of a text may reach, counted once per path: a text expanding into more (an
 * exponential chain of aliases) is refused, as Bun refuses it
 */
const MAX_ALIAS_EXPANSION: number = 16 * 1024 * 1024

/**
 * The most properties the merge keys of a text may copy
 */
const MAX_MERGED_PROPERTIES: number = 1024 * 1024

/**
 * The tags of the scalars, by what they change: a specific tag of the core schema keeps the value only when the
 * plain scalar resolves to its type; `!`, `!!str` and any other tag make it a string
 */
const enum ScalarTag {
    None,
    NonSpecific,
    Str,
    Bool,
    Int,
    Float,
    Null,
    Unknown
}

/**
 * A key and a value of a mapping, as written (the key not yet made a property name)
 */
interface MappingEntry {
    key: unknown
    value: unknown
}

/**
 * The entries of a mapping, with the index the merge keys look keys up in
 */
class MappingEntries {
    public readonly list: MappingEntry[] = []
    readonly #index: Map<unknown, true> = new Map()
    #indexed: number = 0

    /**
     * The index key of a key: the same for keys a merge takes as equal (the same null, boolean, number or string, the
     * same sequence or mapping); `undefined` for NaN, which equals no key
     * @param key
     */
    static #indexKey(key: unknown): unknown {
        if (key === null) return 'z'
        switch (typeof key) {
            case 'boolean':
                return key ? 'b1' : 'b0'
            case 'number':
                return Number.isNaN(key) ? undefined : `n${key === 0 ? 0 : key}`
            case 'string':
                return `s${key}`
            default:
                return key
        }
    }

    /**
     * Add the entries of a merged mapping the mapping does not have yet, the last first
     * @param entries The entries of the merged mapping.
     * @param budget The properties merges may still copy, decreased.
     */
    public merge(entries: MappingEntry[], budget: { left: number }): void {
        for (; this.#indexed < this.list.length; this.#indexed++) {
            const key: unknown = MappingEntries.#indexKey(this.list[this.#indexed].key)
            if (key !== undefined) this.#index.set(key, true)
        }
        for (let position: number = entries.length - 1; position >= 0; position--) {
            const entry: MappingEntry = entries[position]
            const key: unknown = MappingEntries.#indexKey(entry.key)
            if (key !== undefined && this.#index.has(key)) continue
            if (--budget.left < 0) throw new SyntaxError('YAML Parse error: Excessive merging')
            this.list.push(entry)
            if (key !== undefined) this.#index.set(key, true)
            this.#indexed = this.list.length
        }
    }
}

/**
 * The tag of a scalar, from the tag yaml resolved: `!!name` and `!name` are looked up by their name, as Bun does
 * @param tag
 */
function scalarTag(tag: string | undefined): ScalarTag {
    if (tag === undefined) return ScalarTag.None
    if (tag === '!') return ScalarTag.NonSpecific
    const name: string | undefined = tag.startsWith('tag:yaml.org,2002:') ? tag.slice(18) : tag.startsWith('!') ? tag.slice(1) : undefined
    switch (name) {
        case 'str':
            return ScalarTag.Str
        case 'bool':
            return ScalarTag.Bool
        case 'int':
            return ScalarTag.Int
        case 'float':
            return ScalarTag.Float
        case 'null':
            return ScalarTag.Null
        default:
            return ScalarTag.Unknown
    }
}

const DECIMAL_INTEGER: RegExp = /^[-+]?[0-9]+$/
const HEXADECIMAL: RegExp = /^[-+]?0x[0-9a-fA-F]+$/
const OCTAL: RegExp = /^[-+]?0o[0-7]+$/
const FLOAT: RegExp = /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/
const INFINITY: RegExp = /^[-+]?\.(?:inf|Inf|INF)$/
const NOT_A_NUMBER: RegExp = /^\.(?:nan|NaN|NAN)$/

/**
 * The largest unsigned integer of 64 bits: a hexadecimal or octal integer above it stays a string
 */
const MAX_UINT64: bigint = 0xFFFFFFFFFFFFFFFFn

/**
 * A UTF-16 code unit of a surrogate pair without its other half
 */
const LONE_SURROGATE: RegExp = /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g

/**
 * The value of a plain scalar by the core schema of YAML 1.2: null, a boolean, a number, or the text itself
 * @param text
 */
function resolvePlain(text: string): unknown {
    switch (text) {
        case 'null':
        case 'Null':
        case 'NULL':
        case '~':
            return null
        case 'true':
        case 'True':
        case 'TRUE':
            return true
        case 'false':
        case 'False':
        case 'FALSE':
            return false
    }
    if (DECIMAL_INTEGER.test(text) || FLOAT.test(text)) return Number(text)
    if (HEXADECIMAL.test(text) || OCTAL.test(text)) {
        const negative: boolean = text.startsWith('-')
        const integer: bigint = BigInt(text[0] === '-' || text[0] === '+' ? text.slice(1) : text)
        if (integer > MAX_UINT64) return text
        return negative ? -Number(integer) : Number(integer)
    }
    if (INFINITY.test(text)) return text.startsWith('-') ? -Infinity : Infinity
    if (NOT_A_NUMBER.test(text)) return NaN
    return text
}

/**
 * The tokens of the parser, checked for what yaml lets pass and YAML 1.2 forbids: two `%YAML` directives for a
 * document, and directives not followed by a document (its `---`)
 * @param tokens
 */
function* checkDirectives(tokens: Generator<any>): Generator<any> {
    let directives: number = 0
    let versions: number = 0
    for (const token of tokens) {
        switch (token.type) {
            case 'directive':
                directives++
                if (/^%YAML(?:[ \t]|$)/.test(token.source) && ++versions > 1) throw new SyntaxError('YAML Parse error: Multiple YAML directives')
                break
            case 'document':
                directives = 0
                versions = 0
                break
            case 'doc-end':
                if (directives) throw new SyntaxError('YAML Parse error: Directives without a document')
                break
        }
        yield token
    }
    if (directives) throw new SyntaxError('YAML Parse error: Directives without a document')
}

/**
 * Whether a node is an empty node: nothing written, no tag and no anchor
 * @param node
 */
function isEmptyNode(node: any): boolean {
    return node === null || node === undefined || (isScalar(node) && node.type === 'PLAIN' && node.value === '' && !node.tag && !node.anchor)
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
 * The values of the documents of a YAML text, made from the nodes yaml reads
 */
class YAMLReader {
    readonly #anchors: Map<string, unknown> = new Map()
    readonly #entries: WeakMap<object, MappingEntries> = new WeakMap()
    readonly #open: Set<object> = new Set()
    readonly #sizes: WeakMap<object, number> = new WeakMap()
    readonly #pending: [Record<string, unknown>, unknown, unknown][] = []
    readonly #deferring: WeakSet<object> = new WeakSet()
    readonly #mergeBudget: { left: number } = {left: MAX_MERGED_PROPERTIES}
    #aliasBudget: number = MAX_ALIAS_EXPANSION
    #cyclic: boolean = false

    /**
     * The values of the documents of a text
     * @param text
     */
    public read(text: string): unknown[] {
        const composer: Composer = new Composer({
            schema: 'failsafe',
            resolveKnownTags: false,
            uniqueKeys: false,
            merge: false,
            strict: true,
            logLevel: 'silent'
        })
        //A lone surrogate of the text is read as U+FFFD, as the UTF-8 of the text has it
        const documents: any[] = Array.from(composer.compose(checkDirectives(new Parser().parse(text.replace(LONE_SURROGATE, '\uFFFD')))))
        const errors: any[] = [...composer.streamInfo().errors, ...documents.flatMap((document: any): any[] => document.errors)]
        if (errors.length) throw new SyntaxError(`YAML Parse error: ${errors[0].message}`)
        const values: unknown[] = []
        for (const document of documents) {
            //A document end marker after another, only comments between them, ends no document
            if (!document.directives?.docStart && isEmptyNode(document.contents)) continue
            this.#anchors.clear()
            values.push(document.contents === null || document.contents === undefined ? null : this.#node(document.contents))
        }
        //The keys that are sequences or mappings, and the keys after them, once the values are complete
        for (const [object, key, value] of this.#pending) defineOwn(object, String(key), value)
        return values
    }

    /**
     * Charge the aliases' budget with the nodes a value reaches
     * @param count
     */
    #spend(count: number): void {
        this.#aliasBudget -= count
        if (this.#aliasBudget < 0) throw new SyntaxError('YAML Parse error: Excessive aliasing')
    }

    /**
     * The number of nodes a complete value reaches (keys, values and items, once per path)
     * @param value
     */
    #size(value: unknown): number {
        if (value === null || typeof value !== 'object') return 1
        let size: number | undefined = this.#sizes.get(value)
        if (size !== undefined) return size
        size = 1
        const entries: MappingEntries | undefined = this.#entries.get(value)
        if (entries) {
            for (const entry of entries.list) size += this.#size(entry.key) + this.#size(entry.value)
        } else {
            for (const item of value as unknown[]) size += this.#size(item)
        }
        this.#sizes.set(value, size)
        return size
    }

    /**
     * Charge an alias: every node its target reaches, an edge back to a collection on the path counted once when
     * the text has a cyclic alias
     * @param target
     */
    #charge(target: unknown): void {
        if (!this.#cyclic) return this.#spend(this.#size(target))
        const path: Set<object> = new Set()
        const stack: [unknown, boolean][] = [[target, true]]
        while (stack.length) {
            const [node, enter] = stack.pop()!
            if (!enter) {
                path.delete(node as object)
                continue
            }
            this.#spend(1)
            if (node === null || typeof node !== 'object') continue
            if (path.has(node)) continue
            path.add(node)
            stack.push([node, false])
            const entries: MappingEntries | undefined = this.#entries.get(node)
            if (entries) {
                for (const entry of entries.list) stack.push([entry.key, true], [entry.value, true])
            } else {
                for (const item of node as unknown[]) stack.push([item, true])
            }
        }
    }

    /**
     * The value of a node
     * @param node
     */
    #node(node: any): unknown {
        if (isAlias(node)) {
            if (!this.#anchors.has(node.source)) throw new SyntaxError('YAML Parse error: Unresolved alias')
            const target: unknown = this.#anchors.get(node.source)
            if (target !== null && typeof target === 'object' && this.#open.has(target)) this.#cyclic = true
            this.#charge(target)
            return target
        }
        if (isScalar(node)) {
            const value: unknown = this.#scalar(node)
            if (node.anchor) this.#anchors.set(node.anchor, value)
            return value
        }
        if (isSeq(node)) {
            const sequence: unknown[] = []
            if (node.anchor) this.#anchors.set(node.anchor, sequence)
            this.#open.add(sequence)
            for (const item of node.items as any[]) sequence.push(item === null || item === undefined ? null : this.#node(item))
            this.#open.delete(sequence)
            return sequence
        }
        if (isMap(node)) return this.#mapping(node)
        throw new SyntaxError('YAML Parse error: Unexpected node')
    }

    /**
     * The value of a scalar: a plain scalar resolves by the core schema, unless its tag says otherwise; the others are
     * strings
     * @param node
     */
    #scalar(node: any): unknown {
        const text: string = String(node.value)
        const tag: ScalarTag = scalarTag(node.tag)
        if (node.type === 'QUOTE_DOUBLE') {
            //The text has no lone surrogate (see read()): one is an escape of half a pair
            LONE_SURROGATE.lastIndex = 0
            if (LONE_SURROGATE.test(text)) throw new SyntaxError('YAML Parse error: Unexpected character')
        }
        if (node.type !== 'PLAIN') return text
        //An empty node: a string for `!` and `!!str`, null otherwise
        if (text === '') return tag === ScalarTag.NonSpecific || tag === ScalarTag.Str ? '' : null
        const value: unknown = resolvePlain(text)
        switch (tag) {
            case ScalarTag.None:
                return value
            case ScalarTag.Bool:
                return typeof value === 'boolean' ? value : text
            case ScalarTag.Int:
            case ScalarTag.Float:
                return typeof value === 'number' ? value : text
            case ScalarTag.Null:
                return value === null ? null : text
            default:
                return text
        }
    }

    /**
     * The value of a mapping: its entries, `<<` merging the mappings it names, then its properties
     * @param node
     */
    #mapping(node: any): Record<string, unknown> {
        const mapping: Record<string, unknown> = {}
        const entries: MappingEntries = new MappingEntries()
        this.#entries.set(mapping, entries)
        if (node.anchor) this.#anchors.set(node.anchor, mapping)
        this.#open.add(mapping)
        for (const pair of node.items as any[]) {
            const key: unknown = pair.key === null || pair.key === undefined ? null : this.#node(pair.key)
            const value: unknown = pair.value === null || pair.value === undefined ? null : this.#node(pair.value)
            this.#append(entries, key, value)
        }
        this.#open.delete(mapping)
        for (const {key, value} of entries.list) {
            if (this.#deferring.has(mapping) || (key !== null && typeof key === 'object')) {
                this.#deferring.add(mapping)
                this.#pending.push([mapping, key, value])
            } else {
                defineOwn(mapping, String(key), value)
            }
        }
        return mapping
    }

    /**
     * Refuse to merge a collection still being read (reachable through a cyclic alias only)
     * @param value
     */
    #refuseOpen(value: unknown): void {
        if (this.#cyclic && value !== null && typeof value === 'object' && this.#open.has(value)) throw new SyntaxError('YAML Parse error: Cyclic merge')
    }

    /**
     * Add an entry to a mapping, a `<<` key with a mapping or a sequence of mappings merging them instead
     * @param entries
     * @param key
     * @param value
     */
    #append(entries: MappingEntries, key: unknown, value: unknown): void {
        if (key === '<<') {
            this.#refuseOpen(value)
            const merged: MappingEntries | undefined = value !== null && typeof value === 'object' ? this.#entries.get(value) : undefined
            if (merged) return entries.merge(merged.list, this.#mergeBudget)
            if (Array.isArray(value)) {
                for (const item of value) {
                    const itemEntries: MappingEntries | undefined = item !== null && typeof item === 'object' ? this.#entries.get(item) : undefined
                    if (!itemEntries) continue
                    this.#refuseOpen(item)
                    entries.merge(itemEntries.list, this.#mergeBudget)
                }
                return
            }
        }
        entries.list.push({key: key, value: value})
    }
}

/**
 * The name of an anchor and its aliases: `root`, `item<n>`, or the name of the property holding the value
 */
type AnchorName = { kind: 'root' } | { kind: 'item', counter: number } | { kind: 'property', name: string, counter: number }

/**
 * A value written more than once: its anchor is written the first time, its alias the others
 */
interface Anchor {
    anchored: boolean
    used: boolean
    name: AnchorName
}

/**
 * Where a value is held, which names its anchor
 */
type ValueOrigin = { kind: 'root' } | { kind: 'item' } | { kind: 'property', name: string }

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
 * Whether a value is left out where it is held (an item of a sequence, the value of a property)
 * @param value
 */
function isSkipped(value: unknown): boolean {
    return value === undefined || typeof value === 'symbol' || typeof value === 'function'
}

/**
 * Whether a property name can be the name of its value's anchor: only the characters of names that need no quotes,
 * and not a name the writer generates (`value0`, `item12`, `root1`)
 * @param name
 */
function canUseAsAnchor(name: string): boolean {
    return /^[0-9A-Za-z\-._]+$/.test(name) && !/^(?:value|item|root)[0-9]+$/.test(name)
}

const KEYWORDS: Set<string> = new Set([
    'true', 'True', 'TRUE', 'false', 'False', 'FALSE', 'yes', 'Yes', 'YES', 'no', 'No', 'NO', 'on', 'On', 'ON', 'off',
    'Off', 'OFF', 'n', 'N', 'y', 'Y', 'null', 'Null', 'NULL', '~', '.inf', '.Inf', '.INF', '.nan', '.NaN', '.NAN'
])

/**
 * Whether three characters from a position (after a `.`) spell `inf`, `Inf` or `INF`
 * @param text
 * @param position The position of the `.`.
 */
function isInfinitySuffix(text: string, position: number): boolean {
    if (position + 4 > text.length) return false
    const suffix: string = text.slice(position + 1, position + 4)
    return suffix === 'inf' || suffix === 'Inf' || suffix === 'INF'
}

/**
 * Whether a string might be read back as a number (it is then quoted)
 * @param text
 */
function stringIsNumber(text: string): boolean {
    const length: number = text.length
    if (length === 0) return false
    let position: number = 0
    if (text[0] === '+' || text[0] === '-') {
        position = 1
        if (position >= length) return false
        if (text[position] === '.' && isInfinitySuffix(text, position)) return true
    }
    let base: 'decimal' | 'hexadecimal' | 'octal' = 'decimal'
    if (position + 1 < length && text[position] === '0') {
        const marker: string = text[position + 1]
        if (marker === 'x' || marker === 'X') {
            base = 'hexadecimal'
            position += 2
            if (position >= length) return false
        } else if (marker === 'o' || marker === 'O') {
            base = 'octal'
            position += 2
            if (position >= length) return false
        }
    }
    let dot: boolean = false
    let exponent: boolean = false
    let minus: boolean = false
    for (; position < length; position++) {
        const char: string = text[position]
        if (char >= '0' && char <= '9') continue
        if ((char >= 'a' && char <= 'd') || char === 'f' || (char >= 'A' && char <= 'D') || char === 'F') {
            if (base !== 'hexadecimal') return false
        } else if (char === 'e' || char === 'E') {
            if (base === 'decimal') {
                if (exponent) return false
                exponent = true
            }
        } else if (char === '.') {
            if (dot || base !== 'decimal') return false
            dot = true
        } else if (char === '+') {
            if (base === 'hexadecimal') return false
        } else if (char === '-') {
            if (minus) return false
            minus = true
        } else {
            return false
        }
    }
    return true
}

/**
 * Whether a three-character marker (`---`, `...`) at a position ends the text or is followed by white space or a flow
 * indicator
 * @param text
 * @param position
 */
function isMarker(text: string, position: number): boolean {
    if (position + 3 >= text.length) return true
    return ' \t\r\n[]{},'.includes(text[position + 3])
}

/**
 * Whether a string needs double quotes to be read back as the same string
 * @param text
 */
function stringNeedsQuotes(text: string): boolean {
    if (text.length === 0) return true
    const last: string = text[text.length - 1]
    if (last === ' ' || last === '\t' || last === '\n' || last === '\r' || last === ':') return true
    if ('&*?|-<>!%@:,[]{}#\'"` \t\n\r\uFEFF'.includes(text[0])) return true
    if (KEYWORDS.has(text)) return true
    for (let position: number = 0; position < text.length; position++) {
        const char: string = text[position]
        const code: number = text.charCodeAt(position)
        switch (char) {
            case '{':
            case '}':
            case '[':
            case ']':
            case ',':
            case '#':
            case '`':
            case '\'':
            case '"':
                return true
            case ':':
                if (position + 1 < text.length && ' \t\n\r'.includes(text[position + 1])) return true
                break
            case '-':
                if (text.startsWith('--', position + 1) && isMarker(text, position)) return true
                if (position === 0 && stringIsNumber(text)) return true
                break
            case '.':
                if (text.startsWith('..', position + 1) && isMarker(text, position)) return true
                if (position === 0 && stringIsNumber(text)) return true
                break
            case '+':
                if (position === 0 && stringIsNumber(text)) return true
                break
            default:
                if (code >= 0x30 && code <= 0x39) {
                    if (position === 0 && stringIsNumber(text)) return true
                } else if (code <= 0x1F || code === 0x7F || code === 0x85 || code === 0xA0 || code === 0x2028 || code === 0x2029) {
                    return true
                }
        }
    }
    return false
}

/**
 * The escapes of the characters a double-quoted string cannot hold as they are
 */
const ESCAPES: Record<number, string> = {
    0x00: '\\0', 0x07: '\\a', 0x08: '\\b', 0x09: '\\t', 0x0A: '\\n', 0x0B: '\\v', 0x0C: '\\f', 0x0D: '\\r', 0x1B: '\\e',
    0x22: '\\"', 0x5C: '\\\\', 0x7F: '\\x7f', 0x85: '\\N', 0xA0: '\\_', 0x2028: '\\L', 0x2029: '\\P'
}

/**
 * A string in double quotes, its control characters, quotes, backslashes and line breaks escaped
 * @param text
 */
function doubleQuoted(text: string): string {
    let quoted: string = '"'
    for (let position: number = 0; position < text.length; position++) {
        const code: number = text.charCodeAt(position)
        const escape: string | undefined = ESCAPES[code]
        if (escape !== undefined) {
            quoted += escape
        } else if (code <= 0x1F) {
            quoted += `\\x${code.toString(16).padStart(2, '0')}`
        } else {
            quoted += text[position]
        }
    }
    return `${quoted}"`
}

/**
 * The writer of YAML text: block style with an indentation, flow style on one line without
 */
class YAMLWriter {
    readonly #space: number | string | undefined
    readonly #known: Map<object, Anchor> = new Map()
    readonly #propertyNames: Map<string, number> = new Map([['root', 0]])
    #itemCounter: number = 0
    #indent: number = 0
    #itemOffset: number = 0
    #text: string = ''

    /**
     * @param space A number of spaces (up to 10) or a string (its first 10 characters); one line when it is omitted,
     * less than 1 or empty.
     */
    constructor(space: unknown) {
        const unwrapped: unknown = unwrapBoxed(space)
        if (typeof unwrapped === 'number') {
            this.#space = Number.isNaN(unwrapped) || unwrapped < 1 ? undefined : unwrapped > 10 ? 10 : Math.trunc(unwrapped)
        } else if (typeof unwrapped === 'string' && unwrapped.length) {
            this.#space = unwrapped.slice(0, 10)
        }
    }

    /**
     * The text of a value
     * @param value
     */
    public write(value: unknown): string {
        this.#find(value, {kind: 'root'})
        this.#value(unwrapBoxed(value), false)
        return this.#text
    }

    /**
     * Find the collections written more than once, naming their anchors in the order they are met again
     * @param value
     * @param origin
     */
    #find(value: unknown, origin: ValueOrigin): void {
        const unwrapped: unknown = unwrapBoxed(value)
        if (typeof unwrapped === 'bigint') throw new TypeError('YAML.stringify cannot serialize BigInt')
        if (unwrapped === null || typeof unwrapped !== 'object') return
        const known: Anchor | undefined = this.#known.get(unwrapped)
        if (known) {
            if (known.used) return
            known.used = true
            if (known.name.kind === 'item') {
                known.name.counter = this.#itemCounter++
            } else if (known.name.kind === 'property') {
                const key: string = canUseAsAnchor(known.name.name) ? known.name.name : 'value'
                const uses: number | undefined = this.#propertyNames.get(key)
                known.name.counter = uses === undefined ? 0 : uses + 1
                this.#propertyNames.set(key, known.name.counter)
            }
            return
        }
        this.#known.set(unwrapped, {
            anchored: false,
            used: false,
            name: origin.kind === 'root' ? {kind: 'root'} : origin.kind === 'item' ? {kind: 'item', counter: 0} : {kind: 'property', name: origin.name, counter: 0}
        })
        if (Array.isArray(unwrapped)) {
            for (let index: number = 0; index < unwrapped.length; index++) {
                const item: unknown = unwrapped[index]
                if (!isSkipped(item)) this.#find(item, {kind: 'item'})
            }
            return
        }
        for (const name of Object.keys(unwrapped)) {
            const property: unknown = (unwrapped as Record<string, unknown>)[name]
            if (!isSkipped(property)) this.#find(property, {kind: 'property', name: name})
        }
    }

    /**
     * Start a new line at the current indentation
     */
    #newline(): void {
        if (this.#space === undefined) return
        this.#text += `\n${typeof this.#space === 'number' ? ' '.repeat(this.#indent * this.#space) : this.#space.repeat(this.#indent)}${' '.repeat(this.#itemOffset)}`
    }

    /**
     * Write a string, quoted when it needs to be
     * @param text
     */
    #string(text: string): void {
        this.#text += stringNeedsQuotes(text) ? doubleQuoted(text) : text
    }

    /**
     * Write a value
     * @param value The value, its primitive taken out of its object.
     * @param afterKey Whether the value follows the key of a block mapping (and writes its separator after the `:`).
     */
    #value(value: unknown, afterKey: boolean): void {
        const object: boolean = value !== null && typeof value === 'object'
        if (afterKey && !object) this.#text += ' '
        if (value === null) {
            this.#text += 'null'
            return
        }
        if (typeof value === 'number') {
            this.#text += value === -Infinity ? '-.inf' : value === Infinity ? '.inf' : Number.isNaN(value) ? '.nan' : Object.is(value, -0) ? '-0' : String(value)
            return
        }
        if (typeof value === 'bigint') throw new TypeError('YAML.stringify cannot serialize BigInt')
        if (typeof value === 'boolean') {
            this.#text += value ? 'true' : 'false'
            return
        }
        if (typeof value === 'string') {
            this.#string(value)
            return
        }
        const collection: object = value as object
        const anchor: Anchor | undefined = this.#known.get(collection)
        if (anchor?.used) {
            if (afterKey) {
                afterKey = false
                this.#newline()
            }
            const name: AnchorName = anchor.name
            this.#text += anchor.anchored ? '*' : '&'
            this.#text += name.kind === 'root' ? 'root' : name.kind === 'item' ? `item${name.counter}` : canUseAsAnchor(name.name) ? `${name.name}${name.counter ? name.counter : ''}` : `value${name.counter}`
            if (anchor.anchored) return
            anchor.anchored = true
            if (this.#space === undefined) {
                this.#text += ' '
            } else {
                this.#newline()
            }
        }
        if (Array.isArray(collection)) {
            if (collection.length === 0) {
                this.#text += afterKey ? ' []' : '[]'
                return
            }
            if (this.#space === undefined) {
                this.#text += '['
                let first: boolean = true
                for (let index: number = 0; index < collection.length; index++) {
                    const item: unknown = collection[index]
                    if (isSkipped(item)) continue
                    if (!first) this.#text += ','
                    first = false
                    this.#value(unwrapBoxed(item), false)
                }
                this.#text += ']'
                return
            }
            let first: boolean = true
            for (let index: number = 0; index < collection.length; index++) {
                const item: unknown = collection[index]
                if (isSkipped(item)) continue
                if (!first || afterKey) this.#newline()
                first = false
                this.#text += '- '
                this.#itemOffset += 2
                this.#value(unwrapBoxed(item), false)
                this.#itemOffset -= 2
            }
            if (first) this.#text += afterKey ? ' []' : '[]'
            return
        }
        const names: string[] = Object.keys(collection)
        if (names.length === 0) {
            this.#text += afterKey ? ' {}' : '{}'
            return
        }
        if (this.#space === undefined) {
            this.#text += '{'
            let first: boolean = true
            for (const name of names) {
                const property: unknown = (collection as Record<string, unknown>)[name]
                if (isSkipped(property)) continue
                if (!first) this.#text += ','
                first = false
                this.#string(name)
                this.#text += ': '
                this.#value(unwrapBoxed(property), false)
            }
            this.#text += '}'
            return
        }
        let first: boolean = true
        for (const name of names) {
            const property: unknown = (collection as Record<string, unknown>)[name]
            if (isSkipped(property)) continue
            if (!first || afterKey) this.#newline()
            first = false
            this.#string(name)
            this.#text += ':'
            this.#indent++
            this.#value(unwrapBoxed(property), true)
            this.#indent--
        }
        if (first) this.#text += afterKey ? ' {}' : '{}'
    }
}

/**
 * The text of a YAML input: a string, or the bytes of UTF-8 text
 * @param input
 */
function textOf(input: string | ArrayBufferView | ArrayBuffer): string {
    if (typeof input === 'string') return input
    if (input instanceof ArrayBuffer) return new TextDecoder('utf-8', {ignoreBOM: true}).decode(input)
    if (ArrayBuffer.isView(input)) return new TextDecoder('utf-8', {ignoreBOM: true}).decode(new Uint8Array(input.buffer, input.byteOffset, input.byteLength))
    return String(input)
}

/**
 * Read and write YAML 1.2 (the core schema): configuration files, data files, Kubernetes and CI definitions. The
 * values, the merges (`<<`), the aliases and the text written are the ones of `Bun.YAML` in Bun 1.5, in every
 * runtime.
 * @example
 * ```typescript
 * import {YAML} from 'lakutata/utils'
 *
 * const config: any = YAML.parse(`
 * defaults: &defaults
 *   port: 8080
 *   hosts: [localhost, 127.0.0.1]
 * production:
 *   <<: *defaults
 *   port: 80
 * `)
 * console.log(config.production)
 * //{port: 80, hosts: ['localhost', '127.0.0.1']}
 * console.log(YAML.stringify({name: 'app', ports: [80, 443]}, null, 2))
 * //name: app
 * //ports:
 * //  - 80
 * //  - 443
 * ```
 */
export class YAML {

    /**
     * Parse a YAML text into a value. Plain scalars resolve by the core schema of YAML 1.2: `null`, `~` and an empty
     * value are null, `true` and `false` (also capitalized or in capitals) are booleans, decimal, `0x` and `0o`
     * integers, decimals, `.inf` and `.nan` are numbers, and everything else, `yes`, `no` and dates included, is a
     * string; quoted and block scalars are strings. A tag of the core schema (`!!int`, `!!float`, `!!bool`, `!!null`)
     * keeps the value only when the scalar resolves to its type, and `!!str`, `!` and any other tag make it a string;
     * the tags of sequences and mappings change nothing. Aliases give the same object as their anchor (a cyclic alias
     * gives a cyclic structure); `<<` merges the mappings it names (the keys the mapping has win). A key that is not a
     * string becomes a property name as JavaScript converts it (`1`, `null`, `a,b` for a sequence); of several
     * properties with the same name the last wins, and `__proto__` is an own property.
     * @param text The YAML text, or the bytes of its UTF-8 text.
     * @returns The value of the document; for a text with several documents, the array of their values; `null` for a
     * text without a document.
     * @throws {SyntaxError} When the text is not valid YAML, an alias names no anchor, or the aliases expand into more
     * than 16,777,216 nodes.
     * @example
     * ```typescript
     * import {YAML} from 'lakutata/utils'
     *
     * console.log(YAML.parse('a: 1\nb: [x, "y", yes, ~]\nc: !!str 2'))
     * //{a: 1, b: ['x', 'y', 'yes', null], c: '2'}
     * console.log(YAML.parse('---\na: 1\n---\nb: 2\n'))
     * //[{a: 1}, {b: 2}]
     * ```
     */
    public static parse(text: string | ArrayBufferView | ArrayBuffer): any {
        const source: string = textOf(text)
        //Bun gives the same values, but for the tags written in full (!<...>) and the handles %TAG redefines; its errors
        //are left to the reader, whose messages are these
        if (compiledBun && !source.includes('!<') && !source.includes('%TAG')) {
            try {
                return compiledBun.YAML.parse(source)
            } catch {
                //Thrown below
            }
        }
        const values: unknown[] = new YAMLReader().read(source)
        return values.length === 0 ? null : values.length === 1 ? values[0] : values
    }

    /**
     * Parse the documents of a YAML text, as `parse` parses one: always an array, with one value per document.
     * @param text The YAML text, or the bytes of its UTF-8 text.
     * @returns The values of the documents, empty for a text without a document.
     * @throws {SyntaxError} As `parse`.
     * @example
     * ```typescript
     * import {YAML} from 'lakutata/utils'
     *
     * console.log(YAML.parseAll('- 1\n- 2\n'))
     * //[[1, 2]]
     * console.log(YAML.parseAll('a: 1\n---\na: 2\n'))
     * //[{a: 1}, {a: 2}]
     * ```
     */
    public static parseAll(text: string | ArrayBufferView | ArrayBuffer): any[] {
        return new YAMLReader().read(textOf(text))
    }

    /**
     * Write a value as YAML text: in block style when an indentation is given, otherwise in flow style on one line.
     * Strings are written plain unless they would be read back as something else (a number, a boolean, `null`, a key,
     * a comment, YAML 1.1 words such as `yes` and `on`) or hold control characters, and are then double-quoted. An
     * object or array met more than once is written once with an anchor (`&root`, `&item0`, or the name of the
     * property holding it) and then as aliases, which also writes cyclic structures. Properties holding `undefined`,
     * functions or symbols are left out, and so are such items of arrays; numbers are written as JavaScript writes them
     * (`.inf`, `-.inf`, `.nan`, `-0`); other objects (`Date`, `Map`) are written by their own enumerable properties.
     * @param value The value to write.
     * @param replacer Not supported: only `null` or omitted.
     * @param space The indentation: a number of spaces (up to 10) or a string (its first 10 characters); when it is
     * omitted, less than 1 or `''`, the text is written in flow style on one line.
     * @returns The YAML text, without a final line break; `undefined` when the value is `undefined`, a function or a
     * symbol.
     * @throws {TypeError} When a `replacer` is given, or the value holds a `bigint`.
     * @example
     * ```typescript
     * import {YAML} from 'lakutata/utils'
     *
     * console.log(YAML.stringify({a: 'yes', b: [1, 'x'], c: null}))
     * //{a: "yes",b: [1,x],c: null}
     * const shared: number[] = [1, 2]
     * console.log(YAML.stringify({first: shared, second: shared}, null, 2))
     * //first:
     * //  &first
     * //  - 1
     * //  - 2
     * //second:
     * //  *first
     * ```
     */
    public static stringify(value: unknown, replacer?: null, space?: string | number): string | undefined {
        if (isSkipped(value)) return undefined
        if (replacer !== undefined && replacer !== null) throw new TypeError('YAML.stringify does not support the replacer argument')
        if (compiledBun) {
            try {
                return compiledBun.YAML.stringify(value, null, space)
            } catch {
                //Thrown below, with the errors of the writer
            }
        }
        return new YAMLWriter(space).write(value)
    }
}
