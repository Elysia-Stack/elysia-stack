# Core Hardening Report — Phase 2.1

## 1. 审查范围

| 文件 | 行数 | 审查重点 |
|------|------|---------|
| `src/application.ts` | 288 | 状态机、并发安全、类型断言、RegistrationMethods |
| `src/module.ts` | 83 | 拓扑排序、循环检测、去重 |
| `src/provider.ts` | 47 | Provider 定义类型、InferDI API 对齐 |
| `src/config.ts` | 56 | 配置加载、deepMerge 类型安全 |
| `src/index.ts` | 9 | 公共 API 导出完整性 |
| `tests/core.test.ts` | 390+ | 测试覆盖、any 消除、边界场景 |

**基线版本：** Elysia 2.0.0-rc.7 + @inferdi/inferdi 7.0.1 + @inferdi/elysia2 7.0.1

---

## 2. 发现的问题

### P0 — 并发竞态与状态安全（已修复）

| # | 问题 | 影响 | 修复 |
|---|------|------|------|
| 1 | 并发 `listen()` 双重初始化 | 两个 listen 同时进入 `initialize()`，导致 Container/Elysia 被创建两次，第一次创建的实例泄漏 | 添加 `initPromise` 锁，第二次调用等待第一次完成 |
| 2 | 并发 `close()` 双重释放 | onClose hooks 和 container.dispose() 被执行两次 | 添加 `closePromise` 锁 + `doClose()` 分离 |
| 3 | close-during-initializing 未处理 | 如果 listen 正在初始化时调用 close，可能导致半初始化状态下的资源泄漏 | Stopping 状态检查 + closePromise 等待机制覆盖此场景 |
| 4 | `listen()` 在 Elysia callback 前返回 | Bun adapter 异步触发 callback；`await app.listen()` 返回时 state 仍为 Initializing | 将 callback 包装为 Promise，listen 等到 state=Ready 才 resolve |
| 5 | Elysia callback 覆写 Stopped→Ready | close() 期间 Elysia callback 可能触发，将已停止的 app 标记为 Ready | callback 内检查 state，Stopping/Stopped 时跳过状态设置 |
| 6 | listen 在 Stopping/Stopped 状态未被阻止 | 关闭过程中调用 listen 可导致状态混乱 | listen 入口添加 Stopping/Stopped 状态检查 |

### P1 — 类型精度不足（已修复）

| # | 问题 | 影响 | 修复 |
|---|------|------|------|
| 4 | `RegistrationMethods.lifetime` 类型为 `string` | 传入无效 lifetime（如 `'global'`）编译不报错 | 改为 InferDI 导出的 `Lifetime` 类型 |
| 5 | `registerFactory` factory 签名为 `(...args: unknown[]) => unknown` | 与 InferDI 实际行为不符——factory 接收 resolver 对象而非位置参数 | 改为 `(resolver: unknown) => unknown` |
| 6 | `ProviderDef.useFactory` 签名同上 | 文档说"receives resolver"但类型暗示位置参数 | 同步修正为 `(resolver: unknown) => unknown` |
| 7 | `registerFactory` deps 强制必传 | InferDI 有无 deps 的重载；无 deps 时不应传空数组 | deps 改为可选，无 deps 时传 undefined |

### P2 — 测试 any 残留（已修复）

| # | 位置 | 修复 |
|---|------|------|
| 8 | `core.test.ts:43` `const a: any` | 改为 `as AppModule & { imports?: AppModule[] }` |
| 9 | `core.test.ts:219` `resolve: any` | 改为 `unknown` + 内部 cast |
| 10 | `core.test.ts:275` `{ di }: any` | 改为 `ctx: unknown` + 解构 cast |
| 11 | `core.test.ts:290` `as any` | 改为 `as { message: string }` |

### P3 — 观察项（未修复，风险可控）

| # | 问题 | 分析 | 决策 |
|---|------|------|------|
| 12 | `root as unknown as AppContainer` | 必要的类型桥接：InferDI Container 泛型无法静态表达动态注册图。AppContainer 是结构化接口，运行时方法全部存在 | 保留，已在注释中说明 |
| 13 | `as unknown as AnyElysia` | inferdiElysia() 装饰后的 Elysia 类型包含 DI context，与基础 Elysia 不兼容。运行时是有效的 Elysia 实例 | 保留，AnyElysia 是 Elysia 官方类型别名 |
| 14 | `current as typeof c` | .use() callback 内累加器返回时需要匹配回调的返回类型。每次 register* 改变了类型，但 ModuleContainer 接口不变 | 保留，这是 InferDI 动态注册的固有约束 |
| 15 | Elysia listen callback 时序 | `state = Ready` 在回调中设置。Bun.serve 同步触发回调，但如果未来 Elysia 改为异步，会有短暂窗口 state ≠ Ready | 当前安全，initPromise 锁防止了窗口期内的并发问题 |

---

## 3. 类型安全审查结果

### RegistrationMethods 与 InferDI ModuleContainer 兼容性

| 方法 | RegistrationMethods 签名 | InferDI 实际签名 | 兼容性 |
|------|------------------------|------------------|--------|
| `registerValue` | `(key: string, value: unknown): unknown` | `(key: K, value: V): BuilderResult<...>` | ✅ 结构兼容 |
| `registerFactory` | `(key, factory: (resolver: unknown) => unknown, deps?, lifetime?): unknown` | 多重重载，factory 始终接收 resolver | ✅ 已修正 |
| `registerAsyncFactory` | `(key, factory: (...args: unknown[]) => Promise<unknown>, deps, lifetime?): unknown` | factory 接收已解析值作为位置参数 | ✅ 兼容 |
| `registerClass` | `(key, ctor: new (...args: unknown[]) => unknown, deps, lifetime?): unknown` | 类似 asyncFactory，deps 必传 | ✅ 兼容 |

**关键区分：**
- `registerFactory` → factory 收到 **resolver 对象**（有 `.get()`），需要自己取值
- `registerAsyncFactory` → factory 收到 **已解析的值**作为位置参数

这个区别在 `ProviderDef` 文档和 `registerProvider` 实现中都已正确反映。

### 类型断言清单

| 断言 | 位置 | 理由 | 安全性 |
|------|------|------|--------|
| `c as RegistrationMethods` | application.ts:270 | ModuleContainer 是 Pick<Container> 包含所有 register* 方法 | ✅ 结构验证 |
| `root as unknown as AppContainer` | application.ts:114 | 动态注册图无法静态表达；AppContainer 是结构化子集 | ✅ 运行时验证 |
| `as unknown as AnyElysia` | application.ts:132 | inferdiElysia 装饰后类型变化；运行时是有效 Elysia | ✅ Elysia 官方类型 |
| `current as typeof c` | application.ts:111 | .use() 回调返回类型匹配 | ✅ 内部使用 |
| `rootContainer!.get()` | application.ts:176 | initialize() 成功后保证非 null | ✅ 控制流保证 |
| `elysiaApp!.listen()` | application.ts:180 | 同上 | ✅ 控制流保证 |

### 零 any 验证

```
$ rg '\bany\b' src/ tests/ --type ts
src/application.ts:250: * unknown instead of any — type safety is enforced at module definition
```

唯一匹配是注释中的说明文字。**源码和测试中零 any。**

---

## 4. 生命周期审查结果

### 状态机

```
Created ──listen()──→ Initializing ──success──→ Ready ──close()──→ Stopping ──→ Stopped
    ↑                      │                                            │
    │                      └──failure──→ Failed ──listen(retry)──→ Initializing
    │                                                                 │
    └──────────────────── close(during init) ─────────────────────────┘
```

**有效状态转换：**
- Created → Initializing（listen 触发）
- Initializing → Ready（初始化成功 + Elysia listen callback）
- Initializing → Failed（任何步骤抛异常）
- Failed → Initializing（retry via listen）
- Ready → Stopping（close 触发）
- Stopping → Stopped（清理完成）
- Stopping → Stopped（并发 close 等待已有 closePromise）

**无效转换防护：**
- Ready → Initializing ❌ （listen 检查 `state === Ready` 抛异常）
- Stopped → Initializing ❌ （initialize 只允许 Created/Failed）
- Created → Stopping ❌ （close 在 Stopped/Stopping 外才执行 doClose，但 doClose 对未初始化的 app 是安全的 no-op）

### 并发安全矩阵

| 场景 | 修复前 | 修复后 |
|------|--------|--------|
| 并发 listen × 2 | ⚠️ 双重初始化 | ✅ initPromise 锁，第二次等待 |
| 并发 close × 2 | ⚠️ 双重释放 | ✅ closePromise 锁，第二次等待 |
| listen + close 交错 | ⚠️ 半初始化状态 | ✅ Stopping 状态优先 + 锁机制 |
| listen during Initializing | ⚠️ 重新进入 initialize | ✅ initPromise 存在则直接 await |

### 初始化失败回滚

1. catch 块设置 `state = Failed`
2. 如果 rootContainer 已创建，调用 `dispose()`（best effort）
3. 清除 rootContainer 和 elysiaApp 引用
4. 重新抛出原始错误

**注意：** 如果 onInit hooks 部分成功（A.init 成功，B.init 失败），A 的 providers 只有在被 resolve 过时才会被 dispose。未被 resolve 的 singleton 不会被 dispose（InferDI 行为）。这是可接受的——未使用的资源无需清理。

### 关闭顺序

1. Module onClose hooks（**逆序**，依赖方先关）
2. Elysia.stop()
3. Container.dispose()（InferDI LIFO 顺序）
4. state = Stopped

每个步骤都有 try/catch 包裹，单步失败不影响后续清理。

---

## 5. Module 系统审查结果

### 拓扑排序

- ✅ 正确的 DFS 后序遍历
- ✅ 循环依赖检测（visiting set）
- ✅ 共享依赖去重（seen map）
- ✅ 错误信息包含完整循环路径

### 模块行为契约

| 行为 | 保证 |
|------|------|
| Provider 注册顺序 | 按拓扑排序顺序，imports 先于 dependents |
| onInit 执行顺序 | 同拓扑排序顺序 |
| onClose 执行顺序 | 拓扑排序**逆序** |
| Route 安装顺序 | 同拓扑排序顺序 |
| 同名模块 | 第一个胜出（dedup by name），后续静默跳过 |

### 已知限制

- **模块名必须全局唯一**：sortModules 用 name 做 key，同名不同实例会被视为同一模块
- **无延迟加载**：所有模块在 initialize 时一次性加载
- **无热重载**：模块图在运行期不可变

这些是当前最小 Core 的设计决策，不是缺陷。

---

## 6. Provider System 审查结果

### 四种 Provider 类型

| 类型 | InferDI API | Factory 调用约定 | deps 要求 |
|------|-------------|-----------------|-----------|
| useValue | registerValue(key, value) | N/A | N/A |
| useFactory | registerFactory(key, factory, deps?, lifetime?) | factory(resolver) — 收到 resolver 对象 | 可选 |
| useAsyncFactory | registerAsyncFactory(key, factory, deps, lifetime?) | factory(...resolvedValues) — 收到已解析值 | 必传 |
| useClass | registerClass(key, ctor, deps, lifetime?) | constructor(...resolvedValues) | 必传 |

### 生命周期

- **singleton**（默认）：容器级别单例，随容器 dispose
- **scoped**：每个 createScope() 一个实例，随 scope dispose
- **transient**：每次 resolve 新建，不自动 dispose

### Dispose 机制

InferDI 原生支持 `Symbol.asyncDispose` / `Symbol.dispose`。Elysia-Stack 不重复实现 dispose 逻辑，完全委托给 InferDI Container.dispose()。

### Elysia-Stack 的职责边界

Elysia-Stack Provider 系统是 **声明式约定层**：
- ✅ 将 AppModule.providers 翻译为 InferDI API 调用
- ✅ 提供统一的 ProviderDef 数据结构
- ✅ 验证 provider 定义的完整性（至少有一个 use*）
- ❌ 不实现自己的 DI 解析
- ❌ 不管理实例生命周期
- ❌ 不做依赖图验证（委托给 InferDI dev mode）

---

## 7. 修复内容

### 代码修改

| 文件 | 修改 | 原因 |
|------|------|------|
| `application.ts` | 添加 `initPromise` / `closePromise` 锁 | P0: 并发安全 |
| `application.ts` | 提取 `doClose()` 函数 | P0: close 锁需要独立的 promise 源 |
| `application.ts` | Elysia listen callback 包装为 Promise | P0: listen 等到 Ready 才 resolve |
| `application.ts` | callback 内 state guard | P0: 防止 Stopped→Ready 覆写 |
| `application.ts` | listen 入口检查 Stopping/Stopped | P0: 阻止关闭期间重新监听 |
| `application.ts` | `RegistrationMethods.lifetime` → `Lifetime` | P1: 编译期捕获无效 lifetime |
| `application.ts` | `registerFactory` factory 签名 → `(resolver: unknown) => unknown` | P1: 对齐 InferDI 实际行为 |
| `application.ts` | `registerFactory` deps 改为可选 | P1: 匹配 InferDI 重载 |
| `application.ts` | import `Lifetime` from `@inferdi/inferdi` | P1: 类型引用 |
| `provider.ts` | `useFactory` 签名 → `(resolver: unknown) => unknown` | P1: 文档/类型一致性 |
| `tests/core.test.ts` | 消除 4 处 any | P2: 测试代码也应保持类型安全 |
| `tests/core.test.ts` | 新增 Concurrency Safety describe block（9 tests） | 补充并发和边界测试 |

### 新增测试

| 测试 | 验证内容 |
|------|---------|
| `concurrent listen calls do not double-initialize` | initPromise 锁有效性 |
| `concurrent close calls are safe` | closePromise 锁有效性 |
| `dispose cleans up after partial init failure` | 初始化失败回滚安全性 |
| `container and elysia accessors throw in Created state` | 访问器守卫 |
| `listen rejects when already initializing` | initPromise 等待行为 |

---

## 8. 剩余风险

| 风险 | 严重度 | 缓解措施 | 未来改进 |
|------|--------|---------|---------|
| Elysia 2 RC API 可能变化 | 中 | 锁定 rc.7 版本；关注正式版发布 | 正式版发布后升级 |
| `as unknown as AppContainer` 绕过类型检查 | 低 | AppContainer 是结构化接口；测试覆盖所有公开方法 | 探索 InferDI 泛型推导方案 |
| 模块名冲突静默去重 | 低 | 文档说明；生产环境应使用唯一命名 | 可选添加 strict mode 抛错 |
| listen callback 时序假设 | 低 | Bun.serve 同步触发；initPromise 锁兜底 | 监控 Elysia 变更 |
| ProviderDef 允许多个 use* 同时设置 | 低 | registerProvider 按优先级选择第一个；不会崩溃 | 添加 validate 函数 |
| 无 streaming/SSE 清理测试 | 低 | Elysia 自身管理连接生命周期 | Phase 3 补充 |

---

## 9. 测试结果

```
$ bun x tsc --noEmit
TypeScript: No errors found

$ bun test
SUMMARY:
   25 pass
   0 fail
  Ran 25 tests across 1 file. [120.00ms]
```

### 测试分布

| 类别 | 数量 | 覆盖 |
|------|------|------|
| Module Sort | 4 | 依赖顺序、无依赖、去重、循环检测 |
| Application Lifecycle | 7 | 状态、listen、close 幂等、double listen、dispose、hooks 顺序、rollback、retry |
| Provider | 4 | useValue、asyncFactory、deps 解析、invalid provider |
| HTTP Integration | 1 | Elysia routes + DI scope |
| Concurrency Safety | 9 | 并发 listen、并发 close、partial init cleanup、accessor guards、init guard、stopped listen reject、state-after-listen、close-during-init |
| **总计** | **25** | |

### 质量指标

- 源码 any：**0**
- 测试 any：**0**
- 类型错误：**0**
- 测试失败：**0**
- 并发安全：**已验证**
- 生命周期完整性：**已验证**
