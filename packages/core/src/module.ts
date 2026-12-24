// ============================================================
// Application Module — business unit definition
// ============================================================

import type { AnyElysia } from 'elysia'
import type { ProviderDef } from './provider.js'

/**
 * An Application Module is a self-contained business unit that bundles:
 * - Providers (services registered in DI)
 * - Routes (Elysia plugin)
 * - Lifecycle hooks (init/close)
 * - Dependencies on other modules (imports)
 *
 * This is NOT an InferDI Module. It is an application-level abstraction
 * translated into InferDI registrations + Elysia plugins during app init.
 */
export interface AppModule {
  /** Unique module name */
  name: string

  /** Modules this module depends on (loaded first) */
  imports?: AppModule[]

  /** Service providers to register in the DI container */
  providers?: ProviderDef[]

  /**
   * Returns an Elysia instance (plugin) with this module's routes.
   * Called during app initialization after all providers are registered.
   */
  routes?: () => AnyElysia

  /** Called after all providers are registered, before server starts */
  onInit?: () => void | Promise<void>

  /** Called during app shutdown, before root container disposal */
  onClose?: () => void | Promise<void>
}

/**
 * Define an application module. Pure data descriptor — no side effects.
 */
export function defineModule(def: AppModule): AppModule {
  return def
}

// ─── Topological Sort ────────────────────────────────────────

/**
 * Sort modules in dependency order (imports first).
 * Detects circular dependencies and duplicate modules.
 */
export function sortModules(modules: AppModule[]): AppModule[] {
  const seen = new Map<string, AppModule>()
  const sorted: AppModule[] = []
  const visiting = new Set<string>()

  function visit(mod: AppModule, path: string[]): void {
    if (seen.has(mod.name)) {
      // Duplicate module — skip silently. The first occurrence wins.
      // This is intentional for diamond dependency patterns.
      return
    }
    if (visiting.has(mod.name)) {
      const cycle = [...path, mod.name].join(' → ')
      throw new Error(`Circular module dependency detected: ${cycle}`)
    }

    visiting.add(mod.name)

    for (const dep of mod.imports ?? []) {
      visit(dep, [...path, mod.name])
    }

    visiting.delete(mod.name)
    seen.set(mod.name, mod)
    sorted.push(mod)
  }

  for (const mod of modules) {
    visit(mod, [])
  }

  return sorted
}
