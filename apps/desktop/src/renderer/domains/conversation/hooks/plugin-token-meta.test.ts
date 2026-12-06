import type { InstalledPlugin } from "@preload/api";
import { describe, expect, it } from "vitest";
import { resolvePluginTokenLabel } from "./plugin-token-meta";

function plugin(
	overrides: Partial<InstalledPlugin> = {},
): Pick<InstalledPlugin, "id" | "name" | "locales" | "defaultLocale"> {
	return {
		id: "astravia-generative-ui",
		name: "%name%",
		defaultLocale: "en",
		locales: {
			en: { name: "Generative UI", description: "Answers with interactive views" },
			zh: { name: "生成式 UI", description: "用可交互界面回答" },
		},
		...overrides,
	};
}

describe("resolvePluginTokenLabel", () => {
	it("解析 %key%：气泡里的胶囊跟输入框里插入的那一枚同名", () => {
		expect(resolvePluginTokenLabel(plugin(), "zh")).toBe("生成式 UI");
		expect(resolvePluginTokenLabel(plugin(), "en")).toBe("Generative UI");
	});

	it("当前语言缺译时回落到 defaultLocale，而不是露出语料键", () => {
		expect(resolvePluginTokenLabel(plugin({ locales: { en: { name: "Generative UI" } } }), "zh")).toBe(
			"Generative UI",
		);
	});

	it("两份语料都缺译时退回 slug", () => {
		expect(resolvePluginTokenLabel(plugin({ locales: {} }), "zh")).toBe("astravia-generative-ui");
	});

	it("字面量名称原样返回", () => {
		expect(resolvePluginTokenLabel(plugin({ name: "LogoCreator" }), "zh")).toBe("LogoCreator");
	});
});
