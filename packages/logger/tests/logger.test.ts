// ============================================================
// @elysia-stack/logger — Tests
// ============================================================

import { describe, test, expect } from 'bun:test'
import { createLoggerModule, LOGGER_KEY } from '../src/index.js'
import type { LoggerConfig } from '../src/index.js'

describe('createLoggerModule', () => {
  test('creates module with correct name', () => {
    const mod = createLoggerModule()
    expect(mod.name).toBe('logger')
  })

  test('provides logger under LOGGER_KEY', () => {
    const mod = createLoggerModule()
    expect(mod.providers).toBeDefined()
    expect(mod.providers?.length).toBe(1)
    expect(mod.providers?.[0]?.key).toBe(LOGGER_KEY)
  })

  test('has lifecycle hooks', () => {
    const mod = createLoggerModule()
    expect(mod.onInit).toBeDefined()
    expect(mod.onClose).toBeDefined()
  })

  test('has routes for Elysia middleware', () => {
    const mod = createLoggerModule()
    expect(mod.routes).toBeDefined()
  })

  test('accepts custom config', () => {
    const config: LoggerConfig = {
      level: 'error',
      scope: ['custom-app'],
      excludeRoutes: ['/health'],
    }
    const mod = createLoggerModule(config)
    expect(mod.name).toBe('logger')
    // Module should be created without error
    expect(mod.providers?.[0]?.useValue).toBeDefined()
  })

  test('logger instance has expected methods', () => {
    const mod = createLoggerModule({ level: 'silent' })
    const logger = mod.providers?.[0]?.useValue as Record<string, unknown>
    expect(typeof logger.info).toBe('function')
    expect(typeof logger.debug).toBe('function')
    expect(typeof logger.warn).toBe('function')
    expect(typeof logger.error).toBe('function')
    expect(typeof logger.scope).toBe('function')
  })

  test('scoped logger inherits parent', () => {
    const mod = createLoggerModule({ level: 'silent', scope: ['parent'] })
    const logger = mod.providers?.[0]?.useValue as { scope(name: string): unknown }
    const child = logger.scope('child')
    expect(child).toBeDefined()
    expect(typeof (child as Record<string, unknown>).info).toBe('function')
  })
})
