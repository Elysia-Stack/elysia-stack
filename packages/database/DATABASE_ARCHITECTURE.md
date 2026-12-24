# Database Architecture

## 概述

`@elysia-stack/database` 是 Elysia-Stack 的第一个官方生态包，提供数据存储抽象和 Provider。

## 设计决策

1. **接口优先**：定义 `DataStore` 接口，不绑定具体数据库
2. **内存实现先行**：`createMemoryStore()` 用于开发和测试
3. **Module Factory 模式**：`createDatabaseModule(config)` 返回可配置的 AppModule
4. **Seed 数据**：支持初始化时填充测试数据
5. **Core 为 peerDependency**：避免版本锁定

## API

### `DataStore` 接口

```typescript
interface DataStore {
  get<T>(collection: string, id: string): T | undefined
  getAll<T>(collection: string): T[]
  set<T>(collection: string, id: string, value: T): void
  delete(collection: string, id: string): boolean
  clear(): void
}
```

### `createDatabaseModule(config?)`

工厂函数，返回配置好的 `AppModule`：

```typescript
const DatabaseModule = createDatabaseModule({
  driver: 'memory',
  seed: { users: { '1': { id: '1', name: 'Alice' } } },
})
```

### `DATA_STORE_KEY`

Provider key 常量：`'database.store'`。其他模块通过此 key 引用 DataStore。

### `createMemoryStore()`

直接创建内存存储实例（用于测试）。

## 使用方式

```typescript
// app.ts
import { createDatabaseModule } from '@elysia-stack/database'

const DatabaseModule = createDatabaseModule({ driver: 'memory' })

const app = defineApp({
  modules: [DatabaseModule, UserModule],
})
```

```typescript
// user module
import { DATA_STORE_KEY } from '@elysia-stack/database'
import type { DataStore } from '@elysia-stack/database'

defineProvider({
  key: 'user.service',
  useAsyncFactory: async (...args) => {
    const store = args[0] as DataStore
    return createUserService(store)
  },
  deps: [DATA_STORE_KEY],
})
```

## 未来扩展

当需要真实数据库时，添加新 driver：

```typescript
export interface DatabaseConfig {
  driver?: 'memory' | 'postgres'  // 未来添加
  connectionString?: string       // postgres 用
  seed?: Record<string, Record<string, unknown>>
}
```

Driver 实现遵循相同 `DataStore` 接口，对消费者透明。
