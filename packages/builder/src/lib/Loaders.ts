import {existsSync, readdirSync, statSync} from 'node:fs'
import {createRequire} from 'node:module'
import path from 'node:path'
import {parse} from 'acorn'
import {calleeName, isDirname, isImportMeta, isRequireOf, type Part, partsOf, scriptPathOf, textOf, walk} from './Files.js'

/**
 * The packages finding the addon of their caller by the stack of the call (its package): bindings
 */
const BINDINGS: Set<string> = new Set(['bindings'])

/**
 * The packages finding the addon of a directory at run time (its prebuilds, its builds): node-gyp-build and its fork
 */
const DIRECTORY_LOADERS: Set<string> = new Set(['node-gyp-build', 'node-gyp-build-optional-packages'])

/**
 * The packages giving the path of the addon of a package from its package.json (binary.find(package.json)): node-pre-gyp
 */
const PRE_GYP: Set<string> = new Set(['@mapbox/node-pre-gyp', 'node-pre-gyp'])

/**
 * The path an expression gives when its module is bundled: the directory of the module, a text, path.join() and
 * path.resolve() of them (path.resolve(path.join(__dirname, './package.json'))); undefined for the others
 * @param node
 * @param file the module
 */
function staticPath(node: any, file: string): string | undefined {
    if (isDirname(node)) return path.dirname(file)
    if (node?.type === 'Literal') return typeof node.value === 'string' ? node.value : undefined
    const name: string | undefined = node?.type === 'CallExpression' ? calleeName(node.callee) : undefined
    if (name !== 'join' && name !== 'resolve') return undefined
    const parts: (string | undefined)[] = node.arguments.map((argument: any): string | undefined => staticPath(argument, file))
    if (!parts.length || parts.some((part: string | undefined): boolean => part === undefined) || !path.isAbsolute(parts[0]!)) return undefined
    return name === 'join' ? path.join(...parts as string[]) : path.resolve(...parts as string[])
}

/**
 * The syntax tree of a module, as an ES module or a script
 * @param source
 */
function parseModule(source: string): any {
    for (const sourceType of ['module', 'script'] as const) {
        try {
            return parse(source, {ecmaVersion: 'latest', sourceType: sourceType, allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowImportExportEverywhere: true})
        } catch {
            //Not of this type
        }
    }
    return undefined
}

/**
 * The directory an expression gives when its module is bundled: the directory of the module (__dirname,
 * import.meta.dirname), or a path from it (path.join(__dirname, '..'), path.resolve(__dirname))
 * @param node
 * @param source
 * @param file the module
 */
function directoryOf(node: any, source: string, file: string): string | undefined {
    const given: string | undefined = staticPath(node, file)
    if (given !== undefined) return given
    const found = scriptPathOf(node, source, file)
    if (found?.kind !== 'path') return undefined
    const text: string | undefined = textOf(found.parts)
    return text === undefined ? undefined : path.resolve(path.join(found.base ?? path.dirname(file), text))
}

/**
 * The value of an expression made of literals: a string, or an object of strings, numbers and booleans
 * @param node
 */
function literalOf(node: any): unknown {
    if (node?.type === 'Literal') return node.value
    if (node?.type !== 'ObjectExpression') return undefined
    const value: Record<string, unknown> = {}
    for (const property of node.properties) {
        if (property.type !== 'Property' || property.computed || property.value.type !== 'Literal') return undefined
        value[property.key.type === 'Identifier' ? property.key.name : String(property.key.value)] = property.value.value
    }
    return value
}

/**
 * The names a module gives a package it loads: const load = require('node-gyp-build'), the default import, and the
 * wrappers of tsc and Babel (__importDefault(require('bindings')))
 * @param program
 * @param modules
 */
function namesOf(program: any, modules: Set<string>): Map<string, string> {
    const names: Map<string, string> = new Map()
    walk(program, (node: any): void => {
        if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
            const init: any = node.init.type === 'CallExpression' && node.init.arguments.length === 1 && isRequireOf(node.init.arguments[0], modules) ? node.init.arguments[0] : node.init
            if (isRequireOf(init, modules)) names.set(node.id.name, init.arguments[0].value)
        }
        if (node.type === 'ImportDeclaration' && modules.has(node.source.value)) {
            for (const specifier of node.specifiers) if (specifier.type !== 'ImportSpecifier') names.set(specifier.local.name, node.source.value)
        }
    })
    return names
}

/**
 * The package of a function called, when it is one of the packages: require('<package>'), a name given to it, its
 * default (tsc: (0, node_gyp_build_1.default))
 * @param callee
 * @param modules
 * @param names
 */
function packageCalled(callee: any, modules: Set<string>, names: Map<string, string>): string | undefined {
    if (callee?.type === 'SequenceExpression') return packageCalled(callee.expressions[callee.expressions.length - 1], modules, names)
    if (isRequireOf(callee, modules)) return callee.arguments[0].value
    if (callee?.type === 'Identifier') return names.get(callee.name)
    return callee?.type === 'MemberExpression' && !callee.computed && callee.property.name === 'default' && callee.object.type === 'Identifier' ? names.get(callee.object.name) : undefined
}

/**
 * The addon a call of a loader of addons finds when the module is bundled, undefined when it cannot be known then
 * @param node the call
 * @param source
 * @param file the module
 * @param loader the package of the loader
 */
function addonOf(node: any, source: string, file: string, loader: string): string | undefined {
    if (node.arguments.length !== 1) return undefined
    const load: any = createRequire(file)(loader)
    try {
        if (DIRECTORY_LOADERS.has(loader)) {
            const directory: string | undefined = directoryOf(node.arguments[0], source, file)
            return directory === undefined ? undefined : load.path(directory)
        }
        //bindings('addon.node'), bindings({bindings: 'addon', ...}): the root of its caller's package, as it finds it
        const given: unknown = literalOf(node.arguments[0])
        const options: Record<string, unknown> | undefined = typeof given === 'string' ? {bindings: given} : given && typeof given === 'object' ? given as Record<string, unknown> : undefined
        if (!options || typeof options.bindings !== 'string') return undefined
        return load({...options, module_root: options.module_root ?? load.getRoot(file), path: true})
    } catch {
        //Not built: the module throws when it loads it, as without the bundle
        return undefined
    }
}

/**
 * Whether a require of a path known at run time only in part (require(`../build/${name}.node`), which esbuild expands
 * to the files its pattern matches) matches no file of its directory when the module is bundled: esbuild refuses it,
 * node throws when it is called (sharp tries the addon it builds from its sources first)
 * @param node the argument of the require
 * @param source
 * @param file the module
 */
function matchesNothing(node: any, source: string, file: string): boolean {
    if (node?.type !== 'TemplateLiteral' && !(node?.type === 'BinaryExpression' && node.operator === '+')) return false
    const parts: Part[] | undefined = partsOf(node, source)
    const first: number = parts?.findIndex((part: Part): boolean => 'expression' in part) ?? -1
    if (!parts || first < 0) return false
    const prefix: string = parts.slice(0, first).map((part: Part): string => (part as { text: string }).text).join('')
    if (!/^\.\.?\//.test(prefix)) return false
    const cut: number = prefix.lastIndexOf('/')
    const directory: string = path.resolve(path.dirname(file), prefix.slice(0, cut + 1))
    if (!existsSync(directory) || !statSync(directory).isDirectory()) return true
    //Any file below the directory whose path the pattern may give (its expressions any text)
    const pattern: RegExp = new RegExp(`^${[{text: prefix.slice(cut + 1)}, ...parts.slice(first)].map((part: Part): string => 'text' in part ? part.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '.*').join('')}$`)
    const walk = (at: string, relative: string): boolean => readdirSync(at, {withFileTypes: true}).some((entry): boolean => {
        const name: string = relative ? `${relative}/${entry.name}` : entry.name
        return entry.isDirectory() ? entry.name !== 'node_modules' && walk(path.join(at, entry.name), name) : pattern.test(name)
    })
    return !walk(directory, '')
}

/**
 * The constant tables of texts of a module: the variables given an object or an array of texts, never assigned again
 * nor changed (const BINARIES = {musl: './musl_x64/koffi.node', glibc: './linux_x64/koffi.node'}), by their names
 * @param program
 */
function textTables(program: any): Map<string, string[]> {
    const tables: Map<string, string[]> = new Map()
    const changed: Set<string> = new Set()
    walk(program, (node: any): void => {
        if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
            const init: any = node.init
            const values: any[] | undefined = init?.type === 'ObjectExpression' ? init.properties.map((property: any): any => property.type === 'Property' && !property.computed ? property.value : undefined) :
                init?.type === 'ArrayExpression' ? init.elements : undefined
            if (tables.has(node.id.name)) changed.add(node.id.name)
            else if (values?.length && values.every((value: any): boolean => value?.type === 'Literal' && typeof value.value === 'string')) tables.set(node.id.name, values.map((value: any): string => value.value))
        }
        //Assigned, or one of its entries assigned or removed
        const target: any = node.type === 'AssignmentExpression' ? node.left : node.type === 'UpdateExpression' || (node.type === 'UnaryExpression' && node.operator === 'delete') ? node.argument : undefined
        const name: string | undefined = target?.type === 'Identifier' ? target.name : target?.type === 'MemberExpression' && target.object.type === 'Identifier' ? target.object.name : undefined
        if (name) changed.add(name)
    })
    for (const name of changed) tables.delete(name)
    return tables
}

/**
 * The texts an expression may give, when they are the ones of a constant table: an entry of the table (BINARIES[libc]),
 * the variable of a loop over its values (for (const file of Object.values(BINARIES)))
 * @param node
 * @param tables
 * @param loops the variables of the loops over the tables, by their names, with the ranges of the loops
 */
function tableTextsOf(node: any, tables: Map<string, string[]>, loops: { name: string, table: string, start: number, end: number }[]): string[] | undefined {
    if (node.type === 'MemberExpression' && node.object.type === 'Identifier' && tables.has(node.object.name)) return tables.get(node.object.name)
    if (node.type !== 'Identifier') return undefined
    const loop = loops.find((candidate): boolean => candidate.name === node.name && node.start >= candidate.start && node.end <= candidate.end)
    return loop ? tables.get(loop.table) : undefined
}

/**
 * The source of a module of a package holding addons, its scripts compiled by Bun (--compile), with the addons its loaders
 * find at run time loaded by their files: the calls of bindings and of node-gyp-build, whose files are known when it is
 * bundled; the requires whose patterns match no file throwing as node throws. With the addon declared for the package
 * (lakutata.addons), the requires of a path known at run time only load it. Undefined when nothing is rewritten
 * @param source
 * @param file the module
 * @param declared the addon declared for the package of the module
 */
export function rewriteLoaders(source: string, file: string, declared?: string): string | undefined {
    if (!declared && !/\b(bindings|node-gyp-build|node-pre-gyp)\b|\brequire\s*\(\s*`|\brequire\s*\(\s*[A-Za-z_$][\w$]*\s*[[)]/.test(source) && !/\brequire\s*\(\s*['"]\.\.?\/[^'"]*['"]\s*\+/.test(source)) return undefined
    const program: any = parseModule(source)
    if (!program) return undefined
    const edits: { start: number, end: number, text: string }[] = []
    for (const modules of [BINDINGS, DIRECTORY_LOADERS]) {
        const names: Map<string, string> = namesOf(program, modules)
        walk(program, (node: any): boolean => {
            const loader: string | undefined = node.type === 'CallExpression' ? packageCalled(node.callee, modules, names) : undefined
            if (loader === undefined) return true
            const addon: string | undefined = addonOf(node, source, file, loader)
            if (addon === undefined) return true
            edits.push({start: node.start, end: node.end, text: `require(${JSON.stringify(addon)})`})
            return false
        })
    }
    //node-pre-gyp: binary.find(<package.json>) the path of the addon, the package no longer loaded when it is only found
    //by it; the requires of the constant holding the path load it
    const preGyp: Map<string, string> = namesOf(program, PRE_GYP)
    //The names of node-pre-gyp, by the number of their calls found
    const found: Map<string, number> = new Map()
    const finds: Map<any, string> = new Map()
    walk(program, (node: any): void => {
        if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression' || node.callee.computed || node.callee.property.name !== 'find') return
        const object: any = node.callee.object
        const loader: string | undefined = object.type === 'Identifier' ? preGyp.get(object.name) : isRequireOf(object, PRE_GYP) ? object.arguments[0].value : undefined
        const manifest: string | undefined = loader && node.arguments.length >= 1 && node.arguments.length <= 2 ? staticPath(node.arguments[0], file) : undefined
        const options: unknown = node.arguments.length === 2 ? literalOf(node.arguments[1]) : {}
        if (!manifest || !options || typeof options !== 'object') return
        let addon: string | undefined
        try {
            addon = createRequire(file)(loader!).find(manifest, options)
        } catch {
            //Its package.json is not the one of node-pre-gyp: left as it is
            return
        }
        if (!addon || !existsSync(addon)) return
        edits.push({start: node.start, end: node.end, text: JSON.stringify(addon)})
        finds.set(node, addon)
        if (object.type === 'Identifier') found.set(object.name, (found.get(object.name) ?? 0) + 1)
    })
    if (finds.size) {
        //The constants given the path: their requires load it
        const constants: Map<string, string> = new Map()
        walk(program, (node: any): void => {
            if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && finds.has(node.init)) constants.set(node.id.name, finds.get(node.init)!)
        })
        walk(program, (node: any): void => {
            if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'require' || node.arguments.length !== 1) return
            const argument: any = node.arguments[0]
            if (argument.type === 'Identifier' && constants.has(argument.name)) edits.push({start: argument.start, end: argument.end, text: JSON.stringify(constants.get(argument.name))})
        })
        //A name of node-pre-gyp used only to find the addon: the package is not loaded (nor bundled). Its uses: the
        //identifiers of the name, but the names of the properties
        const keys: Set<any> = new Set()
        walk(program, (node: any): void => {
            if (node.type === 'MemberExpression' && !node.computed) keys.add(node.property)
            if (node.type === 'Property' && !node.computed && !node.shorthand) keys.add(node.key)
        })
        for (const [name, calls] of found) {
            let uses: number = 0
            walk(program, (node: any): void => {
                if (node.type === 'Identifier' && node.name === name && !keys.has(node)) uses++
            })
            //Its declaration, and the calls found
            if (uses !== calls + 1) continue
            walk(program, (node: any): void => {
                if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.id.name === name && node.init) edits.push({start: node.init.start, end: node.init.end, text: '{}'})
                if (node.type === 'ImportDeclaration' && PRE_GYP.has(node.source.value) && node.specifiers.length === 1 && node.specifiers[0].local.name === name) edits.push({start: node.start, end: node.end, text: `const ${name} = {}`})
            })
        }
    }
    //The requires of a text of a constant table (the addon of the C library of the system, chosen at run time): each
    //text required by itself, which esbuild follows; the others, and the ones matching no file, the error of node
    const tables: Map<string, string[]> = textTables(program)
    if (tables.size) {
        const loops: { name: string, table: string, start: number, end: number }[] = []
        walk(program, (node: any): void => {
            if (node.type !== 'ForOfStatement' || node.left.type !== 'VariableDeclaration' || node.left.declarations[0]?.id.type !== 'Identifier') return
            const right: any = node.right
            const table: string | undefined = right.type === 'Identifier' && tables.has(right.name) ? right.name :
                right.type === 'CallExpression' && right.arguments.length === 1 && right.arguments[0].type === 'Identifier' && tables.has(right.arguments[0].name) &&
                right.callee.type === 'MemberExpression' && right.callee.object.type === 'Identifier' && right.callee.object.name === 'Object' && right.callee.property.name === 'values' ? right.arguments[0].name : undefined
            if (table) loops.push({name: node.left.declarations[0].id.name, table: table, start: node.body.start, end: node.body.end})
        })
        const exists = (request: string): boolean => {
            try {
                createRequire(file).resolve(request)
                return true
            } catch {
                return false
            }
        }
        walk(program, (node: any): void => {
            if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'require' || node.arguments.length !== 1) return
            const texts: string[] | undefined = tableTextsOf(node.arguments[0], tables, loops)
            if (!texts || edits.some((edit): boolean => node.start >= edit.start && node.end <= edit.end)) return
            const request: string = source.slice(node.arguments[0].start, node.arguments[0].end)
            const cases: string = [...new Set(texts)].filter(exists).map((text: string): string => `case ${JSON.stringify(text)}: return require(${JSON.stringify(text)})`).join('; ')
            edits.push({start: node.start, end: node.end, text: `((request) => { switch (request) { ${cases}${cases ? '; ' : ''}default: throw Object.assign(new Error("Cannot find module '" + request + "'"), {code: 'MODULE_NOT_FOUND'}) } })(${request})`})
        })
    }
    //The requires matching no file: the error of node when they are called
    walk(program, (node: any): void => {
        if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'require' || node.arguments.length !== 1) return
        if (edits.some((edit): boolean => node.start >= edit.start && node.end <= edit.end) || !matchesNothing(node.arguments[0], source, file)) return
        const request: string = source.slice(node.arguments[0].start, node.arguments[0].end)
        edits.push({start: node.start, end: node.end, text: `(() => { throw Object.assign(new Error("Cannot find module '" + (${request}) + "'"), {code: 'MODULE_NOT_FOUND'}) })()`})
    })
    if (declared) {
        //The requires esbuild cannot follow: neither a text, nor a pattern from the directory of the module
        walk(program, (node: any): void => {
            if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'require' || node.arguments.length !== 1) return
            const argument: any = node.arguments[0]
            if (argument.type === 'Literal' && typeof argument.value === 'string') return
            const parts: Part[] | undefined = argument.type === 'TemplateLiteral' || (argument.type === 'BinaryExpression' && argument.operator === '+') ? partsOf(argument, source) : undefined
            if (parts?.length && 'text' in parts[0] && /^\.\.?\//.test(parts[0].text)) return
            if (edits.some((edit): boolean => (node.start >= edit.start && node.end <= edit.end) || (edit.start >= node.start && edit.end <= node.end))) return
            edits.push({start: node.start, end: node.end, text: `require(${JSON.stringify(declared)})`})
        })
    }
    if (!edits.length) return undefined
    let result: string = source
    for (const edit of edits.sort((a, b): number => b.start - a.start)) result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
    return result
}

/**
 * Whether a node is createRequire(import.meta.url), the require of an ES module
 * @param node
 */
function isModuleRequire(node: any): boolean {
    return node?.type === 'CallExpression' && calleeName(node.callee) === 'createRequire' && node.arguments.length === 1 && isImportMeta(node.arguments[0], 'url')
}

/**
 * The source of an ES module whose requires are made by createRequire(import.meta.url), with the require of the bundle
 * instead, which esbuild follows (the addons, the packages they load): const require = createRequire(import.meta.url)
 * removed (the name is the one of the require of the bundle), the other names given to it loading by require
 * (load('x') is require('x')), the other ones replaced by require
 * @param source
 */
export function rewriteModuleRequires(source: string): string {
    const program: any = parseModule(source)
    if (!program) return source.replace(/\b(?:[A-Za-z_$][\w$]*\.)?createRequire\s*\(\s*import\.meta\.url\s*\)/g, 'require')
    const edits: { start: number, end: number, text: string }[] = []
    const names: Set<string> = new Set()
    const declared: Set<any> = new Set()
    walk(program, (node: any): void => {
        if (node.type !== 'VariableDeclaration') return
        node.declarations.forEach((declarator: any, index: number): void => {
            if (declarator.id.type !== 'Identifier' || !isModuleRequire(declarator.init)) return
            declared.add(declarator.init)
            if (declarator.id.name !== 'require') {
                names.add(declarator.id.name)
                edits.push({start: declarator.init.start, end: declarator.init.end, text: 'require'})
                return
            }
            //The declaration, or the declarator and its comma
            const declarations: any[] = node.declarations
            if (declarations.length === 1) edits.push({start: node.start, end: node.end, text: ''})
            else if (index > 0) edits.push({start: declarations[index - 1].end, end: declarator.end, text: ''})
            else edits.push({start: declarator.start, end: declarations[1].start, text: ''})
        })
    })
    walk(program, (node: any): void => {
        if (isModuleRequire(node) && !declared.has(node)) edits.push({start: node.start, end: node.end, text: 'require'})
        else if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && names.has(node.callee.name)) edits.push({start: node.callee.start, end: node.callee.end, text: 'require'})
        else if (node.type === 'MemberExpression' && !node.computed && node.object.type === 'Identifier' && names.has(node.object.name) && node.property.name === 'resolve') edits.push({start: node.object.start, end: node.object.end, text: 'require'})
    })
    let result: string = source
    for (const edit of edits.sort((a, b): number => b.start - a.start)) result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
    return result
}
