import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { installPluginHostShim } from "./plugin-host-shim";
import { pluginHostShimModules } from "./plugin-shared-modules";

/**
 * `astravia-host://*` 的生成式 shim（主进程 plugin-protocol.ts）在插件模块求值时读
 * `globalThis.__ASTRAVIA_PLUGIN_HOST__.<key>`。这个全局对象漏一个 key 不会有任何类型
 * 错误——插件却会在加载时抛 `Cannot read properties of undefined`，整个插件（含它
 * 注册的侧边栏入口）静默消失。历史上 `themeUiPlugin` 就是这样漏掉的。
 */

const PROTOCOL_SOURCE = fileURLToPath(new URL("../../../../main/plugins/plugin-protocol.ts", import.meta.url));

function hostKeysReadByProtocolShim(): string[] {
	const source = readFileSync(PROTOCOL_SOURCE, "utf-8");
	const keys = new Set<string>();
	for (const match of source.matchAll(/__ASTRAVIA_PLUGIN_HOST__\.([A-Za-z_$][\w$]*)/g)) {
		keys.add(match[1]);
	}
	return [...keys].sort();
}

describe("installPluginHostShim", () => {
	it("装上 plugin-shared-modules 里的全部宿主模块", () => {
		installPluginHostShim();
		expect(globalThis.__ASTRAVIA_PLUGIN_HOST__).toBeDefined();
		for (const key of Object.keys(pluginHostShimModules)) {
			expect(globalThis.__ASTRAVIA_PLUGIN_HOST__?.[key as keyof typeof pluginHostShimModules]).toBeDefined();
		}
	});

	it("主进程 shim 读到的每个 key 都存在——漏一个就是插件静默消失", () => {
		installPluginHostShim();
		const host = globalThis.__ASTRAVIA_PLUGIN_HOST__;
		const readKeys = hostKeysReadByProtocolShim();
		// 断言解析确实抓到了东西，否则正则失效会让这条测试变成空跑。
		expect(readKeys.length).toBeGreaterThan(3);
		expect(readKeys).toContain("themeUiPlugin");
		for (const key of readKeys) {
			expect(
				host?.[key as keyof typeof pluginHostShimModules],
				`__ASTRAVIA_PLUGIN_HOST__.${key} 未装载`,
			).toBeDefined();
		}
	});

	it("theme-ui 侧的模型选择器可达（0.3.0 看板加载失败的直接原因）", () => {
		installPluginHostShim();
		expect(globalThis.__ASTRAVIA_PLUGIN_HOST__?.themeUiPlugin.ModelSelectorView).toBeDefined();
	});

	/*
	 * `theme-ui-plugin` 的导出是手写清单，必须与 theme-ui/src/plugin-ui 的运行时导出一一对应。
	 * 漏一个不会报类型错，只会在插件加载时抛 "does not provide an export named X"，
	 * 整个插件（连同它的面板）静默消失——`SegmentedControl` 就这样让 git 面板整块不见了。
	 */
	it("theme-ui-plugin shim 列出的每个导出都能解析", () => {
		installPluginHostShim();
		const source = readFileSync(PROTOCOL_SOURCE, "utf-8");
		const block = source.match(/moduleName === "theme-ui-plugin"[\s\S]*?`([\s\S]*?)`/);
		expect(block, "未找到 theme-ui-plugin 的 shim 代码块").not.toBeNull();

		const exported = [...(block?.[1] ?? "").matchAll(/export const (\w+) = themeUi\.(\w+);/g)];
		// 解析必须真的抓到东西，否则正则失效会让这条测试变成空跑。
		expect(exported.length).toBeGreaterThan(5);

		const themeUi = globalThis.__ASTRAVIA_PLUGIN_HOST__?.themeUiPlugin as Record<string, unknown> | undefined;
		for (const [, localName, sourceName] of exported) {
			expect(themeUi?.[sourceName], `themeUi.${sourceName}（shim 里的 ${localName}）不存在`).toBeDefined();
		}
	});

	it("plugin-ui 的每个运行时导出都进了 shim，否则插件加载会直接失败", () => {
		const source = readFileSync(PROTOCOL_SOURCE, "utf-8");
		const block = source.match(/moduleName === "theme-ui-plugin"[\s\S]*?`([\s\S]*?)`/);
		const listed = new Set(
			[...(block?.[1] ?? "").matchAll(/export const \w+ = themeUi\.(\w+);/g)].map((match) => match[1]),
		);

		const themeUi = globalThis.__ASTRAVIA_PLUGIN_HOST__?.themeUiPlugin as Record<string, unknown> | undefined;
		// 只比较运行时可导出的值（函数/对象/常量），类型导出在运行时不存在。
		const runtimeExports = Object.keys(themeUi ?? {}).filter((key) => key !== "default");
		expect(runtimeExports.length).toBeGreaterThan(5);
		for (const name of runtimeExports) {
			expect(listed.has(name), `plugin-ui 导出了 ${name}，但 theme-ui-plugin shim 没列——插件会加载失败`).toBe(true);
		}
	});
});
