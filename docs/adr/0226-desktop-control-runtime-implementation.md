# ADR-0226：桌面操控 Foundation Capability 的运行时实现（元素树来源、动作执行拆分、引擎端口）

## 状态

已接受（accepted）。本 ADR 定 `cap.foundation.astravia.desktop-control.*` 的**宿主运行时实现**方案，已按此落地。

## 背景

ADR-0225 已定 `desktop-control` 的 SDK 合同（元素树快照 / 屏幕快照 / 动作 / launchApp / 权限，`own-window` 与
`frontmost` 两级目标）。本 ADR 解决该合同在宿主内的运行时实现：元素树从哪里来、动作在哪里执行、权限如何
分层、引擎如何装配。

关键既有事实源，决定本方案形状：

- **appshot Swift helper**（`apps/desktop/native/appshot/` + `appshot-service.ts`）：已实现「抓前台窗口 → 截屏
  PNG + AX 结构化文本 + 源文件路径」，并作为独立 TCC 主体「Astravia Computer Use」管理 accessibility /
  screenRecording 权限（`checkHelperPermissions` / `requestHelperPermissions`）。这是跨应用看屏与 AX 元素提取的
  现成底座。
- **浏览器自动化运行时**（ADR-0088，`browser-automation/`）：宿主拥有 `BrowserEngine` 端口 + `AgentBrowserEngine`
  adapter，插件只经 `ctx.browser` facade 消费。这是「宿主运行时 + 引擎端口 + adapter」的既定范式。
- **本地语音**（ADR-0070）：麦克风权限与采集已由 `speech-input` 管理，桌面操控不重复实现。
- **Astravia 拥有自身 UI**：自有窗口的 DOM 可直接在 renderer 内收集与操作，无需原生 AX 与屏幕录制权限。

## 决策

### 1. 元素树来源分两级（核心决策）

- **`own-window`**：元素树由 Astravia **自有 renderer 在渲染进程内收集**——一个 DOM walker 把可交互元素
  （role / name / 0–1000 归一化坐标 / disabled）映射为 `DesktopElement[]`，经既有 IPC 上送主进程。**不走原生
  AX、不需要任何 TCC 权限**；这是参考项目 OpenSkydive 没有的加分路径（参考项目 canvas 是像素，必须视觉模型）。
- **`frontmost`（跨应用）**：复用 **appshot helper 的 AX 遍历**，把已产出的 AX 结构化文本对齐到
  `DesktopElement` 合同（appshot 现有「截屏 + AX 文本」正是 `element-snapshot` + `screen-snapshot` 的原料）。
  需辅助功能权限。

### 2. 动作执行拆分（renderer 内 vs 原生合成）

- **`own-window`**：动作在 **renderer 内以 DOM 事件执行**（click/type/scroll 走 renderer 的事件派发），主进程
  只路由指令与复核结果。无需原生合成事件，也无需辅助功能权限。
- **`frontmost`**：主进程 / helper 用 **CGEvent 合成点击与键入**（macOS，需辅助功能），点击用专属光标浮层
  （透明置顶窗口，参照参考项目 `cursorOverlay`）。Windows 用 SendInput / UI Automation 列为后续平台合同。

### 3. 引擎端口 + adapter（照 BrowserEngine 范式）

宿主新增 `DesktopControlEngine` 端口（主进程），两个 adapter：

- `RendererDesktopControlAdapter`：own-window 的元素树收集与 DOM 动作，经 renderer 侧 hook 与 IPC 完成。
- `NativeDesktopControlAdapter`：frontmost 的截屏、AX 元素与 CGEvent 动作，复用 appshot helper（扩展其「截图 +
  AX 文本」为「元素树 + 动作」），平台首版 macOS。

`DesktopControlService`（主进程单例，照 `getBrowserAutomationService`）拥有 revision 单调递增、动作后复核、
过期 revision 拒绝（与浏览器 capability 同构）。插件经插件 SDK 新增的 `ctx.desktopControl` facade 消费，不拥有
引擎、权限或元素树所有权。

### 4. 权限分层与复用

- `own-window`：**免任何 TCC 权限**（renderer 内完成）。
- `frontmost`：点击/打字需**辅助功能**，看屏需**屏幕录制**——复用 appshot helper 的
  `checkHelperPermissions` / `requestHelperPermissions`，不新增权限主体。
- 麦克风：继续走 ADR-0070 的 `speech-input` 权限，桌面操控不重复。

### 5. 平台范围

- **自有窗口**：全平台可用（renderer DOM，无原生依赖）。
- **跨应用**：首版 **macOS 优先**（appshot 是 macOS Swift helper + CGEvent）；Windows 跨应用等价物（UI Automation
  + SendInput）列为后续平台合同，不进首版。

### 6. 与 appshot 的关系

appshot 现「用户手势 → 抓前台 → 落盘 → 唤起主窗」是**一次性快照**，面向 agent 视觉理解；桌面操控需要
**可寻址元素树 + 可执行动作 + revision**。本 ADR 不在 appshot 里堆动作能力，而是新建 `DesktopControlEngine`
端口，`NativeDesktopControlAdapter` 复用 appshot helper 的截屏与 AX 能力、另加 CGEvent 动作。appshot 的交互
入口保持不变。

## 备选方案

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| own-window 也走原生 AX | 否决 | Astravia 拥有自身 DOM，renderer 内收集更准、免权限、免 IPC 往返大对象 |
| 在 appshot helper 里加动作执行 | 否决 | appshot 是「快照」语义，塞入动作会耦合快照与操控两种生命周期 |
| frontmost 用独立新 helper（不复用 appshot） | 否决 | appshot 已有截屏 + AX + TCC 权限，重复造轮子 |
| 元素树 + 动作全放插件（不设宿主引擎） | 否决 | 原生权限、CGEvent、元素树是宿主资源，可卸载插件拥有会绕过权限（同 ADR-0088） |
| 首版同时做 Windows 跨应用 | 否决 | 无发布目标且未验证 SendInput/UIA 链路；自有窗口全平台已可用 |

## 后果

- 主进程新增 `desktop-control` 服务 + 引擎端口 + 两 adapter，需 IPC 合同、revision 复核、取消传播
  （`AbortSignal` → 终止在途动作）与权限门禁测试。
- 插件 SDK 新增 `ctx.desktopControl` facade 与 `desktop-control.*` 权限（own-window / frontmost 分层），需
  生产者-消费者合同测试；不提供任意命令执行、物理路径访问或非目标应用扫描。
- `RendererDesktopControlAdapter` 要求自有 renderer 提供一个 DOM walker hook，元素树 schema 变更会同时影响
  renderer 与主进程合同，需合同测试。
- 跨应用动作是危险面（合成点击/键入任意前台应用），`frontmost` 权限默认不授，需显式授权；动作结果在
  主进程复核，越界即拒。
- Windows 跨应用后续补齐时不改公共合同，只新增 `NativeDesktopControlAdapter` 的 Windows 实现。
