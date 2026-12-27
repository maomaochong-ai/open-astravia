# 0033 画布闪屏与残留任务错误、模板参考素材兼容、所有大模型节点的停止生成

- 状态：已接受
- 日期：2026-12-26
- 相关：0005 视频节点对齐、0024 画布剩余差距闭环、0025 画布性能、0028 模板新开画布与画布流畅度、0030 画布交互修复

## 背景

用户反馈三个问题：

1. 在 47 节点、250 余条连线的大模板画布上滚轮缩放、以及清空/替换画布时，整个界面会闪屏，宿主侧栏与样式时有时无；同时右下角出现 `Plugin: content-creation@0.1.75 (内容创作) Error: job not found: …` 通知。
2. 从模板库导入工作流后，视频节点提示「现有参考素材与当前模型不兼容，请移除素材或切换模型」，但用户自己的视频模型可以正常生成。
3. 凡是用到大模型的节点，生成中只剩发送/运行按钮，没有停止生成按钮。

定位结果：

- `job not found:` 来自 `project/commands.ts` 的 `findJob()`。节点的异步进度、完成、失败与取消回调在画布被清空/替换（任务随项目一起消失）后继续派发 `job.*` 命令；过期判定 `isStaleContentCommandError` 只覆盖 `node not found:`，面板把这类迟到回调当成保存/生成失败上报到宿主。
- 画布首帧到工作台切换时，画布仍以 `will-change: transform` 的常驻大图层留在同一合成树里，整层随每次滚轮缩放重新光栅化；47 节点 + 14 条连线的宿主演进采样显示单次滚轮 tick 主线程耗时 0.4–1 秒，期间宿主玻璃层与活动栏出现部分帧。工作台以 `z-50` 覆盖画布时旧画布图层也可能在重绘空窗透过覆盖层；`SemanticEdge` 还对所有无标签连线常驻渲染绝对定位的标签胶囊与删除按钮（模板中数百个）。
- 模板图里的视频节点由十余个图片节点通过连线接入（例如《长安无名状》单个视频节点接入 11–14 张参考图）。实测节点数据发现所有连线的 `role` 都是 `firstFrame`：`serialize-project.ts` 把视频节点 `image` 端口上的无角色连线一律按 `firstFrame` 持久化，重新加载（`hydrate-project.ts`）后每条图片连线都成为固定 `firstFrame` 引用；模式定义里只有单张首帧模式接受 `firstFrame`（`maxItems: 1`），14 张图触发 `too-many-inputs`，面板显示「现有参考素材与当前模型不兼容」。另外即使图片已是 `referenceImages`，本地 `HostMediaProvider` 在宿主未声明 `modeCapabilities` 时使用的默认 `reference-to-video` 模式也把 `referenceImages` 硬编码为最多 8 张，同样会触发 `too-many-inputs`。宿主视频协议本身会把接入的所有参考转发给服务端，本地 8 张上限没有依据。
- 生成器由任务系统管理，已有 `cancelJob` 能力但只接在底栏任务队列弹层；导演与脚本节点通过 `ctx.ai.complete` 调用宿主模型，该接口没有取消信号，界面运行中只显示禁用的加载按钮。

## 决策

1. **任务过期命令统一静默**
   - `isStaleContentCommandError` 同时识别 `job not found:` 与 `node not found:`。
   - `ContentGenerationService` 的 `job.attach / job.update / job.fail / job.succeed / job.cancel` 与 `cancelJob` 遇到过期任务时不再抛错：进度/附着回调吞掉过期错误；完成时项目里已没有该任务则释放生成产物并返回当前项目；失败注册遇到过期同样静默；`cancelJob` 对已不存在的任务按幂等成功返回。
   - 面板的 `runNode`、`runImageEdit`、`runAllNodes`、`runScopedNodes`、`cancelJob` 捕获到过期错误直接返回，不再弹出错误通知。
2. **画布合成与重绘预算**
   - 移除 `.react-flow__viewport` 的强制 `will-change: transform`，让 React Flow 内联 transform 由 Chromium 自行合成，不再把整张大画布固定为一个常驻重光栅图层；保留节点 `contain: layout style`。
   - `SemanticEdge` 只在有语义标签、悬停或选中时挂载 `EdgeLabelRenderer` 的标签胶囊与删除按钮，空闲无标签连线只保留路径本身，避免模板图里数百个绝对定位图层参与每次缩放的重绘。
   - 画布被工作台/创作工作台覆盖时（`covered`）以 `visibility: hidden` + `aria-hidden` 留在挂载树中但不参与绘制，保留选择与视口状态，同时避免旧画布图层穿透覆盖层或与宿主抢光栅预算。
   - 移除缩放按钮条的 `backdrop-filter`，改为不透明 `--popover` 背景。
3. **视频连线图片角色与宿主默认参考容量**
   - `serialize-project.ts` 不再把视频节点 `image` 端口上的图片连线一律存为 `firstFrame`：新增 `project/media-roles.ts` 的 `defaultVideoImageRole`，只接入一张图片时仍为首帧，接入多张图片时统一存为 `referenceImages`，使多图连线解析到 `reference-to-video`。
   - `hydrate-project.ts` 在加载时用 `normalizeVideoMediaInputRoles` 修复旧文档：视频节点的媒体输入里若出现多条 `firstFrame`，全部改写为 `referenceImages`，让已经保存的模板画布重新可用；这条归一化对绑定与连线同时生效。
   - 生成器参数栏的视频「生成方式」摘要改用引用解析后的实际模式（`resolvedModeId`），节点没有保存 `modeId` 时多张参考图会显示「全能参考」而不是回退成「文本生成」。
   - `HostMediaProvider` 在宿主未声明 `modeCapabilities` 时生成的 `reference-to-video` 默认模式把图片/视频/音频参考槽位上限提高到 999，不再以 8 张图片人为拒绝模板连线；真实模型限制由服务端协议返回并呈现。声明了 `modeCapabilities` 的宿主仍按声明校验。
4. **生成中停止按钮与可取消的 LLM 调用**
   - `onCancelJob` 与 `onCancelNodeAction` 从面板经 `GraphWorkspace`、节点适配器传到节点卡片、参数 Dock 与生成器/提示词编辑器。
   - 生成器 Dock 在运行中显示「停止生成」按钮（`dock-stop-generating`），调用 `cancelJob(activeJobId)`；生成器卡片快捷工具栏、脚本卡片与导演卡片在运行中把运行按钮替换为停止按钮。
   - 新增 `shared/ai-request.ts` 的 `completeContentText`：请求带 `AbortSignal` 且宿主提供 `stream` 时走 `ctx.ai.stream(request, { signal })`，否则仍走 `complete`。`RemakeAdaptationService`、`ContentEntityExtractionService` 与 `runtime.completeRemakeText` 接受可选 `signal`；面板为导演/脚本运行保存 `AbortController`，停止按钮触发 `abort()`，取消被识别为正常结束：节点回到 `idle`、不写错误、不弹失败通知。
   - 新增文案键 `action.stopGenerating`（停止生成 / Stop generating）。

## 备选方案

- **保留 `will-change` 并仅提示用户避免大模板**：不解决主线程每 tick 0.4–1 秒的重光栅化和覆盖层穿透，也不符合参考实现不强制提升视口图层的做法，放弃。
- **在模板导入时裁剪超出 8 张的参考图**：模板的 `{{Mixed N}}` 提示词依赖全部参考图，裁剪会改变生成结果；参考实现允许全部接入，改为放开本地默认上限。
- **只在面板里把冲突的 `firstFrame` 临时改判为参考图**：只能掩盖显示问题，持久化数据、生成意图与生成服务仍看到多条 `firstFrame`；改为在序列化写入与加载归一化两处修正数据本身。
- **停止生成只隐藏按钮或仅置按钮为禁用**：不能终止宿主模型调用/任务，仍消耗额度，不符合“停止生成”语义；改为真实取消任务与中止 LLM 请求。
- **导出画布时用 `display: none` 隐藏**：会丢失 React Flow 尺寸测量（重新显示后节点测量为 0），`visibility: hidden` 在不参与绘制的同时保留布局与测量。

## 验证

- `test/dispatch-errors.test.ts`：覆盖 `job not found:` 过期判定。
- `test/generation-service.test.ts`：新增「项目被替换后迟到的进度与完成不再抛错，产物被释放」与「取消不存在的任务为幂等成功」两条（共 21 条通过）。
- `test/host-media-provider.test.ts`：新增「默认 reference-to-video 接受 14 张模板参考图」回归（共 12 条通过）。
- `test/project-migration.test.ts`：新增「多条无角色视频图片连线存为参考图并解析到 reference-to-video」「单张仍为首帧」「旧文档多条 firstFrame 加载时修复为参考图」三条（共 9 条通过）；连同 `workspace / template-catalog / reference-candidates / keyframe-sources / material-assets / commands / agent-service` 共 8 个文件 71 条通过。
- `test/content-generation-controls-performance.test.tsx`：新增「无保存模式时按引用解析结果显示全能参考」回归（共 13 条通过）。
- 开发壳实测：修复前该模板画布的视频节点候选为 14 条 `firstFrame`，面板显示不兼容；修复并重新构建插件后加载同一份旧画布，视频节点 14 条连线角色均为 `referenceImages`、关键帧列表为空、Dock 无 `text-destructive` 提示，底栏显示「全能参考 · 16:9 · 720p · 5 秒」且生成按钮可用。
- `test/content-generation-controls-performance.test.tsx`：新增生成中显示停止按钮并调用 `onCancelJob(jobId)`、无任务时不显示两条（共 12 条通过）。
- `test/remake-adaptation.test.ts`：新增带 signal 请求走 `stream` 并可中止（共 6 条通过）。
- `test/graph-workspace-interactions.test.tsx`（41 条）、`test/style-contract.test.ts`（15 条）、`test/graph-flow-adapters.test.ts`（10 条）、`test/node-param-dock.dom.test.tsx`（12 条）、`test/content-node-card-bodies.dom.test.tsx`（26 条）通过。
- `bunx tsc --noEmit -p packages/plugins/presets/content-creation/tsconfig.json` 通过。
- 未运行真实桌面 UI 验证：开发壳运行期间并行会话的 Vite HMR 频繁整页重载，无法稳定复现并录制屏幕；结论基于主线程 CPU 采样（单次滚轮缩放 0.4–1 秒原生耗时）、DOM 变更记录与上述自动化测试。
