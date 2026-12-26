import {existsSync, readFileSync} from 'node:fs'
import {chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import {detectLibc} from './Platform.js'
import {runCommand} from './Processes.js'
import {bundleProject, programName, type BundleOptions, type BundleResult} from './Bundle.js'
import {applicationIcon, icoFile} from './Icons.js'
import {type NativeFile} from './Native.js'
import {probeRuntime} from './polyfills/Polyfills.js'

export type ExecutableOptions = Omit<BundleOptions, 'outfile' | 'native' | 'directories' | 'minify' | 'compile' | 'node' | 'executable' | 'runtime'> & {
    /**
     * The directory holding the directory of the executable (dist/<name>), dist by default
     */
    outdir?: string
}

export type ExecutableResult = {
    name: string
    /**
     * The executable, and its platform ("darwin-arm64")
     */
    file: string
    platform: string
    size: number
    /**
     * The packages of native addons, next to the executable (native)
     */
    native: string[]
    /**
     * The scripts the application runs on their own (its workers, its child processes; their files, from the project),
     * compiled into the executable
     */
    workers: string[]
    /**
     * The other files and the directories of data the application reads by their paths (from the project), with the
     * native addons
     */
    files: string[]
    /**
     * The resources of the application (their paths in the resources)
     */
    resources: string[]
    /**
     * The resources declared as code whose scripts are compiled into the executable ("code": true of
     * lakutata.resources)
     */
    code: string[]
    /**
     * The directory of the executable, its native addons (native) and its resources (resources)
     */
    directory: string
    /**
     * The compiler of the executable and its version ("Bun 1.5.0"); the runtime an Electron application embeds
     * ("Electron v39.2.0")
     */
    runtime: string
    /**
     * What to do before distributing the executable (sign it)
     */
    warnings: string[]
}

/**
 * Run a command which must succeed
 * @param command
 * @param args
 * @param cwd
 */
async function must(command: string, args: string[], cwd: string): Promise<void> {
    const result = await runCommand(command, args, cwd)
    if (result.code !== 0) throw new Error(`${command} ${args.join(' ')} failed: ${result.output.trim()}`)
}

/**
 * The version of Bun compiling the executables: the one of the packages of its platforms, exact optional dependencies
 * of the builder (the bun package of npm puts its binary in place by an install script, which npm and Bun may block)
 */
export const BUN_VERSION: string = '1.5.0'

/**
 * The packages of Bun by the platforms it compiles on: 64-bit macOS, Windows and Linux (its glibc and its musl)
 */
const BUN_PACKAGES: Record<string, string> = {
    'darwin-arm64': '@oven/bun-darwin-aarch64',
    'darwin-x64': '@oven/bun-darwin-x64',
    'linux-arm64': '@oven/bun-linux-aarch64',
    'linux-x64': '@oven/bun-linux-x64',
    'linux-arm64-musl': '@oven/bun-linux-aarch64-musl',
    'linux-x64-musl': '@oven/bun-linux-x64-musl',
    'win32-arm64': '@oven/bun-windows-aarch64',
    'win32-x64': '@oven/bun-windows-x64'
}

/**
 * The bun of the builder: the one of the package of this platform, installed with the builder (never the one of the
 * project or of the system, whose version is not known)
 * @return the command, and the version of Bun
 * @throws {Error} When Bun does not compile on this platform, or its package is not installed
 */
export async function builderBun(): Promise<{ command: string, version: string }> {
    const platform: string = `${process.platform}-${process.arch}${process.platform === 'linux' && detectLibc() === 'musl' ? '-musl' : ''}`
    const name: string | undefined = BUN_PACKAGES[platform]
    if (!name) throw new Error(`The executables are compiled by Bun, on 64-bit macOS, Windows and Linux: ${platform} is not one of them`)
    let command: string
    try {
        const root: string = path.dirname(createRequire(import.meta.url).resolve(`${name}/package.json`))
        command = path.join(root, 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun')
    } catch {
        throw new Error(`Bun, which compiles the executables, is not installed: ${name} is an optional dependency of @lakutata/builder, installed with it (install the project's dependencies again, without --omit=optional)`)
    }
    if (!existsSync(command)) throw new Error(`Bun, which compiles the executables, is not installed: ${command} does not exist (install the project's dependencies again)`)
    const result = await runCommand(command, ['--version'], path.dirname(command)).catch((): undefined => undefined)
    if (result?.code !== 0) throw new Error(`Bun, which compiles the executables, does not run: ${command}`)
    return {command: command, version: result.output.trim()}
}

/**
 * Write the icon of the application (ico) into the work directory
 * @param work
 * @param icon
 */
async function writeIcon(work: string, icon: Buffer): Promise<string> {
    const file: string = path.join(work, 'icon.ico')
    await writeFile(file, icon)
    return file
}

/**
 * Compile a bundle into an executable by Bun, into machine code (AOT): the scripts the application runs on their own (its
 * workers, its child processes) compiled with it, as entries of the executable named by their paths in the tree. The
 * code loaded from the disk is its native addons, from the tree next to the executable. It loads neither the .env nor
 * the bunfig.toml of the directory it runs in
 * @param bun
 * @param bundle
 * @param work
 * @param file
 * @param icon the icon of the application (ico, Windows)
 */
async function compileWithBun(bun: { command: string, version: string }, bundle: BundleResult, work: string, file: string, icon?: Buffer): Promise<string> {
    //The scripts next to the bundle, as in the tree: the files of the executable are named from their directory
    const entries: string[] = [bundle.outfile]
    for (const script of bundle.scripts ?? []) {
        const at: string = path.join(path.dirname(bundle.outfile), ...script.path.split('/'))
        await mkdir(path.dirname(at), {recursive: true})
        await writeFile(at, script.content!)
        entries.push(at)
    }
    await must(bun.command, [
        'build', ...entries, '--compile', '--aot',
        //The native addons of the tree next to the executable: machine code, loaded from the disk
        '--aot-allow-code-from-disk',
        '--outfile', file,
        '--compile-autoload-package-json', '--no-compile-autoload-dotenv', '--no-compile-autoload-bunfig',
        //The icon of the application (Windows)
        ...icon ? [`--windows-icon=${await writeIcon(work, icon)}`] : []
    ], work)
    return `Bun ${bun.version}`
}

/**
 * The packages of a native tree whose addons are built on the V8 API of Node.js (they export
 * node_register_module_v<ABI>), not on Node-API (napi_register_module_v1), which the executables do not load (better-sqlite3)
 * @param files The files of the native tree.
 * @returns The names of the packages (or of the addons of the application itself), sorted.
 */
export function v8Addons(files: NativeFile[]): string[] {
    const names: Set<string> = new Set()
    for (const file of files) {
        if (!file.path.endsWith('.node')) continue
        const content: Buffer = file.content ?? readFileSync(file.source)
        if (!content.includes('node_register_module_v') || content.includes('napi_register_module_v1')) continue
        const at: number = file.path.lastIndexOf('node_modules/')
        const parts: string[] = at < 0 ? [path.posix.basename(file.path)] : file.path.slice(at + 'node_modules/'.length).split('/')
        names.add(parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0])
    }
    return [...names].sort()
}

/**
 * The options of buildExecutable the earlier builders had, which the executables compiled by Bun into machine code
 * have no more
 */
const REMOVED_OPTIONS: Record<string, string> = {
    runtime: 'the executables are compiled by Bun into machine code: leave the runtime out',
    compile: 'the executables are always compiled by Bun into machine code: leave compile out',
    layout: 'the executables are laid out in a directory only (the executable, its native addons and its resources): leave the layout out',
    nodeProgram: 'the executables are compiled by Bun and embed no Node.js: leave nodeProgram out',
    minify: 'the bundles compiled by Bun into machine code are not minified: leave minify out'
}

/**
 * Make the executable of the application for the platform it is made on, which runs without Node.js installed: its
 * scripts compiled into machine code by the Bun of the builder, in the directory dist/<name>, its native addons
 * (native) and its resources (resources) next to it. The executables of the other platforms are made on them (their
 * native addons are built there), as the applications are built there
 * @param options
 */
export async function buildExecutable(options: ExecutableOptions): Promise<ExecutableResult> {
    for (const [name, reason] of Object.entries(REMOVED_OPTIONS)) {
        if ((options as Record<string, unknown>)[name] !== undefined) throw new Error(`The option ${name} of buildExecutable is no more: ${reason}`)
    }
    const project: string = path.resolve(options.project)
    const outdir: string = path.resolve(project, options.outdir ?? 'dist')
    //Bun is found before the application is bundled
    const bun: { command: string, version: string } = await builderBun()
    const work: string = await mkdtemp(path.join(os.tmpdir(), 'lakutata-executable-'))
    try {
        //The directory of the executable: dist/<name>, its native tree and its resources written there (the links of
        //the tree are the ones of their directory)
        const manifest: Record<string, any> = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'))
        const target: string = path.join(outdir, programName(manifest))
        await rm(target, {recursive: true, force: true})
        await mkdir(target, {recursive: true})
        const bundle: BundleResult = await bundleProject({
            ...options,
            compile: true,
            outfile: path.join(work, 'main.cjs'),
            native: 'directory',
            executable: true,
            directories: {native: path.join(target, 'native'), resources: path.join(target, 'resources')},
            //The built-in objects Bun lacks, given by the polyfills
            runtime: await probeRuntime(bun.command)
        })
        const file: string = path.join(target, process.platform === 'win32' ? `${bundle.name}.exe` : bundle.name)
        await rm(file, {force: true})
        //Made aside: codesign takes a directory holding "resources" for a bundle of macOS (its file system ignores the
        //case), whose signature it writes beside the executable (_CodeSignature)
        const made: string = path.join(work, 'executable', path.basename(file))
        await mkdir(path.dirname(made), {recursive: true})
        const warnings: string[] = [...bundle.warnings]
        //The executables compiled by Bun load the addons of Node-API only
        const v8: string[] = v8Addons(bundle.native?.files ?? [])
        if (v8.length) throw new Error(`The executables compiled by Bun load the native addons of Node-API only: the addons of ${v8.join(', ')} are built on the V8 API of Node.js. Use a package built on Node-API instead (for SQLite, the database type sqlite)`)
        //The icon of the application: the one of the executables of Windows (the ones of macOS and Linux have none)
        const application = applicationIcon(project, manifest)
        const icon: Buffer | undefined = application && process.platform === 'win32' ? icoFile(application.image) : undefined
        const runtime: string = await compileWithBun(bun, {...bundle, native: undefined}, work, made, icon)
        //No valid Authenticode signature: the one of bun.exe does not match the executable
        if (process.platform === 'win32') warnings.push(`${path.basename(file)} has no valid signature: sign it (signtool) before distributing it`)
        await copyFile(made, file)
        await chmod(file, 0o755)
        return {
            name: bundle.name,
            file: file,
            platform: `${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`,
            size: (await stat(file)).size,
            native: bundle.native?.modules ?? [],
            workers: bundle.workers,
            files: bundle.files,
            resources: bundle.resources,
            code: bundle.code ?? [],
            directory: target,
            runtime: runtime,
            warnings: warnings
        }
    } finally {
        await rm(work, {recursive: true, force: true})
    }
}
