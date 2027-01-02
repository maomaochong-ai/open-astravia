// @vitest-environment jsdom
import type { PluginAiApi, PluginDesktopControlApi } from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FarsightActivityStore } from "../src/activity-store";
import { FarsightCompanion, type FarsightCompanionDeps, type FarsightHostReply } from "../src/companion";
import { writeFarsightPrefs } from "../src/preferences";
import { createFarsightRepository } from "../src/repository";

function memoryStorage() {
	const files = new Map<string, string>();
	return {
		api: {
			async list(prefix?: string) {
				return [...files.keys()].filter((key) => !prefix || key.startsWith(prefix));
			},
			async readFile(path: string) {
				return files.get(path) ?? null;
			},
			async writeFile(path: string, content: string) {
				files.set(path, content);
			},
		},
	};
}

function createDesktopControl(): PluginDesktopControlApi {
	return {
		async elementSnapshot() {
			return { target: "own-window", revision: 1, elements: [] };
		},
		async screenSnapshot() {
			return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
		},
		async act() {
			return { target: "own-window", revision: 2 };
		},
		async permissionStatus() {
			return { supported: true, microphone: true, accessibility: true, screenRecording: true };
		},
		async permissionRequest() {
			return { granted: true };
		},
	} as unknown as PluginDesktopControlApi;
}

function createWatchHarness() {
	const resolvers: Array<(value: FarsightHostReply | null) => void> = [];
	const options: Array<Parameters<NonNullable<FarsightCompanionDeps["watchHostReply"]>>[0]> = [];
	const watchHostReply = vi.fn((next?: Parameters<NonNullable<FarsightCompanionDeps["watchHostReply"]>>[0]) => {
		options.push(next);
		return {
			promise: new Promise<FarsightHostReply | null>((resolve) => {
				resolvers.push(resolve);
			}),
			dispose: () => undefined,
		};
	});
	return { resolvers, options, watchHostReply };
}

async function flushAsync(): Promise<void> {
	for (let index = 0; index < 4; index += 1) await Promise.resolve();
}

describe("Farsight host conversation reply loop", () => {
	beforeEach(() => {
		writeFarsightPrefs({
			mode: "drive",
			screenControl: true,
			controlTarget: "own-window",
			ttsOn: true,
			duplex: false,
			sttEngine: "stream",
		});
	});

	it("writes the host agent reply back into the record, lastContext and speech after 让 Agent …", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const store = new FarsightActivityStore();
		const speak = vi.fn();
		const sent: string[] = [];
		const { resolvers, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					return {
						modelKey: "local",
						text: "",
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt(text: string) {
					sent.push(text);
					return { status: "sent" as const };
				},
			},
			getActiveConversationId: () => "session-host",
			watchHostReply,
			speak,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("让 Agent 整理今天的记录", "text");
		expect(sent).toEqual(["整理今天的记录"]);
		expect(record?.status).toBe("done");

		// 宿主 Agent 这一轮结束，回复回流。
		resolvers[0]?.({ reply: "这是整理后的会议纪要。", stopReason: "stop", sessionId: "session-host" });
		await flushAsync();
		await vi.waitFor(async () => {
			const records = await repository.list();
			expect(records[0]?.agentReply).toBe("这是整理后的会议纪要。");
			expect(records[0]?.trace?.find((entry) => entry.kind === "reply")?.text).toBe("这是整理后的会议纪要。");
			expect(records[0]?.events?.some((event) => event.type === "transcript")).toBe(true);
			expect(
				records[0]?.events?.some(
					(event) => event.type === "service" && event.text.includes("这是整理后的会议纪要。"),
				),
			).toBe(true);
		});
		expect(speak).toHaveBeenCalledWith("这是整理后的会议纪要。");
		expect(store.getState().events.some((event) => event.type === "service" && event.text.includes("这是整理后的会议纪要。"))).toBe(true);

		// 后续「继续」基于宿主 Agent 的真实回复继续，而不是占位文案。
		const followUp = await companion.handleTranscript("继续", "text");
		expect(followUp?.agentReply).toBe("这是整理后的会议纪要。");
	});

	it("logs a localized timeout event and never speaks the placeholder when no host reply arrives", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const store = new FarsightActivityStore();
		const speak = vi.fn();
		const { resolvers, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					return {
						modelKey: "local",
						text: "",
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				}
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt() {
					return { status: "sent" as const };
				},
			},
			getActiveConversationId: () => "session-host",
			watchHostReply,
			speak,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("让 Agent 整理今天的记录", "text");
		expect(record?.status).toBe("done");
		expect(speak).not.toHaveBeenCalled();

		resolvers[0]?.(null);
		await flushAsync();
		await vi.waitFor(() => {
			expect(
				store
					.getState()
					.events.some(
						(event) =>
							event.type === "service" && event.text === "等待宿主 Agent 回复超时，未播报占位内容",
					),
			).toBe(true);
		});
		expect(speak).not.toHaveBeenCalled();
		await vi.waitFor(async () => {
			const records = await repository.list();
			expect(
				records[0]?.events?.some(
					(event) => event.type === "service" && event.text === "等待宿主 Agent 回复超时，未播报占位内容",
				),
			).toBe(true);
			expect(records[0]?.events?.some((event) => event.type === "transcript")).toBe(true);
		});
		const records = await repository.list();
		expect(records[0]?.agentReply).toBe("已发给 Agent 开始执行。");
	});

	it("hands an unplannable voice goal to the host conversation, binds the new session and streams the reply back", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const store = new FarsightActivityStore();
		const speak = vi.fn();
		let activeConversationId: string | null = null;
		const created: string[] = [];
		const { resolvers, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					return {
						modelKey: "local",
						text: "",
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt() {
					return { status: "sent" as const };
				},
				async createTaskSession(prompt: string) {
					created.push(prompt);
					activeConversationId = "session-new";
					return { status: "sent" as const, sessionPath: "C:/sessions/new.json" };
				},
			},
			getActiveConversationId: () => activeConversationId,
			getWorkspaceCwd: () => "C:/workspace",
			watchHostReply,
			speak,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => null,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("帮我梳理这个项目的发布流程", "text");
		expect(created).toEqual(["帮我梳理这个项目的发布流程"]);
		expect(record?.sessionId).toBe("session-new");

		resolvers[0]?.({ reply: "发布流程分为构建、校验与上传三步。", stopReason: "stop", sessionId: "session-new" });
		await flushAsync();
		await vi.waitFor(async () => {
			const records = await repository.list();
			expect(records[0]?.agentReply).toBe("发布流程分为构建、校验与上传三步。");
			expect(records[0]?.sessionId).toBe("session-new");
			expect(records[0]?.events?.some((event) => event.type === "transcript")).toBe(true);
			expect(
				records[0]?.events?.some(
					(event) => event.type === "service" && event.text.includes("发布流程分为构建、校验与上传三步。"),
				),
			).toBe(true);
		});
		expect(speak).toHaveBeenCalledWith("发布流程分为构建、校验与上传三步。");
	});

	it("logs a queued event, keeps waiting and uses a queued placeholder when the host agent is busy", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const store = new FarsightActivityStore();
		const speak = vi.fn();
		const { resolvers, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					throw new Error("local planner should not run");
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt() {
					return { status: "queued" as const };
				},
			},
			getActiveConversationId: () => "session-host",
			watchHostReply,
			speak,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("让 Agent 整理今天的记录", "text");
		expect(record?.status).toBe("done");
		expect(record?.agentReply).toContain("排队");
		expect(record?.agentReply).not.toContain("已发给 Agent 开始执行");
		expect(
			store.getState().events.some((event) => event.type === "service" && event.text.includes("已排队")),
		).toBe(true);
		expect(watchHostReply).toHaveBeenCalledTimes(1);
		expect(speak).not.toHaveBeenCalled();

		resolvers[0]?.({ reply: "排队后完成整理的纪要", stopReason: "stop", sessionId: "session-host" });
		await flushAsync();
		await vi.waitFor(async () => {
			const records = await repository.list();
			expect(records[0]?.agentReply).toBe("排队后完成整理的纪要");
		});
		expect(speak).toHaveBeenCalledWith("排队后完成整理的纪要");
	});

	it("does not report a queued natural-language handoff as already handed off", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const store = new FarsightActivityStore();
		const spoke = vi.fn();
		const { resolvers, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					throw new Error("local planner should not run");
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt() {
					return { status: "queued" as const };
				},
			},
			getActiveConversationId: () => "session-host",
			watchHostReply,
			speak: spoke,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("帮我看一下当前窗口并总结", "stream");
		expect(record?.status).toBe("done");
		expect(record?.agentReply).toContain("排队");
		const serviceTexts = store
			.getState()
			.events.filter((event) => event.type === "service")
			.map((event) => event.text);
		expect(serviceTexts.some((text) => text.includes("已排队"))).toBe(true);
		expect(serviceTexts.some((text) => text.includes("已将语音指令"))).toBe(false);

		resolvers[0]?.({ reply: "当前窗口是设置页。", stopReason: "stop", sessionId: "session-host" });
		await flushAsync();
		await vi.waitFor(async () => {
			const records = await repository.list();
			expect(records[0]?.agentReply).toBe("当前窗口是设置页。");
		});
		expect(spoke).toHaveBeenCalledWith("当前窗口是设置页。");
	});

	it("streams host reply tokens into the activity store and keeps the host stream after run finalize", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const store = new FarsightActivityStore();
		const { resolvers, options, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					throw new Error("local planner should not run when host agent accepts the message");
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt() {
					return { status: "sent" as const };
				},
			},
			getActiveConversationId: () => "session-host",
			watchHostReply,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("让 Agent 并行调研三个项目并对比", "text");
		expect(record?.id).toBeTruthy();
		// 并行调研/对比类目标给宿主 Agent 更长的等待窗口。
		expect(options[0]?.timeoutMs).toBe(600_000);
		expect(options[0]?.recordId).toBe(record?.id);
		expect(store.getState().active).toBeNull();

		options[0]?.onTurnStart?.();
		expect(store.getState().hostStreams).toEqual([
			expect.objectContaining({ recordId: record?.id, status: "streaming", text: "" }),
		]);
		options[0]?.onText?.("正在整理", "正在整理");
		options[0]?.onText?.("正在整理三个项目的许可证差异。", "三个项目的许可证差异。");
		expect(store.getState().hostStreams[0]?.text).toBe("正在整理三个项目的许可证差异。");

		resolvers[0]?.({ reply: "三个项目的许可证差异如下。", stopReason: "stop", sessionId: "session-host" });
		await flushAsync();
		await vi.waitFor(async () => {
			const records = await repository.list();
			expect(records[0]?.agentReply).toBe("三个项目的许可证差异如下。");
		});
		expect(store.getState().hostStreams[0]).toMatchObject({
			recordId: record?.id,
			status: "done",
			text: "三个项目的许可证差异如下。",
		});
	});

	it("clears the host stream and skips the timeout event when the conversation switches away", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const store = new FarsightActivityStore();
		const { resolvers, options, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					throw new Error("local planner should not run");
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt() {
					return { status: "sent" as const };
				},
			},
			getActiveConversationId: () => "session-host",
			watchHostReply,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("让 Agent 整理今天的记录", "text");
		options[0]?.onTurnStart?.();
		options[0]?.onText?.("写了一半", "写了一半");
		resolvers[0]?.({ reply: "", stopReason: "session-changed", sessionId: "session-other" });
		await flushAsync();
		await vi.waitFor(() => {
			expect(store.getState().hostStreams).toEqual([]);
		});
		expect(
			store.getState().events.some((event) => event.type === "service" && event.text.includes("超时")),
		).toBe(false);
		const records = await repository.list();
		expect(records.find((item) => item.id === record?.id)?.agentReply).not.toBe("写了一半");
	});

	it("skips the timeout event and clears the host stream when the wait is disposed during plugin cleanup", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const store = new FarsightActivityStore();
		const { resolvers, options, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					throw new Error("local planner should not run");
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt() {
					return { status: "sent" as const };
				},
			},
			getActiveConversationId: () => "session-host",
			watchHostReply,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("让 Agent 整理今天的记录", "text");
		options[0]?.onTurnStart?.();
		options[0]?.onText?.("写到一半", "写到一半");
		resolvers[0]?.({ reply: "", stopReason: "disposed", sessionId: "session-host" });
		await flushAsync();
		await vi.waitFor(() => {
			expect(store.getState().hostStreams).toEqual([]);
		});
		expect(
			store.getState().events.some((event) => event.type === "service" && event.text.includes("超时")),
		).toBe(false);
		const records = await repository.list();
		const saved = records.find((item) => item.id === record?.id);
		expect(saved?.events?.some((event) => event.type === "service" && event.text.includes("超时"))).not.toBe(true);
	});

	it("routes natural language voice commands to the host agent as user messages before falling back to the local planner", async () => {
		const repository = createFarsightRepository(memoryStorage().api as never);
		const sent: string[] = [];
		const { resolvers, watchHostReply } = createWatchHarness();
		const companion = new FarsightCompanion({
			desktopControl: createDesktopControl(),
			ai: {
				async complete() {
					throw new Error("local planner should not run when host agent accepts the message");
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt(text: string) {
					sent.push(text);
					return { status: "sent" as const };
				},
			},
			getActiveConversationId: () => "session-host",
			watchHostReply,
			repository,
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		} as FarsightCompanionDeps);

		const record = await companion.handleTranscript("帮我看一下当前窗口并总结", "stream");
		expect(sent).toEqual(["帮我看一下当前窗口并总结"]);
		expect(record?.steps.some((step) => step.kind === "agent")).toBe(true);
		expect(record?.agentReply).toContain("交给宿主 Agent");

		resolvers[0]?.({ reply: "当前窗口是设置页。", stopReason: "stop", sessionId: "session-host" });
		await flushAsync();
		await vi.waitFor(async () => {
			const records = await repository.list();
			expect(records[0]?.agentReply).toBe("当前窗口是设置页。");
		});
	});
});
