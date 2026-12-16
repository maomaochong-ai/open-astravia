// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cssColorToHex } from "./window-background.js";

const originalAstravia = Object.getOwnPropertyDescriptor(window, "astravia");

afterEach(() => {
	if (originalAstravia) {
		Object.defineProperty(window, "astravia", originalAstravia);
	} else {
		delete (window as unknown as { astravia?: unknown }).astravia;
	}
});

describe("cssColorToHex", () => {
	it("把主题常见的十六进制与 rgb 颜色转成不透明六位十六进制", () => {
		expect(cssColorToHex("#0F0F0F")).toBe("#0f0f0f");
		expect(cssColorToHex("#fff")).toBe("#ffffff");
		expect(cssColorToHex("#faf9f9ff")).toBe("#faf9f9");
		expect(cssColorToHex("rgb(20, 22, 30)")).toBe("#14161e");
		expect(cssColorToHex("rgba(255, 255, 255, 1)")).toBe("#ffffff");
		expect(cssColorToHex("rgb(100% 0% 0%)")).toBe("#ff0000");
	});

	it("忽略透明色与无法解析的值", () => {
		expect(cssColorToHex("rgba(20, 22, 30, 0.5)")).toBeNull();
		expect(cssColorToHex("#14161e80")).toBeNull();
		expect(cssColorToHex("transparent")).toBeNull();
		expect(cssColorToHex("")).toBeNull();
		expect(cssColorToHex(undefined)).toBeNull();
	});
});

describe("syncWindowBackground", () => {
	it("把解析后的颜色上报给窗口并对重复颜色去重", async () => {
		const setBackgroundColor = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { window: { setBackgroundColor } },
		});
		vi.resetModules();
		const { syncWindowBackground } = await import("./window-background.js");

		syncWindowBackground("rgb(20, 22, 30)");
		syncWindowBackground("rgb(20, 22, 30)");
		expect(setBackgroundColor).toHaveBeenCalledTimes(1);
		expect(setBackgroundColor).toHaveBeenCalledWith("#14161e");

		syncWindowBackground("#faf9f9");
		expect(setBackgroundColor).toHaveBeenCalledTimes(2);
		expect(setBackgroundColor).toHaveBeenLastCalledWith("#faf9f9");
	});

	it("上报失败后允许下次同色重试", async () => {
		const setBackgroundColor = vi
			.fn()
			.mockRejectedValueOnce(new Error("ipc unavailable"))
			.mockResolvedValue(undefined);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { window: { setBackgroundColor } },
		});
		vi.resetModules();
		const { syncWindowBackground } = await import("./window-background.js");

		syncWindowBackground("#161616");
		await Promise.resolve();
		await Promise.resolve();
		syncWindowBackground("#161616");
		expect(setBackgroundColor).toHaveBeenCalledTimes(2);
	});

	it("没有窗口 API 时不抛错", async () => {
		vi.resetModules();
		const { syncWindowBackground } = await import("./window-background.js");
		expect(() => syncWindowBackground("#ffffff")).not.toThrow();
	});
});
