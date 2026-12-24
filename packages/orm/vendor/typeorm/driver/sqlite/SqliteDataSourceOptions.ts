import type { BaseDataSourceOptions } from "../../data-source/BaseDataSourceOptions"
import type { BuiltinSqliteDatabase } from "./BuiltinSqlite"

/**
 * lakutata: the connection options of the SQLite built into the runtime: `node:sqlite` on Node.js 22.13 and later (and
 * on the runtimes whose Node.js has it), `bun:sqlite` on Bun and in the executables compiled by Bun. No package is
 * installed for it. The database is the one of better-sqlite3: the same file, the same SQL, the same results.
 *
 * @example
 * import {buildDatabaseOptions} from 'lakutata/provider/database'
 *
 * const options = buildDatabaseOptions({type: 'sqlite', database: '@data/app.sqlite', entities: [User], synchronize: true})
 */
export interface SqliteDataSourceOptions extends BaseDataSourceOptions {
    /**
     * Database type.
     */
    readonly type: "sqlite"

    /**
     * The path of the file of the database, or `:memory:` for a database in memory.
     */
    readonly database: string

    /**
     * Cache size of sqlite statement to speed up queries.
     * Default: 100.
     */
    readonly statementCacheSize?: number

    /**
     * Function to run before a database is used in typeorm, to set pragmas for example. It is given the database with
     * the API of better-sqlite3 the driver uses (`exec`, `prepare`, `pragma`), and the database of the built-in module
     * as its `database`: a `DatabaseSync` of `node:sqlite`, a `Database` of `bun:sqlite`.
     */
    readonly prepareDatabase?: (db: BuiltinSqliteDatabase) => void | Promise<void>

    /**
     * Open the database connection in readonly mode.
     * Default: false.
     */
    readonly readonly?: boolean

    /**
     * If the database does not exist, an Error will be thrown instead of creating a new file.
     * This option does not affect in-memory or readonly database connections.
     * Default: false.
     */
    readonly fileMustExist?: boolean

    /**
     * The number of milliseconds to wait when executing queries
     * on a locked database, before throwing a SQLITE_BUSY error.
     * Default: 5000.
     */
    readonly timeout?: number

    /**
     * Provide a function that gets called with every SQL string executed by the database connection.
     */
    readonly verbose?: Function

    /**
     * Not supported: the driver of the SQLite built into the runtime is the one of its module.
     */
    readonly driver?: never

    /**
     * Not supported: the SQLite built into the runtime is not SQLCipher (a key given from JavaScript is ignored, and the
     * file is not encrypted).
     */
    readonly key?: never

    /**
     * Not supported: the SQLite built into the runtime has no native addon.
     */
    readonly nativeBinding?: never

    /**
     * Not supported (synchronous, single-connection driver).
     */
    readonly poolSize?: never

    /**
     * Enables WAL mode. By default its disabled.
     *
     * @see https://www.sqlite.org/wal.html
     */
    readonly enableWAL?: boolean
}
