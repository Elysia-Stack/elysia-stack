// src/modules/user.ts — User CRUD using @elysia-stack/database
import { Elysia } from 'elysia'
import { defineModule, defineProvider } from '@elysia-stack/core'
import { DATA_STORE_KEY } from '@elysia-stack/database'
import type { DataStore } from '@elysia-stack/database'

// ─── Types ──────────────────────────────────────────────────

interface User {
  id: string
  name: string
  email: string
}

interface UserService {
  findAll(): User[]
  findById(id: string): User | undefined
  create(data: { name: string; email: string }): User
  update(id: string, data: Partial<Pick<User, 'name' | 'email'>>): User | undefined
  delete(id: string): boolean
}

const USER_SERVICE_KEY = 'user.service'

// ─── Module ─────────────────────────────────────────────────

export const UserModule = defineModule({
  name: 'user',

  providers: [
    defineProvider({
      key: USER_SERVICE_KEY,
      useAsyncFactory: async (...args) => {
        const store = args[0] as DataStore
        let nextId = 100

        const service: UserService = {
          findAll: () => store.getAll<User>('users'),
          findById: (id) => store.get<User>('users', id),
          create: (data) => {
            const user: User = { id: String(nextId++), ...data }
            store.set('users', user.id, user)
            return user
          },
          update: (id, data) => {
            const existing = store.get<User>('users', id)
            if (!existing) return undefined
            const updated = { ...existing, ...data }
            store.set('users', id, updated)
            return updated
          },
          delete: (id) => store.delete('users', id),
        }
        return service
      },
      deps: [DATA_STORE_KEY],
      scope: 'singleton',
    }),
  ],

  routes: () => {
    type Ctx = { di: { scope: { getAsync(k: string): Promise<unknown> } }; params: Record<string, string>; body: unknown }

    const svc = async (ctx: unknown) => {
      const { di } = ctx as Ctx
      return await di.scope.getAsync(USER_SERVICE_KEY) as UserService
    }

    return new Elysia({ prefix: '/api/users' })
      .get('/', async (ctx: unknown) => ({ users: (await svc(ctx)).findAll() }))
      .get('/:id', async (ctx: unknown) => {
        const { params } = ctx as Ctx
        const user = (await svc(ctx)).findById(params.id ?? '')
        return user ? { user } : { error: 'Not found', status: 404 }
      })
      .post('/', async (ctx: unknown) => {
        const { body } = ctx as Ctx
        const d = body as { name?: string; email?: string }
        if (!d.name || !d.email) return { error: 'name and email required', status: 400 }
        return { user: (await svc(ctx)).create({ name: d.name, email: d.email }), created: true }
      })
      .put('/:id', async (ctx: unknown) => {
        const { params, body } = ctx as Ctx
        const d = body as { name?: string; email?: string }
        const user = (await svc(ctx)).update(params.id ?? '', d)
        return user ? { user, updated: true } : { error: 'Not found', status: 404 }
      })
      .delete('/:id', async (ctx: unknown) => {
        const { params } = ctx as Ctx
        return (await svc(ctx)).delete(params.id ?? '')
          ? { deleted: true }
          : { error: 'Not found', status: 404 }
      })
  },
})
