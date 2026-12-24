# Documentation Architecture — 官方文档结构

> 状态：设计稿（Phase 10 Step 2），尚未实施。

## 1. 目标

| 目标 | 做法 |
|---|---|
| 开发者照文档能完成创建、开发、迁移、认证、构建 | 每条路径都有可运行的示例 |
| 文档与真实 API 一致 | 示例是真实文件，由检查脚本校验 |
| 说清 Elysia-Stack 增加了什么 | 每个概念页有「边界」小节 |
| 不引入文档工具链 | 纯 Markdown + 一个 Bun 检查脚本 |

## 2. 位置与结构

```text
docs/
├── README.md                        # 索引
├── getting-started/
│   ├── introduction.md
│   ├── installation.md
│   ├── first-app.md
│   ├── project-structure.md
│   ├── development.md
│   └── production-build.md
├── core-concepts/
│   ├── application.md
│   ├── module.md
│   ├── provider.md
│   ├── dependency-injection.md
│   ├── lifecycle.md
│   └── configuration.md
├── integrations/
│   ├── logger.md
│   ├── database.md
│   ├── better-auth.md
│   ├── drizzle-orm.md
│   └── migration.md
├── cli/
│   ├── installation.md
│   ├── create.md
│   ├── dev.md
│   ├── build.md
│   └── start.md
├── guides/
│   ├── rest-api.md
│   ├── authentication.md
│   ├── drizzle-orm.md
│   ├── custom-module.md
│   ├── configuration.md
│   └── deployment.md
├── reference/
│   ├── public-api.md
│   ├── configuration-reference.md
│   ├── cli-reference.md
│   └── package-reference.md
├── examples/                        # 真实可运行示例（被文档引用）
│   ├── package.json
│   ├── tsconfig.json
│   └── <name>.ts
└── releases/
    └── YYYY.M.D.md                  # 每次发布的 release notes
```

共 32 个页面。文档随仓库版本化，不做多版本文档站。

## 3. 页面清单

「代码来源」列决定示例从哪里来：模板文件、真实示例文件（`docs/examples/`）、包源码。

### 3.1 Getting Started

| 页面 | 要点 | 代码来源 |
|---|---|---|
| introduction | Elysia-Stack 是什么、解决什么问题、与 Elysia / InferDI / Better Auth / Drizzle 的关系 | 无 |
| installation | Bun 版本要求、`bun create elysia-stack`、已有项目手动安装 | 命令 |
| first-app | 从创建到 `GET /health` 返回 200 的完整过程 | 模板 api |
| project-structure | 两个模板的目录说明，每个文件的职责 | 模板 |
| development | `bun dev`、热重载、配置环境切换、日志级别 | 命令 |
| production-build | `bun build`、`bun start`、`--compile`、环境变量、迁移 Job | 命令 |

### 3.2 Core Concepts

| 页面 | 要点 | 代码来源 |
|---|---|---|
| application | `defineApp` 参数、`AppHandle`、状态机、何时可用 `container` | 模板 api |
| module | `defineModule` 字段、`imports` 与拓扑排序、循环依赖检测 | 模板 api |
| provider | `defineProvider` 四种来源、`deps`、`scope`、何时用哪种 | 模板 api |
| dependency-injection | 请求作用域、`ctx.di.scope.get`、`getAsync`、`resolve` helper | 模板 |
| lifecycle | 初始化顺序（配置 → 排序 → providers → routes → onInit）、回滚、关闭顺序 | 包源码 |
| configuration | `loadConfig` 优先级、目录约定、schema 校验、环境变量 | 模板 |

每个页面包含「边界」小节：

| 层次 | 提供 |
|---|---|
| Elysia | 路由、宏、插件、TypeBox 校验、`.mount()` |
| InferDI | 容器、作用域、生命周期 |
| **Elysia-Stack** | Application 生命周期与回滚、Module 依赖排序、Provider 声明、配置加载、日志与认证模块 |

### 3.3 Integrations

| 页面 | 要点 | 代码来源 |
|---|---|---|
| logger | `createLoggerModule` 选项、`useLogger`、请求日志、排除路由 | 模板 api |
| database | `@elysia-stack/database` 的内存 KV `DataStore`、适用场景、与 SQL 的关系 | 包源码 |
| better-auth | `createAuthModule`、`AuthModule.instance`、`createAuthPlugin`、`{ auth: true }` 宏、options 透传、密钥要求 | 模板 fullstack |
| drizzle-orm | 共享 SQLite 连接、schema 组织、repository 写法、所有权 | 模板 fullstack |
| migration | 两套迁移的分工、执行顺序、`db:generate` / `db:migrate`、生产 Job、失败处理 | 模板 fullstack |

### 3.4 CLI

| 页面 | 要点 | 代码来源 |
|---|---|---|
| installation | `bun create elysia-stack`、全局安装、项目内 devDependency | 命令 |
| create | 参数、模板、交互与非交互、退出码、目录规则 | 命令 |
| dev | 参数、默认入口、热重载 | 命令 |
| build | 参数、`--compile`、产物 | 命令 |
| start | 参数、产物查找顺序、环境变量 | 命令 |

### 3.5 Guides

| 页面 | 要点 | 代码来源 |
|---|---|---|
| rest-api | 用 TypeBox 校验、错误处理、分页、从模板扩展 | 示例 |
| authentication | 注册 / 登录 / 会话 / 保护路由 / 所有权 | 模板 fullstack |
| drizzle-orm | 新增一张表、生成迁移、查询 | 示例 |
| custom-module | 从零写一个模块：provider + routes + 生命周期 + 依赖 | 示例 |
| configuration | 多环境、密钥、校验失败排查 | 模板 |
| deployment | 构建产物、环境变量清单、迁移 Job、SQLite 文件位置、健康检查 | 命令 |

### 3.6 Reference

| 页面 | 要点 | 代码来源 |
|---|---|---|
| public-api | 每个官方包导出的全部符号、签名、类型 | 包源码 |
| configuration-reference | `AppOptions`、`ConfigLoadOptions`、`ServerConfigSchema`、环境变量清单 | 包源码 |
| cli-reference | 命令、参数、退出码 | CLI 源码 |
| package-reference | 包名、版本规则、依赖范围、peer 要求 | `versions.json` |

## 4. 写作规则

| 规则 | 说明 |
|---|---|
| 只用当前 Public API | 出现废弃 API 即视为文档缺陷 |
| 不把 InferDI 内部 API 写成 Elysia-Stack API | 文档只描述 `defineApp` / `defineModule` / `defineProvider` / `ctx.di.scope` |
| 不把 Better Auth 内部实现包装成 Stack 能力 | Stack 只提供模块接线、迁移编排、auth guard 宏；其余明确指向 Better Auth 官方文档 |
| 不复制 Elysia 文档 | 涉及 Elysia 细节时给链接，不重复正文 |
| 解释 Stack 自己增加了什么 | 见 §3.2「边界」 |
| 零 `any`、ESM 静态导入 | 示例代码同样要求 |
| 依赖写精确版本 | 与模板一致 |
| 中文正文，标识符保持英文 | 与现有设计文档一致 |

## 5. 真实性保障

### 5.1 示例即文件

超过 20 行或需要独立运行的示例，必须作为真实文件存在于 `docs/examples/`，文档用带 `file=` 标注的代码块引用：

````markdown
```ts file=docs/examples/custom-module.ts
// 内容与文件逐字节一致
```
````

片段（不独立运行）标注 `ts fragment`，上限 20 行。

`docs/examples/` 是一个真实的迷你工程（自己的 `package.json`、`tsconfig.json`），依赖通过 `file:` 指向仓库内的官方包，仅用于仓库内校验，不发布。

### 5.2 `scripts/docs-check.ts`

```bash
bun run docs:check
```

| 规则 | 检查 |
|---|---|
| R1 | 每个 ` ```ts file=<path> ` 代码块的内容与 `<path>` 文件完全一致 |
| R2 | 未带 `file=` 的 `ts` 代码块必须标注 `fragment` 且不超过 20 行 |
| R3 | 禁用模式：`: any`、`as any`、`<any>`、`require(`、`0.1.0`、`file:`（`docs/examples` 之外）、`"latest"`、`^0.`、`loadConfigSync`、`@ts-ignore` |
| R4 | 每个官方包 `src/index.ts` 导出的符号名都出现在 `reference/public-api.md` 中 |
| R5 | 文档内部链接指向存在的文件 |
| R6 | `docs/README.md` 列出且只列出 `docs/` 下的全部页面 |

此外对 `docs/examples` 执行 `bun x tsc --noEmit`，保证示例类型正确。

R1 让文档无法与真实代码漂移：改代码不改文档，检查即失败。

## 6. 与模板的关系

- Guides 中的完整代码与模板文件同源，通过 `file=` 引用模板内容时，模板路径作为 `file=` 的值（例如 `file=template/fullstack/src/modules/posts/posts.routes.ts`）。模板文件本身受 R3 约束，可直接引用。
- 模板 README 是项目内的入口，指向文档站点的对应页面。
- 文档描述的依赖版本从 `versions.json` 读取，由 `version-check` 保证一致。

## 7. 不做的事

| 不做 | 理由 |
|---|---|
| VitePress / Docusaurus / Nextra 等文档站 | 引入依赖与构建链，Phase 10 不需要 |
| API 文档自动生成（TypeDoc） | 手工 reference + R4 校验即可 |
| 多语言 | 先保证一份准确 |
| 多版本文档 | 日期版本下，文档随仓库前进；旧版本以 release notes 为准 |
| 复制 Elysia / Better Auth / Drizzle 官方文档 | 链接即可 |
