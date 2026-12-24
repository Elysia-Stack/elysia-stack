# Auth Architecture（修订版）

## 概述

`@elysia-stack/auth` 使用 [Better Auth](https://better-auth.com) 作为认证引擎，通过公开 API 集成，提供完整的身份验证能力。

## 选型理由

| 方案 | 优点 | 缺点 | 决策 |
|------|------|------|------|
| Better Auth | 功能完整、Elysia 集成、Session/OAuth/插件 | 需要 SQL DB | ✅ **选用** |
| jose + 自管理 | 轻量、无 DB 依赖 | 需手写 session/user/OAuth | ❌ 过重 |
| Lucia | - | 已归档 | ❌ |

## 边界定义

| 概念 | 归属 | 说明 |
|------|------|------|
| Authentication | @elysia-stack/auth | Better Auth 处理 |
| Authorization | 业务应用 | RBAC/权限由业务实现 |
| User Model | Better Auth | 内置 user/session/account 表 |
| Database | bun:sqlite / PostgreSQL | Better Auth 直接管理 |
| Session | Better Auth | Cookie-based session |
| Password Hashing | Better Auth | 内置安全算法 |
| Logging | @elysia-stack/logger | 可选注入 |

**重要：** @elysia-stack/auth **不依赖** @elysia-stack/database。Better Auth 需要真实 SQL 数据库。

---

## 架构

```
AuthModule
├── Providers
│   ├── 'auth.config'      ← AuthModuleConfig (options + autoMigrate + logger)
│   └── 'auth.instance'    ← BetterAuth instance (singleton)
├── Elysia Plugin
│   └── authPlugin          ← 导出的 Elysia plugin，包含 macro 定义
├── Module Lifecycle
│   ├── onInit
│   │   ├── Validate config (secret required in production)
│   │   ├── Create Database instance (if databasePath provided)
│   │   ├── Run migrations via getMigrations() (if autoMigrate)
│   │   └── Create BetterAuth instance via betterAuth(options)
│   └── onClose
│       └── Close Database (only if module created it)
└── Public API
    ├── createAuthModule(config)
    ├── authPlugin              ← Elysia plugin for .use()
    ├── AUTH_CONFIG_KEY         ← Provider key
    └── AUTH_INSTANCE_KEY       ← Provider key
```

---

## Context 模型

### 三层分离

```
┌─────────────────────────────────────────────────────┐
│ Application Scope (InferDI)                         │
│                                                     │
│  AUTH_CONFIG_KEY    → AuthModuleConfig              │
│  AUTH_INSTANCE_KEY  → BetterAuth instance           │
│                                                     │
│  生命周期：Application start → stop                  │
│  用途：调用 auth.api.*，管理认证逻辑                   │
└─────────────────────────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────┐
│ Request Scope (Elysia Context)                      │
│                                                     │
│  { auth: true } macro derive → { user, session }    │
│                                                     │
│  生命周期：单个 HTTP request                          │
│  用途：获取当前请求的认证信息                           │
│  隔离：每个请求独立，并发安全                           │
└─────────────────────────────────────────────────────┘
                      │
                      ▼
┌─────────────────────────────────────────────────────┐
│ Handler                                             │
│                                                     │
│  ({ user, session }) => { ... }                     │
│                                                     │
│  user/session 来自 macro derive，类型安全             │
└─────────────────────────────────────────────────────┘
```

### 为什么不提供 useAuth()

- InferDI provider 是 application-scoped，不是 request-scoped
- Elysia request context 只在 handler/derive 中可用
- 混合两者会导致语义混乱
- BetterAuth instance 是无状态 singleton，通过 DI 获取即可
- User/Session 必须从 request headers 解析，属于 request scope

---

## Database 所有权模型

### 两种模式

```typescript
// 模式 A：用户传入实例（用户拥有，用户关闭）
createAuthModule({
  options: {
    database: existingDbInstance,
    // ...
  },
})

// 模式 B：模块创建实例（模块拥有，模块关闭）
createAuthModule({
  options: {
    database: new Database("./auth.db"),
    // ...
  },
  // 或者提供路径让模块创建
  databasePath: "./auth.db",
})
```

### 所有权规则

| 场景 | 谁创建 | 谁关闭 | onClose 行为 |
|------|--------|--------|-------------|
| 用户传入 Database 实例 | 用户 | 用户 | 不关闭 |
| 用户提供 databasePath | AuthModule | AuthModule | 关闭 |
| 用户在 options.database 传入实例 | 用户 | 用户 | 不关闭 |

### Better Auth 对 Database 的处理

经源码分析确认：
- Better Auth 将 Database 包装为 Kysely 查询构建器
- **不会**调用 `.close()` 或 `.destroy()`
- **不会**复制连接或创建新实例
- 调用者负责 Database 生命周期管理

---

## Migration 策略

### 使用公开 API

```typescript
import { getMigrations } from "better-auth/db/migration"

// 在 onInit 中
const { toBeCreated, runMigrations } = await getMigrations(authOptions)
if (toBeCreated.length > 0) {
  logger?.info(`Creating ${toBeCreated.length} auth tables...`)
  await runMigrations()
}
```

### 为什么不用内部路径

| 路径 | 状态 | 说明 |
|------|------|------|
| `better-auth/db/migration` | ✅ 公开 | package.json exports 显式声明 |
| `better-auth/dist/context/init.mjs` | ❌ 内部 | 非导出路径，随时可能变化 |

### 版本锁定

- 锁定 `better-auth` 到 `~1.7.x`
- 升级时运行迁移测试验证兼容性
- 监控 changelog 中 `get-migration.ts` 相关变更

---

## Elysia Macro 与跨 Module 使用

### authPlugin 导出

Auth Module 导出一个 Elysia plugin 实例，包含 macro 定义：

```typescript
// @elysia-stack/auth 导出
export const authPlugin: Elysia

// 内部实现
export const authPlugin = new Elysia({ name: "elysia-stack-auth" })
  .macro({
    auth: {
      async derive({ status, request: { headers } }) {
        const auth = /* get from container or closure */
        const session = await auth.api.getSession({ headers })
        if (!session) return status(401)
        return { user: session.user, session: session.session }
      },
    },
  })
```

### 业务 Module 使用

```typescript
import { authPlugin } from "@elysia-stack/auth"

const BusinessModule = defineModule({
  name: "business",
  imports: ["auth"],  // 确保 auth module 先初始化
  routes: () => new Elysia()
    .use(authPlugin)  // 类型传播 + macro 可用
    .get("/profile", { auth: true }, ({ user, session }) => {
      return { name: user.name, email: user.email }
    }),
})
```

### 为什么需要 .use(authPlugin)

1. **类型推导**：独立的 `new Elysia()` 实例不知道 auth macro 的存在
2. **Macro 注册**：虽然主 app 有 macro，但局部实例需要显式引入才能获得类型
3. **可组合性**：业务 module 可以选择性地使用 auth guard

### Macro 行为保证

| 项目 | 行为 | 证据 |
|------|------|------|
| derive 执行时机 | Per-request，beforeHandle 之前 | Elysia 源码 promoteDerive() |
| 并发隔离 | ✅ 每个请求独立 context | JIT 编译代码确认 |
| status(401) 短路 | ✅ handler 不执行 | ElysiaStatus 实例检查 |
| 跨 Module 传播 | ✅ 通过 .use() 合并 | base.ts macro merge 逻辑 |
| Hook 顺序 | derive → beforeHandle → handler | Elysia 请求生命周期 |

### 不需要修改 Core

跨 Module Macro 完全通过现有架构实现：
- Module 排序：`sortModules()` 拓扑排序
- Macro 传播：Elysia `.use()` 原生支持
- 类型问题：导出 authPlugin 解决

---

## Better Auth 路由

通过 `.mount(auth.handler)` 自动注册：

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | /api/auth/sign-up/email | 邮箱注册 |
| POST | /api/auth/sign-in/email | 邮箱登录 |
| POST | /api/auth/sign-out | 登出 |
| GET | /api/auth/get-session | 获取当前 session |
| POST | /api/auth/change-password | 修改密码 |
| ... | ... | 更多内置端点 |

Base path 可通过 `options.basePath` 配置，默认 `/api/auth`。

---

## 与现有包的关系

```
┌─────────────────┐     ┌─────────────────┐
│ @elysia-stack/  │     │ @elysia-stack/  │
│ logger          │◄────│ auth            │
│ (optional)      │     │                 │
└─────────────────┘     └────────┬────────┘
                                 │
                    ┌────────────┼────────────┐
                    ▼            ▼            ▼
              better-auth   better-auth/  BetterAuthOptions
              (core)        db/migration  (type import)
                    │
                    ▼
              bun:sqlite or PostgreSQL
```

注意：
- 不依赖 @elysia-stack/database
- Logger 是可选集成
- BetterAuthOptions 从 better-auth 直接 import type
