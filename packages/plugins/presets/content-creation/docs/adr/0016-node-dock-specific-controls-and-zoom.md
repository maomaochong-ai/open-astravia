# 0016 节点专属 Dock 控件与画布缩放弹层修复

- 状态：已接受
- 日期：2026-12-23
- 参考基线：`web/src/components/canvas/NodeParamDock.tsx`、`CanvasBottomBar.tsx`（缩放弹层）

## 背景

1. 节点点击后的浮动 Dock 中，部分节点（典型为分镜脚本 `script`）与提示词节点共用同一套通用控件，没有把节点自身专业操作（添加分镜、提取角色、生成脚本文本）暴露出来，用户看到的“选项”与普通提示词节点完全一样。
2. 画布底部 Dock 的缩放百分比按钮点击后弹层不可见/无法操作，表现为“缩放按钮无效”。根因：`.cc-canvas-bottom-bar-track` 设置 `overflow-x: auto`，在 CSS 中会令 `overflow-y` 计算为 `auto`，把向上绝对定位的 `.cc-canvas-dock-popover`（缩放、视图、输入设备弹层）整体裁掉。
3. 画布/侧栏与剪辑器仍有“变量名/占位符”类文本：侧栏节点列表空名回退为节点 ID；剪辑器左上角标题直接显示未本地化的 `Untitled content workflow` 或模板变量 `{{title}}`；插件运行时语言包未随源码重建导致 `node.kind.script` / `node.script.try.*` 直出键名。

## 决策

### 1. 节点专属 Dock 控件（`NodeParamDock.tsx`）

- `script` 节点在通用 Dock 中新增 `ScriptDockActions` 专属操作行：`生成分镜脚本文本`（空提示词写 starter，否则聚焦提示词）、`添加分镜 (N)`（追加镜头数据）、`提取角色`（调用 `onDirectorAction("characters")` 并带 spinner 与禁用态）。
- 其余节点保持各自专属路径：`prompt` 独有“展开提示词”浮层；`image/video/audio-generator` 走 `ContentGeneratorComposer`（图像：比例/质量，音频：音色，视频：视频生成设置与运行按钮）；`director` 走 `ContentPromptEditor` 的导演分支（自动搭建/拆解/提取/比例/质量/预设）；`editor`/`stage3d` 仍使用各自专用 Dock；`asset` 使用资产编辑器；`output` 只保留名称与打开剪辑器。
- 通用控件不会跨节点泄漏：只有 `prompt` 显示展开提示词，只有 `script` 显示脚本操作行。

### 2. 画布 Dock 缩放弹层（`canvas-workspace.css`）

- `.cc-canvas-bottom-bar-track` 改为 `overflow: visible`，使缩放%（滑块、预设、适应画布、小地图）、视图切换、输入设备弹层都能正常向上展开并可点击。
- 触发按钮的 `aria-expanded`、弹层 z-index 提升、Esc/外部点击关闭保持原实现；缩放仍通过 `flowInstanceRef.zoomTo(percent / 100)` 生效。

### 3. 变量名 / 占位符修复

- 画布侧栏节点列表：`node.name || t(node.kind)`（不再回退为节点 UUID）。
- 剪辑器顶部栏标题：过滤空值、`{{变量}}` 占位符、`Untitled content workflow` / `未命名工作流`，统一显示本地化 `editor.title`；自定义标题保持原样（`VideoEditorWorkbench.tsx`）。
- 文案扫描确认所有字面量 `t("…")` 键在中英文语言包均存在；重新执行 `bun run build` 生成新的 `dist/` 与 `release/content-creation-0.1.34.astraviapkg`，并通过 `build-presets` 重新 stage 到 `.artifacts/system-plugins/content-creation`，修正旧构建中脚本节点文案缺失（`node.kind.script`、`node.script.try.*` 等）导致的直出键名。
- **持久化脏名称**：旧构建创建脚本节点时会把原始 `t()` 结果（如 `node.kind.script 2`）写入节点 `name` 并持久化，即使语言包修复后仍会显示变量名。`parseDefaultKindNodeName` 现已同时识别 `node.kind.<kind> [n]` 模式，卡片/侧栏/选择摘要统一渲染为本地化名（如「分镜脚本 2」）；`test/node-semantics.test.ts` 覆盖两种旧格式与自定义名。
- **插件版本**：`package.json` / `plugin.json` / `ability.json` 同步升至 `0.1.34`（并同步 `bun.lock`），使宿主把这次重建视为新版本、重新读取语言包与资源。

### 4. 视频节点横向黑边（见 ADR 0005 修订）

- `ContentVideoPreview` 在 `loadedmetadata` 时上报 `videoWidth/videoHeight`，经与图片相同的 `onAssetNaturalSize` → `auto` resize 流程按真实视频比例重算自动尺寸；配合上一轮“过期自动尺寸不再胜出”，横屏/竖屏视频均铺满节点框。

## 一致性核对

| 项目 | 修改前 | 修改后 |
| --- | --- | --- |
| Script Dock 控件 | 与 prompt 节点相同的通用提示词控件 | 额外提供脚本专属操作行（生成/加镜头/提取） |
| 缩放弹层 | 被轨道 overflow 裁剪，点击无效 | 正常向上展开、滑块/预设/适应画布/小地图可操作 |
| 侧栏节点名 | 空名显示 UUID | 显示本地化节点类型名 |
| 剪辑器标题 | 可能显示 `Untitled content workflow` / `{{title}}` | 显示本地化“视频剪辑器 / Video Editor” |
| 脚本节点文案 | 旧构建直出 `node.kind.script 1` / `node.script.try.*` | 重建插件包后显示“分镜脚本 1 / 剧本生成分镜脚本”等 |

## 保留差异

- 参考实现 Dock 为统一大组合器（内嵌模型选择、成本估算、@引用浮层、token 计数等）；插件按节点拆分为多个专用 Dock，控件集合与行为已覆盖对应能力，视觉结构未逐像素照搬参考实现。
- 参考实现 Dock 弹层使用 Popover Portal 容器；插件采用绝对定位 + 轨道 visible，效果一致但实现不同。

## 验证

- 插件 `tsc --noEmit`：通过。
- Vitest：`node-param-dock`、`content-video-preview`、`content-node-surface`、`canvas-dock`、`graph-flow-adapters` 共 40 条通过。
- 插件 `bun run build`：成功重建 `release/content-creation-0.1.33.astraviapkg`（188 个运行时文件）。
