import type { PluginOfficialApi } from "@astravia-org/plugin-sdk";
import { i18n } from "@shared/i18n";
import { prefillNewSessionInputDraft } from "@shared/store/session-input-draft";
import { revealNewSessionTab } from "@shared/store/standalone-activity-atoms";
import { isAppearanceUiThemeEnabled } from "../../../../shared/feature-flags";
import {
	SETTINGS_SECTIONS,
	SETTINGS_TABS,
	type SettingsSectionRegistration,
	type SettingsTabRegistration,
} from "../../settings/registry";
import { pluginRendererCapabilityHost } from "./plugin-renderer-capability-host";

interface StaticNavigationTarget {
	id: string;
	title: string;
	description: string;
	hashPath: string;
	aliases: readonly string[];
}

const STATIC_TARGETS: readonly StaticNavigationTarget[] = [
	{
		id: "chat",
		title: "Chat",
		description: "Main chat page for talking with the agent.",
		hashPath: "/",
		aliases: ["主页", "首页", "聊天", "会话", "agent 对话"],
	},
	{
		id: "automation",
		title: "Automation",
		description: "Scheduled automation tasks.",
		hashPath: "/automation",
		aliases: ["定时任务", "计划任务", "scheduler", "cron"],
	},
	{
		id: "batch-tasks",
		title: "Batch tasks",
		description: "Runs a task across multiple target directories in one batch.",
		hashPath: "/batch-tasks",
		aliases: ["批处理", "批量执行", "batch"],
	},
	{
		id: "skills",
		title: "Abilities",
		description: "Abilities page: manage skills, scenes, MCP, plugins, and ability bundles in one place.",
		hashPath: "/abilities",
		aliases: ["技能", "能力", "扩展", "skill marketplace", "技能广场", "能力页", "abilities", "能力市场"],
	},
	{
		id: "abilities",
		title: "Abilities",
		description: "Abilities page: manage skills, scenes, MCP, plugins, and ability bundles in one place.",
		hashPath: "/abilities",
		aliases: ["技能", "能力", "abilities", "能力市场"],
	},
	{
		id: "knowledge",
		title: "Knowledge base",
		description: "Knowledge base home page.",
		hashPath: "/knowledge",
		aliases: ["知识库", "kb", "knowledge"],
	},
	{
		id: "plugins",
		title: "Plugins",
		description: "Plugins now live on the Abilities page; filter by type to find them.",
		hashPath: "/abilities",
		aliases: ["插件", "plugin", "plugins"],
	},
	{
		id: "connectors",
		title: "Connectors",
		description: "Manage MCP connectors that give the AI access to external tools.",
		hashPath: "/abilities",
		aliases: ["MCP", "mcp", "MCP 管理", "连接器", "connectors"],
	},
	{
		id: "settings",
		title: "Settings",
		description: "Settings home; opens General settings by default.",
		hashPath: "/settings/general",
		aliases: ["配置", "偏好设置", "preferences"],
	},
];

/** 需要携带目录参数的目标：它进不了 STATIC_TARGETS，因为 hashPath 由输入算出来。 */
const NEW_SESSION_TARGET = {
	id: "new-session",
	title: "New session",
	description: "New session page for a project; requires cwd (the project's absolute path).",
	aliases: ["新会话", "新建对话", "new session"],
} as const;

function normalizeTarget(value: string): string {
	return value.trim().toLowerCase();
}

/**
 * `/new-session/$cwd` 的 hash 路径。
 *
 * 两层 encodeURIComponent 不是笔误：路由参数取出来时会被解码一次，页面自己还会再
 * `decodeURIComponent` 一次（见 useNewSessionPageModel）。宿主内部走
 * `navigate({ params: { cwd: encodeURIComponent(cwd) } })` 时，路由器自己补上外面
 * 那一层；这里是手写 URL，两层都得自己写，否则带空格或 `%` 的项目路径会解错。
 */
export function buildNewSessionHashPath(cwd: string): string {
	return `/new-session/${encodeURIComponent(encodeURIComponent(cwd))}`;
}

function isAbsolutePath(value: string): boolean {
	return value.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(value);
}

function isSettingsSectionVisible(section: SettingsSectionRegistration): boolean {
	if (section.id === "appearance-ui-theme") return isAppearanceUiThemeEnabled();
	// 桌宠装饰分区暂隐藏（与 PetSettingsView.showDecorationSection=false 对齐）
	if (section.id === "pet-decoration") return false;
	return true;
}

function getVisibleSettingsSections(): readonly SettingsSectionRegistration[] {
	return SETTINGS_SECTIONS.filter(isSettingsSectionVisible);
}

function getSettingsTabsByKey(): Map<string, SettingsTabRegistration> {
	return new Map(SETTINGS_TABS.map((tab) => [tab.key, tab]));
}

function getSettingsSectionsById(): Map<string, SettingsSectionRegistration> {
	return new Map(getVisibleSettingsSections().map((section) => [section.id, section]));
}

function buildSettingsHashPath(tab: string, section?: string): string {
	const search = new URLSearchParams();
	if (section) {
		search.set("section", section);
		search.set("nav", String(Date.now()));
	}
	const query = search.toString();
	return `/settings/${encodeURIComponent(tab)}${query ? `?${query}` : ""}`;
}

/**
 * 连接器已并入能力页，该页按能力条目组织、不再有可定位的 section，
 * 故不带 section/nav 查询参数——它们此处无人消费。
 */
function buildConnectorsHashPath(): string {
	return "/abilities";
}

/** 设置分类名按界面语言给出，模型转述位置时用的就是用户屏幕上的字。 */
function settingsTabTitle(tab: SettingsTabRegistration): string {
	return i18n.t(`settings:${tab.labelKey}` as never, { defaultValue: tab.label });
}

function settingsSectionTitle(section: SettingsSectionRegistration): string {
	if (!section.titleKey) return section.title;
	return i18n.t(`settings:${section.titleKey}` as never, { defaultValue: section.title });
}

function isMcpSettingsTarget(tabKey?: string, section?: SettingsSectionRegistration): boolean {
	return tabKey === "mcp" || section?.tab === "mcp";
}

function buildSettingsCatalog(): unknown {
	const settingsTabs = SETTINGS_TABS.map((tab) => ({
		id: tab.key,
		title: settingsTabTitle(tab),
		target: { type: "open", target: "settings", tab: tab.key },
		visibility: {
			...(tab.personalOnly ? { personalOnly: true } : {}),
			...(tab.requireAuth ? { requireAuth: true } : {}),
			...(tab.macOnly ? { macOnly: true } : {}),
			...(tab.windowsOnly ? { windowsOnly: true } : {}),
		},
		sections: getVisibleSettingsSections()
			.filter((section) => section.tab === tab.key)
			.map((section) => ({
				id: section.id,
				title: settingsSectionTitle(section),
				target: { type: "open", target: section.id },
			})),
	}));
	const connectorsTab = {
		id: "mcp",
		title: "Connectors",
		target: { type: "open", target: "connectors" },
		location: "Abilities → Connectors",
		sections: getVisibleSettingsSections()
			.filter((section) => section.tab === "mcp")
			.map((section) => ({
				id: section.id,
				title: settingsSectionTitle(section),
				target: { type: "open", target: section.id },
			})),
	};
	return [...settingsTabs, connectorsTab];
}

export function getOfficialNavigationHelp(): unknown {
	return {
		type: "help",
		description:
			"navigation.query help returns this catalog (read-only, no approval prompt). To open a page, use navigation.open with a target/tab/section from the catalog; do not build window.location.hash yourself.",
		operations: [
			{
				type: "help",
				action: "navigation.query",
				description: "Returns the catalog of navigable pages, settings tabs, and settings sections (read-only).",
				input: { type: "help" },
			},
			{
				type: "open",
				action: "navigation.open",
				description:
					"Opens a page. For a regular page pass target; for settings pass target=settings with tab/section, or pass a settings tab id or section id directly as target.",
				input: { type: "open", target: "models-providers" },
			},
		],
		catalog: {
			pages: [
				...STATIC_TARGETS.map((target) => ({
					id: target.id,
					title: target.title,
					description: target.description,
					aliases: [...target.aliases],
					target: { type: "open", target: target.id },
				})),
				{
					id: NEW_SESSION_TARGET.id,
					title: NEW_SESSION_TARGET.title,
					description: NEW_SESSION_TARGET.description,
					aliases: [...NEW_SESSION_TARGET.aliases],
					target: { type: "open", target: NEW_SESSION_TARGET.id, cwd: "<absolute project path>" },
				},
			],
			settings: {
				pageId: "settings",
				layout: "Settings tabs are listed on the left; the selected tab's sections are on the right.",
				usage: "When the user names a specific setting, match settings.tabs[].sections[].id first; when they name only a category, match settings.tabs[].id.",
				tabs: buildSettingsCatalog(),
			},
		},
	};
}

export function resolveOfficialNavigationOpen(input: {
	target: string;
	tab?: string;
	section?: string;
	cwd?: string;
}): {
	hashPath: string;
	resolved: unknown;
} {
	const target = normalizeTarget(input.target);
	if (target === NEW_SESSION_TARGET.id) {
		const cwd = input.cwd?.trim() ?? "";
		if (!isAbsolutePath(cwd)) {
			throw new Error(
				`Refused navigation.open before user approval: target ${JSON.stringify(NEW_SESSION_TARGET.id)} requires an absolute cwd, got ${JSON.stringify(input.cwd ?? null)}.`,
			);
		}
		return {
			hashPath: buildNewSessionHashPath(cwd),
			resolved: { kind: "new-session", id: NEW_SESSION_TARGET.id, title: NEW_SESSION_TARGET.title, cwd },
		};
	}
	const staticTarget = STATIC_TARGETS.find((candidate) => candidate.id === target);
	if (staticTarget && staticTarget.id !== "settings") {
		return {
			hashPath: staticTarget.hashPath,
			resolved: {
				kind: "page",
				id: staticTarget.id,
				title: staticTarget.title,
			},
		};
	}

	const tabsByKey = getSettingsTabsByKey();
	const sectionsById = getSettingsSectionsById();
	const sectionId = input.section ? normalizeTarget(input.section) : undefined;
	const explicitSection = sectionId ? sectionsById.get(sectionId) : undefined;
	const targetSection = sectionsById.get(target);
	const targetTab = tabsByKey.get(target);

	if (input.section && !explicitSection) {
		const sectionIds = [...getSettingsSectionsById().keys()];
		throw new Error(
			`Refused navigation.open before user approval: unknown settings section=${JSON.stringify(input.section)}. Available section ids (sample): ${sectionIds
				.slice(0, 20)
				.map((id) => JSON.stringify(id))
				.join(", ")}.`,
		);
	}

	if (target === "mcp" || isMcpSettingsTarget(input.tab ? normalizeTarget(input.tab) : undefined, explicitSection)) {
		const section = explicitSection?.tab === "mcp" ? explicitSection : undefined;
		return {
			hashPath: buildConnectorsHashPath(),
			resolved: {
				kind: section ? "connectors-section" : "connectors",
				tab: "mcp",
				tabTitle: "Connectors",
				...(section ? { section: section.id, sectionTitle: settingsSectionTitle(section) } : {}),
			},
		};
	}

	if (targetSection) {
		if (targetSection.tab === "mcp") {
			return {
				hashPath: buildConnectorsHashPath(),
				resolved: {
					kind: "connectors-section",
					tab: "mcp",
					tabTitle: "Connectors",
					section: targetSection.id,
					sectionTitle: settingsSectionTitle(targetSection),
				},
			};
		}
		const tab = tabsByKey.get(targetSection.tab);
		return {
			hashPath: buildSettingsHashPath(targetSection.tab, targetSection.id),
			resolved: {
				kind: "settings-section",
				tab: targetSection.tab,
				tabTitle: tab ? settingsTabTitle(tab) : targetSection.tab,
				section: targetSection.id,
				sectionTitle: settingsSectionTitle(targetSection),
			},
		};
	}

	if (target === "settings" || targetTab) {
		const tabKey = input.tab ? normalizeTarget(input.tab) : (targetTab?.key ?? explicitSection?.tab ?? "general");
		if (isMcpSettingsTarget(tabKey, explicitSection)) {
			const section = explicitSection?.tab === "mcp" ? explicitSection : undefined;
			return {
				hashPath: buildConnectorsHashPath(),
				resolved: {
					kind: section ? "connectors-section" : "connectors",
					tab: "mcp",
					tabTitle: "Connectors",
					...(section ? { section: section.id, sectionTitle: settingsSectionTitle(section) } : {}),
				},
			};
		}
		const tab = tabsByKey.get(tabKey);
		if (!tab) {
			const tabIds = [...tabsByKey.keys(), "mcp"];
			throw new Error(
				`Refused navigation.open before user approval: unknown settings tab=${JSON.stringify(input.tab ?? tabKey)}. Available tabs: ${tabIds
					.map((id) => JSON.stringify(id))
					.join(", ")}.`,
			);
		}
		if (explicitSection && explicitSection.tab !== tab.key) {
			throw new Error(
				`Refused navigation.open before user approval: section ${JSON.stringify(explicitSection.id)} belongs to tab ${JSON.stringify(explicitSection.tab)}, not ${JSON.stringify(tab.key)}.`,
			);
		}
		return {
			hashPath: buildSettingsHashPath(tab.key, explicitSection?.id),
			resolved: {
				kind: explicitSection ? "settings-section" : "settings-tab",
				tab: tab.key,
				tabTitle: settingsTabTitle(tab),
				...(explicitSection ? { section: explicitSection.id, sectionTitle: explicitSection.title } : {}),
			},
		};
	}

	const pageIds = [...STATIC_TARGETS.map((item) => item.id), NEW_SESSION_TARGET.id];
	const tabIds = [...tabsByKey.keys(), "mcp"];
	throw new Error(
		`Refused navigation.open before user approval: unknown target=${JSON.stringify(input.target)}. Page targets: ${pageIds
			.map((id) => JSON.stringify(id))
			.join(", ")}. Settings tabs: ${tabIds.map((id) => JSON.stringify(id)).join(", ")}.`,
	);
}

/** `resolved` 是 unknown（对插件是不透明回执），这里收窄出新会话目标以取 cwd。 */
function isNewSessionResolution(resolved: unknown): resolved is { kind: "new-session"; cwd: string } {
	if (typeof resolved !== "object" || resolved === null) return false;
	const candidate = resolved as { kind?: unknown; cwd?: unknown };
	return candidate.kind === "new-session" && typeof candidate.cwd === "string";
}

export function openOfficialHashPath(hashPath: string): void {
	window.location.hash = `#${hashPath}`;
}

export function createOfficialNavigationApi(capabilitySessionId: string): PluginOfficialApi["navigation"] {
	return {
		help: () => pluginRendererCapabilityHost.invokeOfficial(capabilitySessionId, () => getOfficialNavigationHelp()),
		resolveOpen: (input) =>
			pluginRendererCapabilityHost.invokeOfficial(capabilitySessionId, () => resolveOfficialNavigationOpen(input)),
		open: (input) =>
			pluginRendererCapabilityHost.invokeOfficial(capabilitySessionId, async () => {
				const target = resolveOfficialNavigationOpen(input);
				// 草稿必须先于跳转写入：新会话页挂载时按 cwd 恢复草稿，跳转后再写会被它盖掉。
				const draft = input.draft?.trim() ? input.draft : "";
				if (isNewSessionResolution(target.resolved)) {
					if (draft) prefillNewSessionInputDraft(target.resolved.cwd, draft);
					revealNewSessionTab(target.resolved.cwd);
				}
				openOfficialHashPath(target.hashPath);
				return { type: "open", resolved: target.resolved };
			}),
	};
}
