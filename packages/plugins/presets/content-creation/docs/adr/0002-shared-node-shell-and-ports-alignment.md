# 0002 共享节点外壳与端口对齐上游 NodeFrame

- 状态：已接受
- 日期：2026-12-22
- 上游基准：`D:\open-source-projects\opentv` `3f9b254a`（`NodeFrame.tsx` / `NodeActions.tsx` / `canvas-enhancements.css` / `workspace-panels.css`）

## 背景

事实包 16 指出共享外壳仍有若干与上游不一致之处：端口没有可连/不可连/待连接状态与磁吸；错误带是单行结构且缺少被拒输入入口；浮头元信息是插件自加的胶囊；`opentv-node.css` 缺少上游增强规则。部分缺口（`wide`、`data-hovered`、frameless 判定、隐藏连接中的手柄）此前已在前序改动中落实，本 ADR 只记录本轮补齐的部分。

## 决策

1. **连接起点上下文**：`ContentCanvasConnectingContext` 增加 `origin: { nodeId, nodeKind, handleType }` 与 `pending: { upstreamNodeId?, downstreamNodeId? }`。`GraphWorkspace` 的 `onConnectStart` 记录起点节点与手柄方向，`pendingMenu` 映射为待连接方向。
2. **端口状态**：新增纯函数 `areContentNodeKindsConnectable(sourceKind, targetKind)`（`connections.ts`，复用 `matchingPorts`）。`ContentNodeCard` 按上游 `getPortCompatClass` 规则为左右端口输出 `compatible` / `incompatible`，并输出 `otv-handle-pending`；自身为起点节点时不标记。
3. **磁吸**：`ContentNodeHandle` 在 `.otv-handle-zone` 与手柄上复刻 `NodeFrame.updateMagneticHandle`，写入 `--otv-mag-x/y` 与 `data-magnetic`，离开热区或手柄时复位。
4. **错误带**：DOM 改为上游两行结构（图标 + 摘要；下方动作行）。`content-rejected` 的图片/视频节点提供「编辑被拒输入」，点击调用 `onRequestPromptFocus` 聚焦节点提示词（对应上游聚焦 dock）；「重试」保留为插件扩展。
5. **浮头元信息**：`.otv-node-eyebrow-meta` 恢复为上游纯文本样式，`data-status` 只改变文字颜色；删除 `data-kind="dimensions"` 特例规则。
6. **CSS 合同**：`opentv-node.css` 补齐 `.otv-port-dot`、`.otv-port-ch-*` 基础色、`compatible`/`incompatible`/`otv-handle-pending`、磁吸、`[data-connect-target]` 倾斜与流光、`.stale`、`.preflight-error`、`.otv-node-takes`、`.otv-shot-mini`、`.otv-audio-dialogue`、`[data-draft-connecting]` 隐藏规则。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 端口兼容/不兼容高亮 | 无 | 拖动连线时按端口类型计算并加类 | 一致（节点/端口模型映射到 `definitions`） |
| 待连接态 | 无 | `pendingMenu` 驱动 `otv-handle-pending` | 一致 |
| 磁吸 | 无 | `--otv-mag-x/y` + `data-magnetic` | 一致 |
| 错误带 | 单行 + 重试 | 上游两行结构 + 被拒输入编辑 + 重试扩展 | DOM 一致；CTA 按插件能力映射 |
| eyebrow 元信息 | 18px 胶囊 | 纯文本 + 状态着色 | 一致 |
| 端口/目标态/stale CSS | 缺失 | 已补齐 | 规则一致 |

## 保留差异（有意）

- **A/B 分支对比**：插件没有分支领域能力，工具条不提供该按钮。
- **stale / preflight-error / errorNumber / 分支前缀**：CSS 规则已备，但项目数据模型没有对应字段与校验编号，不输出这些类。
- **节点宽度**：`.otv-node` 保持 `width: 100%`，由 React Flow 节点包装层携带 `geometry.ts` 的实际宽度（等价于上游 `widthOverride` / `.wide`）。改为固定 `380px` 会破坏媒体节点按比例推导的宽度。
- **工具条定位**：2026-12-23 起已按上游实现动态 `offset/shift`（贴顶下移与右对齐），详见 ADR 0012。
- **锁定按钮、图片编辑按钮、无上传中状态**：插件扩展/领域差异。
- **媒体恢复**：上游 `RecoverableMedia` 依赖宿主原文件校验 API；插件保留客户端重试覆盖层 `.otv-recoverable-media`。

## 验证

- `test/content-node-card-bodies.dom.test.tsx`：新增端口兼容/不兼容/待连接、被拒输入编辑用例。
- 既有 `content-node-handle` / `content-node-surface` / `content-node-card-performance` / `style-contract` 通过。

## 2026-12-23 修订：未命名节点不再显示内部变量名

- 问题：`graph-flow-adapters` 与画布覆层节点列表在 `node.name` 为空时把内部 kind 写入 `name`（如 `image-generator` / `audio-generator`），卡片与面板又因 `data.name` 非空而跳过 `t(\`node.kind.${kind}\`)` 回退，于是节点标题直接显示变量名式英文 id。
- 修复：适配器改为 `name: node.name?.trim() || ""`，覆层列表改为 `node.name?.trim() || t(\`node.kind.${node.kind}\`)`；卡片/面板/故事板已有本地化回退因此生效。`test/graph-flow-adapters.test.ts` 增加断言 `data.name === ""`。
- **遗留默认名**：领域层 `defaultNodeName` 会把 Agent/模板创建的节点存为 `<kind> <n>`（如 `image-generator 1`）。新增 `parseDefaultKindNodeName()` 识别该模式，适配器输出 `nameOrdinal`，卡片、画布覆层、选择摘要改为显示 `图片生成 1` 等本地化名称；用户自定义名称保持原样。


