// ============================================================
// Application — lifecycle management, assembly, and shutdown
// ============================================================

import { Elysia, type AnyElysia } from 'elysia'
import { Container, type Lifetime } from '@inferdi/inferdi'
import { inferdiElysia, type InferdiRoot } from '@inferdi/elysia2'
import type { AppModule } from './module.js'
import { sortModules } from './module.js'
import type { ProviderDef } from './provider.js'
import { loadConfig, type AppConfig, type ConfigLoadOptions, type DefaultScopeInputs } from './config.js'

// ─── State Machine ───────────────────────────────────────────

export enum AppState {
  Created = 'created',
  Initializing = 'initializing',
  Ready = 'ready',
  Stopping = 'stopping',
  Stopped = 'stopped',
  Failed = 'failed',
}

// ─── Application Options ────────────────────────────────────

export interface AppOptions {
  modules?: AppModule[]
  config?: Partial<AppConfig>
  configKey?: string
  /** Configuration load options (config dir, environment, schema) */
  configOptions?: Omit<ConfigLoadOptions, 'overrides'>
}

// ─── Typed Container Interface ──────────────────────────────

/**
 * The container interface exposed to application code.
 * Uses InferDI's structural InferdiRoot for adapter compatibility,
 * plus get/getAsync/dispose for direct access.
 */
export interface AppContainer extends InferdiRoot {
  get(key: string): unknown
  getAsync(key: string): Promise<unknown>
  dispose(): Promise<void>
  readonly disposed: boolean
}

// ─── Application Handle ─────────────────────────────────────

export interface AppHandle {
  readonly state: AppState
  readonly elysia: AnyElysia
  readonly container: AppContainer
  listen(port?: number): Promise<void>
  close(): Promise<void>
}

// ─── defineApp ───────────────────────────────────────────────

export function defineApp(options: AppOptions = {}): AppHandle {
  let state = AppState.Created
  let elysiaApp: AnyElysia | undefined
  let rootContainer: AppContainer | undefined
  let sortedModules: AppModule[] = []
  let initPromise: Promise<void> | null = null
  let closePromise: Promise<void> | null = null

  const configKey = options.configKey ?? 'app.config'

  async function initialize(): Promise<void> {
    if (state !== AppState.Created && state !== AppState.Failed) {
      throw new Error(`Cannot initialize: app is in state '${state}'`)
    }

    state = AppState.Initializing

    const initializedModules: AppModule[] = []

    try {
      // 1. Load config (async to support config file imports)
      const configResult = await loadConfig({
        ...options.configOptions,
        overrides: options.config,
      })
      const config = configResult.config

      // 2. Sort modules
      sortedModules = sortModules(options.modules ?? [])

      // 3. Build root container
      //
      // InferDI's type system tracks registrations via chained .use() calls.
      // Since providers come from runtime data (module definitions), we build
      // the container inside a single .use() callback where the dynamic
      // registrations happen. The callback receives a ModuleContainer with
      // full access to register methods.
      //
      // Type safety is maintained at two levels:
      // - Module definition time: providers are validated structurally
      // - Handler time: di.scope.get()/getAsync() enforce key existence
      const base = new Container().declareScopeInputs<DefaultScopeInputs>()
      const root = base.use((c) => {
        // Register config and all module providers.
        // The accumulator uses unknown because each register* call returns
        // a different Container type (the graph grows). Inside .use(), this
        // is safe: InferDI validates registrations at runtime in dev mode.
        let current: unknown = c

        // Register config
        current = registerProvider(current, { key: configKey, useValue: config })

        // Register all module providers
        for (const mod of sortedModules) {
          for (const provider of mod.providers ?? []) {
            current = registerProvider(current, provider)
          }
        }

        return current as typeof c
      })

      rootContainer = root as unknown as AppContainer

      // 4. Create Elysia app with InferDI plugin
      // After .use(inferdiElysia()), Elysia's type includes DI context decorations
      // that don't match the base Elysia type. Cast through unknown is safe:
      // the runtime object is a valid Elysia instance with all methods intact.
      elysiaApp = new Elysia({ name: 'elysia-stack-app' })
        .use(
          inferdiElysia({
            container: root,
            createScope: (parent, ctx) => {
              return parent.createScope({
                request: {
                  requestId: crypto.randomUUID(),
                },
              })
            },
          }),
        ) as unknown as AnyElysia

      // 5. Install module routes
      for (const mod of sortedModules) {
        if (mod.routes) {
          elysiaApp.use(mod.routes())
        }
      }

      // 6. Run module init hooks
      for (const mod of sortedModules) {
        if (mod.onInit) {
          await mod.onInit()
        }
        initializedModules.push(mod)
      }
    } catch (error) {
      state = AppState.Failed

      // Rollback: call onClose for modules that successfully initialized,
      // in reverse order (dependents first, then dependencies).
      for (const mod of [...initializedModules].reverse()) {
        if (mod.onClose) {
          try { await mod.onClose() } catch (err) {
            console.error(`[ElysiaStack] Module '${mod.name}' onClose during rollback failed:`, err)
          }
        }
      }

      if (rootContainer) {
        try { await rootContainer.dispose() } catch { /* best effort */ }
        rootContainer = undefined
      }
      elysiaApp = undefined
      throw error
    }
  }

  async function listen(port?: number): Promise<void> {
    if (state === AppState.Ready) {
      throw new Error('Application is already running')
    }

    // Prevent concurrent initialization: if already initializing, wait for it
    if (initPromise) {
      await initPromise
      return
    }

    // Block listen during close
    if (state === AppState.Stopping || state === AppState.Stopped) {
      throw new Error(`Cannot listen: app is in state '${state}'`)
    }

    initPromise = initialize()
    try {
      await initPromise
    } finally {
      initPromise = null
    }

    const config = rootContainer!.get(configKey) as AppConfig
    const actualPort = port ?? config.server?.port ?? 3000
    const host = config.server?.host ?? '0.0.0.0'

    // Wrap Elysia listen callback in a Promise so that listen() does not
    // resolve until state is actually Ready. The Elysia Bun adapter fires
    // the callback asynchronously (via .then()), so without this wrapper
    // callers would see state === Initializing after await app.listen().
    await new Promise<void>((resolve, reject) => {
      try {
        elysiaApp!.listen(actualPort, () => {
          // Guard: if close() was called during the async gap between
          // listen() invocation and this callback, do NOT overwrite
          // Stopping/Stopped with Ready.
          if (state === AppState.Stopping || state === AppState.Stopped) {
            resolve()
            return
          }
          state = AppState.Ready
          console.log(`[ElysiaStack] Server running at http://${host}:${actualPort}`)
          resolve()
        })
      } catch (err) {
        reject(err)
      }
    })
  }

  async function close(): Promise<void> {
    if (state === AppState.Stopped) return
    if (state === AppState.Stopping) {
      // Already closing — wait for the in-flight close to finish
      if (closePromise) await closePromise
      return
    }

    // Set Stopping immediately to block any concurrent listen/close
    state = AppState.Stopping

    closePromise = doClose()
    try {
      await closePromise
    } finally {
      closePromise = null
    }
  }

  async function doClose(): Promise<void> {
    for (const mod of [...sortedModules].reverse()) {
      if (mod.onClose) {
        try { await mod.onClose() } catch (err) {
          console.error(`[ElysiaStack] Module '${mod.name}' onClose failed:`, err)
        }
      }
    }

    if (elysiaApp) {
      try { await elysiaApp.stop() } catch (err) {
        console.error('[ElysiaStack] Elysia stop failed:', err)
      }
    }

    if (rootContainer) {
      try { await rootContainer.dispose() } catch (err) {
        console.error('[ElysiaStack] Container dispose failed:', err)
      }
    }

    state = AppState.Stopped
  }

  return {
    get state() { return state },
    get elysia() {
      if (!elysiaApp) throw new Error(`Elysia not available in state '${state}'`)
      return elysiaApp
    },
    get container() {
      if (!rootContainer) throw new Error(`Container not available in state '${state}'`)
      return rootContainer
    },
    listen,
    close,
  }
}

// ─── Provider Registration ──────────────────────────────────

/**
 * Minimal interface for InferDI's registration methods.
 * Mirrors ModuleContainer's Pick<Container, 'register*' | 'use'> without
 * depending on InferDI's internal generics. All method signatures use
 * unknown instead of any — type safety is enforced at module definition
 * time and handler resolution time, not at the dynamic registration site.
 */
interface RegistrationMethods {
  registerValue(key: string, value: unknown): unknown
  registerFactory(key: string, factory: (resolver: unknown) => unknown, deps?: readonly string[], lifetime?: Lifetime): unknown
  registerAsyncFactory(key: string, factory: (...args: unknown[]) => Promise<unknown>, deps: readonly string[], lifetime?: Lifetime): unknown
  registerClass(key: string, ctor: new (...args: unknown[]) => unknown, deps: readonly string[], lifetime?: Lifetime): unknown
}

/**
 * Registers a provider on an InferDI container/module-container.
 *
 * This function operates inside a .use() callback where the container
 * has full registration access. The cast to RegistrationMethods is safe
 * because ModuleContainer always exposes these methods (it's a Pick<>
 * from Container). Runtime behavior is verified by tests.
 */
function registerProvider(c: unknown, provider: ProviderDef): unknown {
  const { key, scope = 'singleton', deps } = provider
  const container = c as RegistrationMethods

  if (provider.useValue !== undefined) {
    return container.registerValue(key, provider.useValue)
  } else if (provider.useAsyncFactory) {
    return container.registerAsyncFactory(key, provider.useAsyncFactory, deps ?? [], scope)
  } else if (provider.useFactory) {
    // registerFactory receives a resolver object (not positional args).
    // When deps are provided, the resolver is narrowed to only those keys.
    return deps
      ? container.registerFactory(key, provider.useFactory, deps, scope)
      : container.registerFactory(key, provider.useFactory, undefined, scope)
  } else if (provider.useClass) {
    return container.registerClass(key, provider.useClass, deps ?? [], scope)
  } else {
    throw new Error(`Provider '${key}' has no useValue, useFactory, useAsyncFactory, or useClass`)
  }
}
