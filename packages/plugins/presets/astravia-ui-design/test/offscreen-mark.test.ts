import { beforeEach, describe, expect, it } from "vitest";
import { consumeOffscreenMark } from "../engine/src/offscreen-mark";
import { offscreenEngineUrl } from "../src/canvas/offscreen-raster";

beforeEach(() => {
	history.replaceState(null, "", "/");
	window.name = "";
});

/**
 * 离屏截图窗口里切帧不走 transition（动画多的帧会把 transition 一直压着，截图等到超时），
 * 有人看的页面照旧走：新一帧的代码没拉下来之前留着旧画面。引擎靠地址上的标记分辨两者。
 */
describe("离屏截图窗口的标记", () => {
	it("离屏地址带着标记：引擎认出后把它从地址上抹掉，别的参数留着", () => {
		const url = new URL(offscreenEngineUrl(40101));
		history.replaceState(null, "", `/${url.search}&theme=dark#top`);
		expect(consumeOffscreenMark(window)).toBe(true);
		expect(`${location.pathname}${location.search}${location.hash}`).toBe("/?theme=dark#top");
	});

	// 页面自己整页重载（HMR）时，地址已经是抹掉标记后的那个。
	it("同一个窗口里整页重载之后仍然认得出自己是离屏窗口", () => {
		history.replaceState(null, "", `/${new URL(offscreenEngineUrl(40102)).search}`);
		expect(consumeOffscreenMark(window)).toBe(true);
		history.replaceState(null, "", "/frames/home");
		expect(consumeOffscreenMark(window)).toBe(true);
	});

	it("画布 iframe 和浏览器里打开的页面不带标记", () => {
		history.replaceState(null, "", "/frames/home?theme=dark");
		expect(consumeOffscreenMark(window)).toBe(false);
		expect(location.search).toBe("?theme=dark");
	});
});
