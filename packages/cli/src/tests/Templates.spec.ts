import {after, describe, it} from 'node:test'
import assert from 'node:assert'
import {execFile, type ExecFileException, execFileSync, execSync, spawn} from 'node:child_process'
import {constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {BUILTIN_TEMPLATES, type TemplateInfo} from '../lib/TemplateCatalog.js'
import {NO_NODE_EXECUTABLE, NODE_PROGRAM} from './support/NodeProgram.js'
import {linkCommand, runCommand} from './support/Workspace.js'

/**
 * The root of the repository
 */
const ROOT: string = fileURLToPath(new URL('../../../../../', import.meta.url))

const CLI: string = fileURLToPath(new URL('../CLIApp.js', import.meta.url))

const work: string = mkdtempSync(path.join(tmpdir(), 'lakutata-templates-'))

/**
 * The cache of the runtimes of NW.js (150 to 400 MB each), kept between the runs of the tests
 */
const NWJS_CACHE: string = path.join(tmpdir(), 'lakutata-tests-nwjs')

/**
 * Run a command
 * @param command
 * @param args
 * @param cwd
 * @param extra its environment variables
 */
function runIn(command: string, args: string[], cwd: string, extra: NodeJS.ProcessEnv = {}): Promise<{ code: number, output: string }> {
    //The tests of the project run on their own, not as tests nested in the running ones
    const {NODE_TEST_CONTEXT, ...env} = process.env
    void NODE_TEST_CONTEXT
    return runCommand(command, args, cwd, {...env, LAKUTATA_CACHE_DIR: path.join(work, 'cache'), NEXT_TELEMETRY_DISABLED: '1', ...extra}, 1800000)
}

/**
 * Link a package of the repository into the node_modules of a project
 * @param project
 * @param name
 * @param target
 */
function linkPackage(project: string, name: string, target: string): void {
    const link: string = path.join(project, 'node_modules', name)
    mkdirSync(path.dirname(link), {recursive: true})
    symlinkSync(target, link, 'dir')
}

/**
 * Copy packages of the repository and the dependencies they load into a project (cloned where the file system can): the
 * builds which trace the files they load (the standalone build of next) take the ones of the project, not the ones its
 * links lead to
 * @param project
 * @param names
 */
function copyPackages(project: string, names: string[]): void {
    const copied: Set<string> = new Set()
    const copy = (name: string): void => {
        const source: string = path.join(ROOT, 'node_modules', name)
        if (copied.has(name) || !existsSync(source)) return
        copied.add(name)
        cpSync(source, path.join(project, 'node_modules', name), {recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE})
        const manifest = JSON.parse(readFileSync(path.join(source, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>, optionalDependencies?: Record<string, string> }
        //The ones in its own node_modules are copied with it
        for (const dependency of Object.keys({...manifest.dependencies, ...manifest.optionalDependencies})) {
            if (!existsSync(path.join(source, 'node_modules', dependency))) copy(dependency)
        }
    }
    for (const name of names) copy(name)
}

/**
 * Install the dependencies of a project from the repository: the framework and the tool are its packages, the others its dependencies
 * @param project
 * @param names the third-party dependencies
 * @param typescript the directory of the TypeScript of the project, the one of the repository by default
 */
function install(project: string, names: string[], typescript: string = path.join(ROOT, 'node_modules', 'typescript')): void {
    linkPackage(project, 'lakutata', path.join(ROOT, 'packages', 'lakutata'))
    linkPackage(project, '@lakutata/cli', path.join(ROOT, 'packages', 'cli'))
    linkPackage(project, 'typescript', typescript)
    for (const name of names) linkPackage(project, name, path.join(ROOT, 'node_modules', name))
    //The commands of the scripts
    mkdirSync(path.join(project, 'node_modules', '.bin'), {recursive: true})
    linkCommand(path.join(project, 'node_modules', '.bin'), 'tsc', path.join(typescript, 'bin', 'tsc'))
    linkCommand(path.join(project, 'node_modules', '.bin'), 'lakutata', CLI)
}

/**
 * Link the packages of the workspace of a project into its node_modules, as npm does
 * @param project
 * @param names
 */
function linkWorkspace(project: string, names: string[]): void {
    for (const name of names) linkPackage(project, name, path.join(project, 'packages', name))
}

/**
 * Create a project from a template of the repository
 * @param template
 * @param name
 * @param features the features of the template enabled
 */
async function create(template: string, name: string, features: string[] = []): Promise<string> {
    const created = await runIn(process.execPath, [CLI, 'create', '--name', name, '--template', path.join(ROOT, 'packages', `template-${template}`), ...(features.length ? ['--with', features.join(',')] : []), '--package-manager', 'none', '--no-git', '--yes'], work)
    assert.strictEqual(created.code, 0, created.output)
    const project: string = path.join(work, name)
    assert.ok(existsSync(path.join(project, '.gitignore')))
    return project
}

/**
 * The text of a page of an application started with its DevTools on a port, read with the DevTools protocol once it
 * shows the result of its action and the event pushed to it
 * @param port
 * @param type the type of the target of the page (page, webview)
 * @param isolated the expression telling the page is isolated from the runtime
 * @param seconds how long the page is waited for
 */
async function readPage(port: number, type: string, isolated: string, seconds: number = 30): Promise<string> {
    let text: string = ''
    for (let attempt: number = 0; attempt < seconds * 2 && !/Pushed by the (main process|application): /.test(text); attempt++) {
        await new Promise((resolve: (value: unknown) => void): unknown => setTimeout(resolve, 500))
        try {
            const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { type: string, webSocketDebuggerUrl: string }[]
            const page = pages.find((target): boolean => target.type === type)
            if (!page) continue
            text = await new Promise((resolve: (text: string) => void, reject: (error: unknown) => void): void => {
                const socket: WebSocket = new WEBSOCKET(page.webSocketDebuggerUrl)
                socket.onopen = (): void => socket.send(JSON.stringify({id: 1, method: 'Runtime.evaluate', params: {expression: `document.body.innerText + ' | isolated: ' + (${isolated})`, returnByValue: true}}))
                socket.onmessage = (message: MessageEvent): void => {
                    const response = JSON.parse(String(message.data))
                    if (response.id !== 1) return
                    socket.close()
                    resolve(response.result?.result?.value ?? '')
                }
                socket.onerror = reject
            })
        } catch {
            //Not started yet
        }
    }
    return text
}

/**
 * The text of the page of an Electron application, read with the DevTools protocol once it shows the result of its action;
 * the application is ended then
 * @param project
 * @param args the application
 */
async function electronPage(project: string, args: string[], executable?: string): Promise<string> {
    const electron: string = executable ?? createRequire(import.meta.url)(path.join(ROOT, 'node_modules', 'electron'))
    const port: number = 9300 + Math.floor(Math.random() * 500)
    const {NODE_TEST_CONTEXT, ...env} = process.env
    void NODE_TEST_CONTEXT
    const child = spawn(electron, [`--remote-debugging-port=${port}`, ...args], {cwd: project, env: env, stdio: 'ignore'})
    try {
        return await readPage(port, 'page', `typeof require === 'undefined' && typeof process === 'undefined'`)
    } finally {
        child.kill()
    }
}

/**
 * The text of the user interface of an application of NW.js (in the webview of its window), read with the DevTools
 * protocol of the sdk flavor of NW.js running its files; the application is ended then
 * @param executable the sdk flavor of NW.js
 * @param directory the files of the application
 */
async function nwjsPage(executable: string, directory: string): Promise<string> {
    const port: number = 9800 + Math.floor(Math.random() * 500)
    const {NODE_TEST_CONTEXT, ...env} = process.env
    void NODE_TEST_CONTEXT
    const child = spawn(executable, [directory, `--remote-debugging-port=${port}`], {env: env, stdio: 'ignore'})
    try {
        return await readPage(port, 'webview', `typeof require === 'undefined' && typeof process === 'undefined' && typeof nw === 'undefined'`)
    } finally {
        child.kill()
        await new Promise((resolve: (value: unknown) => void): unknown => child.exitCode === null && child.signalCode === null ? child.once('exit', resolve) : resolve(undefined))
    }
}

/**
 * The WebSocket of the runtime (Node.js 22 and later), else the one of ws
 */
const WEBSOCKET: typeof WebSocket = globalThis.WebSocket ?? (await import('ws')).WebSocket as unknown as typeof WebSocket

/**
 * Whether Bun is installed, which compiles the executables of --compile
 */
const BUN: boolean = ((): boolean => {
    try {
        execSync('bun --version', {stdio: 'ignore'})
        return true
    } catch {
        return false
    }
})()

/**
 * The files under a directory, outside its node_modules and without the .DS_Store of the Finder of macOS (ignored by git
 * and by npm): walked without the recursive option of readdirSync and the parentPath of its entries (Node.js 18.17, 18.20)
 * @param directory
 */
function filesUnder(directory: string): string[] {
    return readdirSync(directory, {withFileTypes: true}).flatMap((entry): string[] => {
        if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : filesUnder(path.join(directory, entry.name))
        return entry.isFile() && entry.name !== '.DS_Store' ? [path.join(directory, entry.name)] : []
    })
}

/**
 * A file a page loads: its path on the server, and the file of the build it is
 */
type PageAsset = { path: string, file: string }

/**
 * Make the executable of the app package of a web application in a directory, and run it from elsewhere: the page it
 * serves (its ui, a resource of the executable), the files it loads served as they were built
 * @param project
 * @param assets the files a page loads
 * @param options of lakutata package exe
 * @param resources whether the application has resources (otherwise, compiled by Bun, no JavaScript is next to it)
 * @param served what is done with the directory of the executable made before it runs (the directory it is moved to),
 * what is checked while it serves
 */
async function serveFromExecutable(project: string, assets: (page: string) => PageAsset[] = (): PageAsset[] => [], options: string[] = ['--layout', 'directory'], resources: boolean = true,
                                   served: { prepare?: (directory: string) => string | void, check?: (port: number) => Promise<void> } = {}): Promise<string> {
    const outdir: string = `dist-${options.join('').replace(/\W+/g, '-')}`
    //Compiled by Bun: no node program, in a directory
    const compile: boolean = options.includes('--compile')
    const made = await runIn(process.execPath, [CLI, 'package', 'exe', ...options, ...compile ? [] : NODE_PROGRAM, '--outdir', outdir], path.join(project, 'packages', 'app'))
    assert.strictEqual(made.code, 0, made.output)
    const directory: boolean = compile || options.includes('directory')
    if (resources) assert.match(made.output, directory ? /Resources next to the executable: ui/ : /Resources embedded, extracted at the first run: ui/)
    else assert.doesNotMatch(made.output, /Resources/)
    //Compiled by Bun: the code of the application in the executable, no script next to it
    if (compile && !resources) assert.deepStrictEqual(filesUnder(path.join(project, 'packages', 'app', outdir, 'app')).filter((file: string): boolean => /\.[cm]?js$/.test(file)), [])
    const file: string = path.join(project, 'packages', 'app', outdir, ...directory ? ['app'] : [], process.platform === 'win32' ? 'app.exe' : 'app')
    const executable: string = path.join(served.prepare?.(path.dirname(file)) || path.dirname(file), path.basename(file))
    const port: number = 20000 + Math.floor(Math.random() * 5000)
    const child = spawn(executable, [], {cwd: tmpdir(), env: {...process.env, PORT: String(port), NODE_ENV: 'production', LAKUTATA_NATIVE_DIR: path.join(project, `${outdir}-cache`)}, stdio: 'ignore'})
    try {
        let page: string | undefined
        for (let attempt = 0; attempt < 200 && page === undefined; attempt++) {
            try {
                const response: Response = await fetch(`http://127.0.0.1:${port}/`, {headers: {accept: 'text/html'}})
                if (response.ok) page = await response.text()
            } catch {
                //Not listening yet
            }
            if (page === undefined) await new Promise((resolve: (value: unknown) => void): unknown => setTimeout(resolve, 50))
        }
        if (page === undefined) throw new Error('The executable does not serve its page')
        //The files the page loads, served as they were built (not the page in their place)
        for (const asset of assets(page)) {
            const loaded: Response = await fetch(`http://127.0.0.1:${port}${asset.path}`)
            assert.strictEqual(loaded.status, 200, asset.path)
            assert.match(loaded.headers.get('content-type') ?? '', /javascript/, asset.path)
            assert.ok(Buffer.from(await loaded.arrayBuffer()).equals(readFileSync(asset.file)), `${asset.path} is not ${asset.file}`)
        }
        await served.check?.(port)
        return page
    } finally {
        child.kill('SIGTERM')
    }
}

describe('The templates of the repository', (): void => {

    after((): void => rmSync(work, {recursive: true, force: true}))

    it('keeps the catalogs of the templates (the one of the registry, the one of the tool) the ones of their packages', (): void => {
        const catalog = JSON.parse(readFileSync(path.join(ROOT, 'packages', 'templates', 'package.json'), 'utf8')).lakutata.templates as TemplateInfo[]
        assert.deepStrictEqual(BUILTIN_TEMPLATES, catalog)
        for (const template of catalog) {
            const manifest = JSON.parse(readFileSync(path.join(ROOT, 'packages', `template-${template.name}`, 'package.json'), 'utf8'))
            assert.strictEqual(manifest.name, template.package)
            assert.deepStrictEqual(template.features, Object.keys(manifest.lakutata.features ?? {}), template.name)
        }
    })
        it('keeps the files the templates share identical', (): void => {
        //The service templates share their workspace and their app, the web ones serving their ui besides
        const shared: string[] = [
            'package.json', 'Dockerfile', '_dockerignore', '_gitignore',
            'packages/app/tsconfig.json', 'packages/app/src/App.ts', 'packages/app/src/middlewares/Authenticate.ts',
            'packages/app/src/controllers/HealthController.ts', 'packages/app/src/dtos/GreetDTO.ts'
        ]
        //The development of web-next compiles the handler of its pages before starting the app
        const differences: Record<string, (manifest: Record<string, any>) => void> = {
            'web-next': (manifest: Record<string, any>): unknown => delete manifest.scripts.dev
        }
        for (const template of ['web-react', 'web-next', 'web-vue', 'web-nuxt']) {
            for (const file of shared) {
                let service: string = readFileSync(path.join(ROOT, 'packages', 'template-service', 'template', file), 'utf8')
                let other: string = readFileSync(path.join(ROOT, 'packages', `template-${template}`, 'template', file), 'utf8')
                if (file === 'package.json' && differences[template]) {
                    const [a, b] = [JSON.parse(service), JSON.parse(other)]
                    differences[template](a)
                    differences[template](b)
                    ;[service, other] = [JSON.stringify(a), JSON.stringify(b)]
                }
                assert.strictEqual(other, service, `${file} of ${template} differs from the one of service`)
            }
            //The files of the features they have too
            const features: string = path.join(ROOT, 'packages', 'template-service', 'features')
            const declared: string[] = Object.keys(JSON.parse(readFileSync(path.join(ROOT, 'packages', `template-${template}`, 'package.json'), 'utf8')).lakutata.features)
            for (const file of readdirSync(features, {recursive: true, withFileTypes: true}).filter((entry): boolean => entry.isFile()).map((entry): string => path.relative(features, path.join(entry.parentPath, entry.name))).filter((file: string): boolean => declared.includes(file.split(path.sep)[0]))) {
                assert.strictEqual(readFileSync(path.join(ROOT, 'packages', `template-${template}`, 'features', file), 'utf8'), readFileSync(path.join(features, file), 'utf8'), `features/${file} of ${template} differs from the one of service`)
            }
        }
    })

    for (const [kind, label] of [['electron', 'Electron'], ['nwjs', 'NW.js']] as const) {
        it(`keeps the files the ${label} templates share identical`, (): void => {
            //The ${label} templates differ by their user interface only
            const files = (directory: string): string[] => filesUnder(directory)
                .map((file: string): string => path.relative(directory, file))
                .filter((file: string): boolean => !file.startsWith(path.join('packages', 'ui')) && file !== 'README.md')
                .sort()
            const react: string = path.join(ROOT, 'packages', `template-${kind}-react`, 'template')
            const vue: string = path.join(ROOT, 'packages', `template-${kind}-vue`, 'template')
            assert.deepStrictEqual(files(vue), files(react))
            for (const file of files(react)) assert.strictEqual(readFileSync(path.join(vue, file), 'utf8'), readFileSync(path.join(react, file), 'utf8'), `${file} of ${kind}-vue differs from the one of ${kind}-react`)
            for (const file of ['ipc.ts']) assert.strictEqual(readFileSync(path.join(vue, 'packages', 'ui', 'src', file), 'utf8'), readFileSync(path.join(react, 'packages', 'ui', 'src', file), 'utf8'))
            const [reactFeatures, vueFeatures] = [react, vue].map((directory: string): string => path.join(directory, '..', 'features'))
            assert.deepStrictEqual(files(vueFeatures), files(reactFeatures))
            for (const file of files(reactFeatures)) assert.strictEqual(readFileSync(path.join(vueFeatures, file), 'utf8'), readFileSync(path.join(reactFeatures, file), 'utf8'), `features/${file} of ${kind}-vue differs`)
        })
    }

    it('keeps the files the NW.js templates share with the Electron ones identical', (): void => {
        //Their actions, their resources and their messages are the same
        const electron: string = path.join(ROOT, 'packages', 'template-electron-react')
        const nwjs: string = path.join(ROOT, 'packages', 'template-nwjs-react')
        const shared: string[] = ['template/packages/app/src/dtos/GreetDTO.ts', 'template/packages/resources/logo.png', 'template/packages/resources/package.json', 'template/_dockerignore']
        const messages: string = path.join(electron, 'features', 'i18n')
        shared.push(...filesUnder(messages).map((file: string): string => path.relative(electron, file)))
        for (const file of shared) assert.ok(readFileSync(path.join(nwjs, file)).equals(readFileSync(path.join(electron, file))), `${file} of nwjs-react differs from the one of electron-react`)
    })

    it('keeps the files the mobile template shares with the Electron ones identical', (): void => {
        //Their actions and their messages are the same
        const electron: string = path.join(ROOT, 'packages', 'template-electron-react')
        const mobile: string = path.join(ROOT, 'packages', 'template-mobile-react')
        const shared: string[] = ['template/packages/app/src/dtos/GreetDTO.ts', ...filesUnder(path.join(electron, 'features', 'i18n')).map((file: string): string => path.relative(electron, file))]
        for (const file of shared) assert.ok(readFileSync(path.join(mobile, file)).equals(readFileSync(path.join(electron, file))), `${file} of mobile-react differs from the one of electron-react`)
    })

    it('creates the projects with the installer feature: their installers configured, their scripts and their Dockerfile written', async (): Promise<void> => {
        //A command line tool: its program in the PATH, without service
        const tool: string = await create('cli', 'Shipper', ['installer'])
        const manifest = JSON.parse(readFileSync(path.join(tool, 'package.json'), 'utf8'))
        assert.strictEqual(manifest.scripts['package:host'], 'npm run build && npm run package -w app -- --outdir ../../dist/installer')
        assert.match(manifest.scripts['package:linux'], /^docker buildx build --file Dockerfile\.installer --output type=local,dest=dist\/installer \.$/)
        const toolApp = JSON.parse(readFileSync(path.join(tool, 'packages', 'app', 'package.json'), 'utf8'))
        assert.strictEqual(toolApp.scripts.package, 'lakutata package installer')
        assert.deepStrictEqual(toolApp.lakutata, {icon: '../resources/logo.png', installer: {linux: {targets: ['deb', 'rpm', 'tar.gz']}}})
        assert.ok(existsSync(path.join(tool, 'packages', 'resources', 'logo.png')))
        assert.ok(existsSync(path.join(tool, 'Dockerfile.installer')) && existsSync(path.join(tool, '.dockerignore')))
        assert.match(readFileSync(path.join(tool, 'Dockerfile.installer'), 'utf8'), /npm run package -w app -- --outdir \/installer/)
        const readme: string = readFileSync(path.join(tool, 'README.md'), 'utf8')
        assert.match(readme, /## The installers\n[\s\S]*the command `shipper` in the PATH/)
        assert.doesNotMatch(readme, /@if|@end/)
        //The workspaces: the app installed after the project, its service registered, its resources kept
        for (const [template, name] of [['service', 'Depot'], ['web-react', 'Kiosk'], ['web-vue', 'Booth'], ['web-nuxt', 'Stall'], ['web-next', 'Shop']] as const) {
            const project: string = await create(template, name, ['installer'])
            const id: string = name.toLowerCase()
            const root = JSON.parse(readFileSync(path.join(project, 'package.json'), 'utf8'))
            //Their installers in the dist/installer of the workspace, as the ones of Linux (package:linux)
            assert.strictEqual(root.scripts['package:host'], 'npm run build && npm run package -w app -- --outdir ../../dist/installer')
            assert.match(root.scripts['package:linux'], /^docker buildx build --file Dockerfile\.installer --output type=local,dest=dist\/installer \.$/)
            assert.strictEqual(root.devDependencies['@lakutata/builder'], root.devDependencies['@lakutata/cli'])
            const app = JSON.parse(readFileSync(path.join(project, 'packages', 'app', 'package.json'), 'utf8'))
            assert.deepStrictEqual(app.bin, {[id]: 'build/App.js'})
            assert.strictEqual(app.scripts.package, 'lakutata package installer')
            assert.deepStrictEqual(app.lakutata.installer, {name: id, service: {env: {PORT: '8080'}}, linux: {targets: ['deb', 'rpm', 'tar.gz']}})
            //The icon of the application, in its resources package
            assert.strictEqual(app.lakutata.icon, '../resources/logo.png')
            assert.ok(readFileSync(path.join(project, 'packages', 'resources', 'logo.png')).subarray(1, 4).equals(Buffer.from('PNG')))
            //The build of Nitro is bundled with the application: no resources
            if (template === 'web-nuxt') assert.strictEqual(app.lakutata.resources, undefined)
            //The standalone build of Next.js holds the code of its server, compiled with the application by Bun
            else if (template === 'web-next') assert.deepStrictEqual(app.lakutata.resources, [{from: '../ui/.next/standalone', to: 'ui', code: true}])
            else if (template !== 'service') assert.deepStrictEqual(app.lakutata.resources, [{from: '../ui/dist', to: 'ui'}])
            assert.match(readFileSync(path.join(project, 'Dockerfile.installer'), 'utf8'), /npm run package -w app -- --outdir \/installer/)
            assert.match(readFileSync(path.join(project, 'README.md'), 'utf8'), new RegExp(`/etc/${id}/${id}\\.env`))
        }
        //Without the feature, none of it
        const plain: string = await create('cli', 'Plain')
        assert.ok(!existsSync(path.join(plain, 'Dockerfile.installer')))
        assert.doesNotMatch(readFileSync(path.join(plain, 'README.md'), 'utf8'), /installer/)
    })

    it('creates the projects with the i18n feature: their requests answered in their languages, the messages checked and bundled', async (): Promise<void> => {
        //An HTTP application
        const demo: string = await create('default', 'Polyglot', ['i18n'])
        assert.ok(existsSync(path.join(demo, 'src', 'locales', 'zh-CN.json')))
        assert.strictEqual(JSON.parse(readFileSync(path.join(demo, 'tsconfig.json'), 'utf8')).compilerOptions.resolveJsonModule, true)
        assert.doesNotMatch(readFileSync(path.join(demo, 'src', 'config', 'Config.ts'), 'utf8'), /@if|@end/)
        install(demo, ['express', '@types/express', '@types/node'])
        const tested = await runIn('npm', ['test'], demo)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 2/)
        const checked = await runIn('npm', ['run', 'i18n:check'], demo)
        assert.strictEqual(checked.code, 0, checked.output)
        assert.match(checked.output, /2 languages \(en, zh-CN\), 0 errors, 0 warnings/)
        //A command line tool, in the language of its environment, its messages bundled
        const tool: string = await create('cli', 'Babel', ['i18n'])
        assert.ok(existsSync(path.join(tool, 'packages', 'app', 'src', 'locales', 'zh-CN.json')))
        install(tool, ['@types/node'])
        const toolBuilt = await runIn('npm', ['run', 'build'], tool)
        assert.strictEqual(toolBuilt.code, 0, toolBuilt.output)
        const toolTested = await runIn('npm', ['test'], tool)
        assert.strictEqual(toolTested.code, 0, toolTested.output)
        assert.match(toolTested.output, /pass 5/)
        const toolBundled = await runIn('npm', ['run', 'package:bundle'], tool)
        assert.strictEqual(toolBundled.code, 0, toolBundled.output)
        const bundled = await new Promise<string>((resolve: (output: string) => void): void => {
            execFile(process.execPath, [path.join(tool, 'dist', 'babel.cjs'), 'greet', '--name', 'bundle'], {cwd: work, env: {...process.env, LC_ALL: 'zh_CN.UTF-8'}}, (error: ExecFileException | null, stdout: string): void => resolve(stdout.trim()))
        })
        assert.strictEqual(bundled, '你好，bundle！')
        //A service, its validation errors in the language of the request
        const service: string = await create('service', 'Tower', ['i18n'])
        install(service, ['express', 'compression', '@types/express', '@types/compression', '@types/node'])
        const serviceBuilt = await runIn(process.execPath, [CLI, 'run', 'rebuild'], service)
        assert.strictEqual(serviceBuilt.code, 0, serviceBuilt.output)
        const serviceTested = await runIn(process.execPath, [CLI, 'run', 'test'], service)
        assert.strictEqual(serviceTested.code, 0, serviceTested.output)
        assert.match(serviceTested.output, /pass 4/)
        //An Electron application, its actions in the language of the environment
        const desktop: string = await create('electron-vue', 'Lingo', ['i18n'])
        install(desktop, ['@types/node', 'electron', 'vite', '@vitejs/plugin-vue', 'vue'])
        linkWorkspace(desktop, ['ui', 'app'])
        linkCommand(path.join(desktop, 'node_modules', '.bin'), 'vite', path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))
        const desktopBuilt = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], desktop)
        assert.strictEqual(desktopBuilt.code, 0, desktopBuilt.output)
        const desktopTested = await runIn(process.execPath, [CLI, 'run', 'test'], desktop)
        assert.strictEqual(desktopTested.code, 0, desktopTested.output)
        assert.match(desktopTested.output, /pass 6/)
    })

    it('creates a project from the default template which builds and passes its tests with the framework of the repository', async (): Promise<void> => {
        const project: string = await create('default', 'Demo')
        assert.doesNotMatch(readFileSync(path.join(project, 'src', 'config', 'Config.ts'), 'utf8'), /\{\$APP_/)
        //The dependencies of the project are the packages of the repository
        linkPackage(project, 'lakutata', path.join(ROOT, 'packages', 'lakutata'))
        for (const name of ['express', '@types/express', '@types/node']) linkPackage(project, name, path.join(ROOT, 'node_modules', name))
        const built = await runIn(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', project], project)
        assert.strictEqual(built.code, 0, built.output)
        const tested = await runIn(process.execPath, ['--test', 'build/tests/App.spec.js'], project)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 1/)
    })

    it('creates a command line tool which passes its tests, and is built into an executable and bundled', async (): Promise<void> => {
        const project: string = await create('cli', 'Greeter')
        //A workspace: the tool is its app package
        assert.doesNotMatch(readFileSync(path.join(project, 'packages', 'app', 'src', 'config', 'Config.ts'), 'utf8'), /\{\$APP_/)
        assert.strictEqual(JSON.parse(readFileSync(path.join(project, 'packages', 'app', 'package.json'), 'utf8')).bin.greeter, 'build/App.js')
        assert.deepStrictEqual(JSON.parse(readFileSync(path.join(project, 'package.json'), 'utf8')).workspaces, ['packages/*'])
        install(project, ['@types/node'])
        //npm test builds the packages first: run on a project just created, it runs their tests
        const tested = await runIn('npm', ['test'], project)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 4/)
        //The bundle and the executable have the dependencies and the version of the tool
        const bundled = await runIn('npm', ['run', 'package:bundle'], project)
        assert.strictEqual(bundled.code, 0, bundled.output)
        const bundle = await runIn(process.execPath, [path.join(project, 'dist', 'greeter.cjs'), 'greet', '--name', 'bundle'], work)
        assert.strictEqual(bundle.output.trim(), 'Hello, bundle!')
        const made = await runIn('npm', ['run', 'package:exe', ...NODE_PROGRAM.length ? ['--', ...NODE_PROGRAM] : []], project)
        assert.strictEqual(made.code, 0, made.output)
        const executable: string = path.join(project, 'dist', process.platform === 'win32' ? 'greeter.exe' : 'greeter')
        assert.strictEqual((await runIn(executable, ['greet', '--name', 'executable', '--loud'], work)).output.trim(), 'HELLO, EXECUTABLE!')
        assert.strictEqual((await runIn(executable, ['--version'], work)).output.trim(), '0.0.1')
    })

    it('creates a service whose workspace builds and passes its tests', async (): Promise<void> => {
        const project: string = await create('service', 'Orders')
        assert.ok(existsSync(path.join(project, '.dockerignore')))
        assert.ok(existsSync(path.join(project, 'Dockerfile')))
        assert.doesNotMatch(readFileSync(path.join(project, 'packages', 'app', 'src', 'config', 'Config.ts'), 'utf8'), /\{\$APP_/)
        install(project, ['express', 'compression', '@types/express', '@types/compression', '@types/node'])
        //The scripts of the workspace: its packages built in order, then tested
        const built = await runIn(process.execPath, [CLI, 'run', 'rebuild'], project)
        assert.strictEqual(built.code, 0, built.output)
        const tested = await runIn(process.execPath, [CLI, 'run', 'test'], project)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 3/)
        //The migrations of a database of the service, generated by its script, compiled with the service
        linkPackage(project, 'better-sqlite3', path.join(ROOT, 'node_modules', 'better-sqlite3'))
        const config: string = path.join(project, 'packages', 'app', 'src', 'config', 'Config.ts')
        writeFileSync(config, readFileSync(config, 'utf8')
            .replace('import compression from \'compression\'\n', 'import compression from \'compression\'\nimport {buildDatabaseOptions} from \'lakutata/com/database\'\nimport {EntitySchema} from \'lakutata/orm\'\n\nconst Order = new EntitySchema({name: \'order\', columns: {id: {type: \'uuid\', primary: true, generated: \'uuid\'}, total: {type: Number}}})\n')
            .replace('        components: {\n', '        components: {\n            db: buildDatabaseOptions({type: \'better-sqlite3\', database: \'orders.db\', entities: [Order]}),\n'))
        const generated = await runIn('npm', ['run', 'migration:generate'], project)
        assert.strictEqual(generated.code, 0, generated.output)
        const migrations: string[] = readdirSync(path.join(project, 'packages', 'app', 'src', 'migrations'))
        assert.strictEqual(migrations.length, 1, generated.output)
        assert.match(migrations[0], /^\d+-db\.ts$/)
        assert.match(generated.output, /Migrations generated: packages[\\/]app[\\/]src[\\/]migrations[\\/]\d+-db\.ts/)
        assert.match(readFileSync(path.join(project, 'packages', 'app', 'src', 'migrations', migrations[0]), 'utf8'), /CREATE TABLE "order"/)
        //The migration given to the options of the database: shown, run, reverted by the scripts of the workspace
        const timestamp: string = migrations[0].split('-')[0]
        writeFileSync(config, readFileSync(config, 'utf8')
            .replace('import {EntitySchema} from \'lakutata/orm\'\n', `import {EntitySchema} from 'lakutata/orm'\nimport {Migrations${timestamp}} from '../migrations/${timestamp}-db.js'\n`)
            .replace('entities: [Order]})', `entities: [Order], migrations: [Migrations${timestamp}]})`))
        const shown = await runIn('npm', ['run', 'migration:show'], project)
        assert.strictEqual(shown.code, 0, shown.output)
        assert.match(shown.output, new RegExp(`\\[db\\] \\[ \\] Migrations${timestamp}\\n\\[db\\] 1 pending migration`))
        const ran = await runIn('npm', ['run', 'migration:run'], project)
        assert.strictEqual(ran.code, 0, ran.output)
        assert.match(ran.output, new RegExp(`\\[db\\] Migration Migrations${timestamp} has been run`))
        assert.match((await runIn('npm', ['run', 'migration:show'], project)).output, new RegExp(`\\[X\\] Migrations${timestamp}\\n\\[db\\] No pending migration`))
        const reverted = await runIn('npm', ['run', 'migration:revert'], project)
        assert.strictEqual(reverted.code, 0, reverted.output)
        assert.match(reverted.output, new RegExp(`\\[db\\] Migration Migrations${timestamp} has been reverted`))
        //An empty migration, compiled with the service
        const created = await runIn('npm', ['run', 'migration:create', '--', 'seed-orders'], project)
        assert.strictEqual(created.code, 0, created.output)
        assert.match(created.output, /Migration created: packages[\\/]app[\\/]src[\\/]migrations[\\/]\d+-seed-orders\.ts/)
        const rebuilt = await runIn(process.execPath, [CLI, 'run', 'rebuild'], project)
        assert.strictEqual(rebuilt.code, 0, rebuilt.output)
        const compiled: string[] = readdirSync(path.join(project, 'packages', 'app', 'build', 'migrations'))
        assert.ok(compiled.includes(migrations[0].replace(/\.ts$/, '.js')))
        assert.ok(compiled.some((file: string): boolean => /^\d+-seed-orders\.js$/.test(file)))
    })

    it('creates a React web application whose workspace builds the ui then the app, which serves it', {skip: NO_NODE_EXECUTABLE}, async (): Promise<void> => {
        const project: string = await create('web-react', 'Portal')
        assert.doesNotMatch(readFileSync(path.join(project, 'packages', 'ui', 'src', 'App.tsx'), 'utf8'), /\{\$APP_/)
        install(project, ['express', 'compression', '@types/express', '@types/compression', '@types/node', 'vite', '@vitejs/plugin-react', 'react', 'react-dom', '@types/react', '@types/react-dom'])
        linkWorkspace(project, ['ui'])
        linkCommand(path.join(project, 'node_modules', '.bin'), 'vite', path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))
        const built = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], project)
        assert.strictEqual(built.code, 0, built.output)
        assert.ok(existsSync(path.join(project, 'packages', 'ui', 'dist', 'index.html')))
        //ui is built before app, which depends on it
        assert.ok(built.output.indexOf('ui ') < built.output.indexOf('app '), built.output)
        const tested = await runIn(process.execPath, [CLI, 'run', 'test'], project)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 4/)
        //The ui is type checked with the TypeScript of the template (vite does not check the types)
        const checked = await runIn(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', path.join(project, 'packages', 'ui')], project)
        assert.strictEqual(checked.code, 0, checked.output)
        //Packed into an executable, it serves its ui from its resources
        const page: string = await serveFromExecutable(project)
        assert.strictEqual(page, readFileSync(path.join(project, 'packages', 'ui', 'dist', 'index.html'), 'utf8'))
    })

    it('creates a Next.js web application whose workspace builds the ui then the app, which renders its pages', {skip: NO_NODE_EXECUTABLE}, async (): Promise<void> => {
        const project: string = await create('web-next', 'Console')
        assert.doesNotMatch(readFileSync(path.join(project, 'packages', 'ui', 'app', 'page.tsx'), 'utf8'), /\{\$APP_/)
        install(project, ['express', 'compression', '@types/express', '@types/compression', '@types/node', '@types/react', '@types/react-dom'], path.join(ROOT, 'node_modules', 'typescript'))
        //In the project, as installed: the standalone build has next and what it loads
        copyPackages(project, ['next', 'react', 'react-dom'])
        linkWorkspace(project, ['ui'])
        linkCommand(path.join(project, 'node_modules', '.bin'), 'next', path.join(project, 'node_modules', 'next', 'dist', 'bin', 'next'))
        //The root of the project is the one of the workspace: the project has no lock file, which next finds it by (its real
        //path, the one next compares)
        const nextConfig: string = path.join(project, 'packages', 'ui', 'next.config.ts')
        const root: string = JSON.stringify(realpathSync(project))
        writeFileSync(nextConfig, readFileSync(nextConfig, 'utf8').replace(`{output: 'standalone'}`, `{output: 'standalone', outputFileTracingRoot: ${root}, turbopack: {root: ${root}}}`))
        //A page rendered by every request (a client component in it), a route handler, an image optimized by sharp
        const ui: string = path.join(project, 'packages', 'ui')
        mkdirSync(path.join(ui, 'app', 'dynamic'), {recursive: true})
        writeFileSync(path.join(ui, 'app', 'dynamic', 'page.tsx'), `import {headers} from 'next/headers'
import Counter from './Counter'

export default async function dynamicPage() {
    return <main><p id="agent">{(await headers()).get('user-agent')}</p><Counter start={3}/></main>
}
`)
        writeFileSync(path.join(ui, 'app', 'dynamic', 'Counter.tsx'), `'use client'
import {useState} from 'react'

export default function Counter({start}: { start: number }) {
    const [count, setCount] = useState(start)
    return <button id="counter" onClick={(): void => setCount(count + 1)}>count {count}</button>
}
`)
        mkdirSync(path.join(ui, 'app', 'clock'), {recursive: true})
        writeFileSync(path.join(ui, 'app', 'clock', 'route.ts'), `export const dynamic = 'force-dynamic'

export function GET(): Response {
    return Response.json({runtime: typeof (globalThis as { Bun?: unknown }).Bun === 'undefined' ? 'node' : 'bun'})
}
`)
        mkdirSync(path.join(ui, 'public'), {recursive: true})
        writeFileSync(path.join(ui, 'public', 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mOQqzhBEmIY1TCqYfhqAABoaV4QiY2AzgAAAABJRU5ErkJggg==', 'base64'))
        const built = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], project)
        assert.strictEqual(built.code, 0, built.output)
        assert.ok(existsSync(path.join(project, 'packages', 'ui', '.next')))
        assert.ok(existsSync(path.join(project, 'packages', 'ui', 'server', 'build', 'index.js')))
        //The standalone build, completed: its application is the one of the workspace
        assert.deepStrictEqual(JSON.parse(readFileSync(path.join(project, 'packages', 'ui', '.next', 'standalone', 'ui.json'), 'utf8')), {dir: path.join('packages', 'ui')})
        assert.ok(existsSync(path.join(project, 'packages', 'ui', '.next', 'standalone', 'packages', 'ui', '.next', 'static')))
        assert.ok(existsSync(path.join(project, 'packages', 'ui', '.next', 'standalone', 'node_modules', 'next', 'package.json')))
        const tested = await runIn(process.execPath, [CLI, 'run', 'test'], project)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 4/)
        //Packed into an executable (in a directory, in one file, compiled by Bun), it renders its pages by the standalone
        //build of its resources, and serves their files
        const scripts = (html: string): PageAsset[] => [...html.matchAll(/src="\/_next\/static\/([^"]+\.js)"/g)].map((matched: RegExpMatchArray): PageAsset => ({path: `/_next/static/${matched[1]}`, file: path.join(project, 'packages', 'ui', '.next', 'static', ...matched[1].split('/'))}))
        for (const options of [['--layout', 'directory'], [], ...BUN ? [['--compile']] : []]) {
            const compile: boolean = options.includes('--compile')
            const page: string = await serveFromExecutable(project, scripts, options, true, {
                //Compiled by Bun, the scripts of the server are in the executable: the ones next to it replaced, but the
                //manifests of Next.js (data it reads and evaluates) and the files of the pages
                prepare: (made: string): string | void => {
                    if (!compile) return
                    //Out of the project: nothing is found from its node_modules
                    const directory: string = path.join(work, 'Console-compiled')
                    renameSync(made, directory)
                    const standalone: string = path.join(directory, 'resources', 'ui')
                    const replaced: string[] = filesUnder(path.join(standalone, 'node_modules')).concat(filesUnder(path.join(standalone, 'packages'))).filter((file: string): boolean => {
                        const relative: string = path.relative(standalone, file).split(path.sep).join('/')
                        return /\.(c|m)?js$/.test(file) && !relative.includes('/.next/static/') && !relative.endsWith('_client-reference-manifest.js') && !/\/\.next\/server\/[^/]+-manifest\.js$/.test(relative)
                    })
                    assert.ok(replaced.some((file: string): boolean => file.includes(`${path.sep}next${path.sep}dist${path.sep}`)), replaced.join('\n'))
                    for (const file of replaced) writeFileSync(file, `throw new Error('loaded from the disk: ${path.basename(file)}')\n`)
                    return directory
                },
                check: async (port: number): Promise<void> => {
                    const dynamic: string = await (await fetch(`http://127.0.0.1:${port}/dynamic`, {headers: {'accept': 'text/html', 'user-agent': 'template-test'}})).text()
                    assert.match(dynamic, /<p id="agent">template-test<\/p>/, dynamic)
                    assert.match(dynamic, /<button id="counter">count <!-- -->3<\/button>/, dynamic)
                    assert.deepStrictEqual(await (await fetch(`http://127.0.0.1:${port}/clock`)).json(), {runtime: compile ? 'bun' : 'node'})
                    const image: Response = await fetch(`http://127.0.0.1:${port}/_next/image?url=%2Fdot.png&w=64&q=75`, {headers: {accept: 'image/webp'}})
                    assert.strictEqual(image.status, 200, await image.clone().text())
                    assert.strictEqual(image.headers.get('content-type'), 'image/webp')
                }
            })
            assert.match(page, /<title>Console<\/title>/, options.join(' '))
            assert.ok(scripts(page).length, page)
        }
    })
    it('creates a Vue web application whose workspace builds the ui then the app, which serves it', {skip: NO_NODE_EXECUTABLE}, async (): Promise<void> => {
        const project: string = await create('web-vue', 'Studio')
        assert.doesNotMatch(readFileSync(path.join(project, 'packages', 'ui', 'src', 'App.vue'), 'utf8'), /\{\$APP_/)
        install(project, ['express', 'compression', '@types/express', '@types/compression', '@types/node', 'vite', '@vitejs/plugin-vue', 'vue'])
        linkWorkspace(project, ['ui'])
        linkCommand(path.join(project, 'node_modules', '.bin'), 'vite', path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))
        const built = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], project)
        assert.strictEqual(built.code, 0, built.output)
        assert.ok(existsSync(path.join(project, 'packages', 'ui', 'dist', 'index.html')))
        const tested = await runIn(process.execPath, [CLI, 'run', 'test'], project)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 4/)
        //The ui is type checked by vue-tsc (vite does not check the types), with the TypeScript of the template
        const vueTsc: string = `require(${JSON.stringify(path.join(ROOT, 'node_modules', 'vue-tsc'))}).run(${JSON.stringify(path.join(ROOT, 'node_modules', 'typescript', 'lib', 'tsc.js'))})`
        const checked = await runIn(process.execPath, ['-e', vueTsc, 'vue-tsc', '--noEmit', '-p', path.join(project, 'packages', 'ui')], project)
        assert.strictEqual(checked.code, 0, checked.output)
        //Packed into an executable, it serves its ui from its resources
        const page: string = await serveFromExecutable(project)
        assert.strictEqual(page, readFileSync(path.join(project, 'packages', 'ui', 'dist', 'index.html'), 'utf8'))
    })

    it('creates a Nuxt web application whose workspace builds the ui then the app, which renders its pages', {skip: NO_NODE_EXECUTABLE}, async (): Promise<void> => {
        const project: string = await create('web-nuxt', 'Board')
        assert.doesNotMatch(readFileSync(path.join(project, 'packages', 'ui', 'app', 'app.vue'), 'utf8'), /\{\$APP_/)
        install(project, ['express', 'compression', '@types/express', '@types/compression', '@types/node', 'nuxt', 'vue'])
        linkWorkspace(project, ['ui'])
        linkCommand(path.join(project, 'node_modules', '.bin'), 'nuxt', path.join(ROOT, 'node_modules', 'nuxt', 'bin', 'nuxt.mjs'))
        const built = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], project)
        assert.strictEqual(built.code, 0, built.output)
        assert.ok(existsSync(path.join(project, 'packages', 'ui', '.output', 'server', 'index.mjs')))
        const tested = await runIn(process.execPath, [CLI, 'run', 'test'], project)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 4/)
        //Packed into an executable (in a directory, in one file, compiled by Bun), it renders its pages by the build of
        //Nitro bundled with it, and serves their files inlined in it
        const scripts = (html: string): PageAsset[] => [...html.matchAll(/src="\/_nuxt\/([^"]+\.js)"/g)].map((matched: RegExpMatchArray): PageAsset => ({path: `/_nuxt/${matched[1]}`, file: path.join(project, 'packages', 'ui', '.output', 'public', '_nuxt', ...matched[1].split('/'))}))
        for (const options of [['--layout', 'directory'], [], ...BUN ? [['--compile']] : []]) {
            const page: string = await serveFromExecutable(project, scripts, options, false)
            assert.match(page, /<h1>Board<\/h1>/, options.join(' '))
            assert.match(page, /data-ssr="true"/)
            assert.ok(scripts(page).length, page)
        }
        //The ui is type checked as nuxt typecheck does, with the TypeScript of the template
        const vueTsc: string = `require(${JSON.stringify(path.join(ROOT, 'node_modules', 'vue-tsc'))}).run(${JSON.stringify(path.join(ROOT, 'node_modules', 'typescript', 'lib', 'tsc.js'))})`
        const checked = await runIn(process.execPath, ['-e', vueTsc, 'vue-tsc', '-b', '--noEmit'], path.join(project, 'packages', 'ui'))
        assert.strictEqual(checked.code, 0, checked.output)
    })

    for (const [template, name, ui, names] of [
        ['electron-react', 'Desk', 'App.tsx', ['vite', '@vitejs/plugin-react', 'react', 'react-dom', '@types/react', '@types/react-dom']],
        ['electron-vue', 'Pad', 'App.vue', ['vite', '@vitejs/plugin-vue', 'vue']]
    ] as [string, string, string, string[]][]) {
        it(`creates an Electron application (${template}) whose main process serves its renderer over IPC, and packages it`, async (): Promise<void> => {
            const project: string = await create(template, name)
            assert.doesNotMatch(readFileSync(path.join(project, 'packages', 'ui', 'src', ui), 'utf8'), /\{\$APP_/)
            assert.ok(existsSync(path.join(project, '.dockerignore')))
            install(project, ['@types/node', 'electron', 'electron-builder', ...names], path.join(ROOT, 'node_modules', 'typescript'))
            linkWorkspace(project, ['ui', 'app'])
            linkCommand(path.join(project, 'node_modules', '.bin'), 'vite', path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))
            const built = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], project)
            assert.strictEqual(built.code, 0, built.output)
            assert.ok(existsSync(path.join(project, 'packages', 'app', 'build', 'preload.cjs')))
            //The actions of the main process, served to the renderer over IPC (without Electron)
            const tested = await runIn(process.execPath, [CLI, 'run', 'test'], project)
            assert.strictEqual(tested.code, 0, tested.output)
            assert.match(tested.output, /pass 5/)
            //The renderer is type checked with the TypeScript of the template
            const typescript: string = path.join(ROOT, 'node_modules', 'typescript')
            const checked = template === 'electron-vue'
                ? await runIn(process.execPath, ['-e', `require(${JSON.stringify(path.join(ROOT, 'node_modules', 'vue-tsc'))}).run(${JSON.stringify(path.join(typescript, 'lib', 'tsc.js'))})`, 'vue-tsc', '--noEmit', '-p', path.join(project, 'packages', 'ui')], project)
                : await runIn(process.execPath, [path.join(typescript, 'bin', 'tsc'), '-p', path.join(project, 'packages', 'ui')], project)
            assert.strictEqual(checked.code, 0, checked.output)
            //Packaged by lakutata package installer (electron-builder, unpacked): the main process bundled in its archive, the
            //preload script and the renderer in its resources
            //By the installer script of the workspace: in its dist/installer
            const packaged = await runIn('npm', ['run', 'package:host', '--', '--target', 'dir'], project)
            assert.strictEqual(packaged.code, 0, packaged.output)
            assert.match(packaged.output, /Electron v\d+/)
            const asar: string | undefined = filesUnder(path.join(project, 'dist', 'installer')).find((file: string): boolean => path.basename(file) === 'app.asar')
            assert.ok(asar, 'app.asar')
            const archive: string = path.dirname(asar)
            for (const file of ['preload.cjs', path.join('renderer', 'index.html'), 'logo.png']) assert.ok(existsSync(path.join(archive, 'main.resources', file)), file)
            //The icon of the application, made from the one of its resources package
            if (process.platform === 'darwin') {
                assert.strictEqual(execFileSync('plutil', ['-extract', 'CFBundleIconFile', 'raw', path.join(archive, '..', 'Info.plist')]).toString().trim(), 'icon.icns')
                const iconset: string = path.join(project, 'icon.iconset')
                execFileSync('iconutil', ['-c', 'iconset', path.join(archive, 'icon.icns'), '-o', iconset])
                assert.ok(existsSync(path.join(iconset, 'icon_512x512.png')))
            }
            //Started (where Electron can open its window): the page shows the result of the action, isolated from Node.js
            if (process.platform === 'darwin') {
                const bundle: string = path.resolve(archive, '..', '..')
                const executable: string = path.join(bundle, 'Contents', 'MacOS', readdirSync(path.join(bundle, 'Contents', 'MacOS'))[0])
                assert.match(await electronPage(project, [], executable), new RegExp(`Hello, ${name}!\\s+Pushed by the main process: ${name} \\| isolated: true`))
            }
        })
    }

    for (const [template, name, ui, names] of [
        ['nwjs-react', 'Slate', 'App.tsx', ['vite', '@vitejs/plugin-react', 'react', 'react-dom', '@types/react', '@types/react-dom']],
        ['nwjs-vue', 'Ledger', 'App.vue', ['vite', '@vitejs/plugin-vue', 'vue']]
    ] as [string, string, string, string[]][]) {
        it(`creates an NW.js application (${template}) whose background script serves its user interface, and packages it`, async (): Promise<void> => {
            const project: string = await create(template, name)
            for (const file of [path.join('ui', 'src', ui), path.join('app', 'host', 'index.html')]) assert.doesNotMatch(readFileSync(path.join(project, 'packages', file), 'utf8'), /\{\$APP_/)
            assert.match(readFileSync(path.join(project, '.gitignore'), 'utf8'), /^\.nwjs$/m)
            install(project, ['@types/node', ...names], path.join(ROOT, 'node_modules', 'typescript'))
            linkWorkspace(project, ['ui', 'app'])
            linkCommand(path.join(project, 'node_modules', '.bin'), 'vite', path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))
            const built = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], project)
            assert.strictEqual(built.code, 0, built.output)
            //The version of NW.js of the application, its Node.js and its Chromium (the user interface is built for it)
            const {version} = JSON.parse(readFileSync(path.join(project, 'packages', 'app', 'nwjs.json'), 'utf8')) as { version: string }
            assert.strictEqual(JSON.parse(readFileSync(path.join(project, 'packages', 'app', 'package.json'), 'utf8')).lakutata.nwjs.version, version)
            //The actions of the application, served through the bridge of the host page (without NW.js)
            const tested = await runIn(process.execPath, [CLI, 'run', 'test'], project)
            assert.strictEqual(tested.code, 0, tested.output)
            assert.match(tested.output, /pass 5/)
            //The user interface is type checked with the TypeScript of the template
            const typescript: string = path.join(ROOT, 'node_modules', 'typescript')
            const checked = template === 'nwjs-vue'
                ? await runIn(process.execPath, ['-e', `require(${JSON.stringify(path.join(ROOT, 'node_modules', 'vue-tsc'))}).run(${JSON.stringify(path.join(typescript, 'lib', 'tsc.js'))})`, 'vue-tsc', '--noEmit', '-p', path.join(project, 'packages', 'ui')], project)
                : await runIn(process.execPath, [path.join(typescript, 'bin', 'tsc'), '-p', path.join(project, 'packages', 'ui')], project)
            assert.strictEqual(checked.code, 0, checked.output)
            //Packaged by lakutata package installer, in an archive: the runtime of NW.js named after the application
            const packaged = await runIn('npm', ['run', 'package:host', '--', '--target', process.platform === 'win32' ? 'zip' : 'tar.gz'], project, {LAKUTATA_CACHE_DIR: NWJS_CACHE})
            assert.strictEqual(packaged.code, 0, packaged.output)
            assert.match(packaged.output, new RegExp(`NW\\.js ${version.replaceAll('.', '\\.')} \\((osx|win|linux)-[a-z0-9]+\\)`))
            //Started where NW.js can open its window
            if (process.platform !== 'darwin') return
            const archive: string = filesUnder(path.join(project, 'dist', 'installer')).find((file: string): boolean => file.endsWith('.tar.gz'))!
            const extracted: string = path.join(project, 'dist', 'extracted')
            mkdirSync(extracted, {recursive: true})
            execFileSync('tar', ['-xzf', archive, '-C', extracted])
            const bundle: string = path.join(extracted, readdirSync(extracted)[0], `${name}.app`)
            assert.strictEqual(execFileSync('plutil', ['-extract', 'CFBundleName', 'raw', path.join(bundle, 'Contents', 'Info.plist')]).toString().trim(), name)
            const files: string = path.join(bundle, 'Contents', 'Resources', 'app.nw')
            for (const file of ['app.cjs', 'main.js', path.join('resources', 'host', 'index.html'), path.join('resources', 'ui', 'index.html'), path.join('resources', 'logo.png')]) assert.ok(existsSync(path.join(files, file)), file)
            //Its files run by the sdk flavor of NW.js (the normal one has no DevTools): the user interface shows the result of
            //the action and the event pushed to it, isolated from Node.js and from NW.js
            const {downloadNwjs} = await import('@lakutata/builder')
            const cache: string | undefined = process.env.LAKUTATA_CACHE_DIR
            process.env.LAKUTATA_CACHE_DIR = NWJS_CACHE
            const sdk = await downloadNwjs({version: version, flavor: 'sdk'}).finally((): void => {
                if (cache === undefined) delete process.env.LAKUTATA_CACHE_DIR
                else process.env.LAKUTATA_CACHE_DIR = cache
            })
            assert.match(await nwjsPage(sdk.executable, files), new RegExp(`Hello, ${name}!\\s+Pushed by the application: ${name} \\| isolated: true`))
            //The application itself starts, and runs until it is ended
            const child = spawn(path.join(bundle, 'Contents', 'MacOS', 'nwjs'), [], {stdio: 'ignore'})
            const exited: Promise<unknown> = new Promise((resolve: (value: unknown) => void): unknown => child.once('exit', resolve))
            try {
                await new Promise((resolve: (value: unknown) => void): unknown => setTimeout(resolve, 5000))
                assert.strictEqual(child.exitCode, null)
            } finally {
                child.kill()
                await exited
            }
        })
    }

    it('creates an NW.js application for Windows 7 (win7): NW.js 0.72, its installers of 32-bit Windows', async (): Promise<void> => {
        const project: string = await create('nwjs-vue', 'Legacy', ['win7'])
        assert.deepStrictEqual(JSON.parse(readFileSync(path.join(project, 'packages', 'app', 'package.json'), 'utf8')).lakutata.nwjs, {version: '0.72.0'})
        assert.deepStrictEqual(JSON.parse(readFileSync(path.join(project, 'packages', 'app', 'nwjs.json'), 'utf8')), {version: '0.72.0', node: '19.3.0', chromium: '109.0.5414.87'})
        assert.strictEqual(JSON.parse(readFileSync(path.join(project, 'package.json'), 'utf8')).scripts['package:ia32'], 'npm run build && npm run package -w app -- --outdir ../../dist/installer --arch ia32')
        const readme: string = readFileSync(path.join(project, 'README.md'), 'utf8')
        assert.match(readme, /npm run package:ia32/)
        assert.match(readme, /The application runs in NW\.js 0\.72\.0 \(Node\.js 19\.3, Chromium 109\)/)
        assert.doesNotMatch(readme, /@if|@end/)
        //Its user interface built for Chromium 109
        install(project, ['@types/node', 'vite', '@vitejs/plugin-vue', 'vue'])
        linkWorkspace(project, ['ui', 'app'])
        linkCommand(path.join(project, 'node_modules', '.bin'), 'vite', path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'))
        const built = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], project)
        assert.strictEqual(built.code, 0, built.output)
        assert.ok(existsSync(path.join(project, 'packages', 'ui', 'dist', 'index.html')))
        //Run in NW.js 0.72 (its sdk flavor, the build of Intel on the Macs of Apple silicon), where it shows the result of its
        //action and the event pushed to it
        if (process.platform === 'darwin') {
            //Its runtime downloaded first: the run bundles the application and builds its native addons for 0.72
            const {downloadNwjs} = await import('@lakutata/builder')
            const cache: string | undefined = process.env.LAKUTATA_CACHE_DIR
            process.env.LAKUTATA_CACHE_DIR = NWJS_CACHE
            await downloadNwjs({version: '0.72.0', flavor: 'sdk'}).finally((): void => {
                if (cache === undefined) delete process.env.LAKUTATA_CACHE_DIR
                else process.env.LAKUTATA_CACHE_DIR = cache
            })
            const port: number = 9800 + Math.floor(Math.random() * 500)
            const {NODE_TEST_CONTEXT, ...env} = process.env
            void NODE_TEST_CONTEXT
            const child = spawn(process.execPath, [CLI, 'nwjs', 'run', '--', `--remote-debugging-port=${port}`], {cwd: path.join(project, 'packages', 'app'), env: {...env, LAKUTATA_CACHE_DIR: NWJS_CACHE}, stdio: 'ignore'})
            const exited: Promise<unknown> = new Promise((resolve: (value: unknown) => void): unknown => child.once('exit', resolve))
            try {
                assert.match(await readPage(port, 'webview', `typeof require === 'undefined' && typeof process === 'undefined' && typeof nw === 'undefined'`, 180), /Hello, Legacy!\s+Pushed by the application: Legacy \| isolated: true/)
            } finally {
                child.kill()
                await exited
            }
        }
        //Without the feature, the latest release
        const latest: string = await create('nwjs-react', 'Modern')
        assert.notStrictEqual(JSON.parse(readFileSync(path.join(latest, 'packages', 'app', 'nwjs.json'), 'utf8')).version, '0.72.0')
        assert.strictEqual(JSON.parse(readFileSync(path.join(latest, 'package.json'), 'utf8')).scripts['package:ia32'], undefined)
        assert.doesNotMatch(readFileSync(path.join(latest, 'README.md'), 'utf8'), /package:ia32|@if|@end/)
    })

    it('creates a mobile application of React Native (mobile-react) whose Node.js serves its user interface, its native projects given the id of the application', async (): Promise<void> => {
        const project: string = await create('mobile-react', 'Pocket')
        const read = (file: string): string => readFileSync(path.join(project, ...file.split('/')), 'utf8')
        for (const file of ['app.json', 'packages/ui/src/App.tsx', 'android/app/build.gradle', 'android/app/src/main/res/values/strings.xml', 'ios/App.xcodeproj/project.pbxproj', 'ios/App/Info.plist', 'harmony/AppScope/app.json5', 'harmony/AppScope/resources/base/element/string.json', 'packages/app/package.json']) {
            assert.doesNotMatch(read(file), /\{\$APP_/, file)
        }
        //The application of React Native at the root (its entry, its configurations, its native projects), its parts in the
        //packages of the workspace, as in the other templates: the application, the user interface, ipc
        assert.deepStrictEqual(readdirSync(project).filter((name: string): boolean => name !== 'node_modules').sort(), ['.gitignore', 'README.md', 'android', 'app.json', 'babel.config.js', 'harmony', 'index.js', 'ios', 'metro.config.js', 'package.json', 'packages'])
        assert.deepStrictEqual(readdirSync(path.join(project, 'packages')).sort(), ['app', 'ipc', 'ui'])
        assert.match(read('index.js'), /import App from 'ui'/)
        //The id of the application on the three systems
        const bundleId: string = 'com\\.example\\.pocket'
        assert.match(read('android/app/build.gradle'), new RegExp(`applicationId "${bundleId}"`))
        assert.match(read('ios/App.xcodeproj/project.pbxproj'), new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = "${bundleId}";`))
        assert.match(read('harmony/AppScope/app.json5'), new RegExp(`"bundleName": "${bundleId}"`))
        //The files starting with a dot are kept in the assets of Android: the native tree of the Node.js project has some
        assert.match(read('android/app/build.gradle'), /ignoreAssetsPattern = '!\.svn:[^']*'/)
        assert.doesNotMatch(read('android/app/build.gradle'), /ignoreAssetsPattern = '[^']*:\.\*:/)
        for (const file of ['harmony/.gitignore', 'harmony/entry/src/main/cpp/.gitignore', 'ios/.xcode.env']) assert.ok(existsSync(path.join(project, ...file.split('/'))), file)
        //What lakutata mobile makes is left out of git
        for (const directory of ['packages/ipc/native/node/out/', 'android/app/src/main/assets/nodejs/', 'ios/nodejs/', 'ios/NodeAddons/', 'harmony/entry/libs/']) assert.ok(read('.gitignore').split('\n').includes(directory), directory)
        //libnode is downloaded (lakutata mobile node), not built: the project holds no Dockerfile of it
        assert.ok(!existsSync(path.join(project, 'packages', 'ipc', 'native', 'node')))
        //The Node.js side, built and tested: its actions served through a socket standing for the native module
        install(project, ['@types/node'], path.join(ROOT, 'node_modules', 'typescript'))
        linkWorkspace(project, ['app'])
        const built = await runIn(process.execPath, [CLI, 'run', 'rebuild', '--concurrency', '1'], project)
        assert.strictEqual(built.code, 0, built.output)
        const tested = await runIn(process.execPath, [CLI, 'run', 'test'], project)
        assert.strictEqual(tested.code, 0, tested.output)
        assert.match(tested.output, /pass 5/)
        //The Node.js project of each system made where its native project takes it, against the libnode exported before
        const exports: string = path.join(work, 'mobile-node')
        for (const platform of ['android', 'ios', 'harmony']) {
            const include: string = path.join(exports, platform, 'include', 'node')
            mkdirSync(include, {recursive: true})
            writeFileSync(path.join(include, 'node_version.h'), '#define NODE_MAJOR_VERSION 24\n#define NODE_MINOR_VERSION 20\n#define NODE_PATCH_VERSION 0\n')
            writeFileSync(path.join(include, 'node_api.h'), '')
            if (platform === 'ios') {
                mkdirSync(path.join(exports, platform, 'NodeMobile.xcframework'))
                writeFileSync(path.join(exports, platform, 'NodeMobile.xcframework', 'Info.plist'), '')
            } else {
                mkdirSync(path.join(exports, platform, 'libs', 'arm64-v8a'), {recursive: true})
                writeFileSync(path.join(exports, platform, 'libs', 'arm64-v8a', 'libnode.so'), '')
            }
        }
        for (const [platform, directory] of [['android', 'android/app/src/main/assets/nodejs'], ['ios', 'ios/nodejs'], ['harmony', 'harmony/entry/src/main/resources/resfile/nodejs']]) {
            const exported = await runIn(process.execPath, [CLI, 'mobile', 'node', platform], project, {LAKUTATA_MOBILE_NODE_DIR: exports})
            assert.strictEqual(exported.code, 0, exported.output)
            const staged = await runIn(process.execPath, [CLI, 'mobile', 'stage', platform], path.join(project, 'packages', 'app'))
            assert.strictEqual(staged.code, 0, staged.output)
            assert.match(staged.output, /\(Node\.js 24\.20\.0\)/)
            for (const file of ['package.json', 'main.js', 'app.cjs']) assert.ok(existsSync(path.join(project, ...directory.split('/'), file)), `${directory}/${file}`)
        }
        assert.ok(existsSync(path.join(project, 'harmony', 'entry', 'libs', 'arm64-v8a', 'libnode.so')))
    })
})
