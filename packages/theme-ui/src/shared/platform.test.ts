// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { chromeButtonGroupVariant } from "./platform";

/**
 * 窗口 chrome 上常驻按钮组统一使用玻璃卡片外观：Windows / Linux 也要与 macOS 一致，
 * 让侧栏底部空间切换器、设置入口与设置页顶部按钮组保持同一套视觉。
 */
describe("窗口 chrome 按钮组变体", () => {
	it("macOS 使用玻璃", () => {
		document.documentElement.dataset.platform = "mac";
		expect(chromeButtonGroupVariant()).toBe("glass");
	});

	it("Windows 与 Linux 同样使用玻璃", () => {
		document.documentElement.dataset.platform = "windows";
		expect(chromeButtonGroupVariant()).toBe("glass");
		document.documentElement.dataset.platform = "linux";
		expect(chromeButtonGroupVariant()).toBe("glass");
	});

	it("还没写入平台属性时仍返回玻璃", () => {
		delete document.documentElement.dataset.platform;
		expect(chromeButtonGroupVariant()).toBe("glass");
	});
});
