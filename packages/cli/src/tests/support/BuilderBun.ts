import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'

/**
 * Whether the Bun of the builder is installed (its package for this platform, an optional dependency of the builder),
 * which compiles the executables of --compile
 */
export const BUN: boolean = ((): boolean => {
    try {
        const manifest: string = createRequire(import.meta.url).resolve('@lakutata/builder/package.json')
        const optional: Record<string, string> = JSON.parse(readFileSync(manifest, 'utf8')).optionalDependencies ?? {}
        return Object.keys(optional).some((name: string): boolean => {
            try {
                createRequire(manifest).resolve(`${name}/package.json`)
                return true
            } catch {
                return false
            }
        })
    } catch {
        return false
    }
})()
