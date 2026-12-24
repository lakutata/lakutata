import {DTO} from '@lakutata/core'
import {Expect} from '@lakutata/core/decorator/dto'

/**
 * The options of the SQLite store: one row per entry in a table of a SQLite database file. On Node.js it uses the
 * optional peer dependency `better-sqlite3` when it is installed, else the `node:sqlite` of Node.js 22.13 and later;
 * on an older Node.js without better-sqlite3, the cache's creation fails with `CacheDriverNotFoundException`. On Bun,
 * which does not load better-sqlite3, it uses Bun's own `bun:sqlite`. The database file is the same with each of them.
 *
 * When the cache starts, it opens the database (creating the file) and creates the table when missing:
 * `(key VARCHAR(255) PRIMARY KEY, value TEXT)`. An expired row is a miss; it stays in the table until it is read,
 * overwritten or cleared. The values are kept as JSON.
 * @remarks The statements run synchronously: a statement waiting for a database locked by another connection blocks
 * the event loop, up to `busyTimeout`. better-sqlite3 is a native addon built for the ABI of one runtime: an Electron
 * application with it needs the build of its Electron version, not the one of Node.js.
 * @example
 * ```typescript
 * import {Application} from 'lakutata'
 * import {buildCacherOptions} from 'lakutata/com/cacher'
 *
 * Application.run(() => ({
 *     id: 'sqlite-cache.app',
 *     name: 'SqliteCache',
 *     components: {
 *         cache: buildCacherOptions({
 *             stores: {type: 'sqlite', database: './cache.db', table: 'cache', namespace: 'app'}
 *         })
 *     }
 * }))
 * ```
 */
export class SqliteCacheOptions extends DTO {
    /**
     * The store type: `'sqlite'`.
     */
    @Expect(DTO.String().allow('sqlite').only().required())
    public type: 'sqlite'

    /**
     * The path of the database file, relative to the working directory (its directory must exist), or `':memory:'`
     * for a database in memory.
     */
    @Expect(DTO.String().required())
    public database: string

    /**
     * The table of the entries, created when missing. The characters other than letters, digits and `_` are removed
     * from the name, and `_` is prefixed when it does not start with a letter; a name left empty fails the cache's
     * creation.
     */
    @Expect(DTO.String().required())
    public table: string

    /**
     * How long a statement waits for a database locked by another connection, in milliseconds, before failing.
     * @default 10000
     */
    @Expect(DTO.Number().positive().integer().optional().default(10000))
    public busyTimeout?: number

    /**
     * The namespace of the entries: the keys are stored as `{namespace}:{key}`, and `clear()` deletes only the
     * namespace's rows. Without it, `clear()` deletes all the table's rows.
     * @default none
     */
    @Expect(DTO.String().optional())
    public namespace?: string
}