# 0035 模板预览与画布视频播放优化、视频 HUD 时长完整显示与 Remake 工作台缺陷修复

- 状态：已接受
- 日期：2026-12-26
- 相关：0028 短剧改编工作台分栏、0032 工作台卡片布局与弹窗、0034 节点样式与全部功能

## 背景

用户在模板库预览面板、画布视频节点与 Remake 工作台中发现五类问题：

1. 模板详情弹窗底部的操作按钮大小与样式不统一：主按钮右侧的「打开原页」链接与「复制链接」图标按钮视觉尺寸不一致。
2. 模板详情预览视频播放卡顿、拖动进度不顺畅。
3. 画布页面内视频节点预览播放卡顿。
4. 画布视频节点播放条的左右起止时长被截断成「0…」，不能完整显示 `0:00 / 0:xx`。
5. Remake 工作台与参考实现再次对标后发现的若干功能与样式缺陷：改编方向「换一批」来回只切换两组；样片素材在用户确认覆盖画布前就被导入，取消后会留下孤儿素材，而重新落地已保存的样片改编又会丢失封面素材；选角卡片的角色描述不能编辑；制作阶段的镜头卡只能看到静帧，不能播放生成的视频，且竖屏视频被 16:10 容器裁切；工作台若干卡片缺少悬停/键盘焦点反馈。

定位事实：

- 模板弹窗的「原页」是 `<a>`，使用 `buttonClasses("secondary", iconSizeStyles.lg)`；插件移植版把 `iconSizeStyles` 简化成了只有 `ig-btn-lg`，缺少图标按钮基类 `ig-icon-btn`，导致链接没有方形宽高而被内容压成小圆点，与旁边的 `IconButton` 尺寸不一致。
- 模板样片由 Vite 打成插件静态资源，经 `astravia-plugin://` 协议提供；该协议此前把 `.mp4` 当 `application/octet-stream` 一次性返回整份文件，既不声明 `Accept-Ranges` 也不响应 `Range`，浏览器无法按字节范围取流与 seek，预览播放因此卡顿。
- 画布 `Slider` 根元素自带 `w-full`（`width: 100%`），在 HUD 的 flex 行中作为基准尺寸占满整行；两侧 `.cc-video-hud-time` 允许收缩（`min-width: 0` + `overflow: hidden`），负空间全部由时间文本吸收，最终显示成省略号。模板弹窗的视频背景模糊层（`filter: blur(28px)`）没有独立合成层，在 Windows/Chromium 上会随视频帧反复重绘。
- 画布中每个靠近视口的视频节点都会挂载 `<video preload="metadata">` 且不再卸载；同时 `.cc-node .cc-node-surface` 对所有节点常驻 `transform-style: preserve-3d`，迫使视频卡片参与 3D 平面合成。大模板打开多个视频节点后，解码器与合成层互相争用，播放时卡顿。
- `RemakeWorkspace` 的 `deriveDirections` 起始索引写成 `(variant * 3) % 6`，而方向表只有 6 项，`variant` 每加 1 只在索引 0 与 3 之间来回，导致「换一批」只有两套方案。
- `RemakeStudioPage.handleStart` 在显示覆盖确认对话框之前就调用 `importSampleWorkflowMedia` 导入素材；确认取消后素材已经写入项目。`applyActiveRecord` 重新应用已保存记录时又没有传入样片素材，导致重新落地后节点缺少封面。
- `RemakeProductionStage` 的镜头预览 `<video>` 没有播放控制，也不响应点击；样片式 `.rmk-stage-shot-preview` 使用 `object-fit: cover`，竖直视频被裁切。

## 决策

1. **模板弹窗操作按钮统一为同一图标按钮规格**：
   - `iconSizeStyles` 的每个档位补回 `ig-icon-btn` 基类（`ig-icon-btn ig-btn-lg`），「原页」链接与复制提示词、复制链接图标按钮共享 36×36 的尺寸、圆角与二级表面样式。
   - 模板弹窗底部操作行中所有图标按钮与主按钮同一高度（`lg` / 36px），不再出现大小或形状差异。

2. **插件静态资源协议支持视频 MIME 与字节范围请求**：
   - 拆分 `apps/desktop/src/main/plugins/plugin-asset-response.ts`：按扩展名返回 `video/mp4`、`video/webm`、`video/quicktime`、`audio/mpeg` 等真实 MIME；读取 `Range` 头返回 `206` + `Content-Range` + `Content-Length` + `Accept-Ranges: bytes` 的流式响应，不可满足的范围返回 `416`，其余请求流式返回整份文件。
   - `plugin-protocol.ts` 的 `astravia-plugin` 处理改为调用该响应函数，并保留 `no-store` 以免开发期缓存旧脚本。

3. **画布与模板播放性能**：
   - 模板弹窗背景模糊层 `transform: translateZ(0)` + `backface-visibility: hidden` 提升为独立合成层，只栅格化一次。
   - 画布 `ContentVideoPreview` 通过 `IntersectionObserver`（`rootMargin: 320px`）在节点远离视口时卸载 `<video>`，回到视口附近再挂载；同一时间只允许一个画布预览播放，开始播放新的预览会暂停其它预览（模块级 `Set` 记录已挂载的视频元素）。
   - `.cc-node-surface` 的 `transform-style: preserve-3d` 只保留在 `[data-connect-target="true"]` 的连接目标倾转动效上，普通视频节点不再常驻 3D 渲染上下文。

4. **视频 HUD 时间完整显示**：
   - `.cc-video-hud-time` 改为 `flex: 0 0 auto`，不再允许收缩。
   - `.cc-video-hud .cc-video-hud-scrubber` 用更高优先级覆盖 `Slider` 的 `w-full`：`flex: 1 1 0; width: 0; min-width: 24px;`，真正只占用剩余空间。

5. **Remake 工作台缺陷修复与样式打磨**：
   - `deriveDirections` 起始索引改为 `variant % DIRECTION_KEYS.length`，「换一批」依次轮换全部 6 个方向关键词。
   - 样片素材导入延迟到覆盖确认（`applyPlan`）之后，取消确认不再写入项目；已保存的样片记录重新落地（工作区与工作台）时按 `sampleId` / 改编标题重新导入同一批素材，恢复封面与参考图。
   - 工作区选角卡片把角色描述从只读文本改为可编辑输入框，修改随计划自动保存。
   - 制作阶段镜头卡新增 `StageShotPreview`：点击画面或中心播放按钮可播放/暂停生成的视频，播放中才显示暂停图标；预览改用 `object-fit: contain`，完整展示竖屏/横屏画面。
   - 样式审查：工作台根容器使用插件字体/文本 token；补全选角卡片、场景/镜头选择 chip、胶片条、工具栏按钮的 hover 与 `focus-visible` 状态；镜头卡播放按钮、舞台卡片间距与字段标签字重对齐现有设计 token。

## 考虑过的方案

- **在模板弹窗里用 `fetch` + Blob 加载视频（参考实现的做法）** —— 本次先在宿主协议层修复 MIME 与 Range：这样所有插件静态视频（不止模板弹窗）都能流式播放与 seek，且内存只按播放窗口占用；弹窗保持直接 `src` 也更简单，测试无需模拟异步 fetch。
- **改用 `controls` 原生控件显示画布视频** —— 否决：会失去现有极简 HUD 风格，且画布视频本来就需要自定义播放条。
- **限制画布同时只渲染一个视频节点** —— 否决：用户需要同时看到多个视频卡片的画面；只卸载远离视口的视频并在播放时暂停其它预览，即可避免解码器争用而不牺牲可见预览。
- **给每个节点视频加 `translateZ(0)` 强制独立层** —— 否决：会为几十个节点常驻大量 GPU 图层；移除不必要的 `preserve-3d` 并卸载离屏视频更省资源。
- **只修 Remake 工作台文案或只做样式** —— 否决：方向轮换、确认前导入素材、镜头不能播放都是实际功能缺陷，必须一并修复并补回归测试。

## 后果

- 模板弹窗底部三个图标操作与主按钮尺寸统一，视觉层级清晰。
- 插件协议提供的 MP4/WebM/音频资源支持真实 MIME、类型识别与 Range seek；模板弹窗视频拖动、循环播放不再卡顿，其它插件静态媒体同样受益。
- 画布视频节点的 HUD 始终完整显示 `当前时间 / 总时长`；远离视口的视频不再占用解码器，同一时间只播放一个预览，视频节点播放更流畅。
- Remake 改编「换一批」能看到 6 套轮换方向；取消覆盖确认不会污染项目资产；重新落地样片改编会恢复封面；角色描述可在工作区直接修改；制作阶段的镜头卡可以直接播放查看成片镜头，竖屏视频不再被裁切。
- 新增 `apps/desktop/src/main/plugins/plugin-asset-response.ts` 与对应单元测试；`plugin-protocol.ts` 继续作为协议入口只负责解析 URL 与存在性检查。

## 验证

- `apps/desktop/src/main/plugins/plugin-asset-response.test.ts`：视频 MIME、整文件 200、`Range` 206（`bytes=2-5`、`bytes=7-`）、`416` 不可满足范围与多段 Range 回退。
- `test/content-video-preview.test.tsx`：离屏卸载 `<video>`、第二个预览开始播放时暂停第一个预览、HUD 结构不变。
- `test/style-contract.test.ts`：HUD 时间不收缩、scroller 零基准宽度、`preserve-3d` 仅限连接目标节点。
- `test/template-detail-modal.dom.test.tsx`：模板弹窗渲染、播放菜单、复制提示词/链接行为保持。
- `test/remake-workspace.dom.test.tsx`：连续两次「换一批」得到三套不同方向；角色描述编辑自动保存；制作阶段镜头卡播放/暂停。
- `test/remake-launchpad.dom.test.tsx`：覆盖确认取消前不导入样片素材，确认后才导入；样片落地流程保持。
- `test/remake-workbench.dom.test.tsx`：工作台落地样片来源计划时导入素材并传给 `applyRemakePlan`；原有工作台、制作阶段与弹窗测试全部通过。
- 实际运行：上述 10 个插件测试文件 118 条通过；桌面端插件协议与资源响应测试通过（`plugin-protocol-contract.test.ts` 中 `PopoverBubbleContent` 转发断言为既有失败，与本轮无关）；插件与桌面的 `tsc --noEmit`、变更文件 `check:quick` 均通过。
