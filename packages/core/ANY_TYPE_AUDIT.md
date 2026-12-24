# InferDI any 类型边界审计报告

## 1. 当前 any 清单

| 文件 | 行号 | 用途 | 影响范围 |
|------|------|------|---------|
| `application.ts` | 44 | `Elysia<any×8>` AppHandle 返回类型 | 对外 API |
| `application.ts` | 47 | `container: any` AppHandle 属性 | 对外 API |
| `application.ts` | 66 | `Elysia<any×8>` 内部变量 | 内部 |
| `application.ts` | 67 | `rootContainer: any` 内部变量 | 内部 |
| `application.ts` | 94 | `const root: any` container 创建 | 核心注册逻辑 |
| `application.ts` | 219 | `registerProvider(container: any)` | 内部辅助函数 |
| `module.ts` | 33 | `Elysia<any×8>` routes 返回类型 | Module 定义 |
| `provider.ts` | 25,28,31 | `(...args: any[])` factory 签名 | Provider 定义 |
| `config.ts` | 41 | `Record<string, any>` deepMerge | 内部工具 |

**总计：9 处 any，其中 4 处在对外 API 中。**

## 2. InferDI 类型系统分析

### Container 泛型增长机制

每个 `register*` / `.use()` 调用返回 `BuilderResult<AddRegistration<T, K, S>>`，通过交叉类型扩展图。链式调用保持完整类型信息。

### Module 组合机制

`.use(fn)` 接受 `Module<Requirements, Provides, PossibleKeys>` 函数，返回 `BuilderResult<ApplyModule<T, M>>`。多个模块通过链式 `.use()` 组合，类型逐步累积。

### inferdiElysia 的容器要求

`inferdiElysia()` 接受 `InferdiRoot` 接口（`@inferdi/elysia2/dist/index.d.ts:31`）：

```typescript
interface InferdiRoot<Scope extends InferdiScope = InferdiScope> {
    createScope(): Scope;
}
```

这是**结构化类型**，不要求完整的 `Container<T>` 泛型。任何有 `createScope()` 方法的对象都满足。测试中使用 `{ createScope: vi.fn() }` 作为 mock root（`elysia2.test.ts`）。

### 关键发现

1. **InferDI Module 是纯函数**：`(c: ModuleContainer<Req>) => ModuleContainer<Req & Prov>`。可以在运行时动态组合。
2. **`.use()` 保持类型链**：每次 `.use(module)` 返回新的 Container 类型，包含该模块的 provides。
3. **`inferdiElysia` 不要求完整 Container 类型**：只需要结构化的 `createScope()` 方法。
4. **Handler 级类型安全来自 adapter**：`di.scope.get(key)` 的类型由 scope 的泛型参数决定，与 root container 的声明方式无关。

## 3. 为什么当前实现使用了 any

当前实现的错误假设：**"动态模块注册与 InferDI 静态类型不兼容"**。

实际上，InferDI 提供了 `.use()` 来组合模块，且 `inferdiElysia` 只要求结构化接口。问题不在于 InferDI，而在于我们没有使用 InferDI Module 作为组合单元。

## 4. 替代方案比较

### A. 当前 any 方案
- 类型安全：❌ 对外 API 泄漏 any
- 复杂度：低
- DX：差（container 无自动补全）
- 可维护性：差

### B. 将 any 限制在 adapter 边界
- 类型安全：⚠️ 内部仍用 any，但对外暴露正确类型
- 复杂度：低
- DX：中等
- 可维护性：中等

### C. 使用 InferDI Module + .use() 链式组合 ✅ 推荐
- 类型安全：✅ 完整类型链
- 复杂度：中等（需要将 Provider 转换为 InferDI Module 函数）
- DX：好（container 有完整自动补全）
- 可维护性：好（利用 InferDI 原生机制）

### D. 递归泛型推导模块组合
- 类型安全：✅
- 复杂度：高
- DX：好
- 可维护性：差（复杂类型体操）

### E. Builder 模式逐步累积
- 类型安全：✅
- 复杂度：高
- DX：好但冗长
- 可维护性：中等

## 5. 结论

### 1. 当前 any 是否不可避免？

**否。** InferDI 的 `.use()` + Module 机制正是为动态组合设计的。每个 Application Module 可以导出一个 InferDI Module 函数，通过 `.use()` 链式组合。

### 2. 能否将 any 缩小到一个函数？

**可以完全消除。** 方案 C 不需要任何 any。

### 3. defineApp 能否保留模块和 Provider 类型？

**可以。** 通过泛型参数和 `.use()` 链，Container 类型在构建过程中逐步累积。但由于 TypeScript 对可变长度数组的类型推导限制，实际方案是：
- 模块定义时提供 InferDI Module 函数（类型完整）
- `defineApp` 内部通过 reduce + `.use()` 组合（类型在运行时丢失但在 handler 级别恢复）
- `inferdiElysia` 接受结构化 `InferdiRoot`，不依赖完整 Container 泛型

### 4. 外部开发者能否获得完整类型检查？

**在 handler 级别：是的。** `di.scope.get(key)` 的类型由 InferDI adapter 从 scope 泛型推导。
**在 defineApp 级别：部分。** 模块组合的最终类型无法在 `defineApp` 返回值上完整表达（TypeScript 限制），但模块定义本身是完全类型安全的。

### 5. 是否值得消除 any？

**是的。** 原因：
- 对外 API 中的 `container: any` 严重影响 DX
- InferDI 已提供正确的抽象（Module + .use()）
- 实现复杂度增加可控
- 不牺牲模块系统的可扩展性

## 6. 分类

### 必须修复
- `AppHandle.container: any` → 使用 `InferdiRoot` 或具体 Container 类型
- `registerProvider(container: any)` → 使用 InferDI Module 函数替代
- `const root: any` → 使用 `.use()` 链式构建

### 可以接受
- `Elysia<any×8>` → Elysia 自身类型参数过多，使用 `_Elysia` alias 或直接 `Elysia` 不带参数
- `(...args: any[])` in ProviderDef → 改为 `Function` 或更精确的类型
- `Record<string, any>` in deepMerge → 改为 `Record<string, unknown>`

### 暂时保留
- 无

## 7. 推荐实施方案

将每个 Application Module 的 providers 转换为 InferDI Module 函数：

```typescript
// Module 定义
export function userModule(root: Container<any>) {
  return root
    .registerAsyncFactory(USER_REPO_KEY, ...)
    .registerClass(USER_SERVICE_KEY, ...)
}

// Application 构建
const root = new Container()
  .declareScopeInputs<DefaultScopeInputs>()
  .registerValue(CONFIG_KEY, config)
  .use(databaseModule)    // ← 类型链保持
  .use(userModule)        // ← 类型链保持

// inferdiElysia 接受结构化接口
inferdiElysia({ container: root })  // ← 无需 any
```

这样 `any` 仅出现在模块函数的参数类型中（因为模块不知道上游注册了什么），但 `.use()` 的返回值保持完整类型链。
