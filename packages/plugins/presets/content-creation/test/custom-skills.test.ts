import type { PluginFsApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
	ContentCustomSkillStore,
	normalizeSkillUpload,
	parseSkillFrontmatter,
} from "../src/skills/custom-skills";

function createFs() {
	const files = new Map<string, string>();
	const dirs: string[] = [];
	const fs = {
		createDirectory: async (path: string) => {
			dirs.push(path);
		},
		writeFile: async (path: string, content: string) => {
			files.set(path, content);
		},
	} as unknown as PluginFsApi;
	return { fs, files, dirs };
}

function createStore() {
	let stored: unknown = null;
	return new ContentCustomSkillStore({
		readJson: async () => stored,
		writeJson: async (_key, value) => {
			stored = value;
		},
	});
}

describe("custom skill import", () => {
	it("parses frontmatter and normalizes an uploaded skill folder", () => {
		const markdown = ["---", "name: my-skill", "description: Does a thing", "---", "# Guide"].join("\n");
		expect(parseSkillFrontmatter(markdown)).toEqual({ name: "my-skill", description: "Does a thing" });
		const normalized = normalizeSkillUpload([
			{ path: "my-skill/SKILL.md", content: markdown },
			{ path: "my-skill/references/guide.md", content: "details" },
		]);
		expect(normalized.name).toBe("my-skill");
		expect(normalized.files.map((file) => file.path)).toEqual(["SKILL.md", "references/guide.md"]);
		expect(() => normalizeSkillUpload([{ path: "folder/readme.md", content: "x" }])).toThrow();
	});

	it("writes the skill into the project skill directory and stores its metadata", async () => {
		const { fs, files } = createFs();
		const store = createStore();
		const markdown = ["---", "name: custom story", "description: Story helper", "---", "# Guide"].join("\n");
		const imported = await store.import(
			fs,
			"C:/project",
			[
				{ path: "custom-story/SKILL.md", content: markdown },
				{ path: "custom-story/assets/cover.webp", content: "aGVsbG8=", encoding: "base64" },
			],
			"short-drama",
		);
		expect(imported.name).toBe("custom-story");
		expect(imported.title).toBe("custom story");
		expect(files.get("C:/project/.astravia/skills/custom-story/SKILL.md")).toBe(markdown);
		expect(files.get("C:/project/.astravia/skills/custom-story/assets/cover.webp")).toBe("aGVsbG8=");
		expect(await store.list()).toEqual([expect.objectContaining({ id: imported.id, category: "short-drama" })]);
		expect(await store.remove(imported.id)).toBe(true);
		expect(await store.list()).toEqual([]);
	});
});
