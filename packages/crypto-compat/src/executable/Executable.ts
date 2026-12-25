/**
 * The start of the executables @lakutata/builder compiles with Bun: node:crypto patched with the ciphers Bun lacks.
 * Bundled by the builder, which keeps the implementations behind the literal require() lazy: they are loaded when one
 * of their ciphers is first used. Not to be imported otherwise.
 */
import {patchCrypto, type PatchedCrypto} from '../lib/Patch.js'

//The literal requires the bundler follows: node:crypto, and the implementations behind a function (loaded when called)
// eslint-disable-next-line @typescript-eslint/no-require-imports
patchCrypto(require('node:crypto') as PatchedCrypto, () => require('../lib/ciphers/Ciphers.js'))
