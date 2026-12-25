import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const zh = JSON.parse(readFileSync(join(pluginRoot, "locales/zh.json"), "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync(join(pluginRoot, "locales/en.json"), "utf8")) as Record<string, string>;

describe("content-creation locale hygiene", () => {
	it("keeps zh/en keys paired", () => {
		expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
	});

	it("uses double-brace placeholders everywhere so t() interpolates them", () => {
		for (const [name, table] of [
			["zh", zh],
			["en", en],
		] as const) {
			const offenders = Object.entries(table)
				.filter(([, value]) => typeof value === "string" && /(?<!\{)\{[a-zA-Z_][a-zA-Z0-9_]*\}(?!\})/.test(value))
				.map(([key]) => `${name}:${key}`);
			expect(offenders).toEqual([]);
		}
		expect(zh["remake.stage.progress"]).toBe("已生成 {{done}}/{{total}}");
		expect(en["remake.stage.planCharacters"]).toBe("Characters {{count}}");
	});
});
