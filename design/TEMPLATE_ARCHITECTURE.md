# Template Architecture — 两个官方模板

> 状态：设计稿（Phase 10 Step 2），尚未实施。
> 第一版只提供两个模板：API Starter 与 Fullstack Backend。不增加第三个。

## 1. 设计原则

1. **只使用当前 Public API。** 模板代码是用户的第一份教材，也是 API 的回归测试。出现废弃写法即视为模板缺陷。
2. **基于 Phase 9 已验证的架构。** Fullstack 模板的认证与数据库集成沿用 `ecosystem-validation-app` 的实现方式，只修复审计发现的问题。
3. **不重新实现 Auth / ORM / DI / 配置加载。** Better Auth、Drizzle、InferDI、Core Configuration 各司其职，模板只做接线。
4. **资源所有权明确。** SQLite 连接由入口创建、由入口关闭；Better Auth 与 Drizzle 都不关闭连接。
5. **不引入无关功能。** 不带 CORS、Rate Limit、邮件验证、OAuth、测试脚手架。
6. **不写 `any`。** 需要类型断言的地方集中在一个 helper 里。

## 2. 两个模板共有的约定

### 2.1 入口与文件职责

```text
src/app.ts    组合根：createApp() 返回 AppHandle，不产生副作用，不 listen
src/index.ts  进程入口：加载配置 → 准备资源 → listen → 优雅关闭
```

CLI 的 `dev` / `build` / `start` 默认入口改为：显式参数 > `src/index.ts` > `src/app.ts`（兼容旧项目）。详见 `CLI_TEMPLATE_DESIGN.md` §10。

### 2.2 配置

两个模板使用同一模式：入口调用一次 Core 的 `loadConfig()`，把结果作为 `config` 传给 `defineApp()`。

```ts
// src/index.ts
const config = await loadConfig({ configDir: './config', schema: AppConfigSchema })
const app = createApp(config)
await app.listen()
```

```ts
// src/app.ts
export function createApp(config: Readonly<AppConfig>): AppHandle {
  return defineApp({ modules: [...], config })
}
```

已实测：`defineApp({ config })` 可用，不传 `configOptions` 时 Core 不会二次加载配置文件；配置值（如 `server.port`）正常生效。Fullstack 模板必须在应用初始化前拿到配置（迁移要用数据库路径和密钥），所以两个模板统一用这个模式。

### 2.3 依赖注入

Provider 通过 `defineProvider` 声明，路由处理器从请求作用域解析：

```ts
// src/shared/di.ts
interface DiContext {
  di: { scope: { get(key: string): unknown } }
}

export function resolve<T>(ctx: DiContext, key: string): T {
  return ctx.di.scope.get(key) as T
}
```

已实测：

- 处理器上下文提供 `ctx.di.scope`，`ctx.di.scope.get(key)` 可解析 singleton provider。
- `useFactory` 收到的是 resolver 对象 `{ get, has }`，需要自己调用 `get(depKey)`。
- `useAsyncFactory` 收到的是按 `deps` 顺序解析后的值。
- 对 async factory 注册的 provider，`ctx.di.scope.get()` 在探针中返回的不是已解析值（JSON 序列化为 `{}`）。模板只使用同步 provider（`useValue` / `useFactory`）；异步 provider 应使用 `getAsync`，实施时验证。

模板的 `resolve` helper 是否与 Elysia 上下文类型结构兼容，需要在实施时验证。若不兼容，只允许在这一处使用 `as unknown as DiContext`，不允许 `any`。

### 2.4 请求校验

使用 Elysia 的 TypeBox（`t`），写在路由的选项对象里，与 `auth: true` 宏并列：

```ts
.post('/api/posts', { auth: true, body: CreatePostSchema }, handler)
```

已实测：此写法在 Elysia 2.0.0-rc.7 下有效。**执行顺序是 body 校验先于 auth 宏**：未登录且 body 非法时返回 422，而不是 401。文档与测试必须按此行为编写。

### 2.5 通用文件

| 文件 | 内容 |
|---|---|
| `tsconfig.json` | `target`/`module` ESNext、`moduleResolution: bundler`、`strict`、`noUncheckedIndexedAccess`、`skipLibCheck`、`types: ["bun"]`；`include` 覆盖 `src`、`config`、`drizzle.config.ts` |
| `.env.example` | 全部环境变量及说明，不含真实密钥 |
| `.gitignore` | `node_modules`、`dist`、`.env`、`*.db`、`*.db-wal`、`*.db-shm`、`data/` |
| `package.json` | `"type": "module"`、`private: true`、全部依赖精确版本 |
| `README.md` | 项目简介、命令、目录说明、下一步 |

### 2.6 脚本

| 脚本 | 命令 |
|---|---|
| `dev` | `elysia-stack dev` |
| `build` | `elysia-stack build` |
| `start` | `elysia-stack start` |
| `typecheck` | `bun x tsc --noEmit` |

`@elysia-stack/cli` 作为 devDependency 精确版本安装，因此 `bun dev`、`bun build`、`bun start` 在 `bun install` 后直接可用。

当前 hello 模板的 `build` / `start` 脚本调用 `elysia-stack`，但模板没有把 CLI 列为依赖 —— 这是现有缺陷，Phase 10 必须修正。

---

## 3. Template A：API Starter

### 3.1 目录

```text
my-api/
├── src/
│   ├── modules/
│   │   └── health/
│   │       ├── index.ts        # HealthModule：provider + 生命周期
│   │       └── routes.ts       # Elysia 路由
│   ├── shared/
│   │   └── di.ts               # resolve helper
│   ├── config/
│   │   └── schema.ts           # TypeBox 配置 schema
│   ├── app.ts
│   └── index.ts
├── config/
│   ├── default.ts
│   ├── development.ts
│   └── production.ts
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

### 3.2 展示的能力

| 能力 | 体现位置 |
|---|---|
| Application | `src/app.ts` 的 `defineApp` |
| Module | `HealthModule`（`defineModule`） |
| Provider 注入 | `HEALTH_SERVICE_KEY`，`useFactory` + `deps: ['app.config']` |
| 配置读取 | `config/*.ts` + `loadConfig` + schema 校验 |
| 日志 | `createLoggerModule` + 处理器内 `useLogger('health')` |
| Health Check | `GET /health` |
| 最小 HTTP API | `GET /api/info`（返回环境、版本、启动时间） |

### 3.3 关键代码草图

```ts
// src/modules/health/index.ts
import { defineModule, defineProvider } from '@elysia-stack/core'
import type { AppModule } from '@elysia-stack/core'
import { createHealthRoutes } from './routes.js'

export const HEALTH_SERVICE_KEY = 'health.service'

export interface HealthService {
  check(): { status: 'ok'; uptime: number; environment: string }
  info(): { name: string; version: string; environment: string }
}

export const HealthModule: AppModule = defineModule({
  name: 'health',

  providers: [
    defineProvider({
      key: HEALTH_SERVICE_KEY,
      deps: ['app.config'],
      useFactory: (resolver: { get(key: string): unknown }) => {
        const config = resolver.get('app.config') as AppConfig
        const environment = process.env.NODE_ENV ?? 'development'
        return {
          check: () => ({ status: 'ok', uptime: process.uptime(), environment }),
          info: () => ({ name: config.name, version: config.version, environment }),
        } satisfies HealthService
      },
    }),
  ],

  routes: () => createHealthRoutes(),
})
```

```ts
// src/modules/health/routes.ts
import { Elysia } from 'elysia'
import { useLogger } from '@elysia-stack/logger'
import { resolve } from '../../shared/di.js'
import { HEALTH_SERVICE_KEY, type HealthService } from './index.js'

export function createHealthRoutes() {
  return new Elysia({ name: 'health' })
    .get('/health', (ctx) => {
      const logger = useLogger('health')
      const service = resolve<HealthService>(ctx, HEALTH_SERVICE_KEY)
      logger.debug('health check')
      return service.check()
    })
    .get('/api/info', (ctx) => resolve<HealthService>(ctx, HEALTH_SERVICE_KEY).info())
}
```

### 3.4 依赖

| dependencies | devDependencies |
|---|---|
| `@elysia-stack/core` | `@elysia-stack/cli` |
| `@elysia-stack/logger` | `@types/bun` |
| `elysia` | `typescript` |

全部精确版本。InferDI 由 Core 传递依赖提供，模板不直接依赖它，也不直接使用 InferDI API。

### 3.5 配置

```ts
// config/default.ts
export default {
  name: 'my-api',
  version: '0.1.0',
  server: { port: 3000, host: '0.0.0.0' },
  log: { level: 'info' },
}

// config/development.ts
export default { log: { level: 'debug' } }

// config/production.ts
export default { log: { level: 'info' } }
```

`SERVER_PORT`、`SERVER_HOST` 由 Core 的环境变量覆盖逻辑处理。

---

## 4. Template B：Fullstack Backend

### 4.1 目录

```text
my-app/
├── src/
│   ├── modules/
│   │   ├── auth/
│   │   │   ├── index.ts        # createAppAuthModule → AuthModule
│   │   │   └── options.ts      # buildAuthOptions（模块与迁移共用）
│   │   └── posts/
│   │       ├── index.ts        # createPostsModule
│   │       ├── posts.schema.ts # TypeBox 请求 schema
│   │       ├── posts.repository.ts
│   │       ├── posts.service.ts
│   │       └── posts.routes.ts
│   ├── database/
│   │   ├── schema/
│   │   │   ├── index.ts
│   │   │   └── posts.ts
│   │   ├── drizzle.ts          # createDatabase(path) → { sqlite, db }
│   │   ├── migrate.ts          # runMigrations
│   │   └── migrate-cli.ts      # bun run db:migrate
│   ├── config/
│   │   └── schema.ts
│   ├── shared/
│   │   └── di.ts
│   ├── app.ts
│   └── index.ts
├── drizzle/
│   ├── meta/
│   └── 0000_initial.sql
├── drizzle.config.ts
├── config/
│   ├── default.ts
│   ├── development.ts
│   └── production.ts
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

### 4.2 启动顺序（必须满足）

```text
加载配置
     │
     ▼
创建 SQLite 连接（调用者所有）
     │
     ▼
Better Auth Migration
     │
     ▼
Drizzle Migration        ← 串行，前者失败则不执行后者
     │
     ▼
defineApp → 模块初始化（providers → routes → onInit）
     │
     ▼
Application Ready
     │
     ▼
HTTP Listen
```

两套迁移都在 `app.listen()` **之前**完成。迁移失败时入口关闭 SQLite 连接、以非零退出码结束，不启动 HTTP。

### 4.3 迁移策略

```ts
// src/database/migrate.ts
import { getMigrations } from 'better-auth/db/migration'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import type { BetterAuthOptions } from 'better-auth'
import type { DrizzleDb } from './drizzle.js'

export interface RunMigrationsInput {
  authOptions: BetterAuthOptions
  db: DrizzleDb
  migrationsFolder: string
}

export async function runMigrations(input: RunMigrationsInput): Promise<void> {
  const migration = await getMigrations(input.authOptions)

  if (migration.unsafeChanges.length > 0) {
    throw new Error(`Unsafe Better Auth migration changes:\n  - ${migration.unsafeChanges.join('\n  - ')}`)
  }

  await migration.runMigrations()
  await migrate(input.db, { migrationsFolder: input.migrationsFolder })
}
```

| 关注点 | 设计 |
|---|---|
| Better Auth 迁移 | 公共 API `getMigrations`（`better-auth/db/migration`），不碰内部路径 |
| Auth 模块的 `autoMigrate` | 设为 `false`，迁移顺序完全由入口控制，避免与 Drizzle 顺序不确定 |
| options 一致性 | 模块与迁移共用 `buildAuthOptions()` 产出的同一个 options 对象 |
| Drizzle 迁移 | `drizzle-kit generate` 产出 SQL；运行时 `migrate()` |
| 迁移目录 | 配置项 `database.migrationsDir`，相对 **cwd**（项目根）。不基于 `import.meta.dirname`，否则 dev（`src/database/`）与 build（`dist/`）层级不同会解析到不同位置 |
| 生产环境 | `config/production.ts` 设 `migrateOnStart: false`，由 `bun run db:migrate` 作为独立 Job 先执行 |
| 幂等 | 两套迁移都可重复执行 |

`src/database/migrate-cli.ts` 是独立入口：加载配置 → 打开连接 → `runMigrations` → `finally` 关闭连接。它是生产环境预留的迁移 Job 入口。

### 4.4 Better Auth 单实例

要求：整个 Application 只有一个 Better Auth 实例；不通过全局可变变量共享；多 Application 相互隔离。

现状：`createAuthModule()` 内部调用 `betterAuth()` 创建实例并注册为 provider，但不向调用方暴露。Phase 9 因此在入口又创建了第二个实例（审计已标记为遗留问题）。

设计：**为 `@elysia-stack/auth` 增加一个只读属性**，把模块已经拥有的实例暴露出来。这是加法式变更，不改变 `AppModule` 接口，不影响现有调用方：

```ts
// packages/auth/src/auth.ts（拟变更）
export type AuthModule = AppModule & { readonly instance: AuthInstance }

export function createAuthModule(config: AuthModuleConfig): AuthModule {
  const authInstance = betterAuth(config.options)
  return defineModule({ /* 现有内容 */ }) as AuthModule & { instance: AuthInstance }
}
```

更干净的实现是在返回对象上附加 `instance`（`Object.defineProperty` 或展开），避免 `as` 断言。

模板用法：

```ts
// src/modules/auth/index.ts
export function createAppAuthModule(input: CreateAppAuthModuleInput): AuthModule {
  return createAuthModule({
    options: buildAuthOptions(input),
    autoMigrate: false,
    logger: input.logger,
  })
}
```

```ts
// src/app.ts
const AuthModule = createAppAuthModule({ database: sqlite, secret: config.auth.secret, baseURL: config.auth.baseURL, logger })
const PostsModule = createPostsModule({ auth: AuthModule.instance, db, imports: [AuthModule] })

return defineApp({
  modules: [LoggerModule, AuthModule, PostsModule],
  config,
})
```

- 实例由 `createAuthModule` 创建一次，HTTP handler（`.mount(authInstance.handler)`）与业务 auth guard（`createAuthPlugin(AuthModule.instance)`）使用同一个。
- 每次调用 `createAppAuthModule()` 产生独立实例，多 Application 天然隔离，无全局状态。
- 这是 `@elysia-stack/auth` 的改动（不是 Core）。**已确认。**

### 4.5 认证 Schema 与业务 Schema 分离

| 归属 | 表 | 迁移 |
|---|---|---|
| Better Auth | `user`、`session`、`account`、`verification` | `getMigrations` |
| Drizzle | `posts` | `drizzle-kit generate` + `migrate()` |

业务表通过 `user_id` 字段关联 `user.id`，不建外键（SQLite 默认不启用外键，且跨迁移系统建约束会把两套迁移耦合起来）。`src/database/schema/` 只放业务表。

### 4.6 Repository / Service / Routes

```ts
// src/modules/posts/posts.repository.ts —— 只做数据访问
export interface PostsRepository {
  list(): Post[]
  findById(id: string): Post | null
  findOwned(id: string, userId: string): Post | null
  insert(input: NewPost): Post
  updateOwned(id: string, userId: string, patch: PostPatch): Post | null
  deleteOwned(id: string, userId: string): boolean
}

export function createPostsRepository(db: DrizzleDb): PostsRepository
```

```ts
// src/modules/posts/posts.service.ts —— 业务规则与所有权
export interface PostsService {
  list(): Post[]
  getById(id: string): Post | null
  create(userId: string, input: CreatePostInput): Post
  update(userId: string, id: string, input: UpdatePostInput): Post | null
  remove(userId: string, id: string): boolean
}
```

所有权在 repository 的 `where` 条件里强制（`and(eq(posts.id, id), eq(posts.userId, userId))`），不依赖路由层判断。操作他人数据返回 `null` / `false`，路由转 404 —— 与 Phase 9 验证过的行为一致，不泄露资源是否存在。

```ts
// src/modules/posts/posts.routes.ts
export function createPostsRoutes(auth: Pick<AuthInstance, 'api'>) {
  return new Elysia({ name: 'posts' })
    .use(createAuthPlugin(auth))
    .get('/api/posts', (ctx) => resolve<PostsService>(ctx, POSTS_SERVICE_KEY).list())
    .get('/api/posts/:id', ({ params, status, ...ctx }) => { /* 404 或 post */ })
    .post('/api/posts', { auth: true, body: CreatePostSchema }, ({ user, body, ...ctx }) => ...)
    .put('/api/posts/:id', { auth: true, params: PostParamsSchema, body: UpdatePostSchema }, ...)
    .delete('/api/posts/:id', { auth: true, params: PostParamsSchema }, ...)
}
```

路由从请求作用域解析 `PostsService`（与 API Starter 同一模式），不通过闭包捕获 service 实例。

### 4.7 API

| Method | Path | Auth | 说明 |
|---|---|---|---|
| POST | `/api/auth/sign-up/email` | ❌ | Better Auth 注册 |
| POST | `/api/auth/sign-in/email` | ❌ | Better Auth 登录 |
| POST | `/api/auth/sign-out` | ✅ | 登出 |
| GET | `/api/auth/get-session` | ❌ | 当前会话 |
| GET | `/health` | ❌ | Health Check |
| GET | `/api/posts` | ❌ | 列表 |
| GET | `/api/posts/:id` | ❌ | 详情 |
| POST | `/api/posts` | ✅ | 创建 |
| PUT | `/api/posts/:id` | ✅ | 修改自己的 |
| DELETE | `/api/posts/:id` | ✅ | 删除自己的 |

### 4.8 配置与密钥

```ts
// config/default.ts
export default {
  server: { port: 3000, host: '0.0.0.0' },
  database: {
    path: process.env.DB_PATH ?? './data/app.db',
    migrationsDir: './drizzle',
    migrateOnStart: true,
  },
  auth: {
    secret: process.env.AUTH_SECRET ?? '',
    baseURL: process.env.AUTH_BASE_URL ?? 'http://localhost:3000',
  },
  log: { level: 'info' },
}

// config/development.ts
export default { log: { level: 'debug' }, database: { migrateOnStart: true } }

// config/production.ts
const secret = process.env.AUTH_SECRET
if (!secret || secret.length < 32) {
  throw new Error('AUTH_SECRET is required in production and must be at least 32 characters')
}
export default { log: { level: 'info' }, database: { migrateOnStart: false } }
```

| 关注点 | 设计 |
|---|---|
| `.env.example` | 列出 `SERVER_PORT`、`SERVER_HOST`、`DB_PATH`、`AUTH_SECRET`、`AUTH_BASE_URL`、`NODE_ENV` |
| 开发密钥 | CLI 创建项目时生成 `.env`，写入随机 `AUTH_SECRET`（≥ 32 字符），并打印提示。`.env` 已被 `.gitignore` 忽略 |
| 生产密钥 | 必须由环境显式提供；缺失或过短时 `config/production.ts` 直接抛错 |
| 生产随机密钥 | 禁止。模板中不存在任何「生产环境随机生成密钥」的代码路径 |
| 丢失 `.env` | `bun run setup` 从 `.env.example` 重新生成并写入新密钥（脚本位于模板的 `scripts/setup.ts`） |
| `baseURL` | 开发环境默认 `http://localhost:<port>`；生产环境必须提供 `AUTH_BASE_URL` |

### 4.9 依赖

| dependencies | devDependencies |
|---|---|
| `@elysia-stack/core` | `@elysia-stack/cli` |
| `@elysia-stack/logger` | `drizzle-kit` |
| `@elysia-stack/auth` | `@types/bun` |
| `elysia` | `typescript` |
| `better-auth` | |
| `drizzle-orm` | |

全部精确版本。`better-auth` 是直接依赖：模板自己调用 `getMigrations`。

### 4.10 脚本

| 脚本 | 命令 |
|---|---|
| `dev` | `elysia-stack dev` |
| `build` | `elysia-stack build` |
| `start` | `elysia-stack start` |
| `typecheck` | `bun x tsc --noEmit` |
| `db:generate` | `drizzle-kit generate` |
| `db:migrate` | `bun src/database/migrate-cli.ts` |
| `setup` | `bun scripts/setup.ts` |

`drizzle/0000_initial.sql` 随模板提供，开发者只有修改 schema 后才需要 `db:generate`。

---

## 5. Phase 9 复用映射

| Phase 9 文件 | 模板位置 | 改动 |
|---|---|---|
| `src/database/schema/posts.ts` | `src/database/schema/posts.ts` | 无 |
| `src/database/schema/index.ts` | `src/database/schema/index.ts` | 无（保持无扩展名导入，drizzle-kit 需要） |
| `src/database/drizzle.ts` | `src/database/drizzle.ts` | 精简为 `createDatabase(path)` |
| `src/modules/posts/index.ts` | 拆为 `posts.{schema,repository,service,routes}.ts` + `index.ts` | 引入 repository 层；路由改为从 DI 解析 service；TypeBox 校验替代手工校验 |
| `src/app.ts` | `src/app.ts` + `src/index.ts` | 拆出进程入口；配置改用 `loadConfig`；单实例 auth；迁移前置 |
| `drizzle.config.ts` | `drizzle.config.ts` | 无 |
| `drizzle/0000_*.sql` | `drizzle/0000_initial.sql` | 重命名 |
| — | `src/database/migrate.ts`、`migrate-cli.ts` | 新增 |
| — | `src/modules/auth/`、`src/config/schema.ts`、`src/shared/di.ts`、`scripts/setup.ts` | 新增 |

审计发现的问题逐项对应：

| Phase 9 问题 | 模板中的处理 |
|---|---|
| 双 Better Auth 实例 | `AuthModule.instance` 单实例（§4.4） |
| Drizzle 迁移在 listen 之后 | 两套迁移都在 listen 之前（§4.2） |
| 硬编码 AUTH_SECRET | 环境变量 + 开发密钥生成 + 生产校验（§4.8） |
| 未使用 Core 配置系统 | `loadConfig` + schema（§2.2） |
| `require('better-auth')` | 全部 ESM 静态导入 |
| 无 health check | `GET /health` |
| 无输入校验 | TypeBox schema |
| 无优雅关闭 | 入口注册 SIGINT / SIGTERM，关闭 app 后关闭 SQLite |

---

## 6. 明确不做

| 不做 | 理由 |
|---|---|
| CORS、Rate Limit | 可选能力，不增加默认复杂度 |
| 邮件验证、OAuth、社交登录 | Better Auth 的可选能力，与模板目标无关 |
| 外键约束 | 避免把两套迁移系统耦合 |
| Redis、队列、缓存 | 超出模板范围 |
| 模板内的测试文件 | 生成测试由仓库脚本负责；模板保持最小 |
| Docker / 部署配置 | 属于 Guides 内容 |
| 第三个模板 | 第一版只有两个 |

## 7. 实施期验证项

| # | 待验证 | 依据 |
|---|---|---|
| 1 | `resolve()` helper 与 Elysia 上下文类型的结构兼容性 | 探针用 `Record<string, unknown>` 标注，未验证类型兼容 |
| 2 | `status(404, body)` 在 Elysia 2.0 的签名 | Phase 9 用的是 `set.status` |
| 3 | `loadConfig` 对嵌套必填对象的 schema 校验 | 探针未使用 schema；Core 在 `typebox/value` 不可用时会静默跳过校验 |
| 4 | `AuthModule.instance` 的实现方式（避免 `as` 断言） | 拟变更 |
| 5 | Drizzle bun-sqlite 同步调用（不 `await`）的返回类型 | Phase 9 代码全部 `await` |
| 6 | `better-auth` 作为模板直接依赖时 `getMigrations` 的行为 | Phase 9 在验证应用中已验证，模板为同样用法 |
| 7 | Production build 后以 cwd 解析 `./drizzle` | 设计如此，需实测 |
| 8 | `drizzle-kit generate` 在模板 schema 下产出与随附 SQL 一致 | 实施时重新生成并比对 |
