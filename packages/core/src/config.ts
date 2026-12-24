// ============================================================
// Configuration — file-based config with TypeBox validation
// ============================================================

import { t } from 'elysia'
import type { TSchema } from 'typebox'

// ─── Types ──────────────────────────────────────────────────

/**
 * Default request scope inputs that every Elysia-Stack app provides.
 */
export interface DefaultScopeInputs {
  request: {
    requestId: string
  }
}

/**
 * Built-in server configuration. All fields are optional and have defaults.
 */
export interface ServerConfig {
  port?: number
  host?: string
}

/**
 * Base application configuration shape.
 * Modules extend this via declaration merging or by adding keys.
 */
export interface AppConfig {
  server?: ServerConfig
  [key: string]: unknown
}

/**
 * Options for the configuration loader.
 */
export interface ConfigLoadOptions {
  /** Override values (highest priority after env vars) */
  overrides?: Partial<AppConfig>

  /** Path to the config directory. Defaults to './config' */
  configDir?: string

  /** Explicit environment name. Defaults to process.env.NODE_ENV || 'development' */
  environment?: string

  /** TypeBox schema for validation. If provided, the merged config is validated. */
  schema?: TSchema
}

/**
 * Result of loading configuration, including metadata.
 */
export interface ConfigResult<T extends AppConfig = AppConfig> {
  /** The frozen, validated configuration object */
  config: Readonly<T>

  /** The resolved environment name */
  environment: string

  /** List of config sources that were loaded (for debugging) */
  sources: string[]
}

// ─── Core Loader ────────────────────────────────────────────

/**
 * Load configuration from multiple sources with clear priority:
 *
 * 1. Built-in defaults (lowest)
 * 2. config/default.ts
 * 3. config/{environment}.ts
 * 4. Environment variable overrides (SERVER_PORT, SERVER_HOST)
 * 5. AppOptions.config overrides (highest)
 *
 * @param options - Configuration load options
 * @returns Frozen configuration object with metadata
 */
export async function loadConfig(
  options: ConfigLoadOptions = {},
): Promise<ConfigResult> {
  const environment = options.environment ?? process.env.NODE_ENV ?? 'development'
  // Resolve configDir to absolute path so dynamic import works regardless
  // of which package's code calls loadConfig.
  const rawConfigDir = options.configDir ?? './config'
  const configDir = rawConfigDir.startsWith('/') || rawConfigDir.startsWith('file://')
    ? rawConfigDir
    : `${process.cwd()}/${rawConfigDir}`
  const sources: string[] = ['builtin-defaults']

  // 1. Built-in defaults
  let merged: Record<string, unknown> = {
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
  }

  // 2. config/default.ts
  const defaultConfig = await tryImportConfig(`${configDir}/default`)
  if (defaultConfig) {
    merged = deepMerge(merged, defaultConfig)
    sources.push(`${configDir}/default`)
  }

  // 3. config/{environment}.ts
  const envConfig = await tryImportConfig(`${configDir}/${environment}`)
  if (envConfig) {
    merged = deepMerge(merged, envConfig)
    sources.push(`${configDir}/${environment}`)
  }

  // 4. Environment variable overrides
  const envOverrides = extractEnvOverrides()
  if (Object.keys(envOverrides).length > 0) {
    merged = deepMerge(merged, envOverrides)
    sources.push('env-vars')
  }

  // 5. Programmatic overrides
  if (options.overrides) {
    merged = deepMerge(merged, options.overrides as Record<string, unknown>)
    sources.push('overrides')
  }

  // 6. Validate against schema if provided
  if (options.schema) {
    const errors = validateConfig(merged, options.schema)
    if (errors.length > 0) {
      throw new ConfigValidationError(errors)
    }
  }

  return {
    config: Object.freeze(merged) as Readonly<AppConfig>,
    environment,
    sources,
  }
}

// ─── Synchronous Fallback ───────────────────────────────────

/**
 * Synchronous config loader for backward compatibility.
 * Only loads built-in defaults + env vars + overrides.
 * Does NOT load config files (use async loadConfig for that).
 *
 * @deprecated Use async `loadConfig()` instead for full config file support.
 */
export function loadConfigSync(overrides?: Partial<AppConfig>): AppConfig {
  const defaults: AppConfig = {
    server: {
      port: parseInt(process.env.PORT ?? '3000', 10),
      host: process.env.HOST ?? '0.0.0.0',
    },
  }

  return deepMerge(defaults, overrides ?? {}) as AppConfig
}

// ─── Deep Merge ─────────────────────────────────────────────

export function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...target }
  for (const key of Object.keys(source)) {
    const sv = source[key]
    const tv = result[key]
    if (
      sv !== undefined &&
      typeof sv === 'object' && sv !== null && !Array.isArray(sv) &&
      typeof tv === 'object' && tv !== null && !Array.isArray(tv)
    ) {
      result[key] = deepMerge(
        tv as Record<string, unknown>,
        sv as Record<string, unknown>,
      )
    } else if (sv !== undefined) {
      result[key] = sv
    }
  }
  return result
}

// ─── Environment Variable Extraction ────────────────────────

/**
 * Extract known environment variable overrides.
 * Convention: SERVER_PORT, SERVER_HOST map to config.server.port/host.
 * Custom env vars can be handled in config files directly.
 */
function extractEnvOverrides(): Record<string, unknown> {
  const overrides: Record<string, unknown> = {}

  if (process.env.SERVER_PORT !== undefined) {
    overrides.server = {
      ...(overrides.server as Record<string, unknown> | undefined),
      port: parseInt(process.env.SERVER_PORT, 10),
    }
  }
  if (process.env.SERVER_HOST !== undefined) {
    overrides.server = {
      ...(overrides.server as Record<string, unknown> | undefined),
      host: process.env.SERVER_HOST,
    }
  }
  // Also support legacy PORT/HOST env vars
  if (process.env.PORT !== undefined && !overrides.server) {
    overrides.server = { port: parseInt(process.env.PORT, 10) }
  } else if (process.env.PORT !== undefined) {
    (overrides.server as Record<string, unknown>).port = parseInt(process.env.PORT, 10)
  }
  if (process.env.HOST !== undefined && !overrides.server) {
    overrides.server = { host: process.env.HOST }
  } else if (process.env.HOST !== undefined) {
    (overrides.server as Record<string, unknown>).host = process.env.HOST
  }

  return overrides
}

// ─── Config File Import ─────────────────────────────────────

/**
 * Try to import a config file. Returns the default export or undefined.
 * Supports .ts, .js, .json via Bun's native module resolution.
 */
async function tryImportConfig(
  path: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    // Bun resolves .ts/.js/.json automatically
    const mod = await import(path) as { default?: unknown }
    const exported = mod.default ?? mod
    if (typeof exported === 'object' && exported !== null) {
      return exported as Record<string, unknown>
    }
    return undefined
  } catch {
    // File doesn't exist or can't be imported — that's fine
    return undefined
  }
}

// ─── Schema Validation ──────────────────────────────────────

/**
 * Validate config against a TypeBox schema.
 * Returns an array of human-readable error strings.
 */
function validateConfig(
  config: Record<string, unknown>,
  schema: TSchema,
): string[] {
  // Use TypeBox Value.Check / Value.Errors for validation.
  // These are available via 'typebox/value' (same package Elysia uses).
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Check, Errors } = require('typebox/value') as {
      Check(schema: TSchema, value: unknown): boolean
      Errors(schema: TSchema, value: unknown): Iterable<{ path: string; message: string }>
    }

    if (Check(schema, config)) {
      return []
    }

    const errors: string[] = []
    for (const error of Errors(schema, config)) {
      errors.push(`${error.path}: ${error.message}`)
    }
    return errors
  } catch {
    // If typebox/value isn't available, skip validation
    console.warn('[ElysiaStack] TypeBox value module not available, skipping config validation')
    return []
  }
}

// ─── Error Classes ──────────────────────────────────────────

export class ConfigValidationError extends Error {
  public readonly errors: string[]

  constructor(errors: string[]) {
    super(`Configuration validation failed:\n${errors.map(e => `  - ${e}`).join('\n')}`)
    this.name = 'ConfigValidationError'
    this.errors = errors
  }
}

// ─── Common Schemas ─────────────────────────────────────────

/**
 * Pre-built TypeBox schema for the base server configuration.
 * Modules can compose this with their own schemas using t.Intersect().
 */
export const ServerConfigSchema = t.Object({
  server: t.Optional(t.Object({
    port: t.Optional(t.Number({ minimum: 0, maximum: 65535 })),
    host: t.Optional(t.String()),
  })),
})
