// @vitest-environment jsdom
import type { PluginComposerButtonContribution, PluginContext } from "@astravia-org/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelOptimize, getFlowBusy, startOptimize } from "../src/flow";
import plugin from "../src/index";

/**
 * 输入栏按钮在请求期间换转圈，这时悬停不该再弹说明卡。
 *
 * 回归过一次体验缺陷：改写进行中鼠标扫过魔杖，照样弹出「这个按钮能做什么」的卡，
 * 卡压在输入框上，说的却和眼前的进度无关。判定走 `canShowCard`：宿主在**开卡那一刻**
 * 问一次，所以这里断言的是那个谓词本身跟着 busy 走，不是渲染。
 */
function activatePlugin(options: { readonly stream?: () => Promise<{ text: string }> } = {}): {
	readonly button: PluginComposerButtonContribution;
	readonly insertText: ReturnType<typeof vi.fn>;
} {
	let registered: PluginComposerButtonContribution | undefined;
	const insertText = vi.fn();
	const ctx = {
		conversation: { on: () => ({ dispose: () => undefined }), insertText },
		i18n: { t: (key: string) => key, locale: "zh", onChange: () => ({ dispose: () => undefined }) },
		storage: { readFile: async () => null, writeFile: async () => undefined },
		ai: { stream: options.stream ?? (async () => ({ text: "" })) },
		ui: {
			notify: vi.fn(),
			openWorkspaceView: vi.fn(),
			registerGlobalSlot: vi.fn(),
			registerWorkspaceView: vi.fn(),
			registerComposerButton: (button: PluginComposerButtonContribution) => {
				registered = button;
			},
		},
	} as unknown as PluginContext;

	plugin.activate(ctx);
	if (!registered) throw new Error("composer button was not registered");
	return { button: registered, insertText };
}

afterEach(() => {
	cancelOptimize();
	plugin.deactivate?.();
});

describe("请求期间的说明卡", () => {
	it("改写进行中不弹说明卡，结束后恢复", async () => {
		let finish: ((result: { text: string }) => void) | undefined;
		const { button, insertText } = activatePlugin({
			stream: () =>
				new Promise<{ text: string }>((resolve) => {
					finish = resolve as (result: { text: string }) => void;
				}),
		});

		expect(button.canShowCard?.()).toBe(true);

		startOptimize("把这段写清楚");
		expect(getFlowBusy()).toBe(true);
		expect(button.canShowCard?.()).toBe(false);

		finish?.({ text: "改写后的指令" });
		await vi.waitFor(() => expect(getFlowBusy()).toBe(false));
		expect(insertText).toHaveBeenCalledWith("改写后的指令");
		// 转圈停了，卡又能弹了。
		expect(button.canShowCard?.()).toBe(true);
	});

	it("空草稿只提示、不进请求，卡照旧可弹", () => {
		const { button } = activatePlugin();

		startOptimize("   ");

		expect(getFlowBusy()).toBe(false);
		expect(button.canShowCard?.()).toBe(true);
	});
});
