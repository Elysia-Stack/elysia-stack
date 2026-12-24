# Auth API Design（修订版）

## 设计原则

1. **透传 BetterAuthOptions** — 不重复定义 Better Auth 已有字段
2. **分离 Context** — InferDI provider ≠ Elysia request context
3. **明确所有权** — Database 谁创建谁关闭
4. **使用公开 API** — `better-auth/db/migration`，不用内部路径
5. **类型安全** — 导出 authPlugin 保证跨 Module 类型推导

---

## Public API

### `createAuthModule(config)`

```typescript
import { createAuthModule } from "@elysia-stack/auth"
import { Database } from "bun:sqlite"

const AuthModule = createAuthModule({
  // Better Auth native options (passed directly to betterAuth())
  options: {
    secret: process.env.AUTH_SECRET!,
    database: new Database("./auth.db"),
    emailAndPassword: { enabled: true },
    baseURL: "http://localhost:3000",
    // All BetterAuthOptions available
  },

  // Elysia-Stack specific options
  autoMigrate: true,  // Default: true
})
```

### `AuthModuleConfig` interface

```typescript
import type { BetterAuthOptions } from "better-auth"
import type { Logger } from "@elysia-stack/logger"

interface AuthModuleConfig {
  /**
   * Better Auth native options.
   * Passed directly to betterAuth() without modification.
   * See: https://better-auth.com/docs
   */
  options: BetterAuthOptions

  /**
   * Auto-run migrations on module init.
   * Uses public API: better-auth/db/migration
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

**决策理由：**

- `options` 透传 BetterAuthOptions，零维护成本，完整类型支持
- `autoMigrate` 是 Elysia-Stack 特有关注点，不属于 BetterAuthOptions
- `logger` 是可选集成，Better Auth 有自己的 logger 配置

### Provider Keys

```typescript
export const AUTH_CONFIG_KEY = "auth.config"      // AuthModuleConfig
export const AUTH_INSTANCE_KEY = "auth.instance"   // BetterAuth instance
```

### `authPlugin`

导出的 Elysia plugin 实例，包含 auth macro 定义。业务 module 通过 `.use(authPlugin)` 获得类型安全的 auth guard。

```typescript
import { authPlugin } from "@elysia-stack/auth"

// Type: Elysia with macro { auth: ... }
export declare const authPlugin: Elysia
```

---

## Integration Patterns

### Basic Setup

```typescript
import { defineApp } from "@elysia-stack/core"
import { createLoggerModule } from "@elysia-stack/logger"
import { createAuthModule } from "@elysia-stack/auth"
import { Database } from "bun:sqlite"

const LoggerModule = createLoggerModule({ level: "debug" })

const AuthModule = createAuthModule({
  options: {
    secret: process.env.AUTH_SECRET!,
    database: new Database("./auth.db"),
    emailAndPassword: { enabled: true },
  },
})

const app = defineApp({
  modules: [LoggerModule, AuthModule],
})

await app.listen(3000)
```

### Protected Routes（跨 Module）

```typescript
import { defineModule } from "@elysia-stack/core"
import { authPlugin } from "@elysia-stack/auth"
import { Elysia } from "elysia"

export const UserModule = defineModule({
  name: "user",
  imports: ["auth"],  // 确保 auth module 先初始化

  routes: () => new Elysia()
    .use(authPlugin)  // 类型传播 + macro 可用

    // Public route
    .get("/users/public", () => ({ message: "Public" }))

    // Protected route
    .get("/users/me", { auth: true }, ({ user, session }) => {
      return {
        id: user.id,
        name: user.name,
        email: user.email,
      }
    }),
})
```

### Accessing Auth Instance in Providers

```typescript
import { defineProvider, AUTH_INSTANCE_KEY } from "@elysia-stack/auth"
import type { Auth } from "better-auth"

defineProvider({
  key: "user.service",
  deps: [AUTH_INSTANCE_KEY],
  useAsyncFactory: async (auth: Auth) => {
    return {
      async getUserById(userId: string) {
        // Use Better Auth API
        const user = await auth.api.getUserById({ userId })
        return user
      },
    }
  },
})
```

### Database 所有权示例

```typescript
// 模式 A：用户管理 Database 生命周期
const db = new Database("./shared.db")
const AuthModule = createAuthModule({
  options: { database: db, secret: "..." },
})
// 用户负责 db.close()

// 模式 B：AuthModule 管理 Database 生命周期
const AuthModule = createAuthModule({
  options: {
    database: new Database("./auth-only.db"),
    secret: "...",
  },
})
// AuthModule.onClose 会 close 这个实例
// （注意：需要模块内部跟踪是否自己创建的）
```

**实际实现建议：** 由于 BetterAuthOptions.database 的类型是 union，难以区分"用户传入"和"模块创建"。推荐简化为：

```typescript
interface AuthModuleConfig {
  options: BetterAuthOptions
  autoMigrate?: boolean
  logger?: Logger
  
  /**
   * If provided, AuthModule creates and owns the Database.
   * Takes precedence over options.database.
   */
  databasePath?: string
}
```

当 `databasePath` 提供时，模块创建 Database 实例并在 onClose 中关闭。
当只提供 `options.database` 时，用户负责生命周期。

---

## Built-in Endpoints

通过 `.mount(auth.handler)` 自动注册（basePath 默认 `/api/auth`）：

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/sign-up/email` | Register |
| POST | `/api/auth/sign-in/email` | Login |
| POST | `/api/auth/sign-out` | Logout |
| GET | `/api/auth/get-session` | Current session |
| POST | `/api/auth/change-password` | Change password |
| POST | `/api/auth/reset-password` | Reset password |
| POST | `/api/auth/verify-email` | Verify email |

完整列表见 [Better Auth 文档](https://better-auth.com/docs)。

---

## Security Defaults

Better Auth 内置安全默认值：

| Setting | Default | Notes |
|---------|---------|-------|
| Secret | Env var or error in prod | `BETTER_AUTH_SECRET` / `AUTH_SECRET` |
| Session cookie | httpOnly, secure (prod), sameSite=lax | Built-in |
| Password hashing | Secure algorithm | Memory-hard, salted |
| CSRF protection | Enabled | Origin check |
| Rate limiting | Enabled in prod | Configurable |

Elysia-Stack 不修改这些默认值，除非用户通过 `options` 显式覆盖。

---

## Migration Details

### Automatic Migration（默认）

Module `onInit` 中使用公开 API：

```typescript
import { getMigrations } from "better-auth/db/migration"

onInit: async (container) => {
  const config = container.get(AUTH_CONFIG_KEY) as AuthModuleConfig
  
  if (config.autoMigrate !== false && config.options.database) {
    const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(config.options)
    
    if (toBeCreated.length > 0 || toBeAdded.length > 0) {
      config.logger?.info(`Running auth migrations: ${toBeCreated.length} tables, ${toBeAdded.length} fields`)
      await runMigrations()
    }
  }
  
  // Create BetterAuth instance
  const auth = betterAuth(config.options)
  container.set(AUTH_INSTANCE_KEY, auth)
}
```

### Manual Migration

如需手动控制：

```typescript
const AuthModule = createAuthModule({
  options: { ... },
  autoMigrate: false,  // Disable auto-migration
})

// Later, manually migrate
import { getMigrations } from "better-auth/db/migration"
const { runMigrations } = await getMigrations(authOptions)
await runMigrations()
```

### Preview SQL

```typescript
import { getMigrations } from "better-auth/db/migration"
const { compileMigrations } = await getMigrations(authOptions)
const sql = await compileMigrations()
console.log(sql)  // Review before executing
```

---

## Type Safety

### Config Validation

```typescript
// BetterAuthOptions 类型来自 better-auth，完整支持
const config: AuthModuleConfig = {
  options: {
    secret: "...",
    database: db,
    // TypeScript 检查所有 BetterAuthOptions 字段
  },
}
```

### Auth Guard Context

```typescript
// 通过 .use(authPlugin) 获得类型
.use(authPlugin)
.get("/protected", { auth: true }, ({ user, session }) => {
  // user: User (from Better Auth)
  // session: Session (from Better Auth)
})
```

### Provider Injection

```typescript
deps: [AUTH_INSTANCE_KEY] as const
// Factory receives Auth instance with full type
```

---

## Future Extensions

Better Auth 插件系统可通过 `options.plugins` 扩展：

```typescript
import { twoFactor } from "better-auth/plugins/2fa"
import { organization } from "better-auth/plugins/organization"

createAuthModule({
  options: {
    plugins: [twoFactor(), organization()],
    // ...
  },
})
```

Elysia-Stack 不需要为每个插件做特殊处理，透传即可。
