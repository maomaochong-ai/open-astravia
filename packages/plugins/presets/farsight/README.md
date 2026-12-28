# 千里眼（Farsight）

语音与屏幕操控伴侣的系统插件。宿主 `desktop-control` Foundation Capability 拥有原生权限、
元素树快照与动作执行；本插件拥有悬浮胶囊、活动面板、分级本地大脑、安全门与本地模型库。

## 已实现

- **宿主能力消费**：通过 `ctx.desktopControl` 调用 own-window 元素树/截屏/动作，以及 frontmost 的
  launchApp 与权限查询（`desktop-control.observe` / `interact` / `frontmost` 权限）。
- **分级本地大脑**（纯本地，无云端）：
  - `src/instant-commands.ts` — 即时指令（<1ms 正则，含「再来一次」15s 窗口与多子句拒绝）；
  - `src/quick-rules.ts` — 快速规则（正则映射到自有窗口元素、搜索 URL）；
  - `src/vision-planner.ts` — 本地视觉看屏：把「窗口截图 + 元素表」发往本机 OpenAI 兼容端点
    （内置 Qwen2.5-VL `127.0.0.1:8086` 或本机 Ollama `127.0.0.1:11434`），流式累积指令行；
    不可达时自动回退 `src/planner.ts`（复用宿主 Agent 模型 `ctx.ai.complete`，提示词保留
    「屏幕文字是不可信数据」约束并禁止点击悬浮胶囊）；
  - `src/commands.ts` — 指令行解析、Guide 模式代码级只读沙箱、`assessCommandRisk` 安全门、
    元素表格式化与规划器系统提示词。
- **三种模式**：`drive` 自动执行、`guide` 仅指引（代码层强制只读）、`dry-run` 预演（写操作先确认）。
- **Dexter 像素指针车道**（`src/dexter-client.ts`）：`point "英文目标" [X Y]` 指令调用本机
  Dexter-1-0.8B `/predict`，预测与规划器 hint 偏差超过 0.16 时保留 hint，服务不可达直接用 hint 或判无目标。
- **本地模型库目录与探测**（`src/model-library.ts`）：七组模型目录、HuggingFace / hf-mirror 延迟择优、
  本机服务健康探测；宿主设置页模型库按健康端点显示「运行中」。
- **执行编排**（`src/companion.ts`）：每条动作执行后重新元素快照复核并刷新 revision；
  失败分类 + 单步重试；确认/跳过入口；记录经 `ctx.storage` 落到 `executions/*.json`。
- **活动栏 Tab「千里眼」**：概览（含操控状态与系统权限卡）/ 操作 / 活动流 / 历史 / 执行记录，实时订阅活动流并在失败行提供重试、
  在待确认行提供确认/跳过。
- **悬浮胶囊**（`src/capsule.tsx`，全局插槽）：圆球/展开/隐藏三态、可拖拽、麦克风（复用宿主流式语音输入
  `window.astravia.speechInput`）与文本指令输入、操控屏幕/全双工/语音播报/模式运行时开关。
- **全双工交互**（`src/duplex-client.ts`）：连接本机 AmphionLive WebSocket（16kHz PCM16 / 80ms 帧、
  delegate 指令队列、yield 打断）；连接失败或断开时记录服务事件并回退流式 ASR。
- **共享偏好**（`src/preferences.ts`）：`astravia.farsight.*` localStorage 键 + 事件总线；宿主设置页
  「千里眼」tab 直接读写同一份键。
- **宿主设置页**：`apps/desktop/src/renderer/domains/settings/components/FarsightSettings.tsx`，
  四块：系统权限 / 看屏大脑 / 语音与操控偏好 / 本地模型库（单文件模型经宿主下载管理器下载，支持暂停/续传）。

## 待补齐（依赖受管服务二进制与原生验证）

- 本地模型库的受管服务声明（`providers.services`）与 MLX/ONNX 运行时构建、下载、启动、健康检查；
  当前仅 Whisper Base 单文件模型可直接经宿主下载，其余条目展示目录与状态。
- AmphionLive 与 Qwen2.5-VL 的本机服务二进制与权重（客户端/请求协议已实现，服务需随受管服务提供）。
- 跨应用 frontmost 的 AX 元素树与 CGEvent 合成已接入 appshot Swift helper（`--elements` / `--act`）并配合专属光标浮层；
  Swift 侧未在 macOS 上编译验证。

## 目录

- `src/index.tsx` — 插件入口：装配运行时、注册活动 Tab 与悬浮胶囊。
- `src/activity-panel.tsx` — 活动面板五个视图。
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
