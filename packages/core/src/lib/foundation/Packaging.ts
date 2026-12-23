/**
 * The global symbol the packed applications (the bundles and the executables of lakutata) are given by their first
 * code: the directory of their resources
 */
const PACKAGED: symbol = Symbol.for('lakutata.packaged')

/**
 * What a packed application is given
 */
type Packaged = {
    /**
     * The directory of the resources of the application, its files extracted first in a single executable
     */
    resources(): string
}

/**
 * Tell whether the application runs packed: bundled by `lakutata package bundle`, or inside a single executable built by
 * `lakutata package exe`.
 * @returns `true` when packed, `false` when it runs from its sources or its build (in development).
 * @example
 * ```typescript
 * import {isPackaged} from 'lakutata'
 *
 * //The updates are only checked by the released builds
 * if (isPackaged()) console.log('Running the released build')
 * ```
 */
export function isPackaged(): boolean {
    return !!(globalThis as Record<symbol, unknown>)[PACKAGED]
}

/**
 * Get the directory of the resources of a packed application: the files declared by the `lakutata.resources` field of
 * its package.json, at their `to` paths (extracted first when it runs in a single executable).
 * @returns The absolute path of the directory, or `undefined` when the application does not run packed: it then locates
 * its resources itself (in development, the directory they are built in).
 * @example
 * ```typescript
 * import path from 'node:path'
 * import {resourcesPath} from 'lakutata'
 *
 * //The web UI served by the application: its packed copy, or its build in development
 * const resources: string | undefined = resourcesPath()
 * const ui: string = resources ? path.join(resources, 'ui') : path.resolve('ui', 'dist')
 * ```
 */
export function resourcesPath(): string | undefined {
    return ((globalThis as Record<symbol, unknown>)[PACKAGED] as Packaged | undefined)?.resources()
}

/**
 * The global symbol of the packed applications giving the modules of their globs (written by the builder of lakutata):
 * by the key of each glob, the functions loading the modules it matched when the application was packed
 */
const GLOBS: symbol = Symbol.for('lakutata.globs')

/**
 * The modules a glob matched when the application was packed (its objects, the entities, the migrations and the
 * subscribers of the ORM): the builder bundles them with it. Its key is the glob from the directory of the application,
 * `./x` and `@runtime/x` being `x` (the builder computes it alike). Internal: the ORM computes it alike.
 * @param glob The glob as the application gives it.
 * @returns The modules (an ES module as `import()` gives it, a CommonJS module as its default), undefined when the glob
 * was not packed with the application.
 */
export function packedGlobModules(glob: string): Record<string, unknown>[] | undefined {
    const table: Record<string, (() => Record<string, unknown>)[]> | undefined = (globalThis as Record<symbol, any>)[GLOBS]
    const key: string = glob.replace(/\\/g, '/').replace(/^@runtime\//, '').replace(/^(\.\/)+/, '')
    return table && Object.hasOwn(table, key) ? table[key].map((load: () => Record<string, unknown>): Record<string, unknown> => load()) : undefined
}
