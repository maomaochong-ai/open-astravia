import type { SettingsTab } from "@shared/store/atoms";

export type SettingsTabLabelKey =
	| "tabAccount"
	| "tabGeneral"
	| "tabAppearance"
	| "tabContext"
	| "tabModels"
	| "tabIm"
	| "tabWebhook"
	| "tabArchive"
	| "tabShortcuts"
	| "tabAppshot"
	| "tabFarsight"
	| "tabEnvironment"
	| "tabExtensions"
	| "tabKnowledge"
	| "tabPet"
	| "tabPermissions"
	| "tabRemote"
	| "tabSshHosts"
	| "tabExperimental"
	| "tabSwarm"
	| "tabLauncher"
	| "tabUsage"
	| "tabStorage"
	| "tabSpaces"
	| "tabAbout";

export type SettingsTabGroupKey = "app" | "agent" | "connection" | "data" | "pet";

export type SettingsTabGroupLabelKey =
	| "navGroupApp"
	| "navGroupAgent"
	| "navGroupConnection"
	| "navGroupData"
	| "navGroupPet";

export interface SettingsTabGroupRegistration {
	key: SettingsTabGroupKey;
	labelKey: SettingsTabGroupLabelKey;
}

/** 侧栏分组及分组顺序；组内顺序由 SETTINGS_TABS 的注册顺序决定。 */
export const SETTINGS_TAB_GROUPS: readonly SettingsTabGroupRegistration[] = [
	{ key: "app", labelKey: "navGroupApp" },
	{ key: "agent", labelKey: "navGroupAgent" },
	{ key: "connection", labelKey: "navGroupConnection" },
	{ key: "data", labelKey: "navGroupData" },
	{ key: "pet", labelKey: "navGroupPet" },
] as const;

export interface SettingsTabRegistration {
	key: SettingsTab;
	label: string;
	labelKey: SettingsTabLabelKey;
	icon: string;
	/** 图标底衬的 token 类；侧栏把它当图标底色，图标本身用白前景压在上面。 */
	iconBackgroundClass: string;
	/** 侧栏分组；缺省表示不归组，始终排在所有分组之后。 */
	group?: SettingsTabGroupKey;
	personalOnly?: boolean;
	/** 未登录时也要显示的入口（登录入口）。仅当构建含云能力时生效，见 filterVisibleSettingsTabs。 */
	loginEntry?: boolean;
	requireAuth?: boolean;
	macOnly?: boolean;
	windowsOnly?: boolean;
	/** 侧栏标签显示 BETA 徽标 */
	beta?: boolean;
}

export interface SettingsSectionRegistration {
	id: string;
	tab: SettingsTab;
	title: string;
	titleKey?: string;
}

/**
 * 分组顺序 = 侧栏顺序：应用 → Agent → 连接 → 数据与系统 → 不归组的尾段（「更多选项」）。
 * 每个标签带一枚图标底色 token：侧栏把白前景图标压在上面，只靠色相区分入口。
 */
export const SETTINGS_TABS: readonly SettingsTabRegistration[] = [
	{
		key: "account",
		label: "账户",
		labelKey: "tabAccount",
		icon: "icon-[mdi--account-outline]",
		iconBackgroundClass: "bg-settings-icon-1",
		group: "app",
		loginEntry: true,
		requireAuth: true,
	},
	{
		key: "usage",
		label: "用量",
		labelKey: "tabUsage",
		icon: "icon-[solar--chart-2-linear]",
		iconBackgroundClass: "bg-settings-icon-4",
		group: "app",
	},
	{
		key: "general",
		label: "通用设置",
		labelKey: "tabGeneral",
		icon: "icon-[mdi--cog-outline]",
		iconBackgroundClass: "bg-settings-icon-1",
		group: "app",
	},
	{
		key: "launcher",
		label: "启动器",
		labelKey: "tabLauncher",
		icon: "icon-[solar--rocket-2-linear]",
		iconBackgroundClass: "bg-settings-icon-7",
		group: "app",
	},
	{
		key: "appearance",
		label: "外观",
		labelKey: "tabAppearance",
		icon: "icon-[mdi--palette-outline]",
		iconBackgroundClass: "bg-settings-icon-8",
		group: "app",
	},
	{
		key: "shortcuts",
		label: "快捷键",
		labelKey: "tabShortcuts",
		icon: "icon-[mdi--keyboard-outline]",
		iconBackgroundClass: "bg-settings-icon-2",
		group: "app",
	},
	{
		key: "appshot",
		label: "应用快照",
		labelKey: "tabAppshot",
		icon: "icon-[mdi--monitor-screenshot]",
		iconBackgroundClass: "bg-settings-icon-3",
		group: "app",
		macOnly: true,
	},
	{
		key: "farsight",
		label: "千里眼",
		labelKey: "tabFarsight",
		icon: "icon-[solar--eye-linear]",
		iconBackgroundClass: "bg-settings-icon-3",
		group: "app",
	},
	{
		key: "pet",
		label: "MaoMao",
		labelKey: "tabPet",
		icon: "icon-[mdi--paw-outline]",
		iconBackgroundClass: "bg-settings-icon-6",
		group: "pet",
	},
	{
		key: "context",
		label: "Agent配置",
		labelKey: "tabContext",
		icon: "icon-[mdi--robot-outline]",
		iconBackgroundClass: "bg-settings-icon-1",
		group: "agent",
	},
	{
		key: "models",
		label: "模型配置",
		labelKey: "tabModels",
		icon: "icon-[mdi--brain]",
		iconBackgroundClass: "bg-settings-icon-8",
		group: "agent",
	},
	{
		key: "knowledge",
		label: "知识库设置",
		labelKey: "tabKnowledge",
		icon: "icon-[mdi--database-outline]",
		iconBackgroundClass: "bg-settings-icon-3",
		group: "agent",
	},
	{
		key: "permissions",
		label: "权限管理",
		labelKey: "tabPermissions",
		icon: "icon-[mdi--shield-lock-outline]",
		iconBackgroundClass: "bg-settings-icon-4",
		group: "agent",
		macOnly: true,
	},
	{
		key: "swarm",
		label: "蜂巢模式",
		labelKey: "tabSwarm",
		icon: "icon-[mdi--bee]",
		iconBackgroundClass: "bg-settings-icon-7",
		group: "agent",
	},
	{
		key: "experimental",
		label: "实验性功能",
		labelKey: "tabExperimental",
		icon: "icon-[solar--test-tube-linear]",
		iconBackgroundClass: "bg-settings-icon-7",
		group: "agent",
	},
	{
		key: "remote",
		label: "远程连接",
		labelKey: "tabRemote",
		icon: "icon-[solar--smartphone-rotate-angle-linear]",
		iconBackgroundClass: "bg-settings-icon-2",
		group: "connection",
	},
	{
		key: "sshHosts",
		label: "SSH 主机",
		labelKey: "tabSshHosts",
		icon: "icon-[solar--server-linear]",
		iconBackgroundClass: "bg-settings-icon-5",
		group: "connection",
	},
	{
		key: "im",
		label: "Claw",
		labelKey: "tabIm",
		icon: "icon-[mdi--message-text-outline]",
		iconBackgroundClass: "bg-settings-icon-7",
		group: "connection",
	},
	{
		key: "webhook",
		label: "消息推送",
		labelKey: "tabWebhook",
		icon: "icon-[mdi--webhook]",
		iconBackgroundClass: "bg-settings-icon-6",
		group: "connection",
	},
	{
		key: "storage",
		label: "存储空间",
		labelKey: "tabStorage",
		icon: "icon-[solar--ssd-square-linear]",
		iconBackgroundClass: "bg-settings-icon-6",
		group: "data",
	},
	{
		key: "environment",
		label: "应用环境",
		labelKey: "tabEnvironment",
		icon: "icon-[mdi--package-variant-closed]",
		iconBackgroundClass: "bg-settings-icon-5",
		group: "data",
	},
	{
		key: "spaces",
		label: "工作空间",
		labelKey: "tabSpaces",
		icon: "icon-[solar--widget-linear]",
		iconBackgroundClass: "bg-settings-icon-1",
		group: "data",
	},
	{
		key: "archive",
		label: "已归档",
		labelKey: "tabArchive",
		icon: "icon-[mdi--archive-outline]",
		iconBackgroundClass: "bg-settings-icon-3",
		group: "data",
	},
	{
		key: "extensions",
		label: "更多选项",
		labelKey: "tabExtensions",
		icon: "icon-[solar--menu-dots-circle-linear]",
		iconBackgroundClass: "bg-settings-icon-2",
	},
	/** 关于固定在侧栏最末尾：它是“看产品信息”的出口，不参与功能分组，也不抢各分组的内容。 */
	{
		key: "about",
		label: "关于",
		labelKey: "tabAbout",
		icon: "icon-[mdi--information-outline]",
		iconBackgroundClass: "bg-settings-icon-4",
	},
] as const;

export const SETTINGS_SECTIONS = [
	{ tab: "general", id: "general-basics", title: "基础", titleKey: "section_general-basics" },
	{ tab: "launcher", id: "launcher-features", title: "能做什么", titleKey: "section_launcher-features" },
	{ tab: "launcher", id: "launcher-shortcut", title: "快捷键", titleKey: "section_launcher-shortcut" },
	{ tab: "usage", id: "usage-overview", title: "概览", titleKey: "section_usage-overview" },
	{ tab: "usage", id: "usage-trend", title: "用量趋势", titleKey: "section_usage-trend" },
	{ tab: "usage", id: "usage-models", title: "模型明细", titleKey: "section_usage-models" },
	{ tab: "usage", id: "usage-heatmap", title: "每日活跃", titleKey: "section_usage-heatmap" },
	{ tab: "general", id: "general-notifications", title: "通知", titleKey: "section_general-notifications" },
	{ tab: "general", id: "general-sandbox", title: "沙箱可访问的目录", titleKey: "section_general-sandbox" },
	{ tab: "general", id: "general-network", title: "网络代理", titleKey: "section_general-network" },
	{ tab: "general", id: "general-app", title: "应用", titleKey: "section_general-app" },
	{ tab: "general", id: "general-developer", title: "开发者", titleKey: "section_general-developer" },
	{ tab: "about", id: "about-version", title: "版本", titleKey: "section_about-version" },
	{ tab: "about", id: "about-community", title: "社区与链接", titleKey: "section_about-community" },
	{ tab: "remote", id: "remote-devices", title: "已配对的手机", titleKey: "section_remote-devices" },
	{ tab: "remote", id: "remote-pairing", title: "添加手机", titleKey: "section_remote-pairing" },
	{ tab: "remote", id: "remote-cloud", title: "外网访问", titleKey: "section_remote-cloud" },
	{ tab: "sshHosts", id: "ssh-hosts-list", title: "主机列表", titleKey: "section_ssh-hosts-list" },
	{ tab: "appearance", id: "appearance-mode", title: "外观模式", titleKey: "section_appearance-mode" },
	{ tab: "appearance", id: "appearance-ui-theme", title: "界面主题", titleKey: "section_appearance-ui-theme" },
	{ tab: "appearance", id: "appearance-theme", title: "主题", titleKey: "section_appearance-theme" },
	{ tab: "appearance", id: "appearance-font", title: "字体", titleKey: "section_appearance-font" },
	{ tab: "appearance", id: "appearance-ui-zoom", title: "界面大小", titleKey: "section_appearance-ui-zoom" },
	{
		tab: "appearance",
		id: "appearance-session-layout",
		title: "默认会话布局",
		titleKey: "section_appearance-session-layout",
	},
	{ tab: "appearance", id: "appearance-app-icon", title: "应用图标", titleKey: "section_appearance-app-icon" },
	{ tab: "appearance", id: "appearance-ornament", title: "装饰件", titleKey: "section_appearance-ornament" },
	{ tab: "appearance", id: "appearance-texture", title: "纹理", titleKey: "section_appearance-texture" },
	{ tab: "appearance", id: "appearance-cursor", title: "鼠标指针", titleKey: "section_appearance-cursor" },
	{
		tab: "appearance",
		id: "appearance-chat-background",
		title: "聊天背景",
		titleKey: "section_appearance-chat-background",
	},
	{
		tab: "appearance",
		id: "appearance-download-button",
		title: "下载按钮预览",
		titleKey: "section_appearance-download-button",
	},
	{ tab: "appearance", id: "appearance-language", title: "语言", titleKey: "section_appearance-language" },
	{ tab: "account", id: "account-profile", title: "个人信息", titleKey: "section_account-profile" },
	{ tab: "team", id: "team-management", title: "团队管理", titleKey: "section_team-management" },
	{ tab: "team", id: "team-my-teams", title: "我的团队", titleKey: "section_team-my-teams" },
	{ tab: "team", id: "team-detail-info", title: "团队详情", titleKey: "section_team-detail-info" },
	{ tab: "team", id: "team-members", title: "成员列表", titleKey: "section_team-members" },
	{ tab: "models", id: "models-default", title: "默认模型", titleKey: "section_models-default" },
	{ tab: "models", id: "models-thinking", title: "思考模式", titleKey: "section_models-thinking" },
	{ tab: "models", id: "models-preset-providers", title: "预设服务商", titleKey: "section_models-preset-providers" },
	{ tab: "models", id: "models-providers", title: "服务商", titleKey: "section_models-providers" },
	{ tab: "models", id: "models-transport", title: "OpenAI Responses 传输方式", titleKey: "section_models-transport" },
	{ tab: "mcp", id: "mcp-remote-list", title: "远程 MCP", titleKey: "section_mcp-remote-list" },
	{ tab: "mcp", id: "mcp-remote-available", title: "可添加的远程 MCP", titleKey: "section_mcp-remote-available" },
	{ tab: "mcp", id: "mcp-builtin-list", title: "推荐 MCP", titleKey: "section_mcp-builtin-list" },
	{ tab: "mcp", id: "mcp-builtin-available", title: "可添加的推荐 MCP", titleKey: "section_mcp-builtin-available" },
	{ tab: "mcp", id: "mcp-server-list", title: "自定义 MCP", titleKey: "section_mcp-server-list" },
	{
		tab: "mcp",
		id: "mcp-server-list-builtin",
		title: "已添加的 MCP",
		titleKey: "section_mcp-server-list-builtin",
	},
	{ tab: "mcp", id: "mcp-json", title: "编辑 JSON", titleKey: "section_mcp-json" },
	{ tab: "environment", id: "environment-runtime", title: "运行时", titleKey: "section_environment-runtime" },
	{ tab: "environment", id: "environment-tools", title: "开发工具", titleKey: "section_environment-tools" },
	{ tab: "environment", id: "environment-mirrors", title: "镜像源", titleKey: "section_environment-mirrors" },
	{ tab: "storage", id: "storage-overview", title: "占用概览", titleKey: "section_storage-overview" },
	{ tab: "storage", id: "storage-clean", title: "清理", titleKey: "section_storage-clean" },
	{
		tab: "storage",
		id: "storage-worktree-cleanup",
		title: "自动清理 worktree",
		titleKey: "section_storage-worktree-cleanup",
	},
	{ tab: "storage", id: "storage-largest", title: "占用最大的对话和项目", titleKey: "section_storage-largest" },
	{ tab: "permissions", id: "permissions-system", title: "系统权限", titleKey: "section_permissions-system" },
	{ tab: "im", id: "imbridge-basics", title: "基础", titleKey: "section_imbridge-basics" },
	{ tab: "im", id: "imbridge-channels", title: "消息渠道", titleKey: "section_imbridge-channels" },
	{ tab: "im", id: "imbridge-status", title: "状态与日志", titleKey: "section_imbridge-status" },
	{ tab: "im", id: "imbridge-logs", title: "实时日志", titleKey: "section_imbridge-logs" },
	{ tab: "webhook", id: "webhook-channels", title: "渠道列表", titleKey: "section_webhook-channels" },
	{ tab: "shortcuts", id: "shortcuts-global", title: "全局快捷键", titleKey: "section_shortcuts-global" },
	{ tab: "shortcuts", id: "shortcuts-quickpanel", title: "快捷面板", titleKey: "section_shortcuts-quickpanel" },
	{ tab: "farsight", id: "farsight-permissions", title: "系统权限", titleKey: "section_farsight-permissions" },
	{ tab: "farsight", id: "farsight-brain", title: "看屏大脑", titleKey: "section_farsight-brain" },
	{ tab: "farsight", id: "farsight-prefs", title: "语音与操控偏好", titleKey: "section_farsight-prefs" },
	{ tab: "farsight", id: "farsight-models", title: "本地模型库", titleKey: "section_farsight-models" },
	{ tab: "appshot", id: "appshot-gesture", title: "触发快捷键", titleKey: "section_appshot-gesture" },
	{ tab: "appshot", id: "appshot-permissions", title: "权限", titleKey: "section_appshot-permissions" },
	{ tab: "archive", id: "archived-list", title: "归档列表", titleKey: "section_archived-list" },
	{ tab: "archive", id: "archived-sessions", title: "已归档会话", titleKey: "section_archived-sessions" },
	{ tab: "context", id: "agent-enhancements", title: "功能增强", titleKey: "section_agent-enhancements" },
	{ tab: "context", id: "agent-personalization", title: "个性化", titleKey: "section_agent-personalization" },
	{ tab: "context", id: "agent-images", title: "图片", titleKey: "section_agent-images" },
	{ tab: "context", id: "agent-video", title: "视频", titleKey: "section_agent-video" },
	{ tab: "context", id: "agent-runtime", title: "运行时", titleKey: "section_agent-runtime" },
	{ tab: "context", id: "agent-memory", title: "记忆", titleKey: "section_agent-memory" },
	{ tab: "knowledge", id: "knowledge-processing", title: "后台加工", titleKey: "section_knowledge-processing" },
	{ tab: "knowledge", id: "knowledge-actions", title: "手动操作", titleKey: "section_knowledge-actions" },
	{
		tab: "experimental",
		id: "experimental-features",
		title: "实验性功能",
		titleKey: "section_experimental-features",
	},
	{ tab: "swarm", id: "swarm-mode", title: "蜂巢模式", titleKey: "section_swarm-mode" },
	{ tab: "swarm", id: "swarm-workers", title: "工蜂", titleKey: "section_swarm-workers" },
	{ tab: "swarm", id: "swarm-safety", title: "安全", titleKey: "section_swarm-safety" },
	{ tab: "pet", id: "pet-display", title: "显示与窗口", titleKey: "section_pet-display" },
	{ tab: "pet", id: "pet-behavior", title: "行为", titleKey: "section_pet-behavior" },
	{ tab: "pet", id: "pet-actions", title: "动作", titleKey: "section_pet-actions" },
	{ tab: "pet", id: "pet-decoration", title: "桌宠装饰", titleKey: "section_pet-decoration" },
	{ tab: "pet", id: "pet-developer", title: "开发调试", titleKey: "section_pet-developer" },
] as const satisfies readonly SettingsSectionRegistration[];

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];
export type RegisteredSettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const SETTINGS_SECTION = Object.fromEntries(SETTINGS_SECTIONS.map((section) => [section.id, section])) as {
	[K in SettingsSectionId]: Extract<RegisteredSettingsSection, { id: K }>;
};

export function getSettingsSections(): readonly SettingsSectionRegistration[] {
	return SETTINGS_SECTIONS;
}

export function getSettingsSectionsByTab(tab: SettingsTab): SettingsSectionRegistration[] {
	return SETTINGS_SECTIONS.filter((section) => section.tab === tab);
}

export function findSettingsSection(id: string): SettingsSectionRegistration | undefined {
	return SETTINGS_SECTIONS.find((section) => section.id === id);
}

export interface SettingsTabVisibilityContext {
	isPersonal: boolean;
	hasAuthUser: boolean;
	isMac: boolean;
	isWindows: boolean;
	/**
	 * 本构建是否含云能力（`ASTRAVIA_CLOUD_ENABLED`）。
	 * 未登录时账户页是**唯一的登录入口**（登录浮层的触发器只挂在它上面），
	 * 所以含云能力的构建即使未登录也要显示它；开源版没有登录，行为不变（设计记录 0188 守卫）。
	 */
	cloudEnabled: boolean;
	/** 仅当存在实验性功能配置项时展示「实验性功能」入口；缺省隐藏。 */
	hasExperimentalFeatures?: boolean;
}

/** 标签可见性：平台、账号与功能维度的过滤规则集中在此，便于测试与复用。 */
export function filterVisibleSettingsTabs(
	tabs: readonly SettingsTabRegistration[],
	{
		isPersonal,
		hasAuthUser,
		isMac,
		isWindows,
		cloudEnabled,
		hasExperimentalFeatures = false,
	}: SettingsTabVisibilityContext,
): readonly SettingsTabRegistration[] {
	return tabs.filter(
		(tab) =>
			(!tab.personalOnly || isPersonal) &&
			(!tab.requireAuth || hasAuthUser || (cloudEnabled && tab.loginEntry === true)) &&
			(!tab.macOnly || isMac) &&
			(!tab.windowsOnly || isWindows) &&
			(tab.key !== "experimental" || hasExperimentalFeatures),
	);
}

export interface SettingsTabGroupSection {
	/** 「more」是未分组标签的尾段，不能复用真实分组 key「data」。 */
	key: SettingsTabGroupKey | "more";
	labelKey?: SettingsTabGroupLabelKey;
	tabs: readonly SettingsTabRegistration[];
}

/**
 * 把已过滤的标签折成侧栏分组：组顺序固定，组内保持注册顺序，
 * 未分组的标签（「更多选项」）收进末尾不带标题的一段。
 */
export function groupVisibleSettingsTabs(tabs: readonly SettingsTabRegistration[]): readonly SettingsTabGroupSection[] {
	const sections: SettingsTabGroupSection[] = [];
	for (const group of SETTINGS_TAB_GROUPS) {
		const items = tabs.filter((tab) => tab.group === group.key);
		if (items.length > 0) sections.push({ key: group.key, labelKey: group.labelKey, tabs: items });
	}
	const ungrouped = tabs.filter((tab) => tab.group === undefined);
	if (ungrouped.length > 0) sections.push({ key: "more", tabs: ungrouped });
	return sections;
}
