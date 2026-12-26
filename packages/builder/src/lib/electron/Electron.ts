import {existsSync, readFileSync} from 'node:fs'
import {chmod, mkdir, mkdtemp, rm, stat, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import {relativeName} from '../Paths.js'
import {bundleApplication, type BundleResult} from '../Bundle.js'
import {probeRuntime} from '../polyfills/Polyfills.js'
import type {ExecutableResult} from '../Executable.js'
import {applicationIcon, icnsFile, icoFile, writeLinuxIcons} from '../Icons.js'
import type {InstallerConfig, InstallerOptions, InstallerResult} from '../Installer.js'
import {scriptAction} from '../linux/Linux.js'
import type {NativeFile} from '../Native.js'
import {binaryArchitectures} from '../nwjs/Addons.js'
import {embeddedShell, encodedShell, INSTALLER_HOOKS, resolveScripts, type InstallerHook, type PlatformScripts, type ScriptFile, type TargetScripts} from '../Scripts.js'

/**
 * The installers of the Electron applications by default, the ones of electron-builder (its targets) otherwise
 */
const ELECTRON_TARGETS: Record<'linux' | 'mac' | 'win', string[]> = {linux: ['deb'], mac: ['dmg'], win: ['nsis']}

/**
 * The architectures of the Electron applications of each platform (as node names them, as electron-builder does)
 */
const ELECTRON_ARCHITECTURES: Record<'linux' | 'mac' | 'win', string[]> = {linux: ['x64', 'arm64'], mac: ['x64', 'arm64'], win: ['x64', 'ia32', 'arm64']}

/**
 * The native binaries: the addons, and the libraries they are linked with
 */
const BINARY: RegExp = /\.(node|dylib|dll|so)$|\.so\.\d+(\.\d+)*$/

/**
 * The native addons of a native tree built for none of an architecture of the platform: the packages none of whose
 * binaries (addons, libraries) is a build of the platform for it (a package may hold the builds of several of them,
 * prebuilds/<platform>-<arch>), and the addons of the application itself which are not. A package for another
 * architecture (its cpu in its package.json) is the alternative of its siblings when one of them is for this one: the
 * optional dependencies of a package of the tree (the platform packages of sharp, @img/sharp-darwin-arm64 and
 * @img/sharp-darwin-x64)
 * @param files the files of the tree
 * @param arch
 */
function foreignAddons(files: NativeFile[], arch: string): string[] {
    const ownerOf = (at: string): string | undefined => at.match(/^(?:.*\/)?node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]
    //The format of the binaries of the platform: Mach-O (possibly universal), ELF, PE
    const ofPlatform = (content: Buffer): boolean => content.length >= 4 && (process.platform === 'darwin' ? content.readUInt32BE(0) === 0xcafebabe || [0xfeedfacf, 0xfeedface].includes(content.readUInt32LE(0))
        : process.platform === 'win32' ? content.readUInt16LE(0) === 0x5a4d : content.readUInt32BE(0) === 0x7f454c46)
    const manifests: Map<string, Record<string, any>> = new Map()
    const owners: Map<string, boolean> = new Map()
    for (const file of files) {
        const owner: string | undefined = ownerOf(file.path)
        if (owner && file.path.endsWith(`node_modules/${owner}/package.json`)) {
            try {
                manifests.set(owner, JSON.parse((file.content ?? readFileSync(file.source)).toString()))
            } catch {
                //Not a manifest
            }
            continue
        }
        if (!BINARY.test(file.path)) continue
        const content: Buffer = file.content ?? readFileSync(file.source)
        const key: string = owner ?? file.path
        owners.set(key, (owners.get(key) ?? false) || (ofPlatform(content) && binaryArchitectures(content).includes(arch)))
    }
    const forArch = (name: string): boolean => {
        const cpu: unknown = manifests.get(name)?.cpu
        return !Array.isArray(cpu) || cpu.includes(arch)
    }
    const alternative = (name: string): boolean => !forArch(name) && [...manifests.values()].some((manifest: Record<string, any>): boolean => {
        const optional: string[] = Object.keys(manifest.optionalDependencies ?? {})
        return optional.includes(name) && optional.some((sibling: string): boolean => sibling !== name && owners.get(sibling) === true && forArch(sibling))
    })
    return [...owners].filter(([owner, built]): boolean => !built && !alternative(owner)).map(([owner]): string => owner).sort()
}

/**
 * The moments the installers of electron-builder run the scripts of the application at: the packages of fpm (deb, rpm)
 * all of them; the pkg package of macOS the ones of the installation (an application of macOS is removed by its
 * user); the installer of NSIS but the postremove one (its uninstaller ends with the removal of the files)
 * @param platform
 */
function electronHooks(platform: 'linux' | 'mac' | 'win'): (target: string) => readonly InstallerHook[] {
    return (target: string): readonly InstallerHook[] => {
        if (platform === 'linux') return target === 'deb' || target === 'rpm' ? INSTALLER_HOOKS : []
        if (platform === 'mac') return target === 'pkg' ? ['preinstall', 'postinstall'] : []
        return target === 'nsis' ? ['preinstall', 'postinstall', 'preremove'] : []
    }
}

/**
 * A configuration of electron-builder over another one: its objects merged, its other values replacing
 * @param base
 * @param over
 */
function merge(base: Record<string, any>, over: Record<string, any>): Record<string, any> {
    const merged: Record<string, any> = {...base}
    for (const [key, value] of Object.entries(over)) {
        const plain = (item: unknown): item is Record<string, any> => !!item && typeof item === 'object' && !Array.isArray(item)
        merged[key] = plain(value) && plain(merged[key]) ? merge(merged[key], value) : value
    }
    return merged
}

/**
 * The maintainer of the packages of Linux, which fpm needs with its email ("Name <email>")
 * @param maintainer
 * @param name
 * @param warnings
 */
function packageMaintainer(maintainer: string | undefined, name: string, warnings: string[]): string {
    if (maintainer && /<[^>]+@[^>]+>/.test(maintainer)) return maintainer
    warnings.push(`The packages of Linux need the email of their maintainer ("Name <email>": the author of the package.json, or lakutata.installer.maintainer): ${name}@localhost is given`)
    return `${maintainer || name} <${name}@localhost>`
}

/**
 * The scripts of the packages of fpm (deb, rpm) running the scripts of the application: the ones run before the
 * installation and the removal (given to fpm), the ones run after them (templates of electron-builder: its own ones, then
 * the ones of the application, encoded)
 * @param target
 * @param scripts
 * @param prefix the directory of the application (/opt/<product>)
 * @param templates the directory of the templates of electron-builder
 * @param directory where they are written
 */
async function fpmScripts(target: 'deb' | 'rpm', scripts: TargetScripts, prefix: string, templates: string, directory: string): Promise<Record<string, unknown>> {
    const options: Record<string, unknown> = {}
    const fpm: string[] = []
    await mkdir(directory, {recursive: true})
    const part = (hook: InstallerHook, script: ScriptFile): string[] => [scriptAction(target, hook), 'if [ -n "$lakutata_action" ]; then', ...encodedShell(script, prefix, '"$lakutata_action"'), 'fi']
    for (const hook of INSTALLER_HOOKS) {
        const script: ScriptFile | undefined = scripts.hooks[hook]
        if (!script) continue
        const file: string = path.join(directory, `${target}-${hook}`)
        if (hook === 'preinstall' || hook === 'preremove') {
            await writeFile(file, ['#!/bin/sh', 'set -e', ...part(hook, script), ''].join('\n'), {mode: 0o755})
            fpm.push(hook === 'preinstall' ? '--before-install' : '--before-remove', file)
        } else {
            //The template of electron-builder (the link of the program, the sandbox of Chromium…), then the script
            const template: string = readFileSync(path.join(templates, hook === 'postinstall' ? 'after-install.tpl' : 'after-remove.tpl'), 'utf8')
            await writeFile(file, [template.trimEnd(), '', '# The script of the application', ...part(hook, script), ''].join('\n'), {mode: 0o755})
            options[hook === 'postinstall' ? 'afterInstall' : 'afterRemove'] = file
        }
    }
    if (fpm.length) options.fpm = fpm
    return options
}

/**
 * The scripts of the pkg package of macOS (pkgbuild): what the installation does (the application installed replaced by
 * an upgrade), told by the preinstall script to the postinstall one, and the ones of the application; each run once
 * @param scripts
 * @param prefix the application (/Applications/<product>.app)
 * @param directory where they are written
 */
async function pkgScripts(scripts: TargetScripts, prefix: string, directory: string): Promise<string> {
    await mkdir(directory, {recursive: true})
    const action: string = '"$INSTALLER_TEMP/lakutata-action"'
    const quoted: string = `'${prefix.replace(/'/g, `'\\''`)}'`
    //electron-builder gives them as the scripts of the package and as the ones of its bundle: run once
    const once = (name: string): string[] => [`if [ -n "$INSTALLER_TEMP" ]; then [ -e "$INSTALLER_TEMP/lakutata-${name}" ] && exit 0; touch "$INSTALLER_TEMP/lakutata-${name}"; fi`]
    await writeFile(path.join(directory, 'preinstall'), [
        '#!/bin/sh',
        'set -e',
        ...once('preinstall'),
        `if [ -e ${quoted} ]; then lakutata_action=upgrade; else lakutata_action=install; fi`,
        `if [ -n "$INSTALLER_TEMP" ]; then echo "$lakutata_action" > ${action}; fi`,
        ...scripts.hooks.preinstall ? embeddedShell(scripts.hooks.preinstall, prefix, '"$lakutata_action"') : [],
        ''
    ].join('\n'))
    await chmod(path.join(directory, 'preinstall'), 0o755)
    if (scripts.hooks.postinstall) {
        await writeFile(path.join(directory, 'postinstall'), [
            '#!/bin/sh',
            'set -e',
            ...once('postinstall'),
            `lakutata_action="$(cat ${action} 2>/dev/null || echo install)"`,
            ...embeddedShell(scripts.hooks.postinstall, prefix, '"$lakutata_action"'),
            ''
        ].join('\n'))
        await chmod(path.join(directory, 'postinstall'), 0o755)
    }
    return directory
}

/**
 * The file of NSIS the installer of electron-builder includes: the one of the application, and its macros running the
 * scripts of the application (from its temporary directory): customInit the preinstall one (an upgrade finds the
 * application installed), customInstall the postinstall one, customUnInstall the preremove one (not the one of an
 * upgrade, which runs the uninstaller of the version it replaces)
 * @param scripts
 * @param directory where it is written, with the scripts (marked as UTF-8 for Windows PowerShell)
 */
async function nsisInclude(scripts: TargetScripts, directory: string): Promise<string | undefined> {
    const hooks = scripts.hooks
    if (!hooks.preinstall && !hooks.postinstall && !hooks.preremove) return scripts.include && path.resolve(scripts.include.file)
    await mkdir(directory, {recursive: true})
    const macros: Record<string, InstallerHook | undefined> = {customInit: hooks.preinstall || hooks.postinstall ? 'preinstall' : undefined, customInstall: hooks.postinstall && 'postinstall', customUnInstall: hooks.preremove && 'preremove'}
    for (const [macro, hook] of Object.entries(macros)) {
        if (hook && scripts.include && new RegExp(`!macro\\s+${macro}\\b`).test(scripts.include.content)) throw new Error(`The file of NSIS ${scripts.include.file} defines the macro ${macro}, which runs the ${hook} script of the application: run its code from the script`)
    }
    const run = (hook: InstallerHook, action: string): string[] => {
        const file: string = path.join(directory, `${hook}.ps1`)
        return [
            '  InitPluginsDir',
            '  System::Call \'Kernel32::SetEnvironmentVariable(t "LAKUTATA_INSTALL_DIR", t "$INSTDIR")i\'',
            `  File "/oname=$PLUGINSDIR\\${hook}.ps1" "${file.replace(/\$/g, '$$$$')}"`,
            `  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\\${hook}.ps1" ${action}'`,
            '  Pop $0',
            '  ${If} $0 != "0"',
            `    Abort "The ${hook} script failed ($0)"`,
            '  ${EndIf}'
        ]
    }
    for (const hook of ['preinstall', 'postinstall', 'preremove'] as const) {
        if (hooks[hook]) await writeFile(path.join(directory, `${hook}.ps1`), `\ufeff${hooks[hook]!.content}`)
    }
    const lines: string[] = [
        ...scripts.include ? [`!include "${scripts.include.file}"`, ''] : [],
        '; What the installation does: an upgrade replaces the application installed (the uninstaller, made apart, has none)',
        '!ifndef BUILD_UNINSTALLER',
        '  Var /GLOBAL lakutataAction',
        '!endif',
        '!macro customInit',
        '  StrCpy $lakutataAction "install"',
        '  ${If} ${FileExists} "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"',
        '    StrCpy $lakutataAction "upgrade"',
        '  ${EndIf}',
        ...hooks.preinstall ? run('preinstall', '$lakutataAction') : [],
        '!macroend',
        ...hooks.postinstall ? ['', '!macro customInstall', ...run('postinstall', '$lakutataAction'), '!macroend'] : [],
        ...hooks.preremove ? ['', '!macro customUnInstall', '  ${IfNot} ${isUpdated}', ...run('preremove', 'remove').map((line: string): string => `  ${line}`), '  ${EndIf}', '!macroend'] : [],
        ''
    ]
    const file: string = path.join(directory, 'installer.nsh')
    await writeFile(file, lines.join('\r\n'))
    return file
}

/**
 * The program of the electron package, found as the package finds it (path.txt, ELECTRON_OVERRIDE_DIST_PATH)
 * @param electron The directory of the electron package.
 */
function electronProgram(electron: string): string {
    const pathFile: string = path.join(electron, 'path.txt')
    const executable: string | undefined = existsSync(pathFile) ? readFileSync(pathFile, 'utf8') : undefined
    if (process.env.ELECTRON_OVERRIDE_DIST_PATH) return path.join(process.env.ELECTRON_OVERRIDE_DIST_PATH, executable || 'electron')
    //The electron package downloads its program when Electron first runs (from version 38 on), not when it is installed
    if (!executable) throw new Error('the electron package has not downloaded its program yet (it does when Electron first runs)')
    return path.join(electron, 'dist', executable)
}

/**
 * Make the installers of an Electron application (lakutata.installer.runtime: electron) for the platform it is made on,
 * by electron-builder: its main process bundled with its dependencies (lakutata package bundle), Electron left out; its native
 * addons and its resources (lakutata.resources: its renderer, its preload script) next to its archive (app.asar), in the
 * resources of Electron. The configuration of electron-builder is made from lakutata.installer, lakutata.installer.electron
 * merged over it; the scripts of the application are run by its installers. The installers are the ones of the
 * architecture of the machine, or of another one (options.arch: the Electron of the project is the one of the machine,
 * electron-builder downloads the one of the architecture); the native addons are copied as they are installed, which
 * must be built for it
 * @param project
 * @param manifest
 * @param config
 * @param options
 */
export async function buildElectronInstaller(project: string, manifest: Record<string, any>, config: InstallerConfig, options: InstallerOptions): Promise<InstallerResult> {
    if (config.service) throw new Error('An Electron application is not a service (lakutata.installer.service): it runs in the session of its user')
    const platform: 'linux' | 'mac' | 'win' = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'
    const arch: string = options.arch ?? process.arch
    if (!ELECTRON_ARCHITECTURES[platform].includes(arch)) throw new Error(`The architecture of the Electron application "${arch}" (--arch) must be one of ${platform === 'mac' ? 'macOS' : platform === 'win' ? 'Windows' : 'Linux'}: ${ELECTRON_ARCHITECTURES[platform].join(', ')}`)
    const warnings: string[] = []
    const targets: string[] = options.targets?.length ? options.targets : config[platform]?.targets ?? ELECTRON_TARGETS[platform]
    const nodeRequire: NodeJS.Require = createRequire(path.join(project, 'package.json'))
    let builder: string
    try {
        builder = nodeRequire.resolve('electron-builder')
    } catch {
        throw new Error('The installers of the Electron applications are made by electron-builder: install it (npm install --save-dev electron-builder)')
    }
    const electronBuilder = createRequire(builder)('electron-builder')
    const templates: string = path.join(path.dirname(createRequire(builder).resolve('app-builder-lib/package.json')), 'templates', 'linux')
    const {sanitizeFileName} = createRequire(builder)('builder-util/out/filename')
    let electron: string
    try {
        electron = path.dirname(nodeRequire.resolve('electron/package.json'))
    } catch {
        throw new Error('The Electron application has no electron package: install it (npm install --save-dev electron)')
    }
    const version: string = String(manifest.version ?? '')
    if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error(`The version of the application "${version}" must be a version (1.2.3) of the package.json`)
    const name: string = config.name ?? String(manifest.name ?? 'app').replace(/^@[^/]+\//, '').toLowerCase()
    const productName: string = config.productName ?? (typeof manifest.productName === 'string' ? manifest.productName : name)
    const appId: string = config.appId ?? name
    const description: string = config.description ?? manifest.description ?? productName
    const author: string | undefined = config.maintainer ?? (typeof manifest.author === 'string' ? manifest.author : manifest.author?.name && (manifest.author.email ? `${manifest.author.name} <${manifest.author.email}>` : manifest.author.name))
    //Where the installers put the application
    const prefix: string = platform === 'linux' ? `/opt/${sanitizeFileName(productName)}` : platform === 'mac' ? `/Applications/${productName}.app` : ''
    const scripts: Record<string, TargetScripts> = resolveScripts(project, platform, config[platform] as PlatformScripts | undefined, targets, warnings, electronHooks(platform), false)
    const work: string = await mkdtemp(path.join(os.tmpdir(), 'lakutata-electron-'))
    try {
        //The application of electron-builder: its main process, its package.json; its native addons and its resources next to it
        const application: string = path.join(work, 'app')
        //The directory of the native addons and of the resources, copied into the resources of Electron: electron-builder
        //leaves out the node_modules at the root of a directory it copies, the packages of the native tree
        const extra: string = path.join(work, 'extra')
        //The Node.js of Electron, and the built-in objects it lacks: Electron run as Node.js
        let failure: string = ''
        const runtime: { node: string, lacking: Set<string> } | undefined = await Promise.resolve().then(() => probeRuntime(electronProgram(electron), {...process.env, ELECTRON_RUN_AS_NODE: '1'})).catch((error: Error): undefined => {
            failure = String(error?.message ?? error).split('\n').filter(Boolean).slice(0, 2).join(' ')
            return undefined
        })
        if (!runtime) warnings.push(`Electron could not be started during the build (${failure}): the main process is bundled for the Node.js running the build (${process.versions.node}), with the polyfills of the built-in objects that version lacks`)
        //electron is the one of its runtime
        const bundle: BundleResult = await bundleApplication({
            project: project,
            entry: options.entry,
            minify: options.minify,
            outfile: path.join(application, 'main.cjs'),
            directories: {native: path.join(extra, 'main.native'), resources: path.join(extra, 'main.resources')},
            ...runtime ? {node: runtime.node, runtime: runtime} : {}
        }, ['electron'])
        warnings.push(...bundle.warnings)
        //The native addons of another architecture: copied as they are installed (for the machine)
        const foreign: string[] = arch === process.arch ? [] : foreignAddons(bundle.native?.files ?? [], arch)
        if (foreign.length) throw new Error(`The native addons of ${foreign.join(', ')} are not built for ${arch}: the installers copy them as they are installed. Install their builds of ${arch} (electron-rebuild --arch ${arch} for the ones built from their sources), or make the installers on a machine of ${arch}`)
        const maintainer: string = platform === 'linux' ? packageMaintainer(author, name, warnings) : author ?? name
        //The packages of fpm need a homepage
        let homepage: string | undefined = config.homepage ?? (typeof manifest.homepage === 'string' ? manifest.homepage : undefined)
        if (!homepage && platform === 'linux') {
            warnings.push('The packages of Linux need the homepage of the application (the homepage of the package.json, or lakutata.installer.homepage): NONE is given')
            homepage = 'NONE'
        }
        await writeFile(path.join(application, 'package.json'), `${JSON.stringify({
            name: name,
            productName: productName,
            version: version,
            description: description,
            author: maintainer,
            homepage: homepage,
            license: config.license ?? manifest.license,
            //The name of the windows on Linux, which associates them with the launcher of the application
            desktopName: `${name}.desktop`,
            main: 'main.cjs'
        }, null, 2)}\n`)
        await writeFile(path.join(work, 'package.json'), `${JSON.stringify({name: name, version: version, private: true}, null, 2)}\n`)
        const outdir: string = path.resolve(project, options.outdir ?? path.join('dist', 'installer'))
        const own: Record<string, unknown> = {}
        for (const target of targets) {
            const resolved: TargetScripts | undefined = scripts[target]
            if (!resolved) continue
            if (platform === 'linux' && (target === 'deb' || target === 'rpm') && Object.keys(resolved.hooks).length) own[target] = await fpmScripts(target, resolved, prefix, templates, path.join(work, 'scripts'))
            if (platform === 'mac' && target === 'pkg' && Object.keys(resolved.hooks).length) own.pkg = {scripts: await pkgScripts(resolved, prefix, path.join(work, 'pkg-scripts'))}
            if (platform === 'win' && target === 'nsis') {
                const include: string | undefined = await nsisInclude({...resolved, include: resolved.include && {...resolved.include, file: path.resolve(project, resolved.include.file)}}, path.join(work, 'nsis'))
                if (include) own.nsis = {include: include}
            }
        }
        //The icon of the application, in the formats of the platform: icns (macOS), ico (Windows), the PNG of each size (Linux)
        const appIcon = applicationIcon(project, manifest)
        const icons: Record<string, unknown> = {}
        if (appIcon) {
            const directory: string = path.join(work, 'icons')
            await mkdir(directory, {recursive: true})
            if (platform === 'mac') {
                if (appIcon.image.width < 1024) warnings.push(`The icon of the application ${relativeName(project, appIcon.file)} is ${appIcon.image.width} pixels: 1024 make the icons of the Retina screens of macOS`)
                await writeFile(path.join(directory, 'icon.icns'), icnsFile(appIcon.image))
                icons.mac = {icon: path.join(directory, 'icon.icns')}
            } else if (platform === 'win') {
                await writeFile(path.join(directory, 'icon.ico'), icoFile(appIcon.image))
                icons.win = {icon: path.join(directory, 'icon.ico')}
            } else {
                await writeLinuxIcons(appIcon.image, path.join(directory, 'linux'))
                icons.linux = {icon: path.join(directory, 'linux')}
            }
        }
        const electronDist: string = path.join(electron, 'dist')
        const generated: Record<string, unknown> = {
            appId: appId,
            productName: productName,
            electronVersion: JSON.parse(readFileSync(path.join(electron, 'package.json'), 'utf8')).version,
            //The Electron of the project (the one of the machine): not downloaded again; electron-builder downloads the one of
            //another architecture
            ...arch === process.arch && existsSync(electronDist) ? {electronDist: electronDist} : {},
            directories: {app: 'app', output: outdir},
            files: ['main.cjs', 'package.json'],
            extraResources: bundle.nativeDirectory || bundle.resourcesDirectory ? [{from: extra}] : [],
            //The dependencies are bundled
            npmRebuild: false,
            ...platform === 'linux' ? {linux: {maintainer: maintainer, ...config.vendor ? {vendor: config.vendor} : {}}} : {},
            ...own
        }
        //Their own configurations (the one of Linux has its maintainer)
        for (const [key, value] of Object.entries(icons)) generated[key] = {...generated[key] as Record<string, unknown>, ...value as Record<string, unknown>}
        const electronConfig: unknown = config.electron ?? {}
        if (!electronConfig || typeof electronConfig !== 'object' || Array.isArray(electronConfig)) throw new Error('The configuration of electron-builder (lakutata.installer.electron) must be an object')
        for (const target of Object.keys(own)) {
            for (const option of ['afterInstall', 'afterRemove', 'fpm', 'include', 'scripts']) {
                if ((electronConfig as Record<string, any>)[target]?.[option] !== undefined && (own[target] as Record<string, unknown>)[option] !== undefined) throw new Error(`lakutata.installer.electron.${target}.${option} replaces what runs the scripts of the application: give the script to lakutata.installer.${platform}.scripts`)
            }
        }
        const merged: Record<string, any> = merge(generated, electronConfig as Record<string, any>)
        //The 7-Zip of electron-builder filters the executables of ARM64 (the ones packed) by its ARM64 filter, which the
        //installers of NSIS do not extract (they leave them out): the BCJ filter is the one they extract
        const filter: boolean = platform === 'win' && arch === 'arm64' && process.env.ELECTRON_BUILDER_7Z_FILTER === undefined
        if (filter) process.env.ELECTRON_BUILDER_7Z_FILTER = 'BCJ'
        let artifacts: string[]
        try {
            artifacts = await electronBuilder.build({
                projectDir: work,
                targets: electronBuilder.Platform.current().createTarget(targets, electronBuilder.Arch[arch]),
                config: merged,
                publish: 'never'
            })
        } finally {
            if (filter) delete process.env.ELECTRON_BUILDER_7Z_FILTER
        }
        const files: { target: string, file: string, size: number }[] = []
        for (const file of artifacts.filter((artifact: string): boolean => !/\.(blockmap|yml)$/.test(artifact))) {
            const target: string = targets.find((candidate: string): boolean => file.toLowerCase().endsWith(`.${candidate.toLowerCase()}`)) ?? path.extname(file).slice(1)
            files.push({target: target, file: file, size: (await stat(file)).size})
        }
        const electronVersion: string = merged.electronVersion
        const executable: ExecutableResult = {
            name: productName,
            file: application,
            platform: `${process.platform}-${arch}`,
            size: bundle.size,
            native: bundle.native?.modules ?? [],
            workers: bundle.workers,
            files: bundle.files,
            resources: bundle.resources,
            code: [],
            directory: application,
            runtime: `Electron v${electronVersion}`,
            warnings: []
        }
        return {name: name, version: version, files: files, executable: executable, warnings: warnings}
    } finally {
        await rm(work, {recursive: true, force: true})
    }
}
