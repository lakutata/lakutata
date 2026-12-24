import { existsSync } from "node:fs"
import { TypeORMError } from "../../error/TypeORMError"
import { requireDriverPackage } from "../../platform/DriverPackages"

/**
 * lakutata: the result codes of SQLite by their numbers (sqlite3.h of SQLite 3.53.2): the errors of `node:sqlite` give
 * their numbers (`errcode`), the ones of better-sqlite3 and `bun:sqlite` their names (`code`)
 */
const RESULT_CODES: { [code: number]: string } = {
    0: "SQLITE_OK",
    1: "SQLITE_ERROR",
    2: "SQLITE_INTERNAL",
    3: "SQLITE_PERM",
    4: "SQLITE_ABORT",
    5: "SQLITE_BUSY",
    6: "SQLITE_LOCKED",
    7: "SQLITE_NOMEM",
    8: "SQLITE_READONLY",
    9: "SQLITE_INTERRUPT",
    10: "SQLITE_IOERR",
    11: "SQLITE_CORRUPT",
    12: "SQLITE_NOTFOUND",
    13: "SQLITE_FULL",
    14: "SQLITE_CANTOPEN",
    15: "SQLITE_PROTOCOL",
    16: "SQLITE_EMPTY",
    17: "SQLITE_SCHEMA",
    18: "SQLITE_TOOBIG",
    19: "SQLITE_CONSTRAINT",
    20: "SQLITE_MISMATCH",
    21: "SQLITE_MISUSE",
    22: "SQLITE_NOLFS",
    23: "SQLITE_AUTH",
    24: "SQLITE_FORMAT",
    25: "SQLITE_RANGE",
    26: "SQLITE_NOTADB",
    27: "SQLITE_NOTICE",
    28: "SQLITE_WARNING",
    100: "SQLITE_ROW",
    101: "SQLITE_DONE",
    256: "SQLITE_OK_LOAD_PERMANENTLY",
    257: "SQLITE_ERROR_MISSING_COLLSEQ",
    261: "SQLITE_BUSY_RECOVERY",
    262: "SQLITE_LOCKED_SHAREDCACHE",
    264: "SQLITE_READONLY_RECOVERY",
    266: "SQLITE_IOERR_READ",
    267: "SQLITE_CORRUPT_VTAB",
    270: "SQLITE_CANTOPEN_NOTEMPDIR",
    275: "SQLITE_CONSTRAINT_CHECK",
    279: "SQLITE_AUTH_USER",
    283: "SQLITE_NOTICE_RECOVER_WAL",
    284: "SQLITE_WARNING_AUTOINDEX",
    512: "SQLITE_OK_SYMLINK",
    513: "SQLITE_ERROR_RETRY",
    516: "SQLITE_ABORT_ROLLBACK",
    517: "SQLITE_BUSY_SNAPSHOT",
    518: "SQLITE_LOCKED_VTAB",
    520: "SQLITE_READONLY_CANTLOCK",
    522: "SQLITE_IOERR_SHORT_READ",
    523: "SQLITE_CORRUPT_SEQUENCE",
    526: "SQLITE_CANTOPEN_ISDIR",
    531: "SQLITE_CONSTRAINT_COMMITHOOK",
    539: "SQLITE_NOTICE_RECOVER_ROLLBACK",
    769: "SQLITE_ERROR_SNAPSHOT",
    773: "SQLITE_BUSY_TIMEOUT",
    776: "SQLITE_READONLY_ROLLBACK",
    778: "SQLITE_IOERR_WRITE",
    779: "SQLITE_CORRUPT_INDEX",
    782: "SQLITE_CANTOPEN_FULLPATH",
    787: "SQLITE_CONSTRAINT_FOREIGNKEY",
    795: "SQLITE_NOTICE_RBU",
    1025: "SQLITE_ERROR_RESERVESIZE",
    1032: "SQLITE_READONLY_DBMOVED",
    1034: "SQLITE_IOERR_FSYNC",
    1038: "SQLITE_CANTOPEN_CONVPATH",
    1043: "SQLITE_CONSTRAINT_FUNCTION",
    1281: "SQLITE_ERROR_KEY",
    1288: "SQLITE_READONLY_CANTINIT",
    1290: "SQLITE_IOERR_DIR_FSYNC",
    1294: "SQLITE_CANTOPEN_DIRTYWAL",
    1299: "SQLITE_CONSTRAINT_NOTNULL",
    1537: "SQLITE_ERROR_UNABLE",
    1544: "SQLITE_READONLY_DIRECTORY",
    1546: "SQLITE_IOERR_TRUNCATE",
    1550: "SQLITE_CANTOPEN_SYMLINK",
    1555: "SQLITE_CONSTRAINT_PRIMARYKEY",
    1802: "SQLITE_IOERR_FSTAT",
    1811: "SQLITE_CONSTRAINT_TRIGGER",
    2058: "SQLITE_IOERR_UNLOCK",
    2067: "SQLITE_CONSTRAINT_UNIQUE",
    2314: "SQLITE_IOERR_RDLOCK",
    2323: "SQLITE_CONSTRAINT_VTAB",
    2570: "SQLITE_IOERR_DELETE",
    2579: "SQLITE_CONSTRAINT_ROWID",
    2826: "SQLITE_IOERR_BLOCKED",
    2835: "SQLITE_CONSTRAINT_PINNED",
    3082: "SQLITE_IOERR_NOMEM",
    3091: "SQLITE_CONSTRAINT_DATATYPE",
    3338: "SQLITE_IOERR_ACCESS",
    3594: "SQLITE_IOERR_CHECKRESERVEDLOCK",
    3850: "SQLITE_IOERR_LOCK",
    4106: "SQLITE_IOERR_CLOSE",
    4362: "SQLITE_IOERR_DIR_CLOSE",
    4618: "SQLITE_IOERR_SHMOPEN",
    4874: "SQLITE_IOERR_SHMSIZE",
    5130: "SQLITE_IOERR_SHMLOCK",
    5386: "SQLITE_IOERR_SHMMAP",
    5642: "SQLITE_IOERR_SEEK",
    5898: "SQLITE_IOERR_DELETE_NOENT",
    6154: "SQLITE_IOERR_MMAP",
    6410: "SQLITE_IOERR_GETTEMPPATH",
    6666: "SQLITE_IOERR_CONVPATH",
    6922: "SQLITE_IOERR_VNODE",
    7178: "SQLITE_IOERR_AUTH",
    7434: "SQLITE_IOERR_BEGIN_ATOMIC",
    7690: "SQLITE_IOERR_COMMIT_ATOMIC",
    7946: "SQLITE_IOERR_ROLLBACK_ATOMIC",
    8202: "SQLITE_IOERR_DATA",
    8458: "SQLITE_IOERR_CORRUPTFS",
    8714: "SQLITE_IOERR_IN_PAGE",
    8970: "SQLITE_IOERR_BADKEY",
    9226: "SQLITE_IOERR_CODEC",
}

/**
 * lakutata: the options of a database of the SQLite built into the runtime, the ones of better-sqlite3 the driver gives
 */
export interface BuiltinSqliteOptions {
    readonly?: boolean
    fileMustExist?: boolean
    timeout?: number
    verbose?: Function | null
}

/**
 * lakutata: a statement of the SQLite built into the runtime, with the API of better-sqlite3 the driver uses. Its rows are the
 * ones of better-sqlite3: objects, with Buffers for the BLOBs and numbers for the integers
 */
export interface BuiltinSqliteStatement {
    /**
     * Whether it returns rows
     */
    readonly reader: boolean

    /**
     * Run it: its rows
     */
    all(...parameters: unknown[]): unknown[]

    /**
     * Run it: its first row
     */
    get(...parameters: unknown[]): unknown

    /**
     * Run it: the number of rows it changed, the rowid of the last row inserted
     */
    run(...parameters: unknown[]): { changes: number; lastInsertRowid: number }
}

/**
 * lakutata: a database of the SQLite built into the runtime, with the API of better-sqlite3 the driver uses: the one
 * `prepareDatabase` is given
 */
export interface BuiltinSqliteDatabase {
    /**
     * The database of the built-in module: a `DatabaseSync` of `node:sqlite`, a `Database` of `bun:sqlite`
     */
    readonly database: any

    /**
     * Run statements, without their results
     */
    exec(sql: string): this

    /**
     * Prepare a statement
     */
    prepare(sql: string): BuiltinSqliteStatement

    /**
     * Run a pragma: its rows, or the first value of its first row with `simple`
     */
    pragma(source: string, options?: { simple?: boolean }): unknown

    /**
     * Close the database
     */
    close(): void
}

/**
 * lakutata: the class of the databases of the SQLite built into the runtime, as the module of better-sqlite3 is
 */
export type BuiltinSqlite = new (
    file: string,
    options?: BuiltinSqliteOptions,
) => BuiltinSqliteDatabase

/**
 * A row as better-sqlite3 reads it: an object, the BLOBs Buffers, the integers numbers (`node:sqlite` reads them as
 * bigints, as it refuses the ones beyond 2^53 otherwise: better-sqlite3 loses their precision)
 */
function rowOf(row: any): any {
    if (!row) return row
    const result: { [column: string]: unknown } = {}
    for (const column of Object.keys(row)) {
        const value = row[column]
        result[column] =
            typeof value === "bigint"
                ? Number(value)
                : value instanceof Uint8Array && !Buffer.isBuffer(value)
                  ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
                  : value
    }
    return result
}

/**
 * An error of SQLite as better-sqlite3 gives it: a `SqliteError`, its code named (`SQLITE_CONSTRAINT_UNIQUE`)
 */
function sqliteError(error: any): any {
    if (!error || typeof error !== "object") return error
    if (typeof error.errcode === "number" && RESULT_CODES[error.errcode])
        error.code = RESULT_CODES[error.errcode]
    if (typeof error.code === "string" && error.code.startsWith("SQLITE_"))
        error.name = "SqliteError"
    return error
}

/**
 * Run a call of the built-in module, its errors named as the ones of better-sqlite3
 */
function call<Result>(run: () => Result): Result {
    try {
        return run()
    } catch (error) {
        throw sqliteError(error)
    }
}

/**
 * Whether the program of a statement of `node:sqlite` returns rows, before Node.js 22.16 (no `columns()`): it has a
 * `ResultRow`, or it writes nothing (the pragmas of the tables, whose programs give no `ResultRow` when they find
 * nothing). The rows, the counts of the rows changed and the rowids inserted are the ones of better-sqlite3; a
 * statement returning nothing and writing nothing (`BEGIN`, a pragma setting a value) is read as rows: its result is
 * no rows, where better-sqlite3 gives the last rowid inserted. A statement which cannot be explained (`EXPLAIN`
 * itself) returns rows
 *
 * @param database a `DatabaseSync`
 * @param sql the statement
 */
export function returnsRowsByProgram(database: any, sql: string): boolean {
    let steps: any[]
    try {
        steps = database.prepare(`EXPLAIN ${sql}`).all()
    } catch {
        return true
    }
    return (
        steps.some((step) => step.opcode === "ResultRow") ||
        !steps.some(
            (step) => step.opcode === "Transaction" && Number(step.p2) !== 0,
        )
    )
}

/**
 * The rows of a pragma, as better-sqlite3 reads them
 *
 * @param statement a statement of the built-in module
 * @param options
 */
function pragmaOf(statement: any, options?: { simple?: boolean }): unknown {
    const rows: any[] = call(() => statement.all()).map(rowOf)
    return options?.simple
        ? rows[0]
            ? Object.values(rows[0])[0]
            : undefined
        : rows
}

/**
 * The statements of the SQLite built into the runtime, as better-sqlite3 gives them
 */
class Statement implements BuiltinSqliteStatement {
    constructor(
        protected readonly statement: any,
        protected readonly sql: string,
        public readonly reader: boolean,
        protected readonly verbose: Function | null | undefined,
    ) {}

    all(...parameters: unknown[]): unknown[] {
        this.verbose?.(this.sql)
        return call(() => this.statement.all(...parameters)).map(rowOf)
    }

    get(...parameters: unknown[]): unknown {
        this.verbose?.(this.sql)
        return rowOf(call(() => this.statement.get(...parameters))) ?? undefined
    }

    run(...parameters: unknown[]): { changes: number; lastInsertRowid: number } {
        this.verbose?.(this.sql)
        const result = call(() => this.statement.run(...parameters))
        return {
            changes: Number(result.changes),
            lastInsertRowid: Number(result.lastInsertRowid),
        }
    }
}

/**
 * Load node:sqlite without the ExperimentalWarning Node.js prints once when it loads it (Node.js 22, and 24 before
 * 24.15): the other warnings are emitted
 *
 * @param load
 */
function withoutSqliteWarning<Result>(load: () => Result): Result {
    const emitWarning = process.emitWarning
    process.emitWarning = function (warning: any, ...rest: any[]): void {
        const type = typeof rest[0] === "string" ? rest[0] : rest[0]?.type
        const message = typeof warning === "string" ? warning : warning?.message
        if (
            type === "ExperimentalWarning" &&
            typeof message === "string" &&
            message.startsWith("SQLite ")
        )
            return
        return (emitWarning as Function).call(process, warning, ...rest)
    } as typeof process.emitWarning
    try {
        return load()
    } finally {
        process.emitWarning = emitWarning
    }
}

/**
 * The SQLite built into the runtime with the API of better-sqlite3 the driver of better-sqlite3 uses: `bun:sqlite` on Bun,
 * `node:sqlite` on Node.js (22.13 and later). A Node.js without it throws
 */
export function builtinSqlite(): BuiltinSqlite {
    if (process.versions.bun) {
        const { Database } = requireDriverPackage("bun:sqlite")
        return class BunSqlite implements BuiltinSqliteDatabase {
            readonly database: any

            constructor(
                file: string,
                protected readonly options: BuiltinSqliteOptions = {},
            ) {
                this.database = call(
                    () =>
                        new Database(
                            file,
                            options.readonly
                                ? { readonly: true }
                                : { readwrite: true, create: !options.fileMustExist },
                        ),
                )
                //The timeout of better-sqlite3, which sets it without a statement (not given to verbose)
                call(() =>
                    this.database.exec(
                        `PRAGMA busy_timeout = ${Number(options.timeout ?? 5000)}`,
                    ),
                )
            }

            exec(sql: string): this {
                this.options.verbose?.(sql)
                call(() => this.database.exec(sql))
                return this
            }

            prepare(sql: string): BuiltinSqliteStatement {
                const statement = call(() => this.database.prepare(sql))
                return new Statement(
                    statement,
                    sql,
                    statement.columnNames.length > 0,
                    this.options.verbose,
                )
            }

            pragma(source: string, options?: { simple?: boolean }): unknown {
                this.options.verbose?.(`PRAGMA ${source}`)
                return pragmaOf(
                    call(() => this.database.prepare(`PRAGMA ${source}`)),
                    options,
                )
            }

            close(): void {
                this.database.close()
            }
        }
    }
    let sqlite: any
    try {
        //node-compat: node:sqlite (in a try: a Node.js without it throws the error naming sqljs and better-sqlite3)
        sqlite = withoutSqliteWarning(() => requireDriverPackage("node:sqlite"))
    } catch (cause) {
        const error = new TypeORMError(
            `The database type "sqlite" is the SQLite built into the runtime: node:sqlite of Node.js 22.13 and later, bun:sqlite of Bun. Node.js ${process.version} has none: use the type "sqljs", or "better-sqlite3" with its package installed.`,
        )
        ;(error as any).cause = cause
        throw error
    }
    const { DatabaseSync } = sqlite
    return class NodeSqlite implements BuiltinSqliteDatabase {
        readonly database: any

        constructor(
            file: string,
            protected readonly options: BuiltinSqliteOptions = {},
        ) {
            if (
                options.fileMustExist &&
                !options.readonly &&
                file !== ":memory:" &&
                file !== "" &&
                !existsSync(file)
            ) {
                const error: any = new Error("unable to open database file")
                error.code = "SQLITE_CANTOPEN"
                throw sqliteError(error)
            }
            this.database = call(
                () => new DatabaseSync(file, options.readonly ? { readOnly: true } : {}),
            )
            //The timeout of better-sqlite3, which sets it without a statement (not given to verbose)
            call(() =>
                this.database.exec(
                    `PRAGMA busy_timeout = ${Number(options.timeout ?? 5000)}`,
                ),
            )
        }

        exec(sql: string): this {
            this.options.verbose?.(sql)
            call(() => this.database.exec(sql))
            return this
        }

        prepare(sql: string): BuiltinSqliteStatement {
            const statement = call(() => this.database.prepare(sql))
            //The integers read as bigints, the ones beyond 2^53 too
            statement.setReadBigInts(true)
            return new Statement(
                statement,
                sql,
                typeof statement.columns === "function"
                    ? statement.columns().length > 0
                    : returnsRowsByProgram(this.database, sql),
                this.options.verbose,
            )
        }

        pragma(source: string, options?: { simple?: boolean }): unknown {
            this.options.verbose?.(`PRAGMA ${source}`)
            const statement = call(() => this.database.prepare(`PRAGMA ${source}`))
            statement.setReadBigInts(true)
            return pragmaOf(statement, options)
        }

        close(): void {
            this.database.close()
        }
    }
}
