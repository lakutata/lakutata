/**
 * The PEM armor of the keys (RFC 7468), as OpenSSL reads and writes it, with the headers of its legacy encryption
 * (RFC 1421: `Proc-Type` and `DEK-Info`)
 */

/**
 * A PEM block: its label, its headers and the bytes of its base64 body
 */
export interface PemBlock {
    label: string
    headers: Map<string, string>
    body: Uint8Array
}

/**
 * The labels of the PEM blocks of keys (and of the certificates, whose public key is read)
 */
const KEY_LABELS: ReadonlySet<string> = new Set(['PUBLIC KEY', 'PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'EC PRIVATE KEY', 'RSA PRIVATE KEY', 'RSA PUBLIC KEY', 'CERTIFICATE'])

/**
 * The first PEM block of a key in a text, the others skipped as OpenSSL skips them (the `EC PARAMETERS` before the key
 * `openssl ecparam -genkey` writes), or undefined when it has none
 * @param text
 */
export function readPem(text: string): PemBlock | undefined {
    const pattern: RegExp = /-----BEGIN ([A-Z0-9 ]+)-----\r?\n/g
    for (let begin: RegExpExecArray | null = pattern.exec(text); begin; begin = pattern.exec(text)) {
        if (!KEY_LABELS.has(begin[1])) continue
        return blockOf(text, begin[1], begin.index + begin[0].length)
    }
    return undefined
}

/**
 * A PEM block, from its label and the start of its body
 * @param text
 * @param label
 * @param start
 */
function blockOf(text: string, label: string, start: number): PemBlock | undefined {
    const end: number = text.indexOf(`-----END ${label}-----`, start)
    if (end < 0) return undefined
    const lines: string[] = text.slice(start, end).split(/\r?\n/)
    const headers: Map<string, string> = new Map()
    //The headers, before an empty line
    if (lines[0]?.includes(':')) {
        while (lines.length && lines[0].trim().length) {
            const line: string = lines.shift()!
            const colon: number = line.indexOf(':')
            if (colon < 0) return undefined
            headers.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
        }
    }
    const base64: string = lines.join('').replace(/\s/g, '')
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4) return undefined
    return {label: label, headers: headers, body: new Uint8Array(Buffer.from(base64, 'base64'))}
}

/**
 * A PEM block, as OpenSSL writes it: lines of 64 characters, a newline at the end
 * @param label
 * @param body
 * @param headers
 */
export function writePem(label: string, body: Uint8Array, headers?: Map<string, string>): string {
    const base64: string = Buffer.from(body).toString('base64')
    const lines: string[] = []
    for (let offset: number = 0; offset < base64.length; offset += 64) lines.push(base64.slice(offset, offset + 64))
    const head: string = headers?.size ? [...headers].map(([name, value]: [string, string]): string => `${name}: ${value}\n`).join('') + '\n' : ''
    return `-----BEGIN ${label}-----\n${head}${lines.join('\n')}\n-----END ${label}-----\n`
}
