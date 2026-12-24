// ============================================================
// Configuration System Tests
// ============================================================

import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import {
  loadConfig,
  loadConfigSync,
  deepMerge,
  ConfigValidationError,
} from '../src/config.js'
import type { AppConfig } from '../src/config.js'

// ─── Deep Merge Tests ───────────────────────────────────────

describe('deepMerge', () => {
  test('merges flat objects', () => {
    const result = deepMerge({ a: 1 }, { b: 2 })
    expect(result).toEqual({ a: 1, b: 2 })
  })

  test('source overrides target', () => {
    const result = deepMerge({ a: 1 }, { a: 2 })
    expect(result).toEqual({ a: 2 })
  })

  test('deep merges nested objects', () => {
    const result = deepMerge(
      { server: { port: 3000, host: 'localhost' } },
      { server: { port: 8080 } },
    )
    expect(result).toEqual({ server: { port: 8080, host: 'localhost' } })
  })

  test('does not merge arrays (replaces)', () => {
    const result = deepMerge({ items: [1, 2] }, { items: [3] })
    expect(result).toEqual({ items: [3] })
  })

  test('handles null values', () => {
    const result = deepMerge({ a: { b: 1 } }, { a: null })
    expect(result).toEqual({ a: null })
  })

  test('skips undefined source values', () => {
    const result = deepMerge({ a: 1 }, { a: undefined })
    expect(result).toEqual({ a: 1 })
  })
})

// ─── Synchronous Config Loader ──────────────────────────────

describe('loadConfigSync', () => {
  test('returns defaults when no overrides', () => {
    const config = loadConfigSync()
    expect(config.server?.port).toBeTypeOf('number')
    expect(config.server?.host).toBeTypeOf('string')
  })

  test('applies overrides', () => {
    const config = loadConfigSync({ server: { port: 9999 } })
    expect(config.server?.port).toBe(9999)
  })

  test('reads PORT env var', () => {
    const original = process.env.PORT
    try {
      process.env.PORT = '4567'
      const config = loadConfigSync()
      expect(config.server?.port).toBe(4567)
    } finally {
      if (original !== undefined) {
        process.env.PORT = original
      } else {
        delete process.env.PORT
      }
    }
  })
})

// ─── Async Config Loader ───────────────────────────────────

describe('loadConfig', () => {
  test('loads with defaults only', async () => {
    const result = await loadConfig({
      configDir: '/nonexistent-dir', // ensure no files loaded
    })
    expect(result.config.server?.port).toBe(3000)
    expect(result.config.server?.host).toBe('0.0.0.0')
    expect(result.sources).toContain('builtin-defaults')
  })

  test('returns environment name', async () => {
    const result = await loadConfig({
      environment: 'test',
      configDir: '/nonexistent-dir',
    })
    expect(result.environment).toBe('test')
  })

  test('defaults to development environment', async () => {
    const original = process.env.NODE_ENV
    try {
      delete process.env.NODE_ENV
      const result = await loadConfig({ configDir: '/nonexistent-dir' })
      expect(result.environment).toBe('development')
    } finally {
      if (original !== undefined) process.env.NODE_ENV = original
    }
  })

  test('applies overrides as highest priority', async () => {
    const result = await loadConfig({
      configDir: '/nonexistent-dir',
      overrides: { server: { port: 7777 } },
    })
    expect(result.config.server?.port).toBe(7777)
    expect(result.sources).toContain('overrides')
  })

  test('SERVER_PORT env var overrides default', async () => {
    const original = process.env.SERVER_PORT
    try {
      process.env.SERVER_PORT = '5555'
      const result = await loadConfig({ configDir: '/nonexistent-dir' })
      expect(result.config.server?.port).toBe(5555)
      expect(result.sources).toContain('env-vars')
    } finally {
      if (original !== undefined) {
        process.env.SERVER_PORT = original
      } else {
        delete process.env.SERVER_PORT
      }
    }
  })

  test('config is frozen', async () => {
    const result = await loadConfig({ configDir: '/nonexistent-dir' })
    expect(() => {
      ;(result.config as AppConfig).server = { port: 1111 }
    }).toThrow()
  })

  test('loads config from TS file', async () => {
    // Create a temp config dir with a default.ts
    const tmpDir = `/tmp/elysia-stack-test-config-${Date.now()}`
    const { mkdirSync, writeFileSync, rmSync } = await import('fs')

    try {
      mkdirSync(tmpDir, { recursive: true })
      writeFileSync(
        `${tmpDir}/default.ts`,
        `export default { server: { port: 8888 }, custom: { key: 'from-file' } }`,
      )

      const result = await loadConfig({ configDir: tmpDir })
      expect(result.config.server?.port).toBe(8888)
      expect((result.config as Record<string, unknown>).custom).toEqual({ key: 'from-file' })
      expect(result.sources).toContain(`${tmpDir}/default`)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('environment config overrides default config', async () => {
    const tmpDir = `/tmp/elysia-stack-test-config-env-${Date.now()}`
    const { mkdirSync, writeFileSync, rmSync } = await import('fs')

    try {
      mkdirSync(tmpDir, { recursive: true })
      writeFileSync(
        `${tmpDir}/default.ts`,
        `export default { server: { port: 3000 }, db: { host: 'localhost' } }`,
      )
      writeFileSync(
        `${tmpDir}/production.ts`,
        `export default { server: { port: 80 }, db: { host: 'prod-db' } }`,
      )

      const result = await loadConfig({
        configDir: tmpDir,
        environment: 'production',
      })
      expect(result.config.server?.port).toBe(80)
      expect((result.config as Record<string, unknown>).db).toEqual({ host: 'prod-db' })
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

// ─── Schema Validation Tests ────────────────────────────────

describe('Config Schema Validation', () => {
  test('valid config passes validation', async () => {
    const { t } = await import('elysia')
    const schema = t.Object({
      server: t.Optional(t.Object({
        port: t.Optional(t.Number({ minimum: 0, maximum: 65535 })),
        host: t.Optional(t.String()),
      })),
    })

    const result = await loadConfig({
      configDir: '/nonexistent-dir',
      schema,
    })
    expect(result.config.server?.port).toBe(3000)
  })

  test('invalid config throws ConfigValidationError', async () => {
    const { t } = await import('elysia')
    const schema = t.Object({
      server: t.Object({
        port: t.Number({ minimum: 1000 }),
        host: t.String(),
      }),
      requiredField: t.String(),
    })

    await expect(
      loadConfig({
        configDir: '/nonexistent-dir',
        schema,
      }),
    ).rejects.toThrow(ConfigValidationError)
  })

  test('ConfigValidationError contains error details', async () => {
    const { t } = await import('elysia')
    const schema = t.Object({
      requiredKey: t.String(),
    })

    try {
      await loadConfig({
        configDir: '/nonexistent-dir',
        schema,
      })
      expect.unreachable('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigValidationError)
      const cve = err as ConfigValidationError
      expect(cve.errors.length).toBeGreaterThan(0)
      expect(cve.message).toContain('Configuration validation failed')
    }
  })
})
