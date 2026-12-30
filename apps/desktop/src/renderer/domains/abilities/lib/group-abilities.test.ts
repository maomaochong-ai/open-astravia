import { describe, expect, it } from "vitest";
import {
	ABILITY_CATEGORY_ASTRAVIA_BUILTIN,
	ABILITY_CATEGORY_CONNECTORS,
	ABILITY_CATEGORY_OTHER,
	ABILITY_GROUP_SWARM_SKILLS,
	type SkillAbility,
} from "../types";
import { groupAbilities, groupPersonalAbilities } from "./group-abilities";

function ability(slug: string, overrides: Partial<SkillAbility> = {}): SkillAbility {
	return {
		id: `skill:${slug}`,
		slug,
		type: "skill",
		catalogSource: { kind: "server", id: "server" },
		title: slug,
		description: "",
		category: "General",
		tags: [],
		author: "",
		license: "",
		version: "1.0.0",
		installed: true,
		enabled: true,
		readonly: false,
		needsUpdate: false,
		setupRequired: false,
		busy: false,
		downloadCount: 0,
		isCustom: false,
		isBuiltin: false,
		fromMarket: true,
		searchTerms: [slug],
		...overrides,
	};
}

describe("groupAbilities", () => {
	it("combines missing languages across sources without merging translated category identities", () => {
		const items = [
			ability("first", { category: "Documents", categoryI18n: { en: "Documents", zh: " " } }),
			ability("second", { category: "Documents", categoryI18n: { zh: "文档", en: "Other label" } }),
			ability("third", { category: "Papers", categoryI18n: { zh: "文档" } }),
			ability("fourth", { category: "Papers", categoryI18n: { zh: "文档" } }),
		];
		const before = structuredClone(items);
		const groups = groupAbilities(items);
		expect(groups.map((group) => group.category)).toEqual(["Documents", "Papers"]);
		expect(groups[0]?.categoryI18n).toEqual({ en: "Documents", zh: "文档" });
		expect(groups[0]?.items.map((item) => item.slug)).toEqual(["first", "second"]);
		expect(items).toEqual(before);
	});

	it("lists connectors, then larger categories first, then other, with builtin abilities last", () => {
		const groups = groupAbilities([
			ability("builtin-skill", { category: "", isBuiltin: true, readonly: true, fromMarket: false }),
			ability("local-skill", { category: "", fromMarket: false }),
			ability("design-1", { category: "Design" }),
			ability("design-2", { category: "Design" }),
			ability("writing-1", { category: "Writing" }),
			ability("writing-2", { category: "Writing" }),
			ability("writing-3", { category: "Writing" }),
			ability("audio-1", { category: "Audio" }),
			ability("audio-2", { category: "Audio" }),
			ability("notion", { category: ABILITY_CATEGORY_CONNECTORS }),
		]);

		expect(groups.map((group) => group.category)).toEqual([
			ABILITY_CATEGORY_CONNECTORS,
			"Writing",
			"Audio",
			"Design",
			ABILITY_CATEGORY_OTHER,
			ABILITY_CATEGORY_ASTRAVIA_BUILTIN,
		]);
	});

	it("folds single-item categories into other, keeping the incoming order", () => {
		const groups = groupAbilities([
			ability("browser", { category: "Browser" }),
			ability("general-1"),
			ability("loose", { category: "" }),
			ability("general-2"),
			ability("research", { category: "Research" }),
		]);

		expect(groups.map((group) => [group.category, group.items.map((item) => item.slug)])).toEqual([
			["General", ["general-1", "general-2"]],
			[ABILITY_CATEGORY_OTHER, ["browser", "loose", "research"]],
		]);
	});

	it("keeps builtin abilities out of their market category and its size", () => {
		const groups = groupAbilities([
			ability("system-plugin", { category: "Design", isBuiltin: true, readonly: true }),
			ability("market-skill", { category: "Design" }),
		]);

		expect(groups.map((group) => [group.category, group.items.map((item) => item.slug)])).toEqual([
			[ABILITY_CATEGORY_OTHER, ["market-skill"]],
			[ABILITY_CATEGORY_ASTRAVIA_BUILTIN, ["system-plugin"]],
		]);
	});

	it("puts swarm skills in their own leading group, builtin first, in both scopes", () => {
		const items = [
			ability("market-skill", { category: "Design" }),
			ability("my-swarm", { category: "", fromMarket: false, swarmColor: 3 }),
			ability("builtin-swarm", { category: "", isBuiltin: true, readonly: true, fromMarket: false, swarmColor: 0 }),
		];

		expect(groupAbilities(items).map((group) => [group.category, group.items.map((item) => item.slug)])).toEqual([
			[ABILITY_GROUP_SWARM_SKILLS, ["builtin-swarm", "my-swarm"]],
			[ABILITY_CATEGORY_OTHER, ["market-skill"]],
		]);
		expect(groupPersonalAbilities([items[1]!]).map((group) => group.category)).toEqual([ABILITY_GROUP_SWARM_SKILLS]);
	});

	it("places community plugins after builtin abilities and reports their hidden count", () => {
		const community = (slug: string, communityTrust: "official" | "verified" | "unreviewed") =>
			({
				...ability(slug, { category: "Design" }),
				type: "plugin",
				catalogSource: {
					kind: "github",
					id: "astravia-community",
					name: "Astravia Community",
					repository: "https://github.com/example/community",
					community: true,
				},
				communityTrust,
			}) as unknown as SkillAbility;

		const groups = groupAbilities(
			[
				ability("builtin", { isBuiltin: true, category: "" }),
				community("stranger", "unreviewed"),
				community("friend", "verified"),
				community("ours", "official"),
				ability("design", { category: "Design" }),
			],
			7,
		);

		expect(groups.map((group) => group.category)).toEqual([
			"Design",
			ABILITY_CATEGORY_ASTRAVIA_BUILTIN,
			"__community__",
		]);
		const communityGroup = groups.find((group) => group.category === "__community__");
		expect(communityGroup?.items.map((item) => item.slug)).toEqual(["stranger", "friend"]);
		expect(communityGroup?.hiddenCount).toBe(7);
		expect(groups[0]?.items.map((item) => item.slug)).toEqual(["ours", "design"]);
	});
});
