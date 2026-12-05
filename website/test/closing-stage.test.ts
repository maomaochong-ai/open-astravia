// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { renderPage } from "./render";

/**
 * 收尾区块是「插图 + 压在上面的页脚」。之前这里铺过一层渐变把插图收到底色，
 * 像素山体的下沿被糊成一条空气刷，用户看到的就是「过渡不自然」。
 * 这几条用例把当时的结论钉住：不铺背景、插图底部对齐、文字靠混色拿对比度。
 */
/** jsdom 环境下 import.meta.url 不是文件 URL，按 cwd 找样式表（仓库根或 website 目录启动都能跑）。 */
function readCss(): string {
	for (const rel of ["src/style.css", "website/src/style.css"]) {
		const path = join(process.cwd(), rel);
		if (existsSync(path)) return readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	}
	throw new Error(`找不到 style.css（cwd: ${process.cwd()}）`);
}

const css = readCss();

/** 取命中某个选择器的全部声明，含 @media 里的同名规则。 */
function declarations(selector: string): string {
	return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter(([, head]) => head.split(",").some((part) => part.trim() === selector))
		.map(([, , body]) => body.replace(/\s+/g, " ").trim())
		.join(" ");
}

const home = renderPage("home");

describe("收尾区块压在插图上", () => {
	it("页脚不往插图上铺背景，页面以山体收尾", () => {
		const footer = declarations(".close-band--art .footer");
		expect(footer).toContain("background: none");
		// 任何渐变都会把像素山体的下沿磨成一团糊；插图自己画好的边缘才是对的收尾
		expect(footer).not.toContain("gradient");
	});

	it("首页只有页脚收尾，页脚之后不再有内容", () => {
		expect([...home.matchAll(/<\/footer>/g)]).toHaveLength(1);
		const tail = home.slice(home.lastIndexOf("</footer>"));
		expect(tail).not.toContain("<footer");
		expect(tail).not.toContain("<section");
	});

	it("插图按底部对齐放大，宽屏下裁掉的是顶部空天空", () => {
		for (const selector of [".hero > .scene", ".close-band > .scene"]) {
			expect(declarations(selector)).toContain("background-position: 50% 100%");
			expect(declarations(selector)).toContain("image-rendering: pixelated");
		}
	});

	it("压在蓝色山体上的页脚文字用 fg-strong 混色拿对比度", () => {
		for (const selector of [
			".close-band--art .footer__brand-desc",
			".close-band--art .footer__link-group a",
			".close-band--art .footer__social a",
			".close-band--art .qr-card__label",
		]) {
			expect(declarations(selector)).toContain("color: color-mix(in srgb, var(--fg-strong) 84%, transparent)");
		}
		expect(declarations(".close-band--art .footer__bottom")).toContain(
			"color: color-mix(in srgb, var(--fg-strong) 72%, transparent)",
		);
		expect(declarations(".close-band--art .qr-card")).toContain(
			"background: color-mix(in srgb, var(--bg) 52%, transparent)",
		);
	});
});
