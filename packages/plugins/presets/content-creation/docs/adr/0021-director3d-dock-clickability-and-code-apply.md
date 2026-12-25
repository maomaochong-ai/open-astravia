# 0021 3D 导演台底部 Dock 可点击性、布局与建模代码应用修复

- 状态：已接受
- 日期：2026-12-24
- 相关：0019 界面样式统一与节点/故事板/3D 导演台布局修复

## 背景

用户在 3D 导演台（`Director3DWorkbench`）反馈：

1. 「添加到画布」点击无反应，其他底部 Dock 按钮同样不可用；
2. 底部提示词栏文字溢出、与视口底部工具栏重叠，界面显得错乱；
3. 顺手排查其它功能问题。

根因（均经无头 Chromium 测量确认）：

- `.otv-d3d-bottom-dock` 设了 `pointer-events: none`，只给 `.otv-d3d-prompt-bar` 恢复了 `pointer-events: auto`；同级的「Sculta 3D 建模工作室」与「添加到画布」按钮继承 `none`，实际计算值 `pointer-events: none`，点击事件永远到不了按钮。
- `.otv-d3d-bottom-dock` 绝对定位 `bottom: 14px`，压在高度约 43px 的视口底栏（变换/九宫格/截图）上；`.otv-d3d-prompt-bar` 缺少 `box-sizing: border-box`，`width: 100%` 叠加内边距后比 Dock 宽 20px；`textarea` 没有高度约束，长提示词撑破 42px 栏。
- 建模代码对话框：默认生成的代码是舞台快照 JSON（`actors/props/cameras/lighting`），而 `applyModelingCode` 只接受含 `parts` 的 JSON，点「应用到场景」必然提示无法解析。
- `capture()` 的 `renderer.render` 在 `try` 之外；快照/运镜各调用两次截图。

## 决策

1. **Dock 可点击**：`director3d.css` 与 `workbench-shell.css` 的 `.otv-d3d-bottom-dock` 保留 `pointer-events: none`（空白区域不挡画布），新增 `.otv-d3d-bottom-dock > * { pointer-events: auto; }`，所有子按钮可点击；删除仅给 prompt-bar 的重复 `pointer-events: auto` 规则。
2. **Dock 布局**：`bottom: 14px` → `bottom: var(--od-space-56)`，浮在视口底栏上方；`.otv-d3d-prompt-bar` 补 `box-sizing: border-box`、`min-height: 42px; height: auto`、上下 6px 内边距；`.otv-d3d-prompt-input` 限制 `max-height: 72px`、`resize: none`、`overflow-y: auto`，长文本在框内滚动。视口根元素加 `otv-d3d-viewport` 类，`.otv-d3d-center > .otv-d3d-viewport` 弹性占据底栏以上空间。
3. **建模代码应用**：`applyModelingCode` 在无 `parts` 时调用新的 `stageSnapshotFromCode`（校验 actors/props/cameras/lighting）应用舞台快照，并同步 `active/start/endCameraId` 与选中项；预设 `parts` JSON 路径保持不变。
4. **其它功能修复**：`capture()` 把 `renderer.render` 纳入 `try`；`captureSnapshot` / `recordMove` 只调用一次 `captureSceneImage()`（原来条件判断和赋值各调一次）。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 底部 Dock 按钮 | 继承 `pointer-events: none`，全部不可点击 | 子元素 `pointer-events: auto` | 一致（恢复交互） |
| Dock 位置 | 压住底部工具栏 | 位于工具栏上方 12px | 合理本地适配 |
| 提示词栏 | 宽 700 > Dock 680，文本溢出 | 宽 680，文本在框内滚动（最高 72px） | 一致 |
| 建模代码应用 | 默认生成的快照代码无法应用 | 快照 JSON 与 parts 预设均可应用 | 本地扩展 |

## 验证

- 无头 Chromium 实测（`dist/style.css`）：`apply` / `sculpta` 按钮 `pointer-events: auto`；Dock 底边 644 < 工具栏顶边 657；prompt-bar 宽 680 = Dock 宽；textarea 高 36px（2 行）不再撑破。
- `test/director3d-panels.dom.test.tsx` 新增：应用快照 JSON 后对话框关闭且提示词包含新角色/道具/机位/灯光。
- `test/style-contract.test.ts` 新增：Dock bottom 令牌、`> *` pointer-events、prompt-bar/prompt-input 约束、视口容器类。
- `bunx tsc --noEmit`、相关 vitest、`bun run check:quick` 全绿；插件构建 0.1.50 并 stage。
- 未运行 `verify:ui:*`（桌面壳未启动），像素级效果需重载插件后目视确认。
