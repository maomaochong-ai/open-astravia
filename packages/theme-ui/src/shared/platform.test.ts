// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { chromeButtonGroupVariant } from "./platform";

/**
 * 窗口 chrome 上常驻按钮组的外观随平台变：Windows 平涂窗口用幽灵组，其余平台维持玻璃。
 * `data-platform` 由渲染进程启动时写入 `<html>`，因此这里还要覆盖「属性还没写」的兜底路径。
 */
describe("窗口 chrome 按钮组变体", () => {
	it("Windows 用幽灵", () => {
		document.documentElement.dataset.platform = "windows";
		expect(chromeButtonGroupVariant()).toBe("ghost");
	});

	it("macOS 与 Linux 维持玻璃", () => {
		document.documentElement.dataset.platform = "mac";
		expect(chromeButtonGroupVariant()).toBe("glass");
		document.documentElement.dataset.platform = "linux";
		expect(chromeButtonGroupVariant()).toBe("glass");
	});
});
