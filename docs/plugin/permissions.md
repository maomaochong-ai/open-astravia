# 权限

插件必须在 `plugin.json` 的 `permissions` 数组里声明它要用的宿主 API。宿主在插件管理页**单独授权**，并在运行时校验。

> 权限是能力声明、用户知情同意和宿主 API 门控规范，**不是安全沙箱**。插件与宿主共享 renderer realm；请只安装和启用可信插件。

## 声明 → 授权 → 校验

1. **声明**：`plugin.json` 列出权限。未声明的权限永远拿不到。
2. **授权**：用户在设置 → 插件页为该插件勾选授权（系统插件自动全量授予、不可撤，见 [system-plugins.md](./system-plugins.md)）。Agent 经 `install-from-path` 安装时，确认后可**按声明一次授予**（见 [getting-started.md](./getting-started.md#安装)）。
3. **校验**：调用受门控的 API 时运行时检查；**未授权**会按下表两种方式之一处理。

更新插件（包括 GitHub 能力市场）保留用户已授予且新版本仍声明的权限，不自动授予新增权限，也不恢复用户撤销的权限。
若旧版市场更新已清空授权，详情页会提示配置面板未显示，可点击「检查插件权限」，在权限页开启「显示详情配置面板」以及所需的其它权限；无需卸载插件或重新授权服务商账号。保存权限后宿主自动重新加载插件。
宿主无法从空授权记录推断用户原来的选择，因此不会自动全量补授。

```ts
// 运行时也可自查
ctx.permissions.has("fs.read");      // boolean
ctx.permissions.require("fs.read");  // 缺则抛 Plugin permission denied: fs.read
```

## 缺权限的两种行为

不同注册点对「声明了但未授权」的处理不同：

- **抛错（require）**：`registerInputAction`、`registerCardRenderer`、`registerToolCallSlot`、`registerTurnCard`、`registerShortcutScope`、`openActivityTab`、`setActivityTabVisible`、`setPromptAttachment`、`fileExplorer.*`、`useBottomPanel().openTerminal`、`agent.registerContinuationProvider`、`agent.registerSystemPromptProvider`、`conversation.*`、`fs.*`、`network.*`、`speech.*`、`downloads.*`、`storage.*`、`media.*`、`ai.*`、`command.run`。缺权限直接抛 `Plugin permission denied: <permission>`，中断该次调用。
- **跳过 + 警告（warn+noop）**：`registerGlobalSlot`、`registerFilePreview`、`registerActivityTab`、`registerNewSessionContext`、`agent.registerTool`、`agent.registerHook`、`appActions.register`。缺权限时静默跳过该贡献并打 `console.warn`，**不影响**插件其它已授权能力。

> 设计上一个缺失权限不应拖垮插件的其它能力——`activate()` 里建议把可选能力的注册各自独立，避免一处 throw 掉整段。

## 已实现权限（有对应 API / 清单面）

| 权限 | 门控 | 文档 |
| --- | --- | --- |
| `ui.slot.global` | `ctx.ui.registerGlobalSlot()` | [ui-slots](./ui-slots.md#全局浮层-registerglobalslot) |
| `ui.slot.workspace-view` | `ctx.ui.registerWorkspaceView()` / `openWorkspaceView()` / `setWorkspaceViewBadge()` | [ui-slots](./ui-slots.md#工作区视图-registerworkspaceview) |
| `ui.slot.file-preview` | `ctx.ui.registerFilePreview()` | [ui-slots](./ui-slots.md#文件预览-registerfilepreview) |
| `ui.slot.activity-tab` | `registerActivityTab` / `openActivityTab` / `setActivityTabVisible` | [ui-slots](./ui-slots.md#活动面板-tab-registeractivitytab) |
| `ui.slot.bottom-panel` | `registerBottomPanel` | [ui-slots](./ui-slots.md#会话底部面板-registerbottompanel) |
| `terminal.run` | 底部面板里的 `useBottomPanel().openTerminal()`（开终端并替用户敲命令） | [ui-slots](./ui-slots.md#替用户开终端跑命令-openterminal) |
| `ui.slot.input-action` | `registerInputAction` / `setPromptAttachment` | [ui-slots](./ui-slots.md#输入栏动作-registerinputaction) |
| `ui.slot.new-session-context` | `ctx.ui.registerNewSessionContext()` | [ui-slots](./ui-slots.md#新会话上下文区-registernewsessioncontext) |
| `conversation.draft.read` | 新会话上下文区的 `context.draft`（未授予恒为空串） | 同上 |
| `ui.slot.header-action` | `ctx.ui.registerHeaderAction()` | [ui-slots](./ui-slots.md#会话页顶栏动作-registerheaderaction) |
| `ui.slot.composer-action` | `ctx.ui.registerComposerAction()` | [ui-slots](./ui-slots.md#输入框按钮-registercomposeraction) |
| `conversation.draft.write` | 输入框按钮的 `draft.replace()`（未授予时忽略） | [ui-slots](./ui-slots.md#输入框按钮-registercomposeraction) |
| `shell.open-external-app` | `ctx.shell.listExternalApplications()` / `openPathWithApplication()` / `openPathWithDefaultApplication()` | [ui-slots](./ui-slots.md#外部应用-ctxshell) |
| `ui.slot.message` | `ctx.ui.registerCardRenderer()` | [message-cards](./message-cards.md) |
| `ui.slot.tool-call` | `ctx.ui.registerToolCallSlot()` | [ui-slots](./ui-slots.md#工具行内渲染-registertoolcallslot) |
| `ui.slot.turn-card` | `ctx.ui.registerTurnCard()` | [ui-slots](./ui-slots.md#本轮-turn-卡-registerturncard) |
| `ui.slot.ability-detail` | `ctx.ui.registerAbilityDetailSlot()` | [下方](#尚无专章的能力) |
| `ui.shortcuts.register` | `ctx.ui.registerShortcutScope()` / `usePluginShortcutScope` | [ui-slots](./ui-slots.md#键盘快捷键-registershortcutscope) |
| `ui.file-explorer.decorations` | `ctx.fileExplorer.registerDecorationProvider()` | [file-explorer](./file-explorer.md#文件装饰) |
| `ui.file-explorer.context-menu` | `ctx.fileExplorer.registerContextMenuAction()` | [file-explorer](./file-explorer.md#右键菜单) |
| `ui.file-explorer.toolbar` | `ctx.fileExplorer.registerToolbarAction()` | [file-explorer](./file-explorer.md#工具栏动作) |
| `ui.sidebar.control` | `ctx.ui.setSidebarCollapsed()`（收起 / 展开宿主侧边栏） | [ui-slots](./ui-slots.md#感知侧边栏-usesidebarstate) |
| `workspace.read` | 文件列表查询、定位、刷新与事件 | [file-explorer](./file-explorer.md#工作区选择与定位) |
| `agent.session.read` | `ctx.conversation.on()` / `getMessages()` + 对话 hook | [conversation-and-agent](./conversation-and-agent.md#对话读状态) |
| `agent.session.metrics` | `ctx.conversation.getGenerationMetrics()` / `onGenerationMetrics()` + `useGenerationMetrics`（只读速度与用量，看不到对话内容；已有 `agent.session.read` 则无需再声明） | [conversation-and-agent](./conversation-and-agent.md#生成指标) |
| `agent.session.write` | `sendPrompt` / `insertText` / `abort` | [conversation-and-agent](./conversation-and-agent.md#对话驾驶) |
| `agent.command.run` | `ctx.command.run` + 清单 `commands` | [conversation-and-agent](./conversation-and-agent.md#命令执行-command) |
| `agent.command.spawn` | `ctx.command.spawn`（长驻进程）+ 清单 `commands` | [conversation-and-agent](./conversation-and-agent.md#长驻进程-commandspawn) |
| `capture.offscreen` | `ctx.capture.offscreen`（主进程离屏窗口截图） | [conversation-and-agent](./conversation-and-agent.md#离屏截图-captureoffscreen) |
| `agent.skills.control` | 清单 `agent.skillPaths` | [manifest](./manifest.md#agent-agent-侧贡献) |
| `agent.mcp.control` | 清单 `agent.mcpServers`（三源聚合之插件源） | [mcp](./mcp.md) |
| `agent.tools.register` | `ctx.agent.registerTool()`（注册 shell） | [conversation-and-agent](./conversation-and-agent.md#注册-agent-工具) |
| `agent.toolHandler.execute` | 工具 handler 被 agent 调用时执行 | 同上 |
| `agent.hooks.register` | `ctx.agent.registerHook()`（注册 Coding Agent 生命周期 Hook） | [conversation-and-agent](./conversation-and-agent.md#注册-coding-agent-hook) |
| `agent.hookHandler.execute` | Coding Agent 到达匹配事件时调用插件 Hook handler | 同上 |
| `agent.tools.control` | 清单 `agent.toolPolicy`；动态 `setToolEnabled` / `actions.tools.*` | [manifest](./manifest.md#agent-agent-侧贡献) / [conversation-and-agent](./conversation-and-agent.md#注册动态系统提示词-provider) |
| `agent.systemPrompt.write` | `registerSystemPromptProvider`；仅本插件 block | [conversation-and-agent](./conversation-and-agent.md#注册动态系统提示词-provider) |
| `agent.systemPrompt.fullControl` | 动态 provider 操作非本插件 block | 同上 |
| `agent.continuation.register` | `registerContinuationProvider` | [conversation-and-agent](./conversation-and-agent.md#注册-agent-自动续跑策略) |
| `app.actions.register` | `ctx.appActions.register()`（注册声明） | [app-actions](./app-actions.md) |
| `app.actionHandler.execute` | Action handler 被本地 Action RPC 调用时执行 | 同上 |
| `fs.read` | `readDir` / `readFile` / `stat` / `listFilesRecursive` | [conversation-and-agent](./conversation-and-agent.md#文件-api) |
| `fs.write` | `writeFile` / `rename` / `delete` / `move` / `createDirectory` | 同上 |
| `network.fetch` | `ctx.network.request` | [conversation-and-agent](./conversation-and-agent.md#网络-api) |
| `browser.read` | 创建/查询/关闭 session，导航、快照、文本与截图 | [browser](./browser.md) |
| `browser.open` | `ctx.browser.open`；仅打开宿主内置 Browser Panel，不读取或操作页面 | [browser](./browser.md) |
| `browser.interact` | `ctx.browser.act`；必须同时声明 `browser.read` | [browser](./browser.md) |
| `browser.profile.persist` | 创建宿主管理的持久 profile | [browser](./browser.md#多账号-profile) |
| `browser.attach` | 附着用户自行开启调试的 Chrome | [browser](./browser.md) |
| `browser.runtime.manage` | 安装/修复浏览器运行时 | [browser](./browser.md) |
| `desktop-control.observe` | `ctx.desktopControl.elementSnapshot/screenSnapshot/permissionStatus`；own-window 元素树与窗口截屏 | — |
| `desktop-control.interact` | `ctx.desktopControl.act`；own-window 点击/输入/按键/滚动/拖拽 | — |
| `desktop-control.frontmost` | `target: "frontmost"` 的快照与动作、`launchApp`、`closeApp`、`permissionRequest` | — |
| `speech.input` | `ctx.speech.getStatus/start/stop/cancel/onEvent/speak/cancelSpeak`；复用宿主流式语音输入与系统语音播报 | [conversation-and-agent](./conversation-and-agent.md#语音输入-ctxspeech) |
| `downloads.manage` | `ctx.downloads.start/pause/resume/cancel/remove/list/openFile/showInFolder/getDefaultDir/onEvent` | [conversation-and-agent](./conversation-and-agent.md#下载管理-ctxdownloads) |
| `projects.read` | `ctx.projects.*` / `ctx.spaces.*`（只知道项目在哪，不含读文件、跑命令） | [projects-and-spaces](./projects-and-spaces.md) |
| `abilities.read` | `ctx.abilities.list` | [abilities-catalog](./abilities-catalog.md) |
| `connections.manage` | `ctx.connections.*` | [connections](./connections.md) |
| `schedule.register` | `ctx.schedule.register` | [background-tasks](./background-tasks.md) |
| `notifications.system` | `ctx.ui.notify({ system: true })` 在应用不在前台时发系统通知 | [ui-slots](./ui-slots.md#全局通知-notify) |
| `storage.read` | `ctx.storage.list/readFile/readSnapshot/readBlob/getBlobRef` | [conversation-and-agent](./conversation-and-agent.md#插件私有存储-api) |
| `storage.write` | `ctx.storage.writeFile/commit/putBlob/putBlobFromFile` | 同上 |
| `secrets.read` | `ctx.secrets.get/has/keys` | [conversation-and-agent](./conversation-and-agent.md#密钥-api) |
| `secrets.write` | `ctx.secrets.set/delete` | 同上 |
| `media.generate` | `ctx.media.listProviders/createJob/getJob/cancelJob` | [media](./media.md) |
| `media.provider.register` | `ctx.media.registerProvider`（注册媒体 Provider） | [media](./media.md#注册-provider) |
| `ai.models.list` | `ctx.ai.listModels()` | [ai](./ai.md) |
| `ai.complete` | `ctx.ai.complete()` / `ctx.ai.stream()` / `ctx.ai.chat()` | [ai](./ai.md) |
| `models.manage` | `ctx.models.replaceOwnedProviders()` / `listOwnedProviders()` | [下方](#尚无专章的能力) |
| `models.gateway` | `ctx.models.listGatewayProviders()` / `setProviderGateway()`（让用户已配置服务商的请求经过本插件的本地服务） | [下方](#网关转接用户的服务商modelsgateway) |
| `ai.ocr.recognize` | `ctx.ocr.recognize()` / `listProviders()` / `onProvidersChanged()` | [下方](#尚无专章的能力) |
| `ai.ocr.provider.register` | `ctx.ocr.registerProvider()`（注册 OCR Provider） | [下方](#尚无专章的能力) |
| `shell.openExternal` | `ctx.ui.openExternal()`（交给系统默认浏览器） | [下方](#尚无专章的能力) |

> 清单 `agent.agents` / `agent.teams`（插件贡献的专家与团队）**不需要权限**——那是声明面而非运行时 API，见 [manifest](./manifest.md#贡献专家与团队)。
>
> `ctx.i18n` / **`ctx.ui.notify`** **不需要权限**——分别读本插件 catalog、以及向宿主右下角推送 Toast（含错误堆栈复制）。错误上报规范见 [ui-slots → notify](./ui-slots.md#全局通知-notify)。

## 尚无专章的能力

以下 API 已经实装并受权限门控，但还没有独立章节。这里给出用它们之前必须知道的边界；形状以
`@astravia-org/plugin-sdk` 的类型为准。

### ctx.ui.registerAbilityDetailSlot（`ui.slot.ability-detail`）

往**某个能力的详情页**里挂一块插件自绘的 UI，按 `abilityId` 定位目标能力。典型用途是承接上游
原生的配置流程（登录、装 CLI、填端点），而不是把这些塞进 `ability.json` 的静态区块。

- 缺权限 **warn+noop**；`abilityId` 必填，空串直接抛错。
- 与 [ability-details.md](./ability-details.md) 的分工：那是**声明式**的静态详情页（showcase、
  功能网格、Markdown），这里是**运行时**的交互区。

### ctx.models（`models.manage`）

维护**以本插件 id 命名**的模型 Provider，拿不到也改不了别人的。

- `replaceOwnedProviders(providers)` 是**原子快照**：省略即删除。所以每次写入都得重建完整真相。
- 正因如此，写之前先 `listOwnedProviders()` 读回宿主当前持有的状态并做对账——否则上游一时没返回的
  模型会被当成用户丢失的模型抹掉。读回的 `apiKey` 是掩码，下次写入要带上真凭据。
- SDK 0.3.7 的模型定义可声明 `reasoning: true`、`reasoningLevels`（上游原始档位字符串数组）和
  `defaultReasoningLevel`。例如 CPA 可发布 `["low", "medium", "high", "xhigh", "max"]`。
  档位省略或为空时回退到宿主的 API 类型预设；显式列表的默认值无效或省略时使用第一项，用户已选择的档位优先。
  需搭配保留这两个字段的 Desktop 模型写入合同；旧宿主可能静默清除它们，单独升级插件不能修复宿主。

- SDK 0.3.11（待发布）的模型定义可声明 `input: ["text", "image"]`；仅接受非空、不重复的 `text` / `image` 数组。省略时沿用宿主默认的文本输入。需要包含该写入合同修复的 Desktop（0.5.61 开发版）；旧宿主会清除该字段，单独升级插件不能启用图像输入。音频、视频、文件及原生搜索的上游声明不等同于宿主聊天输入或工具能力。
- Provider 可声明 `contextManagement: "external"`（Plugin API `^2.19.0`，仅 Provider 级，不能按模型覆盖）：告诉宿主请求链路上有网关（例如本地压缩代理）自己把对话控制在上下文窗口内。宿主对这个 Provider 的模型不再按用量自动压缩，也不再临时截短旧的工具结果；模型真的报上下文溢出时仍会压缩一次让会话活下去，手动压缩不受影响。省略即由宿主管理上下文。旧宿主会清除该字段，依赖它的插件必须把 `pluginApiVersion` 写成 `^2.19.0`。

### 网关：转接用户的服务商（`models.gateway`）

Plugin API `^2.19.0`。插件把自己在 `providers.services` 里声明的本地服务挂到用户**已经在 Astravia 配好**的服务商前面，例如本地压缩代理。用户不用换模型，密钥也不交给插件：请求仍由宿主带着用户的 API Key 发出，只是先发到插件的服务。

- `listGatewayProviders()` 列出能转接的服务商：只含用 API Key 的服务商，不含 OAuth 登录或 Astravia 账号带来的模型、已停用的服务商、本插件自己名下的服务商，以及已被别的插件接管的服务商。每个服务商只列出协议支持转接的模型（Anthropic Messages、OpenAI Chat Completions / Responses 及其兼容协议；Azure、Codex、Google、Bedrock 不支持），其余模型始终直连。返回值里没有密钥，也没有请求头。
- `setProviderGateway(providerId, gateway)` 打开转接，传 `null` 关闭。`gateway.service` 必须是本插件清单声明的服务；`gateway.path` 是服务上的根相对路径，其中的 `{baseUrl}` 原样替换成该模型的 base URL。第一次打开时宿主弹窗请用户确认，用户拒绝或关闭时返回 `false`。关掉后再用同一个 `service` 与 `path` 打开不会再问；换了 `service` 或 `path` 会再问一次。
- 一个服务商同一时间只能由一个插件接管，另一个插件再打开会抛错并写明是哪个插件。插件卸载时它的转接一并删除。
- 是否经过网关在**每次模型请求时**判断：插件已启用、服务处于 `ready`、模型协议支持、服务商用 API Key，且请求属于某个会话。任何一项不满足，这次请求就直连服务商。会话标题和下一问建议始终直连。
- `gateway.contextManagement: "external"` 只在请求确实经过网关时生效，含义同上一节的服务商级声明；服务没起来、请求直连时，宿主的自动压缩照常运行。
- 经过网关的请求在回环地址上，宿主会带上 `X-Session-ID`，网关可以按它区分会话。

```ts
// plugin.json: "permissions": ["models.gateway"], "pluginApiVersion": "^2.19.0",
// "providers": { "services": [{ "id": "proxy", ... }] }
const providers = await ctx.models.listGatewayProviders();
const target = providers.find((provider) => provider.id === chosenProviderId);
if (target && !target.gateway) {
	const enabled = await ctx.models.setProviderGateway(target.id, {
		service: "proxy",
		path: "/upstream/{baseUrl}",
		contextManagement: "external",
	});
	if (!enabled) ctx.ui.notify({ message: "已保持直连" }); // 用户拒绝
}
// 关闭开关：await ctx.models.setProviderGateway(target.id, null);
```

### ctx.ocr（`ai.ocr.recognize` / `ai.ocr.provider.register`）

两个方向，权限分开：**消费**识别能力用 `ai.ocr.recognize`（`recognize()` / `listProviders()` /
`onProvidersChanged()`），**提供**识别能力用 `ai.ocr.provider.register`（`registerProvider()`）。

- 消费方提交的是批量图片引用；取消走 `options.signal`。
- Provider 通过受控的输入 URL / 上传接口适配本地或远程服务，权限、取消、进度、能力协商与结果校验
  统一由宿主处理（ADR-0108）。

### ctx.ui.openExternal（`shell.openExternal`）

把 URL 交给**系统默认浏览器**，不是宿主内置的 Browser Panel（那是 `ctx.browser.open`，见
[browser.md](./browser.md)）。**只接受 `http:` / `https:`**，其它协议一律拒绝——这条限制是刻意的，
避免插件借它拉起任意 scheme（含 `file://`）。

## 占位符权限（已声明、暂无对应 API）

`PluginPermission` 联合里还包含以下值，目前是**声明了但还没对应能力 API** 的占位符，现在声明它们不会解锁任何功能：

`agent.systemPrompt.read`、`agent.state.read`、`agent.state.write`、`agent.runtime.configure`、`settings.read`、`settings.write`。

## 最小授权原则

只声明真正用到的权限。`permissions` 越小，用户授权越省心、审核越快。

使用 `@astravia-org/plugin-vite` 构建或执行 `astravia-plugin pack` 时，构建器会检查最终 JavaScript
产物和 `plugin.json` 的能力声明；发现 `registerSystemPromptProvider`、`setToolEnabled`、
`registerTool`、`registerHook` 等能力缺少对应权限时会直接终止构建。运行时权限校验仍然保留，
用于验证用户是否实际授权并约束通过宿主公开 API 发起的调用。
