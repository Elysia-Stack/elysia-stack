# Logging Architecture

## 概述

`@elysia-stack/logger` 提供统一的日志 API，底层使用 `@visulima/pail` 作为日志引擎。

## 职责划分

| 层 | 职责 | 实现 |
|---|------|------|
| Pail | 日志输出、级别、格式化、Wide Events、Scoped Logger、AsyncLocalStorage | `@visulima/pail` |
| Elysia-Stack Logger | Module 集成、Provider 注入、Configuration、开发者 API | `@elysia-stack/logger` |
| 业务代码 | 使用 Logger/useLogger 记录业务日志 | 应用模块 |

## API 表面

### `createLoggerModule(config?)`

创建 LoggerModule，提供：
- Application logger（singleton，via `LOGGER_KEY`）
- Request logging middleware（pailPlugin）
- `useLogger()` 访问 request-scoped logger

```typescript
const LoggerModule = createLoggerModule({
  level: 'debug',
  scope: ['my-app'],
  excludeRoutes: ['/health'],
})
```

### `LOGGER_KEY`

Provider key：`'logger.instance'`。其他模块通过此 key 获取 application logger。

### `useLogger()`

从 async call stack 任意位置获取当前 request-scoped logger。仅在请求上下文中可用。

### `Logger` type

Pail logger 实例类型。支持 `.info()`, `.debug()`, `.warn()`, `.error()`, `.scope()`.

## Request Logging

通过 Pail 的 Wide Events 机制，每个 HTTP 请求自动记录：

- method, path, status
- duration / duration_ms
- requestId（自动生成）
- headers
- timestamp

无需手动在 handler 中添加日志代码。

## Scoped Logger

Application logger 可以创建子 logger：

```typescript
const logger = container.get(LOGGER_KEY) as Logger
const userLogger = logger.scope('user-module')
userLogger.info('Processing user request')
// Output: [app > user-module] Processing user request
```

## Configuration

| 选项 | 默认值 | 说明 |
|------|--------|------|
| `level` | production: `info`, dev: `debug` | 日志级别 |
| `scope` | `['app']` | Scope 前缀 |
| `excludeRoutes` | undefined | 排除路由（glob） |
| `includeRoutes` | undefined | 包含路由（glob） |

## 技术审计结论

| 项目 | 结果 |
|------|------|
| Pail 6.0.1 + Bun | ✅ 正常 |
| Elysia 2 RC 兼容 | ✅ pailPlugin 工作 |
| AsyncLocalStorage | ✅ useLogger 正确隔离 |
| Wide Events | ✅ 自动 request logging |
| File Reporter 清理 | ⏭️ 未使用 file reporter |
| Error Serialization | ✅ Pail 内置 |
