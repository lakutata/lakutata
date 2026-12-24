import { BetterSqlite3Driver } from "../better-sqlite3/BetterSqlite3Driver"
import { builtinSqlite } from "./BuiltinSqlite"

/**
 * lakutata: the driver of the SQLite built into the runtime (`node:sqlite` on Node.js 22.13 and later, `bun:sqlite` on
 * Bun). It runs the better-sqlite3 driver on the API of better-sqlite3 its adapter gives (BuiltinSqlite): the same
 * SQL, the same results. Its options are the ones of SqliteDataSourceOptions.
 */
export class SqliteDriver extends BetterSqlite3Driver {
    /**
     * The SQLite built into the runtime: a Node.js without one throws when the data source is made.
     */
    protected loadDependencies(): void {
        this.sqlite = builtinSqlite()
    }
}
