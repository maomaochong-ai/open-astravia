# 0013 节点流动效果：语义边、流动连接线与通道配色

- 状态：已接受
- 日期：2026-12-23
- 上游基准：`web/src/components/canvas/edges/SemanticEdge.tsx`、`edges/FlowingConnectionLine.tsx`、`canvas-enhancements.css`（788-1125）、`CanvasWorkspace.tsx`（边数据构造 700-760）

## 背景

上游连线不是默认直线/贝塞尔，而是一套带通道语义的流动效果：边从卡片边框引出短茎（handle 在卡片外 13px），按源节点输出通道着色（文本/图片/视频/音频）；选中、悬停、运行中或刚创建的边叠加一条 `stroke-dasharray: 16 44` 的流光；拖线时使用 `FlowingConnectionLine`（按 handle 对齐 + 流光覆盖层，反拖时反向流动）；悬停/选中时边中点浮出标签胶囊与断开按钮。插件此前只有 React Flow 默认边 + 静态主色描边，没有通道配色、流光、标签/删除胶囊和流动连接线。

## 差异清单

| 项目 | 上游 | 插件（修改前） | 结论 |
| --- | --- | --- | --- |
| 边组件 | `SemanticEdge`：`BaseEdge` + 短茎 bezier + `otv-semantic-edge-path otv-edge-ch-*` | React Flow 默认边，单色描边 | 已对齐 |
| 通道配色 | text 边线 / image accent / video cyan / audio gold，选中/动画时按通道提亮 | 无通道区分（全部主色） | 已对齐 |
| 流动覆盖层 | `flowing / selected / animated` 时绘制 `.otv-edge-flow-overlay`，`otv-edge-flow` 1.2s 线性无限循环 | 无 | 已对齐 |
| 流动触发 | `animated`、源/目标节点运行中、选中边、选中节点相连的边、最近创建边（2.4s） | 无 | 已实现：运行中 / 选中节点 / 选中边 / 最近创建边 2.4s 高亮（`recentEdgeIds` + 定时器） |
| 拖线连接线 | `FlowingConnectionLine`：从节点边界起笔 + 流动覆盖层 + `data-connect-channel` 通道色 | 默认直线连接线，无通道色 | 已对齐 |
| 边标签/删除 | `EdgeLabelRenderer` 胶囊：通道圆点 + 标签 + 删除按钮（悬停/选中显示） | 无胶囊；删除走工具栏/键盘 | 胶囊 + 悬停断开按钮已实现；插件边没有语义标签文本，胶囊只显示断开按钮 |
| 减少动画 | `prefers-reduced-motion` 关闭流动动画 | 无 | 已对齐 |

## 决策

1. **`SemanticEdge.tsx`**（插件）：移植上游 `computeEdgeAnchors` 与 `buildStemmedBezierPath`（卡片边框短茎、反向连接时的中间折返），`BaseEdge` 带 `.otv-semantic-edge-path.otv-edge-ch-<channel>`；`flowing || selected || animated` 时追加 `.otv-edge-flow-overlay`；`EdgeLabelRenderer` 渲染 `.otv-edge-label-pill`，包含通道圆点、标签文本（如有）与 `.otv-edge-delete-btn`（点击调用 `data.onDelete`）。
2. **`FlowingConnectionLine.tsx`**（插件）：移植上游 `FlowingConnectionLine`，`connectionLineComponent` 挂到 React Flow；`EdgeLabelRenderer` 不需要。
3. **通道来源**：`GraphWorkspace` 的 `synchronizedEdges` 用源节点 kind + `getContentNodePortChannel(kind, "right")` 写 `data.channel`；`animated` 取源/目标节点 `running/queued`；`flowing` 再并入选中节点相连的边；`onDelete` 派发 `edge.delete` 命令。
4. **拖线通道色**：连接起点上下文已有 `connectOrigin.nodeKind + handleType`，据此在 `.otv-flow-wrap` 输出 `data-connect-channel`，`react-flow__connection-path` 与 `.otv-connection-flow-overlay` 按通道着色。
5. **CSS**：`flow-stage.css` 追加上游 `.otv-flow-wrap .react-flow__edge-path.otv-edge-ch-*`、`:hover/:selected/.animated` 提亮、`react-flow__connection-path`、`@keyframes otv-edge-flow`、`.otv-edge-flow-overlay` / `.otv-connection-flow-overlay`、标签胶囊与删除按钮显示规则、`prefers-reduced-motion` 降级。

## 与上游一致性

- 边路径几何（短茎 bezier）、通道配色、流光关键帧与标签胶囊结构对齐上游。
- 连接线几何与流光对齐上游（含反向拖线 `is-reverse`）。
- 尚存差异：
  - 插件边没有 `label`/语义标签文本，胶囊为空态（仅断开按钮），不显示通道文字标签；
  - 未接入上游 `pending connection` 虚线层（拖到空白后等待选择节点的预览路径）——插件拖到空白直接弹出创建菜单；
  - 最近创建边（2.4s）流光已于 2026-12-23 实现（`GraphWorkspace` 对新增边 id 追踪 2400ms）。
  - 插件仍保留自身的 `is-related` 选中边描边规则。

## 验证

- `test/style-contract.test.ts` 校验节点/边必需类与样式不变量通过。
- `test/graph-workspace-interactions.test.tsx` 通过（边配置/删除交互未受影响）。
- 新增纯函数单测 `test/semantic-edge.test.ts` 覆盖短茎路径生成与反向通道常量。
