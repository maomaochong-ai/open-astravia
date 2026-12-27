# Content Creation 插件 ADR 索引

本目录记录 `content-creation` 插件的架构决策，编号从 `0001` 起独立分配（仓库根 `docs/adr/` 记录全局桌面端决策，编号空间互不冲突）。

| 编号 | 标题 | 状态 |
| --- | --- | --- |
| [0001](0001-remake-recent-session-workspace.md) | Recent remake opens a local session workspace | 已接受 |
| [0002](0002-shared-node-shell-and-ports-alignment.md) | 共享节点外壳与端口对齐 NodeFrame | 已接受 |
| [0003](0003-prompt-node-alignment.md) | 提示词节点对齐 TextNode | 已接受（2026-12-23 复核） |
| [0004](0004-image-node-alignment.md) | 图片节点对齐 ImageNode | 已接受（2026-12-23 复核） |
| [0005](0005-video-node-alignment.md) | 视频节点对齐 VideoNode | 已接受（2026-12-23 复核） |
| [0006](0006-audio-node-alignment.md) | 音频节点对齐 AudioNode | 已接受（2026-12-23 复核） |
| [0007](0007-director-node-alignment.md) | 导演节点对齐 DirectorNode | 已接受（2026-12-23 修订） |
| [0008](0008-editor-node-alignment.md) | 编辑器节点对齐 EditorNode | 已接受（2026-12-23 复核） |
| [0009](0009-stage3d-node-alignment.md) | Stage3D 节点对齐 Stage3DNode | 已接受（2026-12-23 复核） |
| [0010](0010-script-asset-output-node-boundaries.md) | 分镜脚本节点实现与 Script / Asset / Output 边界 | 已接受（2026-12-23 修订） |
| [0011](0011-node-css-contract.md) | 节点 CSS 合同与参考实现规则对齐 | 已接受 |
| [0012](0012-node-floating-layers-behavior-and-position.md) | 节点点击后的上下浮动层：行为与位置对齐 | 已接受（2026-12-23 修订） |
| [0013](0013-node-flow-effects.md) | 节点流动效果：语义边、流动连接线与通道配色 | 已接受 |
| [0014](0014-canvas-dock-alignment.md) | 画布底部 Dock 对齐 CanvasBottomBar | 已接受（2026-12-23 修订） |
| [0015](0015-remake-workspace-deep-views-and-local-capabilities.md) | 短剧改编工作区深层界面、本地自研能力与节点修复 | 已接受（2026-12-24 精简为当前结论 + 修订索引；界面/布局见 0028） |
| [0016](0016-node-dock-specific-controls-and-zoom.md) | 节点专属 Dock 控件与画布缩放弹层修复 | 已接受 |
| [0017](0017-director-branch-derivation-and-scoped-run.md) | 导演分支推导与底栏范围运行 | 已接受 |
| [0018](0018-node-empty-state-and-style-consistency.md) | 节点空态判定、富空态结构与样式一致性 | 已接受 |
| [0019](0019-ui-style-consistency-and-workbench-fixes.md) | 界面样式统一与节点/故事板/3D 导演台布局修复 | 已接受 |
| [0020](0020-canvas-sidebar-typography-unification.md) | 画布侧栏与画布控件样式统一 | 已接受 |
| [0021](0021-director3d-dock-clickability-and-code-apply.md) | 3D 导演台底部 Dock 可点击性、布局与建模代码应用修复 | 已接受 |
| [0022](0022-canvas-review-fixes.md) | 画布页审查修复：标签栏、执行提示词、材料预设、节点搜索与提示词优化稿 | 已接受 |
| [0023](0023-canvas-interaction-and-sidebar-review-fixes.md) | 画布交互与侧栏审查修复：端口快速创建、节点筛选、素材入口与顶栏画布切换 | 已接受 |
| [0024](0024-canvas-remaining-gaps-closure.md) | 画布剩余差距闭环：Stage3D Agent 建模、任务队列取消、保存重试与生成版本 | 已接受 |
| [0025](0025-canvas-render-budget-and-working-set.md) | 画布性能：视口状态隔离、资产工作集与按帧渲染预算 | 已接受 |
| [0026](0026-canvas-upload-banner-minimap-interactive-fixes.md) | 画布交互修复：资产页签上传、过期尺寸命令、错误横幅、小地图避让与互动影游入口 | 已接受 |
| [0027](0027-asset-upload-media-fit-and-template-catalog.md) | 资产上传探测、媒体节点满铺与参考实现模板库移植 | 已接受 |
| [0028](0028-template-new-tab-editor-audio-and-canvas-smoothness.md) | 模板新开画布标签、剪辑节点声音与画布流畅度 | 已接受 |
| [0028](0028-remake-workbench-panes-and-visual-language.md) | 短剧改编工作台三栏分栏、胶片条网格、闭合容器线条与统一输入框 | 已接受（布局/披露部分由 0032 取代） |
| [0029](0029-plugin-panel-layout-isolation.md) | 画布面板布局隔离与宿主活动栏稳定性 | 已接受 |
| [0030](0030-canvas-selection-empty-state-touch-pan-and-review-fixes.md) | 画布空态、节点选中、顶栏箭头与触控平移修复 | 已接受 |
| [0031](0031-asset-sidebar-card-alignment-and-fixes.md) | 资产侧栏卡片样式对齐与功能修复 | 已接受 |
| [0032](0032-remake-workbench-card-layout-and-modals.md) | 短剧改编工作台统一三栏卡片布局、顶部栏重构与弹窗化披露 | 已接受 |
| [0033](0033-canvas-flicker-template-references-and-cancel.md) | 画布闪屏与残留任务错误、模板参考素材兼容、所有大模型节点的停止生成 | 已接受 |
| [0034](0034-node-style-round-and-all-tools.md) | 节点样式审查修复、文本节点端口与画布全部功能对齐 | 已接受 |
| [0035](0035-template-preview-video-playback-and-remake-fixes.md) | 模板/画布视频播放优化、HUD 时长完整显示与 Remake 工作台缺陷修复 | 已接受 |
| [0036](0036-parametric-3d-modeling-and-tab-closing.md) | 插件内参数化 3D 建模引擎、片场模型持久化与画布标签关闭 | 已接受 |
| [0037](0037-naming-cleanup-node-audit-and-render-reuse.md) | 命名清理、节点功能复核与节点卡片渲染复用 | 已接受 |
| [0038](0038-node-entry-alignment-and-remake-step-consistency.md) | 节点功能入口对齐与短剧改编三步骤界面统一 | 已接受 |
| [0039](0039-template-tab-asset-page-and-delayed-skeleton.md) | 模板应用新开画布、资产页卡片统一与延迟骨架屏 | 已接受 |
| [0040](0040-remake-tab-modal-disclosures.md) | 短剧改编三步骤长内容披露统一改为弹窗卡片 | 已接受 |
| [0041](0041-modeling-studio-dialog-layout.md) | 3D 建模工作室弹窗两栏布局与卡片样式对齐 | 已接受 |
| [0042](0042-template-apply-new-canvas-guarantee.md) | 模板应用强制新开画布标签并失败回滚 | 已接受 |
| [0043](0043-floating-layers-tab-close-and-batch-delete.md) | 浮层顶层导出、改编输出剪辑器节点、项目批量删除、封面回退与画布标签关闭语义 | 已接受 |
| [0044](0044-editor-hud-wrap-and-firstframe-dedupe.md) | 剪辑器节点 HUD 自适应与视频首帧参考去重 | 已接受 |
| [0045](0045-portal-host-size-remake-layout-and-audit.md) | 顶层弹窗宿主尺寸修正、Remake 工作台单列改版与插件审计清理 | 已接受 |
| [0046](0046-remake-workbench-three-column-layout.md) | Remake 工作台改进版三栏布局 | 已接受 |
| [0047](0047-portal-mount-layer-inside-scope-root.md) | 顶层弹窗挂载点放入作用域根内部 | 已接受 |
| [0048](0048-scoped-workbenches-and-remake-right-rail-inspector.md) | 工作台回归插件作用域与 Remake 右侧属性面板增强 | 已接受 |
| [0049](0049-canvas-remake-defects-and-benchmark.md) | 画布与短剧改编缺陷修复、属性面板联动及全面对标 | 已接受 |

## 新增 ADR

取本目录当前最大编号 +1，按 `domain-modeling` 技能的 ADR 格式记录决策与原因。
