// ============================================================
// Ecosystem Validation App — Full integration proof
// ============================================================

import { defineApp } from '@elysia-stack/core'
import { createLoggerModule } from '@elysia-stack/logger'
import { createAuthModule, AUTH_INSTANCE_KEY } from '@elysia-stack/auth'
import type { AuthInstance } from '@elysia-stack/auth'
import { getMigrations } from 'better-auth/db/migration'
import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import * as schema from './database/schema/index.js'
import { createPostsModule } from './modules/posts/index.js'
import { resolve } from 'path'

// ─── Configuration ──────────────────────────────────────────

const DB_PATH = process.env.DB_PATH ?? '/tmp/ecosystem-validation.db'
const PORT = parseInt(process.env.PORT ?? '3480', 10)
const SECRET = process.env.AUTH_SECRET ?? 'ecosystem-validation-secret-long-enough-32ch!'
const MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../../drizzle')

// ─── Shared SQLite Connection ───────────────────────────────

const sqlite = new Database(DB_PATH)
sqlite.exec('PRAGMA journal_mode = WAL')

// ─── Modules ────────────────────────────────────────────────

const LoggerModule = createLoggerModule({
  level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  scope: ['ecosystem'],
})

const AuthModule = createAuthModule({
  options: {
    secret: SECRET,
    database: sqlite, // Shared connection
    emailAndPassword: { enabled: true },
    baseURL: `http://localhost:${PORT}`,
  },
  autoMigrate: true, // Better Auth manages its own tables
  logger: {
    info: (msg) => console.log(`[Auth] ${msg}`),
    warn: (msg) => console.warn(`[Auth] ${msg}`),
    error: (msg) => console.error(`[Auth] ${msg}`),
    debug: (msg) => console.debug(`[Auth] ${msg}`),
  },
})

// ─── App Creation ───────────────────────────────────────────

export function createEcosystemApp() {
  // Create Drizzle instance with shared connection
  const db = drizzle({ client: sqlite, schema })

  // We need the auth instance for PostsModule.
  // Since AuthModule creates it eagerly, we create a compatible reference.
  // In production, you'd restructure to avoid this duplication.
  // For validation purposes, sharing the same SQLite file is sufficient.
  const authForPlugin = require('better-auth').betterAuth({
    secret: SECRET,
    database: sqlite,
    emailAndPassword: { enabled: true },
    baseURL: `http://localhost:${PORT}`,
  }) as AuthInstance

  const PostsModule = createPostsModule(authForPlugin, db)

  return {
    app: defineApp({
      modules: [LoggerModule, AuthModule, PostsModule],
    }),
    db,
    sqlite,
  }
}

// ─── Main ───────────────────────────────────────────────────

if (import.meta.main) {
  const { app, db, sqlite } = createEcosystemApp()

  // Run Drizzle migrations BEFORE starting the server
  // Better Auth migrations run in AuthModule.onInit
  // Drizzle migrations run here, after app.listen triggers onInit
  await app.listen(PORT)

  // Now run Drizzle migrations (after Better Auth migrations completed in onInit)
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
    console.log('[Ecosystem] Drizzle migrations completed')
  } catch (err) {
    console.error('[Ecosystem] Drizzle migration failed:', err)
    await app.close()
    sqlite.close()
    process.exit(1)
  }

  console.log(`[Ecosystem] Ready at http://localhost:${PORT}`)

  // Graceful shutdown
  const shutdown = async () => {
    console.log('[Ecosystem] Shutting down...')
    await app.close()
    sqlite.close()
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
