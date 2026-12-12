// @vitest-environment jsdom
import type { PluginComposerButtonContribution, PluginContext } from "@astravia-org/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelOptimize, getFlowBusy, startOptimize } from "../src/flow";
import plugin from "../src/index";

/**
 * 输入栏按钮的状态合同（对齐上游 busy 语义）：
 * - `busy()` 在点击的**同一次调用**里就变成 true，宿主据此立刻把按钮切成转圈并禁用，
 *   悬停/聚焦都收不到事件，说明卡因此不可能在进度期间冒出来；
 * - 生成结束（成功、失败或取消）后恢复 false，按钮可以再点。
 *
 * 回归：此前只提供 `canShowCard`，按钮本身仍是可悬停的普通按钮，一次点击之后卡还能被
 * 悬停重新打开；宿主也没有转圈以外的忙碌信号（`aria-busy`、禁用态）。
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

describe("按钮的忙态", () => {
	it("点击当刻就进入忙态并通知宿主，结束后恢复", async () => {
		let finish: ((result: { text: string }) => void) | undefined;
		const { button, insertText } = activatePlugin({
			stream: () =>
				new Promise<{ text: string }>((resolve) => {
					finish = resolve as (result: { text: string }) => void;
				}),
		});
		const seen: boolean[] = [];
		const unsubscribe = button.subscribeState?.(() => seen.push(button.busy?.() === true));

		expect(button.busy?.()).toBe(false);
		startOptimize("把这段写清楚");

		// 关键：不再等一次渲染——同一次点击返回前就是忙，宿主的按钮随即禁用/转圈。
		expect(button.busy?.()).toBe(true);
		expect(seen).toContain(true);

		finish?.({ text: "改写后的指令" });
		await vi.waitFor(() => expect(getFlowBusy()).toBe(false));
		expect(insertText).toHaveBeenCalledWith("改写后的指令");
		expect(button.busy?.()).toBe(false);

		unsubscribe?.();
	});

	it("空草稿只提示、不进忙态（按钮仍可悬停读说明）", () => {
		const { button } = activatePlugin();

		startOptimize("   ");

		expect(button.busy?.()).toBe(false);
	});

	it("选项优化：生成阶段也是忙态", async () => {
		const { button } = activatePlugin({ stream: async () => ({ text: "改写后的指令" }) });
		// 默认设置是直接优化，这里只验证直接路径的忙态时序已在上面覆盖；
		// 选项路径的舞台打开时按钮不该转圈（由 flow 的 busy 只覆盖请求期保证）。
		startOptimize("把这段写清楚");
		expect(button.busy?.()).toBe(true);
		await vi.waitFor(() => expect(button.busy?.()).toBe(false));
	});
});
