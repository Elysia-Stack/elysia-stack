// ============================================================
// @elysia-stack/auth — Auth Module powered by Better Auth
// ============================================================

import { betterAuth, type BetterAuthOptions, type Auth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { Elysia, type AnyElysia } from 'elysia'
import { defineModule, defineProvider } from '@elysia-stack/core'
import type { AppModule } from '@elysia-stack/core'

// ─── Types ──────────────────────────────────────────────────

/**
 * Better Auth instance type.
 * Re-exported for consumer convenience.
 */
export type AuthInstance = Auth

/**
 * Logger-like interface for auth events.
 * Compatible with @elysia-stack/logger's Logger type.
 */
export interface AuthLogger {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
  debug: (message: string) => void
}

/**
 * Configuration for the Auth module.
 */
export interface AuthModuleConfig {
  /**
   * Better Auth native options.
   * Passed directly to betterAuth() without modification.
   * See: https://better-auth.com/docs
   *
   * Note: `options.database` must be provided if autoMigrate is enabled.
   * The caller is responsible for managing the database lifecycle
   * (opening and closing the connection).
   */
  options: BetterAuthOptions

  /**
   * Auto-run migrations on module init.
   * Uses public API: better-auth/db/migration
   * Requires options.database to be set.
   * @default true
   */
  autoMigrate?: boolean

  /**
   * Logger-like interface for auth events.
   * Optional — auth works without it.
   */
  logger?: AuthLogger
}

// ─── Provider Keys ──────────────────────────────────────────

export const AUTH_CONFIG_KEY = 'auth.config'
export const AUTH_INSTANCE_KEY = 'auth.instance'

// ─── Auth Plugin Factory ────────────────────────────────────

/**
 * Creates an Elysia plugin with the auth macro bound to a specific
 * BetterAuth instance. Each application gets its own plugin — no
 * global mutable state.
 *
 * Usage in business modules:
 * ```typescript
 * import { createAuthPlugin } from '@elysia-stack/auth'
 *
 * // In routes():
 * new Elysia()
 *   .use(createAuthPlugin(authInstance))
 *   .get('/protected', { auth: true }, ({ user }) => ...)
 * ```
 */
export function createAuthPlugin(auth: Pick<Auth, 'api'>): AnyElysia {
  return new Elysia({ name: 'elysia-stack-auth' })
    .macro({
      auth: {
        async derive({ status, request: { headers } }) {
          const session = await auth.api.getSession({ headers })
          if (!session) return status(401)
          return { user: session.user, session: session.session }
        },
      },
    }) as unknown as AnyElysia
}

// ─── Module Factory ─────────────────────────────────────────

/**
 * Creates an AuthModule that provides:
 * - BetterAuth instance (singleton provider via AUTH_INSTANCE_KEY)
 * - Auth configuration (singleton provider via AUTH_CONFIG_KEY)
 * - Elysia routes via .mount(auth.handler)
 * - Auth guard macro via createAuthPlugin()
 * - Automatic database migration (optional)
 *
 * Database lifecycle: The caller owns the database connection.
 * AuthModule does NOT close the database on shutdown.
 *
 * @param config - Auth module configuration
 * @returns An AppModule ready to be registered with defineApp
 *
 * @example
 * ```typescript
 * import { createAuthModule } from '@elysia-stack/auth'
 * import { Database } from 'bun:sqlite'
 *
 * const db = new Database('./auth.db')
 *
 * const AuthModule = createAuthModule({
 *   options: {
 *     secret: process.env.AUTH_SECRET!,
 *     database: db,
 *     emailAndPassword: { enabled: true },
 *   },
 * })
 *
 * // Caller is responsible for db.close() if needed
 * ```
 */
export function createAuthModule(config: AuthModuleConfig): AppModule {
  // Create BetterAuth instance eagerly so it's available for routes().
  // betterAuth() is synchronous and doesn't start any servers.
  const authInstance = betterAuth(config.options)

  return defineModule({
    name: 'auth',

    providers: [
      defineProvider({
        key: AUTH_CONFIG_KEY,
        useValue: config,
      }),
      defineProvider({
        key: AUTH_INSTANCE_KEY,
        useValue: authInstance,
      }),
    ],

    routes: () => {
      const app = new Elysia({ name: 'auth-routes' })
        .mount(authInstance.handler)

      return app as unknown as AnyElysia
    },

    onInit: async () => {
      const logger = config.logger

      // Run migrations
      if (config.autoMigrate !== false && config.options.database) {
        logger?.debug('[Auth] Checking database migrations...')

        const migration = await getMigrations(config.options)

        // Check for unsafe changes — refuse to proceed
        if (migration.unsafeChanges.length > 0) {
          const details = migration.unsafeChanges.join('\n  - ')
          throw new Error(
            `[ElysiaStack/Auth] Unsafe migration changes detected:\n  - ${details}\n` +
            'Resolve these issues before starting the application.'
          )
        }

        // Check for schema problems
        if (migration.schemaProblems.length > 0) {
          const details = migration.schemaProblems.join('\n  - ')
          logger?.warn(`[Auth] Schema problems detected:\n  - ${details}`)
        }

        const totalChanges =
          migration.toBeCreated.length +
          migration.toBeAdded.length +
          migration.toBeAddedIndexes.length

        if (totalChanges > 0) {
          logger?.info(
            `[Auth] Running migrations: ${migration.toBeCreated.length} tables, ` +
            `${migration.toBeAdded.length} fields, ${migration.toBeAddedIndexes.length} indexes`
          )
          await migration.runMigrations()
          logger?.info('[Auth] Migrations completed')
        } else {
          logger?.debug('[Auth] Database schema is up to date')
        }
      }

      logger?.info('[Auth] Better Auth initialized')
    },

    onClose: async () => {
      const logger = config.logger
      logger?.info('[Auth] Auth module shut down')
    },
  })
}
