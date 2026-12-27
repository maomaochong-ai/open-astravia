# 0007 导演节点对齐 DirectorNode（修订）

- 状态：已接受（2026-12-23 修订）
- 参考基线：`web/src/components/canvas/nodes/DirectorNode.tsx`、`NodeActions.tsx`

## 背景

第一版已对齐子元素布局、底部按钮尺寸与加载态、textarea/checkbox/inputs strip。复核参考实现与插件后仍存在以下差异：参考实现文本输入来源包括 `text / script / director` 输出，而插件只认 `prompt`；参考实现工具条对所有节点提供「运行此节点」，插件只有生成节点有；提取按钮禁用条件参考实现要求存在文本（prompt / outputText / inputText），插件错误地接受仅参考图；参考实现文本 chip 的 title 是完整参考实现文本，插件只取第一条。

## 决策（本次修订新增）

1. **文本来源**：`listConnectedPromptSources` 接受 `prompt / script / director` 节点（输出端口 `dataType: prompt`），Director 的 `.cc-node-inputs-strip` 文本 chip 因此可展示来自分镜脚本或另一个导演节点的文本，与参考一致。
2. **输入 chip 标题**：文本 chip 的 `title` 拼接全部已连接文本（`\n\n`），对应参考实现 `inputText = textParts.join('\n\n')`。
3. **提取按钮禁用条件**：改为「无本地提示词且无已连接文本」时禁用（不再把参考图视为文本）；对应参考实现 `!prompt && !outputText && !inputText`。
4. **工具条运行按钮**：`NodeActions` 为 `director` 节点补「运行此节点」按钮（图标、`aria-label`、queued/缺提示词 title、禁用条件），点击以 `{ autoCreateWorkflow }` 调用 `onDirectorAction("breakdown", prompt || 已连接文本)`；`autoBuild` 关闭时走同一入口（对应参考实现 `runNode(id, { autoCreateWorkflow })`）。
5. **镜数浮头**：`scriptShots` 改为镜头数组后，Director 浮头镜数读取 `scriptShots.length`。

第一版已经落地的部分保持不变：Fragment 直接子项复用 surface gap、底部按钮 flex/高度/字号、运行与提取 spinner、`extractHint` title。

## 一致性核对

| 项目 | 修改前（本轮前） | 修改后 | 一致 |
| --- | --- | --- | --- |
| 参考实现文本来源 | 仅 prompt | prompt / script / director | 一致 |
| 文本 chip title | 第一条 prompt | 全部文本拼接 | 一致 |
| 提取禁用条件 | prompt 或任意输入（含参考图） | prompt 或已连接文本 | 一致 |
| 工具条运行按钮 | 无 | director 提供运行按钮（拆解工作流） | 一致 |
| 子元素布局 / 按钮样式 / 加载态 | 已对齐 | 不变 | 一致 |
| 浮头镜数 | `scriptShots` 数值 | `scriptShots.length` | 一致 |

## 保留差异

- **实体 chips**：插件项目文档没有 `entities` 字段（实体存在插件存储的 `entities.json`，未注入画布节点数据），不渲染 `.cc-node-entity-tag` 行。
- **参考实现文本 `outputText`**：插件节点没有该字段，文本只取 `prompt`（script 节点取 prompt）。
- **参考图来源**：2026-12-23 已补齐——`graph-flow-adapters` 对 `director` 节点自动遍历入边，来自 `image-generator` / `stage3d` 的产出素材自动加入 `referenceAssets`（合成 `connected-<sourceId>` 绑定，去重），输入条直接显示参考图缩略图。
- **Dock**：参考实现 Dock 是统一 prompt 组合器 + 运行；插件 Dock（`ContentPromptEditor`）额外提供自动搭建 checkbox、拆解/提取按钮、比例/质量选择、提示词优化与预设 chip。这些是插件扩展控件，视觉未逐像素对齐 Dock。
- **自动搭建 checkbox**：卡片与 Dock 各自持有 `autoCreateWorkflow` / 本地 `autoBuild` 状态（参考实现 Dock 与卡片同样分离）。

## 验证

- `test/content-node-card-bodies.dom.test.tsx`：Director 结构、frameless/wide、端口兼容用例通过；新增分镜脚本节点后 Director 镜数逻辑随类型变更通过 `tsc`。
- `test/node-definitions.test.ts`（连接来源扩展）、`test/graph-workspace-interactions.test.tsx` 通过。
- 新增/变更未覆盖：实体 chips、参考实现文本自动化参考图，均记录为排除项。

## 2026-12-23 复核与落实

- **文案占位符缺陷修复**：`ContentPromptEditor` 的导演操作通知原先直接调用带占位符的 `director.breakdownDone` / `director.planReady` / `director.charactersDone` 且未传参数，界面会直出 `{{shots}}` / `{{title}}` / `{{count}}`；改为新增的无占位符通知键 `director.notice.breakdown` / `director.notice.planReady` / `director.notice.characters`（保留原带参数键供面板通知继续使用）。
- 复核卡片与 Dock 控件：textarea、自动搭建 checkbox、输入条、footer 两按钮（spinner 加载态）与工具条运行按钮已就位；Dock 内提示词/预设/比例/质量/提取控件为插件扩展，功能可用。
- 保留差异不变：`outputText`；实体 chips 已于后续修订接入（见下）。

## 2026-12-23 第二轮审查（控件、布局、节点外功能）

| 项目 | 修改前 | 修改后 | 一致 |
| --- | --- | --- | --- |
| 实体 chips | 已实现：面板从 `projects/<id>/entities.json` 读取实体，`toContentFlowNodes(..., entities)` 仅注入 director 节点，卡片渲染 `.cc-node-entity-tag`（最多 6 个，保留 description title） | 复核确认无需改动 | 一致 |
| 卡片「拆解分镜工作流」按钮 | 仅传本地 `prompt`，且无 `loading` 态（`node.status` 不会因导演拆解而变化） | 本地 prompt 为空时回退已连接文本（与参考实现 `prompt \|\| outputText \|\| inputText` 取材顺序一致）；按钮增加本地 busy 禁止重复点击并显示 spinner | 一致 |
| 卡片「提取角色」按钮 | 禁用条件已按有效文本计算，但点击后仍传空 `prompt`，导致仅连接文本时请求失败 | 传有效文本（本地 prompt 或已连接文本拼接） | 一致 |
| Dock 自动搭建 checkbox | 独立本地 `useState(true)`，与卡片 `nodeData.autoCreateWorkflow` 不同步，勾选对拆解参数无效 | 直接读写 `data.autoCreateWorkflow`（缺省视为 true），与卡片、工具条运行按钮保持同一事实源 | 一致 |
| Dock 导演按钮布局 | 预设 chips + 主/次按钮 + 模型/比例/质量行，均使用插件设计系统 | 保持不变；拆解与提取的 busy/error/notice 行为不变 | 插件扩展，功能可用 |
| 工具条运行按钮 | 以 `autoCreateWorkflow` 调用 break down，禁用条件为无有效文本 | 保持不变（新修订的卡片/Dock 状态同步同样生效） | 一致 |
| 节点外：双击/预览/分支 | 参考实现 NodeActions 含 A/B 分支对比；插件无 director 分支模型 | 保留差异 | 领域差异 |

### 验证

- `test/graph-flow-adapters.test.ts`：仅 director 节点收到项目实体。
- `test/content-node-card-bodies.dom.test.tsx`：新增导演卡片仅连接文本触发拆解/提取、拆解按钮 busy 期间禁用并展示 spinner 的用例。
- `test/studio-workbenches.dom.test.tsx`：新增 Dock checkbox 反映 `autoCreateWorkflow=false`、拆解传 `autoBuild:false`、勾选写回 `autoCreateWorkflow:true` 的用例。

## 2026-12-23 第三轮：执行闭环、输出文本、模型选择与持久化

针对上一轮审查列出的缺口落地：

1. **统一执行入口**：面板新增导演节点分派——`runNode(nodeId)` 对 `director` 走 `runDirectorAction("breakdown")`，因此多选「运行所选」可用；底栏「运行全部」先按画布顺序执行有有效文本的导演节点，再调用生成节点批量准备；卡片、工具条与 Dock 继续共用同一 `runDirectorAction`。
2. **运行状态机**：项目命令新增 `node.status`（`node.status` 只改运行态，不进入可编辑历史快照）。面板在拆解开始时派发 `running`、结束时恢复 `idle`、失败置 `failed`，并用 `directorRunsRef` 防止同节点并发重复执行。导演卡片在 `running/queued` 期间显示 `.cc-node-generation-overlay` 并禁用主/次按钮；工具条按钮与 Dock 按状态禁用。
3. **输出文本**：节点数据新增 `outputText`，拆解/提取得出的分镜同时写入 `scriptShots` 与 `formatDirectorOutputText(...)` 结果；`contentPromptOutputTextFromData` 让已连接文本来源与提示词引用优先读取输出，缺省回退提示词；编辑提示词或预设拼接会清除旧 `outputText`，避免下游拿到过期结果。
4. **Dock 模型选择与展开编辑**：导演 Dock 的模型徽标改为宿主 `ModelPicker`，读写 `nodeData.modelKey`，拆解时传给 `adaptRemakePlan`（优先级：动作选项 → 节点数据 → 宿主默认）；`NodeParamDock` 对 `director` 也显示展开按钮，保存时重建 `promptDocument` 并清除旧输出。
5. **持久化修复**：审查中发现文档序列化/反序列化只覆盖旧节点类型，`script`/`director` 节点保存后会被降级成 `output` 并丢失数据。文档 Schema、序列化、反序列化、语义输出映射与引用校验已补齐 `script`/`director` 变体，持久化 `scriptShots`、`autoCreateWorkflow`、`outputText`、`modelKey`；`contentNodeDataEqual` 补齐这些字段以及 `voice`/`stage3d` 的比较，修复仅改分镜/输出时被误判为无变化而跳过写入的问题。

### 验证

- `test/director-output.test.ts`：输出文本格式化；`script`/`director` 文档往返持久化与 Schema 校验；`node.status` 与输出更新命令；下游文本来源优先读 `outputText` 并回退 `prompt`。
- `test/node-param-dock.dom.test.tsx`：导演展开编辑器保存时清除旧输出。
- `test/content-node-card-bodies.dom.test.tsx`：运行中导演卡片显示覆盖层并禁用操作。
- `test/studio-workbenches.dom.test.tsx`：Dock 模型选择器显示/写回 `modelKey` 并传入拆解。
- 相关回归 123 条通过（项目仓库/迁移/画布/对齐/节点卡片等）。

### 剩余保留差异

- 参考实现 `NodeActions` 的 A/B 分支对比仍无插件领域模型；参考实现错误码级 CTA 与 stale 预检状态仍未移植；参考实现账号/模型可用性预检门禁仍在运行时报错而非提前禁用。

## 2026-12-23 第四轮：按钮位置差异、Dock 冗余与无响应按钮

### 差异定位

1. **按钮位置**：参考实现 `DirectorNode` 把「自动搭建」复选框与「拆解分镜工作流 / 提取角色」按钮放在节点卡片 `.cc-node-surface` 底部（textarea → checkbox → inputs strip → entity tags → `.cc-node-footer-actions`），Dock 只保留通用提示词与模型/运行控件。插件卡片主体已按此顺序渲染，但 Dock（`ContentPromptEditor`）又渲染了一整块同样的复选框、拆解/提取按钮和额外「生成分镜」按钮，导致点击节点后 Dock 中重复出现并看似位置偏移。
2. **无响应/无效控件**：
   - Dock「画布引用」只聚焦编辑器，不产生任何可见动作；`@` 按钮在无素材时被禁用，点击无反应。
   - 提示词优化仅写入 `promptOptimization`，导演卡片不展示优化稿、拆解也不读取优化稿，点击后看不出效果。
   - 画质下拉会写 `nodeData.quality`，但拆解/落节点链路没有任何消费者，属于无效控件。
   - 比例下拉的 `value` 读取被直接修改的 `draftRef`，且适配计划的 `aspectRatio` 可能被模型返回值覆盖，控制效果不稳定。
   - 卡片/工具条的拆解与提取只取 prompt 与连接文本，没有按参考实现顺序把已有 `outputText` 纳入回退。

### 落实

- **Dock 去重**：移除 `ContentPromptEditor` 中导演专用的复选框、拆解/提取按钮、「生成分镜」按钮与相关本地 busy/notice 状态；Dock 仅保留模型选择与画面比例设置行（及展开编辑器）。卡片保留参考实现顺序的复选框与两枚按钮，并补充测试断言按钮为卡片最后一个子块、高度 32px、主按钮 `flex: 1 1 0`、次按钮 `flex: 0 0 auto`。
- **画布引用与 @ 菜单**：`PromptRichTextInput` 新增 `mentionRequest` 计数与响应 effect，`@` 按钮不再因无素材禁用；「画布引用」点击后聚焦编辑器并打开引用菜单，空列表展示现有空态文案。
- **提示词优化**：导演节点优化后直接把优化文本写入 `prompt`、重建 `promptDocument`、清除 `outputText`/`promptOptimization`，Dock 输入框与卡片内容同步更新；若之后编辑提示词也同步清除 `promptOptimization`，避免旧优化稿覆盖新文本。
- **比例与模型**：比例下拉改为直接读取 `data.aspectRatio`，面板在适配完成后强制以所选比例覆盖 `plan.aspectRatio`；移除无消费者的画质下拉与配置字段；模型选择继续写入 `modelKey` 并在拆解时传入。
- **输出文本回退**：卡片拆解、提取与工具条运行在本地 prompt 为空时依次回退 `outputText` → 已连接文本；面板对空提示词抛出本地化 `director.promptRequired`。

### 验证

- `test/studio-workbenches.dom.test.tsx`：导演 Dock 不再渲染 checkbox / 拆解 / 提取 / 画质下拉；模型选择写回 `modelKey`；比例下拉写回 `aspectRatio`。
- `src/node/node-editor-interaction.dom.test.tsx`：预设提示词点击追加到 `prompt`；画布引用按钮打开引用菜单并展示空态；无素材时 `@` 按钮可点击。
- `test/content-node-card-bodies.dom.test.tsx`：卡片按钮顺序/布局样式；prompt 为空时使用 `outputText` 执行拆解与提取。
- `test/node-param-dock.dom.test.tsx`、`test/director-output.test.ts` 回归通过。

## 2026-12-23 第五轮：继续收敛

1. **Dock 页脚对齐**：`ContentPromptEditor` 的导演设置行改为参考实现式 `.cc-dock-footer-bar`：左侧模型选择 + 提示词模式与画面比例，右侧字符计数 + 运行按钮（`.cc-subbar-btn`，`data-testid="dock-director-run-btn"`）。运行按钮通过 `ContentNodeEditor` 传入的 `onRun` 调用统一 `onDirectorAction("breakdown")`，带本地加载态、空提示词禁用与错误提示；运行只保留一个通用按钮，不恢复已删除的「拆解分镜工作流 / 提取角色」冗余文案。
2. **画布节点 @ 引用**：`ContentPromptEditor` 接收 `connectedPrompts`，@ 菜单在项目素材之前列出已连接文本节点，选中后插入 `prompt-reference` 段；`mentionOptions` 的 `document` 对象改为 `useMemo` 稳定引用，避免输入或字符计数重渲染清空刚插入的引用 token。
3. **预设提示词本地化**：四组预设改为 `t("director.presetValue.*")`，中英文按当前语言插入提示词。
4. **连接语义**：`listConnectedPromptSources` 对 `director` 目标节点忽略 `targetHandle`（与参考实现 `edge.target === id` 一致），按源节点去重；其他节点仍只接受 `targetHandle === "prompt"`。
5. **错误反馈**：`ContentNodeData` 新增 `errorMessage`，面板拆解失败时随 `failed` 状态一并写入、下次运行开始时清除；导演卡片在错误条显示错误摘要并提供重试（走统一 `runNode`）。字段已纳入文档 Schema、序列化/反序列化与 `contentNodeDataEqual`。

### 验证

- `test/studio-workbenches.dom.test.tsx`：Dock 页脚运行按钮传入 `autoBuild`/`aspectRatio`/`modelKey`，字符计数正确。
- `src/node/node-editor-interaction.dom.test.tsx`：@ 菜单列出已连接节点并插入 `prompt-reference`；预设值使用本地化键。
- `test/content-node-card-bodies.dom.test.tsx`：导演失败时错误条显示错误信息并可重试。
- `test/director-output.test.ts`：导演文本来源忽略入边句柄并去重。
- 相关回归 13 个文件 132 条通过。

### 仍未收敛

- 导演节点仍使用固定 `440 × 300` 尺寸，未按内容自动测高（参考实现 React Flow 自动测量）。
- Dock 仍缺少参考实现的模型可用性/登录预检横幅、queued 取消、费用/预计时间与画质规格（画质因后端无消费者已移除）。
- 工具条仍无 A/B 分支对比且保留插件锁定按钮；导演失败状态不写入 `jobs`，因此不参与参考实现式排队。

## 2026-12-23 第六轮：输出本地化与模型预检

- **输出文本本地化**：`formatDirectorOutputText` 支持传入 `labels` 与 `separator`；面板按当前语言传入 `director.output.*` 文案和分隔符，英文界面下下游收到的 `outputText` 不再固定输出中文标签；默认参数保持中文以兼容已有调用与测试。
- **模型预检**：面板在执行导演拆解前调用宿主 `runtime.getModels()`（存在时）；模型清单为空直接返回本地化 `nodeEditor.modelUnavailable`（“尚未配置可用模型”），避免进入适配请求后才抛出底层模型错误。仅做清单级预检，尚未实现参考实现的模型可用性横幅与切换建议。

### 验证

- `test/director-output.test.ts` 新增本地化标签与分隔符用例；相关回归 10 个文件 107 条通过。
- 仍保留的差异：Dock 模型可用性横幅/queued 取消/费用与预计耗时、工具条 A/B 分支与锁定差异、导演不进入 jobs 队列。

## 2026-12-23 第七轮：导演节点按内容自动测高

- **适配器**：`toContentFlowNodes` 对 `director` 节点允许使用工程中已保存的宽高（`node.manualSize || node.kind === "director"`），并暴露 `manualSize` 与 `onAutoResizeHeight` 回调（内部走 `actions.onAutoResize(node.id, width, height)`，以 `node.resize automatic:true` 写回，不计入手动尺寸）。
- **卡片测量**：`ContentNodeCard` 在 `kind === "director"`、非 `manualSize` 且存在 `onAutoResizeHeight` 时，在每轮渲染后的 rAF 里读取 `.cc-node-surface` 的计算 padding、row-gap 与各非绝对定位子项 `offsetHeight`，求出自然高度后回写；隐藏/jsdom 环境测得高度为 0 时跳过，避免无意义的命令。手动调整尺寸后 `manualSize=true`，不再自动覆盖；内容变化（输入条/实体/按钮等）会重新测量。
- **效果**：导演卡片高度从固定 300 改为随内容自适应，与参考实现 React Flow 自动测量行为一致；Dock 锚点使用的 `node.height` 也随测量结果更新。
- **验证**：`test/graph-flow-adapters.test.ts` 新增导演自动高度与回调断言；`test/content-node-card-bodies.dom.test.tsx` 新增模拟子项高度的测高回调用例。

## 2026-12-23 第八轮：工具条 A/B 分支

- **命令**：新增 `node.branch`（`{ nodeId, id?, position? }`），对齐 `branchNode`：克隆节点数据并清除 `outputText`/`errorMessage`，名称追加 `(Branch B)`，位置默认右下 `(+30, +220)`，状态 `idle`、`locked=false`；复制原节点的所有入边到新分支（新 edge id，保持 source/targetHandle）；不复制出边。历史动作映射为 `node.duplicate`。
- **工具条**：`GraphWorkspace` 新增 `onBranchNode` 动作，派发 `node.branch` 后自动选中新分支；适配器透传到卡片；`ContentNodeCard` 工具条新增 `A/B 分支对比` 按钮（`action.branchNode` 中英文文案、`lucide--git-branch` 图标、`data-testid="node-branch-button"`），位置与参考一致（运行/编辑按钮之后、锁定/复制/删除之前）。
- **范围说明**：已实现分支节点创建与选择；参考实现基于导演 `scriptShots` 产物绑定推导的「当前分支/其他分支」标签与底栏分支运行范围未实现（插件 `ContentScriptShot` 无 image/video/audio 绑定字段）。

### 验证

- `test/node-branch.test.ts`：分支命令的数据清理/名称/位置/入边复制/适配器回调。
- `test/content-node-card-bodies.dom.test.tsx`：工具条分支按钮渲染与点击回调。

