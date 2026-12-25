/**
 * The start of the executables @lakutata/builder compiles with Bun: node:crypto patched with the ciphers and the keys
 * Bun lacks.
 * Bundled by the builder, which keeps the implementations behind the literal require() lazy: they are loaded when one
 * of their ciphers is first used. Not to be imported otherwise.
 */
import {type CipherImplementations, patchCrypto, type PatchedCrypto} from '../lib/Patch.js'
import {type KeyImplementations, patchKeys, type PatchedKeyCrypto} from '../lib/KeyPatch.js'
import {implementationsCode} from './ImplementationsCode.js'

/**
 * The implementations, compiled from their code when a cipher or a key first needs them (the code is a string of the
 * executable, not machine code compiled into it)
 */
let implementations: { ciphers: CipherImplementations, keys: KeyImplementations } | undefined

/**
 * The implementations, compiled once
 */
function load(): { ciphers: CipherImplementations, keys: KeyImplementations } {
    if (implementations) return implementations
    const module: { exports: Record<string, unknown> } = {exports: {}}
    new Function('module', 'exports', 'require', implementationsCode)(module, module.exports, require)
    return implementations = module.exports as unknown as { ciphers: CipherImplementations, keys: KeyImplementations }
}

//The literal requires the bundler follows: node:crypto, node:util and node:worker_threads
// eslint-disable-next-line @typescript-eslint/no-require-imports
patchCrypto(require('node:crypto') as PatchedCrypto, (): CipherImplementations => load().ciphers)
// eslint-disable-next-line @typescript-eslint/no-require-imports
patchKeys(require('node:crypto') as PatchedKeyCrypto, require('node:util'), require('node:worker_threads'), (): KeyImplementations => load().keys)
