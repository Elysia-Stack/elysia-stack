# Date-Based Versioning — Elysia-Stack 版本管理规范

> 状态：设计稿（Phase 10 Step 2），尚未实施。

## 1. 版本格式

```text
YYYY.M.D
```

月、日不补零。`2026.12.24`、`2027.1.5` 合法；`2027.01.05` 非法（前导零违反 SemVer）。

## 2. 统一版本

所有官方包使用同一个日期版本：

```text
@elysia-stack/core       2026.12.24
@elysia-stack/cli        2026.12.24
@elysia-stack/logger     2026.12.24
@elysia-stack/auth       2026.12.24
@elysia-stack/database   2026.12.24
create-elysia-stack      2026.12.24
```

每次发布，所有包一起前进到同一版本号。未修改的包也重新发布（npm 允许内容相同的 tarball 以新版本号发布）。

## 3. 版本源

根目录 `versions.json` 是唯一人工维护版本号的地方：

```json
{
  "version": "2026.12.24"
}
```

`version-sync.ts` 读取此文件，写入所有官方包的 `package.json`、CLI 的 `src/version.ts`、模板的 `package.json`。

`version-check.ts` 验证所有位置与 `versions.json` 一致。

## 4. 依赖规则

| 位置 | 规则 |
|---|---|
| 官方包之间的 `dependencies` | 精确版本：`"@elysia-stack/core": "2026.12.24"` |
| 官方包对第三方 | 精确版本：`"better-auth": "1.7.31"` |
| 模板的所有依赖 | 精确版本 |
| 所有依赖字段 | 禁止 `^`、`~`、`*`、`latest` |

不使用 peerDependencies 范围窗口。官方包之间用精确 `dependencies` 即可。

## 5. Git Tag

每个发布一个 annotated tag：`v2026.12.24`。

## 6. 发布日

以 UTC 为准。版本号由 `date -u +%Y.%-m.%-d` 得出。

## 7. 不在当前范围内

以下机制第一版不实现：

- RC / 预发布版本
- 同日多次发布（`-1`、`-2` 后缀）
- 单包紧急发布
- 多种 dist-tag 管理
- peerDependencies 同年兼容窗口
- 发布失败自动恢复
- 版本状态机

如果未来需要这些能力，再按需添加。当前只支持最简单的「同一天、同版本、全部包一起发」。

## 8. 禁止事项

| 禁止 | 说明 |
|---|---|
| `0.1.0` 等传统版本 | 方向已确定 |
| 补零的月、日 | 非法 SemVer |
| `^`、`~`、`*`、`latest` | 不可复现 |
| 在多个文件手写版本号 | 唯一版本源是 `versions.json` |
| 模板中出现 `file:` 依赖 | 正式模板只引用 registry 版本 |
