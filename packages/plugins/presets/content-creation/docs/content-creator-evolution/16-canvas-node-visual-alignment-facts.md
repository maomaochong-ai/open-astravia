# 画布节点视觉与功能对齐事实包（下一轮节点样式对齐前置调研）

只读调研，未修改源码。上游快照：`D:\open-source-projects\opentv` 提交 `3f9b254a`。插件快照：`packages/plugins/presets/content-creation` 当前磁盘源码（2026-12-22，节点相关文件中已有部分前序改动：`otv-node-frameless` 判定、连接中隐藏工具条、端口按 input/output 条件渲染、锁定节点工具条禁用删除）。本文只列当前仍存在的差异与问题。

基准口径：互动影游页 `src/interactive/interactive.css` 与上游字节一致；节点侧 `src/node/stage3d-node.css` 也与上游 `web/src/components/canvas/nodes/Stage3DNode.css` **字节完全一致**（SHA-256 均为 `A9822AA7D4119C11049F1E9AEECA74F6F78F33DDD674D8716012693BE583AB0C`）。这说明「按上游源 CSS + 同 DOM/类名」对齐节点在工程上可行；当前节点 TSX 与 `opentv-node.css` 仍是部分移植 + Tailwind 混写。

测试基线（本轮实测，插件目录执行）：
`bun ../../../../scripts/quality/run-vitest.mjs --run test/content-node-card-performance.test.tsx test/content-node-card-bodies.dom.test.tsx test/content-node-handle.test.tsx test/content-node-surface.test.tsx test/node-library.test.tsx test/style-contract.test.ts` → 6 文件 / 36 条全部通过。

---

## 1. 总览：上游节点体系 vs 插件节点体系

| 维度 | 上游（`opentv/web/src/components/canvas/`） | 插件（`content-creation/src/node/`） | 结论 |
| --- | --- | --- | --- |
| 节点组件形态 | 8 种类型各自成组件并通过 `NodeFrame` 统一外壳：`NODE_TYPES = { text, script, image, video, director, editor, audio, stage3d }`（`CanvasWorkspace.tsx:132-141`） | 统一 `ContentNodeCard`（868 行）+ `ContentNodeSurface`（439 行）+ 三个卡片 Body：`Stage3DCardBody`（`ContentNodeCard.tsx:117`）、`EditorCardBody`（`:234`）、`DirectorCardBody`（`:427`） | 结构模型不同；插件的类型差异被塞进 `ContentNodeCard`/`ContentNodeSurface` 分支与内联样式 |
| 节点 kind | `text / script / image / video / director / editor / audio / stage3d`（`shared/types.ts:33-41`） | `prompt / image-generator / video-generator / audio-generator / stage3d / editor / director / asset / output`（`src/project/types.ts` / `definitions.ts`） | 插件无独立 `script` 节点（创建菜单把「分镜脚本」映射为 `prompt`，`NodeLibrary.tsx:191`）；`asset`/`output` 为插件独有，需在 ADR 映射到 `NodeFrame` 壳层 |
| 外壳结构 | `NodeFrame.tsx:339-645`：根 `.otv-node` → 浮头 `.otv-node-eyebrow` → `NodeActions`（`.otv-node-actions`）→ 左输入端口（仅 `hasInput`）→ `.otv-node-surface` → 错误带 → 右输出端口（仅 `hasOutput`） | `ContentNodeCard.tsx:669-866`：根 `.otv-node` → `ContentNodeHeader` → `NodeResizer` → `NodeToolbar`（`.otv-node-actions`）→ `.otv-node-surface` → 左右 `ContentNodeHandle` | 主体顺序接近；但工具条/端口/错误带/状态类与内部子结构大量不同（见 §2-§5） |
| 节点宽度 | CSS 固定 `.otv-node { width: 380px }`、`.otv-node.wide { width: 440px }`（`workspace-panels.css:538-548`）；媒体节点按素材动态 `widthOverride`（`ImageNode.tsx:64-71,121`；`VideoNode.tsx:178-184,262`；`AudioNode.tsx:289-291`；`EditorNode.tsx:303`；`Stage3DNode.tsx:280`） | `geometry.ts:7-34` 固定比例表（16:9=520×293、9:16=312×555、prompt 380×248、director 440×300 等）；`graph-flow-adapters.ts:85,121-124` 用 `node.width ?? fallback`；`EMPTY_NODE_SIZES`（`geometry.ts:27-32`）与 `getContentNodeEmptySize`（`:59-62`）**无任何调用方** | 尺寸策略不同；空态 292 宽度未生效；`.otv-node.wide` / `width:380px` CSS 缺失（`opentv-node.css:8-13` 只有 flex/position/background） |
| 节点 CSS | `workspace-panels.css:537-1083`（节点/媒体/空态/端口基础）+ `canvas-enhancements.css:17-470`（端口通道/兼容/磁吸/连接目标/stale/preflight/eyebrow-right）+ `recoverable-media.css` + `Stage3DNode.css` | `opentv-node.css:1055` 行（注释声明来源为上游两文件，但为缩减版）+ `stage3d-node.css`（与上游字节一致）+ `ContentNodeSurface.css`（仅 1 个 keyframes） | `opentv-node.css` 缺多个关键选择器（§6）；节点 TSX 用 Tailwind 覆盖/替代大量 `.otv-*` 样式 |

---

## 2. 节点外壳（NodeFrame vs ContentNodeCard/ContentNodeHeader）

### 2.1 根节点类与状态

| 项目 | 上游事实 | 插件事实 | 差异 |
| --- | --- | --- | --- |
| 根类 | `NodeFrame.tsx:342-352`：`otv-node` + `otv-node-frameless/wide/selected/running/queued/error/stale/preflight-error`；`data-connect-target`/`data-connect-side`（`:353-354`） | `ContentNodeCard.tsx:661-674`：`otv-node group relative h-full w-full overflow-visible` + `otv-node-frameless`（条件）+ `selected/running/queued/error` | 无 `wide`、`stale`、`preflight-error`、`data-connect-target`、`data-connect-side`；根上叠加 Tailwind `group relative h-full w-full overflow-visible` |
| 状态归类 | `NodeFrame.tsx:120-124,163`：`isActive=running`、`isQueued`、`isError=status==='error'`、`isStale=status==='completed' && stale`；`errorNumber` 存在时加 `preflight-error` | `ContentNodeCard.tsx:661-668`：仅 `running/queued/failed→error` | 缺 stale（内容过期需重生成）、preflight-error（校验错误高亮）；`failed` 映射为 `error` 与上游 `error` 状态命名不同但 CSS 可对应 |
| 根 CSS | `workspace-panels.css:538-548`：`width:380px` + `.wide{width:440px}` | `opentv-node.css:8-13`：无 width / 无 `.wide` 规则 | 根节点宽度完全依赖 React Flow style；`.wide` 类缺失 |
| frameless 规则 | 各节点按需显式传：`ImageNode.tsx:120`、`VideoNode.tsx:261`、`EditorNode.tsx:296-302` 恒 frameless；`AudioNode.tsx:289-290` 仅空态 frameless（有音频时 framed、宽 400）；`TextNode.tsx:55-64` / `ScriptNode.tsx:99-108` 仅空态 frameless（宽 292）；`DirectorNode.tsx:80-87` framed+wide；`Stage3DNode.tsx:280` framed+wide（宽 380） | `ContentNodeCard.tsx:517-524` `MEDIA_FRAMELESS_KINDS = { image-generator, video-generator, audio-generator, asset, stage3d, editor }`；`:542-543` `promptEmpty` 追加 frameless | **不匹配**：① `stage3d` 被设为 frameless（上游 framed），`.otv-stage3d-wrap` 在 `stage3d-node.css` 中无 padding 规则（0 命中），导致 Stage3D 内容贴边、失去上游 `.otv-node-surface` 的 `padding:20px/gap:14px`；② `audio-generator` 恒 frameless（上游有音频时 framed、期望宽度 400）；③ `asset` 为插件独有；`image/video/editor`、空 prompt/空 audio/video 方向与上游一致 |
| 缩放把手 | 上游无 NodeResizer（固定/内容决定尺寸） | `ContentNodeCard.tsx:684-690` 使用 React Flow `NodeResizer`（`singleSelection && isResizable`，min 220×150） | 插件扩展能力；如保留需在 ADR 说明，且 resize 后的宽高与上游 `widthOverride` 体系不兼容 |

### 2.2 浮头（eyebrow）

| 项目 | 上游 `NodeFrame.tsx:359-398` | 插件 `ContentNodeHeader.tsx:29-74` + `ContentNodeCard.tsx:650-660` | 差异 |
| --- | --- | --- | --- |
| 左侧图标状态 | running 或 uploading：spinner（`RiLoader4Line`）；queued：时钟（`RiTimeLine`）；否则节点类型图标（`:363-369`） | running：lucide spinner；queued：lucide clock；否则 `NodeKindIcon`（`:32-40`） | 状态图标已补，但仍无 uploading 状态（插件上传中只渲染 surface 内 badge，eyebrow 仍显示类型图标） |
| 标题 | 标题可带错误序号 `#n ` 前缀（`:371-373`），branch 标 `当前/其他分支` 前缀（`:109-112`） | 仅 `title`（`:41-43`） | 缺 `#n` 错误序号、A/B 分支前缀 |
| 右侧 | stale 时渲染 `.otv-node-stale-pill` 重新生成按钮（`:377-395`），之后 eyebrowRight 纯文本 `.otv-node-eyebrow-meta`（`:396`） | eyebrowRight（`data-kind="dimensions"`）+ 状态文字 pill（`data-status`）+ 锁定按钮（`:46-70`） | 缺 stale pill；插件把状态做成 pill、把锁定按钮放到浮头；上游浮头无锁定按钮 |
| eyebrowRight 内容 | 图片尺寸（`ImageNode.tsx:40-41`）；视频尺寸或时长（`VideoNode.tsx:142-147`）；音频「模式 · 声线」（`AudioNode.tsx:208-227`）；导演「N 镜」（`DirectorNode.tsx:86`）；编辑器 `aspect · resolution`（`EditorNode.tsx:305-307`）；Stage3D 无 | 图片尺寸（`ContentNodeCard.tsx:650-653`）；导演镜数（`:654-655`）；音频仅模式 label（`:656-657`）；视频仅模式 label（`:658-659`）；无时长/声线/编辑器规格/Stage3D | 元信息少于上游；`data-kind="dimensions"` 依赖插件自定义 CSS 去除 pill 外观（`opentv-node.css:968-979`） |
| 浮头 CSS | `.otv-node-eyebrow-meta` 为无背景纯文本（`workspace-panels.css:601-610`） | `.otv-node-eyebrow-meta` 是 18px 胶囊（`opentv-node.css:304-317`），并按 `data-status` 着色（`:319-329`） | 属插件自加状态胶囊，视觉效果与上游不同；需 ADR 决定是否保留并统一 |

### 2.3 Surface、叠加层与错误带

| 项目 | 上游 | 插件 | 差异 / 问题 |
| --- | --- | --- | --- |
| Surface DOM | `NodeFrame.tsx:452-475`：`.otv-node-surface(.frameless)` 内包 children（可被 `RecoverableMedia` 包裹）；busy 时 `NodeGenerationOverlay`；uploading 时 `.otv-node-uploading-badge` | `ContentNodeCard.tsx:778-837`：`.otv-node-surface` + Tailwind `relative z-0 h-full w-full overflow-hidden text-card-foreground`；`ContentNodeSurface.tsx:402-417` 仅在媒体分支渲染 `.otv-node-generation-overlay`；`:823-828` uploading badge 在顶层 | 生成遮罩只存在于媒体节点；非媒体节点（editor 等）走各自 Body，无统一 busy 反馈；surface 的 Tailwind 类与 CSS 类叠加 |
| Surface CSS | `workspace-panels.css:650-699` | `opentv-node.css:101-150`（与上游基本一致），另 `canvas-enhancements.css:300-362` 连接目标态未移植 | 基础边框/阴影/选中/运行/排队一致；缺连接目标倾斜+流光、stale、preflight-error |
| 错误带 | `NodeFrame.tsx:477-598`：卡片**下方** `.otv-node-error-strip`，含错误摘要、被拒输入「编辑」按钮（`:498-518`）、充值/升级/重新登录/配置密钥 CTA（`:519-593`）；CSS `workspace-panels.css:978-1006` | `ContentNodeSurface.tsx:418-427`：仅媒体且 `job.status === "failed"` 时在舞台右上角渲染小 `.otv-node-error-strip`；无编辑/充值/登录/配置密钥动作；非媒体节点无错误带；Editor 预览失败用自定义 `.otv-recoverable-media`（`ContentNodeCard.tsx:287-304`） | **功能差距**：错误原因与可恢复操作弱；错误带位置/DOM 与上游不同（上游 strips 位于 surface 之后，不是 absolute 叠在媒体上） |
| 媒体恢复 | `RecoverableMedia.tsx:50-192`：15s 超时、原文件校验/恢复、文件选择、重试按钮；类 `.otv-original-preview` / `.otv-asset-recovery`（`recoverable-media.css:1-38`） | `ContentNodeSurface.tsx:365-380`、`ContentNodeCard.tsx:287-304`、`ContentAudioPlayer.tsx:159-171`：仅 `<img>/<audio>` `onError` 后显示 `.otv-recoverable-media` 覆盖层+retry 参数；插件 CSS `opentv-node.css:871-903` 自定义该类 | DOM/类名不同（上游 `.otv-original-preview`/`.otv-asset-recovery`）；无超时/原文件恢复/校验。插件无对应宿主恢复 API 时需在 ADR 明确降级范围 |
| 生成中 | `NodeGenerationOverlay`（独立组件，按 nodeId/type/status） | `ContentNodeSurface.tsx:402-417`：Tailwind 渐变 shimmer + `Spin` + 进度文字，内联 `captionTextStyle` | 视觉自行实现；非媒体节点无此遮罩 |
| 上传中 | `.otv-node-uploading-badge`（`NodeFrame.tsx:469-473`） | 同名类（`ContentNodeCard.tsx:823-828`），CSS 在 `opentv-node.css:241-256` | 类名一致；但上传中 eyebrow 图标未切换 spinner |

---

## 3. 节点工具条（NodeActions vs NodeToolbar）

| 项目 | 上游 `NodeActions.tsx` / `NodeFrame.tsx` | 插件 `ContentNodeCard.tsx` | 差异 |
| --- | --- | --- | --- |
| 显示条件 | `NodeFrame.tsx:400-409`：`!activeConnect && !isMultiSelect && (hovered || active)`；`active` 为单选且该节点被选中（`:97`）；连接中/多选隐藏 | `ContentNodeCard.tsx:546-547`：`!connecting && (singleSelection || (hovered && selectionCount === 0))` | 当前已覆盖连接中隐藏与多选隐藏（`ContentCanvasConnectingContext` + `GraphWorkspace.tsx:1337,1361-1363`）；差异在 hover 来源与选中语义：插件单选时始终显示，未选节点只在 `selectionCount===0` 时 hover 显示 |
| 按钮顺序/集合 | `NodeActions.tsx:59-73`：预览（有 onPreview）→ 运行此节点 → **A/B 分支对比** → 复制节点 → 删除节点；运行按钮 `disabled={busy||queued||Boolean(runDisabledReason)}`（`:61-69`），queued 时 title 为排队提示 | `ContentNodeCard.tsx:691-777`：预览（有 assetUrl 图/视频，`:698-710`）→ 运行（仅三类 generator，`:711-724`）→ **图片编辑**（仅 image-generator，`:725-738`）→ **锁定**（`:739-752`）→ 复制（`:753-762`）→ 删除（锁定禁用，`:763-774`） | 缺 A/B 分支；多「图片编辑」「锁定」插件扩展；运行按钮未使用上游 `runDisabledReason`/queued 文案；`NodeActions` 上游没有锁定壳按钮（锁定是插件领域概念，放浮动工具条可保留但需在 ADR 记录为扩展） |
| 工具条容器 | `NodeActions.tsx:75-92`：`NodeToolbar isVisible offset={offset} style={{translate:...}} data-hovered={hovered} className="otv-node-actions nodrag nopan" role="group" aria-label="节点操作"`，并 `stopPropagation` click/doubleClick | `ContentNodeCard.tsx:692-697`：`NodeToolbar isVisible position={Position.Top} offset={44}`，内层 `.otv-node-actions text-popover-foreground`，无 `data-hovered`/`role="group"`/`aria-label`；无 click/doubleClick stopPropagation；hover 离开 120ms 关闭（`:597-612`） | 缺 `data-hovered` 与上游「hover 优先于 selected」规则（`workspace-panels.css:632-635` 未移植）；固定 offset 44 未按视口位置/缩放调整（上游 `NodeActions.tsx:28-56` 动态 offset/shift，避免贴顶/贴边溢出）；无障碍 group 语义缺失 |
| 工具条 CSS | `workspace-panels.css:621-640` | `opentv-node.css:84-98`（基础一致；缺 `:has([data-hovered])` 规则） | 同一套类名，规则不完整 |
| 图标 | `open-design-ui/icons`（`NodeActions.tsx:2-8`） | lucide（`icon-[lucide--*]`，`ContentNodeCard.tsx:708,722,736,748,750,761,773`） | 图标体系差异（同 §6） |

---

## 4. 端口与连接手柄（ContentNodeHandle vs NodeFrame Handles）

| 项目 | 上游 `NodeFrame.tsx` + `canvas-enhancements.css` | 插件 `ContentNodeHandle.tsx` + `ContentNodeCard.tsx` | 差异 / 问题 |
| --- | --- | --- | --- |
| 渲染条件 | 仅 `hasInput` 时渲染左端口（`:411-449`），仅 `hasOutput && primaryOutput` 时渲染右端口（`:600-642`） | `ContentNodeCard.tsx:838-847` 仅 `definition.inputs.length>0` 渲染左端口；`:856-865` 仅 `outputs.length>0` 渲染右端口 | 条件已对齐；`Asset` 无输入、`Output` 无输出时不再多画端口 |
| DOM 结构 | 单层 `Handle`：`.otv-handle.otv-handle-left/right.otv-handle-port`（`NodeFrame.tsx:421-447,610-640`），外包 `.otv-handle-zone` 磁吸热区（`:413-420,602-609`） | `ContentNodeHandle.tsx:36-83`：**两个 Handle**——隐藏的 `content-creation-edge-anchor`（`:38-48`，`isConnectable=false`）用于边锚点，加可见的 `.otv-handle` 动作 Handle（`:50-80`）；动作 Handle 上 Tailwind `!z-20 !flex !h-10 !w-10 !items-center !justify-center`、`!border-0 !bg-transparent !opacity-100`；内部再画 `size-6` 圆形 `+`（`:64-76`） | 上游 26px 圆形 handle 本体，插件是 40px 透明热区 + 24px 内圈；`!bg-transparent`/`!border-0` 覆盖了 `.otv-handle-port` 的 surface 背景/边框（`opentv-node.css:199-209`） |
| 通道类 | 右侧 handle 用 `primaryOutput.channel` 生成 `otv-port-ch-${channel}`（`NodeFrame.tsx:191,621`）；CSS 定义 `otv-port-ch-text/image/video/audio` 基础色与 hover 色（`canvas-enhancements.css:17-35,88-124`） | `ContentNodeHandle.tsx:14-19` 按 kind 映射：`prompt/output→text`、`image-generator/asset→image`、`audio-generator→audio`、**其余一律 video**；左右端口都用此值（`:60`） | **功能/视觉 bug**：`stage3d` 输出在 `definitions.ts:162` 是 `image`，`director` 输出在 `:188` 是 `prompt`，但 `getContentNodePortChannel` 都把它们的输出映射成 `video`（cyan）；`asset` 输出 `media` 被映射成 `image`；插件 CSS 只有 hover 通道规则（`opentv-node.css:216-238`），**没有 `.otv-port-ch-*` 基础色规则**（全 CSS 0 命中），且被 Tailwind `!bg-transparent` 抵消 |
| 兼容/不兼容高亮 | `NodeFrame.tsx:197-235` 计算 `compatible/incompatible`；CSS `canvas-enhancements.css:126-162` 脉冲、颜色、透明；用到 `.otv-handle-pending`（`:164-187`，`NodeFrame.tsx:433,623`） | 插件无 `compatible/incompatible` 类计算（`ContentNodeHandle` props 只有 `active/selected/channel/type`）；`opentv-node.css:813-815` 有 `.incompatible{opacity:.3}`，`:863` 有 `.otv-handle-port.compatible .otv-handle-tooltip`，但全源码从未添加这两个类，属于**死规则**；无 `.otv-handle-pending` | 拖动连线时其他节点端口不会提示可连/不可连；待连接状态缺失 |
| 磁吸 | `NodeFrame.tsx:237-274` `updateMagneticHandle/resetMagneticHandle` + CSS `canvas-enhancements.css:189-236`（`--otv-mag-x/y`、`data-magnetic`） | 无对应逻辑（`ContentNodeHandle.tsx` 无鼠标事件）；`opentv-node.css:817-832` 有 `.otv-handle-zone` 基础 CSS 但无 mousemove/handle 磁吸变量 | 端口不会向指针方向偏移吸附 |
| 点击端口快速连接 | `NodeFrame.tsx:289-337`：`handlePortClick` → `onPortQuickAdd`（点击端口打开 QuickConnectMenu，上游 `CanvasWorkspace.tsx:2475-2492`）；handle 有 `title` 提示（`:435-439,626-630`） | `ContentNodeHandle.tsx:50-80` 无 `onClick`、无 `onMouseDown` 自定义；只有 `aria-label` 与内部 `.otv-handle-tooltip`（CSS hover 显示）；连接菜单只能在拖拽 `onConnectEnd` 后出现（`GraphWorkspace.tsx:652-697`） | 缺失「点击端口添加上/下游节点」入口；拖拽空白线稿也缺失（见事实包 15 §3.4） |
| 连接中隐藏 | `canvas-enhancements.css:285-298`：`[data-connecting="true"]` / `[data-draft-connecting="true"]` 隐藏所有 handle 与 tooltip；`NodeFrame.tsx:400` 用 `activeConnect` 隐藏工具条 | `ContentNodeCard.tsx:547` 只用 `connecting` 隐藏工具条；handle 本身、tooltip 在连接中仍显示；CSS 无 `[data-connecting]` 规则 | 连接时画面仍有 + 手柄干扰，与上游不同 |
| 工具提示内容 | 左：`连接上游参考（点击添加上游节点，或拖线连接）`；右：输出 port 的 `labelZh/labelEn`；`<Handle>` 自带 `+` 文本与 `.otv-handle-tooltip` | `inputLabel = definition.inputs.map(label).join(", ")` / `outputLabel` 同理（`ContentNodeCard.tsx:552-553`），tooltip 文案取 `label || node.handle.tooltip` | 提示文案粒度较粗（多输入合并成一条） |

---

## 5. 节点内部主体、编辑器与空态（按类型）

| 节点类型 | 上游事实 | 插件事实 | 差异 / 功能问题 |
| --- | --- | --- | --- |
| **Prompt / Text** | `TextNode.tsx:55-64`：`mediaFrameless={showEmptyTry}`、空宽 292 / 非空 380、`layoutSignature`；`:136-160` 非空直接 `<textarea class="otv-node-clean-textarea" rows={5}>` 内联编辑（`onChange` 直接 `updateNode`），有 `outputText` 时显示 `.otv-node-output-note`；`:65-135` 空态 `.otv-media-empty.otv-media-empty-rich.otv-text-empty-rich` + 4 条 try（「自己编写内容 / 文生视频 / 图片反推提示词 / 文字生音乐」） | `ContentNodeSurface.tsx:272-318`：非空只读 `<p class="m-0 line-clamp-6 whitespace-pre-wrap text-foreground/85" style={surfaceTextStyle}>`，双击才聚焦 Dock（`ContentNodeCard.tsx:784-789` 调 `onRequestPromptFocus`）；空态 `RichEmpty`（`:111-162`，两条 `node.empty.try.prompt.1/2` 纯文本建议，无图标行，带描述文字）；优化标签复用 `.otv-node-output-note` 做成小 pill（`:281-286`）；参考素材条（`:304-316`）用 Tailwind `border-t border-border/55 pt-2` | **功能/结构差距**：节点卡本身不可编辑（上游可直接输入）；空态建议项动作语义不同（上游「自己编写」进入编辑态，插件只是写入文本）；`otv-node-output-note` 被误用为优化标签，上游是正文输出块（`workspace-panels.css:838-847`）；缺 `otv-text-empty-rich`；宽度未按空/非空切换（`getContentNodeEmptySize` 未使用） |
| **Image** | `ImageNode.tsx:64-71,113-176`：`mediaFrameless`；`resolveMediaStageLayout` 计算 `width/cssAspect`；`.otv-media-stage` + `style={{aspectRatio: cssAspect}}` + `MediaThumbnail`；空态 `.otv-media-empty.otv-media-empty-rich` + 2 条模式 try（图生图 / 高清放大，`data-active`），无描述段；`onPreview` 打开 MediaLightbox；`retryPreview` 接入 RecoverableMedia | `ContentNodeSurface.tsx:321-430`：外层 `.otv-media-stage relative h-full w-full [container-type:size]`；图片 `<img class="block h-full w-full border-0 bg-background object-contain">`（`:352-364`），无 `aspectRatio` 样式、无自然尺寸推导；加载失败显示 `.otv-recoverable-media`（`:365-380`）；空态 `RichEmpty`（两条文本建议 `node.empty.try.image.1/2` + 描述段）；图片编辑 `ImageEditWorkspace`（`:343-349`）为插件扩展 | 媒体舞台比例/宽度固定由 `geometry.ts` 比例表决定，不随素材自然尺寸变化；空态不是「模式快捷项」；错误恢复只覆盖图片加载失败，不支持缺文件校验；插件多图片编辑能力，需保留但应挂到上游结构内 |
| **Video** | `VideoNode.tsx:36-100`：`VideoTransportHud`（播放/时间/`Slider` 进度/总时长/静音）；`:253-378`：`mediaFrameless`、`widthOverride`、`.otv-media-stage.otv-video-stage` `aspectRatio`；`useInlineVideo` + `MediaThumbnail` 占位；空态 3 条模式 try（首尾帧/首帧/参考图，`data-active`）；另有视频订单状态块（`:266-306`） | `ContentNodeSurface.tsx:340-341` 使用 `ContentVideoPreview`（`src/node/ContentVideoPreview.tsx:9-124`）：根 `div.group/video relative h-full w-full bg-background`（Tailwind），`<video class="pointer-events-none ... object-contain">`，自定义 `otv-video-hud`（播放/时间/`Slider`/静音/全屏，`:70-102`），无 `aspectRatio`、无占位缩略图；空态 `ModeEmpty`（`ContentNodeSurface.tsx:164-233`、`:383-395`，3 条模式 + `data-active` + 描述段）；无订单状态块 | 播放器 DOM/类名与上游不同（上游是 `VideoTransportHud`，插件加了全屏；视频 `pointer-events-none` 需通过按钮播放）；无订单恢复提示；空态多描述段；宽度/比例不随视频变化 |
| **Audio** | `AudioNode.tsx:30-170` `AudioNodePlayer`（`.otv-audio-player` + `Slider` 轨道 + 静音）；`:282-354`：`mediaFrameless={!audioUrl}`、`widthOverride={audioUrl?400:292}`、`layoutSignature`；空态 `.otv-media-empty.otv-media-empty-rich.otv-audio-empty-rich`（minHeight 244）+ 3 条模式 try + 「音频生视频」、空态显示 `audioEditorPrompt` 的 `.otv-media-empty-prompt` | `ContentNodeSurface.tsx:336-339` 用 `ContentAudioPlayer`（`src/node/ContentAudioPlayer.tsx:31-177`）：隐藏 `<audio>` + 32px 播放按钮 + 波形条 + 原生 `<input type="range">` 进度（非上游 Slider）+ 静音 + 失败重试；外层 Tailwind `grid h-full w-full place-items-center p-3`；空态 `ModeEmpty`（audio 3 行 + 可选「音频生视频」，`:215-228`）；无 prompt 预览段；`MEDIA_FRAMELESS_KINDS` 含 `audio-generator` 导致有音频时也 frameless | DOM/类名大体借用 `.otv-audio-*`，但进度控件用原生 range、播放器无 `durationHint` 传入（`ContentNodeSurface.tsx:338` 未传 `durationHint`）、空态有描述段且无 prompt 段；有音频时缺少 surface 内边距（依赖内部 p-3 补偿） |
| **Director** | `DirectorNode.tsx:79-162`：`NodeFrame wide`（framed，宽 440）；`textarea.otv-node-clean-textarea` rows3；自动搭建 checkbox（`.otv-muted`）；`.otv-node-inputs-strip`（上游文本 + 参考图，`:109-124`）；项目实体 chips `.otv-node-entity-tag`（`:126-134`）；底部 `.otv-node-footer-actions` 两个按钮（`:136-160`，带 `loading` 与 flex 样式） | `ContentNodeCard.tsx:427-502` `DirectorCardBody`：外层 `div.flex.h-full.w-full.flex-col.[container-type:size]` + inline `gap: clamp(8px,2.5cqw,14px)`（无 padding，依赖 framed surface 的 padding）；`textarea.otv-node-clean-textarea` rows3；checkbox 行 inline style + Tailwind `text-muted-foreground`（`:447-457`）；`.otv-node-inputs-strip`（`:458-477`）；`.otv-node-footer-actions`（`:478-499`，无 loading 状态/无 flex 样式） | 无 `wide` class（靠 geometry 440 宽）；无实体 chips（若项目有 entities 需补）；按钮无 loading 态；标签/文本颜色仍用 Tailwind；DOM 结构接近上游，是相对最容易对齐的 Body |
| **Editor** | `EditorNode.tsx:295-475`：`mediaFrameless`、`widthOverride={finalUrl?width:Math.max(width,400)}`；有 finalUrl 时 `.otv-media-stage.otv-video-stage` + `useInlineVideo`/`MediaThumbnail` + 可播放视频 + `.otv-video-hud`（播放/重渲染/打开剪辑工作台，`:336-394`）；无 finalUrl 时 `.otv-editor-empty`（head + summary + 3 模板按钮，模板会先 `updateNode(editorTimeline)` 再打开工作台 `:228-288,412-443`）+ `.otv-editor-card-actions`（打开工作台 + 条件「快速合成」`:445-470`） | `ContentNodeCard.tsx:234-423` `EditorCardBody`：`div.otv-media-stage.otv-video-stage.h-full.w-full`（`:258-264`）；`<img>/<video class="otv-editor-preview-media">`，该 CSS 设为 `position:absolute; inset:0; pointer-events:none`（`opentv-node.css:952-961`），`<video muted playsInline preload="metadata">` 无播放控件/点击播放；`.otv-editor-empty` 始终渲染（有预览时叠加 `otv-editor-empty-over-media`，`:305-390`）；3 个模板按钮只调用 `onEditorAction("mixCut"/"subtitleMode"/"batchDrama")`（`:323-360`）；`.otv-video-hud` 始终渲染（`:391-422`），与 empty/card actions 重复「直接合成/打开」 | **功能问题**：① 预览视频不可播放（`pointer-events:none` + 无控制条）；② 模板按钮未先写入时间线模板，语义不同于上游 `handleApplyTemplate`（上游生成 montage/talking-head/drama-batch timeline 后再开工作台；插件在 `ContentCreationPanel.tsx:418-480` 中 `quickCompose`→直接 `renderTimeline`、`batchDrama`/`subtitleMode`→仅打开工作台）；③ 空态同时存在 `.otv-editor-card-actions` 与 `.otv-video-hud` 两组操作；④ 无 `hasRenderableClips` 条件「快速合成」；⑤ 自定义 `.otv-recoverable-media` 替代上游 `RecoverableMedia` |
| **Stage3D** | `Stage3DNode.tsx:278-448`：外层 `.otv-stage3d-wrap` 包 `NodeFrame wide widthOverride={380}`（**framed**，未传 `mediaFrameless`）；inputs strip（`:282-299`）；`.otv-stage3d-card-stage`（`:302-369`）；stats row、primary row、secondary row（`:371-446`）；`Stage3DNode.css` 与插件字节一致 | `ContentNodeCard.tsx:117-232` `Stage3DCardBody`：返回 `.otv-stage3d-wrap`（在 `.otv-node-surface` 内部）；包含 inputs strip、`.otv-stage3d-card-stage`（snapshotUrl / 同款 SVG 占位/caption/badges）、stats、primary、`class="otv-stage3d-actions otv-stage3d-secondary-row"` 两个 `otv-stage3d-mini-btn`；`MEDIA_FRAMELESS_KINDS` 含 `stage3d` → surface 无 padding | **视觉问题**：上游 framed 的 20px 内边距/14px gap 被去掉，Stage3D 内容贴边；结构多套一层 `.otv-stage3d-wrap`（在 surface 内而非 NodeFrame 外），但类名与 CSS 基本相同；多加了 `.otv-stage3d-actions` 类到 secondary row；快照来源字段不同（plugin `stage.snapshotUrl` vs upstream `latestThumbUrl` 从 outputAssets 解析） |
| **Asset（插件独有）** | 上游无 `asset` 节点类型（资产通过抽屉/上传进入其他节点） | `ContentAssetNodeSurface.tsx:13-83` 全 Tailwind 布局：空态 `flex h-full ... p-5`、多资产叠放预览 `absolute inset-[8%] rotate(...)`；`ContentAssetNodeEditor.tsx:55-131` 全 Tailwind 列表/DOM，放在 `NodeEditorPanel` 内 | 无上游对应 DOM；需在 ADR 指定映射到 `NodeFrame` 壳层 + 定义 `.otv-node-*` 内部类，或明确作为插件扩展；当前卡片与 Dock 均偏离 token 类体系 |
| **Output（插件独有）** | 无对应 | `ContentNodeSurface.tsx:432-438` 通用分支只渲染 prompt 文本；编辑在 `ContentNodeEditor.tsx:119-205` 的简单表单（Tailwind 输入框）+ 打开编辑器按钮 | 无上游对应；Dock 内是 Tailwind 表单，卡片表面无专用视觉 |
| **Script** | `ScriptNode.tsx:98-318` 独立节点：`wide={!showEmptyTry}`、`mediaFrameless={showEmptyTry}`、`widthOverride={showEmptyTry?292:undefined}`；空态 3 try 项；有 shots 时 `.otv-shot-mini` 列表（`workspace-panels.css:1074-1083`）；文本编辑 `.otv-node-clean-textarea`；实体 chips；footer「添加分镜/提取角色」 | 插件无 `script` kind；`NodeLibrary.tsx:191` 创建项「分镜脚本」以 `kind: "prompt"` + `nameOverride` 创建，落到 Prompt 节点视觉 | 上游 `script` 节点视觉/功能（分镜列表、添加分镜、提取角色）当前缺失；需 ADR 决定是否新增 `script` kind 或明确不覆盖 |

### 5.1 空态组件与文案

- 上游各节点空态虽然共享 `.otv-media-empty.otv-media-empty-rich` 结构，但每个节点自定义 glyph + try 列表（`TextNode.tsx:65-135`、`ImageNode.tsx:143-174`、`VideoNode.tsx:344-376`、`AudioNode.tsx:301-353`、`ScriptNode.tsx:142-206`），且 **image/video/audio 空态没有描述段**，只有 glyph + try 列表；`AudioNode` 额外显示 `.otv-media-empty-prompt`（`workspace-panels.css` 中相关规则未移植到插件）。
- 插件统一用 `RichEmpty` / `ModeEmpty`（`ContentNodeSurface.tsx:111-233`），结构为「glyph + 描述段 `.otv-empty-stage-desc` + try 列表」；`TRY_KEYS` 来自 `node.empty.try.*`（`:68-73`，每条仅纯文本，无模式图标/`data-active`），`ModeEmpty` 用于 audio/video（`data-active` 有、图标有），image 走 `RichEmpty`（无 `data-active`、无模式切换语义）。
- 插件空态 glyph 使用 lucide class 名 + inline `clamp(28px,18cqmin,50px)` 尺寸（`:129-132,189-190`），上游用 `open-design-ui` 图标组件固定尺寸（如 `RiAlignLeft size={44}`、`RiImageLine size={50}`）。
- 插件 `emptyText`（`:268`）：prompt 用 `node.prompt.doubleClickToEdit`，其余用节点 descriptionKey；上游 placeholder/try 文案不同。

---

## 6. CSS 合同与类名缺口（节点范围）

对上游节点相关 CSS（`workspace-panels.css:537-1083`、`canvas-enhancements.css:17-470`、`recoverable-media.css`、`Stage3DNode.css`）与插件 `src/node/*.css` 对比：

| 上游类/规则 | 上游位置 | 插件状态 |
| --- | --- | --- |
| `.otv-node { width:380px }` / `.otv-node.wide` | `workspace-panels.css:538-548` | **缺失**（`opentv-node.css:8-13` 无 width/无 wide） |
| `.react-flow__renderer:has(> .otv-node-actions[data-hovered="true"]) > ...` | `workspace-panels.css:632-635` | 缺失；工具条也未输出 `data-hovered` |
| `.otv-port-dot` / `.otv-port-ch-text/image/video/audio` 基础色 | `canvas-enhancements.css:8-51` | 缺失；插件只有 hover 通道规则 `opentv-node.css:216-238` |
| `.otv-node .otv-handle-port.compatible/incompatible/otv-handle-pending` | `canvas-enhancements.css:126-187` | 仅 `.incompatible` 残留 `opentv-node.css:813-815`（从不加类）；无 compatible/pending |
| `[data-magnetic="true"]` 磁吸 / `translate: var(--otv-mag-x/y)` | `canvas-enhancements.css:206-236` | 缺失 |
| `.otv-node[data-connect-target="true"]` 倾斜/流光 | `canvas-enhancements.css:300-362` | 缺失 |
| `.otv-node.stale` / `.otv-node.preflight-error` | `canvas-enhancements.css:364-386` | 缺失 |
| `.otv-node-takes` / `.otv-shot-mini` / `.otv-audio-dialogue` / `.otv-media-empty-prompt` | `workspace-panels.css:642-647,966-974,1074-1083` | 缺失（无对应节点功能） |
| `.otv-node-output-note` 文本块样式 | `workspace-panels.css:838-847` | 插件 `opentv-node.css:352-358` 改写为 inline-flex 小标签，语义不同 |
| `.otv-original-preview` / `.otv-asset-recovery` | `recoverable-media.css:1-38` | 缺失；插件自定义 `.otv-recoverable-media`（`opentv-node.css:871-903`） |
| `.otv-stage3d-*` | `Stage3DNode.css`（整个文件） | 与上游字节一致（`stage3d-node.css` SHA-256 相同）；问题在 TSX 里的 frameless/嵌套 |
| `.otv-empty-icon-badge*` / `.otv-empty-title` / `.otv-empty-header` / `.otv-script-empty-header` | `workspace-panels.css`（上游） | 缺失；插件自建 `otv-empty-stage-*` 等类 |

另：插件 `opentv-node.css` 还有节点相关自加/自改规则：`.otv-node-eyebrow-meta` 胶囊（`:304-329`）、`.otv-node-eyebrow-icon-btn`（`:331-350`）、`.otv-node-prompt-empty`（`:906-927`）、`.otv-editor-preview-media`（`:952-961`）、`.otv-flow-wrap.is-box-selecting` 性能规则（`:981-996`）、`.otv-recoverable-media`（`:871-903`）、`.otv-port-ch-*` 仅 hover（`:216-238`）等。重构时应区分「上游类恢复」与「插件扩展类保留（需登记 ADR）」。

### 6.1 图标与 Tailwind 混写量化

- 核心节点 TSX（`ContentNodeCard/ContentNodeHeader/ContentNodeHandle/ContentNodeSurface/ContentAssetNodeSurface/ContentAssetNodeEditor`）共 `icon-[lucide--*]` 匹配 48 处；`src/node/*.tsx` 共 323 处 `className` 字面量（含大量 Tailwind）。
- 典型 Tailwind/内联样式替代上游 token 类的点：
  - `ContentNodeSurface.tsx:43-51`（`surfaceTextStyle`/`captionTextStyle` 用 `cqw` 内联 clamp）；`:276-277,329,404-408,433-434`；
  - `ContentNodeCard.tsx:436-438,447-456`（Director body 用 Tailwind/inline）；
  - `ContentAssetNodeSurface.tsx:19-80`、`ContentAssetNodeEditor.tsx:56-129`（几乎全 Tailwind）；
  - `ContentVideoPreview.tsx:55-102`（`group/video`、`text-white/85`、slider 覆写 Tailwind 任意选择器）；
  - `ContentNodeHandle.tsx:66-72`（端口圆点用 Tailwind 而非 `.otv-handle-port` 样式）。
- 上游节点统一使用 `open-design-ui/icons`（Remix 图标），如 `NodeActions.tsx:2-8`、`ImageNode.tsx:2-9`、`AudioNode.tsx:2-12`、`EditorNode.tsx:6-14`。下一轮若继续用 lucide，需要建立逐图标映射表并在 ADR 明确「图标语言差异」为可接受适配。

---

## 7. 问题清单（按优先级，供下一轮实施排期）

### P0（视觉/功能明确缺陷，建议最先修）

1. **Stage3D / Audio 的 frameless 归类错误导致卡片内边距丢失**
   - 证据：`ContentNodeCard.tsx:517-524`（`MEDIA_FRAMELESS_KINDS` 含 `stage3d`、`audio-generator`），`:542-543`；上游 `Stage3DNode.tsx:280`（framed wide widthOverride 380）、`AudioNode.tsx:282-292`（仅空态 frameless，播放器 400 宽 framed）；`.otv-stage3d-wrap` 在 `stage3d-node.css` 无 padding（0 命中），Stage3D 内容直接贴 `.otv-node-surface` 边缘；音频播放器靠 `ContentNodeSurface.tsx:337` 的 `p-3` 补偿而非 surface padding。
2. **端口通道映射错误**
   - 证据：`ContentNodeHandle.tsx:14-19` 把 `stage3d`、`director` 输出都归到 `video`；而 `definitions.ts:162`（stage3d 输出 image）、`:188`（director 输出 prompt）与上游 `NodeFrame.tsx:621` 按实际 port channel 生成类名。表现：端口 hover 颜色与通道语义错误。
3. **端口基础视觉被 Tailwind 覆盖，且缺兼容/磁吸/点击**
   - 证据：`ContentNodeHandle.tsx:56-76`（`!bg-transparent !border-0 !h-10 !w-10` + 内圈 `size-6`），vs 上游 `NodeFrame.tsx:421-447` 26px `.otv-handle-port` 本体；插件 CSS 无 `.otv-port-ch-*` 基础色；无 `compatible/incompatible` 计算与 `otv-handle-pending`；无磁吸（`NodeFrame.tsx:237-274`）；无点击端口打开 QuickConnectMenu（`:315-337`）；连接中仍显示端口（上游 `canvas-enhancements.css:285-298` 隐藏）。
4. **Prompt 节点卡不能内联编辑且空态动作不对齐**
   - 证据：`ContentNodeSurface.tsx:272-318` 非空只读 `<p>`，上游 `TextNode.tsx:136-160` 直接 `<textarea class="otv-node-clean-textarea" rows={5}>`；插件空态 `RichEmpty` 两条文本建议 vs 上游 4 条可执行 try（自己编写/文生视频/图片反推/文字生音乐，`TextNode.tsx:65-135`）；`otv-node-output-note` 被误用（`ContentNodeSurface.tsx:281-286` vs `workspace-panels.css:838-847`）。
5. **节点错误展示与恢复能力缺失**
   - 证据：上游 `NodeFrame.tsx:477-598` 完整 `.otv-node-error-strip`（摘要 + 编辑被拒输入 + 充值/升级/登录/配置密钥）；插件只有媒体右上角小错误条（`ContentNodeSurface.tsx:418-427`），非媒体节点无错误带；恢复仅图片/编辑器/音频的简单重试覆盖层（自定义 `.otv-recoverable-media`，`opentv-node.css:871-903`），无上游 `RecoverableMedia`（`.otv-original-preview`/`.otv-asset-recovery`）的超时/原文件恢复。
6. **Editor 预览视频不可播放 + 空态动作重复/模板语义不一致**
   - 证据：`ContentNodeCard.tsx:265-285` 渲染 `<video muted playsInline preload="metadata">`，但 `opentv-node.css:952-961` `.otv-editor-preview-media{pointer-events:none}` 且无控制条/点击播放；上游 `EditorNode.tsx:318-394` 可播放 + `VideoTransportHud` + `handleStitch`。插件 `.otv-video-hud` 在空态也始终渲染（`:391-422`），与 `.otv-editor-card-actions`（`:361-389`）重复；模板按钮（`:323-360`）只发事件，未像上游 `EditorNode.tsx:228-288` 写入 timeline 模板；无 `hasRenderableClips` 快速合成条件。
7. **空态尺寸未生效 & 宽度体系与上游不一致**
   - 证据：`geometry.ts:27-32,59-62` `EMPTY_NODE_SIZES/getContentNodeEmptySize` 无调用方，`graph-flow-adapters.ts:85` 始终 `getContentNodeSize`；空 prompt/audio 未采用上游 292 宽（`TextNode.tsx:62`、`AudioNode.tsx:290`）；`.otv-node` 无 `width:380px`/`.otv-node.wide`（`opentv-node.css:8-13` vs `workspace-panels.css:538-548`）；媒体节点宽度不随素材自然比例变化（上游 `ImageNode.tsx:64-71`、`VideoNode.tsx:178-184` 用 `resolveMediaStageLayout`）。

### P1（对齐差距，影响「同等完成度」验收）

8. **缺节点状态：stale / preflight-error / connect-target**
   - 上游 `NodeFrame.tsx:163,342-354,377-395`、`canvas-enhancements.css:300-386`；插件根类只有 `selected/running/queued/error`，CSS 无 `.stale`/`.preflight-error`/`[data-connect-target]`。
9. **工具条缺 A/B 分支与动态定位/无障碍语义**
   - 上游 `NodeActions.tsx:28-56,59-73,75-92`；插件 `ContentNodeCard.tsx:515-516,691-777` 缺 A/B 分支、固定 offset 44、无 `data-hovered`/`role="group"`/`aria-label`/stopPropagation。
10. **eyebrow 元信息与图标状态不全**
    - 缺 `#n` 错误序号、A/B 分支前缀、stale pill、uploading spinner、视频时长/音频声线/编辑器规格 eyebrow；插件状态 meta 胶囊样式自定（`opentv-node.css:304-329` vs `workspace-panels.css:601-610`）。
11. **空态 try 列表未按节点类型对齐**
    - 插件 `ContentNodeSurface.tsx:68-80,111-233` 通用 `TryKeys`/`ModeEmpty`，image 无模式 `data-active`、空态多描述段；上游各节点自定义 try 项/图标（见 §5.1）。
12. **缺少 Script 独立节点视觉**
    - 上游 `ScriptNode.tsx:98-318`（`otv-shot-mini` 列表、3 空态 try、添加分镜/提取角色）；插件创建菜单把 script 映射到 prompt（`NodeLibrary.tsx:191`），无分镜脚本卡。
13. **节点 CSS 规则缺口**
    - 列表见 §6：`.otv-node.wide`、`data-hovered` precedence、`otv-port-ch-*` 基础色、`compatible/incompatible/pending`、磁吸、connect-target、stale/preflight、`.otv-node-takes`/`.otv-shot-mini`/`.otv-audio-dialogue`/`.otv-media-empty-prompt`、`.otv-original-preview`/`.otv-asset-recovery`。
14. **插件独有节点（asset/output）未按统一节点壳与 token 类整理**
    - `ContentAssetNodeSurface.tsx:13-83`、`ContentAssetNodeEditor.tsx:55-131`、`ContentNodeEditor.tsx:152-205` 均为 Tailwind 自建；需在 ADR 明确映射或扩展类规范。

### P2（工程/一致性）

15. **节点 TSX 大量 Tailwind/inline style 混写**：核心节点 TSX 48 处 lucide 图标匹配、323 处 className 字面量；`ContentNodeSurface.tsx:43-51` 内联 `cqw` 字体、`ContentNodeCard.tsx:436-438,447-456`、`ContentVideoPreview.tsx:55-102`、`ContentNodeHandle.tsx:66-72`。
16. **React Flow 节点设置差异**：插件 `ContentNodeCard.tsx:684-690` 启用 `NodeResizer`（上游无 resize），`graph-flow-adapters.ts:128` `draggable: !node.locked` 为插件锁定扩展；如保留需登记 ADR 并保证 resize 后与 `onUpdate` 的 aspectRatio 逻辑一致。
17. **`ContentNodeCard` 仍接收未使用的 `dragging`（`:526`）**；`areContentNodeCardPropsEqual`（`:100-107`）只比较 `data/selected/dragging`，需在新结构下确保性能边界（见 §8 测试）。

---

## 8. 下一轮节点样式对齐实施建议（面向开发者）

### 8.1 目标结构映射（建议）

1. **外壳统一**：所有节点统一走 `ContentNodeCard` 的 `NodeFrame` 等价壳：根类状态、浮头、工具条、端口、surface、错误带、状态 overlay 按上游 `NodeFrame.tsx` 顺序组装；`MediaFrameless` 改为**按类型 + 数据状态**判定（不要 kind 集合一刀切）：
   - image/video：恒 frameless；
   - editor：恒 frameless；
   - audio：仅 `!assetUrl`（空态）frameless，有音频时 framed 宽度 400（空态 292）；
   - prompt：仅空态 frameless（空 292 / 非空 380）；
   - director：framed + wide（440）；
   - stage3d：framed + wide（380）；
   - asset/output：按插件扩展定义，默认 framed。
2. **按上游节点组件重写各 Body**：
   - Prompt → `TextNode`：非空内联 `<textarea class="otv-node-clean-textarea" rows={5}>`；空态 4 条 try（自己编写进入编辑、文生视频、图片反推、文字生音乐）；可选输出 `.otv-node-output-note` 文本块。
   - Image → `ImageNode`：`resolveMediaStageLayout` 计算宽高比/宽度（至少与插件 `geometry.ts` 的比例表打通），`.otv-media-stage` + `aspectRatio`；空态 2 条模式 try（图生图/高清放大，`data-active`）；保留插件 `ImageEditWorkspace` 作为工具栏扩展。
   - Video → `VideoNode`：`VideoTransportHud` 同结构（播放/时间/Slider/总时长/静音），`.otv-media-stage.otv-video-stage` + aspectRatio；空态 3 条模式 try（首尾帧/首帧/参考图，`data-active`）。
   - Audio → `AudioNode`：保留/重写 `ContentAudioPlayer` 使用同 DOM（`.otv-audio-player`/`.otv-audio-wave-*`/`.otv-audio-scrubber` 可改用上游 `Slider` 或保持 range 但样式与 structure 对齐），空态 3 条模式 + 「音频生视频」，补 `.otv-media-empty-prompt`；`durationHint` 传入。
   - Director → `DirectorNode`：framed wide、textarea、`.otv-muted` checkbox 行、inputs strip、实体 chips（若数据可得）、footer 按钮 loading 态。
   - Editor → `EditorNode`：可播放视频（移除 `pointer-events:none` 限制或恢复 click/HUD 播放）、`VideoTransportHud`；模板按钮先应用 timeline 模板再打开工作台（或映射为插件 `runEditorAction` 的等价语义并写清）；空态只保留 `.otv-editor-empty` + `.otv-editor-card-actions`，条件渲染快速合成；去掉重复 HUD。
   - Stage3D → `Stage3DNode`：保持现有字节一致的 `stage3d-node.css` 结构，但外壳 framed + wide 380、`.otv-stage3d-wrap` 位于 `NodeFrame` 外层（或等价 DOM），恢复 surface padding。
3. **工具条**：按 `NodeActions` 顺序输出（预览 → 运行 → A/B 分支（若插件有等价领域能力，否则 ADR 排除并说明）→ 复制 → 删除）；`data-hovered`、动态 offset/shift（至少避免贴顶/贴边）、`role="group"`、`aria-label`、stopPropagation；插件扩展按钮（图片编辑/锁定）在 ADR 明确位置与顺序；运行按钮接入 `runDisabledReason`/queued 文案/运行中 spinner（与 Dock/底栏一致）。
4. **端口**：恢复上游 26px `.otv-handle-port` 视觉（去掉 Tailwind 覆盖或仅在命中区保留透明热区），按 `definitions` 的端口 `dataType` 推导 channel（修复 stage3d/director/asset）；补 `.otv-port-ch-*` 基础色、`compatible/incompatible/otv-handle-pending`、磁吸（mousemove 设置 `--otv-mag-x/y` + `data-magnetic`）、点击端口快速连接、连接中隐藏全部 handle/tooltip（`[data-connecting]`）。
5. **错误/恢复**：补节点级 `.otv-node-error-strip`（surface 下方，简洁摘要 + 插件可用动作：重试/打开设置；无充值/登录能力则按 ADR 排除 CTA）；媒体恢复类对齐 `.otv-original-preview`/`.otv-asset-recovery`，或在 ADR 说明插件仅保留 retry 覆盖层并改名避免与上游类混淆。
6. **CSS 整理**：把 `opentv-node.css` 补齐到上游节点规则全集（§6 列表），删除节点 TSX 中与 `.otv-*` 冲突的 Tailwind 布局类；保留插件扩展类并加注释/ADR；`stage3d-node.css` 保持与上游一致。

### 8.2 需更新的测试

现有节点测试已断言部分旧/中间结构，下一轮必须同步调整并补盲区：

- `test/content-node-card-bodies.dom.test.tsx`（7 条）：断言 `otv-editor-empty`/`otv-editor-tpl-pill`/`otv-editor-card-actions`/`otv-editor-hud-group`/`otv-stage3d-*`/`otv-recoverable-media`/frameless 组合；结构重写后需改为上游 DOM 并补：prompt 内联编辑、image/video/audio 空态 try 列表、editor 视频可播放/按钮语义。
- `test/content-node-card-performance.test.tsx`（4 条）：保持「选择态变化不重渲染 surface」「未选节点不挂 NodeToolbar」「锁定删除按钮禁用/aria-label/不触发」；工具条 DOM 变更后需保持 mock 与断言稳定。
- `test/content-node-handle.test.tsx`（2 条）：当前只断言 channel 映射（`stage3d`→`video` 等旧映射）与 `otv-handle-*` class；需更新为按 `definitions` port channel 的映射，并补 compatible/incompatible/pending/点击测试。
- `test/content-node-surface.test.tsx`（15 条）：空态/媒体/错误/播放器测试较多，需按新 DOM/类名更新，并补 image/video/audio 空态模式 `data-active`、prompt 内联编辑、完整错误带。
- `test/node-library.test.tsx`（3 条）、`test/style-contract.test.ts`（5 条）：`style-contract` 强制 `.otv-node`、`.otv-node-surface`、`.otv-node-eyebrow`、`.otv-node-actions`、`.otv-media-stage` 等类存在；新增上游类后需保持无硬编码颜色/括号平衡/宿主 layer-order 断言。
- 需补的新测试：各类型节点 `MEDIA_FRAMELESS_KINDS` 期望（stage3d/audio 修正）、`.otv-node` 宽度/wide、端口通道（stage3d/director/asset）、A/B 分支或 ADR 排除、空态 292 宽度、错误带位置与动作、编辑器模板写时间线语义。

### 8.3 风险与决策点

- **上游 `NodeFrame` 依赖 `RecoverableMedia` 的宿主文件恢复 API**：插件若无等价 api（asset 存在性/校验/恢复），需在 ADR 明确降级为客户端重试并保留类名兼容或记录差异。
- **上游节点宽度由 `resolveMediaStageLayout` + 素材自然尺寸动态推导**；插件目前是固定比例表 + 可选 `NodeResizer`。若改为上游动态宽度，需同步 `geometry.ts`/layout/alignment guides/测试，并决定是否保留 resize 能力。
- **Script 节点**：新增 kind 涉及项目 schema/迁移/工具/definitions；若本轮不做，需在 ADR 列出排除项（创建菜单中的「分镜脚本」继续映射为 prompt 节点并记录）。
- **图标体系**：lucide ↔ open-design-ui Remix 图标映射需要逐项确认（例如 `RiAlignLeft` 对应 `file-text`/`align-left`，`RiFilmLine` 等）。
- **Dock 关联**：Prompt 节点卡内联编辑后，双击聚焦 Dock（`ContentNodeCard.tsx:784-789`）与 `onRequestPromptFocus` 行为需与上游 TextNode 的「自己编写内容」进入编辑态语义协调；Editor 模板按钮语义变更会影响 `ContentCreationPanel.tsx:418-480` 的 `runEditorAction` 与测试。
- **性能**：节点根/子组件结构变化会影响 `test/content-node-card-performance.test.tsx:127-139` 的 surface 稳定边界；memo 分区需按 `ContentNodeSurface` / 工具条 / 浮头拆开，避免选中态变化触发整个 surface 重渲染。
