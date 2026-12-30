import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import type { AbilityItem, PluginAbility, SkillAbility } from "../types";
import { countAbilitiesByType, filterAbilityCatalog, queryAbilityCatalog } from "./ability-catalog-query";
import { buildMcpAbilities } from "./build-ability-items";

function ability(index: number, overrides: Partial<SkillAbility> = {}): SkillAbility {
	const slug = `ability-${String(index).padStart(3, "0")}`;
	return {
		id: `skill:${slug}`,
		slug,
		type: "skill",
		catalogSource: { kind: "server", id: "server" },
		title: `Ability ${String(index).padStart(3, "0")}`,
		description: "",
		category: "General",
		tags: [],
		author: "",
		license: "MIT",
		version: "1.0.0",
		installed: false,
		enabled: false,
		readonly: false,
		needsUpdate: false,
		setupRequired: false,
		busy: false,
		downloadCount: 0,
		isCustom: false,
		isBuiltin: false,
		fromMarket: true,
		searchTerms: [slug, `keyword-${index}`],
		...overrides,
	};
}

function pluginAbility(index: number, overrides: Partial<PluginAbility> = {}): PluginAbility {
	const slug = `plugin-${String(index).padStart(3, "0")}`;
	return {
		id: `plugin:${slug}`,
		slug,
		type: "plugin",
		catalogSource: { kind: "server", id: "server" },
		title: `Plugin ${String(index).padStart(3, "0")}`,
		description: "",
		category: "General",
		tags: [],
		author: "",
		license: "MIT",
		version: "1.0.0",
		installed: false,
		enabled: false,
		readonly: false,
		needsUpdate: false,
		setupRequired: false,
		busy: false,
		downloadCount: 0,
		isCustom: false,
		isBuiltin: false,
		fromMarket: true,
		searchTerms: [slug],
		plugin: null,
		permissions: [],
		grantedPermissions: [],
		commands: [],
		grantedCommands: [],
		...overrides,
	};
}

function communityPlugin(index: number, overrides: Partial<PluginAbility> = {}): PluginAbility {
	const slug = `community-${String(index).padStart(3, "0")}`;
	return pluginAbility(index, {
		slug,
		id: `plugin:${slug}`,
		title: `Community ${String(index).padStart(3, "0")}`,
		catalogSource: {
			kind: "github",
			id: "astravia-community",
			name: "Astravia Community",
			repository: "https://github.com/example/community",
			community: true,
		},
		communityTrust: "unreviewed",
		searchTerms: [slug, "community-keyword"],
		...overrides,
	});
}

function isCommunitySource(item: AbilityItem): boolean {
	return item.catalogSource.kind === "github" && item.catalogSource.community === true;
}

describe("queryAbilityCatalog", () => {
	it("shows official and builtin abilities at once, and only pages the community group at the end", () => {
		const official = Array.from({ length: 40 }, (_, index) => ability(index));
		const builtin = Array.from({ length: 12 }, (_, index) =>
			ability(500 + index, {
				category: "",
				catalogSource: { kind: "builtin", id: "builtin" },
				isBuiltin: true,
				fromMarket: false,
				installed: true,
			}),
		);
		const community = Array.from({ length: 125 }, (_, index) => communityPlugin(index));

		const page = queryAbilityCatalog([...official, ...builtin, ...community], { scope: "discover", limit: 24 });

		expect(page.items.filter((item) => item.isBuiltin)).toHaveLength(12);
		expect(page.items.filter((item) => item.isBuiltin || !isCommunitySource(item))).toHaveLength(52);
		expect(page.items.filter((item) => !item.isBuiltin && isCommunitySource(item))).toHaveLength(24);
		expect(page.hiddenCount).toBe(101);
		// 末尾追加：再加载一段时前面的条目位置不变。
		const more = queryAbilityCatalog([...official, ...builtin, ...community], { scope: "discover", limit: 84 });
		expect(more.items.slice(0, page.items.length).map((item) => item.id)).toEqual(page.items.map((item) => item.id));
		expect(more.hiddenCount).toBe(41);
	});

	it("sorts verified community plugins before unreviewed and keeps our own in the official groups", () => {
		const verified = communityPlugin(1, { communityTrust: "verified", title: "B verified" });
		const unreviewed = communityPlugin(2, { title: "A unreviewed" });
		const official = communityPlugin(3, { communityTrust: "official", title: "C ours" });

		const page = queryAbilityCatalog([unreviewed, official, verified], { scope: "discover", limit: 24 });

		expect(page.items.map((item) => item.slug)).toEqual(["community-003", "community-001", "community-002"]);
	});

	it("limits personal scope to universal skills and manually installed abilities, excluding market abilities and builtins", () => {
		const installedMarket = ability(1, { installed: true, title: "A Installed Market", fromMarket: true });
		const uninstalledMarket = ability(2, { installed: false, title: "B Uninstalled Market", fromMarket: true });
		const genericAgentSkill = ability(3, {
			installed: true,
			isBuiltin: false,
			fromMarket: false,
			skillSource: "agents-user",
			catalogSource: { kind: "local", id: "local" },
			title: "C Generic Agent Skill",
		});
		const customImportedSkill = ability(4, {
			installed: true,
			isBuiltin: false,
			isCustom: true,
			fromMarket: false,
			catalogSource: { kind: "local", id: "local" },
			title: "D Custom Imported Skill",
		});
		const builtinSkill = ability(5, {
			installed: true,
			isBuiltin: true,
			fromMarket: false,
			catalogSource: { kind: "builtin", id: "builtin" },
			title: "E Builtin Skill",
		});
		const manualPlugin = pluginAbility(6, {
			title: "F Manual Plugin",
			fromMarket: false,
			installed: true,
			isCustom: true,
			isBuiltin: false,
			catalogSource: { kind: "server", id: "server" },
			plugin: {
				id: "manual-plugin",
				name: "Manual Plugin",
				version: "1.0.0",
				activeVersion: "1.0.0",
				source: "archive",
			} as unknown as PluginAbility["plugin"],
		});
		const marketPlugin = pluginAbility(7, {
			title: "G Market Plugin",
			fromMarket: true,
			installed: true,
			isCustom: false,
			isBuiltin: false,
			catalogSource: {
				kind: "github",
				id: "official",
				name: "Official",
				repository: "https://github.com/example/official",
			},
			plugin: {
				id: "market-plugin",
				name: "Market Plugin",
				version: "1.0.0",
				activeVersion: "1.0.0",
				source: "remote",
			} as unknown as PluginAbility["plugin"],
		});

		const allAbilities = [
			installedMarket,
			uninstalledMarket,
			genericAgentSkill,
			customImportedSkill,
			builtinSkill,
			manualPlugin,
			marketPlugin,
		];

		const personalPage = queryAbilityCatalog(allAbilities, { scope: "mine", limit: 24 });

		// 个人：只展示通用 skill 和手动安装的能力（含本地插件、自定义 skill，排除市场能力与内置能力）
		expect(personalPage.items.map((item) => item.id)).toEqual([
			customImportedSkill.id,
			manualPlugin.id,
			genericAgentSkill.id,
		]);

		const publicPage = queryAbilityCatalog(allAbilities, { scope: "discover", limit: 24 });

		// 公开：展示市场能力（不论是否已安装）与 Astravia 内置能力，排除本地未上架的个人技能与手动插件
		expect(publicPage.items.map((item) => item.id)).toEqual([
			installedMarket.id,
			uninstalledMarket.id,
			builtinSkill.id,
			marketPlugin.id,
		]);
	});

	it("keeps own abilities before the limited universal skills in personal", () => {
		const local = { installed: true, fromMarket: false, catalogSource: { kind: "local", id: "local" } } as const;
		const universal = Array.from({ length: 70 }, (_, index) =>
			ability(index, { ...local, skillSource: "agents-user", title: `A ${index}` }),
		);
		const own = ability(100, { ...local, isCustom: true, title: "Z Own" });

		const page = queryAbilityCatalog([...universal, own], { scope: "mine", limit: 10 });

		expect(page.items).toHaveLength(11);
		expect(page.items[0]?.id).toBe(own.id);
		expect(page.hiddenCount).toBe(60);
	});

	it("filters locally by keyword, category, type and source", () => {
		const github = ability(1, {
			category: "Design",
			catalogSource: {
				kind: "github",
				id: "community",
				name: "Community",
				repository: "https://github.com/example/community",
			},
			origin: {
				kind: "github-marketplace",
				sourceId: "community",
				marketplace: "community",
				marketplaceVersion: "1.0.0",
				repository: "https://github.com/example/community",
			},
		});
		const server = ability(2, { category: "Design" });

		const page = queryAbilityCatalog([server, github], {
			scope: "discover",
			keyword: "keyword-1",
			category: "Design",
			types: ["skill"],
			sourceIds: ["community"],
			limit: 60,
		});

		expect(page.items.map((item) => item.id)).toEqual([github.id]);
	});

	it("sorts deterministically and limits mine to installed personal abilities", () => {
		const second = ability(2, {
			installed: true,
			title: "Same",
			fromMarket: false,
			catalogSource: { kind: "local", id: "local" },
			isCustom: true,
		});
		const first = ability(1, {
			installed: true,
			title: "Same",
			fromMarket: false,
			catalogSource: { kind: "local", id: "local" },
			isCustom: true,
		});

		const page = queryAbilityCatalog([second, ability(3), first], {
			scope: "mine",
			limit: 60,
		});

		expect(page.items.map((item) => item.id)).toEqual([first.id, second.id]);
	});

	it("does not synthesize retired built-in MCP entries in discover", () => {
		const t = ((key: string) => key) as unknown as TFunction<"settings">;
		const presets = buildMcpAbilities(
			[],
			{
				ledger: {},
				skillManifest: {},
				localSkills: [],
				plugins: [],
				mcpConfig: { mcpServers: {} },
				oauthAuthByName: {},
				mcpSetupStatus: {},
				busyIds: new Set<string>(),
			},
			t,
		);

		const page = queryAbilityCatalog(presets, { scope: "discover", limit: 60 });

		expect(page.items).toEqual([]);
	});

	it("keeps discover ordering stable when installation state changes", () => {
		const popular = ability(1, { downloadCount: 100 });
		const other = ability(2, { downloadCount: 10, installed: true, needsUpdate: true, setupRequired: true });

		const before = queryAbilityCatalog([other, popular], { scope: "discover", limit: 60 });
		const after = queryAbilityCatalog(
			[
				{ ...other, installed: false, needsUpdate: false, setupRequired: false },
				{ ...popular, installed: true },
			],
			{ scope: "discover", limit: 60 },
		);

		expect(before.items.map((item) => item.id)).toEqual([popular.id, other.id]);
		expect(after.items.map((item) => item.id)).toEqual([popular.id, other.id]);
	});

	it("does not let GitHub download counts reorder skills and MCPs behind plugins", () => {
		const catalogSource = { kind: "github", id: "official", name: "Official", repository: "" } as const;
		const skill = ability(1, { catalogSource, title: "A skill" });
		const plugin = pluginAbility(2, { catalogSource, title: "B plugin", downloadCount: 103 });

		const page = queryAbilityCatalog([plugin, skill], { scope: "discover", limit: 60 });

		expect(page.items.map((item) => item.id)).toEqual([skill.id, plugin.id]);
	});

	it("filters by type and treats an empty type list as no filter", () => {
		const skill = ability(1);
		const plugin = pluginAbility(2);
		const otherPlugin = pluginAbility(3);

		const onlyPlugins = queryAbilityCatalog([skill, plugin, otherPlugin], {
			scope: "discover",
			types: ["plugin"],
			limit: 60,
		});
		const none = queryAbilityCatalog([skill, plugin, otherPlugin], {
			scope: "discover",
			types: [],
			limit: 60,
		});

		expect(onlyPlugins.items.map((item) => item.id).sort()).toEqual([otherPlugin.id, plugin.id].sort());
		expect(none.items).toHaveLength(3);
	});

	it("filters discover by provenance including community", () => {
		const market = Array.from({ length: 70 }, (_, index) => ability(index, { downloadCount: 1000 - index }));
		const builtin = Array.from({ length: 3 }, (_, index) =>
			ability(500 + index, {
				catalogSource: { kind: "builtin", id: "builtin" },
				isBuiltin: true,
				fromMarket: false,
				installed: true,
			}),
		);
		const community = [communityPlugin(1), communityPlugin(2, { communityTrust: "verified" })];
		const official = communityPlugin(3, { communityTrust: "official" });
		const all = [...market, ...builtin, ...community, official];

		const onlyMarket = queryAbilityCatalog(all, { scope: "discover", provenance: "market", limit: 60 });
		const onlyBuiltin = queryAbilityCatalog(all, { scope: "discover", provenance: "builtin", limit: 60 });
		const onlyCommunity = queryAbilityCatalog(all, { scope: "discover", provenance: "community", limit: 60 });
		const unfiltered = queryAbilityCatalog(all, { scope: "discover", provenance: "all", limit: 60 });

		expect(onlyMarket.items.some((item) => item.isBuiltin)).toBe(false);
		expect(onlyMarket.items.map((item) => item.slug)).toContain("community-003");
		expect(onlyMarket.items.map((item) => item.slug)).not.toContain("community-001");
		expect(onlyMarket.items.map((item) => item.slug)).not.toContain("community-002");
		expect(onlyMarket.items).toHaveLength(71);
		expect(onlyBuiltin.items.map((item) => item.id)).toEqual(builtin.map((item) => item.id));
		// 标记为官方的社区条目算作 market，不算社区。
		expect(onlyCommunity.items.map((item) => item.slug)).toEqual(["community-002", "community-001"]);
		expect(unfiltered.items).toHaveLength(76);
	});

	it("counts filtered abilities per type", () => {
		const items = [ability(1), ability(2), pluginAbility(3), ability(4, { title: "hidden", searchTerms: ["other"] })];

		const counts = countAbilitiesByType(filterAbilityCatalog(items, { scope: "discover", keyword: "ability" }));

		expect(counts).toEqual({ skill: 2, mcp: 0, plugin: 0, bundle: 0 });
		expect(countAbilitiesByType(filterAbilityCatalog(items, { scope: "discover" }))).toMatchObject({
			skill: 3,
			plugin: 1,
		});
	});
});
