//Copy the sources of noble into src/vendor from their npm packages, byte for byte but one change: the imports of
//@noble/hashes in the files of @noble/curves ('@noble/hashes/sha2.js') become relative paths to the vendored copies
//('../noble-hashes/sha2.ts'), which TypeScript compiles as the other relative imports. src/vendor/README.md lists the
//files with the SHA-256 of their upstream text, which the tests check after undoing that change (VENDOR_RULE).
//
//  node scripts/vendor.mjs <directory of @noble/curves> <directory of @noble/hashes> <directory of @noble/ciphers>
//
//The directories are the unpacked packages (npm pack @noble/curves@2.5.2, tar -xzf), each holding its package.json
//and its src. It writes the files and prints the rows of the README.
import {createHash} from 'node:crypto'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const VENDOR = fileURLToPath(new URL('../src/vendor/', import.meta.url))

/**
 * The files taken from each package, by their path in its src
 */
const FILES = {
    'noble-ciphers': ['utils.ts', '_arx.ts', '_poly1305.ts', 'chacha.ts'],
    'noble-hashes': ['utils.ts', '_u64.ts', '_md.ts', '_blake.ts', 'blake1.ts', 'blake2.ts', 'argon2.ts', 'sha2.ts', 'sha3.ts', 'hmac.ts'],
    'noble-curves': ['utils.ts', 'abstract/modular.ts', 'abstract/curve.ts', 'abstract/edwards.ts', 'abstract/montgomery.ts', 'abstract/weierstrass.ts', 'abstract/der.ts', 'abstract/fft.ts', 'abstract/frost.ts', 'abstract/hash-to-curve.ts', 'abstract/oprf.ts', 'ed448.ts', 'secp256k1.ts', 'misc.ts']
}

/**
 * The imports of @noble/hashes in the code of a file of @noble/curves (the lines of its import and export statements,
 * not its comments), made relative to the vendored copies
 * @param text
 * @param file The path of the file in src
 */
function relativeImports(text, file) {
    const up = path.posix.relative(path.posix.dirname(path.posix.join('noble-curves', file)), 'noble-hashes')
    return text.split('\n').map((line) => /^(?:import |export |\} from )/.test(line) ? line.replace(/'@noble\/hashes\/([\w-]+)\.js'/g, `'${up}/$1.ts'`) : line).join('\n')
}

const [curves, hashes, ciphers] = process.argv.slice(2)
if (!curves || !hashes || !ciphers) {
    console.error('Run: node scripts/vendor.mjs <directory of @noble/curves> <directory of @noble/hashes> <directory of @noble/ciphers>')
    process.exit(1)
}
const rows = []
for (const [name, directory] of [['noble-ciphers', ciphers], ['noble-hashes', hashes], ['noble-curves', curves]]) {
    const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'))
    for (const file of FILES[name]) {
        const upstream = readFileSync(path.join(directory, 'src', file), 'utf8')
        const text = name === 'noble-curves' ? relativeImports(upstream, file) : upstream
        mkdirSync(path.dirname(path.join(VENDOR, name, file)), {recursive: true})
        writeFileSync(path.join(VENDOR, name, file), text)
        rows.push(`| \`${name}/${file}\` | ${manifest.name} ${manifest.version} (\`src/${file}\`) | \`${createHash('sha256').update(upstream).digest('hex')}\` |`)
    }
}
console.log(rows.join('\n'))
