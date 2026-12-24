// ============================================================
// Posts Module — CRUD with Auth Guard + Drizzle
// ============================================================

import { defineModule, defineProvider } from '@elysia-stack/core'
import type { AppModule } from '@elysia-stack/core'
import { createAuthPlugin } from '@elysia-stack/auth'
import type { AuthInstance } from '@elysia-stack/auth'
import { Elysia, t } from 'elysia'
import { eq, and, desc } from 'drizzle-orm'
import { posts } from '../../database/schema/index'
import type { DrizzleDb } from '../../database/drizzle'

// ─── Provider Keys ──────────────────────────────────────────

export const DRIZZLE_KEY = 'db.drizzle'
export const POSTS_SERVICE_KEY = 'posts.service'

// ─── Posts Service ──────────────────────────────────────────

export interface PostsService {
  list(): Promise<Array<{ id: string; title: string; content: string; userId: string; createdAt: Date; updatedAt: Date }>>
  getById(id: string): Promise<{ id: string; title: string; content: string; userId: string; createdAt: Date; updatedAt: Date } | null>
  create(userId: string, data: { title: string; content?: string }): Promise<{ id: string; title: string; content: string; userId: string; createdAt: Date; updatedAt: Date }>
  update(userId: string, postId: string, data: { title?: string; content?: string }): Promise<{ id: string; title: string; content: string; userId: string; createdAt: Date; updatedAt: Date } | null>
  delete(userId: string, postId: string): Promise<boolean>
}

function createPostsService(db: DrizzleDb): PostsService {
  return {
    async list() {
      return db.select().from(posts).orderBy(desc(posts.createdAt)).all()
    },

    async getById(id) {
      return db.select().from(posts).where(eq(posts.id, id)).get() ?? null
    },

    async create(userId, data) {
      const now = new Date()
      const id = crypto.randomUUID()
      await db.insert(posts).values({
        id,
        title: data.title,
        content: data.content ?? '',
        userId,
        createdAt: now,
        updatedAt: now,
      })
      return { id, title: data.title, content: data.content ?? '', userId, createdAt: now, updatedAt: now }
    },

    async update(userId, postId, data) {
      const existing = await db.select().from(posts).where(and(eq(posts.id, postId), eq(posts.userId, userId))).get()
      if (!existing) return null

      const now = new Date()
      const updated = {
        ...existing,
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.content !== undefined ? { content: data.content } : {}),
        updatedAt: now,
      }

      await db.update(posts)
        .set({
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.content !== undefined ? { content: data.content } : {}),
          updatedAt: now,
        })
        .where(and(eq(posts.id, postId), eq(posts.userId, userId)))

      return updated
    },

    async delete(userId, postId) {
      const result = await db.delete(posts)
        .where(and(eq(posts.id, postId), eq(posts.userId, userId)))
        .returning()
      return result.length > 0
    },
  }
}

// ─── Module Factory ─────────────────────────────────────────

export function createPostsModule(
  auth: Pick<AuthInstance, 'api'>,
  db: DrizzleDb,
): AppModule {
  const service = createPostsService(db)
  const authPlugin = createAuthPlugin(auth)

  return defineModule({
    name: 'posts',

    providers: [
      defineProvider({
        key: POSTS_SERVICE_KEY,
        useValue: service,
      }),
    ],

    routes: () => new Elysia({ name: 'posts' })
      .use(authPlugin)

      // Public: list all posts
      .get('/api/posts', async () => {
        return service.list()
      })

      // Public: get single post
      .get('/api/posts/:id', async ({ params, set }: { params: { id: string }; set: { status: number } }) => {
        const post = await service.getById(params.id)
        if (!post) {
          set.status = 404
          return { error: 'Post not found' }
        }
        return post
      })

      // Protected: create post
      .post('/api/posts', { auth: true }, async ({ user, body, set }) => {
        if (!body.title || typeof body.title !== 'string') {
          set.status = 400
          return { error: 'title is required' }
        }
        return service.create(user.id, {
          title: body.title,
          content: typeof body.content === 'string' ? body.content : undefined,
        })
      })

      // Protected: update own post
      .put('/api/posts/:id', { auth: true }, async ({ user, params, body, set }) => {
        const post = await service.update(user.id, params.id, {
          title: typeof body.title === 'string' ? body.title : undefined,
          content: typeof body.content === 'string' ? body.content : undefined,
        })
        if (!post) {
          set.status = 404
          return { error: 'Post not found or not owned by you' }
        }
        return post
      })

      // Protected: delete own post
      .delete('/api/posts/:id', { auth: true }, async ({ user, params, set }) => {
        const deleted = await service.delete(user.id, params.id)
        if (!deleted) {
          set.status = 404
          return { error: 'Post not found or not owned by you' }
        }
        return { success: true }
      }) as ReturnType<typeof Elysia.prototype.use>,
  })
}
