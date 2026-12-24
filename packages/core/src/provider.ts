// ============================================================
// Provider Definition — thin wrapper over InferDI registrations
// ============================================================

import type { Lifetime } from '@inferdi/inferdi'

/**
 * Bivariant function types for provider factories.
 * Uses the interface method shorthand to achieve bivariance, allowing module
 * authors to write factories with concrete parameter types (e.g.,
 * `(config: AppConfig) => Service`) without casting or `any`.
 *
 * Type safety is enforced by:
 * - InferDI at registration time (dev mode validates deps)
 * - di.scope.get()/getAsync() at handler resolution time
 */
interface BivariantFactory {
  (...args: unknown[]): unknown
}

interface BivariantAsyncFactory {
  (...args: unknown[]): Promise<unknown>
}

interface BivariantClass {
  new (...args: unknown[]): unknown
}

/**
 * A provider definition describes how to register a service in the DI container.
 * This is a declarative description translated into InferDI API calls during
 * application initialization.
 *
 * Only ONE of useValue, useFactory, useAsyncFactory, or useClass should be set.
 */
export interface ProviderDef {
  /** The key used to register and resolve this service */
  key: string

  /** Service lifetime. Defaults to 'singleton' */
  scope?: Lifetime

  /** Register a pre-created value (registerValue) */
  useValue?: unknown

  /**
   * Synchronous factory function (registerFactory).
   * Receives a resolver object with .get()/.getAsync() — NOT resolved values.
   * When deps are specified, the resolver is narrowed to only those keys.
   */
  useFactory?: BivariantFactory

  /**
   * Async factory function (registerAsyncFactory).
   * Receives resolved dependency values as positional arguments.
   */
  useAsyncFactory?: BivariantAsyncFactory

  /** Class constructor (registerClass) */
  useClass?: BivariantClass

  /** Dependency keys — positional args for factory/class constructors */
  deps?: readonly string[]
}

/**
 * Define a provider. Pure data descriptor — no side effects.
 * The actual registration happens during Application initialization.
 *
 * Validates that exactly one of useValue, useFactory, useAsyncFactory,
 * or useClass is set. Throws if zero or more than one are provided.
 */
export function defineProvider(def: ProviderDef): ProviderDef {
  const sources = [
    def.useValue !== undefined,
    def.useFactory !== undefined,
    def.useAsyncFactory !== undefined,
    def.useClass !== undefined,
  ].filter(Boolean).length

  if (sources === 0) {
    throw new Error(`Provider '${def.key}' must have exactly one of: useValue, useFactory, useAsyncFactory, useClass`)
  }
  if (sources > 1) {
    throw new Error(`Provider '${def.key}' must have exactly one of: useValue, useFactory, useAsyncFactory, useClass (found ${sources})`)
  }

  return def
}
