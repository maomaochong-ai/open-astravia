# 0037 命名清理、节点功能复核与节点卡片渲染复用

- 状态：已接受
- 日期：2026-12-26
- 相关：0011 节点 CSS 合同、0025 画布渲染预算、0034 节点样式轮次、0036 参数化 3D 建模

## 背景

本轮对插件做一次横向清理与复核，集中在四类长期维护成本：

1. **外部来源命名散落在代码、注释、样式与文档中**：样式 token 前缀 `--otv-*`、类名前缀 `.otv-*` 与两个样式文件仍带外部产品名；源码注释与 ADR 文档大量出现「外部实现」「参考实现」等来源性措辞、本地绝对路径与外部仓库提交号；模板映射、预览素材与模板目录模块的导出名也带 `Upstream*`。
2. **节点功能入口复核**：逐节点对照既定设计基线后，功能入口与位置已基本一致，剩余可见差异主要是节点工具条中锁定/复制按钮缺少 `aria-label`，与删除按钮的无障碍语义不一致。
3. **画布节点卡片在无关编辑时全部重渲染**：`GraphWorkspace` 的节点动作对象依赖整个 `project`，每次提示词输入、任务进度更新都会生成新的 `actions`；`toContentFlowNodes` 随即为每个节点重新构造 `data` 与回调闭包，`ContentNodeCard` 的 `memo` 比较因 `data` 引用不同而失效，50+ 节点的大画布每次编辑都会重渲染全部卡片。
4. **变更日志与发布说明同类条目分散**：同一主题的修复被拆成多条相近描述，阅读时需要自行拼接。

## 决策

1. **统一内部命名**：
   - 样式 token 前缀 `--otv-*` 改为 `--cc-*`，类名前缀 `.otv-*` 改为 `.cc-*`；`styles/opentv-tokens.css` 改名为 `styles/canvas-tokens.css`，`node/opentv-node.css` 改名为 `node/content-node.css`，并同步 `styles/index.css` 的引用与所有测试选择器。
   - 模板映射模块 `project/upstream-names.ts` → `project/template-names.ts`，导出名统一为 `Template*`（`TemplateNodeType`、`fromTemplateNodeType`、`toTemplateOutputHandle`、`fromTemplateScriptShot` 等）；模板目录模块 `studio/upstream-templates.ts` → `studio/template-catalog.ts`，数据目录 `studio/upstream/` → `studio/template-data/`，封面目录 `assets/upstream-covers/` → `assets/template-covers/`，导入脚本改为 `scripts/import-templates.py`；预览素材与连接上下文中的 `Upstream*` / `upstreamNodeId` 改名 `Template*` / `pendingSourceNodeId`。
   - 源码注释改写为直接描述行为或约束的注释；ADR 文档统一改为「参考实现 / 参考基线」等中性措辞，删除本地路径与外部提交号；含 `upstream` 的 ADR 文件名改为 `0027-asset-upload-media-fit-and-template-catalog.md` 并更新索引链接。
2. **节点功能复核**：按节点逐项核对卡片、工具条、Dock 与工作台的入口、位置和可用条件；保留插件扩展的锁定与停止生成按钮，为锁定/复制按钮补齐与删除按钮一致的 `aria-label`。
3. **节点卡片按语义复用**：
   - `GraphWorkspace` 中的节点动作改为通过 `latestProjectRef` 读取最新项目，并从 `useMemo` 依赖中移除 `project`；再以 `Proxy` 生成稳定委托对象 `stableActions` 传给 `toContentFlowNodes`，使节点卡片捕获的回调始终转发到最新动作，同时对象身份保持稳定。
   - 新增 `contentFlowNodeDataEqual(left, right)`，以 JSON 序列化忽略回调字段后比较节点渲染数据；`ContentNodeCard` 的 `memo` 比较器用它替代 `data` 引用比较。
   - 保持可观察行为不变：数据语义变化（提示词、状态、尺寸、资产生成版本、分支标签等）仍会重渲染卡片；只有与某节点无关的项目更新会被跳过。
4. **变更日志与发布说明合并书写**：本轮与后续同主题改动按主题合并为一条，同类修复不再拆成多条相近描述。

## 不变量

- 节点卡片渲染结果只取决于节点数据、选中与拖拽状态；无关项目更新不得导致未变化节点重渲染。
- 通过稳定委托调用的节点动作必须作用于最新项目状态，不得读写过期闭包。
- 样式与类名前缀替换不改变任何既有样式规则的选择器匹配结果与视觉表现。
- 项目文档与持久化格式不变；模板导入映射与预览素材映射的对外行为不变。

## 备选方案

- **保留 `Upstream*` 导出名、只改注释**：文档与代码标识长期不一致，审查时仍会泄漏外部来源命名，故一并统一。
- **为节点卡片写逐字段深比较器**：字段多且含派生数组，维护成本高；回调已通过委托保持稳定，用序列化比较即可覆盖渲染相关数据，代价可控。
- **用整棵项目树序列化做缓存键**：每次编辑都要序列化全项目，开销高于逐卡片比较，未采用。

## 验证

- 样式与命名：插件 `tsc --noEmit` 通过；定向运行 `style-contract`、`canvas-node-alignment`、`canvas-alignment-contract`、`node-definitions`、`content-node-card-bodies` 共 81 条通过（`content-node-surface` 中 1 条既有 IntersectionObserver 用例失败与本轮无关）。
- 渲染复用：`content-node-card-performance.test.tsx` 新增「重建的等同节点数据不触发重渲染、数据变化后重渲染」用例；其余卡片性能用例保持通过。
- ADR 索引链接与 `0027` 文件重命名后的引用已核对，插件文档与源码注释不再出现外部来源关键词。
