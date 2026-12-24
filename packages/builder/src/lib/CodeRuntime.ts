/**
 * The directories of the resources declared as code (lakutata.resources, "code": true), in an executable compiled by Bun:
 * their paths in the resources ("/" separated)
 */
export type CodeRuntimeConfig = {
    roots: string[]
}

/**
 * What the modules of the directories declared as code, and the modules entering them, are given at run time
 */
export type CodeRuntime = {
    /**
     * The file of a module of the directories, in the resources next to the executable: its __filename
     * @param key its path in the resources
     */
    file(key: string): string
    /**
     * Its __dirname
     * @param key
     */
    dir(key: string): string
    /**
     * Its import.meta.url
     * @param key
     */
    url(key: string): string
    /**
     * Its require
     * @param key
     */
    require(key: string): NodeJS.Require
    /**
     * Its import() of a module named at run time
     * @param key
     * @param request
     */
    import(key: string, request: unknown): Promise<unknown>
    /**
     * A file of the directories loaded from the disk (an addon)
     * @param key
     */
    disk(key: string): unknown
    /**
     * The createRequire of node:module: the require of a file of the directories loads their modules from the executable
     * @param from
     */
    createRequire(from: string | URL): NodeJS.Require
    /**
     * The require of the bundle given an absolute path (or a file URL) into the directories
     * @param request
     * @param fallback the require of the bundle
     */
    top(request: unknown, fallback: NodeJS.Require): unknown
    /**
     * The require.resolve of the bundle given an absolute path (or a file URL) into the directories
     * @param request
     * @param options
     * @param fallback the require of the bundle
     */
    topResolve(request: unknown, options: { paths?: string[] } | undefined, fallback: NodeJS.Require): string
}

/**
 * The runtime of the directories declared as code, in an executable compiled by Bun. Their scripts are compiled into the
 * executable, one module per file (the table of the files); their copies next to the executable, in its resources, are
 * their data, which their modules read by their paths, and their layout, which the requests are resolved on as node
 * resolves them (the conditions of node and require, or import, for the exports and the imports of the packages; the
 * extensions and the main files of the CommonJS modules). A script of the directories is loaded from the table, a JSON
 * file and an addon from the disk; a request out of the directories is given to the require of the bundle. Its source is
 * the one of a module of the bundle: it uses nothing but its arguments
 * @param config
 * @param files the modules of the scripts of the directories, by their paths in the resources
 * @param nodeRequire the require of the bundle
 */
export function lakutataCode(config: CodeRuntimeConfig, files: Record<string, () => unknown>, nodeRequire: NodeJS.Require): CodeRuntime {
    const path: typeof import('node:path') = nodeRequire('node:path')
    const fs: typeof import('node:fs') = nodeRequire('node:fs')
    const url: typeof import('node:url') = nodeRequire('node:url')
    const nodeModule: typeof import('node:module') = nodeRequire('node:module')
    //The require the one of the bundle wraps (the require of an absolute path into the directories is answered here)
    const fallback: NodeJS.Require = (nodeRequire as NodeJS.Require & { lakutataCodeRequire?: NodeJS.Require }).lakutataCodeRequire ?? nodeRequire
    const REQUIRE: string[] = ['node', 'require', 'default']
    const IMPORT: string[] = ['node', 'import', 'default']
    const roots: string[] = [...config.roots].sort((a: string, b: string): number => b.length - a.length)
    const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key)
    let resources: string | undefined
    const resourcesDirectory = (): string => resources ??= (globalThis as Record<symbol, any>)[Symbol.for('lakutata.packaged')].resources()
    const fileOf = (key: string): string => path.join(resourcesDirectory(), ...key.split('/'))

    //The path of a file in the resources, when it is in one of the directories
    const keyOf = (file: string): string | undefined => {
        const relative: string = path.relative(resourcesDirectory(), file)
        if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined
        const key: string = relative.split(path.sep).join('/')
        return roots.some((root: string): boolean => key === root || key.startsWith(`${root}/`)) ? key : undefined
    }
    const isFile = (file: string): boolean => !!fs.statSync(file, {throwIfNoEntry: false})?.isFile()
    const manifests: Map<string, Record<string, any> | null> = new Map()
    const manifestOf = (directory: string): Record<string, any> | null => {
        if (manifests.has(directory)) return manifests.get(directory)!
        const file: string = path.join(directory, 'package.json')
        let manifest: Record<string, any> | null = null
        if (isFile(file)) {
            try {
                manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
            } catch {
                manifest = null
            }
        }
        manifests.set(directory, manifest)
        return manifest
    }
    //The package.json nearest to a directory, in the directories
    const scopeOf = (directory: string): { directory: string, manifest: Record<string, any> } | undefined => {
        for (let at: string = directory; keyOf(at) !== undefined; at = path.dirname(at)) {
            const manifest: Record<string, any> | null = manifestOf(at)
            if (manifest) return {directory: at, manifest: manifest}
            if (path.dirname(at) === at) break
        }
        return undefined
    }
    const missing = (request: string, from: string): never => {
        throw Object.assign(new Error(`Cannot find module '${request}'\nRequire stack:\n- ${from}`), {code: 'MODULE_NOT_FOUND', requireStack: [from]})
    }

    //The target of a subpath of the exports or of the imports of a package (its conditions, its patterns)
    const targetOf = (value: unknown, star: string, conditions: string[]): string | undefined => {
        if (typeof value === 'string') return value.split('*').join(star)
        if (Array.isArray(value)) {
            for (const item of value) {
                const target: string | undefined = targetOf(item, star, conditions)
                if (target !== undefined) return target
            }
            return undefined
        }
        if (value && typeof value === 'object') {
            for (const condition of Object.keys(value)) {
                if (condition !== 'default' && !conditions.includes(condition)) continue
                const target: string | undefined = targetOf((value as Record<string, unknown>)[condition], star, conditions)
                if (target !== undefined) return target
            }
        }
        return undefined
    }
    const mapped = (map: Record<string, unknown>, key: string, conditions: string[]): string | undefined => {
        if (own(map, key) && !key.includes('*')) return targetOf(map[key], '', conditions)
        //The pattern of the longest base, then the longest one
        let best: string | undefined
        for (const pattern of Object.keys(map)) {
            const star: number = pattern.indexOf('*')
            if (star < 0 || pattern.indexOf('*', star + 1) >= 0) continue
            const base: string = pattern.slice(0, star)
            const trailer: string = pattern.slice(star + 1)
            if (!key.startsWith(base) || key === base || (trailer && (!key.endsWith(trailer) || key.length < pattern.length))) continue
            if (best === undefined || star > best.indexOf('*') || (star === best.indexOf('*') && pattern.length > best.length)) best = pattern
        }
        if (best === undefined) return undefined
        const star: number = best.indexOf('*')
        return targetOf(map[best], key.slice(star, key.length - (best.length - star - 1)), conditions)
    }
    const exported = (exports: unknown, subpath: string, conditions: string[]): string | undefined => {
        const key: string = subpath ? `./${subpath}` : '.'
        const sugar: boolean = typeof exports === 'string' || Array.isArray(exports) || !Object.keys(exports as object).some((name: string): boolean => name.startsWith('.'))
        return mapped(sugar ? {'.': exports} : exports as Record<string, unknown>, key, conditions)
    }

    //A file of a CommonJS module: as it is named, with the extensions of node, or a directory
    const asFile = (file: string): string | undefined => ['', '.js', '.json', '.node'].map((extension: string): string => file + extension).find(isFile)
    const asDirectory = (directory: string): string | undefined => {
        const main: unknown = manifestOf(directory)?.main
        if (typeof main === 'string' && main) {
            const file: string = path.resolve(directory, main)
            const found: string | undefined = asFile(file) ?? ['index.js', 'index.json', 'index.node'].map((index: string): string => path.join(file, index)).find(isFile)
            if (found) return found
        }
        return ['index.js', 'index.json', 'index.node'].map((index: string): string => path.join(directory, index)).find(isFile)
    }
    const existing = (file: string, request: string, from: string): string => isFile(file) ? file : missing(request, from)

    //The file a request resolves to in the directories, undefined when it is out of them (a module of node, a file elsewhere, a
    //package they do not hold): node resolves it as on the copy next to the executable
    const resolved: Map<string, string | undefined> = new Map()
    const resolve = (given: unknown, directory: string, conditions: string[], from: string): string | undefined => {
        let request: string = given instanceof URL ? given.href : String(given)
        if (request.startsWith('file:')) request = url.fileURLToPath(request)
        if (nodeModule.isBuiltin(request)) return undefined
        const cached: string = `${directory}\0${request}\0${conditions[1]}`
        if (resolved.has(cached)) return resolved.get(cached)
        let file: string | undefined
        if (path.isAbsolute(request) || /^\.\.?([\\/]|$)/.test(request)) {
            const target: string = path.resolve(directory, request)
            if (keyOf(target) !== undefined) file = asFile(target) ?? asDirectory(target) ?? missing(request, from)
        } else if (request.startsWith('#')) {
            const scope = scopeOf(directory)
            const target: string | undefined = scope && scope.manifest.imports && typeof scope.manifest.imports === 'object' ? mapped(scope.manifest.imports, request, conditions) : undefined
            if (target === undefined) missing(request, from)
            file = target!.startsWith('./') ? existing(path.join(scope!.directory, target!), request, from) : resolve(target, scope!.directory, conditions, from)
        } else {
            const parts: string[] = request.split('/')
            const name: string = request.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
            const subpath: string = request.slice(name.length + 1)
            //The package naming itself
            const scope = scopeOf(directory)
            const self: string | undefined = scope && scope.manifest.name === name && scope.manifest.exports != null ? exported(scope.manifest.exports, subpath, conditions) : undefined
            if (self !== undefined) file = existing(path.join(scope!.directory, self), request, from)
            for (let at: string = directory; file === undefined && keyOf(at) !== undefined; at = path.dirname(at)) {
                if (path.basename(at) !== 'node_modules') {
                    const base: string = path.join(at, 'node_modules', name)
                    const manifest: Record<string, any> | null = manifestOf(base)
                    if (manifest && manifest.exports != null) {
                        const target: string | undefined = exported(manifest.exports, subpath, conditions)
                        file = existing(path.join(base, target ?? missing(request, from)), request, from)
                    } else {
                        const target: string = subpath ? path.join(base, subpath) : base
                        file = asFile(target) ?? asDirectory(target)
                    }
                }
                if (path.dirname(at) === at) break
            }
        }
        resolved.set(cached, file)
        return file
    }

    const json: Map<string, unknown> = new Map()
    //A file of the directories: its module from the table (a script), its data from the disk (JSON), its addon from the disk
    const load = (file: string): unknown => {
        const key: string = keyOf(file)!
        if (own(files, key)) return files[key]()
        if (file.endsWith('.json')) {
            if (!json.has(key)) json.set(key, JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')))
            return json.get(key)
        }
        if (file.endsWith('.node')) return fallback(file)
        throw Object.assign(new Error(`${file} is in a directory of the resources declared as code (lakutata.resources), but it is not compiled into the executable: it was not a script (.js, .cjs, .mjs) of the directory when the application was built`), {code: 'MODULE_NOT_FOUND'})
    }
    //Whether a file is an ES module, as node tells (its extension, the type of its package)
    const isModule = (file: string): boolean => file.endsWith('.mjs') || (file.endsWith('.js') && scopeOf(path.dirname(file))?.manifest.type === 'module')
    //The namespace import() gives: the module of an ES module, the exports of a CommonJS module as its default
    const namespaceOf = (exports: any, module: boolean): unknown => module ? exports :
        exports && (typeof exports === 'object' || typeof exports === 'function') ? Object.assign({}, exports, {default: exports}) : {default: exports}

    const requires: Map<string, NodeJS.Require> = new Map()
    //The require of a file of the directories
    const requireOf = (from: string): NodeJS.Require => {
        const known: NodeJS.Require | undefined = requires.get(from)
        if (known) return known
        const directory: string = path.dirname(from)
        const require = ((request: string): unknown => {
            const file: string | undefined = resolve(request, directory, REQUIRE, from)
            return file === undefined ? fallback(request) : load(file)
        }) as NodeJS.Require
        require.resolve = ((request: string, options?: { paths?: string[] }): string => {
            for (const at of options?.paths ?? [directory]) {
                const file: string | undefined = resolve(request, path.resolve(at), REQUIRE, from)
                if (file !== undefined) return file
            }
            return fallback.resolve(request, options)
        }) as NodeJS.RequireResolve
        require.resolve.paths = (request: string): string[] | null => fallback.resolve.paths ? fallback.resolve.paths(request) : null
        require.cache = fallback.cache
        require.main = fallback.main
        require.extensions = fallback.extensions
        requires.set(from, require)
        return require
    }
    //An absolute path or a file URL into the directories
    const intoDirectories = (request: unknown): string | undefined => {
        const text: string | undefined = request instanceof URL ? request.href : typeof request === 'string' ? request : undefined
        if (text === undefined || !(text.startsWith('file:') || path.isAbsolute(text))) return undefined
        const file: string = text.startsWith('file:') ? url.fileURLToPath(text) : path.resolve(text)
        return keyOf(file) !== undefined ? file : undefined
    }

    return {
        file: fileOf,
        dir: (key: string): string => path.dirname(fileOf(key)),
        url: (key: string): string => url.pathToFileURL(fileOf(key)).href,
        require: (key: string): NodeJS.Require => requireOf(fileOf(key)),
        import: (key: string, request: unknown): Promise<unknown> => {
            const from: string = fileOf(key)
            return Promise.resolve().then((): unknown => {
                const file: string | undefined = resolve(request, path.dirname(from), IMPORT, from)
                return file === undefined ? namespaceOf(fallback(String(request instanceof URL ? request.href : request)), false) : namespaceOf(load(file), isModule(file))
            })
        },
        disk: (key: string): unknown => fallback(fileOf(key)),
        createRequire: (from: string | URL): NodeJS.Require => {
            const text: string = from instanceof URL ? from.href : String(from)
            const file: string = text.startsWith('file:') ? url.fileURLToPath(text) : path.resolve(text)
            //A directory (a path ending with a separator): the requests are resolved from it
            const named: string = /[\\/]$/.test(text) ? path.join(file, 'index.js') : file
            return keyOf(named) !== undefined ? requireOf(named) : nodeModule.createRequire(from)
        },
        top: (request: unknown, given: NodeJS.Require): unknown => {
            const file: string | undefined = intoDirectories(request)
            if (file === undefined) return given(request as string)
            return load(asFile(file) ?? asDirectory(file) ?? missing(String(request), file))
        },
        topResolve: (request: unknown, options: { paths?: string[] } | undefined, given: NodeJS.Require): string => {
            const file: string | undefined = intoDirectories(request)
            if (file === undefined) return given.resolve(request as string, options)
            return asFile(file) ?? asDirectory(file) ?? missing(String(request), file)
        }
    }
}

/**
 * The source given to the top of the bundle of an application compiled by Bun with directories declared as code, after the
 * require loading the native packages: its require given an absolute path (or a file URL) into the directories loads the
 * module from the executable (the modules of the application loading them by paths known at run time only)
 */
export function codeBanner(): string {
    return 'var require=(function(p){var c=function(){return globalThis[Symbol.for("lakutata.code")]},r=function(i){var t=c();return t?t.top(i,p):p(i)};Object.assign(r,p);r.resolve=function(i,o){var t=c();return t?t.topResolve(i,o,p):p.resolve(i,o)};r.resolve.paths=p.resolve.paths;r.lakutataCodeRequire=p;return r})(require);\n'
}
