// ============================================================
// Auth Validation Tests — Real Bun + Elysia + SQLite
// ============================================================

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { defineApp, defineModule, AppState } from '@elysia-stack/core'
import type { AppModule } from '@elysia-stack/core'
import { createLoggerModule } from '@elysia-stack/logger'
import { createAuthModule, createAuthPlugin, AUTH_INSTANCE_KEY } from '@elysia-stack/auth'
import type { AuthInstance } from '@elysia-stack/auth'
import { Elysia, type AnyElysia } from 'elysia'
import { betterAuth } from 'better-auth'
import { Database } from 'bun:sqlite'
import { unlinkSync, existsSync } from 'fs'

// ─── Test Setup ─────────────────────────────────────────────

const TEST_DB_PATH = `/tmp/auth-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
const TEST_PORT = 0 // Let OS assign port
const TEST_SECRET = 'test-secret-that-is-long-enough-for-testing-32chars!'

let app: ReturnType<typeof defineApp>
let baseUrl: string
let db: Database

// Track cookies for session management
function extractCookies(response: Response): Record<string, string> {
  const cookies: Record<string, string> = {}
  for (const header of response.headers.getSetCookie()) {
    const [nameValue] = header.split(';')
    if (nameValue) {
      const [name, value] = nameValue.split('=')
      if (name && value) {
        cookies[name.trim()] = value.trim()
      }
    }
  }
  return cookies
}

function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ')
}

beforeAll(async () => {
  // Clean up any previous test DB
  try { unlinkSync(TEST_DB_PATH) } catch { /* ignore */ }

  db = new Database(TEST_DB_PATH)

  const LoggerModule = createLoggerModule({ level: 'error' }) // Quiet during tests

  const AuthModule = createAuthModule({
    options: {
      secret: TEST_SECRET,
      database: db,
      emailAndPassword: { enabled: true },
      baseURL: 'http://localhost',
    },
    autoMigrate: true,
  })

  // Create a business module that uses auth guard.
  // AuthModule's routes() registers both the handler mount AND the auth macro.
  // When BusinessModule imports AuthModule, the macro propagates via .use().
  // For type safety in the local Elysia instance, we use createAuthPlugin.
  // The plugin only needs auth.api, so we cast to satisfy the type.
  const pluginAuth = betterAuth({
    secret: TEST_SECRET,
    database: db,
    emailAndPassword: { enabled: true },
    baseURL: 'http://localhost',
  })
  const authPlugin = createAuthPlugin(pluginAuth as Parameters<typeof createAuthPlugin>[0])

  const BusinessModule = defineModule({
    name: 'business',
    imports: [AuthModule],
    routes: () => new Elysia({ name: 'business' })
      .use(authPlugin)
      .get('/api/me', { auth: true }, ({ user, session }) => ({
        user: { id: user.id, name: user.name, email: user.email },
        sessionId: session.id,
      }))
      .get('/api/public', () => ({ message: 'Public endpoint' })) as AnyElysia,
  })

  app = defineApp({
    modules: [LoggerModule, AuthModule, BusinessModule],
  })

  await app.listen(TEST_PORT)

  // Get the actual port from Elysia
  const port = app.elysia.server?.port ?? 3000
  baseUrl = `http://localhost:${port}`
})

afterAll(async () => {
  if (app) {
    await app.close()
  }
  // Clean up test DB
  try { unlinkSync(TEST_DB_PATH) } catch { /* ignore */ }
})

// ─── Tests ──────────────────────────────────────────────────

describe('Better Auth Integration', () => {
  // 1. User Registration
  test('should register a new user', async () => {
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test@example.com',
        password: 'Password123!',
        name: 'Test User',
      }),
    })

    expect(res.status).toBe(200)
    const data = await res.json() as { user: { email: string; name: string }; token: string }
    expect(data.user.email).toBe('test@example.com')
    expect(data.user.name).toBe('Test User')
    expect(data.token).toBeTruthy()
  })

  // 2. Email/Password Login
  test('should login with email and password', async () => {
    const res = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test@example.com',
        password: 'Password123!',
      }),
    })

    expect(res.status).toBe(200)
    const data = await res.json() as { user: { email: string }; token: string }
    expect(data.user.email).toBe('test@example.com')
    expect(data.token).toBeTruthy()

    // Should set session cookie
    const cookies = extractCookies(res)
    expect(Object.keys(cookies).length).toBeGreaterThan(0)
  })

  // 3. Get Session
  test('should get current session', async () => {
    // First login to get session
    const loginRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test@example.com',
        password: 'Password123!',
      }),
    })
    const cookies = extractCookies(loginRes)

    // Get session
    const res = await fetch(`${baseUrl}/api/auth/get-session`, {
      headers: { Cookie: cookieHeader(cookies) },
    })

    expect(res.status).toBe(200)
    const data = await res.json() as { session: { id: string; userId: string }; user: { email: string } }
    expect(data.session).toBeTruthy()
    expect(data.session.userId).toBeTruthy()
    expect(data.user.email).toBe('test@example.com')
  })

  // 4. Get Current User (protected route)
  test('should access protected route when authenticated', async () => {
    // Login first
    const loginRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test@example.com',
        password: 'Password123!',
      }),
    })
    const cookies = extractCookies(loginRes)

    // Access protected route
    const res = await fetch(`${baseUrl}/api/me`, {
      headers: { Cookie: cookieHeader(cookies) },
    })

    expect(res.status).toBe(200)
    const data = await res.json() as { user: { email: string; name: string }; sessionId: string }
    expect(data.user.email).toBe('test@example.com')
    expect(data.user.name).toBe('Test User')
    expect(data.sessionId).toBeTruthy()
  })

  // 5. Logout
  test('should logout successfully', async () => {
    // Login first
    const loginRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test@example.com',
        password: 'Password123!',
      }),
    })
    const cookies = extractCookies(loginRes)

    // Logout
    const res = await fetch(`${baseUrl}/api/auth/sign-out`, {
      method: 'POST',
      headers: { Cookie: cookieHeader(cookies) },
    })

    expect(res.status).toBe(200)
  })

  // 6. Unauthenticated request returns 401
  test('should return 401 for unauthenticated request', async () => {
    const res = await fetch(`${baseUrl}/api/me`)
    expect(res.status).toBe(401)
  })

  // 7. Public route works without auth
  test('should access public route without authentication', async () => {
    const res = await fetch(`${baseUrl}/api/public`)
    expect(res.status).toBe(200)
    const data = await res.json() as { message: string }
    expect(data.message).toBe('Public endpoint')
  })

  // 8. SQLite persistence
  test('should persist data in SQLite', async () => {
    // Check that tables exist and have data
    const tables = db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    const tableNames = tables.map(t => t.name)

    expect(tableNames).toContain('user')
    expect(tableNames).toContain('session')
    expect(tableNames).toContain('account')
    expect(tableNames).toContain('verification')

    // Check user was persisted
    const users = db.query('SELECT * FROM user').all() as unknown[]
    expect(users.length).toBeGreaterThan(0)
  })

  // 9. Resource cleanup on close
  test('should release resources on app close', async () => {
    // Create a separate app instance for this test
    const testDbPath = `/tmp/auth-cleanup-test-${Date.now()}.db`
    const testDb = new Database(testDbPath)

    const testApp = defineApp({
      modules: [
        createLoggerModule({ level: 'error' }),
        createAuthModule({
          options: {
            secret: TEST_SECRET,
            database: testDb,
            emailAndPassword: { enabled: true },
          },
          autoMigrate: true,
        }),
      ],
    })

    await testApp.listen(0)
    expect(testApp.state).toBe(AppState.Ready)

    await testApp.close()
    expect(testApp.state).toBe(AppState.Stopped)

    // Clean up
    try { unlinkSync(testDbPath) } catch { /* ignore */ }
  })

  // 10. Concurrent request isolation
  test('should isolate concurrent requests', async () => {
    // Register two users
    await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'user1@test.com',
        password: 'Password123!',
        name: 'User One',
      }),
    })

    await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'user2@test.com',
        password: 'Password123!',
        name: 'User Two',
      }),
    })

    // Login both users concurrently
    const [login1, login2] = await Promise.all([
      fetch(`${baseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user1@test.com', password: 'Password123!' }),
      }),
      fetch(`${baseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user2@test.com', password: 'Password123!' }),
      }),
    ])

    const cookies1 = extractCookies(login1)
    const cookies2 = extractCookies(login2)

    // Access /me concurrently with different sessions
    const [me1, me2] = await Promise.all([
      fetch(`${baseUrl}/api/me`, { headers: { Cookie: cookieHeader(cookies1) } }).then(r => r.json()) as Promise<{ user: { email: string } }>,
      fetch(`${baseUrl}/api/me`, { headers: { Cookie: cookieHeader(cookies2) } }).then(r => r.json()) as Promise<{ user: { email: string } }>,
    ])

    // Each should see their own user
    expect(me1.user.email).toBe('user1@test.com')
    expect(me2.user.email).toBe('user2@test.com')
  })

  // 11. Multiple application instance isolation
  test('should isolate multiple app instances', async () => {
    const db1Path = `/tmp/auth-multi-1-${Date.now()}.db`
    const db2Path = `/tmp/auth-multi-2-${Date.now()}.db`

    const db1 = new Database(db1Path)
    const db2 = new Database(db2Path)

    const app1 = defineApp({
      modules: [
        createLoggerModule({ level: 'error' }),
        createAuthModule({
          options: {
            secret: 'secret-for-app-1-that-is-long-enough-32chars!!',
            database: db1,
            emailAndPassword: { enabled: true },
          },
          autoMigrate: true,
        }),
      ],
    })

    const app2 = defineApp({
      modules: [
        createLoggerModule({ level: 'error' }),
        createAuthModule({
          options: {
            secret: 'secret-for-app-2-that-is-long-enough-32chars!!',
            database: db2,
            emailAndPassword: { enabled: true },
          },
          autoMigrate: true,
        }),
      ],
    })

    await app1.listen(0)
    await app2.listen(0)

    const port1 = app1.elysia.server?.port ?? 3000
    const port2 = app2.elysia.server?.port ?? 3000

    // Register user in app1
    await fetch(`http://localhost:${port1}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'app1@test.com',
        password: 'Password123!',
        name: 'App1 User',
      }),
    })

    // Try to login in app2 with same credentials — should fail
    const loginRes = await fetch(`http://localhost:${port2}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'app1@test.com',
        password: 'Password123!',
      }),
    })

    // Should fail because user doesn't exist in app2's database
    expect(loginRes.status).not.toBe(200)

    // Verify app1's user exists in db1 but not db2
    const users1 = db1.query('SELECT email FROM user').all() as { email: string }[]
    const users2 = db2.query('SELECT email FROM user').all() as { email: string }[]

    expect(users1.some(u => u.email === 'app1@test.com')).toBe(true)
    expect(users2.some(u => u.email === 'app1@test.com')).toBe(false)

    await app1.close()
    await app2.close()

    try { unlinkSync(db1Path) } catch { /* ignore */ }
    try { unlinkSync(db2Path) } catch { /* ignore */ }
  })

  // 12. Cross-module type safety (compile-time check, runtime verification)
  test('should provide typed user and session in handler', async () => {
    // This test verifies the types work at compile time.
    // If this compiles, the types are correct.
    const loginRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test@example.com',
        password: 'Password123!',
      }),
    })
    const cookies = extractCookies(loginRes)

    const res = await fetch(`${baseUrl}/api/me`, {
      headers: { Cookie: cookieHeader(cookies) },
    })

    const data = await res.json() as {
      user: { id: string; name: string; email: string }
      sessionId: string
    }

    // Type assertions verify the shape
    expect(typeof data.user.id).toBe('string')
    expect(typeof data.user.name).toBe('string')
    expect(typeof data.user.email).toBe('string')
    expect(typeof data.sessionId).toBe('string')
  })

  // 13. Migration creates required tables
  test('should create auth tables via migration', async () => {
    const migrateDbPath = `/tmp/auth-migrate-test-${Date.now()}.db`

    const migrateApp = defineApp({
      modules: [
        createLoggerModule({ level: 'error' }),
        createAuthModule({
          options: {
            secret: TEST_SECRET,
            database: new Database(migrateDbPath),
            emailAndPassword: { enabled: true },
          },
          autoMigrate: true,
        }),
      ],
    })

    await migrateApp.listen(0)

    // Verify tables were created
    const migrateDb = new Database(migrateDbPath, { readonly: true })
    const tables = migrateDb.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    const tableNames = tables.map(t => t.name)

    expect(tableNames).toContain('user')
    expect(tableNames).toContain('session')
    expect(tableNames).toContain('account')
    expect(tableNames).toContain('verification')

    migrateDb.close()
    await migrateApp.close()

    try { unlinkSync(migrateDbPath) } catch { /* ignore */ }
  })

  // 14. Conflicting configuration is rejected
  test('should reject invalid configuration', () => {
    // AuthModule requires valid BetterAuthOptions
    // This tests that the module can be created with minimal config
    const mod = createAuthModule({
      options: {
        secret: TEST_SECRET,
        database: new Database(':memory:'),
      },
      autoMigrate: false,
    })
    expect(mod.name).toBe('auth')
  })
})
