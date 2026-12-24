// ============================================================
// Database Infrastructure — Shared SQLite + Drizzle setup
// ============================================================

import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import * as schema from './schema/index.js'

/**
 * Creates a shared SQLite connection and Drizzle instance.
 * The caller owns the Database lifecycle.
 */
export function createDatabase(dbPath: string) {
  const sqlite = new Database(dbPath)
  // Enable WAL mode for better concurrent read performance
  sqlite.exec('PRAGMA journal_mode = WAL')

  const db = drizzle({ client: sqlite, schema })

  return { sqlite, db }
}

/**
 * Runs Drizzle migrations using the generated migration files.
 * Must be called before using the database for queries.
 */
export async function runDrizzleMigrations(
  db: ReturnType<typeof drizzle>,
  migrationsFolder: string,
) {
  await migrate(db, { migrationsFolder })
}

export type DrizzleDb = ReturnType<typeof drizzle<typeof schema>>
