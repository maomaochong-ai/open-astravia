// @vitest-environment jsdom
import type { InstalledPlugin, OpenMarketplaceAbility } from "@preload/api";
import { i18n } from "@shared/i18n";
import { beforeEach, describe, expect, it } from "vitest";
import { createPluginAbilitiesApi } from "./plugin-abilities-api";

const REPOSITORY = "https://github.com/example/abilities";

function marketSkill(slug: string, fields: Partial<OpenMarketplaceAbility> = {}): OpenMarketplaceAbility {
	return {
		slug,
		type: "skill",
		name: slug,
		description: "",
		license: "MIT",
		version: "2.0.0",
		configVersion: 1,
		author: "",
		icon: "",
		category: "",
		tags: [],
		config: {},
		detail: {},
		origin: {
			kind: "github-marketplace",
			sourceId: "official",
			marketplace: "abilities",
			marketplaceVersion: "1",
			repository: REPOSITORY,
		},
		...fields,
	};
}

function plugin(permissions: InstalledPlugin["permissions"] = ["abilities.read"]): InstalledPlugin {
	return { id: "seo", activeVersion: "1.0.0", permissions, grantedPermissions: permissions } as InstalledPlugin;
}

beforeEach(async () => {
	if (!i18n.isInitialized) await i18n.init({ lng: "zh", resources: {} });
	await i18n.changeLanguage("zh");
	const source = { id: "official", name: "官方市场", type: "github", repository: REPOSITORY, enabled: true };
	Object.assign(window, {
		astravia: {
			abilities: {
				getLedger: async () => ({}),
				listLocalPresentations: async () => ({}),
				getOpenMcpSetupStatus: async () => ({}),
				listOpenMarketplaces: async () => ({
					sources: [source],
					failedSourceIds: [],
					abilities: [],
					snapshots: [
						{
							sourceId: "official",
							source,
							repository: REPOSITORY,
							stale: false,
							abilities: [
								marketSkill("site-audit", { name: "Site Audit", tags: ["SEO"] }),
								marketSkill("keyword-lab", { name: "Keyword Lab", description: "Find seo keywords" }),
								marketSkill("weather", { name: "Weather" }),
								marketSkill("seo-member", { listed: false }),
							],
						},
					],
				}),
			},
			skills: {
				getMarketManifest: async () => ({
					"my-seo": { source: "custom", version: "1.0.0", description: "", enabled: true },
				}),
				list: async () => [],
			},
			plugins: { listAll: async () => [] },
			mcp: { get: async () => ({ mcpServers: {} }) },
		},
	});
});

describe("ctx.abilities", () => {
	it("finds what the Abilities page finds, in its order, and says which field matched", async () => {
		const { items, total } = await createPluginAbilitiesApi(plugin()).list({ query: "Seo" });

		expect(items.map((item) => [item.slug, item.matchedFields, item.installed])).toEqual([
			["keyword-lab", ["description"], false],
			["site-audit", ["tags"], false],
			["my-seo", ["slug", "name"], true],
		]);
		expect(total).toBe(3);
		expect(items[0]?.source).toEqual({ kind: "market", name: "官方市场", repository: REPOSITORY });
		expect(items[2]?.source).toEqual({ kind: "local" });
	});

	it("filters by type and installation, and reports the total before the limit", async () => {
		const abilities = createPluginAbilitiesApi(plugin());
		const available = await abilities.list({ installed: false, limit: 1 });
		expect([available.items.length, available.total]).toEqual([1, 3]);
		await expect(abilities.list({ types: ["plugin"] })).resolves.toEqual({ items: [], total: 0 });
	});

	it("requires permission", async () => {
		await expect(createPluginAbilitiesApi(plugin([])).list()).rejects.toThrow("abilities.read");
	});
});
