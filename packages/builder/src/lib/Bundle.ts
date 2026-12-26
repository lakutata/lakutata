import {existsSync, readdirSync, readFileSync, realpathSync, statSync} from 'node:fs'
import {chmod, cp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {isWithin, relativeName} from './Paths.js'
import type {Message} from 'esbuild'
import {CodeDirectories, type CodeDirectory} from './Code.js'
import {codeBanner} from './CodeRuntime.js'
import {hashNativeTree, NativeCollector, type NativeFile, type NativeTree, writeNativeTree} from './Native.js'
import {EMBEDDED_RESOURCES, nativeBanner, packagedBanner} from './NativeRuntime.js'
import {FILES_DIRECTORY, FileCollector} from './Files.js'
import {keepNeededNames} from './Names.js'
import {GlobCollector} from './Globs.js'
import {neededFeatures, polyfillPrelude, type PolyfillTarget} from './polyfills/Polyfills.js'
import {BuiltinUsage} from './polyfills/Usage.js'

/**
 * The application bundled into one file
 */
export type BundleOptions = {
    /**
     * The directory of the project (its package.json)
     */
    project: string
    /**
     * The compiled entry of the application, the "main" of the package.json by default
     */
    entry?: string
    /**
     * The bundle, dist/<name>.cjs by default
     */
    outfile?: string
    /**
     * Minify the bundle (the names of the classes and of the functions are kept)
     */
    minify?: boolean
    /**
     * Where the native tree goes: next to the bundle (the bundles run by node, by default), or given back (the executables
     * embed it)
     */
    native?: 'directory' | 'embedded'
    /**
     * Whether the bundle is compiled by Bun into an executable: its scripts run on their own (the workers,
     * the child processes) are compiled with it, the packages holding addons are bundled too, the tree holds no script
     */
    compile?: boolean
    /**
     * The version of Node.js running the bundle ("18.10", the one of NW.js 0.70): the bundle is written in the syntax that
     * version reads; the version running the build by default. A bundle compiled by Bun (compile) is written in the
     * syntax of Bun
     */
    node?: string
    /**
     * Whether the bundle is the one of an executable (buildExecutable): it runs the scripts of its tree it is started
     * for, in both layouts, and on Node.js it loads the modules left out of it from next to the executable
     */
    executable?: boolean
    /**
     * The directories of the native tree and of the resources (when they are not embedded), next to the bundle by
     * default (<name>.native and <name>.resources): the bundle loads them by their names from its directory
     */
    directories?: { native?: string, resources?: string }
    /**
     * The runtime running the bundle when it was run to tell the built-in objects it lacks (Bun for the executables,
     * Electron): its version of Node.js and the features it lacks. Without, the features follow the version of node
     */
    runtime?: { node: string, lacking: Set<string> }
}

/**
 * A resource of the application, declared by the "lakutata.resources" of its package.json (as the extraResources of
 * electron-builder): a file or a directory of the project, and its path in the resources
 */
export type ResourceDeclaration = {
    from: string
    to: string
    /**
     * Whether the directory holds the code of the application run from it (the server of a framework built into a
     * directory, which it loads by paths known at run time only: the standalone build of Next.js). Compiled by Bun
     * (compile), its scripts are compiled into the executable with the application, and loaded from it; the directory is
     * next to the executable as the other resources, the data its modules read by their paths
     */
    code?: boolean
}

export type BundleResult = {
    /**
     * The name of the program: its bin, or the name of the package without its scope
     */
    name: string
    entry: string
    outfile: string
    size: number
    /**
     * The native addons of the application and what they load, undefined without addon
     */
    native?: NativeTree
    /**
     * The directory of the native tree next to the bundle
     */
    nativeDirectory?: string
    /**
     * The resources of the application (their paths in the resources), and their directory next to the bundle
     */
    resources: string[]
    resourcesDirectory?: string
    /**
     * The scripts of the workers of the application (their files, from the project), bundled into the native tree
     */
    workers: string[]
    /**
     * The other files and the directories of data the application reads by their paths (from the project), copied into
     * the native tree
     */
    files: string[]
    /**
     * The scripts run on their own compiled with the bundle (compile): their paths in the tree, their bundles
     */
    scripts?: NativeFile[]
    /**
     * The resources declared as code whose scripts are compiled with the bundle (compile): their paths in the resources
     */
    code?: string[]
    /**
     * The built-in objects the bundle uses and its runtime lacks, given by the polyfills at its start and at the start of
     * each of its scripts (the features of ECMAScript, by the names of their modules of core-js; temporal, float16-array)
     */
    polyfills: string[]
    /**
     * What the bundle cannot follow: the scripts of the workers given by paths known at run time only, the directories
     * which cannot be shipped (holding the modules, holding code), the scripts bundled twice
     */
    warnings: string[]
}

/**
 * The name of the program of a package: its first bin, or the name of the package without its scope
 * @param manifest
 */
export function programName(manifest: Record<string, any>): string {
    if (manifest.bin && typeof manifest.bin === 'object') {
        const [name] = Object.keys(manifest.bin)
        if (name) return name
    }
    return String(manifest.name ?? 'app').replace(/^@[^/]+\//, '')
}

/**
 * The ESM sources use import.meta.url, which the CommonJS bundle gives from its file
 */
const IMPORT_META_URL: string = '__lakutataImportMetaUrl'

/**
 * The first code of a bundle compiled into an executable by Bun, and of its scripts: its file is the executable (the
 * files of the modules Bun compiles are the ones they are compiled from), its require loads the modules of the runtime
 */
//node-compat: process.getBuiltinModule (Bun only)
const BUN_PRELUDE: string = 'var __filename=process.execPath,__dirname=process.getBuiltinModule(\'node:path\').dirname(__filename),require=typeof require===\'function\'?require:process.getBuiltinModule(\'node:module\').createRequire(__filename);'

/**
 * The patch of node:crypto at the start of the code compiled by Bun, after its prelude (whose require it uses), in each
 * thread: the ciphers, the digests and the key types Bun lacks (ChaCha20-Poly1305, AES-CCM, AES key wrap, SM4, SM3,
 * Ed448, X448, SM2…) implemented in JavaScript by @lakutata/crypto-compat, loaded when one of them is first used, the
 * others staying native
 * @param build The build function of esbuild
 */
async function cryptoPatch(build: typeof import('esbuild').build): Promise<string> {
    const entry: string = createRequire(import.meta.url).resolve('@lakutata/crypto-compat/executable')
    //Minified, its names kept (the classes are named as those of node:crypto)
    const result = await build({entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'iife', target: 'esnext', minify: true, keepNames: true, logLevel: 'silent'})
    return result.outputFiles[0].text
}

/**
 * The code run at the start of each thread of an executable, after the prelude: a function run at once, whose source is
 * given to the workers started from a string of code (new Worker(code, {eval: true}), which run no compiled script), so
 * that they run it too, and their own workers of the same kind
 * @param body The code run in each thread
 */
function threadStart(body: string): string {
    //In the code of a worker: its require, or one when its code runs without (as an ES module); its "use strict" kept first
    const run: string = '__lakutataThreadStart(typeof require===\'function\'?require:process.getBuiltinModule(\'node:module\').createRequire(process.execPath));'
    return 'var __lakutataThreadStart=function(require){' + body + ';var threads=require(\'node:worker_threads\'),mark=Symbol.for(\'lakutata.threadStart\');if(threads.Worker[mark])return;' +
        'var Native=threads.Worker,Wrapped=new Proxy(Native,{construct:function(target,args,newTarget){if(args[1]&&args[1].eval&&typeof args[0]===\'string\'){' +
        'var strict=/^\\s*([\'"])use strict\\1/.test(args[0]);args=[(strict?\'"use strict";\':\'\')+\'var __lakutataThreadStart=\'+__lakutataThreadStart.toString()+\';\'+' + JSON.stringify(run) + '+args[0]].concat(args.slice(1))}' +
        'return Reflect.construct(target,args,newTarget===Wrapped?target:newTarget)},get:function(target,key,receiver){return key===mark?true:Reflect.get(target,key,receiver)}});' +
        'threads.Worker=Wrapped};' + run
}

/**
 * The files of the resources of an application, declared by the "lakutata.resources" of its package.json: their paths in
 * the resources ("/" separated) and their sources
 * @param project
 * @param manifest
 */
export function resourceFiles(project: string, manifest: Record<string, any>): { declared: string[], files: NativeFile[], code: CodeDirectory[] } {
    const declarations: unknown = manifest.lakutata?.resources
    if (declarations === undefined) return {declared: [], files: [], code: []}
    const valid = (declaration: any): declaration is ResourceDeclaration => typeof declaration?.from === 'string' && typeof declaration?.to === 'string' &&
        !!declaration.to && !path.isAbsolute(declaration.to) && !declaration.to.split(/[\\/]/).includes('..') && (declaration.code === undefined || typeof declaration.code === 'boolean')
    if (!Array.isArray(declarations) || !declarations.every(valid)) throw new Error('The resources of the application (lakutata.resources of its package.json) must be [{"from": "<file or directory of the project>", "to": "<its path in the resources>"}], "code": true for a directory holding code')
    const files: NativeFile[] = []
    const code: CodeDirectory[] = []
    for (const {from, to, code: isCode} of declarations) {
        const source: string = path.resolve(project, from)
        if (!existsSync(source)) throw new Error(`The resource ${from} does not exist: build it first`)
        const target: string = to.split(/[\\/]/).filter(Boolean).join('/')
        if (isCode) {
            if (!statSync(source).isDirectory()) throw new Error(`The resource ${from} is declared as code ("code": true): it must be a directory`)
            const overlapping: CodeDirectory | undefined = code.find(({to: other}): boolean => other === target || other.startsWith(`${target}/`) || target.startsWith(`${other}/`))
            if (overlapping) throw new Error(`The resources declared as code ${overlapping.to} and ${target} are in one another: declare their common directory only`)
            code.push({source: source, to: target})
        }
        const walk = (file: string, at: string): void => {
            const stats = statSync(file)
            if (stats.isDirectory()) for (const entry of readdirSync(file)) walk(path.join(file, entry), `${at}/${entry}`)
            else if (stats.isFile()) files.push({path: at, source: file, mode: stats.mode & 0o777})
        }
        walk(source, target)
    }
    return {declared: declarations.map(({to}): string => to), files: files, code: code}
}

/**
 * A package.json copied into the tree, its type CommonJS; undefined when it is not JSON (copied as it is)
 * @param file
 */
function commonJSManifest(file: string): Buffer | undefined {
    try {
        return Buffer.from(`${JSON.stringify({...JSON.parse(readFileSync(file, 'utf8')), type: 'commonjs'}, null, 2)}\n`)
    } catch {
        return undefined
    }
}

/**
 * The addons declared for the packages whose loaders the builder does not follow (lakutata.addons of the package.json):
 * {"<package>": "<its .node file from the directory of the package>"}, or the files to try, the first one found loaded
 * @param manifest
 */
function declaredAddons(manifest: Record<string, any>): Record<string, string[]> {
    const declared: unknown = manifest.lakutata?.addons
    if (declared === undefined) return {}
    const valid = (value: unknown): boolean => typeof value === 'string' || (Array.isArray(value) && value.length > 0 && value.every((file: unknown): boolean => typeof file === 'string'))
    if (!declared || typeof declared !== 'object' || Array.isArray(declared) || !Object.values(declared).every(valid)) throw new Error('The addons of the packages (lakutata.addons of the package.json) must be {"<package>": "<the path of its .node file from the directory of the package>"}, or the paths to try')
    return Object.fromEntries(Object.entries(declared).map(([name, files]): [string, string[]] => [name, typeof files === 'string' ? [files] : files]))
}

/**
 * The code with a code before it, after its hashbang
 * @param code
 * @param first
 */
function prepend(code: string, first: string): string {
    const hashbang: RegExpExecArray | null = /^#![^\n]*\n/.exec(code)
    return hashbang ? `${hashbang[0]}${first}${code.slice(hashbang[0].length)}` : `${first}${code}`
}

/**
 * Bundle the compiled application and its dependencies into one CommonJS file, run by node and embedded in the executables.
 * The sources are compiled by tsc first: the metadata of the decorators (the injections, the DTOs) are emitted by it.
 * The native addons cannot be bundled: their packages (and what they load) are gathered into a native tree, which the
 * require of the bundle loads them from
 * @param options
 */
export async function bundleProject(options: BundleOptions): Promise<BundleResult> {
    return bundleApplication(options, [])
}

/**
 * Bundle the application, the modules its runtime provides left out (electron for the applications of Electron,
 * @lakutata/netif for the mobile applications, whose systems have none)
 * @param options
 * @param provided
 */
export async function bundleApplication(options: BundleOptions, provided: string[]): Promise<BundleResult> {
    const project: string = path.resolve(options.project)
    const manifestFile: string = path.join(project, 'package.json')
    if (!existsSync(manifestFile)) throw new Error(`${project} has no package.json`)
    const manifest: Record<string, any> = JSON.parse(await readFile(manifestFile, 'utf8'))
    const name: string = programName(manifest)
    const entry: string = path.resolve(project, options.entry ?? manifest.main ?? 'build/App.js')
    if (!existsSync(entry)) throw new Error(`The entry ${relativeName(process.cwd(), entry) || entry} does not exist: build the project first`)
    const outfile: string = path.resolve(project, options.outfile ?? path.join('dist', `${name}.cjs`))
    const compile: boolean = !!options.compile
    const collector: NativeCollector = new NativeCollector(project, {compile: compile, declared: compile ? declaredAddons(manifest) : {}})
    const files: FileCollector = new FileCollector(project, {
        packageOf: (file: string): string | undefined => collector.addonPackageOf(file),
        nativeFilesOf: (root: string, directory: string): string[] => collector.nativeFilesOf(root, directory),
        packageKeyOf: (directory: string): string | undefined => collector.packageKeyOf(directory)
    }, {compiled: compile})
    //The warnings of the bundles: the requires esbuild does not follow (compile)
    const warnings: Message[] = []
    const base: string = path.basename(outfile, path.extname(outfile))
    const nativeDirectory: string = path.resolve(path.dirname(outfile), options.directories?.native ?? `${base}.native`)
    const resourcesDirectory: string = path.resolve(path.dirname(outfile), options.directories?.resources ?? `${base}.resources`)
    //The globs of the application, expanded: not into what the builder writes
    const written: string[] = [nativeDirectory, resourcesDirectory, ...path.dirname(outfile) !== project ? [path.dirname(outfile)] : []]
    const globs: GlobCollector = new GlobCollector(project, written.map((directory: string): string => existsSync(directory) ? realpathSync(directory) : directory))
    const resources = resourceFiles(project, manifest)
    //The directories of the resources holding code, compiled with the application (compile)
    const codeDirectories: CodeDirectories | undefined = compile && resources.code.length ? new CodeDirectories(resources.code, resources.files, entry) : undefined
    //esbuild is loaded by the commands which need it
    const {build} = await import('esbuild')
    //Compiled by Bun: the start of each script patches node:crypto
    const prelude: string = compile ? BUN_PRELUDE + threadStart(await cryptoPatch(build)) : ''
    const transforms: ((source: string, file: string) => string | undefined)[] = [(source: string, file: string): string | undefined => globs.transform(source, file), (source: string, file: string): string | undefined => files.transform(source, file)]
    //The application, and each script of its workers (the bundler does not follow new Worker()): their native packages
    //gathered into one tree, the workers they start found too. The directories declared as code are compiled with the
    //application only
    const bundle = async (input: string, output: string, application: boolean): Promise<{ code: string, inputs: Set<string> }> => {
        const result = await build({
            entryPoints: [input],
            outfile: output,
            write: false,
            metafile: true,
            bundle: true,
            platform: 'node',
            //Compiled by Bun: in its syntax, whatever the Node.js running the build
            target: compile ? 'esnext' : `node${options.node?.replace(/^v/, '') ?? process.versions.node.split('.')[0]}`,
            format: 'cjs',
            //Compiled by Bun into machine code: not minified, whose renamed identifiers would all need their names set
            minify: compile ? false : options.minify ?? true,
            //The names of the classes are the ones of the objects of the container and of the errors
            keepNames: true,
            external: provided,
            //The dynamic imports of the modules left out are requires (the require of the bundle loads the native ones)
            supported: {'dynamic-import': false},
            banner: {js: `var ${IMPORT_META_URL}=require('node:url').pathToFileURL(__filename).href;`},
            define: {
                'import.meta.url': IMPORT_META_URL,
                //Bun replaces process.env.NODE_ENV with the mode of its build: the one of the run is read
                ...compile ? {'process.env.NODE_ENV': 'globalThis.process.env.NODE_ENV'} : {}
            },
            //Compiled by Bun: the requires esbuild does not follow are reported in the packages too (the ones of the packages
            //holding addons are checked)
            ...compile ? {logOverride: {'unsupported-require-call': 'warning'}} : {},
            plugins: codeDirectories && application ? [codeDirectories.plugin(), collector.plugin([...transforms, (source: string, file: string): string | undefined => codeDirectories.transform(source, file)])] : [collector.plugin(transforms)],
            logLevel: 'silent'
        }).catch((error: Error & { errors?: { text: string, location?: { file: string, line: number } }[] }): never => {
            //A file a glob of the application matched
            const matched = (file: string): string => {
                const absolute: string = path.resolve(file)
                const glob: string | undefined = globs.globOf(existsSync(absolute) ? realpathSync(absolute) : absolute)
                return glob ? ` (the file is matched by the glob ${JSON.stringify(glob)} of the application, whose scripts are bundled with it)` : ''
            }
            const messages: string[] = (error.errors ?? []).map(({text, location}): string => location ? `${location.file}:${location.line}: ${text}${matched(location.file)}` : text)
            //The bundles are CommonJS modules
            const hint: string = messages.some((message: string): boolean => message.includes('Top-level await')) ? '\nThe bundles are CommonJS modules, without top-level await: await in an async function' : ''
            throw new Error(`The bundle failed:\n  ${messages.length ? messages.join('\n  ') : error.message}${hint}`)
        })
        //The files bundled (their real paths; the modules of the plugins are in their namespaces), without the ones of the
        //directories declared as code (their packages and their addons are in the resources)
        const inputs: Set<string> = new Set(Object.keys(result.metafile.inputs).filter((input: string): boolean => !/^[a-z-]+:/.test(input)).map((input: string): string => {
            const absolute: string = path.resolve(input)
            return existsSync(absolute) ? realpathSync(absolute) : absolute
        }).filter((input: string): boolean => !codeDirectories?.isDeclared(input)))
        warnings.push(...result.warnings)
        //Compiled by Bun: the names set only where esbuild renamed (setting them slows the compiled code)
        const text: string = result.outputFiles[0].text
        return {code: compile ? keepNeededNames(text, output) : text, inputs: inputs}
    }
    const application = await bundle(entry, outfile, true)
    //The table of the directories declared as code is registered by the first import of the entry
    if (codeDirectories && !codeDirectories.registered) throw new Error(`The entry ${relativeName(project, entry)} is not a JavaScript module (.js, .cjs, .mjs): the resources declared as code are compiled with the application from its JavaScript entry`)
    let code: string = application.code
    //The scripts of the workers, until the ones they start are bundled too
    const scripts: Map<string, string> = new Map()
    //The files of every bundle, the application's and its workers'
    const inputs: Set<string> = new Set(application.inputs)
    for (let pending: [string, string][] = [...files.scripts]; pending.length; pending = [...files.scripts].filter(([at]): boolean => !scripts.has(at))) {
        for (const [at, script] of pending) {
            const bundled = await bundle(script, path.join(nativeDirectory, ...at.split('/')), false)
            scripts.set(at, bundled.code)
            for (const input of bundled.inputs) inputs.add(input)
        }
    }
    files.warnBundled(application.inputs)
    const embedded: boolean = options.native === 'embedded'
    let native: NativeTree | undefined = await collector.collect(inputs)
    //The built-in objects the code uses, of the bundles and of the packages copied into the tree as they are (those
    //holding addons), given where the runtime lacks them
    const usage: BuiltinUsage = new BuiltinUsage()
    const unread: string[] = []
    //A code which cannot be read is taken as using every built-in object
    const read = (source: string, file: string): void => {
        try {
            usage.add(source, file)
        } catch {
            unread.push(`${relativeName(project, file)} cannot be read for the built-in objects it uses: the bundle gets the polyfills of all those its runtime lacks`)
        }
    }
    const target: PolyfillTarget = options.runtime ? {lacking: options.runtime.lacking} : {node: options.node?.replace(/^v/, '') ?? process.versions.node}
    //A runtime found to lack nothing needs no reading (the Bun of the executables)
    if (!('lacking' in target) || target.lacking.size) {
        read(application.code, outfile)
        for (const [at, script] of scripts) read(script, files.scripts.get(at) ?? at)
        for (const file of native?.files ?? []) if (/\.[cm]?js$/.test(file.path) && !file.content) read(await readFile(file.source, 'utf8'), file.source)
        //The directories of the resources declared as code, run by the process of the bundle (on Node.js: not compiled
        //with it)
        const codeSources: string[] = resources.code.map(({source}): string => source)
        if (!compile) for (const file of resources.files) {
            if (/\.[cm]?js$/.test(file.path) && codeSources.some((source: string): boolean => isWithin(source, file.source))) read(await readFile(file.source, 'utf8'), file.source)
        }
    }
    const polyfills: string[] = neededFeatures(usage, target)
    const polyfillCode: string = await polyfillPrelude(build, polyfills, compile ? 'esnext' : `node${options.runtime?.node ?? options.node?.replace(/^v/, '') ?? process.versions.node}`)
    if (compile) {
        //The packages loading their native files by paths the builder does not follow; in the directories declared as code,
        //the requires the builder does not rewrite
        const unfollowed: string[] = [...collector.unfollowedLoads(warnings.filter((warning: Message): boolean => !warning.location || !codeDirectories?.isDeclared(warning.location.file))), ...codeDirectories?.unfollowedLoads(warnings) ?? []]
        if (unfollowed.length) throw new Error(`The application cannot be compiled:\n  ${unfollowed.join('\n  ')}`)
    }
    //The scripts compiled into the executable (compile), by their paths in the tree
    const compiled: NativeFile[] = []
    if (scripts.size || files.files.size) {
        //The scripts run from the tree: their require loads the native packages from it, their resources are the ones of
        //the application (an executable gives them from the tree it extracted). Compiled by Bun: they are in the
        //executable, whose directory holds the tree and the resources
        const modules: string[] = native?.modules ?? []
        const tree: NativeFile[] = compile ? [] : [{path: `${FILES_DIRECTORY}/package.json`, source: manifestFile, mode: 0o644, content: Buffer.from('{"type": "commonjs"}\n')}]
        for (const [at, script] of [...scripts].sort(([a], [b]): number => a.localeCompare(b))) {
            const directory: string = path.dirname(path.join(nativeDirectory, ...at.split('/')))
            const banner: string = compile ? prelude + packagedBanner(path.basename(resourcesDirectory)) +
                nativeBanner({name: name, hash: '', directory: '', modules: modules, embedded: false, root: path.basename(nativeDirectory), compiled: [...scripts.keys()].sort(), packages: native?.packages}) :
                packagedBanner(path.relative(directory, resourcesDirectory).split(path.sep).join('/')) +
                nativeBanner({name: name, hash: '', directory: '', modules: modules, embedded: embedded, root: path.relative(directory, nativeDirectory).split(path.sep).join('/')})
            const file: NativeFile = {path: at, source: files.scripts.get(at)!, mode: 0o644, content: Buffer.from(prepend(script, polyfillCode + banner))}
            if (compile) compiled.push(file)
            else tree.push(file)
        }
        //The other files the application reads by their paths, as they are; a package.json read by its package (its
        //version) is of the CommonJS scripts of the tree next to it (its type would make them ES modules)
        for (const [at, data] of files.files) tree.push({path: at, source: data, mode: statSync(data).mode & 0o777, content: path.basename(data) === 'package.json' && !compile ? commonJSManifest(data) : undefined})
        const all: NativeFile[] = [...native?.files ?? [], ...tree]
        native = {modules: modules, files: all, links: native?.links ?? [], hash: hashNativeTree(all, native?.links ?? []), packages: native?.packages}
    }
    if (compile) {
        //Compiled by Bun, the tree holds no script: they would be run from the disk
        const left: string[] = (native?.files ?? []).map((file: NativeFile): string => file.path).filter((file: string): boolean => /\.[cm]?js$/.test(file))
        if (left.length) throw new Error(`The application cannot be compiled: the scripts ${left.join(', ')} would be loaded from the disk. A script read by its path as a file (an ES module, .mjs) is not compiled: import it, or give it a .js or .cjs file`)
    }
    await rm(nativeDirectory, {recursive: true, force: true})
    await rm(resourcesDirectory, {recursive: true, force: true})
    //The resources of an executable are extracted with its native tree
    if (embedded && resources.files.length) {
        const embeddedFiles: NativeFile[] = [...native?.files ?? [], ...resources.files.map((file: NativeFile): NativeFile => ({...file, path: `${EMBEDDED_RESOURCES}/${file.path}`}))]
        native = {modules: native?.modules ?? [], files: embeddedFiles, links: native?.links ?? [], hash: hashNativeTree(embeddedFiles, native?.links ?? [])}
    }
    const executable: boolean = embedded || !!options.executable
    if (native && executable) {
        //An executable runs the scripts of its tree it is started for (fork()) instead of the application
        const hashbang: string = /^#![^\n]*\n/.exec(code)?.[0] ?? ''
        code = `${hashbang}if (!require.lakutataScript()) {\n${code.slice(hashbang.length)}\n}\n`
    }
    //After the require loading the native packages, which it wraps
    if (codeDirectories) code = prepend(code, codeBanner())
    if (native) {
        //The require loading the native packages is the first code, after the hashbang
        code = prepend(code, nativeBanner({name: name, hash: native.hash, directory: path.basename(nativeDirectory), modules: native.modules, embedded: embedded, executable: executable, ...compile ? {compiled: compiled.map((script: NativeFile): string => script.path), packages: native.packages} : {}}))
        if (!embedded) await writeNativeTree(native, nativeDirectory)
    } else if (executable) {
        //Without tree, the require of an executable gives the errors of node for the modules not bundled (the optional
        //dependencies not installed)
        code = prepend(code, nativeBanner({name: name, hash: '', directory: '', modules: [], embedded: false, executable: true, ...compile ? {compiled: []} : {}}))
    }
    if (!embedded) {
        for (const file of resources.files) {
            const target: string = path.join(resourcesDirectory, ...file.path.split('/'))
            await mkdir(path.dirname(target), {recursive: true})
            await cp(file.source, target)
        }
    }
    code = prepend(code, packagedBanner(path.basename(resourcesDirectory)))
    //Before the require of the native tree, which loads the modules of node by it
    if (compile) code = prepend(code, prelude)
    //The first code: the polyfills require nothing
    code = prepend(code, polyfillCode)
    await mkdir(path.dirname(outfile), {recursive: true})
    await writeFile(outfile, code)
    await chmod(outfile, 0o755)
    return {
        name: name,
        entry: entry,
        outfile: outfile,
        size: (await stat(outfile)).size,
        native: native,
        nativeDirectory: native && !embedded ? nativeDirectory : undefined,
        resources: resources.declared,
        resourcesDirectory: resources.files.length && !embedded ? resourcesDirectory : undefined,
        workers: [...new Set([...scripts.keys()].map((at: string): string => files.nameOf(files.scripts.get(at)!)))].sort(),
        scripts: compile ? compiled : undefined,
        polyfills: polyfills,
        code: codeDirectories ? resources.code.map(({to}): string => to) : undefined,
        files: [...files.roots].filter((root: string): boolean => !files.scriptPaths().has(root)).map((root: string): string => files.nameOf(root)).sort(),
        warnings: [...new Set([...files.warnings, ...globs.warnings]), ...collector.unshippedAddons(inputs, files.files.values()), ...unread]
    }
}
