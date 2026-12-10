import { describe, expect, it, vi } from "vitest";
import { confirmCandidate, confirmPreset, getFlowState, startOptimize } from "../src/flow";
import { setRuntime, setRuntimeSettings } from "../src/runtime";
import { defaultSettings } from "../src/settings";

/**
 * 全链路：点魔杖 →（选项优化时）挑方向 → 生成 → 写回，状态必须回到 idle。
 *
 * 用户报过「点了只转圈、文字不变」和「舞台一直挂着不收」。这里用真实流程函数锁住
 * 三条可观察结果：写回内容、状态收敛、多版本是否登台。
 */
function installRuntime(overrides: Partial<ReturnType<typeof defaultSettings>> = {}): {
	readonly insertText: ReturnType<typeof vi.fn>;
	readonly notify: ReturnType<typeof vi.fn>;
	readonly setStream: (impl: () => Promise<{ text: string }>) => void;
} {
	const insertText = vi.fn();
	const notify = vi.fn();
	let streamImpl: () => Promise<{ text: string }> = async () => ({ text: "rewritten" });
	setRuntime({
		ctx: {
			ui: { notify, openWorkspaceView: vi.fn() },
			i18n: { t: (key: string) => key, locale: "zh", onChange: () => ({ dispose: () => undefined }) },
			ai: {
				stream: () => streamImpl(),
			},
			conversation: { insertText },
			storage: { writeFile: vi.fn(async () => undefined), readFile: vi.fn(async () => null) },
		},
		settings: { ...defaultSettings(), ...overrides },
		recent: [],
		releaseConversation: () => undefined,
	} as never);
	setRuntimeSettings({ ...defaultSettings(), ...overrides });
	return { insertText, notify, setStream: (impl) => {
		streamImpl = impl;
	} };
}

describe("优化全链路", () => {
	it("直接优化 + 单版本：写回输入框并回到 idle", async () => {
		const { insertText } = installRuntime({ mode: "direct", resultCount: 1 });

		startOptimize("把日志说清楚");
		await vi.waitFor(() => expect(insertText).toHaveBeenCalledWith("rewritten"));
		expect(getFlowState().phase).toBe("idle");
	});

	it("直接优化 + 多版本：登台等挑选，此时不写回", async () => {
		const { insertText } = installRuntime({ mode: "direct", resultCount: 2 });

		startOptimize("把日志说清楚");
		await vi.waitFor(() => expect(getFlowState().phase).toBe("results"));
		const state = getFlowState();
		if (state.phase !== "results") throw new Error("expected results");
		expect(state.staged).toBe(true);
		expect(state.candidates).toHaveLength(2);
		expect(insertText).not.toHaveBeenCalled();
	});

	it("多版本挑一个「使用」：写回并回到 idle（舞台随之收场）", async () => {
		const { insertText } = installRuntime({ mode: "direct", resultCount: 2 });
		startOptimize("把日志说清楚");
		// 等到候选生成完（selected 被设上）再点「使用」；生成期间按钮本来就是禁用的。
		await vi.waitFor(() => {
			const state = getFlowState();
			if (state.phase !== "results" || state.selected === null) throw new Error("still generating");
		});

		confirmCandidate();

		await vi.waitFor(() => expect(insertText).toHaveBeenCalledWith("rewritten"));
		expect(getFlowState().phase).toBe("idle");
	});

	it("选项优化：先挑方向，再生成，单版本直接写回", async () => {
		const { insertText } = installRuntime({ mode: "options", resultCount: 1 });

		startOptimize("把日志说清楚");
		expect(getFlowState().phase).toBe("choosing");

		confirmPreset();

		await vi.waitFor(() => expect(insertText).toHaveBeenCalledWith("rewritten"));
		expect(getFlowState().phase).toBe("idle");
	});

	it("生成失败：提示原因并回到 idle，而不是一直挂着", async () => {
		const { insertText, notify, setStream } = installRuntime({ mode: "direct", resultCount: 1 });
		setStream(async () => {
			throw new Error("no model");
		});

		startOptimize("把日志说清楚");

		await vi.waitFor(() => expect(notify).toHaveBeenCalled());
		expect(String(notify.mock.calls[0]?.[0]?.message)).toContain("no model");
		expect(getFlowState().phase).toBe("idle");
		expect(insertText).not.toHaveBeenCalled();
	});
});
