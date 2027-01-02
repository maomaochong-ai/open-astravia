/**
 * - 2.2.0：团队成员的角色槽位与跨插件引用（`agents[].roles`、`members[].role/optional`）。
 * - 2.3.0：团队成员的任务书（`members[].instructions` / `instructionsPath`）。
 * - 2.4.0：Media Provider v5 的模型目录与受控输入读取。
 * - 2.5.0：构建期绑定插件身份的持久化 logger。
 * - 2.6.0：活动面板标签卡自报默认排位（`registerActivityTab` 的 `order`）。
 * - 2.7.0：会话底部面板贡献点（`registerBottomPanel`）与 `ui.slot.bottom-panel` 权限；文件装饰状态、变更事件和独立文件图标主题。
 * - 2.8.0：`fs.listFilesRecursive` 的文件名筛选与额外忽略目录；底部面板实例的 `openTerminal` / `revealInstance` 与 `terminal.run` 权限。
 * - 2.9.0：会话页顶栏动作贡献点（`registerHeaderAction`）与 `ui.slot.header-action` 权限。
 * - 2.10.0：`ctx.shell` 外部应用能力（`shell.open-external-app` 权限）：列出本机可打开目录的应用并交给它打开。
 * - 2.11.0：顶栏动作可自定义的声明：`label` / `tone` / `disabledReason` / `promoteWhenActive`，
 *   菜单项类型（checkbox / radio / label / loading / empty / submenu），气泡尺寸与 `dialog` 容器，
 *   以及新会话页表面（`surfaces`）与「优先上栏」建议（`pin`）。
 * - 2.12.0：生成指标（`useGenerationMetrics`、`conversation.getGenerationMetrics` / `onGenerationMetrics`）
 *   与只读权限 `agent.session.metrics`。
 * - 2.13.0：顶栏动作的 `labelRole: "readout"`：读数文字在顶栏超过 4 格时仍显示。
 * - 2.14.0：`openActivityTab` / `setActivityPanelWidth` 的 `sessionId`：后台会话只上栏、不打开面板；
 *   `ui.isSessionInView`：会话是否在用户眼前（团队会话含全部成员）；对话消息的 `toolNames`；
 *   面板宽度按标签卡记（`registerActivityTab` 的 `defaultWidth`）。
 * - 2.15.0：输入栏动作贡献点（`registerComposerAction`，含悬停提示卡入口 `tooltipLinks`）与 `ui.slot.composer-action` 权限；
 *   改写草稿的 `conversation.draft.write` 权限。
 * - 2.16.0：一次性读当前会话最近消息的 `conversation.getMessages`；输入栏动作提示卡的说明文字 `tooltipDescription`。
 * - 2.17.0：`command.run` 的 `stdoutEncoding: "base64"`，按原始字节取二进制输出。
 * - 2.18.0：`registerHook` 的 `required`：`PreToolUse` 检查未能完成时阻止工具执行；
 *   `registerSystemPromptProvider` 的 `refresh: "user-input"`：用户中途追加要求后重新求值。
 * - 2.19.0：`models.replaceOwnedProviders` 的服务商级 `contextManagement: "external"`：请求链路上的网关自行控制上下文长度，宿主不做自动压缩；
 *   `models.listGatewayProviders` / `setProviderGateway` 与 `models.gateway` 权限：用户已配置的服务商经插件本地服务转发。
 * - 2.20.0：清单 `themes` / `backgrounds` / `ornaments`：插件携带配色主题、页面背景与装饰件，用户在外观设置里挑选；
 *   只带外观的插件可以不声明 `entry`。
 * - 2.21.0：`registerHook` 的 `AssistantMessagePreCommit` 事件：回复显示和保存之前检查，不通过就让模型在后台重写；
 *   `ctx.ai` 的模型配置错误 `PluginAiError` 与 `notify` 的 `modelSettingsAction`。
 * - 2.22.0：清单 `themes[].pairing`：主题声明自己搭配的背景与装饰件，选中主题时一起换上。
 * - 2.23.0：项目与工作空间（`ctx.projects` / `ctx.spaces`）、后台定时任务（`ctx.schedule`）、能力目录
 *   （`ctx.abilities`）、OAuth 账号（`ctx.connections` 与 `providers.oauth`）、按插件授权的目录选择
 *   （`fs.pickDirectory` / `pickFile`）、`storage.onDidChange`、可选 CLI（`providers.cli[].optional`）、
 *   整页视图参数、可更新的提示与系统通知、`network.request` 的重定向/大小/编码选项。
 * - 2.24.0：`registerToolCallSlot` 的 `foldable`：插件视图作为一行留在折叠的工作过程里。
 * - 2.25.0：清单 `appIcons`：插件携带应用图标；`themes[].pairing` 新增 `bubble`（气泡颜色）与 `appIcon`。
 * - 2.26.0：`ctx.speech.pushAudio`：插件向宿主语音识别会话推送 16 kHz 麦克风 PCM 音频块；
 *   `useActivityTab()` 的 `layout`：标签卡此刻停靠在右侧、在独立模式里占满页面，还是浮窗；
 *   `registerActivityTab` 的 `conversationDock`：独立模式下把会话输入框浮在这张卡上。
 * - 2.27.0：`useActivityTab()` 的 `setConversationDockVisible`：标签卡临时隐藏自己声明的悬浮对话。
 * - 2.28.0：`ctx.conversation.presentTurn`：插件在会话时间线发布只读的最终结果卡片。
 * - 2.29.0：`ctx.ui.registerRecordView` / `openRecordView`：插件在对话区独立记录页渲染记录；
 *   `PluginConversationTurn.recordRef`：结果卡片直接打开对应记录。
 * - 2.30.0：`ctx.desktopControl.closeApp`：按应用名关闭外部应用窗口（不激活、不抢焦点）。
 * - 2.31.0：`ctx.speech.speak`：插件调用宿主系统语音合成播报回复；
 *   `PluginRecordViewProps.renderMessageList`：记录页复用宿主消息列表的流式消息渲染。
 * - 2.32.0：`ctx.speech.cancelSpeak`：打断当前系统语音播报；宿主语音识别支持多会话并行隔离。
 * - 2.33.0：移除 `ctx.conversation.presentTurn` 与 `PluginConversationTurn*` 结果卡片 API（宿主同步删除卡片渲染与历史卡片读取；记录页 API 保留）。
 *
 * 清单校验对未知字段 fail-closed。
 * 旧宿主才能给出明确的版本错误。
 */
export const PLUGIN_API_VERSION = "2.33.0";
