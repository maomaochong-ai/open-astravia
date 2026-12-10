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
 *   `ui.isSessionInView`：会话是否在用户眼前（团队会话含全部成员）；面板宽度按标签卡记
 *   （`registerActivityTab` 的 `defaultWidth`）。
 * - 2.15.0：`ui.registerComposerButton`：输入栏模型选择器左侧的动作按钮（点一下执行，与输入动作
 *   的开关语义不同），带一行说明卡与可选的设置入口。
 * - 2.17.0：`command.run` 的 `stdoutEncoding: "base64"`，按原始字节取二进制输出。
 *
 * 清单校验对未知字段 fail-closed。作者把 `pluginApiVersion` 写成用到的那一档，
 * 旧宿主才能给出明确的版本错误。
 */
export const PLUGIN_API_VERSION = "2.17.0";
