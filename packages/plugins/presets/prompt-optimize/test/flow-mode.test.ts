import { describe, expect, it, vi } from "vitest";
import { cancelOptimize, getFlowState, startOptimize } from "../src/flow";
import { getRuntime, setRuntime, setRuntimeSettings } from "../src/runtime";
import { defaultSettings } from "../src/settings";

/**
 * 设置里的「优化方式」决定点魔杖之后走哪条路，而且改了必须**立刻**生效。
 *
 * 回归过一次真实缺陷：用户在设置里改成「直接优化」，点魔杖仍被提示
 * 「还没有可用的优化选项」——运行时还拿着激活那一刻的快照（旧模式是选项优化，
 * 方向又被清空了），于是走了选项分支。
 */
function getRuntimeOrThrow(): NonNullable<ReturnType<typeof getRuntime>> {
	const runtime = getRuntime();
	if (!runtime) throw new Error("runtime not installed");
	return runtime;
}

function installRuntime(settings = defaultSettings((key) => key)): {
	readonly notify: ReturnType<typeof vi.fn>;
	readonly insertText: ReturnType<typeof vi.fn>;
} {
	const notify = vi.fn();
	const insertText = vi.fn();
	const stream = vi.fn(async () => ({ text: "rewritten" }));
	setRuntime({
		ctx: {
			ui: { notify, openWorkspaceView: vi.fn() },
			i18n: { t: (key: string) => key, locale: "zh", onChange: () => ({ dispose: () => undefined }) },
			ai: { stream },
			conversation: { insertText },
			storage: { writeFile: vi.fn(async () => undefined), readFile: vi.fn(async () => null) },
		},
		settings,
		recent: [],
		releaseConversation: () => undefined,
	} as never);
	return { notify, insertText };
}

describe("改写结果写回输入框", () => {
	// 回归：点下去只转圈、文字不变。直接优化必须真的把结果写回草稿。
	it("直接优化：模型返回的文本写回输入框", async () => {
		const { insertText } = installRuntime();
		const runtime = getRuntimeOrThrow();
		(runtime.ctx.ai as unknown as { stream: () => Promise<{ text: string }> }).stream = async () => ({
			text: "改写后的指令",
			stopReason: "stop",
			usage: {},
			modelKey: "m",
		} as never) as never;

		startOptimize("把这段写清楚");
		await vi.waitFor(() => expect(insertText).toHaveBeenCalledWith("改写后的指令"));
	});

	it("模型结果与原稿相同时也照实写回，不再弹「和之前一样」", async () => {
		const { insertText, notify } = installRuntime();
		const runtime = getRuntimeOrThrow();
		(runtime.ctx.ai as unknown as { stream: () => Promise<{ text: string }> }).stream = async () => ({
			text: "把这段写清楚",
		} as never) as never;

		startOptimize("把这段写清楚");
		await vi.waitFor(() => expect(insertText).toHaveBeenCalledWith("把这段写清楚"));
		expect(notify).not.toHaveBeenCalled();
	});

	it("发给模型的是带改写要求的系统提示词，草稿包在 <draft> 里", async () => {
		const { insertText } = installRuntime();
		const runtime = getRuntimeOrThrow();
		const stream = vi.fn(async () => ({ text: "改写后的指令" }));
		(runtime.ctx.ai as unknown as { stream: typeof stream }).stream = stream as never;

		startOptimize("把这段写清楚");
		await vi.waitFor(() => expect(insertText).toHaveBeenCalled());

		const [request] = stream.mock.calls[0] as unknown as [{ systemPrompt: string; prompt: string }];
		expect(request.systemPrompt).toContain("Make it clear and specific");
		expect(request.prompt).toContain("<draft>\n把这段写清楚\n</draft>");
		// 直接优化且未填指引时不能出现空的「Additional requirements」。
		expect(request.prompt).not.toContain("Additional requirements");
	});
});

describe("优化方式的运行时分派", () => {
	it("直接优化：即使方向全空也直接改写，不提示没有可用选项", async () => {
		const { notify } = installRuntime({ ...defaultSettings((key) => key), mode: "direct", presets: [] });

		startOptimize("把这段写清楚");
		await vi.waitFor(() => expect(getFlowState().phase).toBe("idle"));

		expect(notify).not.toHaveBeenCalled();
	});

	it("设置页改完立刻生效：改成直接优化后不再走选项分支", async () => {
		const { notify } = installRuntime({
			...defaultSettings((key) => key),
			mode: "options",
			presets: [],
		});
		// 用户在设置里切到「直接优化」。
		setRuntimeSettings({ ...defaultSettings((key) => key), mode: "direct", presets: [] });

		startOptimize("把这段写清楚");
		await vi.waitFor(() => expect(getFlowState().phase).toBe("idle"));

		expect(notify).not.toHaveBeenCalled();
	});

	it("选项优化且方向为空时才提示去设置里添加", async () => {
		const { notify } = installRuntime({ ...defaultSettings((key) => key), mode: "options", presets: [] });

		startOptimize("把这段写清楚");

		expect(notify).toHaveBeenCalledWith({ message: "notice.noPresets", variant: "info" });
		expect(getFlowState().phase).toBe("idle");
	});

	it("失败时给出可读原因并把流程复位，原稿保持不变", async () => {
		const { notify, insertText } = installRuntime();
		const runtime = getRuntimeOrThrow();
		(runtime.ctx.ai as unknown as { stream: () => Promise<never> }).stream = async () => {
			throw new Error(
				"Error invoking remote method 'astravia:plugins:capabilities:ai:stream': CapabilityError: Insufficient Balance (request_id: e306)",
			);
		};

		startOptimize("原文");
		await vi.waitFor(() =>
			expect(notify).toHaveBeenCalledWith({
				message: "notice.failed Insufficient Balance (request_id: e306)",
				variant: "error",
			}),
		);
		expect(insertText).not.toHaveBeenCalled();
		expect(getFlowState().phase).toBe("idle");
	});

	it("空草稿：提示先输入内容，不发起请求", () => {
		const { notify } = installRuntime();

		startOptimize("   ");

		expect(notify).toHaveBeenCalledWith({ message: "notice.emptyDraft", variant: "info" });
		cancelOptimize();
	});
});
