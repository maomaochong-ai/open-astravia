# Content Creation 插件 ADR 索引

本目录记录 `content-creation` 插件的架构决策，编号从 `0001` 起独立分配（仓库根 `docs/adr/` 记录全局桌面端决策，编号空间互不冲突）。

| 编号 | 标题 | 状态 |
| --- | --- | --- |
| [0001](0001-remake-recent-session-workspace.md) | Recent remake opens a local session workspace | 已接受 |
| [0002](0002-shared-node-shell-and-ports-alignment.md) | 共享节点外壳与端口对齐上游 NodeFrame | 已接受 |
| [0003](0003-prompt-node-alignment.md) | 提示词节点对齐上游 TextNode | 已接受（2026-12-23 复核） |
| [0004](0004-image-node-alignment.md) | 图片节点对齐上游 ImageNode | 已接受（2026-12-23 复核） |
| [0005](0005-video-node-alignment.md) | 视频节点对齐上游 VideoNode | 已接受（2026-12-23 复核） |
| [0006](0006-audio-node-alignment.md) | 音频节点对齐上游 AudioNode | 已接受（2026-12-23 复核） |
| [0007](0007-director-node-alignment.md) | 导演节点对齐上游 DirectorNode | 已接受（2026-12-23 修订） |
| [0008](0008-editor-node-alignment.md) | 编辑器节点对齐上游 EditorNode | 已接受（2026-12-23 复核） |
| [0009](0009-stage3d-node-alignment.md) | Stage3D 节点对齐上游 Stage3DNode | 已接受（2026-12-23 复核） |
| [0010](0010-script-asset-output-node-boundaries.md) | 分镜脚本节点实现与 Script / Asset / Output 边界 | 已接受（2026-12-23 修订） |
| [0011](0011-node-css-contract.md) | 节点 CSS 合同与上游规则对齐 | 已接受 |
| [0012](0012-node-floating-layers-behavior-and-position.md) | 节点点击后的上下浮动层：行为与位置对齐上游 | 已接受（2026-12-23 修订） |
| [0013](0013-node-flow-effects.md) | 节点流动效果：语义边、流动连接线与通道配色 | 已接受 |
| [0014](0014-canvas-dock-alignment.md) | 画布底部 Dock 对齐上游 CanvasBottomBar | 已接受（2026-12-23 修订） |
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
| [0027](0027-asset-upload-media-fit-and-upstream-template-catalog.md) | 资产上传探测、媒体节点满铺与上游模板库移植 | 已接受 |
| [0028](0028-template-new-tab-editor-audio-and-canvas-smoothness.md) | 模板新开画布标签、剪辑节点声音与画布流畅度 | 已接受 |
| [0028](0028-remake-workbench-panes-and-visual-language.md) | 短剧改编工作台三栏分栏、胶片条网格、闭合容器线条与统一输入框 | 已接受（布局/披露部分由 0032 取代） |
| [0029](0029-plugin-panel-layout-isolation.md) | 画布面板布局隔离与宿主活动栏稳定性 | 已接受 |
| [0030](0030-canvas-selection-empty-state-touch-pan-and-review-fixes.md) | 画布空态、节点选中、顶栏箭头与触控平移修复 | 已接受 |
| [0031](0031-asset-sidebar-card-alignment-and-fixes.md) | 资产侧栏卡片样式对齐与功能修复 | 已接受 |
| [0032](0032-remake-workbench-card-layout-and-modals.md) | 短剧改编工作台统一三栏卡片布局、顶部栏重构与弹窗化披露 | 已接受 |

## 新增 ADR

取本目录当前最大编号 +1，按 `domain-modeling` 技能的 ADR 格式记录决策与原因。
