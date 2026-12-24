// ============================================================
// @elysia-stack/database — DataStore abstraction + Provider
// ============================================================

import { defineModule, defineProvider } from '@elysia-stack/core'
import type { AppModule, ProviderDef } from '@elysia-stack/core'

// ─── DataStore Interface ────────────────────────────────────

/**
 * Generic key-value store interface for CRUD operations.
 * Implementations can be backed by in-memory Map, Bun.sql, or any database.
 */
export interface DataStore {
  get<T>(collection: string, id: string): T | undefined
  getAll<T>(collection: string): T[]
  set<T>(collection: string, id: string, value: T): void
  delete(collection: string, id: string): boolean
  clear(): void
}

// ─── Provider Key ───────────────────────────────────────────

export const DATA_STORE_KEY = 'database.store'

// ─── In-Memory Implementation ───────────────────────────────

/**
 * Creates an in-memory DataStore backed by nested Maps.
 * Suitable for development, testing, and prototyping.
 */
export function createMemoryStore(): DataStore {
  const data = new Map<string, Map<string, unknown>>()

  return {
    get<T>(collection: string, id: string): T | undefined {
      return data.get(collection)?.get(id) as T | undefined
    },

    getAll<T>(collection: string): T[] {
      const col = data.get(collection)
      if (!col) return []
      return Array.from(col.values()) as T[]
    },

    set<T>(collection: string, id: string, value: T): void {
      let col = data.get(collection)
      if (!col) {
        col = new Map()
        data.set(collection, col)
      }
      col.set(id, value)
    },

    delete(collection: string, id: string): boolean {
      const col = data.get(collection)
      if (!col) return false
      return col.delete(id)
    },

    clear(): void {
      data.clear()
    },
  }
}

// ─── Database Config ────────────────────────────────────────

export interface DatabaseConfig {
  /** Storage backend. Defaults to 'memory' */
  driver?: 'memory'
  /** Optional seed data to populate on init */
  seed?: Record<string, Record<string, unknown>>
}

// ─── Module Factory ─────────────────────────────────────────

/**
 * Creates a DatabaseModule with the specified configuration.
 *
 * @param config - Database configuration options
 * @returns An AppModule that provides a DataStore singleton
 *
 * @example
 * ```typescript
 * import { createDatabaseModule } from '@elysia-stack/database'
 *
 * const DatabaseModule = createDatabaseModule({
 *   driver: 'memory',
 *   seed: {
 *     users: {
 *       '1': { id: '1', name: 'Alice', email: 'alice@example.com' },
 *     },
 *   },
 * })
 * ```
 */
export function createDatabaseModule(config: DatabaseConfig = {}): AppModule {
  const provider: ProviderDef = {
    key: DATA_STORE_KEY,
    useAsyncFactory: async () => {
      const store = config.driver === 'memory' || !config.driver
        ? createMemoryStore()
        : createMemoryStore() // Future: add more drivers here

      // Apply seed data
      if (config.seed) {
        for (const [collection, items] of Object.entries(config.seed)) {
          for (const [id, value] of Object.entries(items)) {
            store.set(collection, id, value)
          }
        }
      }

      return store
    },
    deps: [],
    scope: 'singleton',
  }

  return defineModule({
    name: 'database',
    providers: [defineProvider(provider)],
    onInit: () => {
      console.log(`[Database] Initialized (${config.driver ?? 'memory'})`)
    },
    onClose: () => {
      console.log('[Database] Closing')
    },
  })
}
