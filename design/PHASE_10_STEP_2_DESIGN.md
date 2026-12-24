# Phase 10 Step 2 — 设计总览

> 状态：设计完成，阻塞项已确认，等待实施指令。Step 2 未修改任何代码。

## 1. 交付物

| 文档 | 内容 |
|---|---|
| `DATE_BASED_VERSIONING.md` | 日期版本格式、统一版本、依赖规则、Git tag |
| `PACKAGE_VERSION_STRATEGY.md` | `versions.json` 单一版本源、同步与检查脚本、模板渲染、Workspace、本地验证 |
| `TEMPLATE_ARCHITECTURE.md` | 两个官方模板的目录、职责、关键代码、Phase 9 复用映射 |
| `CLI_TEMPLATE_DESIGN.md` | CLI 结构、`create` 体验、`bun create` 入口、向后兼容、测试设计 |
| `DOCUMENTATION_ARCHITECTURE.md` | 32 个文档页面、写作规则、真实性校验 |
| `PHASE_10_STEP_2_DESIGN.md` | 本文 |

## 2. 决策总表

| # | 决策 | 选择 | 理由 |
|---|---|---|---|
| D1 | 版本格式 | `YYYY.M.D`，不补零 | `YYYY.MM.DD` 在月、日为一位数时是**非法 SemVer**，npm 会拒绝发布 |
| D2 | 统一版本 | 所有官方包同一版本号，每次发布一起前进 | 简单、可预测 |
| D3 | 内部 `dependencies` | 精确版本 | CLI 与 Core 成套 |
| D4 | 禁用范围 | `^` `~` `*` `latest`（仅依赖字段） | 不可复现 |
| D5 | 版本源 | 根目录 `versions.json` + 同步/检查脚本 | 单一来源，零依赖 |
| D6 | 模板版本 | 模板 manifest 由脚本渲染成真实版本号，CLI 运行时不做版本逻辑 | CLI 不需要联网 |
| D7 | 模板系统 | 真实文件模板 `template/api`、`template/fullstack` | 结束字符串内联 |
| D8 | `bun create` 入口 | 新增 `create-elysia-stack` 转发包 | `bun create elysia-stack` 解析到 `create-elysia-stack` |
| D9 | 自动安装 | `create` 默认执行 `bun install`，失败退出码 2 | 目标体验是 `cd && bun dev` |
| D10 | 非交互 | `name` + `--template` 或 `--yes`；非 TTY 缺参报错 | CI 场景必须显式 |
| D11 | 目录冲突 | 非空目录报错，不提供 `--force` | 不做破坏性操作 |
| D12 | 默认入口 | `src/index.ts` > `src/app.ts`（回退） | 模板采用 `app.ts` 组合根 + `index.ts` 入口，旧项目无 `index.ts` 继续可用 |
| D13 | Fullstack 迁移 | 两套迁移都在 `listen()` 之前，由入口串行执行；Auth 模块 `autoMigrate: false` | 满足「Ready 与 Listen 之前完成迁移」 |
| D14 | 生产迁移 | `migrateOnStart: false` + `bun run db:migrate` 独立入口 | 预留独立迁移 Job |
| D15 | Auth 单实例 | `createAuthModule()` 返回值增加只读 `instance` | 满足「禁止重复创建实例」，不引入全局变量 |
| D16 | 配置 | 入口调用一次 `loadConfig()`，结果传给 `defineApp({ config })` | Fullstack 需要在初始化前拿到配置；两个模板统一模式 |
| D17 | 请求校验 | Elysia TypeBox，与 `auth: true` 并列 | 当前项目标准 |
| D18 | 文档 | 纯 Markdown + `docs/examples` 真实文件 + `docs-check` | 不引入文档工具链 |
| D19 | 本地验证未发布包 | 测试脚本在生成后的临时项目加 `overrides` 指向本地目录 | 模板文件保持正式形态，不含 `file:` |
| D20 | Bun Workspace | 根 `package.json` + workspaces，验证应用保持独立 | 一次安装、单一 lockfile |

## 3. 实测事实

设计中的关键结论都经过实测，不是推断。

| 事实 | 结果 | 验证方式 |
|---|---|---|
| `2027.01.05` | 非法 SemVer | `semver` CLI |
| `2027.1.5`、`2026.12.24` | 合法 | 同上 |
| `2026.12.24.1` | 非法 | 同上 |
| `npm pack` 与 `files: ["template"]` | 包含嵌套 `package.json` 与隐藏文件 | `npm pack --dry-run` |
| Bun `overrides` + `file:` + 未发布版本号 | `bun install`、运行时导入、`tsc --noEmit` 均成功（Bun 1.5.0） | 临时工程 |
| `bun create <template> [dest]` | 等价于 `bunx create-<template>` | `bun create --help`、Bun 文档 |
| `npm publish` 的 tag | 不指定 `--tag` 时把该版本设为 `latest` | npm 文档 |
| registry 现状 | `@elysia-stack/core`、`@elysia-stack/cli`、`create-elysia-stack`、`elysia-stack` 均 404；`@elysia-stack` scope 未被占用 | registry 查询 |
| Elysia-Stack 的 Git 状态 | 不是 Git 仓库；`core`、`cli-elysia`、`packages/*` 无 `.git` | `git rev-parse`、`fd` |
| `defineApp({ config })`（不传 `configOptions`） | 可用，配置生效；`port: 0` 时 Elysia 分配随机端口 | 运行时探针 |
| `useFactory` | 收到 resolver `{ get, has }` | 运行时探针 |
| `useAsyncFactory` | 收到按 `deps` 顺序解析后的值 | 运行时探针 |
| `ctx.di.scope.get(key)` | 可解析同步 singleton provider | 运行时探针 |
| `ctx.di.scope.get()` 解析 async factory provider | 探针中返回的不是已解析值（序列化为 `{}`） | 运行时探针 |
| `{ auth: true, body: t.Object(...) }` | 有效；body 校验先于 auth 宏（未登录 + 非法 body → 422） | 运行时探针 |

## 4. 确认结果

### 4.1 阻塞项（已确认）

| # | 问题 | 确认结果 |
|---|---|---|
| Q1 | Elysia-Stack 没有 Git 仓库，tag 规则无法落地 | **方案 A**：在 `/home/pori/Projects/elysia-stack` 执行 `git init`，`.gitignore` 排除全部 MoroJS 目录；目录布局不变，不移动 `core/` |
| Q2 | Auth 单实例 | **加 `instance` 只读属性**：`createAuthModule()` 返回值增加只读 `instance`；不改 Core、不改 `AppModule` 接口 |
| Q3 | CLI 默认入口 | **`src/index.ts` 优先**，回退 `src/app.ts` |
| Q4 | 根 workspace | **新增根 `package.json` + Bun workspaces**；官方包进 workspace，验证应用保持独立 |

### 4.2 非阻塞项（采用默认值，可随时调整）

| # | 问题 | 默认 |
|---|---|---|
| Q5 | `versions.json` 中首个 `release` 取值 | 实施当天的 UTC 日期（`2026.12.24`）。仅用于本地渲染，不发布 |
| Q6 | 无参数 `create` 在非 TTY 下的行为 | 报错并提示 `--template` / `--yes` |
| Q7 | 生成测试脚本的位置 | `scripts/verify-templates.ts`，`bun run verify:templates` |
| Q8 | `create-elysia-stack` 包装包的目录 | 仓库根目录 `create-elysia-stack/` |

## 5. Step 3 实施计划

按依赖顺序。每项完成后都应能独立验证。

| # | 任务 | 产出 | 验收 |
|---|---|---|---|
| T1 | 仓库前置 | `git init`、`.gitignore`（排除 MoroJS 目录） | `git status` 只显示 Elysia-Stack 路径 |
| T2 | 版本基础设施 | `versions.json`、`scripts/version-sync.ts`、`scripts/version-check.ts`、`cli-elysia/src/version.ts` | `bun run version:check` 通过；重复 sync 无 diff |
| T3 | Auth 单实例 | `packages/auth` 的 `AuthModule` 类型与 `instance` 属性 | 现有 14 个 auth 测试全通过；无 `any` |
| T4 | 模板 | `cli-elysia/template/api`、`cli-elysia/template/fullstack` | `version-check` 通过；模板内无 `file:` |
| T5 | CLI | `src/templates/*`、`create.ts` 重写、`utils/entry.ts`、`create-elysia-stack/` 包装包 | 单元测试通过；`dev`/`build`/`start` 回归通过 |
| T6 | 文档 | `docs/` 32 页、`docs/examples`、`scripts/docs-check.ts` | `bun run docs:check` 通过 |
| T7 | 生成测试 | `scripts/verify-templates.ts`（本地模式） | 两个模板的全部检查项通过 |
| T8 | 报告 | `PHASE_10_REPORT.md`、最终版 `TEMPLATE_ARCHITECTURE.md` | 报告中的数字均来自实际运行输出 |

约束（贯穿所有任务）：

- 不修改 `cli/`、`stacks/`、`moro/`、`engine/`、`examples/`、`migrations/`、`client/`、`benchmark/`
- 不修改 `core/src/*`
- 不发布 npm
- 不引入新依赖（脚本零依赖，CLI 零依赖）
- 不增加第三个模板
- 不虚报测试结果

## 6. 测试策略

### 6.1 回归

现有 120 个测试必须全部继续通过。`create` 重写后额外回归 `dev` / `build` / `start` 的参数处理与项目根检测。

### 6.2 生成测试（`bun run verify:templates`）

每个模板在独立的 `mkdtemp` 目录中通过 CLI 真实生成，不在模板源目录内运行。使用独立的 SQLite 文件与独立端口。

**API Starter：**

| # | 检查 | 方法 |
|---|---|---|
| 1 | CLI 创建项目 | `elysia-stack create <name> --template api --no-install` |
| 2 | 目录结构 | 断言文件清单 |
| 3 | 项目名替换 | `package.json` 的 `name`；无残留 `__PROJECT_NAME__` |
| 4 | 安装依赖 | 本地模式加 `overrides` 后 `bun install` |
| 5 | TypeScript | `bun x tsc --noEmit` |
| 6 | 开发服务器 | `bun dev` 启动，轮询直到端口可用 |
| 7 | Health Check | `GET /health` → 200 |
| 8 | 示例 API | `GET /api/info` → 200 |
| 9 | Production Build | `bun build` → `dist/app.js` 存在 |
| 10 | Production Start | `bun start` → `GET /health` 200 |

**Fullstack Backend：**

| # | 检查 | 方法 |
|---|---|---|
| 1 | CLI 创建项目 | `--template fullstack --no-install` |
| 2 | 安装依赖 | 同上 |
| 3 | TypeScript | `tsc --noEmit` |
| 4 | Drizzle Generate | `bun run db:generate`（在临时副本中执行，断言产出与随附 SQL 等价且无新增差异） |
| 5 | Drizzle Migration | `bun run db:migrate` 独立入口；断言 `posts` 表存在 |
| 6 | Better Auth Migration | 断言 `user` / `session` / `account` / `verification` 表存在 |
| 7 | 启动应用 | `bun dev` |
| 8 | 注册 | `POST /api/auth/sign-up/email` → 200 |
| 9 | 登录 | `POST /api/auth/sign-in/email` → 200 + cookie |
| 10 | 获取当前用户 | `GET /api/auth/get-session` |
| 11 | 创建 Post | `POST /api/posts` → 200 |
| 12 | 查询 Post | `GET /api/posts`、`GET /api/posts/:id` |
| 13 | 修改 Post | `PUT /api/posts/:id` → 200 |
| 14 | 删除 Post | `DELETE /api/posts/:id` → 200，再查 → 404 |
| 15 | 用户数据隔离 | 用户 B 修改 / 删除用户 A 的 Post → 404 |
| 16 | 关闭并释放 | SIGTERM → 进程退出码 0；数据库文件可删除；无 WAL 残留句柄 |
| 17 | Production Build | `bun build` |
| 18 | Production Start | `bun start`（`migrateOnStart: false`）→ `GET /health` 200 |

附加断言：

- 未登录 `POST /api/posts`（合法 body）→ 401
- 未登录 `POST /api/posts`（非法 body）→ 422（body 校验先于 auth）
- 生产配置缺少 `AUTH_SECRET` → 启动失败且非零退出
- 模板源目录与生成项目中（除 `overrides` 外）不存在 `file:`
- 生成项目的依赖版本与 `versions.json` 一致

### 6.3 文档检查

`bun run docs:check`（规则见 `DOCUMENTATION_ARCHITECTURE.md` §5.2）。

## 7. 验收标准

Phase 10 完成时：

1. `bun create elysia-stack`（本地等价命令）能生成两个模板。
2. 生成的 API Starter 在 `bun install` 后 `bun dev` 直接可用，`/health` 返回 200。
3. 生成的 Fullstack Backend 完成注册、登录、CRUD 与数据隔离，迁移在 listen 之前完成。
4. 两个模板的 `bun build` / `bun start` 均正常。
5. 生成项目不含 `file:` 依赖，依赖全部为精确版本。
6. 现有 120 个测试 + 新增测试全部通过；TypeScript 0 error；源码 `any` 为 0。
7. `bun run version:check` 与 `bun run docs:check` 通过。
8. Core 源码未被修改；MoroJS 未被修改；未发布 npm。

## 8. 风险

| # | 风险 | 应对 |
|---|---|---|
| R1 | `AuthModule.instance` 是公开 API 的加法，可能影响现有测试或类型 | 加法式、只读属性、不改 `AppModule` 接口；实施后立即跑 14 个 auth 测试 |
| R2 | `Bun.prompt`、TypeScript bin 在 `bunx` 下的行为未实测 | T5 验证；不成立则改用 `node:readline` 或把包装包 bin 改为 `.js` |
| R3 | `resolve()` helper 与 Elysia 上下文类型可能不结构兼容 | 集中一处 `as unknown as DiContext`；禁止 `any` |
| R4 | 迁移在模块创建之前执行，依赖 `getMigrations` 可在 Better Auth 实例创建前调用 | Phase 8/9 已在模块 `onInit` 中验证过该 API；模板改为入口调用，生成测试第 5、6 项覆盖 |
| R5 | `@elysia-stack` scope 未被占用是当前状态，发布时可能已变化 | Phase 11 发布前重新查询 |
| R6 | Git 仓库未建立，tag 与 release notes 无法落地 | Q1 确认后 T1 处理 |
| R7 | CLI 生成 `.env` 并写入密钥 | 文件权限设为 `0o600`；输出提示；`.env` 已被 `.gitignore` 忽略 |
| R8 | 现有 hello 模板的 `build` / `start` 脚本依赖未声明的 CLI | 新模板把 `@elysia-stack/cli` 列为 devDependency；旧项目不在 Phase 10 修复范围 |
| R9 | 模板与文档同时改动，工作量大 | T4 与 T6 可并行；文档中的模板引用通过 `file=` 自动跟随 |
