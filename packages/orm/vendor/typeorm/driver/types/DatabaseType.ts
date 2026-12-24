/**
 * Database type.
 */
export type DatabaseType =
    | "aurora-mysql"
    | "aurora-postgres"
    | "better-sqlite3"
    | "capacitor"
    | "cockroachdb"
    | "cordova"
    | "expo"
    | "mariadb"
    | "mongodb"
    | "mongo-embedded" // lakutata: an embedded MongoDB
    | "mssql"
    | "mysql"
    | "nativescript"
    | "oracle"
    | "postgres"
    | "react-native"
    | "sap"
    | "spanner"
    | "sqlite" // lakutata: the SQLite built into the runtime
    | "sqljs"
