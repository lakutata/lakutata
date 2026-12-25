/**
 * The DER encoding of ASN.1 (X.690) the keys are written in: a reader of its elements, strict as OpenSSL reads keys
 * (definite lengths of their shortest form, no bytes after the last element), and the writers of the types the keys use
 */

/**
 * A DER element: its tag, its content, and where it starts and ends in the bytes read
 */
export interface DerElement {
    tag: number
    content: Uint8Array
    start: number
    end: number
}

/**
 * The tags the keys use
 */
export const TAG = {
    INTEGER: 0x02,
    BIT_STRING: 0x03,
    OCTET_STRING: 0x04,
    NULL: 0x05,
    OID: 0x06,
    SEQUENCE: 0x30
} as const

/**
 * The error of bytes which are not the DER expected
 */
export class DerError extends Error {
}

/**
 * Read the element starting at an offset
 * @param bytes
 * @param offset
 */
export function readElement(bytes: Uint8Array, offset: number = 0): DerElement {
    if (offset + 2 > bytes.length) throw new DerError('Truncated DER')
    const tag: number = bytes[offset]
    //Tags of one byte only (the keys use no other)
    if ((tag & 0x1F) === 0x1F) throw new DerError('Unsupported DER tag')
    let length: number = bytes[offset + 1]
    let start: number = offset + 2
    if (length & 0x80) {
        const count: number = length & 0x7F
        //Indefinite lengths are BER, not DER; four bytes of length are more than any key
        if (count === 0 || count > 4) throw new DerError('Invalid DER length')
        if (start + count > bytes.length) throw new DerError('Truncated DER')
        length = 0
        for (let index: number = 0; index < count; index++) length = length * 256 + bytes[start + index]
        //The shortest form only
        if (length < 0x80 || bytes[start] === 0) throw new DerError('Invalid DER length')
        start += count
    }
    const end: number = start + length
    if (end > bytes.length) throw new DerError('Truncated DER')
    return {tag: tag, content: bytes.subarray(start, end), start: offset, end: end}
}

/**
 * The single element of some bytes (nothing after it)
 * @param bytes
 * @param tag The tag expected
 */
export function readOnly(bytes: Uint8Array, tag: number): DerElement {
    const element: DerElement = readElement(bytes, 0)
    if (element.tag !== tag) throw new DerError('Unexpected DER tag')
    if (element.end !== bytes.length) throw new DerError('Bytes after the DER')
    return element
}

/**
 * The elements of the content of a constructed element
 * @param content
 */
export function readChildren(content: Uint8Array): DerElement[] {
    const children: DerElement[] = []
    let offset: number = 0
    while (offset < content.length) {
        const child: DerElement = readElement(content, offset)
        children.push(child)
        offset = child.end
    }
    return children
}

/**
 * The elements of a sequence, the tag of each one checked
 * @param element The sequence
 * @param tags The tags of its elements, `undefined` for any
 * @param minimum The number of elements required, the others optional
 */
export function sequenceOf(element: DerElement, tags: (number | undefined)[], minimum: number = tags.length): DerElement[] {
    if (element.tag !== TAG.SEQUENCE) throw new DerError('Expected a DER sequence')
    const children: DerElement[] = readChildren(element.content)
    if (children.length < minimum || children.length > tags.length) throw new DerError('Unexpected DER sequence')
    children.forEach((child: DerElement, index: number): void => {
        if (tags[index] !== undefined && child.tag !== tags[index]) throw new DerError('Unexpected DER tag')
    })
    return children
}

/**
 * The dotted form of an object identifier
 * @param content The content of the OID element
 */
export function oidText(content: Uint8Array): string {
    if (!content.length || content[content.length - 1] & 0x80) throw new DerError('Invalid object identifier')
    const arcs: number[] = []
    let value: number = 0
    for (let index: number = 0; index < content.length; index++) {
        //The shortest form of each arc
        if (value === 0 && content[index] === 0x80) throw new DerError('Invalid object identifier')
        value = value * 128 + (content[index] & 0x7F)
        if (value > Number.MAX_SAFE_INTEGER) throw new DerError('Invalid object identifier')
        if (!(content[index] & 0x80)) {
            if (!arcs.length) arcs.push(value < 80 ? Math.floor(value / 40) : 2, value < 80 ? value % 40 : value - 80)
            else arcs.push(value)
            value = 0
        }
    }
    return arcs.join('.')
}

/**
 * The bytes of an unsigned integer, without its leading zero
 * @param content The content of an INTEGER element
 */
export function unsignedOf(content: Uint8Array): Uint8Array {
    if (!content.length || content[0] & 0x80) throw new DerError('Expected a positive DER integer')
    //The shortest form only
    if (content.length > 1 && content[0] === 0 && !(content[1] & 0x80)) throw new DerError('Invalid DER integer')
    return content[0] === 0 && content.length > 1 ? content.subarray(1) : content
}

/**
 * A small integer
 * @param content The content of an INTEGER element
 */
export function integerOf(content: Uint8Array): number {
    const bytes: Uint8Array = unsignedOf(content)
    if (bytes.length > 6) throw new DerError('DER integer too large')
    return bytes.reduce((value: number, byte: number): number => value * 256 + byte, 0)
}

/**
 * The bytes of a bit string with no unused bits
 * @param content The content of a BIT STRING element
 */
export function bitsOf(content: Uint8Array): Uint8Array {
    if (!content.length || content[0] !== 0) throw new DerError('Unexpected DER bit string')
    return content.subarray(1)
}

/**
 * An element
 * @param tag
 * @param content
 */
export function element(tag: number, ...content: Uint8Array[]): Uint8Array {
    const length: number = content.reduce((total: number, part: Uint8Array): number => total + part.length, 0)
    const header: number[] = [tag]
    if (length < 0x80) {
        header.push(length)
    } else {
        const bytes: number[] = []
        for (let rest: number = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest & 0xFF)
        header.push(0x80 | bytes.length, ...bytes)
    }
    const out: Uint8Array = new Uint8Array(header.length + length)
    out.set(header, 0)
    let offset: number = header.length
    for (const part of content) {
        out.set(part, offset)
        offset += part.length
    }
    return out
}

/**
 * A sequence of elements
 * @param elements
 */
export function sequence(...elements: Uint8Array[]): Uint8Array {
    return element(TAG.SEQUENCE, ...elements)
}

/**
 * An unsigned integer, from its bytes (big-endian) or a small number
 * @param value
 */
export function integer(value: Uint8Array | number): Uint8Array {
    let bytes: Uint8Array
    if (typeof value === 'number') {
        const digits: number[] = []
        for (let rest: number = value; rest > 0; rest = Math.floor(rest / 256)) digits.unshift(rest & 0xFF)
        bytes = Uint8Array.from(digits.length ? digits : [0])
    } else {
        let start: number = 0
        while (start < value.length - 1 && value[start] === 0) start++
        bytes = value.subarray(start)
        if (!bytes.length) bytes = Uint8Array.of(0)
    }
    return bytes[0] & 0x80 ? element(TAG.INTEGER, Uint8Array.of(0), bytes) : element(TAG.INTEGER, bytes)
}

/**
 * An octet string
 * @param bytes
 */
export function octetString(bytes: Uint8Array): Uint8Array {
    return element(TAG.OCTET_STRING, bytes)
}

/**
 * A bit string with no unused bits
 * @param bytes
 */
export function bitString(bytes: Uint8Array): Uint8Array {
    return element(TAG.BIT_STRING, Uint8Array.of(0), bytes)
}

/**
 * NULL
 */
export function nullElement(): Uint8Array {
    return element(TAG.NULL)
}

/**
 * An object identifier, from its dotted form
 * @param text
 */
export function oid(text: string): Uint8Array {
    const arcs: number[] = text.split('.').map(Number)
    const values: number[] = [arcs[0] * 40 + arcs[1], ...arcs.slice(2)]
    const bytes: number[] = []
    for (const value of values) {
        const groups: number[] = [value & 0x7F]
        for (let rest: number = Math.floor(value / 128); rest > 0; rest = Math.floor(rest / 128)) groups.unshift(0x80 | (rest & 0x7F))
        bytes.push(...groups)
    }
    return element(TAG.OID, Uint8Array.from(bytes))
}

/**
 * A context-specific element (`[number]`), constructed
 * @param number
 * @param content
 */
export function context(number: number, ...content: Uint8Array[]): Uint8Array {
    return element(0xA0 | number, ...content)
}
