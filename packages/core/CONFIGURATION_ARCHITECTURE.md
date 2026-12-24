# Configuration Architecture

## 概述

Elysia-Stack 配置系统提供多层级、可验证的配置管理，无需外部配置框架。

## 配置优先级（从低到高）

```
1. Built-in defaults        ← server.port=3000, server.host='0.0.0.0'
2. config/default.ts        ← 所有环境共享的基准配置
3. config/{environment}.ts  ← 环境特定覆盖（development/production/test）
4. Environment variables    ← SERVER_PORT, SERVER_HOST, PORT, HOST
5. AppOptions.config        ← 编程式覆盖（最高优先级）
```

同一 key 在多个层级出现时，高优先级覆盖低优先级。对象类型深度合并，数组和原始值直接替换。

## 配置文件格式

使用 TypeScript 文件，Bun 原生支持 import：

```typescript
// config/default.ts
export default {
  server: { port: 3000 },
  database: { url: 'postgres://localhost/myapp', poolSize: 5 },
}
```

```typescript
// config/production.ts
export default {
  database: { poolSize: 20 },
}
```

## 环境变量

Bun 自动加载 `.env` 文件。配置系统额外识别以下变量：

| 变量 | 映射到 |
|------|--------|
| `SERVER_PORT` / `PORT` | `config.server.port` |
| `SERVER_HOST` / `HOST` | `config.server.host` |

自定义环境变量可在配置文件中通过 `process.env.XXX` 直接访问。

## Schema 校验

使用 TypeBox（Elysia 内置）进行运行时校验：

```typescript
import { t } from 'elysia'

const schema = t.Object({
  server: t.Optional(t.Object({
    port: t.Optional(t.Number({ minimum: 0, maximum: 65535 })),
    host: t.Optional(t.String()),
  })),
  database: t.Object({
    url: t.String(),
    poolSize: t.Number({ minimum: 1 }),
  }),
})

const app = defineApp({
  configOptions: { schema },
})
```

校验失败抛出 `ConfigValidationError`，包含所有错误的详细信息。

## API

### `loadConfig(options?)` — Async

完整配置加载器，支持文件导入和 schema 校验。

```typescript
const result = await loadConfig({
  configDir: './config',      // 默认 './config'
  environment: 'production',  // 默认 NODE_ENV || 'development'
  schema: mySchema,           // 可选 TypeBox schema
  overrides: { ... },         // 编程式覆盖
})

result.config       // Readonly<AppConfig>
result.environment  // string
result.sources      // string[] — 已加载的配置源列表
```

### `loadConfigSync(overrides?)` — Sync

仅加载 built-in defaults + env vars + overrides。不支持配置文件。向后兼容。

### `deepMerge(target, source)`

深度合并两个对象。导出供模块复用。

### `ServerConfigSchema`

预置的 server 配置 TypeBox schema。可用 `t.Intersect()` 组合。

## 设计决策

1. **不引入配置框架**：Bun 原生 TS import + TypeBox 已足够
2. **Async-first**：配置文件需要动态 import，因此主 API 是 async
3. **显式优先级**：避免"魔法"覆盖，每层优先级都有明确文档
4. **Frozen output**：`loadConfig` 返回 `Object.freeze()` 后的对象，防止运行时修改
5. **Sources tracking**：返回已加载源列表，便于调试配置来源
