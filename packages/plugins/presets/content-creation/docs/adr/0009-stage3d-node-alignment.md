# 0009 Stage3D 节点对齐上游 Stage3DNode

- 状态：已接受
- 日期：2026-12-22
- 上游基准：`web/src/components/canvas/nodes/Stage3DNode.tsx`、`Stage3DNode.css`

## 背景

`stage3d` 对应上游 `stage3d`：`.otv-stage3d-wrap` → framed + wide（宽 380）的 `NodeFrame` → inputs strip → `.otv-stage3d-card-stage` → stats row → primary row → secondary row。`stage3d-node.css` 与上游 `Stage3DNode.css` 字节一致（SHA-256 `A9822AA7…`）。

## 决策

1. **frameless 归类**：`MEDIA_FRAMELESS_KINDS` 只保留 `image-generator / video-generator / editor`；stage3d framed + wide，surface 的 `padding: 20px` 生效。
2. **包装层布局**：上游 `.otv-stage3d-wrap` 位于 `NodeFrame` 外层且自身无样式规则；插件中 surface 已承担该角色，故给 `.otv-stage3d-wrap` 设 `display: contents`，让其子元素直接参与 surface 的 `gap: 14px` 布局（此前内层无 flex/gap 导致内容贴紧、且无 surface padding）。
3. **类名对齐**：移除 secondary row 上多余的 `otv-stage3d-actions` 类（与 `Stage3DNode.css` 的 `grid-template-columns` 冲突）。
4. **角标**：stats row 徽标按是否有快照切换 `otv-badge-accent`（对应上游按 `glbRelativePath` 切换），图标尺寸 `11px` / `10px`，主按钮图标 `13px`。
5. **图标**：延续 lucide 映射（box / sun / sparkles / armchair / git-fork / code），作为可接受适配。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| framed / wide | framed（已修）但 wrap 无 gap | framed + wide，surface gap 生效 | 一致 |
| secondary row 类 | `otv-stage3d-actions otv-stage3d-secondary-row` | `otv-stage3d-secondary-row` | 一致 |
| stats 徽标 | 恒 accent | 有快照才 accent | 一致（映射字段为 snapshotUrl） |
| 图标尺寸 | 12/12/14/10 | 11/11/13/10 | 一致 |
| CSS 文件 | 字节一致 | 不变 | 一致 |

## 保留差异

- 上游 `latestThumbUrl` 从 `snapshots[0]` / 机位截图 / `outputAssets` 解析；插件使用 `stage3d.snapshotUrl`。
- 上游「已载白模 / GLB Ready」文字基于 `glbRelativePath`；插件没有 GLB 字段，徽标文字始终为预设名。
- 图标为 lucide 替代上游 `open-design-ui` Remix 图标。

## 验证

- `test/content-node-card-bodies.dom.test.tsx`：Stage3D 用例断言 `.otv-stage3d-wrap`、输入条、舞台占位、stats、主按钮与 secondary row 两个按钮，并断言不再输出 `otv-stage3d-actions`；通过。
- `test/style-contract.test.ts`、`test/stage3d-node.test.ts` 通过。

## 2026-12-23 复核与落实

- **提示词占位符修复**：`Director3DWorkbench.buildPrompt` 调用 `t("studio.d3d.promptSuffix")` 时未传 `camera`，生成的场景提示词直出 `{{camera}}`；现传入当前机位描述（label / 朝向 / 焦段 / 画幅，无当前机位时回退「默认机位」）。
- 复核卡片 HUD、预设徽标、统计行、主/次操作行与上游 Stage3DNode 一致；保留差异（GLB 字段映射、lucide 图标）不变。

