import {existsSync, realpathSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {isBuiltin} from 'node:module'
import path from 'node:path'
import type {Message, Plugin, PluginBuild} from 'esbuild'
import {lakutataCode, type CodeRuntimeConfig} from './CodeRuntime.js'
import {calleeName, isImportMeta, parseModule, UnparsedModuleError, walk} from './Files.js'
import {rewriteModuleRequires} from './Loaders.js'
import {NATIVE_RESOLVING, type NativeFile} from './Native.js'

/**
 * A directory of the resources declared as code (lakutata.resources, "code": true): its directory in the project, and its
 * path in the resources ("/" separated)
 */
export type CodeDirectory = {
    source: string
    to: string
}

/**
 * The module of the runtime of the directories and of the table of their scripts
 */
const RUNTIME: string = 'lakutata-code:runtime'

const NAMESPACE: string = 'lakutata-code'

/**
 * The flag of the resolutions of the plugin itself
 */
const CODE_RESOLVING: string = 'lakutataCodeResolving'

/**
 * The runtime, in the modules of the bundle: registered by the first import of the entry (not by a require, which may be
 * a variable of the module: const require = createRequire(...))
 */
const ACCESS: string = 'globalThis[Symbol.for("lakutata.code")]'

const SCRIPT: RegExp = /\.(c|m)?js$/

const ADDON: RegExp = /\.node$/

/**
 * Whether a node is a string known when the application is bundled: a literal, a template without expressions
 * @param node
 */
function isConstant(node: any): boolean {
    return (node?.type === 'Literal' && typeof node.value === 'string') || (node?.type === 'TemplateLiteral' && !node.expressions.length)
}

/**
 * Whether a pattern of a declaration declares a name
 * @param pattern
 * @param name
 */
function declares(pattern: any, name: string): boolean {
    switch (pattern?.type) {
        case 'Identifier':
            return pattern.name === name
        case 'ObjectPattern':
            return pattern.properties.some((property: any): boolean => declares(property.type === 'RestElement' ? property.argument : property.value, name))
        case 'ArrayPattern':
            return pattern.elements.some((element: any): boolean => declares(element, name))
        case 'AssignmentPattern':
            return declares(pattern.left, name)
        case 'RestElement':
            return declares(pattern.argument, name)
        default:
            return false
    }
}

/**
 * Whether a module declares a name somewhere (a variable, a parameter, a function, a class, an import): the name is not
 * the one of the module (require, __dirname, __filename) in all of its places
 * @param program
 * @param name
 */
function declaresAnywhere(program: any, name: string): boolean {
    let found: boolean = false
    walk(program, (node: any): boolean => {
        if (found) return false
        if (node.type === 'VariableDeclarator' && declares(node.id, name)) found = true
        else if (/Function/.test(node.type) && (node.id?.name === name || node.params.some((parameter: any): boolean => declares(parameter, name)))) found = true
        else if (/^Class/.test(node.type) && node.id?.name === name) found = true
        else if (node.type === 'CatchClause' && declares(node.param, name)) found = true
        else if (/^Import(Default|Namespace)?Specifier$/.test(node.type) && node.local.name === name) found = true
        return !found
    })
    return found
}

/**
 * Whether an identifier is a reference to a variable: not the name of a property, of a member, of a label, of an import or
 * an export
 * @param parent
 * @param field the field of the parent holding it
 */
function isReference(parent: any, field: string): boolean {
    if (!parent) return true
    if ((parent.type === 'MemberExpression' && field === 'property' && !parent.computed) || (/^(Property|MethodDefinition|PropertyDefinition)$/.test(parent.type) && field === 'key' && !parent.computed)) return false
    return !/^(LabeledStatement|BreakStatement|ContinueStatement|MetaProperty|ExportSpecifier|ImportSpecifier|ImportDefaultSpecifier|ImportNamespaceSpecifier)$/.test(parent.type)
}

/**
 * The directories of the resources declared as code, in an application compiled by Bun: their scripts are compiled into
 * the executable with it, one module per file (the table of the scripts), instead of being loaded from the disk. In their
 * modules, the requires and the import() of the modules named at run time, every require.resolve, createRequire, and
 * __dirname, __filename and import.meta of the module (not declared by the module itself) are rewritten by their syntax
 * trees to the runtime (CodeRuntime): their files are the ones of their copies next to the executable (their data, read by
 * their paths), the requests resolved there as node resolves them, the scripts loaded from the table. The requests the
 * bundler follows are bundled from the directory only: one resolving out of it (a package of the project the directory is
 * built in) or to nothing throws the error of node when it is loaded, as on the copy. The addons are loaded from the copy.
 * The modules of the application enter the directories by createRequire, by a require or an import() of an absolute path
 * (or of a file URL) into their copies
 */
export class CodeDirectories {

    /**
     * The scripts of the directories, by their paths in the resources (the links in them are followed, as the resources
     * are copied): their real paths
     */
    protected readonly scripts: Map<string, string> = new Map()

    /**
     * The directories (their real paths), and their paths in the resources
     */
    protected readonly roots: CodeDirectory[]

    /**
     * The real path of the entry of the application: the table is registered by its first import
     */
    protected readonly entry: string

    /**
     * Whether the entry registers the table
     */
    public registered: boolean = false

    /**
     * @param directories the directories declared as code
     * @param files the files of the resources (their paths in the resources, their sources)
     * @param entry the entry of the application
     */
    constructor(directories: CodeDirectory[], files: NativeFile[], entry: string) {
        this.roots = directories.map(({source, to}): CodeDirectory => ({source: realpathSync(source), to: to}))
        this.entry = realpathSync(entry)
        for (const file of [...files].sort((a: NativeFile, b: NativeFile): number => a.path.localeCompare(b.path))) {
            if (SCRIPT.test(file.path) && this.roots.some(({to}): boolean => file.path.startsWith(`${to}/`))) this.scripts.set(file.path, realpathSync(file.source))
        }
    }

    /**
     * The directory declared as code a file is in (its real path)
     * @param file
     */
    protected rootOf(file: string): CodeDirectory | undefined {
        return this.roots.find(({source}): boolean => file.startsWith(source + path.sep))
    }

    /**
     * Whether a file is in a directory declared as code
     * @param file
     */
    public isDeclared(file: string): boolean {
        const absolute: string = path.resolve(file)
        return !!this.rootOf(existsSync(absolute) ? realpathSync(absolute) : absolute)
    }

    /**
     * The path of a file of the directories in the resources: the one of its real path, as node names a module
     * @param file its real path
     */
    protected keyOf(file: string): string {
        const root: CodeDirectory = this.rootOf(file)!
        return `${root.to}/${path.relative(root.source, file).split(path.sep).join('/')}`
    }

    /**
     * The module of the runtime: it registers the table of the scripts (globalThis[Symbol.for('lakutata.code')])
     */
    protected runtimeSource(): string {
        const config: CodeRuntimeConfig = {roots: this.roots.map(({to}): string => to)}
        //A script reached by several paths (the links of the directory) is one module
        const table: string[] = [...this.scripts].map(([key, file]): string => `${JSON.stringify(key)}: function () { return require(${JSON.stringify(file)}) }`)
        return `var code = (${lakutataCode.toString()})(${JSON.stringify(config)}, {\n${table.join(',\n')}\n}, require);\nglobalThis[Symbol.for("lakutata.code")] = code;\nmodule.exports = code;\n`
    }

    /**
     * The source of a module of the directories, rewritten to the runtime
     * @param given
     * @param file its real path
     */
    protected rewrite(given: string, file: string): string {
        //The require of an ES module (createRequire(import.meta.url)) is the one of the module
        const source: string = /\bcreateRequire\b/.test(given) ? rewriteModuleRequires(given, file) ?? given : given
        const program: any = parseModule(source, file)
        const key: string = JSON.stringify(this.keyOf(file))
        const replacements: Record<string, string> = {}
        if (!declaresAnywhere(program, 'require')) replacements.require = `${ACCESS}.require(${key})`
        if (!declaresAnywhere(program, '__dirname')) replacements.__dirname = `${ACCESS}.dir(${key})`
        if (!declaresAnywhere(program, '__filename')) replacements.__filename = `${ACCESS}.file(${key})`
        const meta: Record<string, string> = {url: `${ACCESS}.url(${key})`, filename: `${ACCESS}.file(${key})`, dirname: `${ACCESS}.dir(${key})`}
        const edits: { start: number, end: number, text: string }[] = []
        const visit = (node: any, parent: any, field: string): void => {
            if (!node || typeof node.type !== 'string') return
            if (node.type === 'Identifier') {
                const replacement: string | undefined = Object.prototype.hasOwnProperty.call(replacements, node.name) ? replacements[node.name] : undefined
                if (replacement === undefined || !isReference(parent, field)) return
                //The requires the bundler follows, typeof require
                if (node.name === 'require' && ((parent?.type === 'CallExpression' && field === 'callee' && parent.arguments.length === 1 && isConstant(parent.arguments[0])) || (parent?.type === 'UnaryExpression' && parent.operator === 'typeof'))) return
                edits.push({start: node.start, end: node.end, text: replacement})
                return
            }
            //{__dirname}
            if (node.type === 'Property' && node.shorthand && parent?.type === 'ObjectExpression' && node.value.type === 'Identifier' && Object.prototype.hasOwnProperty.call(replacements, node.value.name)) {
                edits.push({start: node.start, end: node.end, text: `${node.value.name}: ${replacements[node.value.name]}`})
                return
            }
            if (node.type === 'MemberExpression' && !node.computed && node.object.type === 'MetaProperty' && isImportMeta(node, node.property.name) && Object.prototype.hasOwnProperty.call(meta, node.property.name)) {
                edits.push({start: node.start, end: node.end, text: meta[node.property.name]})
                return
            }
            //import() of a module named at run time
            if (node.type === 'ImportExpression' && !isConstant(node.source)) edits.push({start: node.start, end: node.source.start, text: `${ACCESS}.import(${key}, `})
            for (const name of Object.keys(node)) {
                const value: unknown = node[name]
                if (Array.isArray(value)) for (const child of value) visit(child, node, name)
                else if (value && typeof value === 'object' && typeof (value as any).type === 'string') visit(value, node, name)
            }
        }
        visit(program, undefined, '')
        let result: string = source
        for (const edit of edits.sort((a, b): number => b.start - a.start)) result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
        return result
    }

    /**
     * The transformation of the other modules of the application: their createRequire (of a path known at run time) is the
     * one of the runtime, the first module of the entry registers the table (before its imports)
     * @param source
     * @param file
     */
    public transform(source: string, file: string): string | undefined {
        const entry: boolean = realpathSync(file) === this.entry
        if (!entry && !/\bcreateRequire\b/.test(source)) return undefined
        const program: any = parseModule(source, file)
        const edits: { start: number, end: number, text: string }[] = []
        walk(program, (node: any): void => {
            if (node.type === 'CallExpression' && calleeName(node.callee) === 'createRequire' && node.arguments.length >= 1 && !isImportMeta(node.arguments[0], 'url')) edits.push({start: node.callee.start, end: node.callee.end, text: `${ACCESS}.createRequire`})
        })
        if (entry) {
            this.registered = true
            //After the directives, on the line of the first statement (the lines of the warnings are the ones of the module)
            let at: number = program.body[0]?.start ?? source.length
            for (const statement of program.body) {
                if (statement.type !== 'ExpressionStatement' || typeof statement.directive !== 'string') break
                at = statement.end
            }
            const module: boolean = program.body.some((statement: any): boolean => /^(Import|Export)/.test(statement.type))
            edits.push({start: at, end: at, text: module ? `;import ${JSON.stringify(RUNTIME)};` : `;require(${JSON.stringify(RUNTIME)});`})
        }
        if (!edits.length) return undefined
        let result: string = source
        for (const edit of edits.sort((a, b): number => b.start - a.start)) result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
        return result
    }

    /**
     * The requires of the modules of the directories the bundler cannot follow: the ones by a path known at run time only
     * in a module declaring a require of its own somewhere (its requires are not rewritten)
     * @param warnings the warnings of the bundle
     */
    public unfollowedLoads(warnings: Message[]): string[] {
        return warnings.filter((warning: Message): boolean => warning.id === 'unsupported-require-call' && !!warning.location && this.isDeclared(warning.location.file))
            .map((warning: Message): string => `${warning.location!.file}:${warning.location!.line}: loads a module by a path known at run time only in a module declaring a require of its own, which the builder does not follow into the directory declared as code (${warning.location!.lineText.trim().slice(0, 100)})`)
    }

    /**
     * The plugin of the bundle, before the one of the native packages: the modules of the directories, the runtime
     */
    public plugin(): Plugin {
        return {
            name: 'lakutata-code',
            setup: (build: PluginBuild): void => {
                build.onResolve({filter: /.*/}, async (args) => {
                    if (args.pluginData?.[CODE_RESOLVING]) return undefined
                    if (args.path === RUNTIME) return {path: 'runtime', namespace: NAMESPACE}
                    //The scripts of the table
                    if (args.namespace === NAMESPACE) return path.isAbsolute(args.path) ? {path: args.path} : undefined
                    if (args.namespace !== 'file' || !args.importer || !this.isDeclared(args.importer)) return undefined
                    //The modules of node and of Bun: as in the other modules
                    if (isBuiltin(args.path) || args.path.startsWith('bun:')) return undefined
                    const result = await build.resolve(args.path, {kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: {[NATIVE_RESOLVING]: true, [CODE_RESOLVING]: true}})
                    const file: string | undefined = !result.errors.length && !result.external && result.path && existsSync(result.path) ? realpathSync(result.path) : undefined
                    //Not in the directory (an optional dependency not installed, a package of the project it is built in): the
                    //error of node when it is loaded, as on the copy
                    if (!file || !this.isDeclared(file)) return {path: `missing:${args.path}`, namespace: NAMESPACE}
                    //An addon: loaded from the copy
                    if (ADDON.test(file)) return {path: `disk:${this.keyOf(file)}`, namespace: NAMESPACE}
                    return {path: file}
                })
                build.onLoad({filter: /^runtime$/, namespace: NAMESPACE}, () => ({contents: this.runtimeSource(), loader: 'js'}))
                build.onLoad({filter: /^disk:/, namespace: NAMESPACE}, (args) => ({contents: `module.exports = ${ACCESS}.disk(${JSON.stringify(args.path.slice('disk:'.length))})`, loader: 'js'}))
                build.onLoad({filter: /^missing:/, namespace: NAMESPACE}, (args) => ({
                    contents: `throw Object.assign(new Error(${JSON.stringify(`Cannot find module '${args.path.slice('missing:'.length)}'`)}), {code: 'MODULE_NOT_FOUND'})`,
                    loader: 'js'
                }))
                build.onLoad({filter: SCRIPT}, async (args) => {
                    const file: string = realpathSync(args.path)
                    if (!this.rootOf(file)) return undefined
                    const original: string = await readFile(args.path, 'utf8')
                    let contents: string
                    try {
                        contents = this.rewrite(original, file)
                    } catch (error) {
                        if (!(error instanceof UnparsedModuleError)) throw error
                        //A syntax the parser does not know yet (the decorators of JavaScript): lowered by esbuild first
                        contents = this.rewrite((await build.esbuild.transform(original, {loader: 'js', sourcefile: args.path, supported: {decorators: false}})).code, file)
                    }
                    return {contents: contents, loader: 'js', resolveDir: path.dirname(args.path)}
                })
            }
        }
    }
}
