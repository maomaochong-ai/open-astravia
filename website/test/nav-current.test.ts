// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { renderPage } from "./render";

/**
 * 当前页高亮的合同：只靠 `aria-current="page"` 表达，不再输出 `data-page`。
 * 这里既验证渲染结果，也盯着样式表——两边只要有一边退回旧钩子，高亮就是坏的。
 */
const ROOT = process.cwd();

describe("导航的当前页高亮", () => {
	it("首页只给「首页」那一条写 aria-current", () => {
		const html = renderPage("home");
		const hits = [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>/g)];
		expect(hits).toHaveLength(1);
		expect(hits[0][0]).toContain('href="/"');
	});

	it("样式表用 aria-current 选中，且没有残留 data-page / data-nav", () => {
		const css = readFileSync(join(ROOT, "src", "style.css"), "utf8");
		expect(css).toContain('.nav__link[aria-current="page"]');
		expect(css).not.toMatch(/\[data-(page|nav)\b/);
	});
});
