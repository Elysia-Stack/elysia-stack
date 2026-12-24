// src/app.ts — DB validation app with Logger + Database
import { defineApp } from '@elysia-stack/core'
import { t } from 'elysia'
import { createDatabaseModule } from '@elysia-stack/database'
import { createLoggerModule } from '@elysia-stack/logger'
import { UserModule } from './modules/user.js'

const LoggerModule = createLoggerModule({
  level: 'debug',
  scope: ['validation-app'],
})

const DatabaseModule = createDatabaseModule({
  driver: 'memory',
  seed: {
    users: {
      '1': { id: '1', name: 'Alice', email: 'alice@example.com' },
      '2': { id: '2', name: 'Bob', email: 'bob@example.com' },
    },
  },
})

const AppConfigSchema = t.Object({
  server: t.Optional(t.Object({
    port: t.Optional(t.Number({ minimum: 0, maximum: 65535 })),
    host: t.Optional(t.String()),
  })),
})

async function main() {
  const app = defineApp({
    modules: [LoggerModule, DatabaseModule, UserModule],
    configOptions: {
      configDir: './config',
      schema: AppConfigSchema,
    },
  })

  process.on('SIGINT', async () => {
    console.log('\nShutting down...')
    await app.close()
    process.exit(0)
  })

  try {
    await app.listen()
    console.log('[App] DB validation app ready')
  } catch (err) {
    console.error('[App] Failed:', err)
    process.exit(1)
  }
}

main()
