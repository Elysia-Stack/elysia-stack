# Auth Implementation Notes

## 实现决策记录

### 1. Auth Instance 创建时机

**问题：** Elysia-Stack 的 module lifecycle 中，`routes()` 在 `onInit()` 之前执行。但 Better Auth instance 需要在 routes() 中用于 `.mount(auth.handler)`。

**解决方案：** 在 `createAuthModule()` 函数体内同步创建 Better Auth instance（eager creation）。`betterAuth()` 是同步函数，不启动服务器，只配置内部状态。

```typescript
export function createAuthModule(config: AuthModuleConfig): AppModule {
  const authInstance = betterAuth(config.options) // Eager, synchronous
  
  return defineModule({
    routes: () => new Elysia().mount(authInstance.handler),
    onInit: async () => { /* migration only */ },
  })
}
```

### 2. Macro 注册位置

**问题：** Macro "auth" 不能在多个 Elysia 实例上重复定义（Elysia 会抛出 "Macro can be only define once"）。

**解决方案：** 
- AuthModule.routes() 只 mount handler，**不注册 macro**
- Macro 完全由 `createAuthPlugin(auth)` 提供
- 业务 module 通过 `.use(createAuthPlugin(auth))` 获得 macro + 类型

这样避免了 macro 重复定义，同时保持了跨 module 的类型安全。

### 3. Database 所有权简化

**原设计：** 支持 `databasePath` 让模块创建并管理 Database 生命周期。

**实际实现：** 移除了 `databasePath` 支持。原因：
- `createAuthModule()` 是同步函数，无法使用 `await import('bun:sqlite')`
- `require('bun:sqlite')` 在 ESM 中不可靠
- 用户直接传入 Database 实例更明确、更安全

**当前模型：** 用户始终拥有 Database 连接的所有权，负责打开和关闭。

### 4. createAuthPlugin 参数类型

**问题：** Better Auth 的 `Auth` 类型是泛型的 `Auth<Options>`，具体 options 类型导致不同实例之间不兼容。

**解决方案：** `createAuthPlugin` 接受 `Pick<Auth, 'api'>`，只要求 api 属性。这允许任何 Better Auth 实例传入，无论其 options 类型。

### 5. 测试中的双 Auth Instance

**问题：** 测试需要在 BusinessModule.routes() 中使用 auth guard，但 routes() 执行时 container 还没有 auth instance。

**解决方案：** 测试中创建一个共享同一 Database 的第二个 Better Auth instance，仅用于 `createAuthPlugin`。两个实例操作同一个 SQLite 文件，session 数据互通。

在生产环境中，推荐模式是从 container 获取 auth instance 后创建 plugin，或在 module 初始化阶段完成所有路由设置。

## 文件结构

```
packages/auth/
├── src/
│   ├── index.ts          # Public API barrel
│   └── auth.ts           # Core implementation
├── tests/                # (empty — tests in validation app)
├── package.json
├── tsconfig.json
├── BETTER_AUTH_AUDIT.md
├── AUTH_ARCHITECTURE.md
├── AUTH_API_DESIGN.md
└── AUTH_IMPLEMENTATION.md  # This file

auth-validation-app/
├── src/
│   └── app.ts            # Validation app entry
├── tests/
│   └── auth.test.ts      # 14 integration tests
├── package.json
└── tsconfig.json
```

## 依赖清单

| Package | Version | Type | Purpose |
|---------|---------|------|---------|
| better-auth | ~1.7.31 | dependency | Auth engine |
| @elysia-stack/core | ^0.1.0 | peerDependency | Module/Provider system |
| elysia | >=2.0.0-rc.7 | peerDependency | HTTP framework |

无其他新依赖引入。
