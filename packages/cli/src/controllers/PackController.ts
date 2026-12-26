import path from 'node:path'
import {Controller} from 'lakutata/com/entrypoint'
import {CLIAction} from 'lakutata/decorator/ctrl'
import {BundleDTO} from '../dtos/BundleDTO.js'
import {ExecutableDTO} from '../dtos/ExecutableDTO.js'
import {InstallerDTO} from '../dtos/InstallerDTO.js'
import type {BundleResult, ExecutableResult, InstallerResult} from '@lakutata/builder'
import {loadBuilder} from '../lib/Builder.js'
import {done, step, warn} from '../lib/Output.js'

/**
 * A size in megabytes
 * @param size
 */
function megabytes(size: number): string {
    return `${(size / 1024 / 1024).toFixed(1)} MB`
}

/**
 * The commands packing the application of the current directory (lakutata package): into one JavaScript file, into an
 * executable, or into its installers
 */
export class PackController extends Controller {

    @CLIAction('package bundle', BundleDTO, {description: 'Bundle the compiled application and its dependencies into one file run by node'})
    public async bundle(input: BundleDTO): Promise<undefined> {
        const {bundleProject} = await loadBuilder(process.cwd())
        const result: BundleResult = await bundleProject({project: process.cwd(), entry: input.entry, outfile: input.outfile, minify: input.minify, node: input.node})
        done(`${path.relative(process.cwd(), result.outfile)} (${megabytes(result.size)}): node ${path.relative(process.cwd(), result.outfile)}`)
        //The native addons and the scripts of the workers are next to the bundle, which is distributed with them
        if (result.nativeDirectory) {
            const addons: boolean = !!result.native!.modules.length || result.native!.files.some((file): boolean => file.path.endsWith('.node'))
            const contents: string[] = [
                ...addons ? [`the native addons (${result.native!.modules.join(', ') || 'of the application'})`] : [],
                ...result.workers.length ? [`the scripts run on their own (${result.workers.join(', ')})`] : [],
                ...result.files.length ? [`the files read by their paths (${result.files.join(', ')})`] : []
            ]
            done(`${path.relative(process.cwd(), result.nativeDirectory)}: ${contents.join(' and ')}, distributed with the bundle`)
        }
        if (result.resourcesDirectory) done(`${path.relative(process.cwd(), result.resourcesDirectory)}: the resources (${result.resources.join(', ')}), distributed with the bundle`)
        //A builder older than the tool gives no polyfills
        if (result.polyfills?.length) step(`The built-in objects the Node.js of the bundle lacks, implemented at its start: ${result.polyfills.join(', ')}`)
        for (const warning of result.warnings) warn(warning)
        return undefined
    }

    @CLIAction('package exe', ExecutableDTO, {description: 'Compile the application into machine code with Bun for this platform: an executable which runs without Node.js installed, its native addons and its resources next to it'})
    public async executable(input: ExecutableDTO): Promise<undefined> {
        const {buildExecutable} = await loadBuilder(process.cwd())
        const result: ExecutableResult = await buildExecutable({project: process.cwd(), entry: input.entry, outdir: input.outdir})
        //A builder older than the tool makes the executables of Node.js
        if (!result.runtime.startsWith('Bun ')) throw new Error('The builder of the project (@lakutata/builder) makes the executables of Node.js: install the one of this version of the tool, which compiles them with Bun')
        step(`Compiled into machine code by ${result.runtime}`)
        if (result.native.length) step(`Native addons next to the executable: ${result.native.join(', ')}`)
        if (result.resources.length) step(`Resources next to the executable: ${result.resources.join(', ')}`)
        if (result.code.length) step(`Scripts of the resources compiled into the executable: ${result.code.join(', ')}`)
        if (result.workers.length) step(`Scripts run on their own compiled into the executable: ${result.workers.join(', ')}`)
        if (result.files.length) step(`Files read by their paths next to the executable: ${result.files.join(', ')}`)
        for (const warning of result.warnings) warn(warning)
        done(`${path.relative(process.cwd(), result.directory)}: the executable and what it loads, distributed together`)
        done(`${path.relative(process.cwd(), result.file)} (${result.platform}, ${megabytes(result.size)})`)
        return undefined
    }

    @CLIAction('package installer', InstallerDTO, {description: 'Make the installers of the compiled application for this platform: its executable, its native addons and its resources installed, its program in the PATH, its service registered'})
    public async installer(input: InstallerDTO): Promise<undefined> {
        const {buildInstaller} = await loadBuilder(process.cwd())
        const result: InstallerResult = await buildInstaller({project: process.cwd(), targets: input.target, outdir: input.outdir, entry: input.entry, minify: input.minify, arch: input.arch, progress: (line: string): void => step(`Downloading ${line}`)})
        if (result.nwjs) {
            step(`NW.js ${result.nwjs.runtime.version} (${result.nwjs.runtime.platform}): ${path.basename(result.nwjs.directory)}`)
            if (result.nwjs.stage.addons.rebuilt.length) step(`Native addons built for NW.js: ${result.nwjs.stage.addons.rebuilt.join(', ')}`)
            if (result.nwjs.stage.addons.renamed.length) step(`Native addons loading the Node.js of NW.js (node.dll): ${result.nwjs.stage.addons.renamed.join(', ')}`)
        }
        if (result.executable) {
            //A builder older than the tool makes the executables of Node.js; an Electron application embeds its runtime
            if (result.executable.runtime.startsWith('Node.js ')) throw new Error('The builder of the project (@lakutata/builder) makes the executables of Node.js: install the one of this version of the tool, which compiles them with Bun')
            step(result.executable.runtime.startsWith('Bun ') ? `Compiled into machine code by ${result.executable.runtime}` : `${result.executable.runtime} embedded`)
            if (result.executable.native.length) step(`Native addons: ${result.executable.native.join(', ')}`)
            if (result.executable.resources.length) step(`Resources: ${result.executable.resources.join(', ')}`)
        }
        for (const warning of result.warnings) warn(warning)
        for (const file of result.files) done(`${path.relative(process.cwd(), file.file)} (${file.target}, ${megabytes(file.size)})`)
        return undefined
    }
}
