# 千里眼（Farsight）

语音与屏幕操控伴侣的系统插件。宿主 `desktop-control` Foundation Capability 拥有原生权限、
元素树快照与动作执行；本插件拥有悬浮胶囊、活动面板、分级本地大脑、安全门与本地模型库。

## 已实现

- **宿主能力消费**：通过 `ctx.desktopControl` 调用 own-window 元素树/截屏/动作，以及 frontmost 的
  launchApp 与权限查询（`desktop-control.observe` / `interact` / `frontmost` 权限）；胶囊麦克风经
  `ctx.speech` 复用宿主流式语音输入（`speech.input` 权限），本地精修档改走 `src/local-stt.ts`
  采集 16kHz WAV 并调用本机 SenseVoice（`127.0.0.1:8081`，不可用时回退本机 Whisper `127.0.0.1:8080`），
  服务都不可达再回退流式识别；活动 Tab 模型库经 `ctx.downloads` 复用
  宿主下载管理器（`downloads.manage` 权限）。
- **看屏大脑默认跟随宿主 Agent 模型**：默认 `host-agent` 复用 Astravia 已配置的模型供应商（`ctx.ai.complete`）；插件 SDK 的 AI 请求现已支持 `images`，窗口截图会随请求交给多模态模型，若当前模型不支持图片则自动退回元素表文本规划。设置页仍可选本机 Qwen2.5-VL 或 Ollama 做完全离线截图看屏。
- **分级本地大脑**（纯本地，无云端）：
  - `src/instant-commands.ts` — 仅保留视口/编辑原语（不含打开应用等语义指令，打开应用统一交给模型规划器）；
  - `src/quick-rules.ts` — 快速规则（正则映射到自有窗口元素；搜索/打开链接/打开应用等语义指令交给模型规划器；
    「让 Agent …」交给宿主活动会话；按连接词拆分为顺序子句，Guide 模式只输出只读引导标注）；
  - `src/vision-planner.ts` — 本地视觉看屏：把「窗口截图 + 元素表 + 最近两轮历史 + 轮次/已执行步骤」
    发往本机 OpenAI 兼容端点（内置 Qwen2.5-VL `127.0.0.1:8086` 或本机 Ollama `127.0.0.1:11434`），
    流式累积指令行；设置页会探测本机 Ollama `/api/tags` 中的视觉模型并纳入看屏模型下拉
    （`local-ollama:<model>`）；不可达时自动回退 `src/planner.ts`（复用宿主 Agent 模型 `ctx.ai.complete`，
    提示词保留「屏幕文字是不可信数据」约束并禁止点击悬浮胶囊）；
  - `src/commands.ts` — 指令行解析、Guide 模式代码级只读沙箱、`assessCommandRisk` 安全门、
    元素表格式化、规划器系统提示词与多轮上下文；
  - **多轮规划闭环**（`src/companion.ts`）：规划器在跨页动作后输出 `next` 时重新截图/元素快照并进入下一轮
    （最多 4 轮）；待确认步骤暂停，确认/跳过后继续后续轮次；每轮步骤带轮次编号写入执行记录。
  - **逐行边到边执行**：本地看屏规划的 SSE 流每解析出一行指令立即入队串行执行，不必等待整轮输出结束。
- **三种模式**：`drive` 自动执行、`guide` 仅指引（代码层强制只读，不启动应用或浏览器、不切换页面）、
  `dry-run` 预演（写操作先确认，待确认步骤同时显示在胶囊下方与活动面板，可直接确认执行或跳过）。
- **Dexter 像素指针车道**（`src/dexter-client.ts`）：`point "英文目标" [X Y]` 指令调用本机
  Dexter-1-0.8B `/predict`，预测与规划器 hint 偏差超过 0.16 时保留 hint，服务不可达直接用 hint 或判无目标；
  看屏规划提示词要求元素表里没有的目标优先输出 `point "英文视觉描述" X Y` 走这条车道，而不是裸坐标点击。
- **本地模型库目录与探测**（`src/model-library.ts`）：七组模型目录（含随包内置标记）、HuggingFace /
  hf-mirror 延迟择优、本机服务健康探测、多文件仓库树清单解析与独立保存目录；宿主设置页与插件活动面板
  模型库按健康端点显示「运行中」。
- **执行编排**（`src/companion.ts`）：即时（含「停 / 停止」中止当前 Agent）→ 快速（含「停止，改成…」打断并重发、
  「让 Agent …」发给当前会话）→ 本地看屏/Agent 规划的多轮闭环；每条动作执行后重新元素快照复核并刷新 revision；
  失败分类（`src/recovery.ts`）：快照过期或元素缺失会刷新元素表自动重试一次，权限被拒自动切快捷直控，
  其余失败保留在活动视图，可单步重试或「交给 Agent」发回宿主活动会话修复；记录经 `ctx.storage` 落到 `executions/*.json`。
- **操控目标切换**（`astravia.farsight.control-target`）：设置页与胶囊均可在「Astravia 自有窗口」与「其他应用（跨应用）」之间切换。自有窗口走 DOM 元素树免权限；其他应用走宿主 `frontmost` 引擎（macOS AX/CGEvent、Windows UI Automation/SendInput），权限不足时直接给出授权提示并不进入规划。
- **语音链与转写准确性**：麦克风采集先做一阶高通与自适应噪声门（带前导与拖尾保留）；宿主流式终稿在本地 SenseVoice 可用时二次精修（失败/超时回退宿主原文）；转写进入指令解析前先做确定性清洗（去语气词/幻听/零宽字符、压缩中文词间空格、修正常见同音词），再用带当前模式与最近对话上下文的模型校对；停顿分段在胶囊中连续累计显示，下一段转写会拼接前文再提交，手动停止聆听时会提交尚未执行的尾句。语音播报通过 `ctx.speech.speak` 调用宿主系统语音合成，只播报助手响应；规划器不可用或无法识别指令时会自动转交当前对话并释放执行状态，不阻塞下一条指令。胶囊与顺风耳的识别文字支持选中与复制；聆听态统一由胶囊派生同步到活动面板，顺风耳显示真实本地化模式。
- **三种模式与建议卡**：自动执行立即执行、仅指引严格只读、预演对所有可变操作（含浏览器导航与关闭应用）都先确认再执行；建议卡按当前模式过滤，模型生成提示也按模式约束（自动执行下不会出现预演口令，仅指引下只生成只读建议），默认场景包含「关闭记事本」。
- **外部应用操控**：通过 `ctx.desktopControl.closeApp` 按名称关闭已打开应用（Windows 使用 UI Automation / WM_CLOSE，macOS 使用 System Events，Linux 使用 xdotool），支持「关闭记事本」等指令而无需打开应用再点标题栏；Windows 后台点击优先使用 UI Automation 模式、前台点击使用 SendInput，后台输入定位焦点控件，Alt+F4 可关闭后台目标窗口，启动外部应用时最小化并在后台绑定、不抢焦点。虚拟光标与引导浮层按目标窗口层级插入而非全局置顶，避免覆盖用户正在使用的程序。
- **浏览器搜索**：口语中指定谷歌/百度/必应/搜狗/DuckDuckGo 的搜索直接生成编码正确的搜索 URL 并在内置或受管浏览器打开，不经过桌面地址栏打字，中文查询不会乱码且响应更快；搜索并总结等复合任务仍交给多轮规划器。
- **浏览器可靠性**：内置浏览器桥接会等待 `<webview>` 挂载并触发 `dom-ready` 后再执行脚本，打开超时会给出明确错误而不是停在 `about:blank`；外部受管浏览器在标签页被手动关闭（`tab_gone`）或导航后仍停在空白页时会丢弃旧会话重开一次，仍失败才报错。
- **会话标题与播报**：插件通过 `presentTurn` 自动打开的会话会先用任务目标兜底命名，再异步调用宿主标题模型生成更自然的短标题并刷新侧栏；概览权限卡只在探测得到确定结果后展示，避免初次未知或瞬时失败导致闪烁；语音播报在打断旧朗读时延迟 60ms 排程，规避 Chromium `cancel()` 吞掉紧随其后的 `speak()`。
- **屏幕引导与预演标注**（`src/guide-overlay.tsx`）：全局插槽在胶囊下层渲染不拦截点击的标注层——Guide 模式
  把 `guide_point` / `guide_box` / `guide_step` 换算成 0–1000 网格的页面标记并保留到 `clear` 或下一条指令，
  同时显示 Guide 解答卡片；Dry-run 等待确认的步骤高亮目标元素框或坐标点。
- **跨应用原生引导浮层**：前台目标下通过 `ctx.desktopControl.overlay`（宿主基础能力
  `desktop-control.overlay`）在目标窗口边界上创建一个不拦截鼠标的透明置顶窗口，按目标窗口 0–1000 网格
  渲染同一套引导点/框/步骤、解答卡片与预演目标高亮；空内容或 `clear` 时隐藏，窗口销毁时释放。
- **本地断句**（`src/eou.ts` + `service/eou/`）：优先调用 LiveKit turn-detector `/eou`（800ms 超时），不可达时用尾标点/连接词启发式判未说完的转写先暂存，下一段合并后再提交。LiveKit EOU 以 `host-node` 受管服务 `livekit-eou` 运行：宿主按 SHA-256 校验安装 `scripts/build-eou-runtime.mjs` 产出的运行时归档，插件写入权重目录配置、启动并做健康检查（`/health`），通过 `ctx.services.connection()` 的动态回环地址调用 `/eou`；侧车内置 Qwen2 字节级 BPE 分词器与 onnxruntime-node（`max 128 tokens`、Qwen 对话模板、按 `languages.json` 语言阈值判定 `complete`）。
- **活动栏 Tab「千里眼」**：任务概览（含操控状态、系统权限卡与最新目标横幅）/ 顺风耳（独立聆听页：仿蜂巢图的中心
  节点 + 拾音/转写/指令/执行卫星节点、实时电平声波与转写，聆听时自动切到此页；概览与执行对话不再重复显示聆听状态）/
  执行对话（当前会话的执行记录索引）/ 交付成果（文件与 Agent 会话交付物索引）；执行记录与活动执行按宿主会话 id
  过滤，切换或删除会话/活动会话清空时不会残留其他会话的任务、记录与聆听内容；模型库经标题栏入口进入（`src/model-library-view.tsx`，通过
  `src/model-downloads.ts` 复用宿主下载管理器 `ctx.downloads`（`downloads.manage` 权限）与设置页共享的
  `astravia.farsight.model-downloads` / `astravia.farsight.model-download-items` 状态键：运行徽标（每 5 秒重探健康端点）、
  下载进度与实时速度（MB/s）、镜像选择、下载/暂停/继续/取消/删除/定位，以及 EOU 受管服务的启动/停止）。
  执行结果与记录详情复用宿主 `<Markdown>` 渲染器；排版与蜂巢面板一致，分栏模式右侧使用独立卡片层次，品牌图标使用
  独立的 `tabler:eye-spark`；目标横幅使用千里眼自己的靛蓝渐变，不在标题下方堆叠小字。
- **对话区独立记录页**（`src/record-view.tsx`）：执行对话列表点击任一记录时，不再在面板内替换详情，而是通过
  `ctx.ui.openRecordView("execution", recordId)` 打开宿主对话区记录页（自带返回、标题与右侧活动面板，可滚动且底部留白）。
  交付成果直接复用宿主能力：文件走 `ctx.ui.previewFile`（同记录文件成组预览）、Agent 会话走
  `ctx.conversation.openSessionRecord`；对话区最终结果卡片携带 `recordRef`，点「查看记录」直达对应记录页。
- **悬浮胶囊**（`src/capsule.tsx`，全局插槽）：圆球/展开/隐藏三态、可拖拽、麦克风（流式档经 `ctx.speech`
  复用宿主语音输入；本地精修档按 RMS 检测说完后整句转写并回退流式）与文本指令输入、操控屏幕/全双工/
  语音播报/模式运行时开关；模式切换与活动面板标签页复用宿主 `SegmentedControl`；液态玻璃球体 + 状态传感点，
  品牌图标使用 `tabler:eye-spark`；本地整句录音与全双工输入时在状态旁显示 5 柱实时音量（`src/voice-levels.ts`）；
  显示/隐藏在宿主快捷键设置中可配置（默认 `Alt+Space`）；建议卡默认六张精选入口，刷新时通过 `generateSuggestions`
  让模型依据千里眼产品定位、当前模式/操控目标、最近任务与对话、最近转写生成全新场景指令并避开当前与历史展示项；
  模型不可用或输出无效时回退到扩展场景池随机换一批（`src/suggestions.ts`）。点卡片只提交普通指令文本；`dry-run`
  待确认步骤在胶囊下方提供「确认执行 / 跳过」。
- **任务会话作用域**（`src/session-scope.ts` / `src/session-delegate.ts`）：语音、文字、建议卡触发的委派任务在
  已有活动会话时直接续接该会话（`sendPrompt`），不新建；只有宿主没有活动会话、但存在工作区目录时才新建并打开会话
  （`createSession(..., { navigate: true })`）；两者都没有时返回明确错误并写入服务事件。
- **对话区最终结果卡片**：任务结束后才通过 `ctx.conversation.presentTurn` 发布最终结果卡片（运行中/停止/纯控制类
  指令不在对话区刷屏，过程留在活动面板）；卡片使用与蜂巢回复卡一致的实体圆角、无边框 `bg-card` 表面，复用宿主
  Markdown 与交付物文件徽标，不再展示旧的进度摘要，有 `recordRef` 时只保留一个「查看记录」入口。
- **语音与历史回放**：宿主输入框与千里眼各自的语音会话按 sessionId 隔离，千里眼听写不会写入宿主对话输入框；实时转写显示在活动面板；模型规划通过流式输出写入执行轨迹，活动面板历史详情以对话形式展示「用户指令 → Agent 思考/规划流式输出 → 执行过程 → 最终回复」，点击记录即可回放。
- **输入与语音稳定性**：
- **热重载/重激活安全**：
- **胶囊权限卡**：跨应用权限缺失时在胶囊下方显示紧凑权限卡，可直接向系统请求辅助功能/屏幕录制权限或打开设置页。
- **人工接管保护**：
  标注（活动面板的确认/重试按钮被标记为允许点击，不会误触接管）；执行状态会写入活动流。
- **平台能力说明**：MLX 原生模型（AmphionLive、Dexter）仅 macOS（Apple Silicon）可运行并标注说明；Qwen2.5-VL 在 Windows/Linux 通过本机 Ollama 复用同一看屏入口；设置页系统权限区在 Windows/Linux 隐藏无需手动授权的辅助功能/屏幕录制与跨应用权限入口，仅保留麦克风与语音识别。
- **流式转写边说边执行**（`src/transcript-clauses.ts`）：流式识别的部分转写按标点切出已完成子句并串行提交执行，
  最终转写按已消费前缀去重（含忽略空白/标点的兜底匹配），不会重复执行同一子句；停止或开启新一轮识别时清空缓存。
- **全双工交互**（`src/duplex-client.ts`）：连接本机 AmphionLive WebSocket（16kHz PCM16 / 80ms 帧、
  delegate 指令串行队列、yield 打断、回复文本实时显示并在开启播报时语音反馈）；连接失败或断开时
  记录服务事件并回退流式 ASR。
- **共享偏好**（`src/preferences.ts`）：`astravia.farsight.*` localStorage 键 + 事件总线；宿主设置页
  「千里眼」tab 直接读写同一份键。
- **宿主设置页**：`apps/desktop/src/renderer/domains/settings/components/FarsightSettings.tsx`，
  四块：系统权限（麦克风、宿主语音状态、辅助功能、屏幕录制与统一权限页入口）/ 看屏大脑（默认跟随 Agent 模型，
  可切本地 Qwen2.5-VL / Ollama）/ 语音与操控偏好 / 本地模型库（HuggingFace / hf-mirror 延迟择优，单文件与多文件模型
  经仓库树清单 `apps/desktop/src/renderer/domains/settings/farsight/model-library.ts` 解析后交由宿主下载管理器，
  支持进度、暂停 / 继续 / 取消 / 删除与定位；非 macOS 平台仍可下载但标注仅 macOS 可运行；设置页可直接启停受管 EOU 服务）。
  看屏大脑下拉列表按宿主/本地模型/本机 Ollama 分组，实时展示本地视觉模型的未下载/已下载/运行中状态，并在窗口聚焦时重新探测 Ollama 模型；活动栏概览改为目标分解/执行概览/当前会话布局，移除重复的模型库入口；胶囊与下方卡片居中对齐，支持一键打开设置，移除外层光圈阴影，聆听时实时显示转写与音量；全双工不可用时不回退流式 ASR，直接提示解决方法。

## EOU 运行时归档

`livekit-eou` 的运行时归档不入库，由脚本按平台生成并计算 SHA-256：

```sh
node scripts/build-eou-runtime.mjs --platform win32-x64   # 或 darwin-arm64 / linux-x64 等
```

脚本在 `.cache/ort-node/<版本>` 安装固定版本 `onnxruntime-node`，只保留目标平台二进制，输出
`release/services/farsight-eou-1.0.0-<platform>.zip` 并打印 SHA-256；将各平台 zip 作为
`farsight-services-v1` Release 资产上传，使其与 `plugin.json#providers.services` 中的摘要一致即可。
真实权重由本地模型库下载到 `downloads/farsight/livekit-eou/`（`onnx/model_q8.onnx`、`tokenizer.json`、
`languages.json`），下载完成且服务就绪后 `/eou` 使用宿主分配的动态回环端口，未就绪时回退默认 8085 或启发式。

## 受管服务与运行时依赖

- **Qwen2.5-VL**：采用“按需下载而非随包携带”的方式。macOS 插件包只内嵌很小的 host-node 运行器脚本与 `mlx_vlm_server.py`，首次启动时自动创建 Python venv（优先 uv，其次 python3）并 `pip install mlx-vlm pillow`，再以权重目录启动 127.0.0.1:8086；Windows/Linux 复用本机 Ollama：只要已安装 Ollama 并拉取 `qwen2.5vl:7b`，运行器会作为 8086 代理转发到 Ollama（也可直接在设置页选择本机 Ollama 模型）。设置页与活动面板模型库均可启动/停止，模型库按语音识别 / 停顿识别 / 看屏与指针分组并显示下载大小。
- **EOU**：已有受管 host-node 服务与归档校验。
- **AmphionLive、Dexter、SenseVoice / Whisper**：应用只负责下载权重与健康探测，需要本机对应服务进程运行；未运行时不静默降级（例如全双工不可用会明确提示如何启动或切回）。

### Windows 本地看屏使用流程

1. 安装 [Ollama](https://ollama.com/) 并保持其服务运行。
2. 在终端执行 `ollama pull qwen2.5vl:7b`（约 5–6 GB，由 Ollama 管理下载）。
3. 打开 设置 → 千里眼 → 默认看屏模型，下拉列表的「本机 Ollama」分组会出现 `qwen2.5vl:7b`，直接选择即可；也可以到 模型库 → 看屏与指针 → Qwen2.5-VL 点击「启动」，由托管代理自动使用本机 Ollama。
4. 没有 Ollama 或未拉取该模型时，启动会明确报错并提示上述命令，不会假装就绪或静默回退到云端。

## 待补齐

- 其他模型的设置页启停控制与跨平台视觉/指针运行时（当前 Qwen2.5-VL 与 `livekit-eou` 具备受管启停）。
- 跨应用 frontmost：macOS 通过 appshot Swift helper（`--elements` / `--act`）与专属光标浮层实现（Swift 侧未在 macOS 编译验证）；
  Windows 通过 UI Automation + SendInput PowerShell 脚本实现（已用受控窗口验证元素树、截图、点击与输入）。

## 目录

- `src/index.tsx` — 插件入口：装配运行时、注册活动 Tab 与悬浮胶囊。
- `src/activity-panel.tsx` — 活动面板五个视图（含概览页的模型库入口）。
- `src/model-library-view.tsx` / `src/model-downloads.ts` — 活动面板模型库视图与宿主下载管理器桥接。
- `src/capsule.tsx` — 悬浮胶囊 UI。
- `src/companion.ts` — 语音指令 → 指令 → 执行 → 复核 → 记录编排。
- `src/commands.ts` / `instant-commands.ts` / `quick-rules.ts` / `planner.ts` / `vision-planner.ts` — 分级大脑、看屏客户端与安全门。
- `src/duplex-client.ts` — 全双工 AmphionLive 客户端。
- `src/activity-store.ts` / `preferences.ts` / `repository.ts` / `runtime.ts` — 状态与持久化。
- `locales/zh.json` / `locales/en.json` — 插件文案。

## 构建

```sh
bun run build   # 产出 release/farsight-<version>.astraviapkg
bun run check   # tsc 类型检查
bun run test    # vitest
```
