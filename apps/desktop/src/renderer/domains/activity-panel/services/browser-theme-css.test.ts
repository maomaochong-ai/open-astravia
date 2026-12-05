import { describe, expect, it } from "vitest";
import { browserThemeCss } from "./browser-theme-css";

describe("browserThemeCss", () => {
	it("declares only the color scheme so site colors stay untouched", () => {
		expect(browserThemeCss("light")).toBe(":root { color-scheme: light; }");
	});

	it("keeps form controls on the light scheme in dark mode, so dark text stays readable", () => {
		const css = browserThemeCss("dark");
		expect(css).toContain(":root { color-scheme: dark; }");
		// 站点大多只为浅色设计：输入框文字是深色、背景交给 UA。深色 scheme 会把 UA 背景
		// 画成深灰，黑字落在深底上就是一团黑（百度搜索框）。元素级规则不会盖掉站点自己
		// 声明在类上的 color-scheme。
		expect(css).toContain("input, textarea, select { color-scheme: light; }");
	});
});
