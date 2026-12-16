# ADR-0206：MCP 工具输入 Schema 保真（说明、约束、必填与 null 语义）

## 状态

已接受并已实现（决策于 2026-12-07）。

## 背景

MCP 工具的参数表在投影成 TypeBox 时只留了类型，其余信息全部丢弃，由此产生四个可观察的错误：

1. **说明丢失**：参数上的 `description` / `default` / `examples` 不进 Schema，模型看不到
   「这个参数是干什么的」，只能靠猜，填错参数的比例明显上升。
2. **必填被放大**：旧实现先 `Type.Object(properties)` 再给非必填项补 `Type.Optional`——补的只是
   `properties`，`required` 数组在 `Type.Object` 那一刻就已经固化成「全部属性」。
   结果：带可选参数的第三方工具**只传必填参数会被直接拒绝**。
3. **null 被强转**：共享校验器开着 `coerceTypes`，`null` 在联合类型里会命中第一个分支，
   `string` 分支把它变成 `""`、`integer` 分支变成 `0`。服务端收到的是「显式传了空值」而不是
   「没传」，于是 `minLength`、日期解析、互斥参数、乐观锁校验（`expected_checksum=""`）全线报错。
4. **`type` 列表退化**：`type: ["string","null"]` 这类写法退化成 `Type.Any()`。

## 决策

### 1. 注解与约束跟着参数走

- 注解：`description` / `default` / `examples`。`title` 不收——Pydantic 之类生成器只会把属性名
  抄进 `title`，留着会让模型以为它和 `description` 是两回事。
- 约束：`minLength` / `maxLength` / `minimum` / `maximum` / `minItems` / `maxItems`。
  `pattern` 与 `format` **刻意不收**：正则方言（如 Python 命名组）与本地解析严格度都和具体语言
  实现绑定，本地先拦会把服务端本来能接受的输入判死；这两种交给服务端。

### 2. 可选标记必须先于 `Type.Object`

必填列表只能来自服务端 Schema。可选参数在进入 `Type.Object` 之前就套上 `Type.Optional`。

### 3. null 的语义由服务端声明决定

- 转换期：可选参数包成「null 优先」的联合类型（`Type.Union([Null, value])` 顺序如此），
  这样 Ajv 的强转先试 `null` 分支、原样保留，而 `"7" → 7` 这类强转不受影响；
  注解提到外层，模型仍在属性名旁边读到说明。
- 调用期：`execute` 在发请求前用 `omitNullOptionalProperties` 递归去掉「服务端不接受 null 的
  **可选**参数」的 null，让它回到「未提供」的语义；服务端声明接受 null（`nullable`、`type` 列表
  含 `"null"`、`enum` 含 null、联合分支含 null）的参数则原样发出。必填参数永不被去掉。

### 4. `type` 列表转 null 优先联合

`["string","null"]` → `nullFirstUnion([Null, String])`；`anyOf` / `oneOf` 同样走这个包装。

## 备选方案

- **关掉共享校验器的 `coerceTypes`**：会改掉所有工具的行为（包括本地工具的 `"7" → 7`），
  影响面远大于 MCP，且回归风险不可枚举。否决，修复限定在 MCP 工具内。
- **在 MCP 工具里自己再校验一遍**：等于维护第二套校验器，与服务端声明逐渐分叉。否。
- **把 null 一律删掉再发**：服务端接受 null 的语义（例如「清空这个字段」）会被静默改成「不动」，
  这是另一种数据损坏。必须按服务端声明区分。

## 后果

- 模型能读到 MCP 工具的参数说明与默认值；带可选参数的工具只传必填参数即可调用。
- 可选参数传 null 不再被注入 `""` / `0`；服务端接受的 null 不会被吞掉。
- 长度/范围违反在本地就报字段级错误，省掉一次往返；`pattern` / `format` 违反仍由服务端判定。
- 代价：Schema 比之前大（注解与约束进上下文），每个工具多几十个 token；这是换取模型少填错的成本。
- 合同测试：
  - `packages/runtime-mcp/test/mcp-runtime-tool.test.ts`：必填列表、注解与约束位置、null 优先联合、
    可选参数 null 被去掉、服务端接受 null 时原样发出。
  - `packages/coding-agent/test/mcp-tool-input-flow.test.ts`：经 Ajv（`coerceTypes`）真实校验链路的
    四条——只传必填通过、null 不被强转、长度违反报字段级错误、说明留在交给模型的 Schema 上。
- 基线（改前，同一份 Schema）：`required` 为全部属性、仅必填调用校验失败、`null` 被改成 `0` / `""`。
