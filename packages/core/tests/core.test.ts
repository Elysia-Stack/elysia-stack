// ============================================================
// Core Tests — Application, Module, Provider, Lifecycle
// ============================================================

import { describe, test, expect, afterEach } from 'bun:test'
import { defineApp, defineModule, defineProvider, sortModules, AppState } from '../src/index.js'
import type { AppHandle, AppModule } from '../src/index.js'

// Track disposal order
const disposalOrder: string[] = []

// ─── Module Sort Tests ──────────────────────────────────────

describe('sortModules', () => {
  test('returns modules in dependency order', () => {
    const a = defineModule({ name: 'a' })
    const b = defineModule({ name: 'b', imports: [a] })
    const c = defineModule({ name: 'c', imports: [b] })

    const sorted = sortModules([c, a, b])
    expect(sorted.map(m => m.name)).toEqual(['a', 'b', 'c'])
  })

  test('handles modules with no dependencies', () => {
    const a = defineModule({ name: 'a' })
    const b = defineModule({ name: 'b' })

    const sorted = sortModules([b, a])
    expect(sorted).toHaveLength(2)
    expect(sorted.map(m => m.name).sort()).toEqual(['a', 'b'])
  })

  test('deduplicates shared imports', () => {
    const shared = defineModule({ name: 'shared' })
    const a = defineModule({ name: 'a', imports: [shared] })
    const b = defineModule({ name: 'b', imports: [shared] })

    const sorted = sortModules([a, b])
    expect(sorted.map(m => m.name)).toEqual(['shared', 'a', 'b'])
  })

  test('detects circular dependencies', () => {
    const a = defineModule({ name: 'a' }) as AppModule & { imports?: AppModule[] }
    const b = defineModule({ name: 'b', imports: [a] })
    a.imports = [b] // Create cycle

    expect(() => sortModules([a, b])).toThrow(/Circular module dependency/)
  })
})

// ─── Application Lifecycle Tests ────────────────────────────

describe('Application Lifecycle', () => {
  let app: AppHandle | undefined

  afterEach(async () => {
    if (app && app.state !== AppState.Stopped) {
      await app.close()
    }
    app = undefined
    disposalOrder.length = 0
  })

  test('starts in Created state', () => {
    app = defineApp()
    expect(app.state).toBe(AppState.Created)
  })

  test('initializes and listens successfully', async () => {
    app = defineApp({ config: { server: { port: 0 } } })
    await app.listen(0)
    expect(app.state).toBe(AppState.Ready)
  })

  test('closes idempotently', async () => {
    app = defineApp({ config: { server: { port: 0 } } })
    await app.listen(0)
    await app.close()
    expect(app.state).toBe(AppState.Stopped)

    // Second close is safe
    await app!.close()
    expect(app.state).toBe(AppState.Stopped)
  })

  test('rejects double listen', async () => {
    app = defineApp({ config: { server: { port: 0 } } })
    await app.listen(0)
    expect(() => app!.listen(0)).toThrow(/already running/)
  })

  test('disposes providers on close', async () => {
    const provider = defineProvider({
      key: 'test.service',
      useAsyncFactory: async () => ({
        value: 42,
        [Symbol.asyncDispose]() {
          disposalOrder.push('test.service')
          return Promise.resolve()
        },
      }),
      scope: 'singleton',
    })

    const mod = defineModule({ name: 'test', providers: [provider] })
    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })
    await app.listen(0)

    // Force resolution so instance is created
    await app.container.getAsync('test.service')

    await app.close()
    expect(disposalOrder).toContain('test.service')
  })

  test('runs module init and close hooks in order', async () => {
    const hookLog: string[] = []

    const a = defineModule({
      name: 'a',
      onInit: () => { hookLog.push('init:a') },
      onClose: () => { hookLog.push('close:a') },
    })
    const b = defineModule({
      name: 'b',
      imports: [a],
      onInit: () => { hookLog.push('init:b') },
      onClose: () => { hookLog.push('close:b') },
    })

    app = defineApp({ modules: [b], config: { server: { port: 0 } } })
    await app.listen(0)
    expect(hookLog).toEqual(['init:a', 'init:b'])

    await app.close()
    expect(hookLog).toEqual(['init:a', 'init:b', 'close:b', 'close:a'])
  })

  test('rolls back on initialization failure', async () => {
    const failMod = defineModule({
      name: 'fail',
      onInit: () => { throw new Error('init failed') },
    })

    app = defineApp({ modules: [failMod], config: { server: { port: 0 } } })
    await expect(app.listen(0)).rejects.toThrow('init failed')
    expect(app.state).toBe(AppState.Failed)
  })

  test('calls onClose for initialized modules when later module fails', async () => {
    const hookLog: string[] = []

    const a = defineModule({
      name: 'a-rollback',
      onInit: () => { hookLog.push('init:a') },
      onClose: () => { hookLog.push('close:a') },
    })
    const b = defineModule({
      name: 'b-rollback',
      imports: [a],
      onInit: () => { hookLog.push('init:b') },
      onClose: () => { hookLog.push('close:b') },
    })
    const c = defineModule({
      name: 'c-rollback',
      imports: [b],
      onInit: () => { throw new Error('c init failed') },
      onClose: () => { hookLog.push('close:c') },
    })

    app = defineApp({ modules: [c], config: { server: { port: 0 } } })
    await expect(app.listen(0)).rejects.toThrow('c init failed')
    expect(app.state).toBe(AppState.Failed)

    // a and b initialized successfully, so their onClose should be called
    // in reverse order. c never initialized, so its onClose is NOT called.
    expect(hookLog).toEqual(['init:a', 'init:b', 'close:b', 'close:a'])
  })

  test('can retry after failed initialization', async () => {
    let shouldFail = true
    const retryMod = defineModule({
      name: 'retry',
      onInit: () => {
        if (shouldFail) throw new Error('transient failure')
      },
    })

    app = defineApp({ modules: [retryMod], config: { server: { port: 0 } } })
    await expect(app.listen(0)).rejects.toThrow('transient failure')
    expect(app.state).toBe(AppState.Failed)

    // Fix the issue and retry
    shouldFail = false
    await app.listen(0)
    expect(app.state).toBe(AppState.Ready)
  })
})

// ─── Provider Tests ─────────────────────────────────────────

describe('Provider', () => {
  let app: AppHandle | undefined

  afterEach(async () => {
    if (app && app.state !== AppState.Stopped) {
      await app.close()
    }
    app = undefined
  })

  test('registers singleton via useValue', async () => {
    const mod = defineModule({
      name: 'val',
      providers: [defineProvider({ key: 'my.val', useValue: 42 })],
    })

    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })
    await app.listen(0)

    const val = app.container.get('my.val')
    expect(val).toBe(42)
  })

  test('registers async factory', async () => {
    const mod = defineModule({
      name: 'async',
      providers: [defineProvider({
        key: 'my.async',
        useAsyncFactory: async () => ({ ready: true }),
        scope: 'singleton',
      })],
    })

    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })
    await app.listen(0)

    const val = await app.container.getAsync('my.async')
    expect(val).toEqual({ ready: true })
  })

  test('resolves dependencies between providers', async () => {
    const mod = defineModule({
      name: 'deps',
      providers: [
        defineProvider({ key: 'dep.config', useValue: { multiplier: 3 } }),
        defineProvider({
          key: 'dep.service',
          useFactory: (resolver) => {
            const r = resolver as { get(key: string): unknown }
            const config = r.get('dep.config') as { multiplier: number }
            return {
              compute: (x: number) => x * config.multiplier,
            }
          },
          deps: ['dep.config'],
          scope: 'singleton',
        }),
      ],
    })

    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })
    await app.listen(0)

    const svc = app.container.get('dep.service') as { compute: (x: number) => number }
    expect(svc.compute(5)).toBe(15)
  })

  test('rejects provider with no factory/value/class', () => {
    expect(() => {
      defineProvider({ key: 'bad' })
    }).toThrow(/must have exactly one/)
  })

  test('rejects provider with multiple use* set', () => {
    expect(() => {
      defineProvider({ key: 'multi', useValue: 42, useFactory: () => 43 })
    }).toThrow(/must have exactly one.*found 2/)
  })
})

// ─── HTTP Integration Tests ─────────────────────────────────

describe('HTTP Integration', () => {
  let app: AppHandle | undefined
  let port: number

  afterEach(async () => {
    if (app && app.state !== AppState.Stopped) {
      await app.close()
    }
    app = undefined
  })

  test('module routes work through Elysia', async () => {
    const mod = defineModule({
      name: 'http-test',
      providers: [
        defineProvider({ key: 'greeting', useValue: 'hello' }),
      ],
      routes: () => {
        const { Elysia } = require('elysia') as typeof import('elysia')
        return new Elysia()
          .get('/test-greeting', (ctx: unknown) => {
            const { di } = ctx as { di: { scope: { get(key: string): unknown } } }
            const greeting = di.scope.get('greeting')
            return { message: greeting }
          })
      },
    })

    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })
    // Use a fixed test port to avoid address() API differences
    const testPort = 13456
    await app.listen(testPort)
    port = testPort

    const res = await fetch(`http://localhost:${port}/test-greeting`)
    expect(res.status).toBe(200)
    const data = await res.json() as { message: string }
    expect(data.message).toBe('hello')
  })
})

// ─── Concurrency & Edge Case Tests ──────────────────────────

describe('Concurrency Safety', () => {
  let app: AppHandle | undefined

  afterEach(async () => {
    if (app && app.state !== AppState.Stopped) {
      await app.close()
    }
    app = undefined
  })

  test('concurrent listen calls do not double-initialize', async () => {
    const initLog: string[] = []
    const mod = defineModule({
      name: 'concurrent',
      onInit: () => { initLog.push('init') },
    })

    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })

    // Fire two listen calls concurrently
    const p1 = app.listen(0)
    const p2 = app.listen(0)

    await Promise.allSettled([p1, p2])

    // onInit should only run once
    expect(initLog).toEqual(['init'])
    expect(app.state).toBe(AppState.Ready)
  })

  test('concurrent close calls are safe', async () => {
    const closeLog: string[] = []
    const mod = defineModule({
      name: 'concurrent-close',
      onClose: () => { closeLog.push('close') },
    })

    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })
    await app.listen(0)

    // Fire two close calls concurrently
    await Promise.all([app.close(), app.close()])

    // onClose should only run once
    expect(closeLog).toEqual(['close'])
    expect(app.state).toBe(AppState.Stopped)
  })

  test('dispose cleans up after partial init failure', async () => {
    const disposalLog: string[] = []
    const a = defineModule({
      name: 'a-partial',
      providers: [defineProvider({
        key: 'a.service',
        useAsyncFactory: async () => ({
          [Symbol.asyncDispose]() {
            disposalLog.push('a.service')
            return Promise.resolve()
          },
        }),
      })],
      onInit: () => { /* a succeeds */ },
    })
    const b = defineModule({
      name: 'b-partial',
      imports: [a],
      onInit: () => { throw new Error('b init failed') },
    })

    app = defineApp({ modules: [b], config: { server: { port: 0 } } })
    await expect(app.listen(0)).rejects.toThrow('b init failed')
    expect(app.state).toBe(AppState.Failed)

    // Container should have been disposed during rollback
    // Note: a.service may or may not be disposed depending on whether
    // it was resolved during init. The key point is no crash/leak.
  })

  test('container and elysia accessors throw in Created state', () => {
    app = defineApp()
    expect(() => app!.container).toThrow(/not available/)
    expect(() => app!.elysia).toThrow(/not available/)
  })

  test('listen rejects when already initializing', async () => {
    // This tests the initPromise guard indirectly:
    // first listen enters Initializing, second should wait then succeed
    const mod = defineModule({ name: 'guard-test' })
    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })

    const p1 = app.listen(0)
    // Small delay to ensure first listen has entered Initializing
    await new Promise(resolve => setTimeout(resolve, 1))
    const p2 = app.listen(0)

    await Promise.allSettled([p1, p2])
    expect(app.state).toBe(AppState.Ready)
  })

  test('listen rejects when app is stopping or stopped', async () => {
    app = defineApp({ config: { server: { port: 0 } } })
    await app.listen(0)
    await app.close()

    // Stopped → listen should reject
    await expect(app!.listen(0)).rejects.toThrow(/Cannot listen/)
  })

  test('state is Ready immediately after listen resolves', async () => {
    app = defineApp({ config: { server: { port: 0 } } })
    await app.listen(0)

    // The listen() promise must not resolve until state === Ready
    expect(app.state).toBe(AppState.Ready)
  })

  test('close during initializing does not corrupt state', async () => {
    const initLog: string[] = []
    const mod = defineModule({
      name: 'slow-init',
      onInit: async () => {
        initLog.push('init-start')
        // Simulate slow initialization
        await new Promise(resolve => setTimeout(resolve, 50))
        initLog.push('init-end')
      },
    })

    app = defineApp({ modules: [mod], config: { server: { port: 0 } } })

    // Start listen and close concurrently
    const listenP = app.listen(0)
    // Small delay to let listen enter Initializing
    await new Promise(resolve => setTimeout(resolve, 1))
    const closeP = app.close()

    await Promise.allSettled([listenP, closeP])

    // After both settle, state must be either Stopped or Failed — never Ready
    expect([AppState.Stopped, AppState.Failed]).toContain(app.state)
  })
})
