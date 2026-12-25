import {createHash} from 'node:crypto'
import {existsSync, readdirSync, readFileSync, realpathSync, statSync, type Stats} from 'node:fs'
import {mkdir, readFile, rm, symlink, writeFile} from 'node:fs/promises'
import {createRequire, isBuiltin} from 'node:module'
import path from 'node:path'
import {gzipSync} from 'node:zlib'
import type {BuildResult, Message, Plugin, PluginBuild} from 'esbuild'
import {computedRequiresAt, isFromModule, isPackageFileOfTree, parseModule, stringsOf, UnparsedModuleError, walk} from './Files.js'
import {rewriteLoaders, rewriteModuleRequires} from './Loaders.js'

/**
 * A file of the native tree: its path in the tree ("/" separated) and where it is read, or its content (a script of a
 * worker, bundled)
 */
export type NativeFile = {
    path: string
    source: string
    mode: number
    content?: Buffer
}

/**
 * The content of a file of the native tree
 * @param file
 */
function contentOf(file: NativeFile): Buffer {
    return file.content ?? readFileSync(file.source)
}

/**
 * A link of the native tree to a directory of the tree, as the links of the node_modules (pnpm, the workspaces)
 */
export type NativeLink = {
    path: string
    target: string
}

/**
 * The native addons of an application and what they need at run time, which cannot be bundled: their packages (and
 * the packages they load), laid out as node lays them out, loaded from the disk.
 * The tree is the layout of the packages from the directory of their node_modules (the project, the workspace): node
 * finds them there as it finds them in the project; the links of the tree are the ones of the project (the packages of
 * the workspace, pnpm) and the packages the application loads which are not in its node_modules. The addons loaded by the
 * application itself are in .lakutata/addons
 */
export type NativeTree = {
    /**
     * The packages the application loads from the tree
     */
    modules: string[]
    files: NativeFile[]
    links: NativeLink[]
    /**
     * The hash of the tree, which names the directory it is extracted into
     */
    hash: string
    /**
     * The directories of the packages whose scripts are compiled by Bun (--compile), by their keys: their native files
     */
    packages?: Record<string, string>
}

/**
 * The options of the collector of the native addons
 */
export type NativeCollectorOptions = {
    /**
     * Whether the application is compiled by Bun (--compile): the packages holding addons are bundled too, their scripts
     * compiled, and their native files are in the tree without their scripts, laid out as node lays them out
     */
    compile?: boolean
    /**
     * The addons declared for the packages whose loaders the builder does not follow (lakutata.addons of the
     * package.json), by package: their files from the directory of the package, the first one found loaded
     */
    declared?: Record<string, string[]>
}

/**
 * The index of a packed native tree
 */
export type NativeIndex = {
    hash: string
    files: { path: string, offset: number, size: number, mode: number }[]
    links: NativeLink[]
}

/**
 * Whether a package is the framework, or built on it (it depends on it)
 * @param manifest
 */
function sharesFramework(manifest: Record<string, any>): boolean {
    const name: string = String(manifest.name ?? '')
    if (name === 'lakutata' || name.startsWith('@lakutata/')) return true
    return ['dependencies', 'peerDependencies', 'optionalDependencies'].some((field: string): boolean => !!manifest[field] && ('lakutata' in manifest[field] || '@lakutata/core' in manifest[field]))
}

/**
 * The shared libraries: the addons, and the libraries they are linked with (sharp and libvips)
 */
const ADDON: RegExp = /\.node$/
const LIBRARY: RegExp = /\.(node|dylib|dll|so)$|\.so\.\d+(\.\d+)*$/

/**
 * The flag of the resolutions made by the plugins themselves (build.resolve), which the plugin of the native packages leaves
 */
export const NATIVE_RESOLVING: string = 'lakutataNativeResolving'

/**
 * The modules of Bun (bun:sqlite, bun:ffi): provided by its runtime
 */
const BUN_MODULE: RegExp = /^bun:/

/**
 * The files of the packages node never loads: their types, their source maps, their sources in TypeScript, their
 * documentation, the sources and the objects of their addons in C and C++ (better-sqlite3 holds the source of SQLite)
 */
const UNUSED: RegExp = /\.(d\.[cm]?ts|[cm]?ts|map|md|markdown|c|cc|cpp|cxx|h|hh|hpp|hxx|o|obj|a|lib|exp|pdb|ilk)$/i

/**
 * The files of the builds of the addons in build/ (node-gyp, CMake), which node never loads: their makefiles, their
 * configurations, their objects and their dependency files; the addons and their libraries are kept
 */
const BUILD_FILES: RegExp = /^build\/(?:.*\/)?(?:\.deps|obj|obj\.target|CMakeFiles)\/|^build\/(?:.*\/)?(?:Makefile|[^/]+\.mk|config\.gypi|gyp-(?:mac|win)-tool|CMakeCache\.txt|cmake_install\.cmake|build\.ninja|\.ninja_deps|\.ninja_log|compile_commands\.json|[^/]+\.(?:vcxproj|vcxproj\.filters|sln|tlog))$/

/**
 * The JavaScript files, which a package keeps when they are loaded (traced)
 */
const SCRIPT: RegExp = /\.[cm]?js$/

/**
 * The modules which may make their require by createRequire(import.meta.url), which are parsed (in the bundle, it is the
 * require of the bundle)
 */
const MODULE_REQUIRE: RegExp = /\bcreateRequire\b/

type PackageInfo = {
    root: string
    name: string
    manifest: Record<string, any>
    addons: boolean
    libraries: boolean
}

/**
 * The name of the package of a module specifier ("@scope/name/sub/path" → "@scope/name"), undefined for a path
 * @param specifier
 */
export function specifierPackage(specifier: string): string | undefined {
    if (specifier.startsWith('.') || path.isAbsolute(specifier)) return undefined
    const parts: string[] = specifier.split('/')
    return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

/**
 * The files of a package directory, without the packages it holds (node_modules)
 * @param directory
 */
function packageFiles(directory: string): string[] {
    const files: string[] = []
    const walk = (current: string): void => {
        for (const entry of readdirSync(current, {withFileTypes: true})) {
            if (entry.name === 'node_modules') continue
            const file: string = path.join(current, entry.name)
            let stats: Stats
            try {
                stats = statSync(file)
            } catch {
                //A broken link
                continue
            }
            if (stats.isDirectory()) walk(file)
            else if (stats.isFile()) files.push(file)
        }
    }
    walk(directory)
    return files
}

/**
 * The directories node looks a package up in from a directory of the tree, the nearest first
 * @param directory
 * @param name
 */
function lookupDirectories(directory: string, name: string): string[] {
    const parts: string[] = directory.split('/')
    const lookups: string[] = []
    for (let index: number = parts.length; index >= 0; index--) {
        const prefix: string[] = parts.slice(0, index)
        if (prefix.at(-1) === 'node_modules') continue
        lookups.push([...prefix, 'node_modules', name].join('/'))
    }
    return lookups
}

/**
 * Whether what esbuild warns of on a line of a module (traced: it was given the file as it is) may load a file of its
 * package by a path from the module: a require it cannot follow whose argument is built from the place of the module
 * (require(path.join(__dirname, name))), or for the other warnings a node of the line built from it (import.meta in the
 * CommonJS bundle). A require not found on the line, and a module the parser does not read, are taken as loading one
 * @param file the module
 * @param warning
 */
function loadsFromModuleAt(file: string, warning: Message): boolean {
    let program: any
    try {
        program = parseModule(readFileSync(file, 'utf8'), file)
    } catch {
        return true
    }
    const line: number = warning.location!.line
    if (warning.id === 'unsupported-require-call') {
        const calls: any[] = computedRequiresAt(program, line)
        return !calls.length || calls.some((call: any): boolean => call.arguments.some(isFromModule))
    }
    let found: boolean = false
    walk(program, (node: any): boolean => {
        if (found || node.loc.start.line > line || node.loc.end.line < line) return false
        //A node of the line: it, and the nodes it holds
        if (node.loc.start.line !== line) return true
        found = isFromModule(node)
        return false
    })
    return found
}

/**
 * Find the native addons of an application while it is bundled: the packages holding addons (and the packages loading
 * them with computed paths, such as sharp) are left out of the bundle and gathered, with the packages they load, into
 * a native tree; the addons of the application itself are loaded from the tree
 */
export class NativeCollector {

    protected readonly packages: Map<string, PackageInfo | undefined> = new Map()

    protected readonly roots: Map<string, string | undefined> = new Map()

    /**
     * The packages left out of the bundle, by the name the application loads them with, and the files it loads
     */
    protected readonly externals: Map<string, { root: string, entries: Set<string> }> = new Map()

    /**
     * The addons of the application itself, by their key in the tree
     */
    protected readonly addons: Map<string, string> = new Map()

    /**
     * The files of the packages of the tree which are loaded, by package (traced)
     */
    protected readonly loaded: Map<string, Set<string>> = new Map()

    /**
     * The packages of the tree kept as a whole: the ones which are not traced, the ones loading their files by paths
     * esbuild cannot follow
     */
    protected readonly whole: Set<string> = new Set()

    /**
     * The packages each package of the tree requires, by their names (traced)
     */
    protected readonly required: Map<string, Map<string, string>> = new Map()

    /**
     * The packages whose native files are in the tree with them (--compile), by their keys
     */
    protected readonly keyed: Map<string, string> = new Map()

    /**
     * The sources given to esbuild for the modules it loaded rewritten, by their files: the ones its warnings are about
     */
    protected readonly sources: Map<string, string> = new Map()

    /**
     * @param project the directory of the project, whose files are bundled
     * @param options
     */
    constructor(protected readonly project: string, protected readonly options: NativeCollectorOptions = {}) {
        this.project = realpathSync(project)
    }

    /**
     * Whether a package is one of the others, neither the project nor a package sharing the framework
     * @param root
     */
    protected isThirdParty(root: string | undefined): root is string {
        if (!root || root === this.project) return false
        const info: PackageInfo | undefined = this.package(root)
        return !!info && !sharesFramework(info.manifest)
    }

    /**
     * The key of a directory of a package whose native files are in the tree with it (--compile): a package holding
     * addons or libraries which does not share the framework; undefined for the others
     * @param directory
     * @returns @package/<key of the package>/<path of the directory in it>
     */
    public packageKeyOf(directory: string): string | undefined {
        if (!this.options.compile) return undefined
        //The package of the directory: the nearest one holding it
        const root: string | undefined = this.packageRoot(path.join(directory, 'package.json'))
        if (!this.isThirdParty(root)) return undefined
        const info: PackageInfo = this.package(root)!
        if (!info.addons && !info.libraries) return undefined
        const key: string = createHash('sha256').update(root).digest('hex').slice(0, 16)
        this.keyed.set(key, root)
        const relative: string = path.relative(root, directory).split(path.sep).join('/')
        return ['@package', key, ...relative ? [relative] : []].join('/')
    }

    /**
     * The addon declared for the package of a module (lakutata.addons): the first of its files found
     * @param root the directory of the package
     */
    protected declaredAddon(root: string): string | undefined {
        const name: string = this.package(root)!.name
        const candidates: string[] | undefined = this.options.declared?.[name]
        if (!candidates) return undefined
        const found: string | undefined = candidates.map((candidate: string): string => path.resolve(root, candidate)).find((file: string): boolean => existsSync(file))
        if (!found) throw new Error(`${name}: none of the native addons declared for it (lakutata.addons of the package.json: ${candidates.join(', ')}) is in ${root}`)
        return found
    }

    /**
     * The requires esbuild cannot follow in the packages holding addons, in an application compiled by Bun: what they
     * load is known at run time only, from the directory of their module, which the executable is not in. In a package
     * whose dependencies hold the addons, the ones of a file of the package by its path (its requires by the names of
     * the packages load their native files from the tree). The paths from the module the builder rewrote to the files of
     * the tree are followed
     * @param warnings the warnings of the bundles (unsupported-require-call)
     * @returns the errors, one by require
     */
    public unfollowedLoads(warnings: Message[]): string[] {
        const errors: Set<string> = new Set()
        for (const warning of warnings) {
            if (warning.id !== 'unsupported-require-call' || !warning.location) continue
            const absolute: string = path.resolve(warning.location.file)
            const file: string = existsSync(absolute) ? realpathSync(absolute) : absolute
            const root: string | undefined = this.packageRoot(file)
            if (!this.isThirdParty(root)) continue
            const info: PackageInfo = this.package(root)!
            if (this.options.declared?.[info.name]) continue
            if (!info.addons && !this.dependencies(root).some(({root: dependency}): boolean => !!this.package(dependency)?.addons)) continue
            //The requires of the line, in the source esbuild was given (the module as it was rewritten)
            const source: string = this.sources.get(file) ?? readFileSync(file, 'utf8')
            const found: any[] = computedRequiresAt(parseModule(source, file), warning.location.line)
            //The paths of the files of the package from its module, rewritten to their paths in the tree
            //(require(path.join(__dirname, 'build', 'Release', 'addon.node'))): the requires load them from there
            const calls: any[] = found.filter((call: any): boolean => !isPackageFileOfTree(call.arguments[0]))
            if (found.length && !calls.length) continue
            //A package without addons whose dependencies have some: the loads of its own files only
            const loads: any[] = info.addons ? calls : calls.filter((call: any): boolean => call.arguments.some(isFromModule))
            if (!info.addons && calls.length && !loads.length) continue
            const written: string = loads.length ? source.slice(loads[0].start, loads[0].end) : warning.location.lineText.trim()
            errors.add(`${info.name}: ${path.relative(root, file).split(path.sep).join('/')}:${warning.location.line} loads a module by a path known at run time only (${written.slice(0, 100).trim()}), which the builder cannot compile into the executable: declare the native addon it loads in lakutata.addons of the package.json, {"${info.name}": "<the path of its .node file from the directory of the package>"}`)
        }
        return [...errors]
    }

    /**
     * The directory of the package a file belongs to: the nearest directory with a named package.json
     * @param file
     */
    protected packageRoot(file: string): string | undefined {
        let directory: string = path.dirname(file)
        const visited: string[] = []
        let found: string | undefined
        while (true) {
            if (this.roots.has(directory)) {
                found = this.roots.get(directory)
                break
            }
            visited.push(directory)
            const manifest: string = path.join(directory, 'package.json')
            if (existsSync(manifest)) {
                try {
                    if (JSON.parse(readFileSync(manifest, 'utf8')).name) {
                        found = directory
                        break
                    }
                } catch {
                    //Not a package.json of a package
                }
            }
            const parent: string = path.dirname(directory)
            if (parent === directory) break
            directory = parent
        }
        for (const entry of visited) this.roots.set(entry, found)
        return found
    }

    /**
     * A package: its manifest and whether it holds addons or shared libraries
     * @param root
     */
    protected package(root: string): PackageInfo | undefined {
        if (!this.packages.has(root)) {
            let info: PackageInfo | undefined
            try {
                const manifest: Record<string, any> = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
                const files: string[] = packageFiles(root)
                info = {
                    root: root,
                    name: manifest.name,
                    manifest: manifest,
                    addons: files.some((file: string): boolean => ADDON.test(file)),
                    libraries: files.some((file: string): boolean => LIBRARY.test(file))
                }
            } catch {
                info = undefined
            }
            this.packages.set(root, info)
        }
        return this.packages.get(root)
    }

    /**
     * The dependencies of a package, as node finds them from it: the path looked up (a link with pnpm) and the package
     * @param root
     */
    protected dependencies(root: string): { name: string, lookup: string, root: string }[] {
        const manifest: Record<string, any> = this.package(root)?.manifest ?? {}
        const names: Set<string> = new Set(Object.keys({...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies}))
        const found: { name: string, lookup: string, root: string }[] = []
        for (const name of names) {
            let directory: string = root
            while (true) {
                const lookup: string = path.join(directory, 'node_modules', name)
                if (existsSync(path.join(lookup, 'package.json'))) {
                    found.push({name: name, lookup: lookup, root: realpathSync(lookup)})
                    break
                }
                const parent: string = path.dirname(directory)
                if (parent === directory) break
                directory = parent
            }
        }
        return found
    }

    /**
     * Whether a package is left out of the bundle: it holds addons, or one of its dependencies does (it loads them,
     * with computed paths often), and it is neither the project nor a package sharing the framework
     * @param root
     */
    protected isNative(root: string | undefined): root is string {
        //Compiled by Bun: the scripts of every package are compiled, their native files are in the tree with them
        if (this.options.compile || !root || root === this.project) return false
        const info: PackageInfo | undefined = this.package(root)
        if (!info) return false
        //A package of the framework, or built on it, shares it with the application: bundled with it (one copy of its
        //classes, its container), its native dependencies loaded by their names, which the bundler follows, and its own
        //addons loaded from the tree (a require of the addon, or a path from its module: the bundler follows both)
        if (sharesFramework(info.manifest)) return false
        if (info.addons) return true
        return this.dependencies(root).some(({root: dependency}): boolean => !!this.package(dependency)?.addons)
    }

    /**
     * The package sharing the framework and holding addons a file belongs to: bundled with the application, the paths
     * to its own directories ship their native files (its addons, its manifest, its data)
     * @param file
     * @returns its directory, undefined for a file of another package
     */
    public addonPackageOf(file: string): string | undefined {
        const root: string | undefined = this.packageRoot(file)
        if (!root || root === this.project) return undefined
        const info: PackageInfo | undefined = this.package(root)
        //Compiled by Bun: every package holding addons is bundled with the application
        return info?.addons && (sharesFramework(info.manifest) || this.options.compile) ? root : undefined
    }

    /**
     * The native files of a directory of a package holding addons: the files node loads at run time (its addons, its
     * libraries, its manifest, its data), without its scripts (bundled) and what node never loads
     * @param root the directory of the package
     * @param directory
     */
    public nativeFilesOf(root: string, directory: string): string[] {
        const cargo: boolean = existsSync(path.join(root, 'Cargo.toml'))
        return packageFiles(directory).filter((file: string): boolean => {
            const relative: string = path.relative(root, file).split(path.sep).join('/')
            return !SCRIPT.test(file) && !UNUSED.test(file) && !BUILD_FILES.test(relative) && !(cargo && relative.startsWith('target/'))
        })
    }

    /**
     * The addons of the packages sharing the framework bundled with the application which are not shipped: none of
     * their addons is loaded by a require or a path the bundler follows (they would not be found at run time)
     * @param inputs the files bundled
     * @param shipped the files of the tree (the addons loaded by a require, the files read by a path from a module)
     * @returns the warnings, one by package
     */
    public unshippedAddons(inputs: Iterable<string>, shipped: Iterable<string>): string[] {
        const files: Set<string> = new Set([...shipped, ...this.addons.values()])
        const roots: Set<string> = new Set()
        for (const input of inputs) {
            const root: string | undefined = this.packageRoot(input)
            if (root && root !== this.project) roots.add(root)
        }
        const warnings: string[] = []
        for (const root of [...roots].sort()) {
            const info: PackageInfo | undefined = this.package(root)
            if (!info?.addons || !sharesFramework(info.manifest)) continue
            const addons: string[] = packageFiles(root).filter((file: string): boolean => ADDON.test(file))
            if (addons.some((addon: string): boolean => files.has(addon))) continue
            warnings.push(`${info.name}: its native addon (${addons.map((addon: string): string => path.relative(root, addon).split(path.sep).join('/')).join(', ')}) is not shipped: the bundler does not follow how it is loaded. A package built on the framework is bundled with the application: load its addon by a require (require('./build/Release/addon.node')) or by a path from its module (path.join(__dirname, 'prebuilds', \`\${process.platform}-\${process.arch}\`, 'addon.node'), new URL('./addon.node', import.meta.url))`)
        }
        return warnings
    }

    /**
     * Resolve an import as esbuild does
     * @param build
     * @param args
     */
    protected async resolve(build: PluginBuild, args: { path: string, kind: any, resolveDir: string, importer: string }): Promise<string | undefined> {
        const result = await build.resolve(args.path, {kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: {[NATIVE_RESOLVING]: true}})
        return result.errors.length || result.external || !result.path ? undefined : realpathSync(result.path)
    }

    /**
     * Whether a package is an optional dependency of the package of a module: an optional peer dependency
     * (peerDependenciesMeta) or an optional dependency
     * @param specifier
     * @param importer
     */
    protected isOptionalOf(specifier: string, importer: string): boolean {
        const name: string | undefined = specifierPackage(specifier)
        const root: string | undefined = name && importer ? this.packageRoot(existsSync(importer) ? realpathSync(importer) : importer) : undefined
        const manifest: Record<string, any> | undefined = root ? this.package(root)?.manifest : undefined
        return !!name && !!manifest && (!!manifest.peerDependenciesMeta?.[name]?.optional || !!manifest.optionalDependencies?.[name])
    }

    /**
     * The plugin of the bundle: the native packages are external, the addons of the application are loaded from the tree
     * @param transforms the transformations of the sources of the modules (the paths of the workers), giving their new
     * source or undefined
     */
    public plugin(transforms: ((source: string, file: string) => string | undefined)[] = []): Plugin {
        return {
            name: 'lakutata-native',
            setup: (build: PluginBuild): void => {
                build.onResolve({filter: /.*/}, async (args) => {
                    if (args.pluginData?.[NATIVE_RESOLVING] || isBuiltin(args.path) || args.kind === 'entry-point') return undefined
                    //The modules of Bun (bun:sqlite): it provides them, node throws when they are loaded
                    if (BUN_MODULE.test(args.path)) return {path: args.path, external: true}
                    const file: string | undefined = await this.resolve(build, args)
                    //An optional dependency of the package importing it, not installed: left out, it throws when it is
                    //loaded at run time, as without the bundle (the drivers of the stores the application does not use)
                    if (!file) return this.isOptionalOf(args.path, args.importer) ? {path: args.path, external: true} : undefined
                    const root: string | undefined = this.packageRoot(file)
                    if (this.isNative(root)) {
                        const name: string | undefined = specifierPackage(args.path)
                        if (!name) throw new Error(`${args.importer} loads ${args.path} of the native package ${this.package(root)!.name} by its path: load it by its name`)
                        const external = this.externals.get(name) ?? {root: root, entries: new Set<string>()}
                        external.entries.add(file)
                        //The bundle is CommonJS: the require of the run loads the file of the require condition
                        if (args.kind !== 'require-call') {
                            const required: string | undefined = await this.resolve(build, {...args, kind: 'require-call'})
                            if (required) external.entries.add(required)
                        }
                        this.externals.set(name, external)
                        return {path: args.path, external: true}
                    }
                    if (ADDON.test(file)) {
                        //Compiled by Bun: the addon of a package is in the tree with the package, where its libraries are
                        const owner: string | undefined = this.packageKeyOf(path.dirname(file))
                        if (owner) return {path: `${owner}/${path.basename(file)}`, namespace: 'lakutata-native'}
                        const key: string = `.lakutata/addons/${createHash('sha256').update(file).digest('hex').slice(0, 16)}-${path.basename(file)}`
                        this.addons.set(key, file)
                        return {path: key, namespace: 'lakutata-native'}
                    }
                    return undefined
                })
                //The requires of the ES modules are the one of the bundle: esbuild follows what they load (the addons)
                build.onLoad({filter: /\.(c|m)?js$/}, async (args) => {
                    const original: string = await readFile(args.path, 'utf8')
                    //The rewrites of the module, by its syntax tree; undefined when it makes none
                    const rewrite = (given: string): string | undefined => {
                        let source: string = given
                        let changed: boolean = false
                        const required: string | undefined = MODULE_REQUIRE.test(source) ? rewriteModuleRequires(source, args.path) : undefined
                        if (required !== undefined) {
                            source = required
                            changed = true
                        }
                        //Compiled by Bun: the addons the loaders of the packages find at run time are loaded by their files
                        const root: string | undefined = this.options.compile ? this.packageRoot(args.path) : undefined
                        if (this.isThirdParty(root)) {
                            const rewritten: string | undefined = rewriteLoaders(source, args.path, this.declaredAddon(root))
                            if (rewritten !== undefined) {
                                source = rewritten
                                changed = true
                            }
                        }
                        for (const transform of transforms) {
                            const transformed: string | undefined = transform(source, args.path)
                            if (transformed === undefined) continue
                            source = transformed
                            changed = true
                        }
                        return changed ? source : undefined
                    }
                    let source: string | undefined
                    try {
                        source = rewrite(original)
                    } catch (error) {
                        if (!(error instanceof UnparsedModuleError)) throw error
                        //A syntax the parser does not know yet (the decorators of JavaScript): lowered by esbuild, then
                        //rewritten by its tree; given to esbuild lowered, the lines of its warnings are the ones parsed
                        const lowered: string = (await build.esbuild.transform(original, {loader: 'js', sourcefile: args.path, supported: {decorators: false}})).code
                        source = rewrite(lowered) ?? lowered
                    }
                    if (source === undefined) return undefined
                    this.sources.set(realpathSync(args.path), source)
                    return {contents: source, loader: 'js', resolveDir: path.dirname(args.path)}
                })
                //The addons of the application are loaded by the require of the bundle, from the extracted tree
                build.onLoad({filter: /.*/, namespace: 'lakutata-native'}, (args) => ({
                    contents: `module.exports = require.lakutataNative(${JSON.stringify(args.path)})`,
                    loader: 'js'
                }))
            }
        }
    }

    /**
     * The packages a native package loads at run time: the JavaScript it requires (followed by esbuild), the packages of
     * shared libraries it depends on (the libraries linked with its addons), and the native packages it loads
     * @param build the build function of esbuild
     * @param root
     * @param entries the files of the package which are loaded
     * @param included the packages of the tree
     */
    protected async trace(build: typeof import('esbuild').build, root: string, entries: Set<string>, included: Set<string>): Promise<void> {
        const pending: { root: string, entries: Set<string> }[] = [{root: root, entries: entries}]
        const traced: Set<string> = new Set()
        while (pending.length) {
            const current = pending.shift()!
            const key: string = `${current.root}\0${[...current.entries].sort().join('\0')}`
            if (traced.has(key)) continue
            traced.add(key)
            included.add(current.root)
            //A package esbuild cannot trace (a glob of its requires matching nothing) is kept as a whole
            const result: BuildResult<{ metafile: true }> | undefined = await build({
                entryPoints: [...current.entries],
                bundle: true,
                write: false,
                //Not written: a package loaded by several of its files is several entries, which need a directory
                outdir: path.join(current.root, '.lakutata-trace'),
                metafile: true,
                platform: 'node',
                format: 'cjs',
                conditions: this.options.compile ? ['bun'] : [],
                logLevel: 'silent',
                //The addons are loaded at run time (the paths of their globs may match nothing: sharp built from its sources)
                external: ['*.node'],
                //Reported in the node_modules too: the requires it cannot follow
                logOverride: {'unsupported-require-call': 'warning'},
                plugins: [{
                    name: 'lakutata-native-trace',
                    setup: (trace: PluginBuild): void => {
                        trace.onResolve({filter: /.*/}, async (args) => {
                            if (args.pluginData?.[NATIVE_RESOLVING] || isBuiltin(args.path) || args.kind === 'entry-point') return undefined
                            if (BUN_MODULE.test(args.path)) return {path: args.path, external: true}
                            const file: string | undefined = await this.resolve(trace, args)
                            //The requires which cannot be followed (computed paths) are left to the run time
                            if (!file || ADDON.test(file)) return {path: args.path, external: true}
                            const dependency: string | undefined = this.packageRoot(file)
                            //The package it requires by this name (the ones it does not declare too)
                            const name: string | undefined = specifierPackage(args.path)
                            const importer: string | undefined = args.importer ? this.packageRoot(realpathSync(args.importer)) : undefined
                            if (name && importer && dependency && importer !== dependency) this.requires(importer).set(name, dependency)
                            if (dependency !== current.root && this.isNative(dependency)) {
                                pending.push({root: dependency, entries: new Set([file])})
                                return {path: args.path, external: true}
                            }
                            return undefined
                        })
                    }
                }]
            }).catch((): undefined => undefined)
            if (!result) this.whole.add(current.root)
            for (const input of Object.keys(result?.metafile.inputs ?? {})) {
                const file: string = realpathSync(path.resolve(input))
                const dependency: string | undefined = this.packageRoot(file)
                if (!dependency || dependency === this.project) continue
                included.add(dependency)
                const files: Set<string> = this.loaded.get(dependency) ?? new Set()
                this.loaded.set(dependency, files.add(file))
            }
            //The packages loading their files by paths esbuild cannot follow are kept as a whole
            for (const warning of result?.warnings ?? []) {
                if (!warning.location) continue
                const file: string = realpathSync(path.resolve(warning.location.file))
                const dependency: string | undefined = this.packageRoot(file)
                if (dependency && !this.whole.has(dependency) && loadsFromModuleAt(file, warning)) this.whole.add(dependency)
            }
            //The packages it declares which its code names: the ones it loads by requires esbuild does not follow
            //(createRequire(import.meta.url)('node-gyp-build')), not the ones installing it (node-gyp, prebuild-install).
            //Named by the string values of its modules; a module the parser does not read names them all
            const strings: Set<string> = new Set()
            let namesAll: boolean = false
            for (const file of (result ? Object.keys(result.metafile.inputs).map((input: string): string => realpathSync(path.resolve(input))) : packageFiles(current.root))) {
                if (this.packageRoot(file) !== current.root || !SCRIPT.test(file)) continue
                try {
                    for (const text of stringsOf(parseModule(readFileSync(file, 'utf8'), file))) strings.add(text)
                } catch {
                    namesAll = true
                }
            }
            for (const dependency of this.dependencies(current.root)) {
                if (dependency.root === this.project || included.has(dependency.root)) continue
                if (!namesAll && !strings.has(dependency.name)) continue
                let entry: string | undefined
                try {
                    entry = createRequire(path.join(current.root, 'package.json')).resolve(dependency.name)
                } catch {
                    //A package without a CommonJS entry: kept as a whole
                }
                if (entry && !isBuiltin(entry)) pending.push({root: dependency.root, entries: new Set([realpathSync(entry)])})
                else {
                    included.add(dependency.root)
                    this.whole.add(dependency.root)
                }
            }
        }
        //The packages of the shared libraries (the addons of the platform packages, the libraries they are linked with)
        const libraries: string[] = [...included]
        while (libraries.length) {
            for (const {root: dependency} of this.dependencies(libraries.pop()!)) {
                if (!included.has(dependency) && this.package(dependency)?.libraries) {
                    included.add(dependency)
                    libraries.push(dependency)
                }
            }
        }
    }

    /**
     * The packages a package requires, by their names
     * @param root
     */
    protected requires(root: string): Map<string, string> {
        const required: Map<string, string> = this.required.get(root) ?? new Map()
        this.required.set(root, required)
        return required
    }

    /**
     * The layout of the packages of the tree, without links (as npm installs them, the tree is moved, copied, archived
     * and installed as it is): the packages the application loads in node_modules, the packages each package requires
     * (traced) or declares where node finds them from it: shared when node finds the same package, at the top when its
     * name is free there, else in the node_modules of the package
     * @param included the packages of the tree
     * @return the packages by their directories in the tree
     */
    protected layout(included: Set<string>): Map<string, string> {
        const placed: Map<string, string> = new Map()
        const queue: string[] = []
        const place = (directory: string, root: string): unknown => queue.push(placed.set(directory, root) && directory)
        const drain = (): void => {
            while (queue.length) {
                const directory: string = queue.shift()!
                const root: string = placed.get(directory)!
                const needed: Map<string, string> = new Map(this.required.get(root))
                for (const dependency of this.dependencies(root)) {
                    if (included.has(dependency.root) && !needed.has(dependency.name)) needed.set(dependency.name, dependency.root)
                }
                for (const [name, dependency] of [...needed].sort(([a], [b]): number => a.localeCompare(b))) {
                    if (dependency === root || !included.has(dependency)) continue
                    const found: string | undefined = lookupDirectories(directory, name).find((lookup: string): boolean => placed.has(lookup))
                    if (found !== undefined && placed.get(found) === dependency) continue
                    place(found === undefined ? `node_modules/${name}` : `${directory}/node_modules/${name}`, dependency)
                }
            }
        }
        for (const [name, {root}] of [...this.externals].sort(([a], [b]): number => a.localeCompare(b))) place(`node_modules/${name}`, root)
        drain()
        //The packages reached otherwise (by the libraries of a package): at the top
        const reached: Set<string> = new Set(placed.values())
        for (const root of [...included].sort()) {
            const name: string | undefined = this.package(root)?.name
            if (reached.has(root) || !name || placed.has(`node_modules/${name}`)) continue
            place(`node_modules/${name}`, root)
        }
        drain()
        return placed
    }

    /**
     * The files of a package of the tree which are loaded at run time, without the ones node never loads (UNUSED): the
     * packages of shared libraries (which find their addons by computed paths), and the ones kept as a whole, have all
     * their files; the others have the JavaScript files they load (traced) and all their other files (the data they read)
     * @param root
     */
    protected packageFiles(root: string): string[] {
        //The builds of cargo (the Rust addons) are in target/
        const cargo: boolean = existsSync(path.join(root, 'Cargo.toml'))
        const files: string[] = packageFiles(root).filter((file: string): boolean => {
            const relative: string = path.relative(root, file).split(path.sep).join('/')
            return !UNUSED.test(file) && !BUILD_FILES.test(relative) && !(cargo && relative.startsWith('target/'))
        })
        const loaded: Set<string> | undefined = this.loaded.get(root)
        if (!loaded || this.whole.has(root) || this.package(root)?.libraries) return files
        return files.filter((file: string): boolean => !SCRIPT.test(file) || loaded.has(file))
    }

    /**
     * The native tree of an application compiled by Bun, once it is bundled: the native files of the packages holding
     * addons or libraries which the application loads, and of the ones they depend on (the platform packages, the
     * libraries their addons are linked with), without their scripts (compiled), laid out as node lays them out (their
     * addons find their libraries); the addons of the application itself
     * @param inputs the files bundled
     */
    protected collectCompiled(inputs: Iterable<string>): NativeTree | undefined {
        const included: Set<string> = new Set(this.keyed.values())
        const pending: string[] = [...included]
        for (const input of inputs) {
            const root: string | undefined = this.packageRoot(input)
            if (!this.isThirdParty(root)) continue
            const info: PackageInfo = this.package(root)!
            if (info.addons || info.libraries) included.add(root)
            pending.push(root)
        }
        const visited: Set<string> = new Set()
        while (pending.length) {
            const root: string = pending.pop()!
            if (visited.has(root)) continue
            visited.add(root)
            for (const {root: dependency} of this.dependencies(root)) {
                if (!this.isThirdParty(dependency) || included.has(dependency)) continue
                const info: PackageInfo = this.package(dependency)!
                if (!info.addons && !info.libraries) continue
                included.add(dependency)
                pending.push(dependency)
            }
        }
        if (!included.size && !this.addons.size) return undefined
        const files: NativeFile[] = []
        const directories: Map<string, string> = new Map()
        for (const [directory, root] of [...this.layout(included)].sort(([a], [b]): number => a.localeCompare(b))) {
            if (!directories.has(root)) directories.set(root, directory)
            for (const file of this.packageFiles(root)) {
                if (!SCRIPT.test(file)) files.push({path: `${directory}/${path.relative(root, file).split(path.sep).join('/')}`, source: file, mode: statSync(file).mode & 0o777})
            }
        }
        for (const root of included) {
            if (!directories.has(root)) throw new Error(`The native files of ${this.package(root)!.name} (${root}) cannot be laid out in the tree: another version of the package is there`)
        }
        const packages: Record<string, string> = {}
        for (const [key, root] of this.keyed) packages[key] = directories.get(root)!
        for (const [key, file] of this.addons) files.push({path: key, source: file, mode: statSync(file).mode & 0o777})
        const modules: string[] = [...directories.values()].filter((directory: string): boolean => /^node_modules\/(@[^/]+\/)?[^/]+$/.test(directory)).map((directory: string): string => directory.slice('node_modules/'.length)).sort()
        return {modules: modules, files: files, links: [], hash: hashNativeTree(files, []), packages: packages}
    }

    /**
     * The native tree of the application, once it is bundled; undefined when it has no native addon
     * @param inputs the files bundled (the packages of an application compiled by Bun)
     */
    public async collect(inputs: Iterable<string> = []): Promise<NativeTree | undefined> {
        if (this.options.compile) return this.collectCompiled(inputs)
        if (!this.externals.size && !this.addons.size) return undefined
        const {build} = await import('esbuild')
        const included: Set<string> = new Set()
        for (const {root, entries} of this.externals.values()) await this.trace(build, root, entries, included)
        const files: NativeFile[] = []
        for (const [directory, root] of [...this.layout(included)].sort(([a], [b]): number => a.localeCompare(b))) {
            for (const file of this.packageFiles(root)) files.push({path: `${directory}/${path.relative(root, file).split(path.sep).join('/')}`, source: file, mode: statSync(file).mode & 0o777})
        }
        for (const [key, file] of this.addons) files.push({path: key, source: file, mode: statSync(file).mode & 0o777})
        return {modules: [...this.externals.keys()].sort(), files: files, links: [], hash: hashNativeTree(files, [])}
    }
}

/**
 * The hash of a native tree, which names the directory it is extracted into: its files and their content, its links
 * @param files
 * @param links
 */
export function hashNativeTree(files: NativeFile[], links: NativeLink[]): string {
    const hash = createHash('sha256')
    for (const file of files) hash.update(`${file.path}\0${file.mode}\0`).update(contentOf(file))
    for (const link of links) hash.update(`${link.path}\0${link.target}\0`)
    return hash.digest('hex').slice(0, 16)
}

/**
 * Write a native tree into a directory (next to a bundle)
 * @param tree
 * @param directory
 */
export async function writeNativeTree(tree: NativeTree, directory: string): Promise<void> {
    await rm(directory, {recursive: true, force: true})
    for (const file of tree.files) {
        const target: string = path.join(directory, ...file.path.split('/'))
        await mkdir(path.dirname(target), {recursive: true})
        await writeFile(target, contentOf(file), {mode: file.mode})
    }
    for (const link of tree.links) {
        const at: string = path.join(directory, ...link.path.split('/'))
        const target: string = path.join(directory, ...link.target.split('/'))
        await mkdir(path.dirname(at), {recursive: true})
        //The junctions of Windows need no privilege
        if (process.platform === 'win32') await symlink(target, at, 'junction')
        else await symlink(path.relative(path.dirname(at), target), at, 'dir')
    }
}

/**
 * Pack a native tree into the assets of an executable: its gzipped files and their index
 * @param tree
 */
export function packNativeTree(tree: NativeTree): { index: NativeIndex, data: Buffer } {
    const chunks: Buffer[] = []
    const files: NativeIndex['files'] = []
    let offset: number = 0
    for (const file of tree.files) {
        const content: Buffer = contentOf(file)
        files.push({path: file.path, offset: offset, size: content.length, mode: file.mode})
        chunks.push(content)
        offset += content.length
    }
    return {index: {hash: tree.hash, files: files, links: tree.links}, data: gzipSync(Buffer.concat(chunks))}
}
