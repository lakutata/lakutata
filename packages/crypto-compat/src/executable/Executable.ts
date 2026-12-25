/**
 * The start of the executables @lakutata/builder compiles with Bun: node:crypto patched with the ciphers, the digests
 * and the keys Bun lacks.
 * Bundled by the builder, which keeps the implementations behind the literal require() lazy: they are loaded when one
 * of their ciphers is first used. Not to be imported otherwise.
 */
import {type CipherImplementations, patchCrypto, type PatchedCrypto} from '../lib/Patch.js'
import {type KeyImplementations, patchKeys, type PatchedKeyCrypto} from '../lib/KeyPatch.js'
import {type HashImplementations, patchHashes, type PatchedHashCrypto} from '../lib/HashPatch.js'
import {implementationsCode} from './ImplementationsCode.js'

/**
 * The implementations, compiled from their code when a cipher or a key first needs them (the code is a string of the
 * executable, not machine code compiled into it)
 */
let implementations: Implementations | undefined

/**
 * The implementations of the patches
 */
interface Implementations {
    ciphers: CipherImplementations
    hashes: HashImplementations
    keys: KeyImplementations
}

/**
 * The implementations, compiled once
 */
function load(): Implementations {
    if (implementations) return implementations
    const module: { exports: Record<string, unknown> } = {exports: {}}
    new Function('module', 'exports', 'require', implementationsCode)(module, module.exports, require)
    return implementations = module.exports as unknown as Implementations
}

//The literal requires the bundler follows: node:crypto, node:util and node:worker_threads (each patch records the
//runtime's own lists of ciphers and digests before it replaces them, which the others read)
// eslint-disable-next-line @typescript-eslint/no-require-imports
patchCrypto(require('node:crypto') as PatchedCrypto, (): CipherImplementations => load().ciphers)
// eslint-disable-next-line @typescript-eslint/no-require-imports
patchKeys(require('node:crypto') as PatchedKeyCrypto, require('node:util'), require('node:worker_threads'), (): KeyImplementations => load().keys)
// eslint-disable-next-line @typescript-eslint/no-require-imports
patchHashes(require('node:crypto') as PatchedHashCrypto, (): HashImplementations => load().hashes)
