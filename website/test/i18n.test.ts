// @vitest-environment jsdom
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { EN } from "../src/app/i18n/en";
import { translate } from "../src/app/i18n";

const ROOT = process.cwd();

/** 收集中文字符串字面量（双引号 / 单引号 / 模板）。 */
function zhLiterals(file: string): string[] {
	const text = readFileSync(join(ROOT, file), "utf8");
	const out = new Set<string>();
	for (const m of text.matchAll(/["'`]([^"'`\n]*[\u4e00-\u9fff][^"'`\n]*)["'`]/g)) {
		out.add(m[1]);
	}
	return [...out];
}

/** 这些字符串是数据而非文案：示例文件内容、代码片段、模型名。 */
const NOT_UI = new Set([
	"Astravia · 问答会话",
]);

describe("中英文案", () => {
	it("translate 在中文下原样返回，英文下查字典", () => {
		expect(translate("zh", "下载客户端")).toBe("下载客户端");
		expect(translate("en", "下载客户端")).toBe("Download");
		// 字典里没有的条目回落原文，而不是显示 key
		expect(translate("en", "字典里没有的一句话")).toBe("字典里没有的一句话");
	});

	it("页面里出现的中文都有英文译文", () => {
		// 只查靠 t() 取文案的文件：about / download / router 用 LocalizedText 与 ROUTE_META，
		// 英文就写在它们自己的数据结构里，不进 EN 字典。首页按区块拆分后，
		// src/pages/home/** 下所有 ts/tsx 都要进这份检查。
		const homeDir = join(ROOT, "src/pages/home");
		const walk = (dir: string): string[] =>
			readdirSync(dir).flatMap((name) => {
				const path = join(dir, name);
				return statSync(path).isDirectory() ? walk(path) : [path];
			});
		const files = [
			"src/pages/home.tsx",
			...(existsSync(homeDir)
				? walk(homeDir).map((path) => path.slice(ROOT.length).replace(/^[\\/]/, ""))
				: []),
		].filter((file) => /\.tsx?$/.test(file) && existsSync(join(ROOT, file)));

		const missing0: string[] = [];
		for (const file of files) {
			for (const s of zhLiterals(file)) {
				if (NOT_UI.has(s)) continue;
				if (!(s in EN)) missing0.push(`${file} :: ${s}`);
			}
		}
		// diff 样例里的代码行不是文案，跳过
		const CODE_SAMPLE = /^[+-]? ?\/\//;
		const missing = missing0.filter((m) => !CODE_SAMPLE.test(m.split(" :: ")[1] ?? ""));
		expect(missing, `以下中文没有英文译文：\n${missing.join("\n")}`).toEqual([]);
	});

	it("字典里没有空译文", () => {
		const empty = Object.entries(EN).filter(([, v]) => !v.trim());
		expect(empty).toEqual([]);
	});

	it("英文译文里不残留中文", () => {
		const leaked = Object.entries(EN).filter(([, v]) => /[\u4e00-\u9fff]/.test(v));
		expect(leaked.map(([k]) => k)).toEqual([]);
	});
});
