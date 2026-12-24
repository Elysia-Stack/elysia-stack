# Better Auth 技术审计报告（修订版）

## 审计日期

2026-12-23（初版）→ 2026-12-24（修订）

## 修订说明

根据用户审查反馈，补充调查以下内容：
1. Migration API 公开性验证
2. Auth Context 来源区分
3. Database 生命周期与所有权
4. Native BetterAuthOptions 透传设计
5. 跨 Module Macro 行为验证

---

## 一、Migration API 调查

### 1.1 公开 API 确认

**结论：✅ 存在公开 Migration API**

`better-auth` 在 `package.json` 的 `exports` 字段中明确导出：

```json
"./db/migration": {
  "dev-source": "./src/db/get-migration.ts",
  "types": "./dist/db/get-migration.d.mts",
  "default": "./dist/db/get-migration.mjs"
}
```

**Import 路径：**

```typescript
import { getMigrations, UnsafeMigrationError } from "better-auth/db/migration"
```

这是正式的公开导出，不是内部路径。

### 1.2 API 签名

```typescript
function getMigrations(
  config: BetterAuthOptions,
  options?: { throwOnUnsafe?: boolean }
): Promise<{
  toBeCreated: { table: string; fields: Record<string, DBFieldAttribute>; order: number }[]
  toBeAdded: { table: string; fields: Record<string, DBFieldAttribute>; order: number }[]
  toBeAddedIndexes: { table: string; index: ResolvedDBTableIndex; name: string }[]
  unsafeChanges: string[]
  schemaProblems: string[]
  runMigrations: () => Promise<void>
  compileMigrations: () => Promise<string>
}>
```

### 1.3 使用示例

```typescript
import { betterAuth } from "better-auth"
import { getMigrations } from "better-auth/db/migration"
import { Database } from "bun:sqlite"

const db = new Database("./auth.db")

const authOptions = {
  database: db,
  emailAndPassword: { enabled: true },
  secret: process.env.AUTH_SECRET!,
}

// Preview migrations (dry-run)
const { toBeCreated, toBeAdded, compileMigrations } = await getMigrations(authOptions)
console.log("Tables to create:", toBeCreated.map(t => t.table))
console.log("SQL preview:", await compileMigrations())

// Execute migrations
const { runMigrations } = await getMigrations(authOptions)
await runMigrations()
```

### 1.4 CLI Bun 兼容性

**结论：⚠️ 部分可用，但编程 API 更可靠**

- CLI 使用 `c12` + `jiti` 加载配置，走 Node.js 模块解析
- 不支持 `bun:sqlite` import（jiti 无法解析 Bun 内置模块）
- 无 `--runtime bun` 参数
- 不能传入已创建的 auth instance

**推荐：** 在 Bun 环境中直接使用编程 API `getMigrations`，跳过 CLI。

### 1.5 版本稳定性评估

| 指标 | 状态 | 说明 |
|------|------|------|
| 公开导出 | ✅ | package.json exports 显式声明 |
| JSDoc 文档 | ✅ | 完整注释，含 @throws |
| 命名错误类 | ✅ | UnsafeMigrationError 可精确捕获 |
| 官方示例 | ✅ | Cloudflare D1 + Hono 文档中有使用 |
| 版本阶段 | ⚠️ | 1.x 快速迭代期，minor 版本可能有变化 |

**风险缓解策略：**

1. 锁定 `better-auth` 到 `~1.7.x` 范围
2. 监控 changelog 中 `get-migration.ts` 相关变更
3. 优先使用 `compileMigrations()` 获取 SQL，比 `runMigrations()` 行为更稳定
4. 升级时运行迁移测试验证兼容性

### 1.6 之前使用的内部路径对比

| 方式 | 路径 | 状态 |
|------|------|------|
| ❌ 旧（内部） | `better-auth/dist/context/init.mjs` | 非公开，不应使用 |
| ✅ 新（公开） | `better-auth/db/migration` | 正式导出，推荐使用 |

---

## 二、Auth Context 来源区分

### 2.1 三种不同的 "Auth" 概念

| 概念 | 来源 | 生命周期 | 用途 |
|------|------|----------|------|
| BetterAuth Instance | InferDI Provider | Application singleton | 调用 auth.api.* |
| User + Session | Elysia Request Context | Per-request | 当前请求的认证信息 |
| Auth Config | InferDI Provider | Application singleton | 配置参数 |

### 2.2 不应存在的 API

```typescript
// ❌ 不要这样设计
useAuth() // 来源不明确：是 instance？还是 user/session？
```

### 2.3 推荐的 API 分离

```typescript
// InferDI Provider — 获取 BetterAuth instance
const auth = container.get(AUTH_INSTANCE_KEY) as AuthInstance
await auth.api.getSession({ headers })

// Elysia Macro — 获取当前请求的 user/session
.get("/protected", { auth: true }, ({ user, session }) => {
  // user 和 session 来自 macro derive，per-request 隔离
})

// 业务代码中访问 auth instance（通过 DI）
defineProvider({
  key: 'user.service',
  deps: [AUTH_INSTANCE_KEY],
  useAsyncFactory: async (auth) => {
    return { getUser: (id) => auth.api.getUserById({ id }) }
  },
})
```

### 2.4 为什么不用全局 useAuth()

- InferDI 的 provider 是 application-scoped，不是 request-scoped
- Elysia 的 request context 只在 handler/derive 中可用
- 混合两者会导致语义混乱和并发问题
- Better Auth instance 本身是无状态的，可以安全地作为 singleton
- User/Session 必须从 request headers 解析，天然属于 request scope

---

## 三、Database 生命周期与所有权

### 3.1 两种数据库连接模式

| 模式 | 谁创建 | 谁关闭 | 适用场景 |
|------|--------|--------|----------|
| 用户传入实例 | 用户 | 用户 | 共享连接、外部管理 |
| 模块创建实例 | AuthModule | AuthModule.onClose | 独立部署、简单配置 |

### 3.2 Better Auth 对 Database 的处理

经源码分析确认：

1. **Better Auth 不会关闭传入的 Database 实例**
   - 测试代码注释："The caller is responsible for calling `server.close()`"
   - 内部只创建 Kysely wrapper，不调用 `.close()`

2. **Better Auth 不会复制 Database 连接**
   - `createKyselyAdapter(config)` 接收原始 Database 实例
   - 包装为 Kysely 查询构建器，但底层连接不变

3. **Better Auth 不持有 Database 引用超出 adapter 生命周期**
   - Adapter 在 auth instance 创建时初始化
   - 无显式 destroy/dispose 方法

### 3.3 所有权模型实现

```typescript
interface AuthConfig {
  // 模式 A：传入实例
  database: Database
  
  // 模式 B：传入路径（模块创建并拥有）
  databasePath: string
}

// onClose 逻辑
onClose: async (container) => {
  const config = container.get(AUTH_CONFIG_KEY) as AuthConfig
  // 仅当模块自己创建了 Database 时才关闭
  if (config.databasePath && ownedDbInstance) {
    ownedDbInstance.close()
  }
  // 用户传入的实例不由我们关闭
}
```

### 3.4 配置接口中的体现

```typescript
// 二选一，互斥
type AuthDatabaseConfig =
  | { database: Database; databasePath?: never }
  | { databasePath: string; database?: never }
```

---

## 四、Native BetterAuthOptions 透传

### 4.1 设计原则

**不重复发明 Better Auth 已有配置字段。**

Better Auth 的 `BetterAuthOptions` 已经包含：
- `secret`
- `database`
- `baseURL` / `basePath`
- `emailAndPassword`
- `plugins`
- `rateLimit`
- `advanced`
- `session`
- 等等...

### 4.2 推荐配置接口

```typescript
import type { BetterAuthOptions } from "better-auth"

interface AuthModuleConfig {
  /**
   * Better Auth native options.
   * Passed directly to betterAuth() without modification.
   */
  options: BetterAuthOptions
  
  /**
   * Auto-run migrations on module init.
   * @default true
   */
  autoMigrate?: boolean
  
  /**
   * Logger instance for auth events.
   * Optional integration with @elysia-stack/logger.
   */
  logger?: Logger
}
```

### 4.3 使用示例

```typescript
import { createAuthModule } from "@elysia-stack/auth"
import { Database } from "bun:sqlite"

const AuthModule = createAuthModule({
  options: {
    secret: process.env.AUTH_SECRET!,
    database: new Database("./auth.db"),
    emailAndPassword: { enabled: true },
    baseURL: "http://localhost:3000",
    // All other BetterAuthOptions available
  },
  autoMigrate: true,
})
```

### 4.4 为什么不包装 BetterAuthOptions

| 方式 | 优点 | 缺点 |
|------|------|------|
| 包装字段 | 可添加验证 | 需同步维护，易过时 |
| 透传 options | 零维护，完整类型 | 少一层抽象 |
| 混合 | 兼顾 | 复杂度高 |

Better Auth 处于活跃开发期，配置字段频繁变化。透传是最安全的策略。

Elysia-Stack 特有的关注点（autoMigrate、logger）放在外层，不与 BetterAuthOptions 混淆。

---

## 五、跨 Module Macro 行为验证

### 5.1 Macro 传播机制

**结论：✅ Macro 可以跨 Module 工作**

从 `core/src/application.ts:143-147`：

```typescript
for (const mod of sortedModules) {
  if (mod.routes) {
    elysiaApp.use(mod.routes())
  }
}
```

所有 module 的 routes 通过 `.use()` 依次合并到主 Elysia 实例。Macro 定义存储在 `~ext.macro` 中，当后续 module 的路由被 `.use()` 时，Elysia 在主 app 的 macro table 中查找匹配的 macro。

**前提条件：** Auth Module 必须先于使用它的 Module 注册。这由 `sortModules()` 的拓扑排序保证——如果业务 module 声明 `imports: ['auth']`，auth module 会先注册。

### 5.2 derive 生命周期

**结论：✅ Per-request 执行，并发隔离**

- derive 在每个请求的 `beforeHandle` 阶段重新计算
- 每个请求有独立的 context 对象
- 并发请求之间 derive 结果完全隔离

### 5.3 401 处理

**结论：✅ status(401) 立即短路，handler 不执行**

当 derive 返回 `status(401)` 时：
1. 响应被设置为 401
2. 后续 beforeHandle hooks 被跳过
3. handler 被跳过
4. 直接进入 afterHandle/mapResponse

这是安全的短路机制。

### 5.4 Hook 执行顺序

完整请求生命周期：

```
parse → transform → derive/resolve → beforeHandle → handler → afterHandle → mapResponse → afterResponse
```

Auth macro 的 derive 在业务 handler 之前执行，符合预期。

### 5.5 类型推导问题

**问题：** 业务 module 的 `routes()` 返回独立的 `new Elysia()` 实例，该实例上没有 auth macro 的类型信息。

```typescript
// 业务 module 中
routes: () => new Elysia()
  .get("/protected", ({ user }) => user, { auth: true })
//                  ^? TypeScript 可能推导为 unknown
```

**解决方案：** Auth Module 导出一个 Elysia plugin 实例，业务 module 在其 routes 中先 `.use()` 它：

```typescript
// auth module 导出
export const authPlugin = new Elysia({ name: "auth-plugin" })
  .macro({ auth: { derive: ... } })

// 业务 module
routes: () => new Elysia()
  .use(authPlugin)  // 类型传播
  .get("/protected", ({ user }) => user, { auth: true })
//                  ^? 正确推导
```

### 5.6 是否需要修改 Core

**结论：❌ 不需要**

跨 Module Macro 可以通过现有架构实现：
- Module 排序由 `sortModules()` 保证
- Macro 传播由 Elysia `.use()` 原生支持
- 类型问题通过导出 plugin 实例解决

无需修改 Core 的 Module/Provider/Application 逻辑。

---

## 六、总结与建议

### 可行的设计方向

1. **Migration**: 使用公开 API `better-auth/db/migration`，锁定 `~1.7.x`
2. **Context**: 分离 InferDI provider（instance）和 Elysia request context（user/session）
3. **Database**: 支持传入实例或路径，明确所有权，onClose 只关闭自创建的
4. **Config**: 透传 `BetterAuthOptions`，Elysia-Stack 特有配置放外层
5. **Macro**: 导出 authPlugin 供业务 module `.use()`，保证类型推导

### 风险清单

| 风险 | 级别 | 缓解措施 |
|------|------|----------|
| getMigrations API 变化 | 中 | 锁定 minor 版本，升级时测试 |
| Elysia 2 RC macro API 变化 | 中 | 关注 Elysia 正式版发布 |
| 跨 Module 类型推导不完整 | 低 | 导出 authPlugin，文档说明用法 |
| Better Auth 内部 Kysely 包装泄漏 | 低 | 不直接访问 adapter，只用 public API |

### 下一步

更新 AUTH_ARCHITECTURE.md 和 AUTH_API_DESIGN.md，反映以上调查结论。
