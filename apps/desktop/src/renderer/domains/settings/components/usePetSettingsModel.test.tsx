// @vitest-environment jsdom
/**
 * 桌宠设置页：与参照实现一致的三个分区（显示 / 行为 / 动作）。
 *
 * 关键点是「大小」这一项——它写的是 `videoScale`（桌宠的缩放比），而不是 `size`：
 * 参照实现把「小 / 中 / 大」换成了百分比滑块，滚轮细调与设置页显示同一个值。
 */
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePetSettingsModel } from "./usePetSettingsModel";

const config = {
	schemaVersion: 4,
	enabled: true,
	autoMode: true,
	alwaysOnTop: true,
	size: 220,
	debugFrame: false,
	bubbleStyleId: "default",
	videoScale: 1,
	videoBaseSizeByAction: {},
};

const setConfig = vi.fn(async (patch: Record<string, unknown>) => ({ ...config, ...patch }));

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: vi.fn() }));

describe("usePetSettingsModel", () => {
	it("动作库按分组列出，缺素材的动作用 found=false 标出来", async () => {
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				pet: {
					getConfig: async () => config,
					onConfigChanged: () => () => undefined,
					getDecorations: async () => [],
					getActionVideos: async () => [
						{ id: "stoat_sleep_lie_on_cushion", found: true, url: "file:///a.webm" },
					],
					setConfig,
					show: async () => config,
					hide: async () => config,
					setAction: vi.fn(),
				},
			},
		});

		const { result } = renderHook(() => usePetSettingsModel());
		await waitFor(() => expect(result.current.actionGroups.length).toBeGreaterThan(0));

		// 动作素材是另一个 IPC，比分组晚一拍：等到它落地再断言。
		await waitFor(() => {
			const actions = result.current.actionGroups.flatMap((group) => group.actions);
			expect(actions.find((action) => action.id === "stoat_sleep_lie_on_cushion")?.videoUrl).toBe("file:///a.webm");
		});

		const actions = result.current.actionGroups.flatMap((group) => group.actions);
		// 没给素材的动作没有 videoUrl：卡片上会显示「缺素材」，而不是一个打不开的播放器。
		expect(actions.find((action) => action.id !== "stoat_sleep_lie_on_cushion")?.videoUrl).toBeUndefined();
	});

	it("大小滑块读写的百分比就是 videoScale，范围与步长与桌宠本体一致", async () => {
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				pet: {
					getConfig: async () => config,
					onConfigChanged: () => () => undefined,
					getDecorations: async () => [],
					getActionVideos: async () => [],
					setConfig,
					show: async () => config,
					hide: async () => config,
					setAction: vi.fn(),
				},
			},
		});

		const { result } = renderHook(() => usePetSettingsModel());
		await waitFor(() => expect(result.current.size.value).toBe(1));

		// 0.4–2.5，5% 一档：与 shared/pet-config 的归一化同源。
		expect(result.current.size.min).toBe(0.4);
		expect(result.current.size.max).toBe(2.5);
		expect(result.current.size.step).toBe(0.05);

		result.current.size.onCommit(1.5);
		await waitFor(() => expect(setConfig).toHaveBeenCalledWith({ videoScale: 1.5 }));
	});
});
