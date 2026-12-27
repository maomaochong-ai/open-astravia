# 0011 节点 CSS 合同与参考实现规则对齐

- 状态：已接受
- 日期：2026-12-22
- 参考基线：`workspace-panels.css`（538-1083）、`canvas-enhancements.css`（7-459）、`recoverable-media.css`、`Stage3DNode.css`

## 背景

`src/node/content-node.css` 是对参考实现节点样式的中文注释切分版，缺少多个选择器；`stage3d-node.css` 与参考实现字节一致。部分规则（`.cc-node-frameless` 组合、`[data-connecting]` 隐藏）已在前序轮次落地。

## 决策

按参考实现源文件逐条补进 `content-node.css`（全部使用 `--cc-*` / `--od-*` token，无字面颜色）：

| 规则 | 来源 | 用途 |
| --- | --- | --- |
| `.cc-node-eyebrow-meta` 纯文本 + `data-status` 着色 | `workspace-panels.css:601-610` | 浮头元信息 |
| `.cc-port-dot` + `.cc-port-ch-*` 基础色 | `canvas-enhancements.css:8-51` | 端口圆点与通道色 |
| `compatible` / `incompatible` / `cc-handle-pending` + `cc-port-pulse` | `canvas-enhancements.css:54-187` | 连接时端口反馈 |
| 磁吸 `translate: var(--cc-mag-x/y)` + `[data-magnetic]` + reduced-motion | `canvas-enhancements.css:206-236` | 端口跟随指针 |
| `@property --cc-glow-angle`、`[data-connect-target]` 倾斜/流光 | `canvas-enhancements.css:272-362` | 连接目标卡片反馈 |
| `.stale` / `.preflight-error` / `.cc-badge-stale` / `.cc-node-stale-pill` | `canvas-enhancements.css:364-454`、`workspace-panels.css` | 过期与校验错误状态（规则就绪，无数据字段不触发） |
| `.cc-node-takes` / `.cc-shot-mini` / `.cc-audio-dialogue` | `workspace-panels.css:642-647,966-974,1074-1083` | 齐全节点类合同 |
| `[data-draft-connecting="true"]` 隐藏手柄/tooltip | `canvas-enhancements.css:285-298` | 拖线期间隐藏端口 |

同时删除插件自加的 `.cc-audio-empty.cc-audio-empty-rich` 内边距覆盖与 `data-kind="dimensions"` 特例规则（见 ADR 0006 / 0002）。

## 一致性核对

- 上述类名与声明值与参考实现对应规则一致；仅保留插件已存在的扩展类（`.cc-recoverable-media`、`.cc-node-prompt-empty`、`.cc-editor-preview-media`、`.cc-flow-wrap.is-box-selecting` 等）。
- `stage3d-node.css` 保持与参考实现 `Stage3DNode.css` 字节一致，未改动。

## 保留差异

- 参考实现 `.cc-toast-stack.cc-workflow-errors` 系列属于画布 toast 层，不在节点范围。
- 参考实现 `recoverable-media.css`（`.cc-original-preview` / `.cc-asset-recovery`）依赖宿主原文件校验 API，插件保留 `.cc-recoverable-media`。
- `NodeResizer` / 工具条固定 offset 等 React Flow 相关差异见 ADR 0002。

## 2026-12-24 补充

- 节点字体统一为 `--cc-font-sans`，提示词内部间距统一 14px，底栏按钮字号统一 `--od-text-sm`，实体行间距统一 `--od-space-4`（ADR 0019）。
- `.cc-node-frameless .cc-media-stage` 背景与表面统一为 `--cc-elevated`，`.cc-editor-empty` 铺满高度，消除节点内部底部灰带（ADR 0019）。

## 验证

- `test/style-contract.test.ts`（5 条：必需类存在、无硬编码颜色、括号平衡、layer-order）通过。
- 节点 DOM 测试（`content-node-card-bodies`、`content-node-surface`、`content-node-handle`、`content-video-preview`）通过。
