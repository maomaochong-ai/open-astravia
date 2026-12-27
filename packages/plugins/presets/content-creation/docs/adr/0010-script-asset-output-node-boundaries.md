# 0010 分镜脚本节点实现与 Script / Asset / Output 边界（修订）

- 状态：已接受（2026-12-23 修订；取代 2026-12-22 版「Script 不对齐」结论）
- 参考基线：`web/src/components/canvas/nodes/ScriptNode.tsx`、`shared/canvas-port-specs.ts`、`shared/types.ts#ScriptShot`

## 背景

上一版 ADR 记录插件没有 `script` 节点，创建菜单把「分镜脚本」映射到 `prompt`，因此分镜脚本卡片、镜头列表与相关控件全部缺失。本轮新增独立 `script` 节点，按参考实现 `ScriptNode` 的控件和视觉结构实现并接入画布。

## 决策

### 1. 数据模型

- `ContentNodeKind` 新增 `"script"`。
- 新增 `ContentScriptShot`：`id / index / title / scene / camera? / visualPrompt / dialogue? / durationSec`（参考实现 `ScriptShot` 中与插件分镜卡片相关的子集）。
- `ContentNodeData.scriptShots` 由 `number` 改为 `readonly ContentScriptShot[]`；Director 浮头的镜数改为读取 `scriptShots.length`（与参考实现 `nodeData.scriptShots?.length ?? 0` 一致）。
- 模板导入映射：`custom-templates` 的 `script → script`，`featured-template-apply` 的 `mapFeaturedNodeKind("script") = "script"`，并映射模板里的 `scriptShots` 镜头数据。

### 2. 节点定义、端口与尺寸

| 项目 | 参考实现 `script` | 插件 `script` | 一致 |
| --- | --- | --- | --- |
| 输入端口 | `prompt`（创意/文本，text）、`ref_image`（参考图）、`video`（参考视频） | `prompt`（创意/文本，dataType prompt，multiple）+ `media`（素材引用，dataType media，multiple） | 插件端口模型用单一 `media` 承载参考图/视频，类型兼容；名称一致 |
| 输出端口 | `out_text`（文本输出，text） | `text`（文本输出，dataType prompt，multiple） | 一致（插件通道映射 → text） |
| 空态尺寸 | 292 宽，frameless | `EMPTY_NODE_SIZES.script = 292×248`，空态 frameless | 一致 |
| 非空尺寸 | `wide`（440） | 非空 `wide`，`DEFAULT_NODE_SIZES.script = 440×320` | 一致 |

已连接提示词来源 `listConnectedPromptSources` 扩展为 `prompt / script / director`，与参考实现「文本、分镜脚本、导演均可作为文本参考实现」一致。

### 3. 卡片主体 `ScriptCardBody`（`ContentNodeCard.tsx`）

| 参考实现 ScriptNode | 插件实现 | 结论 |
| --- | --- | --- |
| 空态 `cc-media-empty cc-media-empty-rich cc-script-empty-rich`，glyph `RiAlignLeft` 44，3 条 try：剧本生成分镜脚本 / 角色生成分镜脚本 / 构思微剧分镜脚本 | 同结构，`icon-[lucide--align-left]`，3 条 try 使用参考实现中文/英文 starter 文案写入 `prompt` | 一致 |
| 有 shots 时 `.cc-shot-mini` 列表（#序号 标题、时长、场景两行截断、对白“…”），最大高度 224 可滚动 | 同 DOM/类名与内联样式，最大高度 224 可滚动 | 一致 |
| 无 shots 非空：`textarea.cc-node-clean-textarea` rows 4 + 输出文本块 + 3 条 try（生成分镜脚本文本 / 手动添加分镜 / 提取角色设定） | 同结构；输出文本块因插件无 `outputText` 字段省略；3 条 try 齐全 | 接近一致（`outputText` 排除） |
| 底部 `cc-node-footer-actions`（shots>0）：添加分镜 (N) + 提取角色，带 loading | 同结构，`flex`/`height: 32` 对齐；按钮内 spinner | 一致 |
| 实体 chips（`project.entities`） | 插件项目无 entities 字段，不渲染 | 排除（同 ADR 0007） |
| 生成分镜脚本文本：`runNode(id)` 由服务端 LLM 生成 | 空提示词时填 starter；非空时聚焦 Dock 提示词编辑器 | **降级**：插件没有 script 节点的 LLM 生成管线 |
| 提取角色：`extractEntities({ text, createCharacterNodes: true })` | 复用 `onDirectorAction("characters", prompt)`（基于改编计划创建角色提示词节点） | 语义等价映射 |

### 4. Dock 与创建入口

- `CanvasCreateMenu` 的「分镜脚本」条目改为 `kind: "script"`（不再创建 prompt 节点）。
- `ContentNodeEditor` 将 `script` 与 `prompt` 同一分支渲染（`PromptRichTextInput`、@ 引用、优化按钮），Dock 焦点请求 `focusPromptRequest` 对 `script` 生效。
- `NodeKindIcon`：`script` → `icon-[lucide--scroll-text]`；`node-semantics` 增加 script 默认用途。

### 5. Asset / Output（插件独有，结论不变）

- 保留为插件扩展，共享统一 `ContentNodeCard` 外壳（eyebrow、工具条、端口、surface、错误带）。
- 卡片内部（`ContentAssetNodeSurface`、`ContentNodeEditor` 输出表单）不属于参考实现节点，保持现有 token 实现。

## 一致性核对结论

- 分镜脚本节点在视觉结构（空态 / shots 卡片 / 内联编辑 / try 列表 / footer / frameless+wide / eyebrow 镜数）与端口上已对齐 `ScriptNode`。
- 功能可用：starter 写入、镜头追加、提取角色、Dock 编辑、模板导入/套用均已接通。
- 保留差异：无 `outputText` 输出块；生成脚本文本未接入 LLM 管线（降级为 starter / 聚焦编辑）；无 entities chips；`ContentScriptShot` 未包含参考实现 `lines / handoff / sceneId / motionPrompt / sfxPrompt / 节点关联` 等进阶字段。

## 验证

- `test/content-node-card-bodies.dom.test.tsx` 新增分镜脚本节点用例：空态 3 try、starter 写入、非空 wide + textarea + 3 条 try、手动添加镜头、shot 卡片与 footer。
- `test/node-definitions.test.ts`、`test/featured-template-apply.test.ts` 更新并通过；`content-node-card-performance`、`node-library`、`style-contract`、`graph-workspace-interactions` 通过。

## 2026-12-23 复核与落实

- 复核分镜脚本节点空态/镜头/内联编辑/footer/端口与 Dock，未发现新视觉差异；Dock 锚点与拖动跟随（ADR 0012 修订）对 script 节点生效。
- 文案扫描未发现 script 相关占位符/缺键；原保留降级项（生成脚本文本未接入 LLM、无 outputText/entities chips）已在下一节补齐。

## 2026-12-23 对齐补齐（100% 视觉/交互，仅保留数据映射差异）

- **LLM 生成管线**：新增 `src/node/script-generation.ts`（`buildScriptGenerationPrompt` / `parseScriptGenerationResponse` / `resolveScriptSourceText`）与面板 `runScriptAction("generate")`：
  - 卡片「生成分镜脚本文本」、Dock 同名按钮、工具条运行按钮与底栏「运行全部」在提示词非空时调用宿主 `completeRemakeText` 生成 JSON 分镜，解析为 `scriptShots` 与 `outputText` 写回节点；空提示词沿用参考实现行为写入对应 starter。
  - 节点状态进入 `running`、失败置 `failed` 并显示错误条（`errorMessage` 写入脚本节点文档 Schema/序列化/反序列化），成功后回到 `idle`。
- **outputText 输出块**：非空 textarea 分支渲染 `.cc-node-output-note`（`data-testid="script-output-note"`，`outputText` 与 `prompt` 不同时显示）；空态判断同时考虑 `outputText`；`scriptEmpty` 与节点尺寸同步。
- **提取角色兜底**：`resolveScriptSourceText` 按参考实现顺序 `prompt → outputText → 镜头拼接文本` 取来源；卡片 try 行、footer「提取角色」与 Dock 按钮均不再仅依赖 prompt，空提示词但有镜头/输出时仍可提取。
- **实体 chips**：`graph-flow-adapters` 将 `entities` 同时投影到 `director` 与 `script` 节点，`ScriptCardBody` 渲染 `.cc-node-entity-tag`（最多 6 个）。
- **提取角色语义**：面板 `runScriptAction("characters")` 走宿主 `extractContentEntities`（模型 + 确定性兜底），按参考实现 `createCharacterNodes: true` 为提取到的角色创建提示词节点（跳过同名已有节点），合并写入项目实体存储并更新界面实体列表。
- **端口收敛**：`script` 输入端口改为 `prompt`（创意/文本）+ `ref_image`（参考图）+ `video`（参考视频），输出 `text`（文本输出），对齐 `canvas-port-specs.ts`；序列化同时收集 `ref_image`、`video` 与旧 `media` 句柄并去重，兼容历史边。
- **镜头字段收敛**：`ContentScriptShot` 补齐参考实现 `lighting / characters / motionPrompt / sfxPrompt / handoff / sceneId / lines` 字段并进入文档 Schema、数据差异比较与持久化往返；LLM 解析会填充这些字段。
- **底栏运行全部**：先执行带来源的 `script` 节点生成，纯脚本流程不再回退到无生成节点的错误。

## 2026-12-23 参考实现命名映射落地

新增 `src/project/template-names.ts` 作为插件命名 ↔ 参考实现 参考实现 命名的唯一映射层：

- **节点类型**：`toTemplateNodeType` / `fromTemplateNodeType`（`prompt ↔ text`、`image-generator ↔ image`、`video-generator ↔ video`、`audio-generator ↔ audio`，`script / director / editor / stage3d / asset / output` 同名）。
- **端口句柄**：参考实现输出 `out_text / out_image / out_video / out_audio` 在连接解析时归一为插件内部 `text / image / video / audio`；参考实现输入别名 `ref_image` 映射到 `image-generator.reference`、`video-generator.image`（含 `first_frame`）、`editor.media`；旧脚本 `media` 句柄兼容映射为任意兼容媒体端口；`to参考实现OutputHandle` 提供反向映射。
- **模型字段**：文档 Schema 为 `script` / `director` 增加可选 `model` 别名，水合优先 `modelKey ?? model`，序列化同时写出 `modelKey` 与参考实现 `model`；模板导入将 `model` 映射为文本节点的 `modelKey`（媒体节点仍拆分 provider/model/mode）。
- **镜头字段**：`fromTemplateScriptShot` / `toTemplateScriptShot` 在导入与导出间映射参考实现 `ScriptShot` 全字段（含 `lighting / characters / motionPrompt / sfxPrompt / handoff / sceneId / lines` 与节点绑定）；模板导入同时把镜头绑定的节点 id 重映射到新建节点 id。
- **模板与自定义模板导入**：`featured-template-apply` 改用统一节点类型映射并保留扩展镜头字段；`custom-templates` 导入时归一 `model`→`modelKey` 与 `scriptShots`，并保留 `director` 节点类型（不再降级为 prompt）。

至此脚本节点在视觉、交互、生成/提取管线、端口、镜头字段与参考实现命名上均已对齐；仅保留插件自身的提示词 Dock 承载方式差异。

验证：新增 `test/template-names.test.ts`（7 条）；扩展 `featured-template-apply`（脚本模型/镜头字段/绑定重映射）与 `director-output`（新镜头字段与脚本错误/输出往返）；相关测试通过，`tsc --noEmit` 通过。

## 2026-12-23 空态脚本节点裁剪修复

空态脚本节点接入实体标签后，固定 `292 × 248` 高度不足以容纳「空态图标 + 3 条 try + 实体标签」，`overflow: hidden` 的 surface 会把底部实体标签文字裁掉。

- 卡片自动测高 effect 从 `director` 扩展到 `script`：在 rAF 中累计 surface 内非绝对定位子项高度 + 上下 padding/gap/边框，空态脚本节点最低 248，结果经 `onAutoResizeHeight` 回写 `node.resize automatic: true`。
- 适配器对脚本节点允许读取持久化的自动高度（非 `manualSize` 时宽度仍由空态 292 / 非空 440 自动决定），并把 `onAutoResizeHeight` 暴露给脚本节点；手动调整尺寸（`manualSize`）后保持手动高度。
- 与导演节点共享同一测高路径，不引入额外几何配置。
- 验证：`graph-flow-adapters` 新增脚本自动高度与宽度解耦用例、`content-node-card-bodies.dom` 新增空态脚本 + 实体标签测高用例；相关 3 文件 65 条通过，`tsc --noEmit` 通过。

### 补充修复（文字贴边/裁切与底部按钮偏上）

- 根因一：`.cc-node .cc-media-empty { height: 100%; }` 覆盖了富空态的 `height: auto`，空态子项高度跟随父容器，自动测高出现反馈且富空态内容被固定高度裁掉。新增 `.cc-node .cc-media-empty.cc-media-empty-rich { height: auto; min-height: 220px; flex-shrink: 0; }`，富空态按自身内容撑开。
- 根因二：空态脚本的实体标签渲染在富空态容器之外，无左右内边距且超出固定高度时被 `overflow: hidden` 裁切。现在空态时将实体标签渲染进富空态内容流（保留 `gap` 与内边距）；非空态仍位于主体下方。
- 根因三：节点高度大于即时内容时底部操作栏停在内容末尾。`.cc-node-footer-actions` 增加 `margin-top: auto`，始终贴合节点底边。
- 验证：`content-node-card-bodies.dom`、`graph-flow-adapters`、`style-contract`、`canvas-alignment-contract` 4 文件 43 条通过，`tsc --noEmit` 通过。

