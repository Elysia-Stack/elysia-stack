# Package Version Strategy — 版本源、同步与检查

> 状态：设计稿（Phase 10 Step 2），尚未实施。
> 版本号规则见 `DATE_BASED_VERSIONING.md`。

## 1. 单一版本源

根目录 `versions.json`：

```json
{
  "version": "2026.12.24"
}
```

这是唯一人工维护版本号的地方。其他所有位置由脚本写入。

## 2. 版本落点

| 位置 | 写入内容 |
|---|---|
| 各官方包 `package.json` | `version` |
| `cli-elysia/package.json` | `version`；`dependencies["@elysia-stack/core"]` = 精确版本 |
| `create-elysia-stack/package.json` | `version`；`dependencies["@elysia-stack/cli"]` = 精确版本 |
| 各包的第三方 `dependencies` | 精确版本（从 `external` 读取） |
| `cli-elysia/src/version.ts` | `export const VERSION = '<version>'` |
| `template/api/package.json`、`template/fullstack/package.json` | 全部依赖的精确版本 |

`versions.json` 完整结构：

```json
{
  "version": "2026.12.24",
  "external": {
    "elysia": "2.0.0-rc.7",
    "@inferdi/inferdi": "7.0.1",
    "@inferdi/elysia2": "7.0.1",
    "better-auth": "1.7.31",
    "@visulima/pail": "6.0.1",
    "drizzle-orm": "0.44.7",
    "drizzle-kit": "0.30.0",
    "@types/bun": "1.3.4",
    "typescript": "5.9.3"
  }
}
```

`external` 中的精确值在实施时从 lockfile 确认。

## 3. 脚本

### 3.1 `scripts/version-sync.ts`

读取 `versions.json`，写入 §2 的所有位置。幂等。

```bash
bun run version:sync
```

### 3.2 `scripts/version-check.ts`

只读校验，不一致则非零退出。校验项：

1. `version` 是合法 SemVer，符合 `YYYY.M.D`。
2. §2 每个位置的当前值等于 `versions.json` 推导值。
3. 所有官方包 `version` 相同且等于 `versions.json` 的 `version`。
4. 模板 package.json 依赖字段中不出现 `file:`、`^`、`~`、`*`、`latest`。
5. 官方包之间的依赖字段中不存在 `^` / `~`。

```bash
bun run version:check
```

## 4. 模板版本

模板目录中的 `package.json` 包含真实版本号，由 `version-sync` 渲染。CLI 运行时不做版本逻辑，只复制文件和替换项目名。

模板中不会出现 `file:` 依赖。

## 5. 本地验证未发布包

Phase 10 官方包未发布。验证脚本在生成后的临时项目里追加 `overrides` 指向本地目录：

```json
{
  "overrides": {
    "@elysia-stack/core": "file:/abs/path/core"
  }
}
```

`overrides` 只写入临时项目，模板文件本身不被修改。

## 6. Bun Workspace

根 `package.json` 声明 workspaces：

```json
{
  "name": "elysia-stack",
  "private": true,
  "workspaces": ["core", "cli-elysia", "create-elysia-stack", "packages/*"]
}
```

验证应用不进 workspace。

**Workspace 迁移步骤：**

1. 创建根 `package.json`（如上）。
2. 删除各包独立的 `bun.lock` 和 `node_modules`。
3. 在根目录执行 `bun install`，生成统一的 `bun.lock`。
4. 验证：`bun test` 全量通过、`bun x tsc --noEmit` 零错误。
5. 确认验证应用未被纳入 workspace（其 `node_modules` 独立存在）。
6. 确认 `npm pack --dry-run` 各包的输出不含 `file:` 引用。

## 7. Git Tag

每个发布打 annotated tag `vYYYY.M.D`。tag 指向通过 `version-check` 的提交。

## 8. Phase 10 与 Phase 11 分工

| 任务 | Phase |
|---|---|
| `versions.json`、`version-sync`、`version-check` | 10 |
| 模板渲染、CLI 创建体验、本地模式生成测试 | 10 |
| Git 仓库初始化 | 10 |
| npm 发布、registry 模式生成测试 | 11 |
