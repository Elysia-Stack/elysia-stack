// ============================================================
// Ecosystem Validation Tests — Real Bun + Elysia + SQLite + Drizzle + Better Auth
// ============================================================

import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { defineApp, AppState } from '@elysia-stack/core'
import { createLoggerModule } from '@elysia-stack/logger'
import { createAuthModule, createAuthPlugin, AUTH_INSTANCE_KEY } from '@elysia-stack/auth'
import type { AuthInstance } from '@elysia-stack/auth'
import { betterAuth } from 'better-auth'
import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { eq, and } from 'drizzle-orm'
import { posts } from '../src/database/schema/index'
import * as schema from '../src/database/schema/index'
import { createPostsModule } from '../src/modules/posts/index'
import { resolve } from 'path'
import { unlinkSync } from 'fs'

// ─── Test Setup ─────────────────────────────────────────────

const TEST_DB_PATH = `/tmp/ecosystem-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
const TEST_SECRET = 'ecosystem-test-secret-long-enough-for-testing!'
const MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../drizzle')

let app: ReturnType<typeof defineApp>
let baseUrl: string
let sqlite: Database
let db: ReturnType<typeof drizzle<typeof schema>>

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
  try { unlinkSync(TEST_DB_PATH) } catch { /* ignore */ }

  // Shared SQLite connection
  sqlite = new Database(TEST_DB_PATH)
  sqlite.exec('PRAGMA journal_mode = WAL')

  // Drizzle instance
  db = drizzle({ client: sqlite, schema })

  // Auth module (manages its own migration)
  const LoggerModule = createLoggerModule({ level: 'error' })

  const AuthModule = createAuthModule({
    options: {
      secret: TEST_SECRET,
      database: sqlite,
      emailAndPassword: { enabled: true },
      baseURL: 'http://localhost',
    },
    autoMigrate: true,
  })

  // Create auth reference for PostsModule plugin
  const authForPlugin = betterAuth({
    secret: TEST_SECRET,
    database: sqlite,
    emailAndPassword: { enabled: true },
    baseURL: 'http://localhost',
  }) as Parameters<typeof createPostsModule>[0]

  const PostsModule = createPostsModule(authForPlugin, db)

  app = defineApp({
    modules: [LoggerModule, AuthModule, PostsModule],
  })

  await app.listen(0)

  // Run Drizzle migrations AFTER Better Auth migrations (which ran in onInit)
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })

  const port = app.elysia.server?.port ?? 3000
  baseUrl = `http://localhost:${port}`
})

afterAll(async () => {
  if (app) await app.close()
  if (sqlite) sqlite.close()
  try { unlinkSync(TEST_DB_PATH) } catch { /* ignore */ }
})

// ─── Helper ─────────────────────────────────────────────────

async function registerAndLogin(email: string, name: string, password = 'Password123!') {
  await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  })

  const loginRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })

  return extractCookies(loginRes)
}

// ─── Drizzle Migration Tests ────────────────────────────────

describe('Drizzle Migration', () => {
  test('should create posts table', async () => {
    const tables = sqlite.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    const names = tables.map(t => t.name)
    expect(names).toContain('posts')
  })

  test('should coexist with Better Auth tables', async () => {
    const tables = sqlite.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    const names = tables.map(t => t.name)
    // Better Auth tables
    expect(names).toContain('user')
    expect(names).toContain('session')
    expect(names).toContain('account')
    expect(names).toContain('verification')
    // Business table
    expect(names).toContain('posts')
  })

  test('should not duplicate migration on re-run', async () => {
    // Running migrate again should be a no-op
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
    const tables = sqlite.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    expect(tables.filter(t => t.name === 'posts').length).toBe(1)
  })
})

// ─── Drizzle CRUD Tests ────────────────────────────────────

describe('Drizzle CRUD', () => {
  test('should insert and select', async () => {
    const id = crypto.randomUUID()
    const now = new Date()
    await db.insert(posts).values({
      id,
      title: 'Test Post',
      content: 'Test Content',
      userId: 'test-user-id',
      createdAt: now,
      updatedAt: now,
    })

    const result = await db.select().from(posts).where(eq(posts.id, id)).get()
    expect(result).toBeTruthy()
    expect(result!.title).toBe('Test Post')
    expect(result!.userId).toBe('test-user-id')
  })

  test('should update', async () => {
    const id = crypto.randomUUID()
    const now = new Date()
    await db.insert(posts).values({
      id, title: 'Original', content: '', userId: 'u1', createdAt: now, updatedAt: now,
    })

    await db.update(posts).set({ title: 'Updated', updatedAt: new Date() }).where(eq(posts.id, id))

    const result = await db.select().from(posts).where(eq(posts.id, id)).get()
    expect(result!.title).toBe('Updated')
  })

  test('should delete', async () => {
    const id = crypto.randomUUID()
    const now = new Date()
    await db.insert(posts).values({
      id, title: 'ToDelete', content: '', userId: 'u1', createdAt: now, updatedAt: now,
    })

    await db.delete(posts).where(eq(posts.id, id))

    const result = await db.select().from(posts).where(eq(posts.id, id)).get()
    expect(result).toBeUndefined()
  })

  test('should preserve TypeScript types', () => {
    // Compile-time check: these should not error
    type PostSelect = typeof posts.$inferSelect
    type PostInsert = typeof posts.$inferInsert

    const _select: PostSelect = {
      id: 'x', title: 't', content: 'c', userId: 'u',
      createdAt: new Date(), updatedAt: new Date(),
    }
    const _insert: PostInsert = {
      id: 'x', title: 't', userId: 'u',
      createdAt: new Date(), updatedAt: new Date(),
    }

    expect(_select.id).toBe('x')
    expect(_insert.id).toBe('x')
  })
})

// ─── Auth Tests ─────────────────────────────────────────────

describe('Better Auth Integration', () => {
  test('should register user', async () => {
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'eco@test.com', password: 'Password123!', name: 'Eco User' }),
    })
    expect(res.status).toBe(200)
    const data = await res.json() as { user: { email: string } }
    expect(data.user.email).toBe('eco@test.com')
  })

  test('should login and get session', async () => {
    const cookies = await registerAndLogin('login@eco.com', 'Login User')
    const res = await fetch(`${baseUrl}/api/auth/get-session`, {
      headers: { Cookie: cookieHeader(cookies) },
    })
    expect(res.status).toBe(200)
    const data = await res.json() as { user: { email: string }; session: { id: string } }
    expect(data.user.email).toBe('login@eco.com')
    expect(data.session.id).toBeTruthy()
  })

  test('should logout', async () => {
    const cookies = await registerAndLogin('logout@eco.com', 'Logout User')
    const res = await fetch(`${baseUrl}/api/auth/sign-out`, {
      method: 'POST',
      headers: { Cookie: cookieHeader(cookies) },
    })
    expect(res.status).toBe(200)
  })
})

// ─── Full Application Tests ─────────────────────────────────

describe('Full Application', () => {
  test('should reject unauthenticated post creation', async () => {
    const res = await fetch(`${baseUrl}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Unauthorized' }),
    })
    expect(res.status).toBe(401)
  })

  test('should create post when authenticated', async () => {
    const cookies = await registerAndLogin('creator@eco.com', 'Creator')

    const res = await fetch(`${baseUrl}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(cookies) },
      body: JSON.stringify({ title: 'My Post', content: 'Hello World' }),
    })

    expect(res.status).toBe(200)
    const data = await res.json() as { id: string; title: string; content: string }
    expect(data.title).toBe('My Post')
    expect(data.content).toBe('Hello World')
    expect(data.id).toBeTruthy()
  })

  test('should list posts', async () => {
    const res = await fetch(`${baseUrl}/api/posts`)
    expect(res.status).toBe(200)
    const data = await res.json() as Array<{ id: string; title: string }>
    expect(Array.isArray(data)).toBe(true)
    expect(data.length).toBeGreaterThan(0)
  })

  test('should get single post', async () => {
    const cookies = await registerAndLogin('getter@eco.com', 'Getter')

    // Create a post first
    const createRes = await fetch(`${baseUrl}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(cookies) },
      body: JSON.stringify({ title: 'Get Me' }),
    })
    const created = await createRes.json() as { id: string }

    // Get it
    const res = await fetch(`${baseUrl}/api/posts/${created.id}`)
    expect(res.status).toBe(200)
    const data = await res.json() as { title: string }
    expect(data.title).toBe('Get Me')
  })

  test('should update own post', async () => {
    const cookies = await registerAndLogin('updater@eco.com', 'Updater')

    const createRes = await fetch(`${baseUrl}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(cookies) },
      body: JSON.stringify({ title: 'Before Update' }),
    })
    const created = await createRes.json() as { id: string }

    const updateRes = await fetch(`${baseUrl}/api/posts/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(cookies) },
      body: JSON.stringify({ title: 'After Update' }),
    })

    expect(updateRes.status).toBe(200)
    const data = await updateRes.json() as { title: string }
    expect(data.title).toBe('After Update')
  })

  test('should not update another user\'s post', async () => {
    const cookies1 = await registerAndLogin('owner@eco.com', 'Owner')
    const cookies2 = await registerAndLogin('other@eco.com', 'Other')

    // Owner creates post
    const createRes = await fetch(`${baseUrl}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(cookies1) },
      body: JSON.stringify({ title: 'Owner Post' }),
    })
    const created = await createRes.json() as { id: string }

    // Other tries to update
    const updateRes = await fetch(`${baseUrl}/api/posts/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(cookies2) },
      body: JSON.stringify({ title: 'Hacked' }),
    })

    expect(updateRes.status).toBe(404) // Not found for this user
  })

  test('should delete own post', async () => {
    const cookies = await registerAndLogin('deleter@eco.com', 'Deleter')

    const createRes = await fetch(`${baseUrl}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(cookies) },
      body: JSON.stringify({ title: 'To Delete' }),
    })
    const created = await createRes.json() as { id: string }

    const deleteRes = await fetch(`${baseUrl}/api/posts/${created.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader(cookies) },
    })

    expect(deleteRes.status).toBe(200)

    // Verify deleted
    const getRes = await fetch(`${baseUrl}/api/posts/${created.id}`)
    expect(getRes.status).toBe(404)
  })

  test('should not delete another user\'s post', async () => {
    const cookies1 = await registerAndLogin('delowner@eco.com', 'DelOwner')
    const cookies2 = await registerAndLogin('delother@eco.com', 'DelOther')

    const createRes = await fetch(`${baseUrl}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(cookies1) },
      body: JSON.stringify({ title: 'Protected Post' }),
    })
    const created = await createRes.json() as { id: string }

    const deleteRes = await fetch(`${baseUrl}/api/posts/${created.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader(cookies2) },
    })

    expect(deleteRes.status).toBe(404)
  })

  test('should isolate multiple app instances', async () => {
    const db1Path = `/tmp/eco-iso-1-${Date.now()}.db`
    const db2Path = `/tmp/eco-iso-2-${Date.now()}.db`

    const setupApp = (dbPath: string, secret: string) => {
      const s = new Database(dbPath)
      const d = drizzle({ client: s, schema })
      const authMod = createAuthModule({
        options: { secret, database: s, emailAndPassword: { enabled: true } },
        autoMigrate: true,
      })
      const authRef = betterAuth({ secret, database: s, emailAndPassword: { enabled: true } }) as Parameters<typeof createPostsModule>[0]
      const postsMod = createPostsModule(authRef, d)
      return {
        app: defineApp({ modules: [createLoggerModule({ level: 'error' }), authMod, postsMod] }),
        sqlite: s,
        drizzle: d,
      }
    }

    const a1 = setupApp(db1Path, 'secret-app-1-long-enough-for-testing!!')
    const a2 = setupApp(db2Path, 'secret-app-2-long-enough-for-testing!!')

    await a1.app.listen(0)
    await a2.app.listen(0)

    await migrate(a1.drizzle, { migrationsFolder: MIGRATIONS_FOLDER })
    await migrate(a2.drizzle, { migrationsFolder: MIGRATIONS_FOLDER })

    const port1 = a1.app.elysia.server?.port ?? 3000
    const port2 = a2.app.elysia.server?.port ?? 3000

    // Register user in app1 only
    await fetch(`http://localhost:${port1}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'iso@test.com', password: 'Password123!', name: 'ISO' }),
    })

    // Try login in app2 — should fail
    const loginRes = await fetch(`http://localhost:${port2}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'iso@test.com', password: 'Password123!' }),
    })
    expect(loginRes.status).not.toBe(200)

    await a1.app.close()
    await a2.app.close()
    a1.sqlite.close()
    a2.sqlite.close()

    try { unlinkSync(db1Path) } catch { /* ignore */ }
    try { unlinkSync(db2Path) } catch { /* ignore */ }
  })

  test('should release resources on close', async () => {
    const tmpDb = `/tmp/eco-close-${Date.now()}.db`
    const s = new Database(tmpDb)
    const d = drizzle({ client: s })

    const testApp = defineApp({
      modules: [
        createLoggerModule({ level: 'error' }),
        createAuthModule({
          options: { secret: TEST_SECRET, database: s, emailAndPassword: { enabled: true } },
          autoMigrate: true,
        }),
      ],
    })

    await testApp.listen(0)
    expect(testApp.state).toBe(AppState.Ready)

    await testApp.close()
    expect(testApp.state).toBe(AppState.Stopped)

    s.close()
    try { unlinkSync(tmpDb) } catch { /* ignore */ }
  })
})
