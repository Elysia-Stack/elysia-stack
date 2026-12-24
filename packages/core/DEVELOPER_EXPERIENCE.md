# Developer Experience Guide

## 项目结构约定

```
my-app/
├── src/
│   ├── app.ts              ← Application 入口
│   └── modules/            ← 业务模块目录
│       ├── database.ts
│       ├── user.ts
│       └── ...
├── config/                 ← 配置文件目录
│   ├── default.ts          ← 所有环境共享
│   ├── development.ts      ← 开发环境覆盖
│   ├── production.ts       ← 生产环境覆盖
│   └── test.ts             ← 测试环境覆盖
├── .env                    ← 环境变量（Bun 自动加载）
├── package.json
└── tsconfig.json
```

## Application 入口

```typescript
// src/app.ts
import { defineApp } from '@elysia-stack/core'
import { t } from 'elysia'
import { DatabaseModule } from './modules/database.js'
import { UserModule } from './modules/user.js'

const AppConfigSchema = t.Object({
  // ... your schema
})

async function main() {
  const app = defineApp({
    modules: [DatabaseModule, UserModule],
    configOptions: {
      configDir: './config',
      schema: AppConfigSchema,
    },
  })

  process.on('SIGINT', async () => {
    await app.close()
    process.exit(0)
  })

  await app.listen()
}

main()
```

## 模块定义

```typescript
// src/modules/user.ts
import { Elysia } from 'elysia'
import { defineModule, defineProvider } from '@elysia-stack/core'

export const UserServiceKey = 'user.service'

export const UserModule = defineModule({
  name: 'user',

  providers: [
    defineProvider({
      key: UserServiceKey,
      useAsyncFactory: async (...args) => {
        const db = args[0] as DbConnection
        return new UserService(db)
      },
      deps: ['db.connection'],
      scope: 'singleton',
    }),
  ],

  routes: () => {
    return new Elysia({ prefix: '/api/users' })
      .get('/', async (ctx: unknown) => {
        const { di } = ctx as { di: { scope: { getAsync(k: string): Promise<unknown> } } }
        const service = await di.scope.getAsync(UserServiceKey) as UserService
        return { users: await service.findAll() }
      })
  },

  onInit: () => console.log('[User] Ready'),
  onClose: () => console.log('[User] Shutting down'),
})
```

## Provider 类型速查

| 类型 | 用途 | Factory 接收 |
|------|------|-------------|
| `useValue` | 常量/预创建对象 | N/A |
| `useFactory` | 同步工厂 | resolver 对象（有 `.get()`） |
| `useAsyncFactory` | 异步工厂 | 已解析的依赖值（位置参数） |
| `useClass` | 类实例化 | 已解析的依赖值（构造函数参数） |

**注意：** `useFactory` 和 `useAsyncFactory` 的参数传递方式不同！
- `useFactory`: `(resolver) => { const dep = resolver.get('key'); ... }`
- `useAsyncFactory`: `(...args) => { const dep = args[0] as DepType; ... }`

## 开发模式

```bash
# 开发（热重载）
bun --watch src/app.ts

# 生产
NODE_ENV=production bun src/app.ts

# 指定端口
SERVER_PORT=8080 bun src/app.ts
```

## 配置优先级示例

假设以下配置都存在：

```
config/default.ts:     { server: { port: 3000 }, db: { pool: 5 } }
config/production.ts:  { db: { pool: 20 } }
.env:                  SERVER_PORT=8080
AppOptions.config:     { db: { pool: 50 } }
```

当 `NODE_ENV=production` 时最终结果：
```json
{
  "server": { "port": 8080, "host": "0.0.0.0" },
  "db": { "pool": 50 }
}
```

解释：
- `server.port`: env var (8080) > default (3000)
- `server.host`: default ('0.0.0.0')，无其他覆盖
- `db.pool`: AppOptions (50) > production.ts (20) > default (5)

## 常见陷阱

1. **Factory 参数类型**：`useAsyncFactory` 的参数必须用 `...args` 接收然后 cast，不能直接写具体类型
2. **Config 路径**：`configDir` 相对于 `process.cwd()` 解析，不是相对于源码文件
3. **Module 名称唯一**：同名模块只加载第一个（diamond dependency 安全）
4. **Provider 互斥**：每个 provider 只能设置一个 use*，defineProvider 会验证
5. **listen 是 async**：`await app.listen()` 返回时 state 保证是 Ready
