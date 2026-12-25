import {describe, it} from 'node:test'
import assert from 'node:assert'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

/**
 * The vendored sources (src/vendor of the package, the tests running from dist/esm/tests)
 */
const VENDOR: string = fileURLToPath(new URL('../../../src/vendor/', import.meta.url))

/**
 * The text of a vendored file as its package has it: the imports of @noble/hashes the files of @noble/curves have as
 * relative paths given back their package specifier (the one change scripts/vendor.mjs makes)
 * @param file The file, from src/vendor
 */
function upstream(file: string): string {
    const text: string = readFileSync(`${VENDOR}${file}`, 'utf8')
    if (!file.startsWith('noble-curves/')) return text
    return text.split('\n').map((line: string): string => /^(?:import |export |\} from )/.test(line) ? line.replace(/'(?:\.\.\/)+noble-hashes\/([\w-]+)\.ts'/g, '\'@noble/hashes/$1.js\'') : line).join('\n')
}

describe('the vendored sources', (): void => {

    it('are the files of their packages, as the README lists them, but the imports of @noble/hashes made relative', (): void => {
        const rows: RegExpMatchArray[] = [...readFileSync(`${VENDOR}README.md`, 'utf8').matchAll(/^\| `([^`]+)` \| [^|]+ \| `([0-9a-f]{64})` \|$/gm)]
        assert.ok(rows.length >= 28, `${rows.length} files listed`)
        for (const [, file, digest] of rows) assert.strictEqual(createHash('sha256').update(upstream(file)).digest('hex'), digest, file)
    })
})
