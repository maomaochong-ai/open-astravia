# 0022 画布页审查修复：标签栏、执行提示词、材料预设、节点搜索与提示词优化稿

- 状态：已接受
- 日期：2026-12-24
- 相关：0003 提示词节点对齐上游 TextNode、0007 导演节点对齐上游 DirectorNode、0010 分镜脚本节点

## 背景

用户反馈画布顶部文档标签页被遮挡，并要求对画布页的节点样式、节点功能和侧栏功能对照上游再做一轮审查修复。逐项核对源码与真实渲染后确认以下问题：

1. **标签栏遮挡**：`.otv-row1-tabs` 使用 `flex: 0 1 auto` 并 `overflow-x: auto`，容器宽度远超标签总宽时本身仍可被压缩，1570px 宽的 `.otv-canvas-doc-tabs` 中该行被压到 198px（`scrollWidth` 256），第二个标签只露出一部分。
2. **执行提示词不统一**：画布运行可用性判断（`runDisabledReason`）与底栏范围运行只识别生成器节点和本地 `prompt` 字段，分镜脚本与导演节点在有连接文本或 `outputText` 时仍被禁用或漏执行；Dock 脚本生成按钮也不读取已连接文本。
3. **用户材料预设拖放失效**：拖放解析只查内置预设，用户保存到 `localStorage` 的自建预设拖进画布没有反应。
4. **节点列表搜索不完整**：侧栏节点列表只匹配名称与类型，搜索提示词或模型名找不到节点。
5. **提示词优化稿（输出块）行为不一致（ADR 0003 / 0007 合同）**：
   - 提示词节点 `textarea` 通过 `contentPromptTextFromData` 显示优化稿，同时下方 `.otv-node-output-note` 又展示同一段优化文本，内容重复，且编辑无法覆盖优化稿；
   - 提示词/脚本节点在 Dock、展开编辑器或卡片内联编辑后未清除 `promptOptimization`，旧优化稿继续作为节点有效输出/提示词覆盖新文本；
   - 脚本节点优化后只写入 `promptOptimization`，脚本卡片与生成管线仍读取 `prompt`，优化对实际执行没有影响；
   - 优化稿标题硬编码了中文全角冒号，英文界面出现 `Optimized：`。

## 决策

1. **标签栏占满容器**：`.otv-row1-tabs` 改为 `flex: 1 1 auto; width: 100%`，标签保持自身 `flex: 0 1 180px` 宽度，超出时在行内横向滚动。
2. **统一节点执行提示词**：`prompt-sources.ts` 新增 `resolveNodeExecutionPrompt(project, node)`：生成器走 `resolveContentPrompt`，导演取本地 `prompt → outputText → 连接文本`，其余文本类节点取本地 `prompt → 连接文本`；`GraphWorkspace.runDisabledReason`、`ContentCreationPanel.runScopedNodes` 与底栏运行统一调用它，脚本节点纳入范围运行，Dock 脚本生成按钮在本地提示词为空时接受已连接文本。
3. **材料预设读写收敛**：`material-presets.ts` 导出 `MATERIAL_PRESET_STORAGE_KEY` / `loadUserMaterialPresets` / `saveUserMaterialPresets` / `findMaterialPreset`，画布拖放按内置 + 用户预设查找，侧栏材料面板复用同一读写函数。
4. **节点列表搜索扩展**：画布投影补充 `prompt` 字段，侧栏搜索同时匹配名称、类型（节点/片段）、提示词与模型标识。
5. **提示词优化稿语义校正**：
   - 提示词节点编辑区显示原提示词（`contentPromptOriginalTextFromData`），优化稿只作为输出块，并沿用上游 TextNode 的 `outputText` 展示条件（非空、不同于原提示词、且未被其包含时才显示）；标签改为随语言本地化的 `优化稿：` / `Optimized: `。
   - `node.update` 在 `prompt` 实际变化且未提供新的优化稿时清除 `promptOptimization`；`ContentPromptEditor` 的草稿更新、追加预设文案、Dock 展开保存与卡片内联编辑同样显式清除，避免已编辑的提示词被旧优化稿遮蔽。
   - 脚本节点与导演节点一样把优化结果直接写回 `prompt` 并清除 `promptOptimization`/`outputText`（`ContentPromptEditor` 新增 `optimizationTarget = "prompt" | "output"`，脚本与导演为 `"prompt"`，提示词节点保持 `"output"`），使优化对脚本生成实际生效。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 文档标签栏 | 第二个标签被压缩裁切 | 标签行占满容器，标签等宽，超出滚动 | 一致 |
| 节点执行可用性 | 仅生成器 + prompt 字段 | 生成器/导演/脚本统一解析，含连接文本与 outputText | 一致 |
| 用户材料预设拖放 | 失效 | 与内置预设同样可用 | 本地能力修复 |
| 节点列表搜索 | 名称/类型 | 名称/类型/提示词/模型 | 本地增强 |
| 提示词节点编辑区 | 显示优化稿且与输出块重复 | 显示原提示词；优化稿作为输出块且去重 | 一致（TextNode） |
| 编辑提示词后优化稿 | 残留并遮蔽新文本 | 自动清除 | 一致 |
| 脚本节点优化 | 只写字段不生效 | 直接写回提示词 | 一致（与导演同策略） |

## 验证

- `test/style-contract.test.ts`：断言 `.otv-row1-tabs` 使用 `flex: 1 1 auto` + `width: 100%`。
- `test/prompt-sources.test.ts`：覆盖 `resolveNodeExecutionPrompt` 对生成器、导演、脚本与连接文本的解析。
- `test/canvas-rail.dom.test.tsx`：侧栏搜索按提示词/模型匹配。
- `test/graph-workspace-interactions.test.tsx`：用户材料预设拖放、运行可用性与范围运行补齐脚本节点。
- `test/commands.test.ts`、`test/content-node-surface.test.tsx`、`src/node/node-editor-interaction.dom.test.tsx`：提示词更新清理过期优化稿、编辑区显示原提示词与优化稿去重、Dock 编辑清除优化稿。
- `bun run test`（定向文件）与 `tsc --noEmit` 通过；插件 0.1.53 重新构建并 stage。
- 未运行 `verify:ui:*`：开发桌面壳当前未开启远程调试端口，像素级复核需重载插件后目视确认。
