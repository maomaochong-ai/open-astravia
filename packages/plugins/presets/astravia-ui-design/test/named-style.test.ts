/**
 * 用户点名设计资源里的一套风格：按名字找到就落进这份设计，找不到就让模型照常自己设计。
 * 走真实的匹配、应用与还原，只把文件系统换成内存实现。
 */
import type { PluginContext, PluginFsApi } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAppliedSystemId, restoreBackup } from "../src/design-systems/apply";
import { matchDesignSystem } from "../src/design-systems/match";
import { resetDesignSystems, setDesignSystems } from "../src/design-systems/registry";
import type { DesignSystem } from "../src/design-systems/types";
import { applyNamedStyle } from "../src/direction/style-action";

const system = (id: string, name: string, extra: Partial<DesignSystem> = {}): DesignSystem => ({
	id,
	name,
	category: "dev",
	vibe: "light",
	blurb: "Minimal premium playful calm",
	resources: [
		{ path: "DESIGN.md", role: "spec", encoding: "text", content: `# ${name}`, bytes: 1 },
		{ path: "theme.css", role: "theme", encoding: "text", content: `@theme { /* ${id} */ }`, bytes: 1 },
		{ path: "demo.html", role: "demo", encoding: "text", content: "<html></html>", bytes: 1 },
	],
	themeCss: `@theme { /* ${id} */ }`,
	designMd: `# ${name}`,
	...extra,
});

const LIBRARY = [
	system("linear", "Linear"),
	system("doodle-pop", "Doodle Pop"),
	system("apple", "Apple"),
	system("retro-95", "Retro 95"),
	system("glassmorphism", "Glassmorphism"),
	system("medium", "Medium"),
	system("ink", "Ink Wash", { aliases: ["水墨"] }),
];

describe("matchDesignSystem", () => {
	it.each([
		["Linear", "linear"],
		["linear 风格", "linear"],
		["Linear style", "linear"],
		["doodle-pop", "doodle-pop"],
		["DOODLEPOP", "doodle-pop"],
		["涂鸦风", "doodle-pop"],
		["苹果设计风格", "apple"],
		["玻璃拟态", "glassmorphism"],
		["水墨风格", "ink"],
	])("%s → %s", (query, id) => {
		expect(matchDesignSystem(query, LIBRARY).system?.id).toBe(id);
	});

	it.each(["极简风", "高级感", "活泼一点", "复古风", "minimal", "premium", "playful", "retro", "dark", "风格", ""])(
		"形容词「%s」既不命中也不给候选",
		(query) => {
			expect(matchDesignSystem(query, LIBRARY)).toEqual({ system: null, near: [] });
		},
	);

	it("拼错只给候选，不替用户做主", () => {
		const match = matchDesignSystem("Dodle Pop", LIBRARY);
		expect(match.system).toBeNull();
		expect(match.near.map((entry) => entry.id)).toEqual(["doodle-pop"]);
	});
});

const DIR = "/w/app.astd";
let files: Map<string, string>;
const request = vi.fn();
const fs = {
	readFile: async (path: string) => {
		const content = files.get(path);
		if (content === undefined) throw new Error(`missing: ${path}`);
		return { content };
	},
	writeFile: async (path: string, content: string) => {
		files.set(path, content);
	},
	createDirectory: async () => {},
	delete: async (path: string) => {
		files.delete(path);
	},
	stat: async (path: string) => (files.has(path) ? { isDirectory: false } : null),
	listFilesRecursive: async (root: string) =>
		[...files.keys()]
			.filter((path) => path.startsWith(`${root}/`))
			.map((path) => ({ path, relPath: path.slice(root.length + 1) })),
} as unknown as PluginFsApi;
const ctx = {
	network: { request },
	storage: { readFile: async () => null, writeFile: async () => ({}) },
} as unknown as PluginContext;
const apply = (style: unknown) =>
	applyNamedStyle(ctx, fs, { astraviaDesignPath: DIR, dirPath: DIR }, style);

function design(frames: { id: string; file: string; title: string }[]): void {
	files = new Map([
		[`${DIR}/design.json`, JSON.stringify({ version: 1, frames })],
		[`${DIR}/theme.css`, "original theme"],
		[`${DIR}/direction.json`, "{}"],
	]);
}

beforeEach(() => {
	request.mockReset().mockRejectedValue(new Error("offline"));
	setDesignSystems(LIBRARY);
	design([]);
});
afterEach(() => resetDesignSystems());

describe("applyNamedStyle", () => {
	it("新设计：写入规范与配色，撤掉发牌方向，示例只放在这份设计里", async () => {
		const result = await apply("Doodle Pop");
		expect(result).toMatchObject({ ok: true, found: true, style: "Doodle Pop" });
		expect(await readAppliedSystemId(fs, DIR)).toBe("doodle-pop");
		expect(files.get(`${DIR}/theme.css`)).toContain("doodle-pop");
		expect(files.has(`${DIR}/direction.json`)).toBe(false);
		const demo = `${DIR}/.snapshots/style-reference/doodle-pop/demo.html`;
		expect(files.has(demo)).toBe(true);
		expect(result.note).toContain(demo);
		// 落在项目根会让以后每份设计都默认沿用这套风格。
		expect([...files.keys()].every((path) => path.startsWith(`${DIR}/`))).toBe(true);
	});

	it("已有画框：交给模型重做，重复调用不覆盖应用前的备份，还原后连方向一起回来", async () => {
		design([{ id: "home", file: "frames/home.tsx", title: "Home" }]);
		files.set(`${DIR}/frames/home.tsx`, "original home");
		const result = await apply("Linear");
		expect(result.note).toContain("home (Home)");
		expect(files.get(`${DIR}/theme.css`)).toBe("original theme");

		files.set(`${DIR}/theme.css`, "linear theme");
		files.set(`${DIR}/frames/home.tsx`, "linear home");
		expect((await apply("linear")).note).toMatch(/already uses this style/);

		await restoreBackup(fs, DIR);
		expect(files.get(`${DIR}/theme.css`)).toBe("original theme");
		expect(files.get(`${DIR}/frames/home.tsx`)).toBe("original home");
		expect(files.get(`${DIR}/direction.json`)).toBe("{}");
		expect(files.has(`${DIR}/DESIGN.md`)).toBe(false);
	});

	it("没有这套风格：什么都不写，也不把名单交给模型挑", async () => {
		const before = new Map(files);
		const result = await apply("极简风");
		expect(result).toMatchObject({ ok: true, found: false });
		expect(result).not.toHaveProperty("near");
		for (const { name } of LIBRARY) expect(JSON.stringify(result)).not.toContain(name);
		expect(files).toEqual(before);
	});

	it("清单拉不到时照实说，不当成「没有这套风格」", async () => {
		resetDesignSystems();
		expect((await apply("Linear")).note).toMatch(/could not be loaded/);
	});
});
