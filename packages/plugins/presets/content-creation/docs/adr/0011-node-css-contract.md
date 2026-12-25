# 0011 节点 CSS 合同与上游规则对齐

- 状态：已接受
- 日期：2026-12-22
- 上游基准：`workspace-panels.css`（538-1083）、`canvas-enhancements.css`（7-459）、`recoverable-media.css`、`Stage3DNode.css`

## 背景

`src/node/opentv-node.css` 是对上游节点样式的中文注释切分版，缺少多个选择器；`stage3d-node.css` 与上游字节一致。部分规则（`.otv-node-frameless` 组合、`[data-connecting]` 隐藏）已在前序轮次落地。

## 决策

按上游源文件逐条补进 `opentv-node.css`（全部使用 `--otv-*` / `--od-*` token，无字面颜色）：

| 规则 | 来源 | 用途 |
| --- | --- | --- |
| `.otv-node-eyebrow-meta` 纯文本 + `data-status` 着色 | `workspace-panels.css:601-610` | 浮头元信息 |
| `.otv-port-dot` + `.otv-port-ch-*` 基础色 | `canvas-enhancements.css:8-51` | 端口圆点与通道色 |
| `compatible` / `incompatible` / `otv-handle-pending` + `otv-port-pulse` | `canvas-enhancements.css:54-187` | 连接时端口反馈 |
| 磁吸 `translate: var(--otv-mag-x/y)` + `[data-magnetic]` + reduced-motion | `canvas-enhancements.css:206-236` | 端口跟随指针 |
| `@property --otv-glow-angle`、`[data-connect-target]` 倾斜/流光 | `canvas-enhancements.css:272-362` | 连接目标卡片反馈 |
| `.stale` / `.preflight-error` / `.otv-badge-stale` / `.otv-node-stale-pill` | `canvas-enhancements.css:364-454`、`workspace-panels.css` | 过期与校验错误状态（规则就绪，无数据字段不触发） |
| `.otv-node-takes` / `.otv-shot-mini` / `.otv-audio-dialogue` | `workspace-panels.css:642-647,966-974,1074-1083` | 齐全节点类合同 |
| `[data-draft-connecting="true"]` 隐藏手柄/tooltip | `canvas-enhancements.css:285-298` | 拖线期间隐藏端口 |

同时删除插件自加的 `.otv-audio-empty.otv-audio-empty-rich` 内边距覆盖与 `data-kind="dimensions"` 特例规则（见 ADR 0006 / 0002）。

## 与上游一致性

- 上述类名与声明值与上游对应规则一致；仅保留插件已存在的扩展类（`.otv-recoverable-media`、`.otv-node-prompt-empty`、`.otv-editor-preview-media`、`.otv-flow-wrap.is-box-selecting` 等）。
- `stage3d-node.css` 保持与上游 `Stage3DNode.css` 字节一致，未改动。

## 保留差异

- 上游 `.otv-toast-stack.otv-workflow-errors` 系列属于画布 toast 层，不在节点范围。
- 上游 `recoverable-media.css`（`.otv-original-preview` / `.otv-asset-recovery`）依赖宿主原文件校验 API，插件保留 `.otv-recoverable-media`。
- `NodeResizer` / 工具条固定 offset 等 React Flow 相关差异见 ADR 0002。

## 2026-12-24 补充

- 节点字体统一为 `--otv-font-sans`，提示词内部间距统一 14px，底栏按钮字号统一 `--od-text-sm`，实体行间距统一 `--od-space-4`（ADR 0019）。
- `.otv-node-frameless .otv-media-stage` 背景与表面统一为 `--otv-elevated`，`.otv-editor-empty` 铺满高度，消除节点内部底部灰带（ADR 0019）。

## 验证

- `test/style-contract.test.ts`（5 条：必需类存在、无硬编码颜色、括号平衡、layer-order）通过。
- 节点 DOM 测试（`content-node-card-bodies`、`content-node-surface`、`content-node-handle`、`content-video-preview`）通过。
