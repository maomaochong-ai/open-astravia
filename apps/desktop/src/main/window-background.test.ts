import { describe, expect, it, vi } from "vitest";
import { applyWindowBackgroundColor, normalizeWindowBackgroundColor } from "./window-background.js";

describe("normalizeWindowBackgroundColor", () => {
	it("只接受六位十六进制颜色并统一小写", () => {
		expect(normalizeWindowBackgroundColor(" #14161E ")).toBe("#14161e");
		expect(normalizeWindowBackgroundColor("#ffffff")).toBe("#ffffff");
	});

	it("拒绝其他格式与非法输入", () => {
		expect(normalizeWindowBackgroundColor("rgb(20, 22, 30)")).toBeNull();
		expect(normalizeWindowBackgroundColor("#fff")).toBeNull();
		expect(normalizeWindowBackgroundColor("#14161e80")).toBeNull();
		expect(normalizeWindowBackgroundColor(null)).toBeNull();
		expect(normalizeWindowBackgroundColor(123)).toBeNull();
	});
});

describe("applyWindowBackgroundColor", () => {
	it("在非 mac 平台把合法颜色设置到窗口", () => {
		const target = { setBackgroundColor: vi.fn() };
		applyWindowBackgroundColor(target, "#14161E", "win32");
		expect(target.setBackgroundColor).toHaveBeenCalledWith("#14161e");

		applyWindowBackgroundColor(target, "#faf9f9", "linux");
		expect(target.setBackgroundColor).toHaveBeenLastCalledWith("#faf9f9");
	});

	it("mac 平台、无效颜色或窗口不存在时不设置", () => {
		const target = { setBackgroundColor: vi.fn() };
		applyWindowBackgroundColor(target, "#14161e", "darwin");
		applyWindowBackgroundColor(target, "not-a-color", "win32");
		applyWindowBackgroundColor(null, "#14161e", "win32");
		expect(target.setBackgroundColor).not.toHaveBeenCalled();
	});
});
