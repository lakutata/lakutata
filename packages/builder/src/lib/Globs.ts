import {realpathSync} from 'node:fs'
import path from 'node:path'
import {parse} from 'acorn'
import {globSync} from 'tinyglobby'
import {scriptPathOf, textOf, walk} from './Files.js'

/**
 * The global symbol of the packed applications giving the modules of their globs: by the key of each glob, the functions
 * loading the modules it matched when the application was packed
 */
export const GLOBS: string = 'lakutata.globs'

/**
 * The scripts a glob loads (the classes of the container, the entities, the migrations and the subscribers of the ORM)
 */
const SCRIPT: RegExp = /\.[cm]?js$/

/**
 * The key of a glob in the table, as the framework computes it when the application runs: from the directory of the
 * application, `./x` and `@runtime/x` (the working directory, the one of the application) being `x`, "/" separated
 * @param glob
 */
export function globKey(glob: string): string {
    return glob.replace(/\\/g, '/').replace(/^@runtime\//, '').replace(/^(\.\/)+/, '')
}

/**
 * Whether a text is a glob of scripts, as the options of the container and of the ORM give them: a path with a pattern
 * (`*`, `{a,b}`), ending with the extension of a script (`.js`, `.{ts,js}`, `.*`), without spaces nor scheme
 * @param text
 */
export function isScriptGlob(text: string): boolean {
    if (text.length < 4 || text.length > 512 || /\s|:\/\//.test(text) || !text.includes('/')) return false
    if (!/\*|\{[^}]*,[^}]*\}/.test(text)) return false
    return /\.[cm]?js$|\.\*$/.test(text) || /\{[^}]*\b[cm]?js\b[^}]*\}$/.test(text)
}

/**
 * The syntax tree of a module, as an ES module or a script
 * @param source
 */
function parseModule(source: string): any {
    for (const sourceType of ['module', 'script'] as const) {
        try {
            return parse(source, {ecmaVersion: 'latest', sourceType: sourceType, locations: true, allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowImportExportEverywhere: true})
        } catch {
            //Not of this type
        }
    }
    return undefined
}

/**
 * The globs of the scripts an application loads by their paths when it runs (the objects of the container, the entities,
 * the migrations and the subscribers of the ORM), expanded when it is bundled: the modules they match bundled with it
 * (compiled by Bun), each glob registered by the module writing it into the table of the packed application
 * (GLOBS), which the framework reads before the disk. The globs are the texts of the modules of the application (its
 * own, not the ones of its packages) and the paths from their directories (path.join(__dirname, 'entities/*.js')),
 * rewritten to their keys; a glob of an alias of the application is warned of, its value is not known when it is bundled
 */
export class GlobCollector {

    public readonly warnings: string[] = []

    /**
     * The globs expanded, by their keys: the files they matched
     */
    public readonly globs: Map<string, string[]> = new Map()

    protected readonly project: string

    /**
     * @param project The directory of the application: the globs are expanded from it, as they are from the working
     * directory of the application when it runs
     * @param excluded The directories of what the builder writes (the bundle, its tree, its resources)
     */
    constructor(project: string, protected readonly excluded: string[] = []) {
        this.project = realpathSync(project)
    }

    /**
     * Whether a file is one of the application, not of its packages
     * @param file
     */
    protected isApplicationFile(file: string): boolean {
        const relative: string = path.relative(this.project, file)
        return !relative.startsWith('..') && !path.isAbsolute(relative) && !relative.split(path.sep).includes('node_modules')
    }

    /**
     * The scripts a glob matches from the directory of the application
     * @param key
     */
    protected expand(key: string): string[] {
        if (!this.globs.has(key)) {
            const files: string[] = globSync(key, {cwd: this.project, absolute: true, onlyFiles: true, followSymbolicLinks: true, ignore: ['**/node_modules/**']})
                .filter((file: string): boolean => SCRIPT.test(file))
                .map((file: string): string => realpathSync(file))
                .filter((file: string): boolean => this.isApplicationFile(file) && !this.excluded.some((directory: string): boolean => (file + path.sep).startsWith(directory + path.sep)))
                .sort()
            this.globs.set(key, [...new Set(files)])
        }
        return this.globs.get(key)!
    }

    /**
     * The glob a file of the bundle was matched by, for the errors of the bundler
     * @param file
     */
    public globOf(file: string): string | undefined {
        for (const [key, files] of this.globs) if (files.includes(file)) return key
        return undefined
    }

    /**
     * The source of a module of the application with the globs it gives registered at its start, and its paths to globs
     * from its directory rewritten to their keys; undefined when it gives none
     * @param source
     * @param file
     */
    public transform(source: string, file: string): string | undefined {
        if (!this.isApplicationFile(file) || !/\*|\{[^}]*,/.test(source)) return undefined
        const program: any = parseModule(source)
        if (!program) return undefined
        const keys: Set<string> = new Set()
        const edits: { start: number, end: number, text: string }[] = []
        walk(program, (node: any): boolean => {
            //A path from the directory of the module: rewritten to its key
            const found = node.type === 'Literal' ? undefined : scriptPathOf(node, source, file)
            const text: string | undefined = found?.kind === 'path' ? textOf(found.parts) : undefined
            if (text !== undefined && isScriptGlob(text)) {
                const key: string = globKey(path.relative(this.project, path.join(found!.base ?? path.dirname(file), text)))
                keys.add(key)
                edits.push({start: node.start, end: node.end, text: JSON.stringify(key)})
                return false
            }
            const value: unknown = node.type === 'Literal' ? node.value : node.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : undefined
            if (typeof value !== 'string' || !isScriptGlob(value)) return true
            if (value.startsWith('@') && !value.startsWith('@runtime/')) {
                this.warnings.push(`${path.relative(this.project, file)}:${node.loc.start.line}: the glob ${JSON.stringify(value)} is given with an alias of the application, whose path is not known when it is bundled: its scripts are not bundled with it — write it from the directory of the application ('build/entities/*.js', '@runtime/build/entities/*.js'), or list the classes`)
                return true
            }
            //An absolute path is the one of the machine it is bundled on
            if (!path.isAbsolute(value) && !/^[A-Za-z]:[\\/]/.test(value)) keys.add(globKey(value))
            return true
        })
        if (!keys.size) return undefined
        let result: string = source
        for (const edit of edits.sort((a, b): number => b.start - a.start)) result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
        //The globs registered when the module starts, their modules loaded when the framework reads them (as import() gives
        //them: an ES module as it is, a CommonJS module as its default and its properties)
        const table: string = [...keys].sort().map((key: string): string => `${JSON.stringify(key)}: [${this.expand(key).map((script: string): string => `function () { var m = require(${JSON.stringify(script)}); return m && m.__esModule ? m : Object.assign({}, m && typeof m === 'object' ? m : {}, {default: m}) }`).join(', ')}]`).join(', ')
        const registration: string = `Object.assign(globalThis[Symbol.for(${JSON.stringify(GLOBS)})] = globalThis[Symbol.for(${JSON.stringify(GLOBS)})] || {}, {${table}});\n`
        const hashbang: RegExpExecArray | null = /^#![^\n]*\n/.exec(result)
        return hashbang ? `${hashbang[0]}${registration}${result.slice(hashbang[0].length)}` : `${registration}${result}`
    }
}
