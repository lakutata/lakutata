import crypto from 'node:crypto'

/**
 * A variant of Argon2
 */
export type Argon2Variant = 'argon2d' | 'argon2i' | 'argon2id'

/**
 * The input of a derivation
 */
export interface Argon2Input {
    password: string
    salt: Uint8Array
    /**
     * In KiB
     */
    memory: number
    passes: number
    parallelism: number
    tagLength: number
}

/**
 * A derivation of node:crypto (its crypto.argon2) or of @lakutata/crypto-compat
 */
type Derivation = (algorithm: Argon2Variant, parameters: Record<string, unknown>, callback: (error: Error | null, key?: Buffer) => void) => void

/**
 * The native derivation: crypto.argon2 of Node.js (24.7 and later) and of Bun, run in their thread pools
 */
const NATIVE: Derivation | undefined = typeof (crypto as unknown as { argon2?: unknown }).argon2 === 'function' ? (crypto as unknown as { argon2: Derivation }).argon2 : undefined

/**
 * The implementation used: native when the runtime has one, else the one of @lakutata/crypto-compat (in worker
 * threads), loaded when first needed
 */
let implementation: 'native' | 'javascript' = NATIVE ? 'native' : 'javascript'

/**
 * Use one implementation of Argon2 (for the tests: the one in JavaScript where the runtime has a native one)
 * @param kind
 */
export function useArgon2(kind: 'native' | 'javascript'): void {
    if (kind === 'native' && !NATIVE) throw new Error('The runtime has no native Argon2')
    implementation = kind
}

/**
 * The implementation of Argon2 used
 */
export function argon2Implementation(): 'native' | 'javascript' {
    return implementation
}

/**
 * Derive a key with Argon2 (version 0x13)
 * @param variant
 * @param input
 */
export async function deriveArgon2(variant: Argon2Variant, input: Argon2Input): Promise<Buffer> {
    const derive: Derivation = implementation === 'native' ? NATIVE! : (await import('@lakutata/crypto-compat')).argon2 as unknown as Derivation
    return await new Promise((resolve: (key: Buffer) => void, reject: (error: Error) => void): void => {
        derive(variant, {
            message: input.password,
            nonce: input.salt,
            memory: input.memory,
            passes: input.passes,
            parallelism: input.parallelism,
            tagLength: input.tagLength
        }, (error: Error | null, key?: Buffer): void => error ? reject(error) : resolve(key!))
    })
}
