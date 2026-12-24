// ============================================================
// Auth Validation App — Real Bun + Elysia + SQLite verification
// ============================================================

import { defineApp, defineModule } from '@elysia-stack/core'
import { createLoggerModule } from '@elysia-stack/logger'
import { createAuthModule, createAuthPlugin, AUTH_INSTANCE_KEY } from '@elysia-stack/auth'
import { Elysia } from 'elysia'
import { Database } from 'bun:sqlite'
import { unlinkSync } from 'fs'

// ─── Configuration ──────────────────────────────────────────

export const DB_PATH = process.env.AUTH_DB_PATH ?? '/tmp/auth-validation.db'
export const PORT = parseInt(process.env.AUTH_PORT ?? '3470', 10)
export const SECRET = process.env.AUTH_SECRET ?? 'validation-test-secret-that-is-long-enough-32c'

// Clean up previous test database
try { unlinkSync(DB_PATH) } catch { /* ignore */ }

// ─── Logger Module ──────────────────────────────────────────

const LoggerModule = createLoggerModule({ level: 'debug', scope: ['auth-validation'] })

// ─── Auth Module ────────────────────────────────────────────

const db = new Database(DB_PATH)

const AuthModule = createAuthModule({
  options: {
    secret: SECRET,
    database: db,
    emailAndPassword: { enabled: true },
    baseURL: `http://localhost:${PORT}`,
  },
  autoMigrate: true,
})

// ─── Business Module (demonstrates cross-module auth guard) ─

const BusinessModule = defineModule({
  name: 'business',
  imports: [AuthModule],

  routes: () => {
    // We need the auth instance for the plugin.
    // Since routes() is called after onInit, we can import it dynamically.
    // But for type safety, we use createAuthPlugin with a lazy reference.
    // In real usage, you'd get it from the container. Here we use a simpler approach.
    return new Elysia({ name: 'business' }) as ReturnType<typeof Elysia.prototype.use>
  },
})

// ─── App ────────────────────────────────────────────────────

export function createValidationApp() {
  return defineApp({
    modules: [LoggerModule, AuthModule],
  })
}

// ─── Main ───────────────────────────────────────────────────

if (import.meta.main) {
  const app = createValidationApp()
  await app.listen(PORT)

  // Add protected routes after app is ready (auth instance available)
  const auth = app.container.get(AUTH_INSTANCE_KEY) as ReturnType<typeof import('better-auth').betterAuth>
  const authPlugin = createAuthPlugin(auth)

  app.elysia
    .use(authPlugin)
    .get('/api/me', { auth: true }, ({ user, session }) => ({
      user: { id: user.id, name: user.name, email: user.email },
      sessionId: session.id,
    }))
    .get('/api/public', () => ({ message: 'Public endpoint' }))

  console.log(`[AuthValidation] Ready at http://localhost:${PORT}`)
}
