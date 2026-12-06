// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { type ComponentType, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prefetchSettingsTab, SETTINGS_TAB_LOADERS, useIdleSettingsTabPrefetch } from "./settings-tab-loaders";

const originalRequestIdle = window.requestIdleCallback as typeof window.requestIdleCallback | undefined;
const originalCancelIdle = window.cancelIdleCallback as typeof window.cancelIdleCallback | undefined;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	if (originalRequestIdle) window.requestIdleCallback = originalRequestIdle;
	else Reflect.deleteProperty(window, "requestIdleCallback");
	if (originalCancelIdle) window.cancelIdleCallback = originalCancelIdle;
	else Reflect.deleteProperty(window, "cancelIdleCallback");
});

describe("settings tab code prefetch", () => {
	it("loads only the selected tab and allows a later retry", async () => {
		const loadGeneral = vi
			.spyOn(SETTINGS_TAB_LOADERS, "general")
			.mockRejectedValueOnce(new Error("chunk unavailable"))
			.mockResolvedValue({ default: () => createElement("div") });
		const loadModels = vi.spyOn(SETTINGS_TAB_LOADERS, "models");
		prefetchSettingsTab("general");
		await Promise.resolve();
		prefetchSettingsTab("general");
		prefetchSettingsTab("unknown");
		expect(loadGeneral).toHaveBeenCalledTimes(2);
		expect(loadModels).not.toHaveBeenCalled();
	});
});

function stubIdleCallbacks(): { drain: () => void } {
	const pending: Array<() => void> = [];
	window.requestIdleCallback = (callback: IdleRequestCallback): number => {
		pending.push(() => callback({ didTimeout: false, timeRemaining: () => 8 }));
		return pending.length;
	};
	window.cancelIdleCallback = () => {};
	return {
		drain: () => {
			while (pending.length > 0) pending.shift()?.();
		},
	};
}

function spyOnTabLoaders(): string[] {
	const calls: string[] = [];
	const loaders = SETTINGS_TAB_LOADERS as unknown as Record<string, () => Promise<{ default: ComponentType }>>;
	for (const tab of Object.keys(loaders)) {
		vi.spyOn(loaders, tab).mockImplementation(() => {
			calls.push(tab);
			return Promise.resolve({ default: () => createElement("div") });
		});
	}
	return calls;
}

describe("settings tab idle prefetch", () => {
	it("空闲时逐个预取全部标签，常用标签排在最前并跳过当前标签", () => {
		const idle = stubIdleCallbacks();
		const calls = spyOnTabLoaders();
		renderHook(() => useIdleSettingsTabPrefetch("general"));
		idle.drain();
		const expected = Object.keys(SETTINGS_TAB_LOADERS).filter((tab) => tab !== "general");
		expect(calls.slice(0, 2)).toEqual(["appearance", "models"]);
		expect(calls).toHaveLength(expected.length);
		expect(new Set(calls).size).toBe(calls.length);
		expect(calls).not.toContain("general");
	});

	it("离开设置页后不再预取剩余标签", () => {
		const idle = stubIdleCallbacks();
		const calls = spyOnTabLoaders();
		const { unmount } = renderHook(() => useIdleSettingsTabPrefetch("general"));
		unmount();
		idle.drain();
		expect(calls).toHaveLength(0);
	});
});
