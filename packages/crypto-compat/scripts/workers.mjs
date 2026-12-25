// The code of the worker thread of the derivations of Argon2, and of the implementations of the patch of the executables: dist/esm/lib/argon2/Argon2Worker.js (built by tsc) bundled
// with Argon2 into one script, written as the string that Argon2WorkerCode exports in the ESM and the CommonJS builds.
// The threads start from that string (new Worker(code, {eval: true})): no file of the package is looked for, whatever
// bundles the application.
//
// Run: node scripts/workers.mjs (after build:esm and build:cjs)

import {writeFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const result = await build({
    stdin: {
        contents: 'import {runArgon2Worker} from \'./Argon2Worker.js\'\nrunArgon2Worker()\n',
        resolveDir: path.join(root, 'dist/esm/lib/argon2'),
        sourcefile: 'argon2-worker.js'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    //The oldest Node.js the package runs on
    target: 'node18.10',
    //Not the syntax, as the workers of @lakutata/webrtc (a derived constructor evaluated by Bun 1.4 in a worker failed)
    minifyWhitespace: true,
    minifyIdentifiers: true,
    keepNames: true,
    legalComments: 'inline',
    write: false,
    logLevel: 'warning'
})
const code = JSON.stringify(result.outputFiles[0].text)
await writeFile(path.join(root, 'dist/esm/lib/argon2/Argon2WorkerCode.js'), `export const argon2WorkerCode = ${code};\n`)
await writeFile(path.join(root, 'dist/cjs/lib/argon2/Argon2WorkerCode.js'), `"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\nexports.argon2WorkerCode = void 0;\nexports.argon2WorkerCode = ${code};\n`)
console.log(`The worker thread of Argon2: ${(result.outputFiles[0].text.length / 1024).toFixed(0)} KiB`)

//The implementations of the patch of the executables (the ciphers and the keys): one CommonJS script, written as the
//string that ImplementationsCode exports, which the patch compiles when first used
const implementations = await build({
    entryPoints: [path.join(root, 'dist/cjs/executable/Implementations.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18.10',
    minifyWhitespace: true,
    minifyIdentifiers: true,
    keepNames: true,
    legalComments: 'inline',
    write: false,
    logLevel: 'warning'
})
const implementationsCode = JSON.stringify(implementations.outputFiles[0].text)
await writeFile(path.join(root, 'dist/esm/executable/ImplementationsCode.js'), `export const implementationsCode = ${implementationsCode};\n`)
await writeFile(path.join(root, 'dist/cjs/executable/ImplementationsCode.js'), `"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\nexports.implementationsCode = void 0;\nexports.implementationsCode = ${implementationsCode};\n`)
console.log(`The implementations of the executables: ${(implementations.outputFiles[0].text.length / 1024).toFixed(0)} KiB`)
