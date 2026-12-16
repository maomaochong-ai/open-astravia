// @vitest-environment jsdom
import type {
	LanguageState,
	InstalledPlugin,
	InstalledSkill,
	MarketplaceSource,
	OpenMarketplaceCatalog,
	OpenMarketplaceSourceSnapshot,
} from "@preload/api";
import { i18n, initI18n } from "@shared/i18n";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { resolveAbilityDetailContent } from "../lib/ability-presentation";
import { AbilitiesPageView } from "../components/AbilitiesPageView";
import { BundleMembersSection } from "../components/detail/BundleMembersSection";
import { BundleInstallDialog } from "../components/detail/BundleInstallDialog";
import { useAbilitiesModel } from "./useAbilitiesModel";

vi.mock("@shared/components/cloud-slots", () => ({ cloudEnabled: false }));
vi.mock("@shared/tour", () => ({ CapabilitiesTour: () => null }));
vi.mock("../../settings/ai-assist", () => ({ SettingsAiAssist: () => null }));
vi.mock("../components/AbilityMcpDialogs", () => ({ AbilityMcpDialogs: () => null }));
const navigation = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigation }));
// Isolate unrelated application stores, keeping real React/Jotai/i18next and ability hooks.
vi.mock("@shared/store/atoms", async () => {
	const { atom } = await import("jotai");
	return { authSignedInAtom: atom(false), languageAtom: atom("en"), pluginI18nByIdAtom: atom({}) };
});

it("keeps an installed plugin package icon visible while the marketplace is offline", async () => {
	const packageIcon = "astravia-plugin://feishu/versions/1.0.0/assets/icon.png?v=1.0.0";
	const plugin: InstalledPlugin = {
		id: "feishu",
		name: "Feishu",
		version: "1.0.0",
		activeVersion: "1.0.0",
		pluginApiVersion: "^2.0.0",
		entryUrl: "astravia-plugin://feishu/versions/1.0.0/mf-manifest.json",
		moduleFederation: { remoteName: "feishu", expose: "./plugin" },
		styleUrls: [],
		permissions: [],
		grantedPermissions: [],
		allowedNetworkHosts: [],
		allowedBrowserHosts: [],
		declaredCommands: [],
		grantedCommandNames: [],
		defaultLocale: "zh-CN",
		locales: {},
		enabled: true,
		required: false,
		installedAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		source: "archive",
		trustLevel: "official",
		rootPath: "C:/plugins/feishu/versions/1.0.0",
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			abilities: {
				getLedger: async () => ({}),
				listLocalPresentations: async () => ({ "plugin:feishu": { icon: packageIcon } }),
				getOpenMcpSetupStatus: async () => ({}),
				listOpenMarketplaces: async () => ({ sources: [], snapshots: [], abilities: [], failedSourceIds: [] }),
				refreshOpenMarketplaces: async () => {
					throw new Error("offline");
				},
				onOpenMarketplacesUpdated: () => () => undefined,
			},
			skills: { getMarketManifest: async () => ({}), list: async () => [] },
			plugins: { listAll: async () => [plugin] },
			mcp: { get: async () => ({ mcpServers: {} }) },
		},
	});
	initI18n();

	const { result } = renderHook(() => useAbilitiesModel({ initialScope: "mine" }));
	await waitFor(() => expect(result.current.loading).toBe(false));

	expect(result.current.items).toMatchObject([{ slug: "feishu", installed: true, icon: packageIcon }]);
});

it("keeps bundle-only members out of discovery and its banner while preserving details, selection, localization and installed management", async () => {
	const repository = "https://github.com/example/market";
	const source: MarketplaceSource = {
		id: "bundle-source", name: "Bundles", type: "github", repository, archiveUrl: `${repository}/archive/main.zip`, ref: "main",
		enabled: true, builtin: false, autoUpdate: false, priority: 100, createdAt: "2026-08-30", updatedAt: "2026-08-30",
	};
	const base = {
		description: "", version: "2.0.0", configVersion: 1, author: "", license: "", category: "Social", icon: "", tags: [],
		origin: { kind: "github-marketplace" as const, sourceId: source.id, marketplace: "test", marketplaceVersion: "2", repository },
	};
	const snapshot: OpenMarketplaceSourceSnapshot = {
		source, sourceId: source.id, marketplaceVersion: "2", repository, syncedAt: "2026-08-30", stale: false,
		abilities: [
			{ ...base, type: "bundle", slug: "research", name: "Research", listed: true, config: { members: [
				{ type: "skill", slug: "guide", name: "Guide", icon: "", version: "2.0.0", exists: true },
				{ type: "mcp", slug: "search", name: "Search", icon: "", version: "2.0.0", exists: true },
			] }, detail: { i18n: { zh: { name: "调研" } } } },
			{ ...base, type: "skill", slug: "guide", name: "Guide", listed: false, config: {}, detail: { content: "English guide", i18n: { zh: { name: "检索指南", content: "中文指南" } } } },
			{ ...base, type: "mcp", slug: "search", name: "Search", listed: false, config: { mcp: { command: "uvx" }, mcp_parameters: [{ key: "TOKEN", label: "Token", secret: true, required: true }] }, detail: {} },
		],
	};
	const catalog: OpenMarketplaceCatalog = { sources: [source], snapshots: [snapshot], abilities: snapshot.abilities, failedSourceIds: [] };
	let installed: Record<string, InstalledSkill> = {};
	Object.defineProperty(window, "astravia", { configurable: true, value: {
		abilities: {
			getLedger: async () => ({}), listLocalPresentations: async () => ({}), getOpenMcpSetupStatus: async () => ({}),
			listOpenMarketplaces: async () => structuredClone(catalog), refreshOpenMarketplaces: async () => structuredClone(catalog),
			onOpenMarketplacesUpdated: () => () => undefined,
		},
		skills: { getMarketManifest: async () => installed, list: async () => [] }, plugins: { listAll: async () => [] },
		mcp: { get: async () => ({ mcpServers: {} }) },
	} });
	initI18n();
	await i18n.changeLanguage("en");
	const { result } = renderHook(() => useAbilitiesModel());
	await waitFor(() => expect(result.current.refreshing).toBe(false));
	const guideId = "github:bundle-source:skill:guide";
	const bundleId = "github:bundle-source:bundle:research";
	expect(result.current.items.filter((item) => item.fromMarket).map((item) => item.id)).toEqual([bundleId]);
	expect(result.current.bannerIcons.map((item) => item.id)).toEqual([bundleId]);
	const bundle = result.current.findById(bundleId);
	if (!bundle || bundle.type !== "bundle") throw new Error("Bundle missing");
	expect(bundle.memberItems.map((item) => item.slug)).toEqual(["guide", "search"]);
	expect(bundle.memberItems[1].market?.config).toMatchObject({ mcp_parameters: [{ key: "TOKEN", secret: true, required: true }] });
	const members = render(<BundleMembersSection item={bundle} />);
	await userEvent.click(screen.getByRole("button", { name: /Guide/ }));
	expect(navigation).toHaveBeenLastCalledWith({ to: "/abilities", search: { detail: guideId } });
	members.unmount();
	const confirm = vi.fn();
	const dialog = render(<BundleInstallDialog bundle={bundle} open onOpenChange={() => undefined} onConfirm={confirm} />);
	await userEvent.click(screen.getByRole("checkbox", { name: /Search/ }));
	await userEvent.click(screen.getByRole("button", { name: /Install 1/ }));
	expect(confirm.mock.calls[0][0].map((item: { id: string }) => item.id)).toEqual([guideId]);
	dialog.unmount();
	act(() => result.current.setSearchQuery("Guide"));
	expect(result.current.items).toHaveLength(0);
	await act(async () => { await i18n.changeLanguage("zh"); });
	await waitFor(() => expect(result.current.findById(guideId)?.title).toBe("检索指南"));
	expect(resolveAbilityDetailContent(result.current.findById(guideId)?.market?.detail, "zh").content).toBe("中文指南");
	await waitFor(() => expect(result.current.refreshing).toBe(false));
	installed = { guide: { name: "guide", version: "1.0.0", installedAt: "2026-08-30", enabled: false, source: "market", type: "skill" } };
	// Supply the stable source identity of an already installed member, as recorded before unlisting.
	window.astravia.abilities.getLedger = async () => ({ "skill:guide": { type: "skill", version: "1.0.0", configVersion: 1, installedAt: "2026-08-30", origin: base.origin, catalogId: guideId, slug: "guide" } });
	act(() => { result.current.setSearchQuery(""); result.current.setScope("mine"); result.current.refresh(); });
	await waitFor(() => expect(result.current.findById(guideId)).toMatchObject({ id: guideId, installed: true, enabled: false, needsUpdate: true }));
	expect(result.current.items.filter((item) => item.id === guideId)).toHaveLength(0);
	act(() => result.current.setScope("discover"));
	expect(result.current.items.filter((item) => item.fromMarket).map((item) => item.id)).toEqual([bundleId]);
	// Independently listing the same package changes visibility, not its catalog identity.
	snapshot.abilities = snapshot.abilities.map((item) => item.slug === "guide" ? { ...item, listed: true } : item);
	act(() => result.current.refresh());
	await waitFor(() => expect(result.current.items.some((item) => item.id === guideId)).toBe(true));
	expect(result.current.findById(guideId)).toMatchObject({ installed: true, enabled: false, needsUpdate: true });
	await act(async () => { await i18n.changeLanguage("en"); });
});

it("follows the application language broadcast for cached GitHub names, descriptions, groups, search and details", async () => {
	const repository = "https://github.com/example/abilities";
	const source: MarketplaceSource = {
		id: "official", name: "Official", type: "github", repository,
		archiveUrl: `${repository}/archive/refs/heads/main.zip`, ref: "main",
		enabled: true, builtin: true, autoUpdate: false, priority: 100,
		createdAt: "2026-08-30T00:00:00.000Z", updatedAt: "2026-08-30T00:00:00.000Z",
	};
	const snapshot: OpenMarketplaceSourceSnapshot = {
		source, sourceId: source.id, marketplaceVersion: "2026.08.30", repository, stale: false,
		syncedAt: source.updatedAt,
		abilities: [{
			type: "mcp", slug: "xiaohongshu-mcp", name: "Xiaohongshu MCP", description: "Search social content",
			version: "1.0.0", configVersion: 1, license: "", author: "", icon: "", category: "Social", tags: [],
			categoryI18n: { "zh-CN": "社交", en: "Social" },
			config: { mcp: { type: "http", url: "https://example.com/mcp" } },
			origin: { kind: "github-marketplace", sourceId: source.id, marketplace: "example-marketplace", marketplaceVersion: "2026.08.30", repository },
			detail: {
				blocks: [{ type: "hero", title: "English detail" }],
				i18n: { zh: { name: "小红书 MCP", description: "搜索小红书内容", blocks: [{ type: "hero", title: "中文详情" }] } },
			},
		}],
	};
	const listOpenMarketplaces = async (): Promise<OpenMarketplaceCatalog> => {
		return { sources: [source], snapshots: [snapshot], abilities: snapshot.abilities, failedSourceIds: [] };
	};
	const refreshOpenMarketplaces = vi.fn(async () => { throw new Error("offline"); });
	let languageChanged!: (state: LanguageState) => void;
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			i18n: {
				initialState: { preference: "en", language: "en" },
				onLanguageChanged: (listener: typeof languageChanged) => { languageChanged = listener; return () => undefined; },
			},
			abilities: {
				getLedger: async () => ({}), listLocalPresentations: async () => ({}), getOpenMcpSetupStatus: async () => ({}), listOpenMarketplaces,
				refreshOpenMarketplaces,
				onOpenMarketplacesUpdated: () => () => undefined,
			},
			skills: { getMarketManifest: async () => ({}), list: async () => [] },
			plugins: { listAll: async () => [] },
			mcp: { get: async () => ({ mcpServers: {} }) },
		},
	});
	initI18n();
	const { result } = renderHook(() => useAbilitiesModel());
	await waitFor(() => expect(result.current.refreshing).toBe(false));
	const itemId = "github:official:mcp:xiaohongshu-mcp";
	expect(result.current.findById(itemId)).toMatchObject({ title: "Xiaohongshu MCP", description: "Search social content" });
	const categoryIds = result.current.groups.map((group) => group.category);
	render(<AbilitiesPageView model={result.current} />);
	// 单独一项的分类并入「其他」，公开分区只剩一个分组时不再显示分组标题。
	expect(categoryIds).toEqual(["__other__"]);
	expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
	expect(screen.getByRole("heading", { level: 3, name: "Xiaohongshu MCP" })).toBeTruthy();
	act(() => result.current.setSearchQuery("小红书"));
	expect(result.current.items).toHaveLength(0);

	act(() => languageChanged({ preference: "zh", language: "zh" }));
	await waitFor(() => expect(result.current.items).toMatchObject([{ id: itemId, title: "小红书 MCP", description: "搜索小红书内容" }]));
	expect(result.current.findById(itemId)?.category).toBe("Social");
	let item = result.current.findById(itemId);
	expect(resolveAbilityDetailContent(item?.detail ?? item?.market?.detail, i18n.language)).toMatchObject({
		name: "小红书 MCP", description: "搜索小红书内容", blocks: [{ type: "hero", title: "中文详情" }],
	});
	await waitFor(() => expect(result.current.refreshing).toBe(false));

	act(() => languageChanged({ preference: "en", language: "en" }));
	await waitFor(() => expect(result.current.items).toHaveLength(0));
	act(() => result.current.setSearchQuery("social content"));
	expect(result.current.items).toMatchObject([{ id: itemId, title: "Xiaohongshu MCP", description: "Search social content" }]);
	item = result.current.findById(itemId);
	expect(resolveAbilityDetailContent(item?.detail ?? item?.market?.detail, i18n.language).blocks).toEqual([{ type: "hero", title: "English detail" }]);
	await waitFor(() => expect(result.current.refreshing).toBe(false));
	act(() => languageChanged({ preference: "system", language: "zh" }));
	await waitFor(() => expect(result.current.findById(itemId)?.title).toBe("小红书 MCP"));
	await waitFor(() => expect(result.current.refreshing).toBe(false));
	expect(refreshOpenMarketplaces).not.toHaveBeenCalled();
	act(() => result.current.setSearchQuery(""));
	expect(result.current.groups.map((group) => group.category)).toEqual(categoryIds);
});

it("seeds the search keyword from an external deep link and lets the page take over afterwards", async () => {
	const repository = "https://github.com/example/deeplink";
	const source: MarketplaceSource = {
		id: "deeplink", name: "Deeplink", type: "github", repository,
		archiveUrl: `${repository}/archive/main.zip`, ref: "main",
		enabled: true, builtin: false, autoUpdate: false, priority: 100,
		createdAt: "2026-08-30T00:00:00.000Z", updatedAt: "2026-08-30T00:00:00.000Z",
	};
	const base = {
		type: "mcp" as const, description: "", version: "1.0.0", configVersion: 1, author: "", license: "",
		category: "Social", icon: "", tags: [], config: { mcp: { type: "http" as const, url: "https://example.com/mcp" } },
		origin: { kind: "github-marketplace" as const, sourceId: source.id, marketplace: "deeplink", marketplaceVersion: "1", repository },
		detail: {},
	};
	const snapshot: OpenMarketplaceSourceSnapshot = {
		source, sourceId: source.id, marketplaceVersion: "1", repository, syncedAt: source.updatedAt, stale: false,
		abilities: [
			{ ...base, slug: "notion-mcp", name: "Notion" },
			{ ...base, slug: "figma-mcp", name: "Figma" },
		],
	};
	const catalog: OpenMarketplaceCatalog = { sources: [source], snapshots: [snapshot], abilities: snapshot.abilities, failedSourceIds: [] };
	Object.defineProperty(window, "astravia", { configurable: true, value: {
		abilities: {
			getLedger: async () => ({}), listLocalPresentations: async () => ({}), getOpenMcpSetupStatus: async () => ({}),
			listOpenMarketplaces: async () => structuredClone(catalog), refreshOpenMarketplaces: async () => structuredClone(catalog),
			onOpenMarketplacesUpdated: () => () => undefined,
		},
		skills: { getMarketManifest: async () => ({}), list: async () => [] },
		plugins: { listAll: async () => [] },
		mcp: { get: async () => ({ mcpServers: {} }) },
	} });
	initI18n();
	await i18n.changeLanguage("en");

	const { result } = renderHook(() => useAbilitiesModel({ initialSearchQuery: "Notion" }));
	await waitFor(() => expect(result.current.refreshing).toBe(false));
	expect(result.current.searchQuery).toBe("Notion");
	await waitFor(() => expect(result.current.items.map((item) => item.title)).toEqual(["Notion"]));

	// 播种之后由页面状态接管：清空搜索框应恢复整表，而不是被 URL 值粘住。
	act(() => result.current.setSearchQuery(""));
	await waitFor(() => expect(result.current.items.map((item) => item.title).sort()).toEqual(["Figma", "Notion"]));

	// 未带 q 的深链不应残留上一次的搜索词。
	const plain = renderHook(() => useAbilitiesModel());
	await waitFor(() => expect(plain.result.current.refreshing).toBe(false));
	expect(plain.result.current.searchQuery).toBe("");
	// 缺省仍落在「发现」。
	expect(plain.result.current.scope).toBe("discover");

	// Command Menu 里列出的都是已装能力，深链要能直接落到「我的」分区。
	const mine = renderHook(() => useAbilitiesModel({ initialSearchQuery: "Notion", initialScope: "mine" }));
	await waitFor(() => expect(mine.result.current.refreshing).toBe(false));
	expect(mine.result.current.scope).toBe("mine");
});

it("renders abilities in a flat grid by default when ENABLE_ABILITY_CATEGORIES is false", async () => {
	const repository = "https://github.com/example/flat";
	const source: MarketplaceSource = {
		id: "flat-source", name: "Flat", type: "github", repository,
		archiveUrl: `${repository}/archive/main.zip`, ref: "main",
		enabled: true, builtin: false, autoUpdate: false, priority: 100,
		createdAt: "2026-08-30T00:00:00.000Z", updatedAt: "2026-08-30T00:00:00.000Z",
	};
	const snapshot: OpenMarketplaceSourceSnapshot = {
		source, sourceId: source.id, marketplaceVersion: "1", repository, syncedAt: source.updatedAt, stale: false,
		abilities: [
			{ type: "skill", slug: "skill-a", name: "Skill A", description: "", icon: "", version: "1.0.0", configVersion: 1, author: "", license: "", category: "CategoryA", tags: [], config: {}, detail: {}, origin: { kind: "github-marketplace", sourceId: source.id, marketplace: "flat", marketplaceVersion: "1", repository } },
			{ type: "skill", slug: "skill-b", name: "Skill B", description: "", icon: "", version: "1.0.0", configVersion: 1, author: "", license: "", category: "CategoryB", tags: [], config: {}, detail: {}, origin: { kind: "github-marketplace", sourceId: source.id, marketplace: "flat", marketplaceVersion: "1", repository } },
		],
	};
	const catalog: OpenMarketplaceCatalog = { sources: [source], snapshots: [snapshot], abilities: snapshot.abilities, failedSourceIds: [] };
	Object.defineProperty(window, "astravia", { configurable: true, value: {
		abilities: {
			getLedger: async () => ({}), listLocalPresentations: async () => ({}), getOpenMcpSetupStatus: async () => ({}),
			listOpenMarketplaces: async () => structuredClone(catalog), refreshOpenMarketplaces: async () => structuredClone(catalog),
			onOpenMarketplacesUpdated: () => () => undefined,
		},
		skills: { getMarketManifest: async () => ({}), list: async () => [] },
		plugins: { listAll: async () => [] },
		mcp: { get: async () => ({ mcpServers: {} }) },
	} });
	initI18n();
	const { result } = renderHook(() => useAbilitiesModel());
	await waitFor(() => expect(result.current.refreshing).toBe(false));
	const view = render(<AbilitiesPageView model={result.current} />);
	expect(screen.queryByRole("heading", { name: "CategoryA" })).toBeNull();
	expect(screen.queryByRole("heading", { name: "CategoryB" })).toBeNull();
	// 卡片标题是 h3；banner 也会展示同一件能力（用 p），所以按标题层级断言，避免与 banner 撞名。
	expect(screen.getByRole("heading", { level: 3, name: "Skill A" })).toBeTruthy();
	expect(screen.getByRole("heading", { level: 3, name: "Skill B" })).toBeTruthy();
	view.unmount();
});

it("filters the list by type through the filter popover and clears it from the empty state", async () => {
	const repository = "https://github.com/example/filter";
	const source: MarketplaceSource = {
		id: "filter-source", name: "Filter", type: "github", repository,
		archiveUrl: `${repository}/archive/main.zip`, ref: "main",
		enabled: true, builtin: false, autoUpdate: false, priority: 100,
		createdAt: "2026-09-24T00:00:00.000Z", updatedAt: "2026-09-24T00:00:00.000Z",
	};
	const origin = { kind: "github-marketplace" as const, sourceId: source.id, marketplace: "filter", marketplaceVersion: "1", repository };
	const base = { description: "", icon: "", version: "1.0.0", configVersion: 1, author: "", license: "", category: "General", tags: [], detail: {}, origin };
	const snapshot: OpenMarketplaceSourceSnapshot = {
		source, sourceId: source.id, marketplaceVersion: "1", repository, syncedAt: source.updatedAt, stale: false,
		abilities: [
			{ ...base, type: "skill", slug: "skill-a", name: "Skill A", config: {} },
			{ ...base, type: "skill", slug: "skill-b", name: "Skill B", config: {} },
			{ ...base, type: "mcp", slug: "mcp-a", name: "Mcp A", config: { mcp: { type: "http", url: "https://example.com/mcp" } } },
		],
	};
	const catalog: OpenMarketplaceCatalog = { sources: [source], snapshots: [snapshot], abilities: snapshot.abilities, failedSourceIds: [] };
	Object.defineProperty(window, "astravia", { configurable: true, value: {
		abilities: {
			getLedger: async () => ({}), listLocalPresentations: async () => ({}), getOpenMcpSetupStatus: async () => ({}),
			listOpenMarketplaces: async () => structuredClone(catalog), refreshOpenMarketplaces: async () => structuredClone(catalog),
			onOpenMarketplacesUpdated: () => () => undefined,
		},
		skills: { getMarketManifest: async () => ({}), list: async () => [] },
		plugins: { listAll: async () => [] },
		mcp: { get: async () => ({ mcpServers: {} }) },
	} });
	initI18n();
	await i18n.changeLanguage("en");
	const user = userEvent.setup();

	const { result } = renderHook(() => useAbilitiesModel());
	await waitFor(() => expect(result.current.refreshing).toBe(false));
	await waitFor(() => expect(result.current.typeCounts).toMatchObject({ skill: 2, mcp: 1, plugin: 0 }));

	const view = render(<AbilitiesPageView model={result.current} />);
	await user.click(screen.getByRole("button", { name: "Filter" }));
	expect(screen.getByRole("menuitemcheckbox", { name: /Plugin/ }).hasAttribute("data-disabled")).toBe(true);
	await user.click(screen.getByRole("menuitemcheckbox", { name: /MCP/ }));
	await waitFor(() => expect(result.current.items.map((item) => item.title)).toEqual(["Mcp A"]));
	// 类型计数不随类型筛选变化，勾掉之后仍知道其它类型有多少。
	expect(result.current.typeCounts).toMatchObject({ skill: 2, mcp: 1 });
	await user.keyboard("{Escape}");

	act(() => result.current.setFilter({ types: ["mcp"], provenance: "market" }));
	act(() => result.current.setScope("mine"));
	expect(result.current.filter).toEqual({ types: ["mcp"], provenance: "all" });

	act(() => result.current.setScope("discover"));
	act(() => result.current.setSearchQuery("Skill"));
	view.rerender(<AbilitiesPageView model={result.current} />);
	expect(result.current.items).toHaveLength(0);
	expect(screen.getByText("Nothing matches the current filters. Try clearing them")).toBeTruthy();
	await user.click(screen.getByRole("button", { name: "Clear filters" }));
	await waitFor(() => expect(result.current.items.map((item) => item.title).sort()).toEqual(["Skill A", "Skill B"]));
	view.unmount();
});

it("lists the built-in video generation plugin on the abilities page", async () => {
	const plugin: InstalledPlugin = {
		id: "video-gen",
		name: "%plugin.name%",
		version: "0.1.0",
		activeVersion: "0.1.0",
		pluginApiVersion: "^2.0.0",
		entryUrl: "astravia-plugin://video-gen/dist/mf-manifest.json?v=0.1.0",
		moduleFederation: { remoteName: "video_gen", expose: "./plugin" },
		styleUrls: [],
		permissions: [],
		grantedPermissions: [],
		allowedNetworkHosts: [],
		allowedBrowserHosts: [],
		declaredCommands: [],
		grantedCommandNames: [],
		defaultLocale: "zh",
		locales: {
			zh: { "plugin.name": "视频生成", "plugin.description": "视频生成插件" },
			en: { "plugin.name": "Video Generation", "plugin.description": "Video generation plugin" },
		},
		description: "%plugin.description%",
		enabled: true,
		required: false,
		installedAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		source: "system",
		trustLevel: "official",
		rootPath: "C:/staging/video-gen",
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			abilities: {
				getLedger: async () => ({}),
				listLocalPresentations: async () => ({}),
				getOpenMcpSetupStatus: async () => ({}),
				listOpenMarketplaces: async () => ({ sources: [], snapshots: [], abilities: [], failedSourceIds: [] }),
				refreshOpenMarketplaces: async () => ({ sources: [], snapshots: [], abilities: [], failedSourceIds: [] }),
				onOpenMarketplacesUpdated: () => () => undefined,
			},
			skills: { getMarketManifest: async () => ({}), list: async () => [] },
			plugins: { listAll: async () => [plugin] },
			mcp: { get: async () => ({ mcpServers: {} }) },
		},
	});
	initI18n();

	const { result } = renderHook(() => useAbilitiesModel());
	await waitFor(() => expect(result.current.loading).toBe(false));

	const item = result.current.items.find((candidate) => candidate.slug === "video-gen");
	expect(item).toMatchObject({
		type: "plugin",
		title: "Video Generation",
		isBuiltin: true,
		installed: true,
		enabled: true,
	});
	expect(result.current.groups.map((group) => group.category)).toContain("__astravia_builtin__");
});
