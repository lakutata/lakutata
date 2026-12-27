/**
 * The natives of Bun the helpers use, compared with the implementations in JavaScript on a corpus in an executable
 * (the Builder.spec of @lakutata/builder) and measured faster there
 */
export interface BunNatives {
    escapeHTML(text: string): string
    hash: {
        xxHash32(data: string | Uint8Array, seed?: number): number
        xxHash64(data: string | Uint8Array, seed?: bigint): bigint
    }
    semver: {
        order(a: string, b: string): -1 | 0 | 1
        satisfies(version: string, range: string): boolean
    }
    JSON5: {
        parse(text: string): unknown
    }
    YAML: {
        parse(text: string): unknown
        stringify(value: unknown, replacer?: null, space?: unknown): string | undefined
    }
    TOML: {
        stringify(value: unknown): string | undefined
    }
    XML: {
        stringify(value: unknown, replacer?: null, space?: unknown): string | undefined
    }
}

/**
 * The Bun of an executable compiled by @lakutata/builder, undefined elsewhere (Node.js, `bun run`, an executable
 * compiled otherwise): its Bun is the one the builder pins, the one the natives were compared with. Told by the
 * standalone executable of Bun and the mark the builder writes at the start of its code.
 */
export const compiledBun: BunNatives | undefined = ((): BunNatives | undefined => {
    const bun: (BunNatives & { isStandaloneExecutable?: boolean }) | undefined = (globalThis as { Bun?: BunNatives & { isStandaloneExecutable?: boolean } }).Bun
    return bun?.isStandaloneExecutable && (globalThis as Record<symbol, unknown>)[Symbol.for('lakutata.packaged')] ? bun : undefined
})()
