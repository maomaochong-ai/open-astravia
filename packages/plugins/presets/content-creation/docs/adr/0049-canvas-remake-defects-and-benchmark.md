# ADR 0049：画布与短剧改编缺陷修复、属性面板联动及全面对标

## 背景

本轮针对用户反馈的 7 项缺陷与一次全面对标：

1. 3D 建模「四视图加入画布」失败，宿主报插件媒体导入需要文件系统支持的 `File`。
2. 音频节点 Dock 的模型下拉被遮挡/裁切，选项内容单薄。
3. 图片节点「上传」「画布参考」按钮置灰不可用。
4. 「拆解与改编」底部「自己改编方法」悬停时前方圆形被一并高亮。
5. 「选角与剧本」底部与圆角容器重叠；Remake 编辑器滚动时外框随之滚动。
6. Remake 右栏与中间栏缺少联动；进入 Remake 编辑器后只能返回画布。
7. 输入框右下角拉高手柄为 Chromium 默认斜线，视觉粗糙。
8. 需要一份覆盖画布功能、画布样式与短剧改编进入后功能的全面对标报告。

## 决策

1. **3D 快照改用内存数据导入**：`src/node/imported-media-file.ts` 新增 `createImportedMediaData(dataUrl, name, fallbackMimeType)`，解析 base64/非 base64 data URL 生成 `{ name, mimeType, data }`，走宿主 `putBlob` 的 base64 分支；`ContentCreationPanel` 的 3D 四视图与快照两处不再合成 `File`。
2. **节点选项菜单挂入作用域根内部**：`ContentOptionMenu` 打开时通过 `getPluginPortalTarget()` 作为 Radix `DropdownMenuContent` 的 `portalContainer`，并移除 `data-astravia-plugin-root` 属性，使浮层成为作用域根后代从而获得插件样式与正确的层级/最大高度；选项支持可选 `description`，模型选项展示能力摘要（宽高比/分辨率/时长）；视频设置与提示词优化浮层同样改挂。富菜单样式使用 `.cc-option-menu-*`，颜色走 token。
3. **参考入口按模型全部模式可用**：`ContentGeneratorComposer` 用 `listAcceptedReferenceKinds(selectedModel, referenceShapes)` 不带当前模式计算 `acceptedKinds`；「画布参考」按钮随可选参考类型启用，菜单列出 `mentionAssets` 中全部画布素材（去重），无素材时展示空态文案，选择时按需省略 `sourceNodeId`。
4. **自定义方向悬停**：`.rmk-ws-own-toggle` 悬停不再改变自身背景/文字色，仅让卡片边框与圆形边框轻微变化；未选中圆形保持透明，选中态（`data-selected='true'`）悬停仍保持高亮。
5. **步骤舞台内部滚动**：`remake-shell.css` 对第 2/3 步 `.rmk-ws-stage` 设置限高、`overflow-y: auto` 与细滚动条，`.rmk-ws-dock` 改为静态定位，圆角外框不再随内容滚动；Remake 工作台右栏保持自身独立滚动。
6. **右栏上下文属性 tab 与返回工作台**：
   - `RemakeWorkbench` 新增 `inspectorKind: "shot" | "character" | "scene"`，右栏属性面板改为三个 tab，分别编辑镜头（标题/时长/机位/场景/元信息与上移下移复制删除）、角色（名称/定位/声线/描述）、场景（名称/描述/视觉提示词）；中间栏点击角色卡、场景 chip、镜头与胶片条会同步切换 tab，新增角色/场景/镜头时切换到对应 tab。
   - `ContentCreationPanel` 的 Remake 编辑器顶栏新增「返回改编工作台」按钮，关闭编辑器并回到 `studioPage="remake"`。
7. **统一输入框拉高手柄**：`global-base.css` 用 `textarea::-webkit-resizer` 渐变手柄替换默认斜线。
8. **全面对标报告**：新增 `docs/content-creator-evolution/17-canvas-and-remake-benchmark-report.md`，按画布功能、画布样式、短剧改编三阶段与建议优先级记录差异，并写入本轮修复清单。

## 验证

- `bunx tsc --noEmit -p packages/plugins/presets/content-creation/tsconfig.json` 通过。
- `test/remake-workbench.dom.test.tsx` 新增右栏三 tab 与选区联动用例；`test/imported-media-file.test.ts` 新增 `createImportedMediaData` 用例；`test/model-inputs.test.ts` 新增跨模式参考类型回归用例；`test/style-contract.test.ts` 新增富菜单、拖拽手柄、内部滚动与属性 tab 契约断言。
- 相关测试文件：`remake-workbench`、`remake-workspace`、`node-param-dock`、`content-node-card-bodies`、`prompt-optimization-model-picker`、`model-inputs`、`remake-locale`、`node-editor-interaction`、`imported-media-file`、`style-contract` 全部通过。
