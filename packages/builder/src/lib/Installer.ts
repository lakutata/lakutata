import {readFile, mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {programName} from './Bundle.js'
import {buildElectronInstaller} from './electron/Electron.js'
import {buildNwjsApp, type NwjsApp} from './nwjs/Package.js'
import {buildExecutable, type ExecutableResult} from './Executable.js'
import {applicationIcon, icoFile} from './Icons.js'
import {detectLibc} from './Platform.js'
import {resolveScripts, type InstallerScripts, type NativeScripts, type PlatformScripts, type TargetScripts} from './Scripts.js'
import {buildLinuxPackages, LINUX_TARGETS, type LinuxTarget} from './linux/Linux.js'
import {buildMacPackages, MAC_TARGETS, type MacTarget} from './mac/Mac.js'
import {buildWindowsPackages, WINDOWS_TARGETS, type WindowsTarget} from './win/Windows.js'

/**
 * The service an installer registers (systemd, OpenRC): the application runs at the start of the system
 */
export type ServiceOptions = {
    /**
     * The name of the service, the one of the package by default
     */
    name?: string
    description?: string
    /**
     * The arguments of the application
     */
    args?: string[]
    /**
     * Its environment, written to the environment file of the service (/etc/<name>/<name>.env), which the
     * administrators change: MODE=production by default
     */
    env?: Record<string, string>
    /**
     * The user running it: a system user named after the package by default (created by the installer), or root; on
     * Windows, its virtual account by default (NT SERVICE\<service>), LocalService, NetworkService or LocalSystem
     */
    user?: string
    /**
     * Whether it is started again when it exits: on-failure (by default), always or no
     */
    restart?: 'on-failure' | 'always' | 'no'
    /**
     * Whether it is enabled and started by the installation (by default), or by the administrators
     */
    autoStart?: boolean
}

/**
 * The installers of an application, declared by the "lakutata.installer" of its package.json (as the configuration of
 * electron-builder)
 */
export type InstallerConfig = {
    /**
     * The name of the package (lower case), the one of the program by default
     */
    name?: string
    /**
     * The identifier of the application (reverse DNS: com.acme.app), its name by default: the identifier of the package
     * of macOS and the label of its service (launchd), the key of its uninstaller and of its upgrades on Windows
     */
    appId?: string
    /**
     * The name of the application shown to the users (the installers, the programs of Windows), its name by default
     */
    productName?: string
    /**
     * The description, the maintainer, the home page and the license: the ones of the package.json by default
     */
    description?: string
    maintainer?: string
    homepage?: string
    license?: string
    vendor?: string
    /**
     * The runtime of the executable: node (by default); electron for the Electron applications, whose installers are
     * made by electron-builder; nwjs for the applications of NW.js (lakutata.nwjs: its version), installed as desktop
     * applications (shortcuts, /Applications, desktop entries)
     */
    runtime?: 'node' | 'electron' | 'nwjs'
    /**
     * Whether the executable is compiled by Bun, its scripts into machine code (runtime node only)
     */
    compile?: boolean
    /**
     * The configuration of electron-builder of an Electron application, merged over the one made from lakutata.installer
     */
    electron?: Record<string, unknown>
    /**
     * Whether the program is in the PATH of the system (/usr/bin/<program>), by default
     */
    addToPath?: boolean
    /**
     * The service of the application, none by default
     */
    service?: boolean | ServiceOptions
    linux?: {
        /**
         * The packages: deb, rpm and tar.gz on the systems of the glibc, apk and tar.gz on the ones of musl (Alpine) by
         * default
         */
        targets?: LinuxTarget[]
        /**
         * The packages of the system it needs
         */
        depends?: string[]
        recommends?: string[]
        section?: string
        priority?: string
        /**
         * The scripts the packages run (sh), given install, upgrade or remove
         */
        scripts?: InstallerScripts
        /**
         * The ones of each package, replacing them; its native scripts, run as nFPM gives them to the package (with its
         * own arguments)
         */
        deb?: { scripts?: InstallerScripts, nativeScripts?: NativeScripts }
        rpm?: { scripts?: InstallerScripts, nativeScripts?: NativeScripts }
        apk?: { scripts?: InstallerScripts, nativeScripts?: NativeScripts }
        archlinux?: { scripts?: InstallerScripts, nativeScripts?: NativeScripts }
    }
    mac?: {
        /**
         * The installers: pkg and tar.gz by default
         */
        targets?: MacTarget[]
        /**
         * The scripts the package runs (sh), given install, upgrade or remove (the removal is the one of its uninstall
         * script)
         */
        scripts?: InstallerScripts
        pkg?: { scripts?: InstallerScripts }
    }
    win?: {
        /**
         * The installers: nsis, msi and zip by default
         */
        targets?: WindowsTarget[]
        /**
         * The scripts the installers run (PowerShell, .ps1), given install, upgrade or remove
         */
        scripts?: InstallerScripts
        /**
         * The ones of the installer of NSIS, replacing them; the file of NSIS it includes (.nsh), its macros inserted
         * (customHeader, customInit, customInstall, customUnInit, customUnInstall)
         */
        nsis?: { scripts?: InstallerScripts, include?: string }
        msi?: { scripts?: InstallerScripts }
    }
}

export type InstallerOptions = {
    /**
     * The directory of the project (its package.json)
     */
    project: string
    entry?: string
    minify?: boolean
    /**
     * The packages made, the ones of the configuration by default
     */
    targets?: string[]
    /**
     * The directory of the packages, dist/installer by default
     */
    outdir?: string
    /**
     * The node program embedded in the executable (nodeProgram of buildExecutable), the one running the build by default
     */
    nodeProgram?: string
    /**
     * The architecture of an application of Electron or of NW.js (process.arch: x64, ia32, arm64), the one of the machine
     * by default: arm64 for the Macs of Apple silicon made on a Mac of Intel, ia32 for the 32-bit systems of Windows
     * (Windows 7). The native addons of an Electron application are copied as they are installed: they must be built for
     * it
     */
    arch?: string
    /**
     * Called with what is being downloaded: the runtime of NW.js, the tools making the installers
     */
    progress?: (line: string) => void
}

export type InstallerResult = {
    name: string
    version: string
    /**
     * The packages made
     */
    files: { target: string, file: string, size: number }[]
    /**
     * The executable they install, undefined for the applications of NW.js
     */
    executable?: ExecutableResult
    /**
     * The application of NW.js they install (runtime nwjs)
     */
    nwjs?: NwjsApp
    warnings: string[]
}

/**
 * What an installer installs, resolved from the configuration
 */
export type InstallerPlan = {
    /**
     * The name of the package, its identifier, the name of the program, the version
     */
    name: string
    appId: string
    productName: string
    program: string
    version: string
    description: string
    maintainer: string
    homepage?: string
    license?: string
    vendor?: string
    addToPath: boolean
    service?: Required<Omit<ServiceOptions, 'description'>> & { description: string }
    /**
     * The packages of the system it needs and recommends, its section and its priority (deb)
     */
    depends: string[]
    recommends: string[]
    section?: string
    priority?: string
    /**
     * The directory of the executable, its native addons and its resources
     */
    directory: string
    /**
     * Where it is installed (/opt/<name> on Linux, /usr/local/lib/<name> on macOS)
     */
    prefix: string
    /**
     * The scripts of the application each installer runs
     */
    scripts: Record<string, TargetScripts>
    /**
     * The icon of the installers of Windows and of their application (ico), made from the icon of the application
     * (lakutata.icon), none without it
     */
    icon?: string
    /**
     * The architecture of the program (process.arch: x64, ia32, arm64), which names the packages and, on Windows, the
     * directory of the programs it is installed into
     */
    arch: string
    /**
     * A desktop application (NW.js): its executable in the directory (<product>.exe, <product>.app, <program>), given
     * shortcuts (Windows), a desktop entry and icons (Linux), installed into /Applications (macOS); without service and
     * outside the PATH by default; its icon (a PNG image: lakutata.icon), which the icons of Linux are made of
     */
    desktop?: { executable: string, icon?: string }
}

/**
 * The maintainer of the package.json: its author
 * @param author
 */
function packageAuthor(author: unknown): string | undefined {
    if (typeof author === 'string' && author.trim()) return author.trim()
    if (author && typeof author === 'object' && typeof (author as { name?: unknown }).name === 'string') {
        const {name, email} = author as { name: string, email?: string }
        return email ? `${name} <${email}>` : name
    }
    return undefined
}

/**
 * The runtimes of the installers (lakutata.installer.runtime)
 */
const INSTALLER_RUNTIMES = ['node', 'electron', 'nwjs'] as const

/**
 * The configuration of the installers of a project, checked
 * @param manifest
 */
function installerConfig(manifest: Record<string, any>): InstallerConfig {
    const config: unknown = manifest.lakutata?.installer ?? {}
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('The installers of the application (lakutata.installer of its package.json) must be an object')
    const {runtime, compile} = config as InstallerConfig
    if (runtime !== undefined && !(INSTALLER_RUNTIMES as readonly unknown[]).includes(runtime)) throw new Error(`The runtime of the installers (lakutata.installer.runtime) must be one of ${INSTALLER_RUNTIMES.join(', ')}: ${JSON.stringify(runtime)} is not. An executable compiled by Bun is made by "compile": true`)
    if (compile !== undefined && typeof compile !== 'boolean') throw new Error('Whether the executable is compiled by Bun (lakutata.installer.compile) must be true or false')
    if (compile && runtime !== undefined && runtime !== 'node') throw new Error(`The executables compiled by Bun (lakutata.installer.compile) are the ones of the runtime node: the applications of ${runtime === 'electron' ? 'Electron' : 'NW.js'} run in their own runtime`)
    return config as InstallerConfig
}

/**
 * Make the installers of the application for the platform it is made on (the installers of the other platforms are
 * made on them, as its executables): its executable in a directory, with its native addons and its resources, installed
 * in /opt/<name> (Linux) or /usr/local/lib/<name> (macOS), its program in the PATH, its service registered (systemd,
 * OpenRC, launchd)
 * @param options
 */
export async function buildInstaller(options: InstallerOptions): Promise<InstallerResult> {
    const project: string = path.resolve(options.project)
    const manifest: Record<string, any> = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'))
    const config: InstallerConfig = installerConfig(manifest)
    if (config.runtime === 'electron') return buildElectronInstaller(project, manifest, config, options)
    //The executables are the ones of the machine (its node, its native addons)
    if (config.runtime !== 'nwjs' && options.arch !== undefined && options.arch !== process.arch) throw new Error(`The installers of the executables are made for the architecture of the machine (${process.arch}): make the ones of ${options.arch} on a machine of ${options.arch}, or in a container of it. --arch chooses the architecture of the Electron and NW.js applications`)
    const mac: boolean = process.platform === 'darwin'
    const windows: boolean = process.platform === 'win32'
    if (process.platform !== 'linux' && !mac && !windows) throw new Error(`The installers of ${process.platform} are not supported: the ones of Linux are made on Linux, the ones of macOS on macOS, the ones of Windows on Windows`)
    const libc: 'glibc' | 'musl' | undefined = detectLibc()
    //A desktop application (NW.js): its installers by default the ones of the desktop applications (as electron-builder)
    const desktop: boolean = config.runtime === 'nwjs'
    const targets: string[] = options.targets?.length ? options.targets
        : mac ? config.mac?.targets ?? (desktop ? ['dmg'] : ['pkg', 'tar.gz'])
            : windows ? config.win?.targets ?? (desktop ? ['nsis'] : ['nsis', 'msi', 'zip'])
                : config.linux?.targets ?? (libc === 'glibc' ? (desktop ? ['deb'] : ['deb', 'rpm', 'tar.gz']) : desktop ? ['tar.gz'] : ['apk', 'tar.gz'])
    for (const target of targets) {
        if (mac) {
            if (!MAC_TARGETS.includes(target as MacTarget)) throw new Error(`The installer ${target} is not one of macOS (${MAC_TARGETS.join(', ')})`)
            continue
        }
        if (windows) {
            if (!WINDOWS_TARGETS.includes(target as WindowsTarget)) throw new Error(`The installer ${target} is not one of Windows (${WINDOWS_TARGETS.join(', ')})`)
            continue
        }
        if (!LINUX_TARGETS.includes(target as LinuxTarget)) throw new Error(`The installer ${target} is not one of Linux (${LINUX_TARGETS.join(', ')})`)
        //The executable links the C library of the system it is made on
        if (target === 'apk' && libc !== 'musl') throw new Error('The apk packages are made on Alpine (musl): the executables made on the systems of the glibc do not run there')
        if (['deb', 'rpm', 'archlinux'].includes(target) && libc !== 'glibc') throw new Error(`The ${target} packages are made on a system of the glibc: the executables made on Alpine (musl) do not run there`)
    }
    const program: string = programName(manifest)
    const name: string = config.name ?? program.toLowerCase()
    if (!/^[a-z0-9][a-z0-9+.-]*$/.test(name)) throw new Error(`The name of the package "${name}" must be lower case letters, digits, "+", "-" and "." (lakutata.installer.name)`)
    const version: string = String(manifest.version ?? '')
    if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error(`The version of the package "${version}" must be a version (1.2.3) of the package.json`)
    const warnings: string[] = []
    let maintainer: string | undefined = config.maintainer ?? packageAuthor(manifest.author)
    if (!maintainer) {
        maintainer = name
        warnings.push(`The packages have no maintainer: give it (the author of the package.json, or lakutata.installer.maintainer)`)
    }
    const appId: string = config.appId ?? name
    if (!/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(appId)) throw new Error(`The identifier of the application "${appId}" must be letters, digits, "." and "-" (lakutata.installer.appId)`)
    const service: ServiceOptions | undefined = config.service === true ? {} : config.service || undefined
    if (desktop && service) throw new Error('A desktop application (lakutata.installer.runtime nwjs) has no service (lakutata.installer.service)')
    if (service?.name !== undefined && !/^[A-Za-z0-9_.@-]+$/.test(service.name)) throw new Error(`The name of the service "${service.name}" must be letters, digits, "_", ".", "@" and "-"`)
    //A user of the system (Linux, macOS), an account of Windows (DOMAIN\user, NT SERVICE\name, a managed account ending in $)
    if (service?.user !== undefined && !(windows ? /^[A-Za-z0-9_][A-Za-z0-9_. @-]*(\\[A-Za-z0-9_][A-Za-z0-9_. @-]*)?\$?$/ : /^[A-Za-z_][A-Za-z0-9_.-]*$/).test(service.user)) {
        throw new Error(`The user of the service "${service.user}" must be ${windows ? 'an account of Windows (LocalService, NetworkService, LocalSystem, DOMAIN\\user)' : 'a name of user: letters, digits, "_", "." and "-"'} (lakutata.installer.service.user)`)
    }
    const platform: 'linux' | 'mac' | 'win' = mac ? 'mac' : windows ? 'win' : 'linux'
    const scripts: Record<string, TargetScripts> = resolveScripts(project, platform, config[platform] as PlatformScripts | undefined, targets, warnings)
    const application = applicationIcon(project, manifest)
    const work: string = await mkdtemp(path.join(os.tmpdir(), 'lakutata-installer-'))
    try {
        //The icon of the installers of Windows (the executable has it too)
        let icon: string | undefined
        if (windows && application) {
            icon = path.join(work, 'icon.ico')
            await writeFile(icon, icoFile(application.image))
        }
        //The executable and what it loads; or the application of NW.js (its runtime, its executable named after it)
        const nwjs: NwjsApp | undefined = desktop ? await buildNwjsApp({project: project, entry: options.entry, minify: options.minify, arch: options.arch, outdir: path.join(work, 'stage'), progress: options.progress}) : undefined
        const executable: ExecutableResult | undefined = nwjs ? undefined : await buildExecutable({
            project: project,
            entry: options.entry,
            minify: options.minify,
            compile: config.compile,
            nodeProgram: options.nodeProgram,
            layout: 'directory',
            outdir: path.join(work, 'stage')
        })
        warnings.push(...executable?.warnings ?? nwjs!.stage.bundle.warnings)
        //The directory installed: the one of the bundle of macOS (/Applications/<product>.app), the one of the runtime of NW.js
        const installed: string = nwjs ? (mac ? path.dirname(nwjs.directory) : nwjs.directory) : executable!.directory!
        const launcher: string | undefined = nwjs && path.basename(mac ? nwjs.directory : nwjs.executable)
        const plan: InstallerPlan = {
            name: name,
            appId: appId,
            productName: config.productName ?? (typeof manifest.productName === 'string' ? manifest.productName : name),
            program: program,
            version: version,
            //An empty description is none (the one of a project created without it): Windows Installer refuses it
            description: config.description || manifest.description || name,
            maintainer: maintainer,
            homepage: config.homepage ?? (typeof manifest.homepage === 'string' ? manifest.homepage : undefined),
            license: config.license ?? (typeof manifest.license === 'string' ? manifest.license : undefined),
            vendor: config.vendor,
            addToPath: config.addToPath ?? !desktop,
            depends: config.linux?.depends ?? [],
            recommends: config.linux?.recommends ?? [],
            section: config.linux?.section,
            priority: config.linux?.priority,
            service: service && {
                name: service.name ?? name,
                description: service.description || config.description || manifest.description || name,
                args: service.args ?? [],
                env: {MODE: 'production', ...service.env},
                //The users of the services of macOS are hidden by their names (_www), the ones of Windows are virtual
                user: service.user ?? (mac ? `_${name}` : windows ? `NT SERVICE\\${service.name ?? name}` : name),
                restart: service.restart ?? 'on-failure',
                autoStart: service.autoStart ?? true
            },
            directory: installed,
            prefix: mac ? (launcher ? `/Applications/${launcher}` : `/usr/local/lib/${name}`) : windows ? `C:\\Program Files\\${name}` : `/opt/${name}`,
            scripts: scripts,
            icon: icon,
            arch: nwjs ? nwjs.runtime.platform.slice(nwjs.runtime.platform.indexOf('-') + 1) : process.arch,
            ...launcher ? {desktop: {executable: launcher, icon: application?.file}} : {}
        }
        const outdir: string = path.resolve(project, options.outdir ?? path.join('dist', 'installer'))
        await mkdir(outdir, {recursive: true})
        const files = mac ? await buildMacPackages(plan, targets as MacTarget[], path.join(work, 'mac'), outdir)
            : windows ? await buildWindowsPackages(plan, targets as WindowsTarget[], path.join(work, 'win'), outdir, options.progress)
                : await buildLinuxPackages(plan, targets as LinuxTarget[], path.join(work, 'linux'), outdir, options.progress)
        return {name: name, version: version, files: files, ...executable ? {executable: executable} : {}, ...nwjs ? {nwjs: nwjs} : {}, warnings: warnings}
    } finally {
        await rm(work, {recursive: true, force: true})
    }
}
