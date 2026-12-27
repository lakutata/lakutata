/**
 * XML 1.0 read with every well-formedness constraint of its specification (fifth edition), into the compact object
 * or the node tree of `Bun.XML` (Bun 1.5), and written back with the text of its writer. The reader is written here
 * from the specification: the internal subset of the document type declaration (entities, attribute defaults and
 * types), internal entities expanded with the limits of Bun (the depth of the references, the amplification of the
 * text), external entities never read. The shapes of the values follow src/parsers/xml.rs of Bun (MIT), the writer
 * src/runtime/api/XMLObject.rs.
 */

import {compiledBun} from './internal/BunNative.js'

const NAME_START_CHAR: string = ':A-Z_a-z\\u{C0}-\\u{D6}\\u{D8}-\\u{F6}\\u{F8}-\\u{2FF}\\u{370}-\\u{37D}\\u{37F}-\\u{1FFF}\\u{200C}-\\u{200D}\\u{2070}-\\u{218F}\\u{2C00}-\\u{2FEF}\\u{3001}-\\u{D7FF}\\u{F900}-\\u{FDCF}\\u{FDF0}-\\u{FFFD}\\u{10000}-\\u{EFFFF}'
const NAME_CHAR: string = `${NAME_START_CHAR}\\-.0-9\\u{B7}\\u{300}-\\u{36F}\\u{203F}-\\u{2040}`

/**
 * A name, at a position (sticky)
 */
//The joiners (U+200C-U+200D) are characters of names, not marks combining with the character before them
// eslint-disable-next-line no-misleading-character-class
const NAME: RegExp = new RegExp(`[${NAME_START_CHAR}][${NAME_CHAR}]*`, 'uy')

/**
 * A name token, at a position (sticky)
 */
//The joiners (U+200C-U+200D) are characters of names, not marks combining with the character before them
// eslint-disable-next-line no-misleading-character-class
const NMTOKEN: RegExp = new RegExp(`[${NAME_CHAR}]+`, 'uy')

/**
 * A whole name
 */
//The joiners (U+200C-U+200D) are characters of names, not marks combining with the character before them
// eslint-disable-next-line no-misleading-character-class
const WHOLE_NAME: RegExp = new RegExp(`^[${NAME_START_CHAR}][${NAME_CHAR}]*$`, 'u')

/**
 * A character reference, at a position (sticky)
 */
const CHARACTER_REFERENCE: RegExp = /&#(?:x([0-9a-fA-F]+)|([0-9]+));/y

/**
 * A character XML does not allow (control characters, lone surrogates, U+FFFE and U+FFFF)
 */
const INVALID_CHAR: RegExp = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u

/**
 * Text made of the white space of XML only
 */
const WHITE_SPACE_ONLY: RegExp = /^[ \t\n\r]*$/

/**
 * The bound of the text the internal entities may produce: past 1 MiB, at most 100 times the length of the
 * document; and of the references open at once
 */
const AMPLIFICATION_THRESHOLD: number = 1024 * 1024
const MAX_AMPLIFICATION: number = 100
const MAX_ENTITY_DEPTH: number = 256

/**
 * The deepest nesting of elements
 */
const MAX_DEPTH: number = 100000

/**
 * The entities XML predefines
 */
const PREDEFINED: Record<string, string> = {lt: '<', gt: '>', amp: '&', apos: '\'', quot: '"'}

/**
 * An entity declared in the internal subset
 */
interface Entity {
    /**
     * The replacement text of an internal entity
     */
    value?: string
    /**
     * Whether it is an external entity (never read)
     */
    external: boolean
    /**
     * The notation of an unparsed entity
     */
    notation?: string
}

/**
 * The declaration of an attribute: its type (normalized as CDATA or as tokens) and its default value
 */
interface AttributeDefinition {
    tokenized: boolean
    defaultValue?: string
}

/**
 * Whether a code point is a character of XML
 * @param codePoint
 */
function isXMLChar(codePoint: number): boolean {
    return codePoint === 0x09 || codePoint === 0x0A || codePoint === 0x0D || (codePoint >= 0x20 && codePoint <= 0xD7FF) || (codePoint >= 0xE000 && codePoint <= 0xFFFD) || (codePoint >= 0x10000 && codePoint <= 0x10FFFF)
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
 * Where the values of the reader go
 */
interface XMLSink {
    startElement(name: string, attributes: [string, string][]): void
    endElement(): void
    text(text: string): void
    comment(text: string): void
    processingInstruction(target: string, data: string): void
    result(): unknown
}

/**
 * An element being read into the compact object: its attributes, then one property per child element as it ends
 * and a `#text` placeholder where its first run of text that is not white space only fell; its runs of text
 */
interface CompactFrame {
    name: string
    attributes: [string, string][]
    properties: [string, unknown][]
    runs: { text: string, whiteSpace: boolean }[]
    current: string
    textAt: number
}

/**
 * The compact object: `{[root]: value}`, an element with no attribute and no child element its text, otherwise an
 * object of its `@` attributes, one key per child element name (an array when the name repeats) and `#text`
 * (comments and processing instructions left out; with child elements, the runs of white space only between them
 * left out as layout)
 */
class CompactSink implements XMLSink {
    readonly #stack: CompactFrame[] = []
    #root: [string, unknown] | undefined

    public startElement(name: string, attributes: [string, string][]): void {
        const parent: CompactFrame | undefined = this.#stack[this.#stack.length - 1]
        if (parent) this.#endRun(parent)
        this.#stack.push({name: name, attributes: attributes, properties: [], runs: [], current: '', textAt: -1})
    }

    public text(text: string): void {
        this.#stack[this.#stack.length - 1].current += text
    }

    public comment(): void {
        //Left out, the text around it one run
    }

    public processingInstruction(): void {
        //Left out, the text around it one run
    }

    #endRun(frame: CompactFrame): void {
        if (!frame.current) return
        const whiteSpace: boolean = WHITE_SPACE_ONLY.test(frame.current)
        frame.runs.push({text: frame.current, whiteSpace: whiteSpace})
        if (!whiteSpace && frame.textAt < 0) {
            frame.textAt = frame.properties.length
            frame.properties.push(['#text', undefined])
        }
        frame.current = ''
    }

    public endElement(): void {
        const frame: CompactFrame = this.#stack.pop()!
        this.#endRun(frame)
        const hasElements: boolean = frame.properties.length > (frame.textAt < 0 ? 0 : 1)
        let value: unknown
        if (!hasElements) {
            const text: string = frame.runs.map((run: { text: string }): string => run.text).join('')
            if (!frame.attributes.length) {
                value = text
            } else {
                const object: Record<string, unknown> = {}
                for (const [name, attributeValue] of frame.attributes) defineOwn(object, `@${name}`, attributeValue)
                if (text) defineOwn(object, '#text', text)
                value = object
            }
        } else {
            const object: Record<string, unknown> = {}
            for (const [name, attributeValue] of frame.attributes) defineOwn(object, `@${name}`, attributeValue)
            const counts: Map<string, number> = new Map()
            for (const [name] of frame.properties) counts.set(name, (counts.get(name) ?? 0) + 1)
            for (const [name, childValue] of frame.properties) {
                if (name === '#text') {
                    defineOwn(object, name, frame.runs.filter((run: { whiteSpace: boolean }): boolean => !run.whiteSpace).map((run: { text: string }): string => run.text).join(''))
                } else if (counts.get(name)! > 1) {
                    if (!Object.prototype.hasOwnProperty.call(object, name)) defineOwn(object, name, [])
                    ;(object[name] as unknown[]).push(childValue)
                } else {
                    defineOwn(object, name, childValue)
                }
            }
            value = object
        }
        const parent: CompactFrame | undefined = this.#stack[this.#stack.length - 1]
        if (parent) {
            parent.properties.push([frame.name, value])
        } else {
            this.#root = [frame.name, value]
        }
    }

    public result(): unknown {
        const document: Record<string, unknown> = {}
        defineOwn(document, this.#root![0], this.#root![1])
        return document
    }
}

/**
 * A node of the node tree
 */
interface XMLNodeFrame {
    node: { name: string, attributes: Record<string, string>, children: unknown[] }
    text: string
}

/**
 * The node tree: `{name, attributes, children}` per element, its children its text (as written, white space
 * included), its elements, `{comment}` and `{target, data}`
 */
class NodeSink implements XMLSink {
    readonly #stack: XMLNodeFrame[] = []
    #root: unknown

    #flush(frame: XMLNodeFrame): void {
        if (!frame.text) return
        frame.node.children.push(frame.text)
        frame.text = ''
    }

    public startElement(name: string, attributes: [string, string][]): void {
        const parent: XMLNodeFrame | undefined = this.#stack[this.#stack.length - 1]
        const attributeObject: Record<string, string> = {}
        for (const [attributeName, value] of attributes) defineOwn(attributeObject, attributeName, value)
        const node: { name: string, attributes: Record<string, string>, children: unknown[] } = {name: name, attributes: attributeObject, children: []}
        if (parent) {
            this.#flush(parent)
            parent.node.children.push(node)
        } else {
            this.#root = node
        }
        this.#stack.push({node: node, text: ''})
    }

    public text(text: string): void {
        this.#stack[this.#stack.length - 1].text += text
    }

    public comment(text: string): void {
        const frame: XMLNodeFrame | undefined = this.#stack[this.#stack.length - 1]
        if (!frame) return
        this.#flush(frame)
        frame.node.children.push({comment: text})
    }

    public processingInstruction(target: string, data: string): void {
        const frame: XMLNodeFrame | undefined = this.#stack[this.#stack.length - 1]
        if (!frame) return
        this.#flush(frame)
        frame.node.children.push({target: target, data: data})
    }

    public endElement(): void {
        this.#flush(this.#stack.pop()!)
    }

    public result(): unknown {
        return this.#root
    }
}

/**
 * A text being read in content: the document, or the replacement text of an internal entity referenced in content
 */
interface XMLSource {
    text: string
    position: number
    entity?: string
    depth: number
}

/**
 * The reader of an XML document. Its pieces read `#input` from `#position`: the document, or for a while the
 * replacement text of an entity
 */
class XMLReader {
    readonly #document: string
    readonly #sink: XMLSink
    readonly #entities: Map<string, Entity> = new Map()
    readonly #parameterEntities: Map<string, Entity> = new Map()
    readonly #attributes: Map<string, Map<string, AttributeDefinition>> = new Map()
    readonly #expanding: Set<string> = new Set()
    readonly #elements: string[] = []
    #input: string
    #position: number = 0
    #referenceAt: number = 0
    #externalSubset: boolean = false
    #parameterReferences: boolean = false
    #unreadParameterEntity: boolean = false
    #standalone: boolean = false
    #produced: number = 0

    /**
     * @param text The text of the document, its byte order mark removed.
     * @param sink
     */
    constructor(text: string, sink: XMLSink) {
        const invalid: RegExpExecArray | null = INVALID_CHAR.exec(text)
        if (invalid) {
            const codePoint: number = invalid[0].codePointAt(0)!
            throw new SyntaxError(`XML Parse error: XML cannot represent the character U+${codePoint.toString(16).toUpperCase().padStart(4, '0')} at line ${text.slice(0, invalid.index).split(/\r\n?|\n/).length}`)
        }
        //Line ends as line feeds (2.11)
        this.#document = text.replace(/\r\n?/g, '\n')
        this.#input = this.#document
        this.#sink = sink
    }

    /**
     * Throw an error at a position of the document (inside a replacement text, at the reference that opened it)
     * @param message
     * @param position
     */
    #fail(message: string, position: number = this.#position): never {
        const at: number = this.#input === this.#document ? position : this.#referenceAt
        const lines: string[] = this.#document.slice(0, at).split('\n')
        throw new SyntaxError(`XML Parse error: ${message} at line ${lines.length}, column ${lines[lines.length - 1].length + 1}`)
    }

    /**
     * Read a replacement text with a reader, then go back to the text being read
     * @param text
     * @param read
     */
    #within(text: string, read: () => void): void {
        const [input, position] = [this.#input, this.#position]
        this.#input = text
        this.#position = 0
        try {
            read()
        } finally {
            this.#input = input
            this.#position = position
        }
    }

    #char(offset: number = 0): string {
        return this.#input[this.#position + offset] ?? ''
    }

    #startsWith(prefix: string): boolean {
        return this.#input.startsWith(prefix, this.#position)
    }

    #expect(prefix: string, what: string = `'${prefix}'`): void {
        if (!this.#startsWith(prefix)) this.#fail(this.#char() === '%' && this.#input !== this.#document ? 'A parameter entity reference cannot be in a declaration of the internal subset' : `Expected ${what}`)
        this.#position += prefix.length
    }

    /**
     * Skip white space, telling whether there was some
     */
    #space(): boolean {
        const start: number = this.#position
        while (this.#position < this.#input.length) {
            const code: number = this.#input.charCodeAt(this.#position)
            if (code !== 0x20 && code !== 0x09 && code !== 0x0A) break
            this.#position++
        }
        return this.#position > start
    }

    #requireSpace(): void {
        if (!this.#space()) this.#fail(this.#char() === '%' ? 'A parameter entity reference cannot be in a declaration of the internal subset' : 'Expected white space')
    }

    /**
     * Read a name
     * @param what
     */
    #name(what: string = 'a name'): string {
        NAME.lastIndex = this.#position
        const match: RegExpExecArray | null = NAME.exec(this.#input)
        if (!match) this.#fail(this.#char() === '%' ? 'A parameter entity reference cannot be in a declaration of the internal subset' : `Expected ${what}`)
        this.#position += match[0].length
        return match[0]
    }

    /**
     * Read a quoted literal, its quotes removed
     * @param what
     */
    #quoted(what: string): string {
        const quote: string = this.#char()
        if (quote !== '"' && quote !== '\'') this.#fail(`Expected ${what}`)
        const end: number = this.#input.indexOf(quote, this.#position + 1)
        if (end < 0) this.#fail(`Unterminated ${what}`)
        const value: string = this.#input.slice(this.#position + 1, end)
        this.#position = end + 1
        return value
    }

    /**
     * The document, in the shape of the sink
     */
    public read(): unknown {
        if (this.#startsWith('<?xml') && /^[ \t\n]$/.test(this.#char(5))) this.#xmlDeclaration()
        let doctype: boolean = false
        for (; ;) {
            this.#space()
            if (this.#position >= this.#input.length) this.#fail('The document has no root element')
            if (this.#startsWith('<!--')) {
                this.#comment(false)
            } else if (this.#startsWith('<?')) {
                this.#processingInstruction(false)
            } else if (this.#startsWith('<!DOCTYPE')) {
                if (doctype) this.#fail('A document has one document type declaration')
                doctype = true
                this.#doctype()
            } else if (this.#char() === '<') {
                break
            } else {
                this.#fail(`Unexpected '${this.#char()}' before the root element`)
            }
        }
        this.#content()
        for (; ;) {
            this.#space()
            if (this.#position >= this.#input.length) break
            if (this.#startsWith('<!--')) this.#comment(false)
            else if (this.#startsWith('<?')) this.#processingInstruction(false)
            else this.#fail(`Unexpected '${this.#char()}' after the root element`)
        }
        return this.#sink.result()
    }

    /**
     * Read the XML declaration: its version (1.x), its encoding name and its standalone declaration, in this order
     */
    #xmlDeclaration(): void {
        this.#position = 5
        this.#requireSpace()
        if (!this.#startsWith('version')) this.#fail('The XML declaration must start with version="1.0"')
        this.#position += 7
        this.#equals()
        const version: string = this.#quoted('the version')
        if (!/^1\.[0-9]+$/.test(version)) this.#fail(/^[0-9]+\.[0-9]+$/.test(version) ? `Unsupported XML version '${version}' (this is an XML 1.0 parser)` : `Invalid XML version '${version}'`)
        let spaced: boolean = this.#space()
        if (spaced && this.#startsWith('encoding')) {
            this.#position += 8
            this.#equals()
            if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(this.#quoted('the encoding name'))) this.#fail('Invalid encoding name')
            spaced = this.#space()
        }
        if (spaced && this.#startsWith('standalone')) {
            this.#position += 10
            this.#equals()
            const standalone: string = this.#quoted('the standalone declaration')
            if (standalone !== 'yes' && standalone !== 'no') this.#fail('The standalone declaration must be "yes" or "no"')
            this.#standalone = standalone === 'yes'
            this.#space()
        }
        this.#expect('?>', 'the end of the XML declaration')
    }

    #equals(): void {
        this.#space()
        this.#expect('=')
        this.#space()
    }

    /**
     * Read a comment: no `--` inside, not ending with `-`
     * @param inContent Whether it is in the content of an element (given to the sink).
     */
    #comment(inContent: boolean): void {
        const start: number = this.#position
        this.#position += 4
        const end: number = this.#input.indexOf('--', this.#position)
        if (end < 0) this.#fail('Unterminated comment', start)
        if (this.#input[end + 2] !== '>') this.#fail('A comment cannot contain \'--\'', end)
        const text: string = this.#input.slice(this.#position, end)
        this.#position = end + 3
        if (inContent) this.#sink.comment(text)
    }

    /**
     * Read a processing instruction: its target is a name other than `xml` in any case, its data what follows the
     * white space after the target
     * @param inContent Whether it is in the content of an element (given to the sink).
     */
    #processingInstruction(inContent: boolean): void {
        const start: number = this.#position
        this.#position += 2
        const target: string = this.#name('the target of a processing instruction')
        if (target.toLowerCase() === 'xml') this.#fail('\'xml\' is reserved and cannot be the target of a processing instruction', start)
        let data: string = ''
        if (!this.#startsWith('?>')) {
            if (!this.#space()) this.#fail('Expected white space after the target of a processing instruction')
            const end: number = this.#input.indexOf('?>', this.#position)
            if (end < 0) this.#fail('Unterminated processing instruction', start)
            data = this.#input.slice(this.#position, end)
            this.#position = end
        }
        this.#position += 2
        if (inContent) this.#sink.processingInstruction(target, data)
    }

    /**
     * Read the document type declaration and its internal subset
     */
    #doctype(): void {
        this.#position += 9
        this.#requireSpace()
        this.#name('the name of the root element')
        const spaced: boolean = this.#space()
        if (spaced && (this.#startsWith('SYSTEM') || this.#startsWith('PUBLIC'))) {
            this.#externalId(false)
            this.#externalSubset = true
            this.#space()
        }
        if (this.#char() === '[') {
            this.#position++
            this.#declarations(false)
            this.#expect(']')
            this.#space()
        }
        this.#expect('>', 'the end of the document type declaration')
    }

    /**
     * Read an external identifier (`SYSTEM "uri"`, `PUBLIC "id" "uri"`); with `publicOnly`, the system literal of
     * `PUBLIC` may be left out (a notation)
     * @param publicOnly
     */
    #externalId(publicOnly: boolean): void {
        if (this.#startsWith('SYSTEM')) {
            this.#position += 6
            this.#requireSpace()
            this.#quoted('a system literal')
            return
        }
        this.#expect('PUBLIC')
        this.#requireSpace()
        if (!/^[\x20\na-zA-Z0-9\-'()+,./:=?;!*#@$_%]*$/.test(this.#quoted('a public identifier'))) this.#fail('Invalid character in a public identifier')
        const spaced: boolean = this.#space()
        const next: string = this.#char()
        if (publicOnly && !(spaced && (next === '"' || next === '\''))) return
        if (!spaced) this.#fail('Expected white space')
        this.#quoted('a system literal')
    }

    /**
     * Read the declarations of the internal subset (to its `]`) or of the replacement text of an internal parameter
     * entity (to its end)
     * @param inEntity
     */
    #declarations(inEntity: boolean): void {
        for (; ;) {
            this.#space()
            if (this.#position >= this.#input.length) {
                if (inEntity) return
                this.#fail('Unterminated document type declaration')
            }
            const char: string = this.#char()
            if (!inEntity && char === ']') return
            if (this.#startsWith('<!ELEMENT')) this.#elementDeclaration()
            else if (this.#startsWith('<!ATTLIST')) this.#attributeListDeclaration()
            else if (this.#startsWith('<!ENTITY')) this.#entityDeclaration()
            else if (this.#startsWith('<!NOTATION')) this.#notationDeclaration()
            else if (this.#startsWith('<!--')) this.#comment(false)
            else if (this.#startsWith('<?')) this.#processingInstruction(false)
            else if (char === '%') this.#parameterReference()
            else this.#fail(`Unexpected '${char}' in the document type declaration`)
        }
    }

    /**
     * Read a parameter entity reference between declarations: the declarations of an internal entity are read; after
     * an external one (never read), the entity and attribute-list declarations that follow are not processed (5.1)
     */
    #parameterReference(): void {
        const start: number = this.#position
        this.#position++
        const name: string = this.#name('the name of a parameter entity')
        this.#expect(';')
        this.#parameterReferences = true
        const entity: Entity | undefined = this.#parameterEntities.get(name)
        if (!entity) {
            if (this.#standalone) this.#fail(`Parameter entity '${name}' is not declared`, start)
            this.#unreadParameterEntity = true
            return
        }
        if (entity.external) {
            this.#unreadParameterEntity = true
            return
        }
        if (this.#expanding.has(`%${name}`)) this.#fail(`Parameter entity '${name}' references itself`, start)
        if (this.#input === this.#document) this.#referenceAt = start
        this.#expanding.add(`%${name}`)
        this.#within(entity.value!, (): void => this.#declarations(true))
        this.#expanding.delete(`%${name}`)
    }

    /**
     * Read an element type declaration: its content model checked, nothing kept
     */
    #elementDeclaration(): void {
        this.#position += 9
        this.#requireSpace()
        this.#name()
        this.#requireSpace()
        if (this.#startsWith('EMPTY')) {
            this.#position += 5
        } else if (this.#startsWith('ANY')) {
            this.#position += 3
        } else {
            this.#expect('(')
            this.#space()
            if (this.#startsWith('#PCDATA')) {
                this.#position += 7
                this.#space()
                let names: boolean = false
                while (this.#char() === '|') {
                    this.#position++
                    this.#space()
                    this.#name()
                    this.#space()
                    names = true
                }
                this.#expect(')')
                if (this.#char() === '*') this.#position++
                else if (names) this.#fail('Expected \')*\' after the names of mixed content')
            } else {
                this.#contentParticles()
            }
        }
        this.#space()
        this.#expect('>')
    }

    /**
     * Read the rest of a group of a content model (after its `(`): particles separated by all `|` or all `,`, then
     * its `)` and an optional `?`, `*` or `+`
     */
    #contentParticles(): void {
        let separator: string | undefined
        for (; ;) {
            this.#space()
            if (this.#char() === '(') {
                this.#position++
                this.#contentParticles()
            } else {
                this.#name()
                if ('?*+'.includes(this.#char() || '-')) this.#position++
            }
            this.#space()
            const char: string = this.#char()
            if (char === ')') {
                this.#position++
                if ('?*+'.includes(this.#char() || '-')) this.#position++
                return
            }
            if (char !== '|' && char !== ',') this.#fail('Expected \'|\', \',\' or \')\' in a content model')
            if (separator && separator !== char) this.#fail('A group of a content model cannot mix \'|\' and \',\'')
            separator = char
            this.#position++
        }
    }

    /**
     * Read an attribute-list declaration, keeping the first declaration of each attribute
     */
    #attributeListDeclaration(): void {
        this.#position += 9
        this.#requireSpace()
        const element: string = this.#name()
        for (; ;) {
            const spaced: boolean = this.#space()
            if (this.#char() === '>') {
                this.#position++
                return
            }
            if (!spaced) this.#fail('Expected white space')
            const name: string = this.#name()
            this.#requireSpace()
            let tokenized: boolean = true
            if (this.#startsWith('CDATA')) {
                this.#position += 5
                tokenized = false
            } else if (this.#startsWith('NOTATION')) {
                this.#position += 8
                this.#requireSpace()
                this.#enumeration(false)
            } else if (this.#char() === '(') {
                this.#enumeration(true)
            } else {
                const type: RegExpExecArray | null = /^(?:IDREFS|IDREF|ID|ENTITY|ENTITIES|NMTOKENS|NMTOKEN)/.exec(this.#input.slice(this.#position, this.#position + 8))
                if (!type) this.#fail('Expected the type of an attribute')
                this.#position += type[0].length
            }
            this.#requireSpace()
            let defaultValue: string | undefined
            if (this.#startsWith('#REQUIRED')) {
                this.#position += 9
            } else if (this.#startsWith('#IMPLIED')) {
                this.#position += 8
            } else {
                if (this.#startsWith('#FIXED')) {
                    this.#position += 6
                    this.#requireSpace()
                }
                const valueAt: number = this.#position
                defaultValue = this.#attributeValue(this.#quoted('the default value of an attribute'), tokenized, valueAt)
            }
            if (this.#unreadParameterEntity) continue
            let definitions: Map<string, AttributeDefinition> | undefined = this.#attributes.get(element)
            if (!definitions) this.#attributes.set(element, definitions = new Map())
            if (!definitions.has(name)) definitions.set(name, {tokenized: tokenized, defaultValue: defaultValue})
        }
    }

    /**
     * Read an enumeration of names or name tokens: `(a | b)`
     * @param tokens Whether the values are name tokens (an enumeration) rather than names (notations).
     */
    #enumeration(tokens: boolean): void {
        this.#expect('(')
        for (; ;) {
            this.#space()
            if (tokens) {
                NMTOKEN.lastIndex = this.#position
                const match: RegExpExecArray | null = NMTOKEN.exec(this.#input)
                if (!match) this.#fail('Expected a name token')
                this.#position += match[0].length
            } else {
                this.#name()
            }
            this.#space()
            const char: string = this.#char()
            this.#position++
            if (char === ')') return
            if (char !== '|') this.#fail('Expected \'|\' or \')\'', this.#position - 1)
        }
    }

    /**
     * Read an entity declaration, keeping the first declaration of each entity
     */
    #entityDeclaration(): void {
        this.#position += 8
        this.#requireSpace()
        let parameter: boolean = false
        if (this.#char() === '%') {
            this.#position++
            this.#requireSpace()
            parameter = true
        }
        const name: string = this.#name()
        this.#requireSpace()
        let entity: Entity
        const quote: string = this.#char()
        if (quote === '"' || quote === '\'') {
            entity = {value: this.#entityValue(), external: false}
        } else {
            this.#externalId(false)
            entity = {external: true}
            const spaced: boolean = this.#space()
            if (spaced && this.#startsWith('NDATA')) {
                if (parameter) this.#fail('A parameter entity cannot be unparsed')
                this.#position += 5
                this.#requireSpace()
                entity.notation = this.#name()
            }
        }
        this.#space()
        this.#expect('>')
        if (this.#unreadParameterEntity) return
        const entities: Map<string, Entity> = parameter ? this.#parameterEntities : this.#entities
        if (!entities.has(name)) entities.set(name, entity)
    }

    /**
     * Read the literal value of an entity: character references replaced, entity references kept, parameter entity
     * references refused (the constraint on the internal subset)
     */
    #entityValue(): string {
        const quote: string = this.#char()
        const start: number = this.#position
        let value: string = ''
        for (this.#position++; ;) {
            if (this.#position >= this.#input.length) this.#fail('Unterminated entity value', start)
            const char: string = this.#char()
            if (char === quote) break
            if (char === '%') this.#fail('A parameter entity reference cannot be in a declaration of the internal subset')
            if (char === '&') {
                if (this.#char(1) === '#') {
                    value += this.#characterReference()
                } else {
                    const referenceStart: number = this.#position
                    this.#position++
                    this.#name('the name of an entity')
                    this.#expect(';')
                    value += this.#input.slice(referenceStart, this.#position)
                }
                continue
            }
            value += char
            this.#position++
        }
        this.#position++
        return value
    }

    /**
     * Read a character reference (`&#38;`, `&#x26;`) at the position, moving after it
     */
    #characterReference(): string {
        CHARACTER_REFERENCE.lastIndex = this.#position
        const match: RegExpExecArray | null = CHARACTER_REFERENCE.exec(this.#input)
        if (!match) this.#fail('Invalid character reference')
        const codePoint: number = match[1] !== undefined ? parseInt(match[1], 16) : parseInt(match[2], 10)
        if (!isXMLChar(codePoint)) this.#fail('A character reference must name a character of XML')
        this.#position += match[0].length
        return String.fromCodePoint(codePoint)
    }

    /**
     * Read a notation declaration
     */
    #notationDeclaration(): void {
        this.#position += 10
        this.#requireSpace()
        this.#name()
        this.#requireSpace()
        this.#externalId(true)
        this.#space()
        this.#expect('>')
    }

    /**
     * Whether an undeclared entity may have been declared where the reader does not read: in an external subset or
     * an external parameter entity of a document that is not standalone (its reference is then left as it is)
     */
    #mayBeDeclaredElsewhere(): boolean {
        return !this.#standalone && (this.#externalSubset || this.#parameterReferences)
    }

    /**
     * Charge the text an entity produces, refusing an expansion past the amplification limit
     * @param length
     * @param position
     */
    #charge(length: number, position: number): void {
        this.#produced += length
        if (this.#produced > AMPLIFICATION_THRESHOLD && this.#produced > MAX_AMPLIFICATION * Math.max(this.#document.length, 1)) this.#fail('Entity expansion exceeds the amplification limit', position)
    }

    /**
     * The normalized value of an attribute (3.3.3): references replaced, white space characters as spaces, and for a
     * tokenized type the spaces collapsed and trimmed
     * @param raw The value as written, without its quotes.
     * @param tokenized
     * @param position For the errors.
     */
    #attributeValue(raw: string, tokenized: boolean, position: number): string {
        let value: string = this.#expandAttribute(raw, position)
        if (tokenized) value = value.replace(/ {2,}/g, ' ').replace(/^ | $/g, '')
        return value
    }

    /**
     * The text of an attribute value with its references replaced and its white space characters as spaces
     * @param raw
     * @param position For the errors.
     */
    #expandAttribute(raw: string, position: number): string {
        let value: string = ''
        for (let index: number = 0; index < raw.length; index++) {
            const char: string = raw[index]
            if (char === '<') this.#fail('\'<\' is not allowed in attribute values', position)
            if (char === '\t' || char === '\n' || char === '\r') {
                value += ' '
            } else if (char === '&') {
                const match: RegExpExecArray | null = /^&(?:#(?:x([0-9a-fA-F]+)|([0-9]+))|([^;&]*));/.exec(raw.slice(index))
                if (!match) this.#fail('Invalid reference in an attribute value', position)
                index += match[0].length - 1
                if (match[3] === undefined) {
                    const codePoint: number = match[1] !== undefined ? parseInt(match[1], 16) : parseInt(match[2], 10)
                    if (!isXMLChar(codePoint)) this.#fail('A character reference must name a character of XML', position)
                    value += String.fromCodePoint(codePoint)
                    continue
                }
                const name: string = match[3]
                if (!WHOLE_NAME.test(name)) this.#fail('Invalid entity reference', position)
                if (Object.prototype.hasOwnProperty.call(PREDEFINED, name)) {
                    value += PREDEFINED[name]
                    continue
                }
                const entity: Entity | undefined = this.#entities.get(name)
                if (!entity) {
                    if (this.#mayBeDeclaredElsewhere()) {
                        value += match[0]
                        continue
                    }
                    this.#fail(`Entity '${name}' is not declared`, position)
                }
                if (entity.notation !== undefined) this.#fail(`Unparsed entity '${name}' cannot be referenced`, position)
                if (entity.external) this.#fail(`Attribute values cannot reference external entity '${name}'`, position)
                if (this.#expanding.has(name)) this.#fail(`Entity '${name}' references itself`, position)
                if (this.#expanding.size >= MAX_ENTITY_DEPTH) this.#fail('Entity references are nested too deeply', position)
                this.#charge(entity.value!.length, position)
                this.#expanding.add(name)
                value += this.#expandAttribute(entity.value!, position)
                this.#expanding.delete(name)
            } else {
                value += char
            }
        }
        return value
    }

    /**
     * Read a start tag: its name, its attributes (normalized, unique, with the defaults of the internal subset),
     * whether it is empty
     */
    #startTag(): [string, [string, string][], boolean] {
        this.#position++
        const name: string = this.#name('the name of an element')
        const attributes: [string, string][] = []
        const seen: Set<string> = new Set()
        const definitions: Map<string, AttributeDefinition> | undefined = this.#attributes.get(name)
        for (; ;) {
            const spaced: boolean = this.#space()
            if (this.#char() === '>' || this.#startsWith('/>')) break
            if (this.#position >= this.#input.length) this.#fail(`Unterminated start tag of '${name}'`)
            if (!spaced) this.#fail('Expected white space between attributes')
            const attributeName: string = this.#name(`an attribute in the start tag of '${name}'`)
            this.#space()
            this.#expect('=', `'=' after the attribute '${attributeName}'`)
            this.#space()
            const valueAt: number = this.#position
            const raw: string = this.#quoted(`the quoted value of the attribute '${attributeName}'`)
            if (seen.has(attributeName)) this.#fail(`Duplicate attribute '${attributeName}'`, valueAt)
            seen.add(attributeName)
            attributes.push([attributeName, this.#attributeValue(raw, definitions?.get(attributeName)?.tokenized ?? false, valueAt)])
        }
        if (definitions) {
            for (const [attributeName, definition] of definitions) {
                if (definition.defaultValue !== undefined && !seen.has(attributeName)) attributes.push([attributeName, definition.defaultValue])
            }
        }
        const empty: boolean = this.#char() === '/'
        this.#position += empty ? 2 : 1
        return [name, attributes, empty]
    }

    /**
     * Read the root element and its content, the replacement text of the internal entities referenced in it read as
     * content too (each one balanced: the elements it starts end in it)
     */
    #content(): void {
        const sources: XMLSource[] = [{text: this.#document, position: this.#position, depth: 0}]
        const sink: XMLSink = this.#sink
        for (; ;) {
            const source: XMLSource = sources[sources.length - 1]
            this.#input = source.text
            this.#position = source.position
            if (this.#position >= this.#input.length) {
                if (source.entity === undefined) this.#fail(`The element '${this.#elements[this.#elements.length - 1]}' is not closed`)
                if (this.#elements.length !== source.depth) this.#fail(`An element started in the entity '${source.entity}' does not end in it`)
                this.#expanding.delete(source.entity)
                sources.pop()
                continue
            }
            const char: string = this.#char()
            if (char === '<') {
                if (this.#startsWith('</')) {
                    this.#position += 2
                    const name: string = this.#name('the name of an end tag')
                    this.#space()
                    this.#expect('>', '\'>\' at the end of an end tag')
                    if (this.#elements.length <= source.depth) this.#fail(source.entity === undefined ? `Unexpected end tag '${name}'` : `The end tag '${name}' in the entity '${source.entity}' closes an element started outside it`)
                    const open: string = this.#elements.pop()!
                    if (open !== name) this.#fail(`The end tag '${name}' does not match the start tag '${open}'`)
                    sink.endElement()
                } else if (this.#startsWith('<!--')) {
                    this.#comment(true)
                } else if (this.#startsWith('<![CDATA[')) {
                    const end: number = this.#input.indexOf(']]>', this.#position + 9)
                    if (end < 0) this.#fail('Unterminated CDATA section')
                    sink.text(this.#input.slice(this.#position + 9, end))
                    this.#position = end + 3
                } else if (this.#startsWith('<?')) {
                    this.#processingInstruction(true)
                } else if (this.#startsWith('<!')) {
                    this.#fail('Unexpected markup declaration in content')
                } else {
                    if (this.#elements.length >= MAX_DEPTH) this.#fail('Elements are nested too deeply')
                    const [name, attributes, empty] = this.#startTag()
                    sink.startElement(name, attributes)
                    if (empty) sink.endElement()
                    else this.#elements.push(name)
                }
            } else if (char === '&') {
                if (this.#char(1) === '#') {
                    sink.text(this.#characterReference())
                } else {
                    const at: number = this.#position
                    this.#position++
                    const name: string = this.#name('the name of an entity')
                    this.#expect(';')
                    const reference: string = `&${name};`
                    if (Object.prototype.hasOwnProperty.call(PREDEFINED, name)) {
                        sink.text(PREDEFINED[name])
                    } else {
                        const entity: Entity | undefined = this.#entities.get(name)
                        if (!entity) {
                            if (!this.#mayBeDeclaredElsewhere()) this.#fail(`Entity '${name}' is not declared`, at)
                            sink.text(reference)
                        } else if (entity.notation !== undefined) {
                            this.#fail(`Unparsed entity '${name}' cannot be referenced`, at)
                        } else if (entity.external) {
                            //An external entity is never read: its reference stays
                            sink.text(reference)
                        } else {
                            if (this.#expanding.has(name)) this.#fail(`Entity '${name}' references itself`, at)
                            if (this.#expanding.size >= MAX_ENTITY_DEPTH) this.#fail('Entity references are nested too deeply', at)
                            this.#charge(entity.value!.length, at)
                            this.#expanding.add(name)
                            if (source.entity === undefined) this.#referenceAt = at
                            source.position = this.#position
                            sources.push({text: entity.value!, position: 0, entity: name, depth: this.#elements.length})
                            continue
                        }
                    }
                }
            } else {
                let end: number = this.#position
                while (end < this.#input.length && this.#input[end] !== '<' && this.#input[end] !== '&') end++
                const data: string = this.#input.slice(this.#position, end)
                const markup: number = data.indexOf(']]>')
                if (markup >= 0) this.#fail('\']]>\' is not allowed in character data', this.#position + markup)
                sink.text(data)
                this.#position = end
            }
            source.position = this.#position
            if (!this.#elements.length && sources.length === 1) {
                this.#input = this.#document
                return
            }
        }
    }
}

/**
 * The encoding name of the XML declaration at the start of a text
 */
const DECLARED_ENCODING: RegExp = /^<\?xml[ \t\r\n][^?]*?encoding[ \t\r\n]*=[ \t\r\n]*["']([A-Za-z][A-Za-z0-9._-]*)["']/

/**
 * Decode the bytes of an XML document as its byte order mark, its first bytes or its XML declaration tell (UTF-8,
 * UTF-16 or ISO-8859-1)
 * @param bytes
 */
function decodeBytes(bytes: Uint8Array): string {
    const utf8 = (from: number): string => {
        try {
            return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes.subarray(from))
        } catch {
            throw new SyntaxError('XML Parse error: Invalid UTF-8')
        }
    }
    const utf16 = (encoding: 'utf-16le' | 'utf-16be', from: number): string => {
        try {
            return new TextDecoder(encoding, {fatal: true, ignoreBOM: true}).decode(bytes.subarray(from))
        } catch {
            throw new SyntaxError('XML Parse error: Invalid UTF-16')
        }
    }
    //An encoding declaration contradicting the byte order mark or the first bytes is an error (4.3.3)
    const checked = (text: string, family: RegExp, found: string): string => {
        const declared: RegExpExecArray | null = DECLARED_ENCODING.exec(text.slice(0, 200))
        if (declared && !family.test(declared[1])) throw new SyntaxError(`XML Parse error: The encoding declaration '${declared[1]}' contradicts the ${found} of the document`)
        return text
    }
    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return checked(utf8(3), /^utf-8$/i, 'UTF-8 byte order mark')
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return checked(utf16('utf-16be', 2), /^utf-16(?:be)?$/i, 'UTF-16 byte order mark')
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return checked(utf16('utf-16le', 2), /^utf-16(?:le)?$/i, 'UTF-16 byte order mark')
    if (bytes[0] === 0x00 && bytes[1] === 0x3C && bytes[2] === 0x00 && bytes[3] === 0x3F) return checked(utf16('utf-16be', 0), /^utf-16(?:be)?$/i, 'UTF-16 encoding')
    if (bytes[0] === 0x3C && bytes[1] === 0x00 && bytes[2] === 0x3F && bytes[3] === 0x00) return checked(utf16('utf-16le', 0), /^utf-16(?:le)?$/i, 'UTF-16 encoding')
    let head: string = ''
    for (let index: number = 0; index < Math.min(bytes.length, 200); index++) head += String.fromCharCode(bytes[index])
    const declared: RegExpExecArray | null = DECLARED_ENCODING.exec(head)
    const encoding: string = declared ? declared[1].toUpperCase() : 'UTF-8'
    if (encoding === 'UTF-8') return utf8(0)
    if (encoding === 'ISO-8859-1') {
        let text: string = ''
        for (let index: number = 0; index < bytes.length; index += 8192) text += String.fromCharCode(...bytes.subarray(index, index + 8192))
        return text
    }
    throw new SyntaxError(`XML Parse error: Unsupported encoding '${declared![1]}' (supported: UTF-8, UTF-16, ISO-8859-1)`)
}

/**
 * Whether a value is left out where it is held
 * @param value
 */
function isSkipped(value: unknown): boolean {
    return value === undefined || typeof value === 'symbol' || typeof value === 'function'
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
 * Whether a value is an object (not an array, not null; functions are not objects here)
 * @param value
 */
function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * The value of a property, through the prototype chain (`undefined` when it holds `undefined`)
 * @param object
 * @param key
 */
function propertyOf(object: object, key: string): unknown {
    return (object as Record<string, unknown>)[key]
}

/**
 * The text a leaf value is written as, `null` for an empty element, `undefined` for nothing
 */
type Scalar = string | null | undefined

/**
 * The writer of XML text, from a compact object or a node tree: indented when a space is given, element-only content
 * only (text is kept exactly)
 */
class XMLWriter {
    readonly #space: number | string | undefined
    readonly #visiting: Set<object> = new Set()
    #indent: number = 0
    #text: string = ''

    /**
     * @param space A number of spaces (up to 10) or a string of white space (its first 10 characters); none when it
     * is omitted, less than 1 or empty.
     */
    constructor(space: unknown) {
        const unwrapped: unknown = unwrapBoxed(space)
        if (typeof unwrapped === 'number') {
            this.#space = Number.isNaN(unwrapped) || unwrapped < 1 ? undefined : unwrapped > 10 ? 10 : Math.trunc(unwrapped)
        } else if (typeof unwrapped === 'string' && unwrapped.length) {
            if (!WHITE_SPACE_ONLY.test(unwrapped.slice(0, 10))) throw new TypeError('XML.stringify: a \'space\' string can only contain XML whitespace (space, tab, newline, carriage return)')
            this.#space = unwrapped.slice(0, 10)
        }
    }

    public text(): string {
        return this.#text
    }

    #mark(value: object): void {
        if (this.#visiting.has(value)) throw new TypeError('Converting circular structure to XML')
        this.#visiting.add(value)
    }

    #newline(): void {
        if (this.#space === undefined) return
        this.#text += `\n${typeof this.#space === 'number' ? ' '.repeat(this.#indent * this.#space) : this.#space.repeat(this.#indent)}`
    }

    /**
     * Refuse a name that is not a name of XML
     * @param name
     * @param what
     */
    #checkName(name: string, what: string): void {
        if (!WHOLE_NAME.test(name)) throw new TypeError(`XML.stringify: '${name}' is not a valid XML ${what} name`)
    }

    /**
     * Write text escaped: `& < >` and CR always, `"`, tab and line feed in an attribute value; characters XML cannot
     * hold refused
     * @param text
     * @param attribute
     */
    #escaped(text: string, attribute: boolean): void {
        for (const char of text) {
            const codePoint: number = char.codePointAt(0)!
            switch (codePoint) {
                case 0x26:
                    this.#text += '&amp;'
                    break
                case 0x3C:
                    this.#text += '&lt;'
                    break
                case 0x3E:
                    this.#text += '&gt;'
                    break
                case 0x0D:
                    this.#text += '&#xD;'
                    break
                default:
                    if (attribute && codePoint === 0x22) this.#text += '&quot;'
                    else if (attribute && codePoint === 0x09) this.#text += '&#x9;'
                    else if (attribute && codePoint === 0x0A) this.#text += '&#xA;'
                    else if (!isXMLChar(codePoint)) throw new TypeError(`XML.stringify: XML cannot represent the character U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`)
                    else this.#text += char
            }
        }
    }

    #attribute(name: string, value: string): void {
        this.#checkName(name, 'attribute')
        this.#text += ` ${name}="`
        this.#escaped(value, true)
        this.#text += '"'
    }

    /**
     * The text of a leaf value
     * @param value
     * @param what The position, for the errors.
     */
    #scalar(value: unknown, what: string): Scalar {
        const unwrapped: unknown = unwrapBoxed(value)
        if (isSkipped(unwrapped)) return undefined
        if (unwrapped === null) return null
        if (typeof unwrapped === 'string' || typeof unwrapped === 'number' || typeof unwrapped === 'boolean' || typeof unwrapped === 'bigint') return String(unwrapped)
        if (unwrapped instanceof Date) {
            if (Number.isNaN(unwrapped.getTime())) throw new TypeError('XML.stringify cannot serialize an invalid Date')
            return unwrapped.toISOString()
        }
        throw new TypeError(`XML.stringify: ${what} must be a string, number, boolean, bigint, Date, or null`)
    }

    /**
     * Write a node of the node tree: `<name ...>children</name>`
     * @param node
     * @param name
     */
    public node(node: object, name: unknown): void {
        this.#mark(node)
        try {
            this.#nodeInner(node, name)
        } finally {
            this.#visiting.delete(node)
        }
    }

    #nodeInner(node: object, name: unknown): void {
        if (typeof name !== 'string') throw new TypeError('XML.stringify: element children must be strings, { name, attributes, children } elements, { comment } or { target, data }')
        this.#checkName(name, 'element')
        this.#text += `<${name}`
        const attributes: unknown = propertyOf(node, 'attributes')
        if (attributes !== undefined && attributes !== null) {
            if (!isObject(attributes)) throw new TypeError('XML.stringify: a node\'s attributes must be an object')
            for (const attributeName of Object.keys(attributes)) {
                const value: Scalar = this.#scalar(attributes[attributeName], 'an attribute value')
                if (typeof value === 'string') this.#attribute(attributeName, value)
            }
        }
        const children: unknown = propertyOf(node, 'children')
        if (children !== undefined && children !== null && !Array.isArray(children)) throw new TypeError('XML.stringify: a node\'s children must be an array')
        if (!Array.isArray(children)) {
            this.#text += '/>'
            return
        }
        let count: number = 0
        let hasText: boolean = false
        for (let index: number = 0; index < children.length; index++) {
            const child: unknown = unwrapBoxed(children[index])
            if (child === null || isSkipped(child)) continue
            count++
            if (!isObject(child) || child instanceof Date) hasText = true
        }
        if (!count) {
            this.#text += '/>'
            return
        }
        this.#text += '>'
        const pretty: boolean = this.#space !== undefined && !hasText
        if (pretty) this.#indent++
        for (let index: number = 0; index < children.length; index++) {
            const child: unknown = unwrapBoxed(children[index])
            if (child === null || isSkipped(child)) continue
            if (pretty) this.#newline()
            if (isObject(child) && !(child instanceof Date)) {
                const childName: unknown = propertyOf(child, 'name')
                if (childName === undefined && this.#markup(child)) continue
                this.node(child, childName)
            } else if (Array.isArray(child)) {
                throw new TypeError('XML.stringify: a node\'s children cannot contain arrays')
            } else {
                const text: Scalar = this.#scalar(child, 'a text child')
                if (typeof text === 'string') this.#escaped(text, false)
            }
        }
        if (pretty) {
            this.#indent--
            this.#newline()
        }
        this.#text += `</${name}>`
    }

    /**
     * Write `{comment}` as a comment, `{target, data}` as a processing instruction; false for another object
     * @param child
     */
    #markup(child: Record<string, unknown>): boolean {
        const comment: unknown = propertyOf(child, 'comment')
        if (comment !== undefined) {
            if (propertyOf(child, 'target') !== undefined) throw new TypeError('XML.stringify: a child with both \'comment\' and \'target\' is neither a comment nor a processing instruction')
            if (typeof comment !== 'string') throw new TypeError('XML.stringify: a comment node\'s \'comment\' must be a string')
            let previousDash: boolean = false
            const characters: string[] = Array.from(comment)
            characters.forEach((char: string, index: number): void => {
                const codePoint: number = char.codePointAt(0)!
                if (!isXMLChar(codePoint)) throw new TypeError(`XML.stringify: XML cannot represent the character U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`)
                if (codePoint === 0x2D && (previousDash || index === characters.length - 1)) throw new TypeError('XML.stringify: a comment cannot contain \'--\' or end with \'-\'')
                previousDash = codePoint === 0x2D
            })
            this.#text += `<!--${comment}-->`
            return true
        }
        const target: unknown = propertyOf(child, 'target')
        if (target === undefined) return false
        if (typeof target !== 'string') throw new TypeError('XML.stringify: a processing instruction\'s \'target\' must be a string')
        this.#checkName(target, 'processing instruction target')
        if (target.toLowerCase() === 'xml') throw new TypeError('XML.stringify: \'xml\' is reserved and cannot be a processing instruction target')
        this.#text += `<?${target}`
        const data: unknown = propertyOf(child, 'data')
        if (typeof data === 'string') {
            if (data.length) {
                let previousQuestion: boolean = false
                for (const char of data) {
                    const codePoint: number = char.codePointAt(0)!
                    if (!isXMLChar(codePoint)) throw new TypeError(`XML.stringify: XML cannot represent the character U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`)
                    if (previousQuestion && codePoint === 0x3E) throw new TypeError('XML.stringify: processing instruction data cannot contain \'?>\'')
                    previousQuestion = codePoint === 0x3F
                }
                this.#text += ` ${data}`
            }
        } else if (data !== undefined && data !== null) {
            throw new TypeError('XML.stringify: a processing instruction\'s \'data\' must be a string')
        }
        this.#text += '?>'
        return true
    }

    /**
     * Write a compact object: `{[root]: value}`
     * @param document
     */
    public compactDocument(document: Record<string, unknown>): void {
        this.#mark(document)
        try {
            let root: [string, unknown] | undefined
            for (const key of Object.keys(document)) {
                const value: unknown = unwrapBoxed(document[key])
                if (isSkipped(value)) continue
                if (key.startsWith('@') || key.startsWith('#')) throw new TypeError(`XML.stringify: the top-level object is the document, so it can only contain the root element (found '${key}')`)
                if (root) throw new TypeError('XML.stringify: an XML document has exactly one root element, but the top-level object has more than one key')
                if (Array.isArray(value)) throw new TypeError(`XML.stringify: the root element '${key}' cannot be an array (an XML document has exactly one root element)`)
                root = [key, value]
            }
            if (!root) throw new TypeError('XML.stringify: the top-level object must have one key naming the root element')
            this.#compactElement(root[0], root[1], false)
        } finally {
            this.#visiting.delete(document)
        }
    }

    /**
     * Whether a property of a compact object writes something: everything but skipped values, and arrays of them only
     * @param value
     */
    static #hasOutput(value: unknown): boolean {
        const unwrapped: unknown = unwrapBoxed(value)
        if (isSkipped(unwrapped)) return false
        if (!Array.isArray(unwrapped)) return true
        for (let index: number = 0; index < unwrapped.length; index++) {
            if (!isSkipped(unwrapBoxed(unwrapped[index]))) return true
        }
        return false
    }

    /**
     * Write one property of a compact object as an element, or an array as one element per item
     * @param name
     * @param value
     * @param separate Whether the content around is indented (each item of an array on its own line).
     */
    #compactElement(name: string, value: unknown, separate: boolean): void {
        const unwrapped: unknown = unwrapBoxed(value)
        if (unwrapped === null || typeof unwrapped !== 'object' || unwrapped instanceof Date) {
            this.#compactLeaf(name, unwrapped)
            return
        }
        this.#mark(unwrapped)
        try {
            if (Array.isArray(unwrapped)) {
                let first: boolean = true
                for (let index: number = 0; index < unwrapped.length; index++) {
                    const item: unknown = unwrapBoxed(unwrapped[index])
                    if (isSkipped(item)) continue
                    if (Array.isArray(item)) throw new TypeError(`XML.stringify: nested arrays cannot be represented (element '${name}')`)
                    if (!first && separate) this.#newline()
                    first = false
                    this.#compactElement(name, item, separate)
                }
            } else {
                this.#compactObject(name, unwrapped as Record<string, unknown>)
            }
        } finally {
            this.#visiting.delete(unwrapped)
        }
    }

    /**
     * Write a leaf: `<name>text</name>`, or `<name/>` when it is empty or null
     * @param name
     * @param value
     */
    #compactLeaf(name: string, value: unknown): void {
        this.#checkName(name, 'element')
        const text: Scalar = this.#scalar(value, 'element content')
        if (text === undefined) return
        if (text === null || text === '') {
            this.#text += `<${name}/>`
            return
        }
        this.#text += `<${name}>`
        this.#escaped(text, false)
        this.#text += `</${name}>`
    }

    /**
     * Write an object: `<name @attributes>children #text</name>`, its children and text in the order of its keys
     * @param name
     * @param object
     */
    #compactObject(name: string, object: Record<string, unknown>): void {
        this.#checkName(name, 'element')
        this.#text += `<${name}`
        let hasElements: boolean = false
        let hasText: boolean = false
        for (const key of Object.keys(object)) {
            const child: unknown = object[key]
            if (isSkipped(child)) continue
            if (key.startsWith('@')) {
                const value: Scalar = this.#scalar(child, 'an attribute value')
                if (typeof value === 'string') this.#attribute(key.slice(1), value)
            } else if (key === '#text') {
                const value: Scalar = this.#scalar(child, '#text')
                if (typeof value === 'string' && value.length) hasText = true
            } else if (key.startsWith('#')) {
                throw new TypeError(`XML.stringify: unknown key '${key}' (keys starting with '#' are reserved; text content is "#text")`)
            } else if (XMLWriter.#hasOutput(child)) {
                hasElements = true
            }
        }
        if (!hasElements && !hasText) {
            this.#text += '/>'
            return
        }
        this.#text += '>'
        const pretty: boolean = this.#space !== undefined && !hasText
        if (pretty) this.#indent++
        for (const key of Object.keys(object)) {
            const child: unknown = object[key]
            if (isSkipped(child) || key.startsWith('@')) continue
            if (key === '#text') {
                const value: Scalar = this.#scalar(child, '#text')
                if (typeof value === 'string') this.#escaped(value, false)
                continue
            }
            if (!XMLWriter.#hasOutput(child)) continue
            if (pretty) this.#newline()
            this.#compactElement(key, child, pretty)
        }
        if (pretty) {
            this.#indent--
            this.#newline()
        }
        this.#text += `</${name}>`
    }
}

/**
 * Whether a top-level value is a node of the node tree rather than a compact object: a string `name` and a
 * `children` or an `attributes` property
 * @param value
 */
function isNode(value: Record<string, unknown>): boolean {
    if (typeof propertyOf(value, 'name') !== 'string') return false
    return ['children', 'attributes'].some((key: string): boolean => propertyOf(value, key) !== undefined || Object.prototype.hasOwnProperty.call(value, key))
}

/**
 * The options of `XML.parse`
 */
export interface XMLParseOptions {
    /**
     * `true` (the default) for the compact object, `false` for the node tree.
     */
    compact?: boolean
}

/**
 * A node of the node tree of `XML.parse(text, {compact: false})`
 */
export interface XMLNode {
    /**
     * The name of the element, its prefix included.
     */
    name: string
    /**
     * Its attributes, by name, the defaults of the internal subset included.
     */
    attributes: Record<string, string>
    /**
     * Its content in order: text as written, elements, comments (`{comment}`) and processing instructions
     * (`{target, data}`).
     */
    children: (string | XMLNode | { comment: string } | { target: string, data: string })[]
}

/**
 * Read and write XML 1.0: configuration and data files, feeds, SOAP and other XML services. `parse` checks every
 * well-formedness constraint of XML 1.0 and gives the compact object or the node tree of `Bun.XML` (Bun 1.5); the
 * internal subset of the document type declaration is read (entities, default attributes, the normalization of
 * attribute values), external entities are never read, and the expansion of internal entities is bounded (billion
 * laughs). `stringify` writes either shape with the text of `Bun.XML.stringify`.
 * @example
 * ```typescript
 * import {XML} from 'lakutata/utils'
 *
 * const feed: any = XML.parse('<feed lang="en"><title>News</title><entry id="1">A</entry><entry id="2">B</entry></feed>')
 * console.log(feed)
 * //{feed: {'@lang': 'en', title: 'News', entry: [{'@id': '1', '#text': 'A'}, {'@id': '2', '#text': 'B'}]}}
 * console.log(XML.stringify({note: {'@to': 'Tove', body: 'Hi & bye'}}))
 * //<note to="Tove"><body>Hi &amp; bye</body></note>
 * ```
 */
export class XML {

    /**
     * Parse an XML document. The compact object (the default) is `{[root]: value}`: an element with no attribute and
     * no child element is its text (comments and processing instructions left out, CDATA sections and references
     * replaced); otherwise an object of its attributes (`@name`, with the defaults of the internal subset), one key per
     * child element name in the order they first appear (an array when the name repeats) and `#text`, its text where it
     * first appears (with child elements, the runs of white space only between them are left out as layout). With
     * `{compact: false}` it is the node tree: `{name, attributes, children}` for the root element, whose children are
     * its text as written, its elements, `{comment}` and `{target, data}`, in order. Names keep their prefixes
     * (`x:a`, `@xmlns:x`). An undeclared entity is refused, unless it may be declared in an external subset or an
     * external parameter entity the reader does not read (a document that is not standalone): its reference is then
     * left as it is, and so is the reference to a declared external entity in content.
     * @param text The XML text (its encoding declaration ignored), or its bytes: UTF-8, UTF-16 or ISO-8859-1, as its
     * byte order mark, its first bytes or its encoding declaration tell.
     * @param options `compact: false` for the node tree.
     * @returns The compact object, or the node tree of the root element.
     * @throws {SyntaxError} When the document is not well-formed XML 1.0 (the message gives the line and the column),
     * its bytes are not in their encoding, or its entities expand beyond the limits (256 references open at once, past 1
     * MiB of text 100 times the length of the document).
     * @throws {TypeError} When the options are not an object, or `compact` is not a boolean.
     * @example
     * ```typescript
     * import {XML} from 'lakutata/utils'
     *
     * console.log(XML.parse('<a x="1">t<b>2</b><b>3</b></a>'))
     * //{a: {'@x': '1', '#text': 't', b: ['2', '3']}}
     * console.log(XML.parse('<p>a<!--c--><b>x</b></p>', {compact: false}))
     * //{name: 'p', attributes: {}, children: ['a', {comment: 'c'}, {name: 'b', attributes: {}, children: ['x']}]}
     * ```
     */
    public static parse(text: string | ArrayBufferView | ArrayBuffer, options?: XMLParseOptions): any {
        let compact: boolean = true
        if (options !== undefined && options !== null) {
            if (typeof options !== 'object') throw new TypeError('XML.parse options must be an object')
            const value: unknown = (options as Record<string, unknown>).compact
            if (value !== undefined) {
                if (typeof value !== 'boolean') throw new TypeError(`The "compact" property must be of type boolean, got ${value === null ? 'null' : typeof value}`)
                compact = value
            }
        }
        let source: string
        if (typeof text === 'string') {
            source = text
        } else if (text instanceof ArrayBuffer) {
            source = decodeBytes(new Uint8Array(text))
        } else if (ArrayBuffer.isView(text)) {
            source = decodeBytes(new Uint8Array(text.buffer, text.byteOffset, text.byteLength))
        } else {
            source = String(text)
        }
        if (source.charCodeAt(0) === 0xFEFF) source = source.slice(1)
        return new XMLReader(source, compact ? new CompactSink() : new NodeSink()).read()
    }

    /**
     * Write XML text from a compact object (one key: the root element; `@name` keys attributes, `#text` text, other
     * keys child elements, an array one element per item) or from a node tree (`{name, attributes, children}`, children
     * strings, nodes, `{comment}` and `{target, data}`). Text is escaped (`& < >`, CR; in attribute values also `"`, tab
     * and line feed), numbers, booleans and `bigint` values are written as text, a `Date` as its ISO string; `null` and
     * an empty string make an empty element, `undefined`, functions and symbols are left out. With an indentation,
     * element-only content is written one element per line; content holding text is written as it is.
     * @param value A compact object or a node.
     * @param replacer Not supported: only `null` or omitted.
     * @param space The indentation: a number of spaces (up to 10) or a string of XML white space (its first 10
     * characters); without it the text is on one line.
     * @returns The XML text, without an XML declaration; `undefined` when the value is `undefined`, a function or a
     * symbol.
     * @throws {TypeError} When a `replacer` is given, the value is neither shape, a name is not an XML name, a text
     * holds a character XML cannot hold, a comment holds `--`, or the value holds a circular reference.
     * @example
     * ```typescript
     * import {XML} from 'lakutata/utils'
     *
     * console.log(XML.stringify({list: {'@n': 2, item: ['a', 'b']}}, null, 2))
     * //<list n="2">
     * //  <item>a</item>
     * //  <item>b</item>
     * //</list>
     * console.log(XML.stringify({name: 'p', children: ['a ', {comment: 'c'}, {name: 'b', children: ['x']}]}))
     * //<p>a <!--c--><b>x</b></p>
     * ```
     */
    public static stringify(value: unknown, replacer?: null, space?: string | number): string | undefined {
        if (isSkipped(value)) return undefined
        if (replacer !== undefined && replacer !== null) throw new TypeError('XML.stringify does not support the replacer argument')
        if (compiledBun) {
            try {
                return compiledBun.XML.stringify(value, null, space)
            } catch {
                //Thrown below, with the errors of the writer
            }
        }
        const root: unknown = unwrapBoxed(value)
        if (!isObject(root)) throw new TypeError('XML.stringify expects an object: a { name, attributes, children } node or an object with a single root element key')
        const writer: XMLWriter = new XMLWriter(space)
        if (isNode(root)) writer.node(root, propertyOf(root, 'name'))
        else writer.compactDocument(root)
        return writer.text()
    }
}
