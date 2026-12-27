# 资产上传探测、媒体节点满铺与参考实现模板库移植

- 状态：已接受
- 日期：2026-12-24
- 关联：ADR 0004、ADR 0005、ADR 0019、ADR 0024

## 背景

用户反馈了三个问题：

1. 画布「资产库」上传本地素材时导入失败且会闪退/无反馈；
2. 很多节点的图片/视频没有铺满节点卡片，出现左右或上下黑边，模板库应用出来的节点同样如此；
3. 模板库与参考实现相比缺少模板，需要把参考实现可见模板全部移植，并让移植后的节点正常显示图片/视频等资源。

事实（Observed）：

- 媒体节点声明的尺寸等于媒体宽高比，但 `.cc-node .cc-media-stage` 用 `object-fit: contain`，所以节点宽高比与媒体实际宽高比不一致时就会出现黑边。
- 节点尺寸由 `getContentNodeSize(kind, aspectRatio, asset)` 计算。模板导入的资产没有写入 `width/height`，于是尺寸回落到模板的 `aspectRatio`；图片 `onLoad` 上报自然尺寸触发的 `node.resize` 虽然写了 `width/height`，但下一次渲染在 `manualSize` 为 false 时又按 `fallbackSize` 覆盖回 `aspectRatio` 尺寸，测量结果无法落盘（实测画布节点 236×420 配 896×505 图片）。
- 参考实现模板库的可见模板来自 Prism 发布目录（本机快照 139 个可见模板：112 个带 `.参考实现.zip` bundle 的画布模板 + 27 个仅视频展示的 agent-remix 参考模板），共有 4898 个节点、4730 个远端媒体 URL（`libtv-res.liblib.art` / `files.tapnow.media` 等）。本插件此前只有 11 个内置精选案例。
- 上传链路 `GraphOverlayLayer.handleUploadAssets → ContentCreationPanel.onUploadAssets → createImportedMediaFile → importProjectAssets` 用 `Promise.all` 无上限并行解码全部图片（每张都可能整幅 `createImageBitmap`），单个文件失败会中断整批，且失败只打 `console.error`，界面没有反馈；视频文件不做任何元数据探测。

## 决策

### 1. 媒体元数据探测与有界批量上传

- 新增 `src/node/media-probe.ts`：图片用 `createImageBitmap`（>64MB 跳过，避免大图一次性占满内存），视频/音频用带 4s 超时的媒体元素读取 `videoWidth/videoHeight/duration`，任何失败都返回 `{}` 而不阻塞导入。
- `createImportedMediaFile` 改为用 `probeMediaMetrics`，视频也得到尺寸与时长；新增 `createImportedMediaFileBatch`：并发上限 3、逐个跳过不支持 MIME 或探测失败的文件并回报失败列表。
- `ContentCreationPanel` 的上传处理改用批量入口：全部失败时用现有错误提示通道通知（`canvas.assets.uploadFailed`），部分失败时提示跳过数量（`canvas.assets.uploadSkipped`）；导入抛错也会被捕获并提示，不再静默。
- `importTemplateMediaAssets` 与 `TemplateMediaImportFile` 扩展可选的 `width/height/duration` 并写入资产，模板媒体导入前同样先探测尺寸。

### 2. 测量尺寸优先于比例默认值

- `graph-flow-adapters.toContentFlowNodes`：当媒体节点有输出资产、但资产尚未记录尺寸，且节点未手动调整尺寸时，优先使用持久化的 `width/height`（上一次自动测量结果）。一旦资产有尺寸，仍按资产宽高比重新计算；空态尺寸和 `aspectRatio` 变化逻辑保持不变。
- 结合 (1) 写入的资产尺寸，新导入/新应用的媒体节点首帧即按媒体实际比例定尺寸；没有资产尺寸的历史节点在图片 `onLoad` / 视频元数据上报后自动 resize，并把尺寸持久化，下一次渲染不会回落。
- 编辑器节点同样按成片媒体尺寸或 `aspectRatio` 计算卡片尺寸（没有两者时保留 460×300 默认卡片，空态仍为 400×260），模板里的成片节点视频不再出现上下黑边；编辑器节点的 `aspectRatio` 随项目文档持久化（文档 schema 与序列化/反序列化补齐），预览图片/视频加载后也会上报自然尺寸，作为没有比例字段的旧项目的回退；其节点尺寸变化也纳入宽高比变更时的自动 resize。

### 3. 参考实现模板目录移植：生成数据 + 懒加载 + 远端资产流

- 新增生成脚本 `scripts/import-templates.py`（输入 Prism 发布快照与 bundle 缓存），产出：
  - `src/studio/参考实现/catalog.json`：139 个可见模板的元数据与每个模板前 8 个节点的预览信息（首屏立即加载，约 450KB）；
  - `src/studio/参考实现/graphs/<id>.json`：112 个画布模板的紧凑主画布图（节点只保留标签、提示词、模型、比例、时长等可应用字段，媒体只保留首个 `outputAssets` 的 URL/类型/名称，边去掉参考实现 `out/in` 句柄），按需动态加载；
  - `src/assets/template-covers/<id>.<ext>`：封面图（优先取 bundle 内 cover，缺失时回落到目录 CDN）。
- `FeaturedCanvasCase` 增加可选 `loadGraph`、`previewNodes`、`graphMedia`。`IMPORTED_TEMPLATE_CASES` 追加在内置 11 个案例之后，模板库总数变为 150。详情弹层与模式判定使用 `previewNodes`/`loadGraph`，不需要预先加载 7MB 图数据。
- **远端资产**：`ContentAsset` 增加 `remoteUrl`，项目文档 schema 的资产来源新增 `{ storage: "remote", url }`，序列化/反序列化/预览解析都支持它；导出工作区文件时跳过远端资产。模板图中节点带 `mediaUrl` 时，`assignTemplateMedia` 产出 `remote: true` 的分配，`prepareFeaturedTemplateCommands` 不再下载/转 base64，而是直接生成 `asset.add` 命令并在 `node.add` 的 `data.assetId` 引用它。
- 模板应用时用本地 `resolveContentConnectionResult` 预校验每条边，仅保留本地端口合同接受的边，避免参考实现句柄/类型不兼容导致整批 `dispatch` 失败（112 个模板共 4898 个节点、数千条边全部可应用）。

## 备选方案

- **把 112 个模板的 4730 个媒体全部下载并转成 blob**：需要下载数百 MB 视频，应用时还要在渲染进程逐字节转 base64，必然 OOM/卡死，放弃。
- **预加载全部模板图**：7MB JSON 进入主 bundle 会显著拖慢插件激活，改为按模板懒加载 + 索引元数据常驻。
- **模板节点继续循环占位媒体**：与参考实现模板内容不符（每个节点原本有对应产物），用户明确要求节点显示真实图片/视频资源，放弃。
- **为媒体节点强制持久化尺寸优先**：会保留过期的空态尺寸导致新的错位；只在“资产存在但无尺寸”时采用持久化测量值，并靠探测写入的资产尺寸回答正常路径。

## 后果

- 资产上传遇到坏文件/不支持类型会有可见反馈，大图批量上传不再一次性解码所有图片；视频上传/模板导入开始记录尺寸与时长。
- 媒体节点在已有资产尺寸后严格按媒体比例定尺寸；无资产尺寸的历史节点在媒体渲染后自愈并持久化。
- 模板库从 11 个扩展到 150 个（含参考实现 139 个可见模板），卡片与封面随插件包分发；应用参考实现画布模板会一次添加最多 100 个节点与对应远端资产。
- 参考实现模板的图片/视频通过远端 URL 直接播放，依赖网络；离线时节点仍在但媒体显示失败（与参考实现在线目录行为一致）。导出项目文件不包含远端媒体字节。
- 插件包体因封面（约 8.7MB 图片）与懒加载图数据（约 7.1MB JSON）增大，图数据不进主 bundle。
- 已知未覆盖：27 个参考实现 agent-remix 参考模板只有封面/预览视频，应用时走「暂不支持」提示（与参考实现只展示参考卡片一致）。
