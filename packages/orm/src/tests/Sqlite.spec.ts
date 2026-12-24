import {describe, it} from 'node:test'
import assert from 'node:assert'
import {spawnSync, type SpawnSyncReturns} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {BaseEntity, DataSource, type MigrationInterface, type QueryRunner} from '../exports/ORM.js'
import {Column, Entity, ManyToOne, OneToMany, PrimaryGeneratedColumn} from '../exports/ORMDecorators.js'
import {connectionOptionsOf} from '../lib/ConnectionOptions.js'
import {returnsRowsByProgram} from '#typeorm/driver/sqlite/BuiltinSqlite.js'

const load: NodeJS.Require = createRequire(import.meta.url)

/**
 * Whether the runtime has a SQLite of its own: bun:sqlite, node:sqlite (Node.js 22.13 and later)
 */
const BUILTIN: boolean = ((): boolean => {
    if (process.versions.bun) return true
    try {
        load('node:sqlite')
        return true
    } catch {
        return false
    }
})()

/**
 * Whether better-sqlite3 loads (its addon is built for the Node.js of the repository): the results are compared with it
 */
const BETTER_SQLITE3: boolean = ((): boolean => {
    if (process.versions.bun) return false
    try {
        const Database = load('better-sqlite3')
        new Database(':memory:').close()
        return true
    } catch {
        return false
    }
})()

/**
 * Whether node:sqlite gives the columns of its statements (Node.js 22.16 and later): the statements are read by them,
 * before by their programs
 */
const COLUMNS: boolean = BUILTIN && !process.versions.bun && typeof new (load('node:sqlite').DatabaseSync)(':memory:').prepare('SELECT 1').columns === 'function'

@Entity()
class Shelf extends BaseEntity {

    @PrimaryGeneratedColumn()
    public id: number

    @Column({unique: true})
    public name: string

    @Column({default: true})
    public open: boolean

    @Column({type: 'real', nullable: true})
    public width: number | null

    @Column({type: 'blob', nullable: true})
    public label: Buffer | null

    @Column({type: 'datetime'})
    public placed: Date

    @Column({type: 'simple-json', nullable: true})
    public tags: string[] | null

    @OneToMany(() => Volume, (volume: Volume) => volume.shelf)
    public volumes: Volume[]
}

@Entity()
class Volume extends BaseEntity {

    @PrimaryGeneratedColumn()
    public id: number

    @Column()
    public title: string

    @Column({type: 'integer', default: 0})
    public pages: number

    @ManyToOne(() => Shelf, (shelf: Shelf) => shelf.volumes, {onDelete: 'CASCADE'})
    public shelf: Shelf
}

class CreateNote1700000000000 implements MigrationInterface {
    public name: string = 'CreateNote1700000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('CREATE TABLE "note" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "text" varchar NOT NULL)')
        await queryRunner.query('INSERT INTO "note" ("text") VALUES (\'first\')')
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('DROP TABLE "note"')
    }
}

type SqliteType = 'sqlite' | 'better-sqlite3'

/**
 * Run a test in a temporary directory
 * @param fn
 */
async function inDirectory(fn: (directory: string) => Promise<void>): Promise<void> {
    const directory: string = await mkdtemp(path.join(tmpdir(), 'lakutata-orm-sqlite-'))
    try {
        await fn(directory)
    } finally {
        await rm(directory, {recursive: true, force: true})
    }
}

/**
 * What a data source of a type gives for the same work: the results compared between the types
 * @param type
 * @param database
 * @param extra more options
 */
async function scenario(type: SqliteType, database: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const source: DataSource = await new DataSource({type: type, database: database, entities: [Shelf, Volume], migrations: [CreateNote1700000000000], migrationsRun: true, synchronize: true, ...extra} as any).initialize()
    try {
        const shelves = source.getRepository(Shelf)
        const volumes = source.getRepository(Volume)
        const a: Shelf = await shelves.save(shelves.create({name: 'a', width: 1.5, label: Buffer.from([0, 1, 255]), placed: new Date('2026-01-02T03:04:05.006Z'), tags: ['x', 'y']}))
        const b: Shelf = await shelves.save(shelves.create({name: 'b', open: false, placed: new Date('2026-02-03T04:05:06.007Z')}))
        await volumes.save([volumes.create({title: 'one', pages: 10, shelf: a}), volumes.create({title: 'two', pages: 20, shelf: a}), volumes.create({title: 'three', shelf: b})])
        const found: Shelf[] = await shelves.find({relations: {volumes: true}, order: {id: 'ASC', volumes: {id: 'ASC'}}})
        const joined = await volumes.createQueryBuilder('volume').innerJoin('volume.shelf', 'shelf').where('shelf.open = :open', {open: true}).andWhere('volume.pages >= :pages', {pages: 15}).select(['volume.title']).getMany()
        const updated = await volumes.update({shelf: {id: a.id}}, {pages: 30})
        const deleted = await volumes.delete({title: 'none'})
        await volumes.increment({title: 'three'}, 'pages', 5)
        let rolledBack: boolean = false
        try {
            await source.transaction(async (manager): Promise<void> => {
                await manager.getRepository(Shelf).save({name: 'c', placed: new Date(0)})
                throw new Error('rolled back')
            })
        } catch {
            rolledBack = await shelves.count() === 2
        }
        const pages: number[] = (await volumes.find({order: {id: 'ASC'}})).map((volume: Volume): number => volume.pages)
        const unique = await source.query('INSERT INTO "shelf" ("name", "placed") VALUES (\'a\', \'2026-01-01\')').then((): string => 'inserted', (error: any): unknown => ({name: error.name, code: error.driverError?.code, message: error.message}))
        await shelves.delete({id: b.id})
        return {
            ids: [a.id, b.id],
            shelves: found.map((shelf: Shelf): unknown => ({
                name: shelf.name,
                open: shelf.open,
                width: shelf.width,
                label: shelf.label && [Buffer.isBuffer(shelf.label), [...shelf.label]],
                placed: shelf.placed instanceof Date && shelf.placed.toISOString(),
                tags: shelf.tags,
                volumes: shelf.volumes.map((volume: Volume): string => volume.title)
            })),
            joined: joined.map((volume: Volume): string => volume.title),
            updated: updated.affected,
            deleted: deleted.affected,
            pages: pages,
            rolledBack: rolledBack,
            unique: unique,
            //The cascade of the foreign keys, enabled by the driver
            cascaded: await volumes.count(),
            migrations: (await source.query('SELECT "name" FROM "migrations"')).map((row: { name: string }): string => row.name),
            note: await source.query('SELECT "text" FROM "note"'),
            inserted: await source.query('INSERT INTO "note" ("text") VALUES (\'second\')'),
            returning: await source.query('INSERT INTO "note" ("text") VALUES (\'third\') RETURNING "id", "text"'),
            values: await source.query('SELECT 9007199254740993 AS "big", 42 AS "small", x\'0102\' AS "blob", 1.25 AS "real", NULL AS "none", \'text\' AS "text"').then((rows: Record<string, unknown>[]): unknown => rows.map((row: Record<string, unknown>): unknown => ({
                prototype: Object.getPrototypeOf(row) === Object.prototype,
                values: Object.fromEntries(Object.entries(row).map(([key, value]: [string, unknown]): [string, unknown] => [key, Buffer.isBuffer(value) ? ['Buffer', ...value] : value]))
            }))),
            //Without the foreign keys of a table, its pragma gives no row: read as rows all the same
            foreignKeys: await source.query('PRAGMA foreign_key_list("note")'),
            pragma: await source.query('PRAGMA foreign_keys')
        }
    } finally {
        await source.destroy()
    }
}

/**
 * The results of the scenario, the ones of better-sqlite3
 */
const EXPECTED: Record<string, unknown> = {
    ids: [1, 2],
    shelves: [
        {name: 'a', open: true, width: 1.5, label: [true, [0, 1, 255]], placed: '2026-01-02T03:04:05.006Z', tags: ['x', 'y'], volumes: ['one', 'two']},
        {name: 'b', open: false, width: null, label: null, placed: '2026-02-03T04:05:06.007Z', tags: null, volumes: ['three']}
    ],
    joined: ['two'],
    updated: 2,
    deleted: 0,
    pages: [30, 30, 5],
    rolledBack: true,
    unique: {name: 'QueryFailedError', code: 'SQLITE_CONSTRAINT_UNIQUE', message: 'SqliteError: UNIQUE constraint failed: shelf.name'},
    cascaded: 2,
    migrations: ['CreateNote1700000000000'],
    note: [{text: 'first'}],
    inserted: 2,
    returning: [{id: 3, text: 'third'}],
    //9007199254740993 read with its precision lost, as better-sqlite3 reads it
    values: [{prototype: true, values: {big: 2 ** 53, small: 42, blob: ['Buffer', 1, 2], real: 1.25, none: null, text: 'text'}}],
    foreignKeys: [],
    pragma: [{foreign_keys: 1}]
}

describe('The database type sqlite (the SQLite built into the runtime)', (): void => {

    it('refuses to connect on a Node.js without node:sqlite, naming the types to use instead', {skip: BUILTIN && 'the runtime has node:sqlite or bun:sqlite'}, (): void => {
        assert.throws((): unknown => new DataSource({type: 'sqlite', database: ':memory:'}), /The database type "sqlite" is the SQLite built into the runtime[\s\S]*use the type "sqljs", or "better-sqlite3"/)
    })

    it('loads node:sqlite without the ExperimentalWarning of Node.js, the other warnings emitted', {skip: (!BUILTIN || !!process.versions.bun) && 'no node:sqlite'}, async (): Promise<void> => inDirectory(async (directory: string): Promise<void> => {
        await writeFile(path.join(directory, 'warning.mjs'), [
            `import {DataSource} from '${new URL('../exports/ORM.js', import.meta.url)}'`,
            'const source = await new DataSource({type: \'sqlite\', database: \':memory:\'}).initialize()',
            'await source.destroy()',
            'process.emitWarning(\'another feature is experimental\', \'ExperimentalWarning\')'
        ].join('\n'))
        const result: SpawnSyncReturns<string> = spawnSync(process.execPath, ['warning.mjs'], {cwd: directory, encoding: 'utf8', timeout: 60000})
        assert.strictEqual(result.status, 0, result.stderr)
        assert.doesNotMatch(result.stderr, /SQLite is an experimental feature/)
        assert.match(result.stderr, /ExperimentalWarning: another feature is experimental/)
    }))

    it('resolves the aliases of the application in the path of its database', (): void => {
        assert.strictEqual(connectionOptionsOf({type: 'sqlite', database: '@data/app.sqlite'}).database, path.resolve('@data/app.sqlite'))
    })

    it('gives the results of better-sqlite3 (in memory and in a file)', {skip: !BUILTIN && 'no SQLite in the runtime'}, async (): Promise<void> => inDirectory(async (directory: string): Promise<void> => {
        const types: SqliteType[] = BETTER_SQLITE3 ? ['better-sqlite3', 'sqlite'] : ['sqlite']
        for (const type of types) {
            assert.deepStrictEqual(await scenario(type, ':memory:'), EXPECTED, `${type} in memory`)
            assert.deepStrictEqual(await scenario(type, path.join(directory, `${type}.sqlite`)), EXPECTED, `${type} in a file`)
        }
        //The file of the one opened by the other
        if (BETTER_SQLITE3) {
            const source: DataSource = await new DataSource({type: 'sqlite', database: path.join(directory, 'better-sqlite3.sqlite')}).initialize()
            assert.deepStrictEqual(await source.query('SELECT "text" FROM "note" ORDER BY "id"'), [{text: 'first'}, {text: 'second'}, {text: 'third'}])
            await source.destroy()
        }
    }))

    it('opens the databases with the options of better-sqlite3', {skip: !BUILTIN && 'no SQLite in the runtime'}, async (): Promise<void> => inDirectory(async (directory: string): Promise<void> => {
        const types: SqliteType[] = BETTER_SQLITE3 ? ['better-sqlite3', 'sqlite'] : ['sqlite']
        for (const type of types) {
            const file: string = path.join(directory, `${type}-options.sqlite`)
            const executed: string[] = []
            let prepared: unknown
            const source: DataSource = await new DataSource({
                type: type,
                database: file,
                timeout: 1234,
                enableWAL: true,
                verbose: (sql: string): unknown => executed.push(sql),
                prepareDatabase: (db: any): void => {
                    prepared = db
                    db.pragma('user_version = 7')
                },
                entities: [Shelf, Volume],
                synchronize: true
            } as any).initialize()
            assert.deepStrictEqual(await source.query('PRAGMA busy_timeout'), [{timeout: 1234}], type)
            assert.deepStrictEqual(await source.query('PRAGMA journal_mode'), [{journal_mode: 'wal'}], type)
            assert.deepStrictEqual(await source.query('PRAGMA user_version'), [{user_version: 7}], type)
            assert.ok(executed.some((sql: string): boolean => sql.startsWith('CREATE TABLE "shelf"')), type)
            assert.ok(executed.includes('PRAGMA busy_timeout'), type)
            //The database of the module, given to prepareDatabase with the API of better-sqlite3
            if (type === 'sqlite') assert.ok((prepared as { database?: unknown }).database, 'the database of the built-in module')
            await source.destroy()
            //Read only: the writes refused
            const readonly: DataSource = await new DataSource({type: type, database: file, readonly: true} as any).initialize()
            assert.deepStrictEqual(await readonly.query('SELECT COUNT(*) AS "count" FROM "shelf"'), [{count: 0}], type)
            await assert.rejects(readonly.query('INSERT INTO "shelf" ("name", "placed") VALUES (\'x\', \'2026-01-01\')'), (error: any): boolean => error.driverError?.code === 'SQLITE_READONLY' && error.message === 'SqliteError: attempt to write a readonly database', type)
            await readonly.destroy()
            //A file which must exist
            await assert.rejects(new DataSource({type: type, database: path.join(directory, `${type}-missing.sqlite`), fileMustExist: true} as any).initialize(), (error: any): boolean => error.name === 'SqliteError' && error.code === 'SQLITE_CANTOPEN' && error.message === 'unable to open database file', type)
        }
    }))

    it('gives no rows for the statements returning nothing and writing nothing before Node.js 22.16, the last rowid since', {skip: !BUILTIN && 'no SQLite in the runtime'}, async (): Promise<void> => {
        const source: DataSource = await new DataSource({type: 'sqlite', database: ':memory:', entities: [Shelf, Volume], synchronize: true}).initialize()
        await source.getRepository(Shelf).save({name: 'a', placed: new Date(0)})
        //Read as rows by their programs (no columns()); run by their columns, as by better-sqlite3 and bun:sqlite
        const byProgram: boolean = !COLUMNS && !process.versions.bun
        for (const sql of ['PRAGMA foreign_keys = ON', 'BEGIN', 'COMMIT']) assert.deepStrictEqual(await source.query(sql), byProgram ? [] : 1, sql)
        await source.destroy()
    })

    it('reads the rows of the statements returning rows by their programs, as by their columns', {skip: (!BUILTIN || !!process.versions.bun) && 'no node:sqlite'}, (): void => {
        const {DatabaseSync} = load('node:sqlite')
        const database = new DatabaseSync(':memory:')
        database.exec('CREATE TABLE "u" ("id" integer PRIMARY KEY AUTOINCREMENT, "returning" varchar, "a" integer UNIQUE)')
        const statements: [string, boolean][] = [
            ['SELECT 1', true], ['/* a comment */ SELECT 1', true], ['(SELECT 1)', false], ['WITH "x" AS (SELECT 1) SELECT * FROM "x"', true], ['VALUES (1)', true],
            ['INSERT INTO "u" ("returning", "a") VALUES (\'r\', 1)', false], ['INSERT INTO "u" ("a") VALUES (2) RETURNING "id"', true],
            ['WITH "x" AS (SELECT 3 AS "v") INSERT INTO "u" ("a") SELECT "v" FROM "x"', false], ['UPDATE "u" SET "returning" = \'s\' WHERE "id" = 1', false],
            ['DELETE FROM "u" WHERE "id" = 99', false], ['DELETE FROM "u" WHERE "id" = 98 RETURNING *', true], ['REPLACE INTO "u" ("id", "a") VALUES (1, 7)', false],
            ['PRAGMA table_info("u")', true], ['PRAGMA foreign_key_list("u")', true], ['PRAGMA journal_mode', true], ['PRAGMA user_version', true],
            ['CREATE TABLE "v" ("a")', false], ['CREATE INDEX "i" ON "u" ("a")', false], ['ALTER TABLE "u" ADD COLUMN "b" varchar', false],
            ['EXPLAIN SELECT 1', true]
        ]
        for (const [sql, rows] of statements) {
            //A statement which does not parse is not a statement of the list: the parenthesis is refused by SQLite
            if (sql === '(SELECT 1)') {
                assert.throws((): unknown => database.prepare(sql))
                continue
            }
            assert.strictEqual(returnsRowsByProgram(database, sql), rows, sql)
            if (COLUMNS) assert.strictEqual(database.prepare(sql).columns().length > 0, rows, `${sql} (columns)`)
        }
        database.close()
    })

    it('reads every statement of the ORM by its program as node:sqlite reads it by its columns', {skip: !COLUMNS && 'node:sqlite gives no columns() (before Node.js 22.16)'}, async (): Promise<void> => inDirectory(async (directory: string): Promise<void> => {
        //Each statement the driver prepares, read both ways
        const differences: { sql: string, columns: boolean, program: boolean }[] = []
        let count: number = 0
        const prepareDatabase = (db: any): void => {
            const prepare = db.prepare.bind(db)
            db.prepare = (sql: string): unknown => {
                count++
                const columns: boolean = db.database.prepare(sql).columns().length > 0
                const program: boolean = returnsRowsByProgram(db.database, sql)
                if (columns !== program) differences.push({sql: sql, columns: columns, program: program})
                return prepare(sql)
            }
        }
        assert.deepStrictEqual(await scenario('sqlite', path.join(directory, 'gate.sqlite'), {prepareDatabase: prepareDatabase}), EXPECTED)
        assert.ok(count > 30, `${count} statements`)
        //Read as rows, the statements returning none: their results are empty either way. None writes
        for (const difference of differences) {
            assert.strictEqual(difference.columns, false, difference.sql)
            assert.doesNotMatch(difference.sql, /^\s*(INSERT|UPDATE|DELETE|REPLACE|WITH)\b/i, difference.sql)
        }
    }))
})
