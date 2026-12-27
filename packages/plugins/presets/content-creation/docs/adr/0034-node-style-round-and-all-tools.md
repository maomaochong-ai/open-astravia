# 0034 节点样式审查修复、文本节点端口与画布全部功能对齐

- 状态：已接受
- 日期：2026-12-26
- 相关：0003 提示词节点对齐、0011 节点 CSS 合同、0018 节点空态、0026 小地图避让、0033 画布闪屏与残留任务

## 背景

用户对画布节点做了一轮视觉与功能审查，报告九类问题：

1. 生成中节点的流光遮罩四个角是直角，没有跟随节点圆角裁切。
2. 小地图没有稳定停在画布右下角；选中节点参数 Dock 随拖动移动时，小地图跟着抬升/回弹。
3. 通过 Ark（Volcengine）生成的图片右下角带有服务端写入的「AI生成」水印。
4. 节点内（文本、脚本、导演）的输入框显示拖动抓手光标，而不是文本光标，也无法正常选中文本。
5. 画布顶栏导出成片按钮使用实心填充与文字标签，需要改为纯图标按钮。
6. 各节点模型下拉触发器样式不一致：生成节点自绘、导演/提示词优化使用宿主表单样式。
7. 文本节点（`prompt`）没有文本输入端口（无法接收参考实现文本），没有模型选择器；卡片内提示词与输出说明顺序、占位文案与节点底部空的尝试列表与参考实现 TextNode 不一致。
8. 画布侧栏「全部功能」只有三个快捷工具加整张节点网格，与节点网格重复，且缺少参考实现的「剪辑与视频增强 / 3D 建模与虚拟片场 / AI 导演与一键成片」工作流工具与搜索。
9. 需要按 code-review 对全部节点样式改动做一次 Standards 与 Spec 双轴审查并修复硬性问题。

定位事实：

- `.cc-node-generation-overlay` 使用 `backdrop-blur` 且未携带圆角：`backdrop-filter` 会提升独立合成层，外层 `.cc-node-surface` 的 `overflow: hidden` 圆角无法可靠裁切这层矩形，四角露出直角。
- React Flow 给所有可拖动 `.react-flow__node` 设置 `cursor: grab` 与 `user-select: none`，而节点内的 `textarea` / `input` / `contenteditable` 没有显式恢复 `cursor: text` 与 `user-select: text`。
- 小地图的避让逻辑（`minimap-placement.ts`）在每次拖动帧重新计算内联 `inset`，Dock 随节点移动时小地图在「提升位置」与「默认位置」之间跳动。
- 文本节点定义只有 `media` 输入端口，`resolveContentConnection` 判断文本输出与 `media` 不兼容；序列化也不保存 `promptSources` 与 `modelKey`（prompt 节点 schema 为严格对象，没有这两个可选字段）。
- 空态富卡片 `.cc-node .cc-media-empty.cc-media-empty-rich` 设为 `height: auto`，在节点高于内容时停在顶部，`space-between` 的尝试列表落在中间而非节点底部。
- 全部功能抽屉缺少参考实现 AllToolsDrawer 的工具分区与搜索；其中「快捷工具」中的剪辑器/3D导演台/导演节点又与下方节点网格重复。
- 两张 UI 截图与代码审查子代理同时确认导出按钮填充样式、模型选择器分散两套、以及 `canvas-subbar.css` 中两个遗留的重复顶层选择器。

## 决策

1. **流光遮罩圆角裁切**
   - `.cc-node-generation-overlay` 增加 `border-radius: var(--od-radius-step-18)`、`overflow: hidden`，其直接子元素 `border-radius: inherit`；同时继续由 `.cc-node-surface` 的圆角与 `overflow: hidden` 兜底。
2. **小地图固定右下角**
   - `.cc-minimap.react-flow__minimap` 固定 `right: 16px; bottom: 16px; left: auto; top: auto;`。
   - 删除 `src/canvas/minimap-placement.ts`、对应测试以及 `GraphWorkspace` 里按 Dock 位置重算内联 `inset` 的 `useLayoutEffect`：小地图不再随节点拖动或 Dock 移动跳动。
3. **Ark 图片去水印**
   - `openai-compatible-image-provider.ts` 的 `arkImageBody` 添加 `watermark: false`，Ark 文生图与图生图请求不再要求服务端写入「AI生成」水印；非 Ark 的 OpenAI 兼容请求体保持原样，避免严格协议拒收未知字段。
4. **输入框光标**
   - 在 `content-node.css` 中为 `.react-flow__node .cc-node` 与 `.cc-param-dock` 下的文本类 `input`、`textarea`、`[contenteditable="true"]` 恢复 `cursor: text; user-select: text;`。
5. **导出成片纯图标按钮**
   - `CanvasSubBar` 导出按钮改用 `.cc-subbar-icon-btn` 并移除文字 `<span>`；`canvas-subbar.css` 去掉 CTA 填充背景，仅保留图标按钮的 hover 语义。
6. **统一节点模型选择器样式**
   - `CONTENT_GENERATION_TRIGGER_CLASS` 改为与宿主 `SELECT_TRIGGER_CLASS` 同形的低调触发器（`bg-muted`、`hover:bg-accent`、`h-7`、`rounded-lg`）。
   - 新增 `src/node/NodeModelPicker.tsx` 包装宿主 `ModelPicker`（`variant="field"` + 同一触发器类 + `z-[110]` 菜单层），用于提示词优化、导演 Dock、以及新增的文本/脚本 Dock 页脚；导演 Dock 的比例下拉使用同款 `.cc-dock-select`。
7. **文本节点对齐 TextNode**
   - `prompt` 节点输入端口新增 `prompt`（`dataType: "prompt"`，可接收文本）并保留 `media`（图片/视频/音频）；输出端口标签改为「文本输出」。
   - `document-schema` 的 prompt 节点增加可选 `promptSources`、`modelKey`、`model`；序列化写入 `promptSources` 与模型键，加载时恢复文本来源连线与模型。
   - 文本节点卡片先显示 textarea、再显示优化稿说明，占位文案改为参考实现同款长提示；文本/脚本 Dock 页脚新增模型选择器，文本优化复用该模型。
   - 富空态填满节点：直接位于 `.cc-node-surface` 的富空态改为 `flex: 1 1 auto`，位于 `.cc-media-stage` 内的富空态使用 `height: 100%`，让尝试列表贴住节点底部。
8. **画布「全部功能」对齐 AllToolsDrawer**
   - 新增 `src/canvas/all-tools.ts`：定义四个分区（剪辑与视频增强、3D 建模与虚拟片场、AI 导演与一键成片、工作流模板库）及纯函数 `buildAllToolsPlan`，按项目现状生成 `node.add` / `edge.connect` 命令并返回要打开的工作台。
   - 实现工具：多轨剪辑工作台、高清放大、首尾帧过渡、视频续写、视频快速拼接、3D 导演台、3D 建模工作室（打开建模代码弹窗）、3D 运镜白模重绘、分镜批量生成、短剧一键成片、漫剧一键成片、工作流模板库入口。
   - 全部功能抽屉改为带搜索的工具分区列表；「添加节点」保留节点网格；删除原来的快捷工具与节点网格重复组合。
   - `GraphWorkspace` 接收 `onRunAllTool`，派发计划命令后按目标打开剪辑工作台或 3D 导演台；`onOpenNodeWorkbench` 的增加可选 `sourceNodeId / initialStageData / initialModelCodeOpen`，解决新节点尚未进入面板 props 时打开工作台丢失绑定的问题。
9. **Code-review 修复**
   - 合并 `canvas-subbar.css` 中重复的 `.cc-tab-label` 与 `.cc-subbar-sync-pill` 顶层规则。
   - 音频节点 Dock 页签的 `TTS / BGM / SFX` 标签改走 i18n 键 `node.audio.tag.*`。

## 备选方案

- **给流光层使用 `clip-path: inset(0 round 18px)`**：同样能裁切，但固定数值不随自定义节点圆角 token 变化；圆角 + overflow 更贴合现有 token 体系。
- **小地图被 Dock 遮挡时隐藏或移到左侧**：隐藏会让用户失去导航，移走会改变空间记忆；用户明确要求永远停在右下角，直接固定最简单。
- **只在节点里给输入框加 `nodrag`**：`nodrag` 只阻止 React Flow 拖动，不会改掉继承的 `cursor: grab` 与 `user-select: none`；必须显式设置文本光标。
- **全部功能中继续保留节点网格**：与「添加节点」完全重复，且参考实现 AllToolsDrawer 只列工作流工具与模板；节点网格归入「添加节点」。
- **为参考实现独有模式（lipsync / first-last-frame / upscale / video-extend）扩展宿主媒体协议**：超出本次样式修复范围且破坏公共协议合同；工具按本插件已支持的节点类型与模式创建，保留能力差异说明。

## 一致性核对及保留差异

| 项目 | 修改后 | 一致 |
| --- | --- | --- |
| 生成中遮罩圆角 | 圆角裁切，四角不再露出 | 一致 |
| 小地图位置 | 固定右下角 16px | 一致（参考实现默认右下角固定） |
| Ark 图片水印 | `watermark: false` | 平台协议配置，非参考实现代码 |
| 节点内输入框光标 | 文本光标与可选中 | 一致 |
| 导出成片按钮 | 纯图标无填充 | 按用户要求（参考实现同款幽灵图标按钮） |
| 节点模型选择器 | 统一 muted 触发器 | 一致（统一触发器语言） |
| 文本节点端口/模型/卡片 | 文本+媒体输入、模型页脚、参考实现占位与顺序、空态贴底 | 一致 |
| 全部功能 | 分区工具 + 搜索 + 工作流搭建 | 结构一致；模板库跳转工作室页面而非抽屉内网格 |
| 口型同步 / 3D 建模工作室 | 口型同步未实现；3D 建模工作室打开建模代码弹窗 | 部分一致（宿主媒体协议无 lipsync 模式） |
| 首尾帧 / 视频续写 / 高清放大模式 | 使用现有 `image-to-video` / `video-to-video` / 普通图片节点 | 部分一致（宿主模式枚举不含 first-last-frame / video-extend / upscale） |

## 验证

- `test/canvas-subbar.dom.test.tsx`：导出按钮改为纯图标（无文字、`cc-subbar-icon-btn`）通过（18 条）。
- `test/canvas-rail.dom.test.tsx`：全部功能显示工具分区、点击调用 `onRunAllTool` / `onOpenStudioPage`、搜索过滤，更新后通过。
- `test/all-tools.test.ts`：新增 5 条，覆盖剪辑工作台连线、分镜链、首尾帧角色、短剧链路经真实命令管线应用、3D 导演台绑定（共 5 条通过）。
- `test/node-definitions.test.ts`：文本节点双输入端口与文本/媒体兼容；`test/prompt-sources.test.ts`：文本来源与 `modelKey` 序列化往返（共 11 条通过）。
- `test/content-node-surface.test.tsx`（20）、`test/content-node-card-bodies.dom.test.tsx`（26）、`test/graph-workspace-interactions.test.tsx`（41）、`test/style-contract.test.ts`（15）、`test/canvas-alignment-contract.test.tsx`（8）、`test/workspace.test.ts`（10）、`test/project-migration.test.ts`（9）、`test/prompt-optimization-model-picker.dom.test.tsx`（2）通过。
- `apps/desktop`：`custom-image-provider-manager.test.ts` 15 条通过（Ark 请求体包含 `watermark: false`）。
- `bunx tsc --noEmit -p packages/plugins/presets/content-creation/tsconfig.json` 通过。
- 开发壳实测（重建 `content-creation@0.1.77` staging 后，载入 47 节点《长安无名状》画布）：小地图计算样式 `position: absolute; right: 16px; bottom: 16px`，无内联 `inset`；导出按钮 `cc-subbar-icon-btn cc-subbar-export-btn`、文本为空、背景透明；「全部功能」抽屉列出 12 个工具项与 4 个分区标题，且不再渲染节点网格。该模板画布没有文本节点 textarea，输入框光标与文本节点 Dock 模型页脚由 CSS 规则与单测覆盖，未在实机画布上直接观察。
