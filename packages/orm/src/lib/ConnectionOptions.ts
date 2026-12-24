import path from 'node:path'
import {isPackaged} from '@lakutata/core'
import {type DataSourceOptions} from '#typeorm/data-source/DataSourceOptions.js'

/**
 * The option of the file (or the directory) of each driver keeping its database in the file system
 */
const FILE_OPTIONS: Record<string, string> = {
    'better-sqlite3': 'database',
    'mongo-embedded': 'database',
    'sqlite': 'database',
    'sqljs': 'location'
}

/**
 * A path given with an alias of the application (`@data/app.sqlite`) resolved as `path.resolve()` resolves it once the
 * application declared its aliases; any other value as it is
 * @param value
 */
function resolveAlias<Value>(value: Value): Value {
    return (typeof value === 'string' && value.startsWith('@') ? path.resolve(value) : value) as Value
}

/**
 * The modules a glob matched when the application was packed: the builder bundles them with it (by the key of the glob,
 * from the directory of the application: `./x` and `@runtime/x` are `x`), as the container of the framework reads them
 * @param glob
 * @returns The modules, undefined when the glob was not packed with the application
 */
function packedGlobModules(glob: string): Record<string, unknown>[] | undefined {
    const table: Record<string, (() => Record<string, unknown>)[]> | undefined = (globalThis as Record<symbol, any>)[Symbol.for('lakutata.globs')]
    const key: string = glob.replace(/\\/g, '/').replace(/^@runtime\//, '').replace(/^(\.\/)+/, '')
    return table && Object.hasOwn(table, key) ? table[key].map((load: () => Record<string, unknown>): Record<string, unknown> => load()) : undefined
}

/**
 * The classes and the entity schemas a module exports, as TypeORM finds them in the files of a glob
 * @param exported
 * @param found
 */
function classesOf(exported: unknown, found: unknown[] = []): unknown[] {
    if (typeof exported === 'function' || (exported as Record<string, unknown> | undefined)?.['@instanceof'] === Symbol.for('EntitySchema')) found.push(exported)
    else if (Array.isArray(exported)) exported.forEach((value: unknown): unknown => classesOf(value, found))
    else if (exported && typeof exported === 'object') Object.values(exported).forEach((value: unknown): unknown => classesOf(value, found))
    return found
}

/**
 * The globs of a list of the options (the entities, the migrations, the subscribers) of a packed application: the
 * classes of the modules they matched when it was packed. A text which was not packed with it throws: its files are
 * not the ones of the application (another copy of the framework, scripts not compiled)
 * @param name The option.
 * @param list
 */
function packedClasses<List>(name: string, list: List): List {
    const values: unknown[] | undefined = Array.isArray(list) ? list : list && typeof list === 'object' ? Object.values(list) : undefined
    if (!values?.some((value: unknown): boolean => typeof value === 'string')) return list
    const classes: unknown[] = []
    for (const value of values) {
        if (typeof value !== 'string') {
            classes.push(value)
            continue
        }
        const modules: Record<string, unknown>[] | undefined = packedGlobModules(value)
        if (modules) classes.push(...classesOf(modules))
        else if (isPackaged()) throw new Error(`The ${name} "${value}" were not packed with the application: the builder packs the globs written as texts in its code, from the directory of the application ('build/entities/*.js', '@runtime/build/entities/*.js', path.join(__dirname, 'entities/*.js')), and the modules they match — write it so, or list the classes`)
        else classes.push(value)
    }
    return classes as List
}

/**
 * The paths of a list of the options (the globs of the entities, the migrations, the subscribers) resolved
 * @param list
 */
function resolveAliases<List>(list: List): List {
    if (Array.isArray(list)) return list.map(resolveAlias) as List
    if (list && typeof list === 'object') return Object.fromEntries(Object.entries(list).map(([name, value]: [string, unknown]): [string, unknown] => [name, resolveAlias(value)])) as List
    return list
}

/**
 * The connection options with the defaults of the framework: the null and undefined values of the where conditions
 * ignored (the condition on the property left out), as TypeORM 0.3 did, where TypeORM 1 throws by default. Each key of
 * the `invalidWhereValuesBehavior` of the options replaces its default (`{undefined: 'throw'}` throws on the undefined
 * values and still ignores the null values). The paths given with an alias of the application (`@data/app.sqlite`) are
 * resolved: the file of the database (`database`, `location` of sql.js) and the globs of the entities, the migrations
 * and the subscribers. In a packed application, the globs are the classes of the modules they matched when it was
 * packed.
 * @param options The connection options.
 * @returns The connection options with the defaults.
 */
export function connectionOptionsOf<Options extends DataSourceOptions>(options: Options): Options {
    const given: Record<string, unknown> = options as unknown as Record<string, unknown>
    //The options given only: an option left out stays out
    const paths: Record<string, unknown> = {}
    const file: string | undefined = FILE_OPTIONS[options.type]
    if (file && given[file] !== undefined) paths[file] = resolveAlias(given[file])
    //The globs packed with the application first, by their texts as the application gives them
    for (const list of ['entities', 'migrations', 'subscribers']) if (given[list] !== undefined) paths[list] = resolveAliases(packedClasses(list, given[list]))
    return {
        ...options,
        ...paths,
        invalidWhereValuesBehavior: {null: 'ignore', undefined: 'ignore', ...options.invalidWhereValuesBehavior}
    }
}
