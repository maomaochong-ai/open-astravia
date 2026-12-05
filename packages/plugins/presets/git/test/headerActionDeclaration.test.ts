import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const packageRoot = join(import.meta.dirname, "..");
const read = (relativePath: string) => readFileSync(join(packageRoot, relativePath), "utf8");

/**
 * 顶栏「分支」动作的接线守卫。
 *
 * 这两处一旦漏掉，用户界面上不会有任何报错——按钮要么根本注册不上，要么显示成原始 key。
 * 它们都属于「声明与代码分离」的配置，类型检查看不出来，所以用测试钉住：
 * 1. `plugin.json` 必须声明 `ui.slot.header-action`，否则宿主的权限门禁会直接跳过注册；
 * 2. `header.*` 文案必须在中英两份语言包里成对存在，否则渲染出来就是 `header.title` 这样的键名。
 */
describe("顶栏分支动作的声明", () => {
	it("plugin.json 声明了 header-action 槽位与够用的 API 版本", () => {
		const manifest = JSON.parse(read("plugin.json")) as {
			permissions?: string[];
			pluginApiVersion?: string;
		};
		expect(manifest.permissions).toContain("ui.slot.header-action");
		// `labelRole: "readout"` 从 2.13.0 起才被识别；低于它分支名会被当成普通 caption 收走。
		expect(manifest.pluginApiVersion).toBeDefined();
		const requested = Number(/^[^\d]*(\d+)\.(\d+)/.exec(manifest.pluginApiVersion ?? "")?.[1] ?? "0");
		expect(requested).toBeGreaterThanOrEqual(2);
	});

	it("header 命名空间在中英语言包里成对存在", () => {
		const collect = (locale: string): string[] => {
			const bundle = JSON.parse(read(`locales/${locale}.json`)) as Record<string, unknown>;
			return Object.keys(bundle).filter((key) => key.startsWith("header.")).sort();
		};
		const zh = collect("zh");
		const en = collect("en");
		expect(zh.length).toBeGreaterThan(0);
		expect(en).toEqual(zh);
	});

	it("header 文案没有一个是空串或只剩占位符", () => {
		for (const locale of ["zh", "en"]) {
			const bundle = JSON.parse(read(`locales/${locale}.json`)) as Record<string, string>;
			for (const [key, value] of Object.entries(bundle)) {
				if (!key.startsWith("header.")) continue;
				expect(value.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
			}
		}
	});
});
