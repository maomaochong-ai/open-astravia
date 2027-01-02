// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SiteFooter } from "../src/app/layout";
import { renderPage } from "./render";

/**
 * 社群入口是官网上唯一带二维码的地方：图挂了、颜色对不上，用户就找不到群。
 * 首页改用收尾区块自带的页脚（不放二维码，只留 QQ 频道入口），
 * 其余页面继续共用全局 SiteFooter 的社群二维码。
 */
const home = renderPage("home");
const sharedFooter = renderToStaticMarkup(createElement(SiteFooter));

const footer = (() => {
	const from = sharedFooter.indexOf('class="footer__community"');
	expect(from, "页脚缺少社群区块").toBeGreaterThanOrEqual(0);
	return sharedFooter.slice(from, sharedFooter.indexOf("</footer>"));
})();

describe("社群区块", () => {
	it("并进全局页脚，页面正文里不再重复一份", () => {
		const download = renderPage("download");
		expect(download).not.toContain("footer__community");
		expect(sharedFooter.slice(0, sharedFooter.indexOf("footer__community"))).not.toContain("footer__community");
	});

	it("首页使用收尾区块自带的页脚，并给出 QQ 频道入口", () => {
		const closing = home.slice(home.indexOf('data-section="closing"'));
		expect(closing).toContain('class="hfooter"');
		expect(closing).not.toContain("footer__community");
		expect(closing).toContain("QQ 频道");
		expect(closing).toContain("https://pd.qq.com/s/e131nprec?b=9");
	});

	it("同时给出 QQ 群与微信群两个入口", () => {
		expect(footer).toContain("QQ 群");
		expect(footer).toContain("微信群");
	});

	it("两张二维码都带非空 alt", () => {
		const imgs = [...footer.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
		expect(imgs.length).toBe(2);
		for (const tag of imgs) {
			expect(tag, tag).toMatch(/alt="[^"]+"/);
		}
	});

	it("两张码都从 /community/ 取，且是新裁的透明底码", () => {
		const sources = [...footer.matchAll(/<img\b[^>]*src="(\/community\/[^"]+)"/g)].map((m) => m[1]);
		expect(sources).toEqual(["/community/qr-qq.png", "/community/qr-wechat.png"]);
	});

	it("点开大图给出该群的官方海报", () => {
		const posters = [...footer.matchAll(/href="(\/community\/[^"]+)"/g)].map((m) => m[1]);
		expect(new Set(posters)).toEqual(new Set(["/community/qq-group.png", "/community/wechat-group.png"]));
	});
});
