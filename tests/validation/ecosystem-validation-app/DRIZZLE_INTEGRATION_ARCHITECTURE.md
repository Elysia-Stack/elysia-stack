# Drizzle Integration Architecture

## 概述

Phase 9 将 Drizzle ORM 集成到 Elysia-Stack 生态中，与 Better Auth 共享同一个 SQLite 连接，构建完整的业务应用。

## 架构决策

### 1. 不修改 @elysia-stack/database

`@elysia-stack/database` 是纯内存 KV Store（DataStore 接口），与 SQL/ORM 正交。强行合并会破坏现有 API。

Drizzle 集成直接在验证应用中实现，通过 InferDI Provider 注入。

### 2. 共享 SQLite 连接

```
┌─────────────────────────────────┐
│     bun:sqlite Database         │
│     (single instance)           │
└──────┬──────────────┬───────────┘
       │              │
       ▼              ▼
  Better Auth      Drizzle ORM
  (auth tables)    (business tables)
  user             posts
  session          
  account          
  verification     
```

- 一个 `Database` 实例传给两者
- Better Auth 管理认证表（user, session, account, verification）
- Drizzle 管理业务表（posts）
- 互不干扰，各自维护自己的 migration history

### 3. Migration 执行顺序

```
Create SQLite Connection
        │
        ▼
Better Auth Migration (AuthModule.onInit)
        │
        ▼
Drizzle Migration (after app.listen)
        │
        ▼
Application Ready
```

- Better Auth migration 在 `onInit` 中自动执行
- Drizzle migration 在 `app.listen()` 之后手动执行
- 串行执行，不并发
- 使用 `drizzle-kit generate` 生成 migration 文件
- Runtime 使用 `migrate()` from `drizzle-orm/bun-sqlite/migrator`

### 4. Drizzle Provider

Drizzle 实例通过 `useValue` 注册为 singleton provider：

```typescript
defineProvider({
  key: DRIZZLE_KEY,
  useValue: db, // DrizzleDb instance
})
```

业务 Module 通过 deps 注入：

```typescript
deps: [DRIZZLE_KEY]
```

### 5. Database 所有权

- 调用者创建 `Database` 实例
- 调用者负责关闭连接
- Better Auth 不关闭传入的连接
- Drizzle 不关闭传入的连接
- Application `onClose` + shutdown handler 负责释放

## Schema 设计

### 业务表：posts

| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| title | text NOT NULL | |
| content | text DEFAULT '' | |
| user_id | text NOT NULL | References Better Auth user.id |
| created_at | integer | timestamp_ms |
| updated_at | integer | timestamp_ms |

### 不重复定义 Better Auth 表

Better Auth 内部管理 user/session/account/verification 表。
业务代码通过 `userId` 字段关联，不使用外键约束（SQLite 默认不启用 FK）。

## 依赖清单

| Package | Version | Type | Purpose |
|---------|---------|------|---------|
| drizzle-orm | ^0.44.0 | dependency | ORM |
| drizzle-kit | ^0.30.0 | devDependency | Migration generation |
| better-auth | ~1.7.31 | dependency | Auth engine |
| @elysia-stack/core | file:../core | dependency | Framework |
| @elysia-stack/logger | file:../packages/logger | dependency | Logging |
| @elysia-stack/auth | file:../packages/auth | dependency | Auth integration |
| elysia | 2.0.0-rc.7 | dependency | HTTP framework |

## 已知限制

1. **测试中的双 Auth Instance**：PostsModule 需要一个 auth reference 用于 createAuthPlugin。在测试中创建了第二个 betterAuth() 实例共享同一 DB。生产环境可通过重构避免。

2. **Schema import 路径**：drizzle-kit 使用 CJS require 加载 schema，不支持 `.js` 扩展名。schema barrel 使用无扩展名导入。

3. **Migration 时序**：Drizzle migration 在 app.listen() 之后执行。如果需要在 listen 之前完成，需要调整 Core lifecycle 或提供独立的 migration 入口。
