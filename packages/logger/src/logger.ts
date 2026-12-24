// ============================================================
// @elysia-stack/logger — Logger Module powered by @visulima/pail
// ============================================================

import { createPail, type Pail } from '@visulima/pail'
import { pailPlugin, useLogger as pailUseLogger } from '@visulima/pail/middleware/elysia'
import { defineModule, defineProvider } from '@elysia-stack/core'
import type { AppModule } from '@elysia-stack/core'

// ─── Types ──────────────────────────────────────────────────

/**
 * Logger instance type re-exported from Pail.
 */
export type Logger = Pail

/**
 * Configuration for the Logger module.
 */
export interface LoggerConfig {
  /** Log level. Defaults to 'info' in production, 'debug' otherwise */
  level?: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'silent'

  /** Scope prefix for all logs. Defaults to ['app'] */
  scope?: string[]

  /** Routes to exclude from request logging (glob patterns) */
  excludeRoutes?: string[]

  /** Routes to include in request logging (glob patterns) */
  includeRoutes?: string[]
}

// ─── Provider Keys ──────────────────────────────────────────

export const LOGGER_KEY = 'logger.instance'

// ─── Internal Helper ────────────────────────────────────────

function resolveLevel(config: LoggerConfig): string {
  return config.level ?? (process.env.NODE_ENV === 'production' ? 'info' : 'debug')
}

function createLoggerInstance(config: LoggerConfig): Pail {
  return createPail({
    logLevel: resolveLevel(config),
    scope: config.scope ?? ['app'],
    stderr: process.stderr,
    stdout: process.stdout,
  })
}

// ─── Module Factory ─────────────────────────────────────────

/**
 * Creates a LoggerModule that provides:
 * - Application-level logger (singleton provider via LOGGER_KEY)
 * - Request-scoped logging via Elysia middleware (pailPlugin)
 * - useLogger() for accessing logger from anywhere in async call stack
 *
 * @param config - Logger configuration
 * @returns An AppModule ready to be registered with defineApp
 *
 * @example
 * ```typescript
 * import { createLoggerModule } from '@elysia-stack/logger'
 *
 * const LoggerModule = createLoggerModule({
 *   level: 'debug',
 *   scope: ['my-app'],
 * })
 * ```
 */
export function createLoggerModule(config: LoggerConfig = {}): AppModule {
  const rootLogger = createLoggerInstance(config)

  return defineModule({
    name: 'logger',

    providers: [
      defineProvider({
        key: LOGGER_KEY,
        useValue: rootLogger,
      }),
    ],

    routes: () => {
      // Import Elysia dynamically to avoid hard dependency at module level
      const { Elysia } = require('elysia') as typeof import('elysia')
      const app = new Elysia()

      // Type cast: Pail's ServerType and BrowserType union doesn't match
      // pailPlugin's expected PailLike at compile time, but runtime behavior
      // is correct on Bun (server environment).
      const pluginOptions = {
        pail: rootLogger as unknown as Parameters<typeof pailPlugin>[1]['pail'],
        exclude: config.excludeRoutes,
        include: config.includeRoutes,
      }
      pailPlugin(app as unknown as Parameters<typeof pailPlugin>[0], pluginOptions)

      return app
    },

    onInit: () => {
      rootLogger.info(`Logger initialized (level=${resolveLevel(config)})`)
    },

    onClose: () => {
      rootLogger.info('Logger shutting down')
    },
  })
}

// ─── Re-exports ─────────────────────────────────────────────

/**
 * Access the current request-scoped logger from anywhere in the async call stack.
 * Only works within a request context (after LoggerModule is installed).
 *
 * Re-exported from @visulima/pail/middleware/elysia for convenience.
 */
export const useLogger = pailUseLogger
