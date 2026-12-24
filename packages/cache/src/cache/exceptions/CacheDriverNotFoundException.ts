import {Exception} from '@lakutata/core'

/**
 * Thrown when the cache starts, by a store whose driver package is not installed: `redis` (or `@redis/client`) for
 * Redis, `memjs` for Memcache, `mongodb` for MongoDB, `better-sqlite3` for SQLite on a Node.js without `node:sqlite`
 * (before 22.13; without better-sqlite3 the store uses `node:sqlite`, and `bun:sqlite` on Bun), `pg` for PostgreSQL,
 * `mysql2` for MySQL. Its message names the package to install. It fails the cache component's creation (and so the
 * application's start). Its `errno` is `'E_CACHE_DRIVER_NOT_FOUND'`.
 */
export class CacheDriverNotFoundException extends Exception {
    public errno: string | number = 'E_CACHE_DRIVER_NOT_FOUND'
}