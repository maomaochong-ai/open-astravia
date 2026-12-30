// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { withThemeTransition } from "./apply.js";

interface Deferred {
	promise: Promise<void>;
	resolve: () => void;
}

function deferred(): Deferred {
	let resolve!: () => void;
	const promise = new Promise<void>((next) => {
		resolve = next;
	});
	return { promise, resolve };
}

function installMatchMedia(): void {
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
	});
}

describe("withThemeTransition", () => {
	beforeEach(() => {
		installMatchMedia();
		document.documentElement.removeAttribute("data-theme-transition");
		document.documentElement.style.removeProperty("--theme-transition-x");
		document.documentElement.style.removeProperty("--theme-transition-y");
		document.documentElement.style.removeProperty("--theme-transition-radius");
	});

	it("保留从点击位置展开的圆形揭示且不把动画坐标写入根节点变量", async () => {
		const ready = deferred();
		const finished = deferred();
		const animate = vi.fn(() => ({}) as Animation);
		const update = vi.fn();

		Object.defineProperty(document.documentElement, "animate", { configurable: true, value: animate });
		Object.defineProperty(document, "startViewTransition", {
			configurable: true,
			value: vi.fn((callback: () => void) => {
				callback();
				return { ready: ready.promise, finished: finished.promise };
			}),
		});

		withThemeTransition(update, { x: 120, y: 80 });

		expect(update).toHaveBeenCalledOnce();
		expect(document.documentElement.hasAttribute("data-theme-transition")).toBe(true);
		expect(document.documentElement.style.getPropertyValue("--theme-transition-x")).toBe("");
		expect(document.documentElement.style.getPropertyValue("--theme-transition-y")).toBe("");
		expect(document.documentElement.style.getPropertyValue("--theme-transition-radius")).toBe("");

		ready.resolve();
		await ready.promise;
		await Promise.resolve();

		const radius = Math.hypot(Math.max(120, window.innerWidth - 120), Math.max(80, window.innerHeight - 80));
		// 圆角等于半径的正方形就是圆，圆心在点击处。
		const circle = (r: number) =>
			`inset(${80 - r}px ${window.innerWidth - 120 - r}px ${window.innerHeight - 80 - r}px ${120 - r}px round ${r}px)`;
		expect(animate).toHaveBeenCalledWith([{ clipPath: circle(0) }, { clipPath: circle(radius) }], {
			duration: 620,
			easing: "ease-in-out",
			fill: "both",
			pseudoElement: "::view-transition-new(root)",
		});

		finished.resolve();
		await finished.promise;
		await Promise.resolve();
		expect(document.documentElement.hasAttribute("data-theme-transition")).toBe(false);
	});

	it("快速连续切换时只允许最后一次动画清理隔离状态", async () => {
		const firstReady = deferred();
		const firstFinished = deferred();
		const secondReady = deferred();
		const secondFinished = deferred();
		const transitions = [
			{ ready: firstReady.promise, finished: firstFinished.promise },
			{ ready: secondReady.promise, finished: secondFinished.promise },
		];
		let index = 0;
		const animate = vi.fn(() => ({}) as Animation);

		Object.defineProperty(document.documentElement, "animate", {
			configurable: true,
			value: animate,
		});
		Object.defineProperty(document, "startViewTransition", {
			configurable: true,
			value: vi.fn((callback: () => void) => {
				callback();
				return transitions[index++];
			}),
		});

		withThemeTransition(() => {}, { x: 10, y: 20 });
		withThemeTransition(() => {}, { x: 30, y: 40 });

		firstReady.resolve();
		await firstReady.promise;
		await Promise.resolve();
		expect(animate).not.toHaveBeenCalled();

		secondReady.resolve();
		await secondReady.promise;
		await Promise.resolve();
		expect(animate).toHaveBeenCalledOnce();

		firstFinished.resolve();
		await firstFinished.promise;
		await Promise.resolve();
		expect(document.documentElement.hasAttribute("data-theme-transition")).toBe(true);

		secondFinished.resolve();
		await secondFinished.promise;
		await Promise.resolve();
		expect(document.documentElement.hasAttribute("data-theme-transition")).toBe(false);
	});
});

describe("applyTheme window background", () => {
	it("切换主题与明暗时把实际背景色同步给原生窗口", async () => {
		installMatchMedia();
		const setBackgroundColor = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { window: { setBackgroundColor } },
		});
		try {
			const { applyTheme } = await import("./apply.js");
			applyTheme("dark", "default");
			applyTheme("dark", "default");
			expect(setBackgroundColor).toHaveBeenCalledTimes(1);
			expect(setBackgroundColor).toHaveBeenLastCalledWith("#14161e");

			applyTheme("light", "default");
			expect(setBackgroundColor).toHaveBeenCalledTimes(2);
			expect(setBackgroundColor).toHaveBeenLastCalledWith("#ffffff");
		} finally {
			delete (window as unknown as { astravia?: unknown }).astravia;
		}
	});
});
