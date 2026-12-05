// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { browserTabDefinition } from "./browser-tab";

/**
 * 0.6.5 起浏览器页签常驻：面板一打开就有它，不再需要先点过链接、也不必去「+」里加。
 * 这里锁的是放置契约本身——真正渲染 webview 的部分由 BrowserPanel 自己的用例覆盖。
 */
describe("browser tab placement", () => {
	it("sits on the tab bar by default", () => {
		expect(browserTabDefinition.initiallyVisible).not.toBe(false);
		expect(browserTabDefinition.retention).toBe("pinned");
	});

	it("can still be closed into the plus menu", () => {
		expect(browserTabDefinition.removable).toBe(true);
	});
});
