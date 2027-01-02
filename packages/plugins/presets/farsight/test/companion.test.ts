// @vitest-environment jsdom
import type {
	PluginAiApi,
	PluginDesktopAction,
	PluginDesktopControlApi,
	PluginDesktopElement,
} from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FarsightActivityStore } from "../src/activity-store";
import { FarsightCompanion } from "../src/companion";
import type { FarsightExecutionRecord } from "../src/model";
import { writeFarsightPrefs } from "../src/preferences";
import { createFarsightRepository } from "../src/repository";

const elements: PluginDesktopElement[] = [
	{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 },
	{ n: 1, role: "button", name: "删除", x: 200, y: 100, w: 80, h: 32 },
];

function memoryStorage() {
	const files = new Map<string, string>();
	return {
		files,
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

function createHarness(
	plannerText = '[{"verb":"click","element":0}]',
	pointerResolver?: (input: { task: string }) => Promise<{ x: number; y: number; ms?: number } | null>,
	speak?: (text: string) => void,
) {
	const acts: PluginDesktopAction[] = [];
	const launched: string[] = [];
	const opened: string[] = [];
	let revision = 0;
	const desktopControl: PluginDesktopControlApi = {
		async elementSnapshot() {
			revision += 1;
			return { target: "own-window", revision, elements };
		},
		async screenSnapshot() {
			revision += 1;
			return { target: "own-window", revision, dataUrl: "data:image/png;base64,AA==" };
		},
		async act(input) {
			acts.push(input.action);
			revision += 1;
			return { target: "own-window", revision };
		},
		async launchApp(input) {
			launched.push(input.name);
			return { launched: true };
		},
		async permissionStatus() {
			return { supported: true, microphone: true, accessibility: false, screenRecording: false };
		},
		async permissionRequest() {
			return { granted: true };
		},
	};
	const ai: PluginAiApi = {
		async listModels() {
			return { defaultModel: null, models: [] };
		},
		async complete() {
			return {
				modelKey: "local",
				text: plannerText,
				stopReason: "stop",
				usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
			};
		},
		async stream(_request, options) {
			const result = {
				modelKey: "local",
				text: plannerText,
				stopReason: "stop" as const,
				usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
			};
			options?.onTextDelta?.({ delta: plannerText, text: plannerText });
			return result;
		},
		async chat() {
			throw new Error("unused");
		},
	};
	const storage = memoryStorage();
	const repository = createFarsightRepository(storage.api as never);
	const saved: FarsightExecutionRecord[] = [];
	const originalSave = repository.save;
	repository.save = async (record) => {
		saved.push(record);
		await originalSave(record);
	};
	const store = new FarsightActivityStore();
	const companion = new FarsightCompanion({
		desktopControl,
		ai,
		repository,
		store,
		locale: () => "zh",
		openExternal: (url) => opened.push(url),
		visionPlanner: async () => null,
		...(pointerResolver ? { pointerResolver } : {}),
		...(speak ? { speak } : {}),
	});
	return { acts, launched, opened, saved, store, companion, repository };
}

describe("FarsightCompanion", () => {
	beforeEach(() => {
		window.localStorage.clear();
		writeFarsightPrefs({
			mode: "drive",
			screenControl: true,
			ttsOn: false,
			controlTarget: "own-window",
			visionModel: "builtin-local:qwen2.5-vl-7b",
		});
	});

	it("runs quick-rule element clicks, re-verifies and records execution", async () => {
		const harness = createHarness();
		const record = await harness.companion.handleTranscript("发送消息");
		expect(harness.acts).toEqual([{ type: "click", element: 0 }]);
		expect(record).toMatchObject({ goal: "发送消息", status: "done" });
		expect(record?.steps[0]).toMatchObject({ status: "done", note: "已复核" });
		expect(harness.saved).toHaveLength(1);
		const types = harness.store.getState().events.map((event) => event.type);
		expect(types).toContain("transcript");
		expect(types).toContain("command");
	});

	it("binds the recordId to the active execution before finalize and persists the run's audit events", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness('[{"verb":"click","element":1}]');
		harness.store.pushEvent({ type: "service", text: "上一轮事件" });
		await harness.companion.handleTranscript("把刚才的事处理一下");
		const active = harness.store.getState().active;
		expect(active?.recordId).toMatch(/^exec-/);
		expect(active?.recordId).toBeTruthy();
		const stepId = active?.steps[0]?.id ?? "";
		const record = await harness.companion.resolveConfirm(stepId, true);
		expect(record?.id).toBe(active?.recordId);
		expect(harness.saved.at(-1)?.id).toBe(active?.recordId);
		expect(record?.events?.some((event) => event.type === "transcript" && event.text === "把刚才的事处理一下")).toBe(
			true,
		);
		expect(record?.events?.some((event) => event.type === "command")).toBe(true);
		expect(record?.events?.some((event) => event.text === "上一轮事件")).toBe(false);
		expect(harness.saved.at(-1)?.events).toEqual(record?.events);
		writeFarsightPrefs({ mode: "drive" });
	});

	it("uses model refinement for voice transcripts while leaving typed commands untouched", async () => {
		const refine = vi.fn(async (text: string) => (text === "打开描览器" ? "打开浏览器" : text));
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
			} as unknown as PluginDesktopControlApi,
			ai: { async complete() { throw new Error("unused"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			refineTranscript: refine,
		});
		await companion.handleTranscript("发送消息", "local");
		expect(refine).not.toHaveBeenCalled();
		store.pushEvent({ type: "service", text: "clear" });
		const streamStore = new FarsightActivityStore();
		const voiceCompanion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
			} as unknown as PluginDesktopControlApi,
			ai: { async complete() { throw new Error("unused"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: streamStore,
			locale: () => "zh",
			openExternal: () => undefined,
			refineTranscript: refine,
		});
		await voiceCompanion.handleTranscript("打开描览器", "stream");
		expect(refine).toHaveBeenCalledWith("打开描览器", expect.objectContaining({ mode: "drive", locale: "zh" }));
		expect(streamStore.getState().events.some((e) => e.type === "transcript" && e.text === "打开浏览器")).toBe(true);
	});

	it("delegates complex research/document tasks to a dedicated host agent session", async () => {
		const prompts: string[] = [];
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
			} as unknown as PluginDesktopControlApi,
			ai: {
				async stream() {
					return {
						modelKey: "local",
						text: '[{"verb":"delegate","text":"搜索 GitHub 开源项目资料并整理成 Markdown 文档"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt() {
					return { status: "sent" };
				},
				async createTaskSession(prompt) {
					prompts.push(prompt);
					return { status: "sent", sessionPath: "/sessions/farsight-task.jsonl" };
				},
			},
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript("打开百度，整理一份开源项目github资料，md格式");
		expect(prompts).toHaveLength(1);
		expect(prompts[0]).toContain("搜索 GitHub 开源项目资料并整理成 Markdown 文档");
		expect(prompts[0]).toContain("打开百度，整理一份开源项目github资料，md格式");
		expect(record?.agentSessionPath).toBe("/sessions/farsight-task.jsonl");
		expect(record?.steps[0]).toMatchObject({ kind: "agent", status: "done" });
		expect(record?.agentReply).toContain("已交给宿主 Agent");
	});

	it("opens a planner-provided URL once and saves a synthesized reply with the full URL", async () => {
		const url = "https://example.com/news";
		const harness = createHarness(`[{"verb":"open","target":"${url}"}]`);
		const record = await harness.companion.handleTranscript("帮我打开新闻页面");
		expect(harness.opened).toEqual([url]);
		expect(record?.steps[0]).toMatchObject({ status: "done", target: url });
		expect(record?.agentReply).toContain(url);
		expect(record?.agentReply).toContain("已完成 1 步");
		expect(harness.saved[0]).toMatchObject({ goal: "帮我打开新闻页面", agentReply: record?.agentReply });
	});

	it("opens a browser page and executes browser click commands with snapshot context", async () => {
		let plannerCalls = 0;
		const browser = {
			runtime: {
				status: vi.fn(async () => ({ phase: "ready" })),
				install: vi.fn(),
			},
			sessions: {
				create: vi.fn(async () => ({ id: "browser-1", status: "ready" })),
				get: vi.fn(async () => ({ id: "browser-1", status: "ready" })),
				close: vi.fn(async () => undefined),
			},
			navigate: vi.fn(async (sessionId: string, url: string) => ({
				sessionId,
				revision: 2,
				url,
				title: "Example",
			})),
			snapshot: vi.fn(async () => ({
				sessionId: "browser-1",
				revision: 2,
				url: "https://example.com",
				title: "Example",
				content: 'button "登录" [ref=@e1]',
			})),
			act: vi.fn(async (sessionId: string) => ({
				sessionId,
				revision: 3,
				url: "https://example.com/home",
				title: "Home",
				output: "clicked",
			})),
		};
		const prompts: string[] = [];
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					throw new Error("desktop action should not run for browser commands");
				},
				async launchApp() {
					return { launched: false };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			browser: browser as never,
			ai: {
				async complete(request: { prompt: string }) {
					prompts.push(request.prompt);
					plannerCalls += 1;
					return {
						modelKey: "local",
						text: plannerCalls === 1 ? '[{"verb":"browser_click","target":"@e1"}]' : '[{"verb":"done","text":"已登录"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript("打开网页 https://example.com 点击登录", "text");
		expect(browser.navigate).toHaveBeenCalledWith("browser-1", "https://example.com");
		expect(browser.act).toHaveBeenCalledWith(
			"browser-1",
			{ type: "click", target: "@e1" },
			{ snapshotRevision: 2, cursorLabel: "点击" },
		);
		expect(prompts.some((prompt) => prompt.includes('button "登录" [ref=@e1]'))).toBe(true);
		expect(record?.goal).toBe("打开网页 https://example.com 点击登录");
		expect(record?.steps.map((step) => step.kind)).toEqual(["browser_open", "browser_click"]);
		expect(record?.steps.every((step) => step.status === "done")).toBe(true);
	});

	it("persists streamed model planning output and final reply in the history trace", async () => {
		const harness = createHarness('[{"verb":"click","element":0}]');
		const record = await harness.companion.handleTranscript("帮我点发送");
		const modelTrace = record?.trace?.filter((entry) => entry.kind === "model") ?? [];
		expect(modelTrace.length).toBeGreaterThan(0);
		expect(modelTrace[0]).toMatchObject({ status: "done", round: 1 });
		expect(modelTrace[0]?.text).toContain('[{"verb":"click","element":0}]');
		expect(record?.trace?.some((entry) => entry.kind === "reply")).toBe(true);
		expect(harness.saved[0]?.trace).toEqual(record?.trace);
	});

	it("requires confirmation for high-risk destructive targets in auto mode too", async () => {
		const harness = createHarness('[{"verb":"click","element":1}]');
		await harness.companion.handleTranscript("把我刚才说的事处理一下");
		expect(harness.acts).toHaveLength(0);
		expect(harness.store.getState().active?.steps[0]).toMatchObject({ status: "confirm" });
		const stepId = harness.store.getState().active?.steps[0]?.id ?? "";
		const finalized = await harness.companion.resolveConfirm(stepId, true);
		expect(harness.acts).toEqual([{ type: "click", element: 1 }]);
		expect(finalized?.status).toBe("done");
	});

	it("skips a confirmed dry-run step without replaying the action", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness('[{"verb":"click","element":1}]');
		await harness.companion.handleTranscript("把我刚才说的事处理一下");
		const stepId = harness.store.getState().active?.steps[0]?.id ?? "";
		const finalized = await harness.companion.resolveConfirm(stepId, false);
		expect(harness.acts).toHaveLength(0);
		expect(finalized?.steps[0]).toMatchObject({ status: "done", note: "已跳过" });
	});

	it("requires confirmation for every mutating action in dry-run mode", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness('[{"verb":"click","element":0}]');
		await harness.companion.handleTranscript("把刚才说的事处理一下");
		expect(harness.store.getState().active?.steps[0]).toMatchObject({ status: "confirm" });
	});

	it("executes a confirmed dry-run step only after acceptance", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness('[{"verb":"click","element":1}]');
		const pending = await harness.companion.handleTranscript("把我刚才说的事处理一下");
		expect(pending).toBeNull();
		expect(harness.acts).toHaveLength(0);
		const stepId = harness.store.getState().active?.steps[0]?.id ?? "";
		const finalized = await harness.companion.resolveConfirm(stepId, true);
		expect(harness.acts).toEqual([{ type: "click", element: 1 }]);
		expect(finalized?.steps[0]).toMatchObject({ status: "done" });
	});

	it("pauses an active run when the user takes over", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness('[{"verb":"click","element":1}]');
		await harness.companion.handleTranscript("把我刚才说的事处理一下");
		expect(harness.companion.isBusy()).toBe(true);
		expect(harness.companion.hasPendingConfirmation()).toBe(true);
		expect(harness.companion.pauseForHuman()).toBe(true);
		expect(harness.companion.isBusy()).toBe(false);
		expect(harness.store.getState().active).toBeNull();
		expect(harness.store.getState().events.at(-1)).toMatchObject({
			type: "service",
			text: "已由用户手动接管，暂停当前执行",
		});
		expect(harness.companion.pauseForHuman()).toBe(false);
	});

	it("records a failed step when the planner model is unavailable", async () => {
		const harness = createHarness();
		harness.companion = new FarsightCompanion({
			visionPlanner: async () => null,
			desktopControl: {
				...({
					async elementSnapshot() {
						return { target: "own-window", revision: 1, elements };
					},
				} as unknown as PluginDesktopControlApi),
			},
			ai: {
				async complete() {
					throw new Error("no model");
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await harness.companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.status).toBe("failed");
		expect(record?.steps[0]).toMatchObject({ status: "failed", kind: "plan" });
	});

	it("speaks the final reply only when voice playback is enabled", async () => {
		const spoken: string[] = [];
		writeFarsightPrefs({ ttsOn: false });
		const harness = createHarness('[{"verb":"click","element":0}]', undefined, (text) => spoken.push(text));
		await harness.companion.handleTranscript("发送消息");
		expect(spoken).toEqual([]);

		writeFarsightPrefs({ ttsOn: true });
		await harness.companion.handleTranscript("发送消息");
		expect(spoken).toEqual(["已发送。"]);
	});

	it("asks the model for fresh suggestions with product context and recent goals", async () => {
		const complete = vi.fn(async () => ({
			modelKey: "test",
			text: '[{"verb":"delegate","text":"让 Agent 修复登录测试"},{"verb":"delegate","text":"用内置浏览器查今日新闻"}]',
			stopReason: "stop",
			usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
		}));
		const store = new FarsightActivityStore();
		store.pushEvent({ type: "transcript", source: "stream", text: "打开设置" });
		const repository = createFarsightRepository(memoryStorage().api as never);
		await repository.save({
			id: "exec-history",
			goal: "最近完成的任务",
			startedAt: "2026-01-01T00:00:00.000Z",
			durationMs: 10,
			rounds: 1,
			status: "done",
			steps: [],
		});
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
			} as unknown as PluginDesktopControlApi,
			ai: { complete } as unknown as PluginAiApi,
			repository,
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			getWorkspaceCwd: () => "C:/work/open-astravia",
		});
		const result = await companion.generateSuggestions({
			current: ["打开计算器"],
			seen: ["打开记事本"],
			count: 4,
		});
		expect(result?.map((item) => item.label)).toEqual(["让 Agent 修复登录测试", "用内置浏览器查今日新闻"]);
		const request = (complete.mock.calls[0] as unknown as [{ prompt: string; systemPrompt: string }])[0];
		expect(request.systemPrompt).toContain("千里眼");
		expect(request.prompt).toContain("工作区：open-astravia");
		expect(request.prompt).toContain("最近任务：最近完成的任务");
		expect(request.prompt).toContain("最近转写：打开设置");
		expect(request.prompt).toContain("当前展示：打开计算器");
		expect(request.prompt).toContain("打开记事本");
	});

	it("speaks a say line immediately without repeating it at finalize", async () => {
		const spoken: string[] = [];
		writeFarsightPrefs({ ttsOn: true });
		const harness = createHarness('[{"verb":"say","text":"已完成"}]', undefined, (text) => spoken.push(text));
		await harness.companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(spoken).toEqual(["已完成"]);
	});

	it("does not read the user transcript back when the reply only echoes it", async () => {
		const spoken: string[] = [];
		writeFarsightPrefs({ ttsOn: true });
		const goal = "帮我把窗口里的事情安排一下";
		const harness = createHarness(`[{"verb":"say","text":"${goal}"}]`, undefined, (text) => spoken.push(text));
		await harness.companion.handleTranscript(goal);
		expect(spoken).toEqual(["好的，已收到。"]);
		expect(spoken).not.toContain(goal);
	});

	it("falls back to element-table planning when frontmost screen capture lacks permission", async () => {
		writeFarsightPrefs({
			controlTarget: "frontmost",
			visionModel: "host-agent",
			screenControl: true,
			mode: "drive",
			ttsOn: false,
		});
		const acts: PluginDesktopAction[] = [];
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot(input) {
					return { target: input.target, revision: 1, elements };
				},
				async screenSnapshot() {
					throw new Error("frontmost 目标需要屏幕录制权限（当前未授权）");
				},
				async act(input) {
					acts.push(input.action);
					return { target: input.target, revision: 2 };
				},
				async launchApp() {
					return { launched: true };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: false };
				},
				async permissionRequest() {
					return { granted: false };
				},
			} as unknown as PluginDesktopControlApi,
			ai: {
				async complete() {
					return {
						modelKey: "local",
						text: '[{"verb":"click","element":0}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.status).toBe("done");
		expect(acts).toEqual([{ type: "click", element: 0 }]);
		writeFarsightPrefs({ controlTarget: "own-window", visionModel: "builtin-local:qwen2.5-vl-7b" });
	});

	it("resolves pointer commands through the Dexter lane and clicks the predicted point", async () => {
		const harness = createHarness('[{"verb":"pointer","target":"blue send button","x":500,"y":500}]', async () => ({ x: 320, y: 480, ms: 88 }));
		const record = await harness.companion.handleTranscript("点一下那个蓝色发送按钮");
		expect(harness.acts).toEqual([{ type: "click", point: { x: 320, y: 480 } }]);
		expect(record?.steps[0]).toMatchObject({ status: "done", target: "(320,480)", note: "已复核" });
	});

	it("degrades to quick direct control when an action fails with a permission error", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, ttsOn: false });
		const store = new FarsightActivityStore();
		const desktopControl = {
			async elementSnapshot() {
				return { target: "own-window", revision: 1, elements };
			},
			async screenSnapshot() {
				return { target: "own-window", revision: 2, dataUrl: "data:image/png;base64,AA==" };
			},
			async act() {
				throw new Error("frontmost 目标需要 accessibility 权限（当前未授权）");
			},
			async launchApp() {
				return { launched: false };
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: false, screenRecording: false };
			},
			async permissionRequest() {
				return { granted: false };
			},
		} as unknown as PluginDesktopControlApi;
		const ai = {
			async complete() {
				return {
					modelKey: "local",
					text: '[{"verb":"click","element":0}]',
					stopReason: "stop",
					usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
				};
			},
		} as unknown as PluginAiApi;
		const companion = new FarsightCompanion({
			desktopControl,
			ai,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => null,
		});
		const record = await companion.handleTranscript("把刚才说的事处理一下");
		expect(record?.status).toBe("failed");
		expect(window.localStorage.getItem("astravia.farsight.screen-control")).toBe("0");
		expect(store.getState().events.some((event) => event.type === "service" && event.text.includes("快捷直控"))).toBe(true);
	});

	it("does not click elements for quick rules in guide mode", async () => {
		writeFarsightPrefs({ mode: "guide" });
		const harness = createHarness();
		const record = await harness.companion.handleTranscript("发送消息");
		expect(harness.acts).toHaveLength(0);
		expect(record?.steps[0]).toMatchObject({
			status: "done",
			note: "引导标注",
			kind: "guide_point",
			guide: "point",
			point: { x: 140, y: 116 },
		});
		const annotations = harness.store.getState().annotations;
		expect(annotations).toHaveLength(1);
		expect(annotations[0]).toMatchObject({ guide: "point", point: { x: 140, y: 116 } });
	});

	it("does not launch apps or browsers in guide mode", async () => {
		writeFarsightPrefs({ mode: "guide" });
		const launched: string[] = [];
		const builtinOpen = vi.fn(async (url: string) => ({ sessionId: "builtin", revision: 1, url, title: "Search" }));
		// 使用简单 planner 替身，避免依赖 harness 内部字段。
		const guideCompanion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async launchApp(input: { name: string }) {
					launched.push(input.name);
					return { launched: true };
				},
			} as unknown as PluginDesktopControlApi,
			browser: { builtin: { open: builtinOpen } } as never,
			ai: {
				async complete() {
					return {
						modelKey: "local",
						text: '[{"verb":"answer","text":"请按步骤操作"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
				async stream(_request, options) {
					options?.onTextDelta?.({ delta: '[{"verb":"answer","text":"请按步骤操作"}]', text: '[{"verb":"answer","text":"请按步骤操作"}]' });
					return {
						modelKey: "local",
						text: '[{"verb":"answer","text":"请按步骤操作"}]',
						stopReason: "stop" as const,
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});
		await guideCompanion.handleTranscript("用内置浏览器搜索今天的AI新闻并总结");
		await guideCompanion.handleTranscript("打开计算器");
		expect(launched).toEqual([]);
		expect(builtinOpen).not.toHaveBeenCalled();
	});

	it("populates dry-run target geometry for confirm steps", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness('[{"verb":"click","element":1}]');
		await harness.companion.handleTranscript("把刚才说的事处理一下");
		const active = harness.store.getState().active;
		expect(active?.steps[0]).toMatchObject({
			status: "confirm",
			guide: "target",
			box: { x: 200, y: 100, w: 80, h: 32 },
		});
		writeFarsightPrefs({ mode: "drive" });
	});

	it("re-snapshots and runs the next planning round when the planner emits next", async () => {
		const calls: Array<{
			round?: number;
			previousSteps?: readonly string[];
			history?: readonly { role: string; text: string }[];
		}> = [];
		const acts: PluginDesktopAction[] = [];
		let revision = 0;
		const desktopControl = {
			async elementSnapshot() {
				revision += 1;
				return { target: "own-window", revision, elements };
			},
			async screenSnapshot() {
				revision += 1;
				return { target: "own-window", revision, dataUrl: "data:image/png;base64,AA==" };
			},
			async act(input: { action: PluginDesktopAction }) {
				acts.push(input.action);
				revision += 1;
				return { target: "own-window", revision };
			},
			async launchApp() {
				return { launched: true };
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: true, screenRecording: true };
			},
			async permissionRequest() {
				return { granted: true };
			},
		} as unknown as PluginDesktopControlApi;
		const companion = new FarsightCompanion({
			desktopControl,
			ai: {
				async complete() {
					throw new Error("agent planner should not run");
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async (input) => {
				calls.push({ round: input.round, previousSteps: input.previousSteps, history: input.history });
				if ((input.round ?? 1) === 1) {
					return [
						{ verb: "el_click", elementId: 0, raw: '[{"verb":"click","element":0}]' },
					{ verb: "next", raw: "next" },
					];
				}
				return [{ verb: "done", text: "已完成", raw: 'done "已完成"' }];
			},
		});
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(calls.map((call) => call.round)).toEqual([1, 2]);
		expect(calls[1]?.previousSteps?.length).toBe(1);
		expect(calls[0]?.history?.[0]).toMatchObject({ role: "user", text: "帮我把窗口里的事情安排一下" });
		expect(acts).toEqual([{ type: "click", element: 0 }]);
		expect(record?.rounds).toBe(2);
		expect(record?.status).toBe("done");
	});

	it("automatically re-observes the launched app in the next round instead of stopping after open", async () => {
		writeFarsightPrefs({ controlTarget: "frontmost", mode: "drive", screenControl: true, ttsOn: false, visionModel: "builtin-local:qwen2.5-vl-7b" });
		const launched: string[] = [];
		const acts: PluginDesktopAction[] = [];
		const calls: number[] = [];
		let revision = 0;
		const desktopControl = {
			async elementSnapshot() {
				revision += 1;
				return { target: "frontmost", revision, elements };
			},
			async screenSnapshot() {
				revision += 1;
				return { target: "frontmost", revision, dataUrl: "data:image/png;base64,AA==" };
			},
			async act(input: { action: PluginDesktopAction }) {
				acts.push(input.action);
				revision += 1;
				return { target: "frontmost", revision };
			},
			async launchApp(input: { name: string }) {
				launched.push(input.name);
				return { launched: true };
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: true, screenRecording: true };
			},
			async permissionRequest() {
				return { granted: true };
			},
		} as unknown as PluginDesktopControlApi;
		const companion = new FarsightCompanion({
			desktopControl,
			ai: { async complete() { throw new Error("unused"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async (input) => {
				calls.push(input.round ?? 1);
				if ((input.round ?? 1) === 1) {
					return [{ verb: "open_os", target: "ExampleApp", raw: 'open "ExampleApp"' }];
				}
				return [{ verb: "el_click", elementId: 0, raw: '[{"verb":"click","element":0}]' }];
			},
		});
		const record = await companion.handleTranscript("打开示例应用并发送消息");
		expect(launched).toEqual(["ExampleApp"]);
		expect(calls).toEqual([1, 2]);
		expect(acts).toEqual([{ type: "click", element: 0 }]);
		expect(record?.rounds).toBe(2);
		expect(record?.status).toBe("done");
		writeFarsightPrefs({ controlTarget: "own-window" });
	});

	it("stops the active agent and forwards explicit agent prompts", async () => {
		const aborted: number[] = [];
		const sent: string[] = [];
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
			} as unknown as PluginDesktopControlApi,
			ai: { async complete() { throw new Error("unused"); } } as unknown as PluginAiApi,
			conversation: {
				async abort() {
					aborted.push(1);
				},
				async sendPrompt(text) {
					sent.push(text);
					return { status: "sent" };
				},
			},
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => null,
		});
		const stopRecord = await companion.handleTranscript("停止");
		expect(aborted).toHaveLength(1);
		expect(stopRecord?.status).toBe("done");

		const sendRecord = await companion.handleTranscript("让 Agent 整理一下当前会话");
		expect(sent).toHaveLength(1);
		expect(sent[0]).toContain("最近完成的本地操作");
		expect(sent[0]).toContain("整理一下当前会话");
		expect(sendRecord?.status).toBe("done");
		expect(sendRecord?.steps[0]?.note).toBe("已发送");

		const restartRecord = await companion.handleTranscript("停止，改成重新整理当前会话");
		expect(aborted).toHaveLength(2);
		expect(sent).toHaveLength(2);
		expect(sent[1]).toContain("重新整理当前会话");
		expect(restartRecord?.status).toBe("done");
		expect(restartRecord?.steps[0]?.note).toBe("已打断并重发");
	});

	it("refreshes the element tree and retries once when the target element is missing", async () => {
		let snapshotCount = 0;
		const acts: PluginDesktopAction[] = [];
		const desktopControl = {
			async elementSnapshot() {
				snapshotCount += 1;
				const list = snapshotCount <= 2 ? [{ n: 1, role: "button", name: "其他", x: 0, y: 0, w: 10, h: 10 }] : elements;
				return { target: "own-window", revision: snapshotCount, elements: list };
			},
			async screenSnapshot() {
				return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
			},
			async act(input: { action: PluginDesktopAction }) {
				acts.push(input.action);
				return { target: "own-window", revision: 99 };
			},
			async launchApp() {
				return { launched: true };
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: true, screenRecording: true };
			},
			async permissionRequest() {
				return { granted: true };
			},
		} as unknown as PluginDesktopControlApi;
		const companion = new FarsightCompanion({
			desktopControl,
			ai: { async complete() { throw new Error("no agent"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => [{ verb: "el_click", elementId: 0, raw: '[{"verb":"click","element":0}]' }],
		});
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.status).toBe("done");
		expect(acts).toEqual([{ type: "click", element: 0 }]);
	});

	it("keeps failed runs actionable and hands a failed step to the agent", async () => {
		const sent: string[] = [];
		const store = new FarsightActivityStore();
		const desktopControl = {
			async elementSnapshot() {
				return { target: "own-window", revision: 1, elements };
			},
			async screenSnapshot() {
				return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
			},
			async act() {
				throw new Error("snapshot revision stale");
			},
			async launchApp() {
				return { launched: true };
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: true, screenRecording: true };
			},
			async permissionRequest() {
				return { granted: true };
			},
		} as unknown as PluginDesktopControlApi;
		const companion = new FarsightCompanion({
			desktopControl,
			ai: { async complete() { throw new Error("no agent"); } } as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt(text) {
					sent.push(text);
					return { status: "sent" };
				},
			},
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => [{ verb: "el_click", elementId: 0, raw: '[{"verb":"click","element":0}]' }],
		});
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.status).toBe("failed");
		const active = store.getState().active;
		expect(active?.steps[0]?.status).toBe("failed");
		await companion.recoverWithAgent(active?.steps[0]?.id ?? "");
		expect(sent).toHaveLength(1);
		expect(sent[0]).toContain("帮我把窗口里的事情安排一下");
		expect(sent[0]).toContain("snapshot revision stale");
		expect(store.getState().active?.steps[0]?.note).toBe("已交给 Agent 处理");
	});

	it("targets the frontmost app when controlTarget is frontmost", async () => {
		writeFarsightPrefs({ controlTarget: "frontmost", mode: "drive", screenControl: true });
		const targets: string[] = [];
		const acts: PluginDesktopAction[] = [];
		const desktopControl = {
			async elementSnapshot(input: { target: string }) {
				targets.push(`snap:${input.target}`);
				return { target: input.target, revision: 1, elements };
			},
			async screenSnapshot(input: { target: string }) {
				targets.push(`shot:${input.target}`);
				return { target: input.target, revision: 2, dataUrl: "data:image/png;base64,AA==" };
			},
			async act(input: { target: string; action: PluginDesktopAction }) {
				targets.push(`act:${input.target}`);
				acts.push(input.action);
				return { target: input.target, revision: 3 };
			},
			async launchApp() {
				return { launched: true };
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: true, screenRecording: true };
			},
			async permissionRequest() {
				return { granted: true };
			},
		} as unknown as PluginDesktopControlApi;
		const companion = new FarsightCompanion({
			desktopControl,
			ai: { async complete() { throw new Error("no agent"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => [{ verb: "el_click", elementId: 0, raw: '[{"verb":"click","element":0}]' }],
		});
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.status).toBe("done");
		expect(acts).toEqual([{ type: "click", element: 0 }]);
		expect(targets.length).toBeGreaterThan(0);
		expect(targets.every((entry) => entry.endsWith(":frontmost"))).toBe(true);
		writeFarsightPrefs({ controlTarget: "own-window" });
	});

	it("fails with a clear permission message when frontmost elements cannot be read", async () => {
		writeFarsightPrefs({ controlTarget: "frontmost", mode: "drive", screenControl: true });
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					throw new Error("frontmost 目标需要 accessibility 权限（当前未授权）");
				},
			} as unknown as PluginDesktopControlApi,
			ai: { async complete() { throw new Error("no agent"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => null,
		});
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.status).toBe("failed");
		expect(record?.steps[0]).toMatchObject({ kind: "observe", status: "failed", target: "frontmost" });
		expect(
			store.getState().events.some((event) => event.type === "service" && event.text.includes("辅助功能")),
		).toBe(true);
		writeFarsightPrefs({ controlTarget: "own-window" });
	});

	it("streams guide annotations to the native overlay for the frontmost target", async () => {
		writeFarsightPrefs({ controlTarget: "frontmost", mode: "guide", screenControl: true, ttsOn: false });
		const overlayCalls: unknown[] = [];
		const desktopControl = {
			async elementSnapshot() {
				return { target: "frontmost", revision: 1, elements };
			},
			async screenSnapshot() {
				return { target: "frontmost", revision: 2, dataUrl: "data:image/png;base64,AA==" };
			},
			async act() {
				return { target: "frontmost", revision: 3 };
			},
			async launchApp() {
				return { launched: true };
			},
			async overlay(input: unknown) {
				overlayCalls.push(input);
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: true, screenRecording: true };
			},
			async permissionRequest() {
				return { granted: true };
			},
		} as unknown as PluginDesktopControlApi;
		const companion = new FarsightCompanion({
			desktopControl,
			ai: { async complete() { throw new Error("no agent"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => [
				{ verb: "answer", text: "请点击发送", raw: 'answer "请点击发送"' },
				{ verb: "guide_point", elementId: 0, raw: 'point #0 "发送"', label: "发送" },
			],
		});
		const record = await companion.handleTranscript("帮我找一下发送按钮");
		expect(record?.status).toBe("done");
		const pointed = overlayCalls.find(
			(call) => Array.isArray((call as { annotations?: unknown[] }).annotations) &&
				((call as { annotations: unknown[] }).annotations.length ?? 0) > 0,
		);
		expect(pointed).toMatchObject({
			target: "frontmost",
			answer: "请点击发送",
			annotations: [{ kind: "point", point: { x: 140, y: 116 }, label: "发送" }],
		});
		companion.cancel();
		expect(overlayCalls.at(-1)).toEqual({ target: "frontmost", annotations: [] });
		writeFarsightPrefs({ controlTarget: "own-window", mode: "drive" });
	});

	it("highlights pending dry-run targets on the native overlay for the frontmost target", async () => {
		writeFarsightPrefs({ controlTarget: "frontmost", mode: "dry-run", screenControl: true, ttsOn: false });
		const overlayCalls: unknown[] = [];
		const desktopControl = {
			async elementSnapshot() {
				return { target: "frontmost", revision: 1, elements };
			},
			async screenSnapshot() {
				return { target: "frontmost", revision: 2, dataUrl: "data:image/png;base64,AA==" };
			},
			async act() {
				return { target: "frontmost", revision: 3 };
			},
			async launchApp() {
				return { launched: true };
			},
			async overlay(input: unknown) {
				overlayCalls.push(input);
			},
			async permissionStatus() {
				return { supported: true, microphone: true, accessibility: true, screenRecording: true };
			},
			async permissionRequest() {
				return { granted: true };
			},
		} as unknown as PluginDesktopControlApi;
		const companion = new FarsightCompanion({
			desktopControl,
			ai: { async complete() { throw new Error("no agent"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => [{ verb: "el_click", elementId: 0, raw: '[{"verb":"click","element":0}]' }],
		});
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record).toBeNull();
		expect(overlayCalls.at(-1)).toMatchObject({
			target: "frontmost",
			annotations: [{ kind: "target", box: { x: 100, y: 100, w: 80, h: 32 } }],
		});
		writeFarsightPrefs({ controlTarget: "own-window", mode: "drive" });
	});

	it("does not call the planner when screen control is off", async () => {
		writeFarsightPrefs({ screenControl: false });
		const harness = createHarness();
		const record = await harness.companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.agentReply).toContain("屏幕操控已关闭");
		expect(harness.acts).toHaveLength(0);
	});

	it("auto-sends an unparsed command to the active host conversation and releases the failed run", async () => {
		const sent: string[] = [];
		const harness = createHarness("好的，我已经理解了你的需求。");
		harness.companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 2, dataUrl: "data:image/png;base64,AA==" };
				},
			} as unknown as PluginDesktopControlApi,
			ai: {
				async complete() {
					return {
						modelKey: "local",
						text: "好的，我已经理解了你的需求。",
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt(text) {
					sent.push(text);
					return { status: "sent" };
				},
			},
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => null,
		});
		const record = await harness.companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(sent).toEqual(["帮我把窗口里的事情安排一下"]);
		expect(record?.status).toBe("done");
		expect(record?.steps[0]).toMatchObject({ kind: "agent", status: "done" });
		expect(record?.agentReply).toContain("已把指令交给宿主 Agent");
		expect(harness.store.getState().active).toBeNull();
		expect(harness.companion.isBusy()).toBe(false);
	});

	it("keeps a newer run active when the previous run finishes saving late", async () => {
		const harness = createHarness('[{"verb":"click","element":1}]');
		const originalSave = harness.repository.save;
		let releaseFirstSave: (() => void) | undefined;
		let saveCount = 0;
		harness.repository.save = async (record) => {
			saveCount += 1;
			if (saveCount === 1) {
				await new Promise<void>((resolve) => {
					releaseFirstSave = resolve;
				});
			}
			await originalSave(record);
		};

		const runA = harness.companion.handleTranscript("发送消息");
		await vi.waitFor(() => expect(releaseFirstSave).toBeDefined());
		writeFarsightPrefs({ mode: "dry-run" });
		const runB = await harness.companion.handleTranscript("把我刚才说的事处理一下");
		expect(runB).toBeNull();
		expect(harness.companion.isBusy()).toBe(true);
		expect(harness.store.getState().active?.goal).toBe("把我刚才说的事处理一下");

		releaseFirstSave?.();
		await runA;

		expect(harness.companion.isBusy()).toBe(true);
		expect(harness.store.getState().active?.goal).toBe("把我刚才说的事处理一下");
		const stepId = harness.store.getState().active?.steps[0]?.id ?? "";
		expect(await harness.companion.resolveConfirm(stepId, true)).toMatchObject({ status: "done" });
	});

	it("does not let confirm or retry from a superseded run affect the new one", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness('[{"verb":"click","element":1}]');
		await harness.companion.handleTranscript("把我刚才说的事处理一下");
		const oldStepId = harness.store.getState().active?.steps[0]?.id ?? "";
		expect(oldStepId).toBeTruthy();

		writeFarsightPrefs({ mode: "drive" });
		await harness.companion.handleTranscript("发送消息");
		expect(harness.acts).toEqual([{ type: "click", element: 0 }]);
		expect(harness.store.getState().active).toBeNull();

		expect(await harness.companion.resolveConfirm(oldStepId, true)).toBeNull();
		await harness.companion.retryStep(oldStepId);
		expect(harness.acts).toEqual([{ type: "click", element: 0 }]);
	});

	it("switches localized companion messages when the plugin locale changes", async () => {
		let locale = "zh";
		writeFarsightPrefs({ mode: "drive", screenControl: false, ttsOn: false, controlTarget: "own-window" });
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
			} as unknown as PluginDesktopControlApi,
			ai: { async complete() { throw new Error("unused"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => locale,
			openExternal: () => undefined,
			visionPlanner: async () => null,
		});

		const zhRecord = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(zhRecord?.agentReply).toContain("屏幕操控已关闭");

		locale = "en";
		const enRecord = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(enRecord?.agentReply).toBe("Screen control is off.");
	});

	it("reports a clear failure when opening an external URL rejects", async () => {
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 2, dataUrl: "data:image/png;base64,AA==" };
				},
			} as unknown as PluginDesktopControlApi,
			ai: { async complete() { throw new Error("unused"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: async () => {
				throw new Error("denied");
			},
			visionPlanner: async () => [{ verb: "open_os", target: "https://example.com", raw: "open https://example.com" }],
		});
		writeFarsightPrefs({ mode: "drive", screenControl: true, ttsOn: false, controlTarget: "own-window" });
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.status).toBe("failed");
		expect(record?.steps[0]).toMatchObject({ status: "failed", note: "denied" });
	});

	it("reports the missing screen recording permission instead of a planner failure", async () => {
		writeFarsightPrefs({ controlTarget: "frontmost", mode: "drive", screenControl: true });
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, elements };
				},
				async screenSnapshot() {
					throw new Error("frontmost 目标需要屏幕录制（screen-recording）权限（当前未授权）");
				},
			} as unknown as PluginDesktopControlApi,
			ai: { async complete() { throw new Error("agent planner should not run"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			visionPlanner: async () => null,
		});
		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.status).toBe("failed");
		expect(record?.steps[0]).toMatchObject({ kind: "observe", status: "failed" });
		expect(record?.steps[0]?.note).toContain("屏幕录制");
		expect(store.getState().events.some((event) => event.type === "service" && event.text.includes("屏幕录制"))).toBe(
			true,
		);
		expect(record?.steps.some((step) => step.kind === "plan")).toBe(false);
		writeFarsightPrefs({ controlTarget: "own-window", mode: "drive" });
	});
	it("opens the built-in browser with a deterministic search without calling the planner", async () => {
		const builtinOpen = vi.fn(async (url: string) => ({
			sessionId: "builtin",
			revision: 1,
			url,
			title: "Search",
		}));
		const builtinSnapshot = vi.fn(async () => ({
			sessionId: "builtin",
			revision: 2,
			url: "https://www.bing.com/search?q=today",
			title: "Search",
			content: '@e1 [button] "Result"',
		}));
		const builtinAct = vi.fn(async () => ({
			sessionId: "builtin",
			revision: 3,
			url: "https://www.bing.com/search?q=today",
			title: "Search",
		}));
		const planner = vi.fn(async () => {
			throw new Error("planner should not run for deterministic search");
		});
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					throw new Error("desktop action should not run");
				},
				async launchApp() {
					return { launched: false };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			browser: {
				builtin: {
					open: builtinOpen,
					snapshot: builtinSnapshot,
					act: builtinAct,
				},
			} as never,
			ai: { complete: planner, stream: planner } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript("打开内置浏览器搜索今天的新闻", "text");
		expect(builtinOpen).toHaveBeenCalledWith("https://www.bing.com/search?q=" + encodeURIComponent("今天的新闻"));
		expect(builtinSnapshot).not.toHaveBeenCalled();
		expect(planner).not.toHaveBeenCalled();
		expect(record?.steps.map((step) => step.kind)).toEqual(["builtin_open"]);
		expect(record?.status).toBe("done");
	});

	it("summarizes built-in and external browser search results", async () => {
		const builtinOpen = vi.fn(async (url: string) => ({ sessionId: "builtin", revision: 1, url, title: "Search" }));
		const builtinSnapshot = vi.fn(async () => ({
			sessionId: "builtin",
			revision: 2,
			url: "https://www.bing.com/search?q=ai",
			title: "AI 新闻",
			content: '@e1 [link] "今日 AI 新闻摘要"',
		}));
		const plannedPrompts: string[] = [];
		const ai = {
			async complete(request: { prompt: string }) {
				plannedPrompts.push(request.prompt);
				return {
					modelKey: "local",
					text: '[{"verb":"done","text":"今日 AI 新闻摘要：模型发布与产品更新"}]',
					stopReason: "stop",
					usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
				};
			},
			async stream(request: { prompt: string }, options?: { onTextDelta?: (event: { delta: string; text: string }) => void }) {
				plannedPrompts.push(request.prompt);
				const text = '[{"verb":"done","text":"今日 AI 新闻摘要：模型发布与产品更新"}]';
				options?.onTextDelta?.({ delta: text, text });
				return {
					modelKey: "local",
					text,
					stopReason: "stop" as const,
					usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
				};
			},
		} as unknown as PluginAiApi;
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
			} as unknown as PluginDesktopControlApi,
			browser: {
				builtin: { open: builtinOpen, snapshot: builtinSnapshot, act: vi.fn() },
				runtime: { status: vi.fn(async () => ({ phase: "ready" })), install: vi.fn() },
				sessions: {
					create: vi.fn(async () => ({ id: "managed-1", status: "ready" })),
					get: vi.fn(async () => ({ id: "managed-1", status: "ready" })),
					close: vi.fn(async () => undefined),
				},
				navigate: vi.fn(async (sessionId: string, url: string) => ({
					sessionId,
					revision: 2,
					url,
					title: "Search",
				})),
				snapshot: vi.fn(async () => ({
					sessionId: "managed-1",
					revision: 3,
					url: "https://www.bing.com/search?q=opensource",
					title: "Search",
					content: '@e1 [link] "开源项目资料"',
				})),
				act: vi.fn(),
			} as never,
			ai,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const builtinRecord = await companion.handleTranscript("用内置浏览器搜索今天的 AI 新闻并总结要点", "text");
		expect(builtinOpen).toHaveBeenCalledWith(
			"https://www.bing.com/search?q=" + encodeURIComponent("今天的 AI 新闻"),
		);
		expect(builtinSnapshot).toHaveBeenCalled();
		expect(builtinRecord?.agentReply).toContain("今日 AI 新闻摘要");
		expect(plannedPrompts.some((prompt) => prompt.includes("今日 AI 新闻摘要"))).toBe(true);

		const externalRecord = await companion.handleTranscript("用外部浏览器搜索开源项目资料并总结要点", "text");
		expect(externalRecord?.status).toBe("done");
		expect(companion["browser"].hasSession()).toBe(true);
	});

	it("clicks inside the built-in browser after opening a URL", async () => {
		const builtinOpen = vi.fn(async (url: string) => ({ sessionId: "builtin", revision: 1, url, title: "Example" }));
		const builtinSnapshot = vi.fn(async () => ({
			sessionId: "builtin",
			revision: 2,
			url: "https://example.com/",
			title: "Example",
			content: '@e1 [button] "登录"',
		}));
		const builtinAct = vi.fn(async () => ({
			sessionId: "builtin",
			revision: 3,
			url: "https://example.com/home",
			title: "Home",
			output: "click",
		}));
		let plannerCalls = 0;
		const prompts: string[] = [];
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					throw new Error("desktop action should not run");
				},
				async launchApp() {
					return { launched: false };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			browser: {
				builtin: {
					open: builtinOpen,
					snapshot: builtinSnapshot,
					act: builtinAct,
				},
			} as never,
			ai: {
				async complete(request: { systemPrompt: string; prompt: string }) {
					prompts.push(request.systemPrompt, request.prompt);
					plannerCalls += 1;
					return {
						modelKey: "local",
						text: plannerCalls === 1 ? '[{"verb":"builtin_click","target":"@e1"}]' : '[{"verb":"done","text":"已登录"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript("在内置浏览器打开 https://example.com 点击登录", "text");
		expect(builtinOpen).toHaveBeenCalledWith("https://example.com");
		expect(builtinSnapshot).toHaveBeenCalled();
		expect(builtinAct).toHaveBeenCalledWith(
			{ type: "click", target: "@e1" },
			expect.objectContaining({ cursorLabel: "点击" }),
		);
		expect(prompts.some((text) => text.includes("builtin_click"))).toBe(true);
		expect(prompts.some((text) => text.includes('@e1 [button] "登录"'))).toBe(true);
		expect(record?.steps.map((step) => step.kind)).toEqual(["builtin_open", "builtin_click"]);
		expect(record?.status).toBe("done");
	});

	it("feeds OCR visible text into own-window planning so follow-up instructions can continue", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "own-window", visionModel: "host-agent" });
		const prompts: string[] = [];
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements: [] };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 2, dataUrl: "data:image/png;base64,AAAA" };
				},
			} as unknown as PluginDesktopControlApi,
			ai: {
				async complete(request: { prompt: string }) {
					prompts.push(request.prompt);
					return {
						modelKey: "local",
						text: '[{"verb":"done","text":"继续完成"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
				async stream(request: { prompt: string }) {
					prompts.push(request.prompt);
					return {
						modelKey: "local",
						text: '[{"verb":"done","text":"继续完成"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			readScreenText: async () => [{ text: "当前对话：继续整理列表", x: 500, y: 400, w: 300, h: 40 }],
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript("继续帮我整理", "stream");
		expect(prompts.some((text) => text.includes("当前对话：继续整理列表"))).toBe(true);
		expect(record?.status).toBe("done");
	});

	it("falls back to own-window observation when Astravia itself is foreground, then switches to the launched QQ app", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "frontmost", ttsOn: false });
		const launched: string[] = [];
		let qqOpened = false;
		const prompts: string[] = [];
		let plannerCalls = 0;
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot(input: { target: string }) {
					if (input.target === "frontmost") {
						if (!qqOpened) throw new Error("foreground window belongs to the excluded process");
						return {
							target: "frontmost",
							revision: 2,
							elements: [{ n: 0, role: "list", name: "活跃群聊", x: 10, y: 10, w: 50, h: 20 }],
						};
					}
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot(input: { target: string }) {
					if (input.target === "frontmost" && !qqOpened) {
						throw new Error("foreground window belongs to the excluded process");
					}
					return { target: input.target, revision: 2, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					return { target: "frontmost", revision: 3 };
				},
				async launchApp(input: { name: string }) {
					launched.push(input.name);
					qqOpened = true;
					return { launched: true };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			ai: {
				async complete(request: { prompt: string }) {
					prompts.push(request.prompt);
					plannerCalls += 1;
					return {
						modelKey: "local",
						text: plannerCalls === 1 ? '[{"verb":"open","target":"QQ"}]' : '[{"verb":"done","text":"已查看活跃群聊并总结"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript(
			"打开桌面 QQ，查看今天有哪些活跃群聊，并总结每个群聊里发了什么消息",
			"text",
		);
		expect(launched).toEqual(["QQ"]);
		expect(plannerCalls).toBe(2);
		expect(prompts[1]).toContain("活跃群聊");
		expect(record?.status).toBe("done");
		expect(record?.steps.map((step) => step.kind)).toEqual(["observe", "launchApp"]);
		expect(record?.agentReply).toContain("已查看活跃群聊");
	});

	it("accumulates screen observations and saves the synthesized iQIYI recommendations as Markdown", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "frontmost", ttsOn: false });
		const prompts: string[] = [];
		let plannerCalls = 0;
		const savedMarkdown: Array<{ fileName: string; content: string }> = [];
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, elements: [] };
				},
				async screenSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					return { target: "frontmost", revision: 2 };
				},
				async launchApp() {
					return { launched: true };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			readScreenText: async () => [{ text: "今日热播：庆余年 第二季", x: 400, y: 200 }],
			saveMarkdown: async (fileName, content) => {
				savedMarkdown.push({ fileName, content });
				return { path: `/workspace/${fileName}` };
			},
			ai: {
				async complete(request: { systemPrompt?: string; prompt: string }) {
					prompts.push(request.prompt);
					if ((request.systemPrompt ?? "").includes("follow-up assistant")) {
						return {
							modelKey: "local",
							text: "# 今日推荐影片（详细版）\n\n- 《庆余年 第二季》：补充剧情与看点。",
							stopReason: "stop",
							usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
						};
					}
					if ((request.systemPrompt ?? "").includes("final answer synthesizer")) {
						return {
							modelKey: "local",
							text: "# 今日推荐影片\n\n- 《庆余年 第二季》：今日热播。",
							stopReason: "stop",
							usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
						};
					}
					plannerCalls += 1;
					return {
						modelKey: "local",
						text: plannerCalls === 1 ? '[{"verb":"open","target":"爱奇艺"},{"verb":"next"}]' : '[{"verb":"next"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript(
			"打开桌面爱奇艺，查看今日热门电视剧，总结成推荐影片md",
			"text",
		);
		expect(prompts.some((text) => text.includes("Earlier observations collected during this run"))).toBe(true);
		expect(prompts.some((text) => text.includes("庆余年 第二季"))).toBe(true);
		expect(savedMarkdown).toHaveLength(1);
		expect(savedMarkdown[0]?.fileName).toBe("今日推荐影片.md");
		expect(savedMarkdown[0]?.content).toContain("庆余年");
		expect(record?.status).toBe("done");
		expect(record?.steps.at(-1)).toMatchObject({
			kind: "file",
			status: "done",
			target: "/workspace/今日推荐影片.md",
		});
		expect(record?.agentReply).toContain("已保存到工作区");

		const plannerCallsBeforeFollowUp = plannerCalls;
		const followUp = await companion.handleTranscript("把刚才的总结再详细一点，仍用 Markdown", "text");
		expect(followUp?.status).toBe("done");
		expect(followUp?.agentReply).toContain("补充剧情与看点");
		expect(savedMarkdown).toHaveLength(2);
		expect(savedMarkdown[1]?.fileName).toBe("今日推荐影片（详细版）.md");
		expect(prompts.some((text) => text.includes("Follow-up instruction"))).toBe(true);
		// 纯文本后续不再重新读取桌面元素或截图。
		expect(plannerCalls).toBe(plannerCallsBeforeFollowUp);
	});

	it("extends the round budget while observations keep making progress and stops when stalled", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "frontmost", ttsOn: false });
		let screenCalls = 0;
		let plannerCalls = 0;
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, elements: [] };
				},
				async screenSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					return { target: "frontmost", revision: 2 };
				},
				async launchApp() {
					return { launched: true };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			readScreenText: async () => {
				screenCalls += 1;
				return [{ text: `内容 ${screenCalls}`, x: 100, y: 100 }];
			},
			ai: {
				async complete() {
					plannerCalls += 1;
					return {
						modelKey: "local",
						text: plannerCalls >= 9 ? '[{"verb":"done","text":"已看到 9 屏内容"}]' : '[{"verb":"next"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript("查看内容", "text");
		expect(record?.status).toBe("done");
		expect(record?.rounds).toBe(9);
		expect(record?.agentReply).toContain("已看到 9 屏内容");
		expect(store.getState().events.some((event) => event.text.includes("轮次预算自动延长"))).toBe(true);

		// 连续两轮没有新观测也没有新动作时应提前收尾，而不是耗到硬上限。
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "frontmost", ttsOn: false });
		let stuckPlannerCalls = 0;
		const stuckStore = new FarsightActivityStore();
		const stuckCompanion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, elements: [] };
				},
				async screenSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					return { target: "frontmost", revision: 2 };
				},
				async launchApp() {
					return { launched: true };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			readScreenText: async () => [{ text: "固定内容", x: 100, y: 100 }],
			ai: {
				async complete() {
					stuckPlannerCalls += 1;
					return {
						modelKey: "local",
						text: '[{"verb":"key","combo":"alt+tab"},{"verb":"wait","ms":500},{"verb":"next"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: stuckStore,
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const stuckRecord = await stuckCompanion.handleTranscript("查看内容", "text");
		expect(stuckRecord?.status).toBe("done");
		expect(stuckRecord?.rounds).toBeLessThan(7);
		expect(stuckPlannerCalls).toBeLessThan(7);
		expect(stuckStore.getState().events.some((event) => event.text.includes("没有新进展"))).toBe(true);
	});

	it("blocks accidental drag actions unless the task explicitly asks for dragging", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "frontmost", ttsOn: false });
		const act = vi.fn(async () => ({ target: "frontmost" as const, revision: 2 }));
		let plannerCalls = 0;
		const dragCompanion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, elements: [] };
				},
				async screenSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				act,
				async launchApp() {
					return { launched: true };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			ai: {
				async complete() {
					plannerCalls += 1;
					return {
						modelKey: "local",
						text: plannerCalls === 1 ? '[{"verb":"drag","from":{"x":100,"y":200},"to":{"x":300,"y":400}},{"verb":"next"}]' : '[{"verb":"done","text":"结束"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const dragRecord = await dragCompanion.handleTranscript("打开应用看看列表", "text");
		expect(act).not.toHaveBeenCalled();
		expect(dragRecord?.steps.some((step) => (step.note ?? "").includes("已拦截拖拽"))).toBe(true);
	});
	it("passes the last local action summary to a later host agent handoff", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "own-window", ttsOn: false });
		const sent: string[] = [];
		const acts: PluginDesktopAction[] = [];
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act(input: { action: PluginDesktopAction }) {
					acts.push(input.action);
					return { target: "own-window", revision: 2 };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			ai: {
				async complete() {
					throw new Error("planner should not run");
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt(text: string) {
					sent.push(text);
					return { status: "sent" as const };
				},
			},
			watchHostReply: () => ({
				promise: Promise.resolve({ reply: "", stopReason: "aborted" }),
				dispose: () => undefined,
			}),
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});

		const local = await companion.handleTranscript("发送消息", "text");
		expect(local?.status).toBe("done");
		expect(acts).toEqual([{ type: "click", element: 0 }]);

		const handed = await companion.handleTranscript("帮我把窗口里的事情安排一下", "text");
		expect(handed?.status).toBe("done");
		expect(sent).toHaveLength(1);
		expect(sent[0]).toContain("最近完成的本地操作");
		expect(sent[0]).toContain("发送消息");
		expect(sent[0]).toContain("已发送");
		expect(sent[0]).toContain("帮我把窗口里的事情安排一下");
	});

	it("falls back to host handoff with the current browser page summary when the local planner fails", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "own-window", ttsOn: false });
		const sent: string[] = [];
		const builtinOpen = vi.fn(async (url: string) => ({
			sessionId: "builtin",
			revision: 1,
			url,
			title: "Example",
		}));
		const builtinSnapshot = vi.fn(async () => ({
			sessionId: "builtin",
			revision: 2,
			url: "https://example.com",
			title: "示例页面",
			content: '@e1 [button] "登录"',
		}));
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					throw new Error("desktop action should not run");
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			browser: { builtin: { open: builtinOpen, snapshot: builtinSnapshot, act: vi.fn() } } as never,
			ai: {
				async complete() {
					throw new Error("local planner unavailable");
				},
			} as unknown as PluginAiApi,
			conversation: {
				async abort() {},
				async sendPrompt(text: string) {
					sent.push(text);
					return { status: "sent" as const };
				},
			},
			watchHostReply: () => ({
				promise: Promise.resolve({ reply: "", stopReason: "aborted" }),
				dispose: () => undefined,
			}),
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});

		const record = await companion.handleTranscript("在内置浏览器打开 https://example.com 并整理页面内容", "text");
		expect(builtinOpen).toHaveBeenCalledWith("https://example.com");
		expect(sent).toHaveLength(1);
		expect(sent[0]).toContain("最近完成的本地操作");
		expect(sent[0]).toContain("https://example.com");
		expect(sent[0]).toContain("当前浏览器页面");
		expect(sent[0]).toContain("示例页面");
		expect(sent[0]).toContain('@e1 [button] "登录"');
		expect(record?.steps.map((step) => step.kind)).toContain("builtin_open");
	});

	it("keeps browser tasks on the local multi-round planner instead of handing them to the host agent", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "own-window", ttsOn: false });
		const sent: string[] = [];
		const builtinOpen = vi.fn(async (url: string) => ({
			sessionId: "builtin",
			revision: 1,
			url,
			title: "Example",
		}));
		const builtinSnapshot = vi.fn(async () => ({
			sessionId: "builtin",
			revision: 2,
			url: "https://example.com",
			title: "示例页面",
			content: '@e1 [button] "登录"',
		}));
		const builtinAct = vi.fn(async () => ({
			sessionId: "builtin",
			revision: 3,
			url: "https://example.com/home",
			title: "Home",
			output: "clicked",
		}));
		let plannerCalls = 0;
		const watchHostReply = vi.fn(() => ({
			promise: Promise.resolve({ reply: "", stopReason: "aborted" }),
			dispose: () => undefined,
		}));
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					throw new Error("desktop action should not run");
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			browser: { builtin: { open: builtinOpen, snapshot: builtinSnapshot, act: builtinAct } } as never,
			ai: {
				async complete() {
					plannerCalls += 1;
					return {
						modelKey: "local",
						text:
							plannerCalls === 1
								? '[{"verb":"builtin_click","target":"@e1"}]'
								: '[{"verb":"done","text":"已登录"}]',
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
			watchHostReply,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});

		const record = await companion.handleTranscript("在内置浏览器打开 https://example.com 点击登录", "text");
		expect(builtinOpen).toHaveBeenCalledWith("https://example.com");
		expect(builtinAct).toHaveBeenCalled();
		expect(plannerCalls).toBe(2);
		expect(sent).toHaveLength(0);
		expect(watchHostReply).not.toHaveBeenCalled();
		expect(record?.steps.map((step) => step.kind)).toEqual(["builtin_open", "builtin_click"]);
		expect(record?.status).toBe("done");
	});

	it("keeps submissionKind in the active execution state and persisted record", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness('[{"verb":"click","element":1}]');
		await harness.companion.handleTranscript("把我刚才说的事处理一下", "text", {
			submissionKind: "suggestion",
		});
		expect(harness.store.getState().active).toMatchObject({ submissionKind: "suggestion" });
		const stepId = harness.store.getState().active?.steps[0]?.id ?? "";
		const record = await harness.companion.resolveConfirm(stepId, true);
		expect((record as unknown as { submissionKind?: string } | null)?.submissionKind).toBe("suggestion");
		expect(
			(harness.saved.at(-1) as unknown as { submissionKind?: string } | undefined)?.submissionKind,
		).toBe("suggestion");
		writeFarsightPrefs({ mode: "drive" });
	});

	it("passes continuation and observation log to the local vision planner", async () => {
		writeFarsightPrefs({
			mode: "drive",
			screenControl: true,
			controlTarget: "own-window",
			ttsOn: false,
			visionModel: "builtin-local:qwen2.5-vl-7b",
		});
		const inputs: Array<{
			continuation?: {
				previousGoal: string;
				previousReply?: string;
				previousObservations?: readonly string[];
			};
			observations?: readonly string[];
		}> = [];
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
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
			} as unknown as PluginDesktopControlApi,
			readScreenText: async () => [{ text: "当前列表内容", x: 100, y: 100 }],
			visionPlanner: async (input) => {
				const extended = input as typeof input & {
					continuation?: {
						previousGoal: string;
						previousReply?: string;
						previousObservations?: readonly string[];
					};
					observations?: readonly string[];
				};
				inputs.push({
					...(extended.continuation ? { continuation: extended.continuation } : {}),
					...(extended.observations ? { observations: extended.observations } : {}),
				});
				return [
					{
						verb: "done",
						text: inputs.length === 1 ? "第一轮完成" : "续写完成",
						raw: '[{"verb":"done"}]',
					},
				];
			},
			ai: {
				async complete() {
					throw new Error("agent planner should not run");
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});

		const first = await companion.handleTranscript("帮我把窗口里的事情安排一下", "text");
		expect(first?.status).toBe("done");
		const second = await companion.handleTranscript("继续滚动查看列表", "text");
		expect(second?.status).toBe("done");
		expect(inputs).toHaveLength(2);
		expect(inputs[1]?.continuation).toMatchObject({
			previousGoal: "帮我把窗口里的事情安排一下",
			previousReply: "第一轮完成",
		});
		expect(
			inputs[1]?.continuation?.previousObservations?.some((line) => line.includes("当前列表内容")),
		).toBe(true);
		expect(inputs[1]?.observations?.some((line) => line.includes("当前列表内容"))).toBe(true);
	});

	it("feeds OCR screen text into the local vision planner", async () => {
		writeFarsightPrefs({
			mode: "drive",
			screenControl: true,
			controlTarget: "own-window",
			ttsOn: false,
			visionModel: "builtin-local:qwen2.5-vl-7b",
		});
		const inputs: Array<{ screenText?: readonly { text: string }[] }> = [];
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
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
			} as unknown as PluginDesktopControlApi,
			readScreenText: async () => [{ text: "登录按钮", x: 500, y: 500, w: 200, h: 60 }],
			visionPlanner: async (input) => {
				inputs.push({ ...(input.screenText ? { screenText: input.screenText } : {}) });
				return [{ verb: "done", text: "已识别屏幕", raw: '[{"verb":"done"}]' }];
			},
			ai: {
				async complete() {
					throw new Error("agent planner should not run");
				},
			} as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});

		const record = await companion.handleTranscript("帮我把窗口里的事情安排一下", "text");
		expect(record?.status).toBe("done");
		expect(inputs).toHaveLength(1);
		expect(inputs[0]?.screenText).toEqual([{ text: "登录按钮", x: 500, y: 500, w: 200, h: 60 }]);
	});

	it("streams the final answer into the execution record without a conversation card", async () => {
		writeFarsightPrefs({ mode: "drive", screenControl: true, controlTarget: "frontmost", ttsOn: false });
		const savedMarkdown: Array<{ fileName: string; content: string }> = [];
		let plannerCalls = 0;
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, elements: [] };
				},
				async screenSnapshot(input: { target: string }) {
					return { target: input.target, revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					return { target: "frontmost", revision: 2 };
				},
				async launchApp() {
					return { launched: true };
				},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			readScreenText: async () => [{ text: "今日热播：庆余年 第二季", x: 400, y: 200 }],
			ai: {
				async complete() {
					return {
						modelKey: "local",
						text: "",
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
				async stream(request: { systemPrompt?: string }, options?: { onTextDelta?: (event: { delta: string; text: string }) => void }) {
					if ((request.systemPrompt ?? "").includes("final answer synthesizer")) {
						options?.onTextDelta?.({ delta: "# 今日推荐影片", text: "# 今日推荐影片" });
						options?.onTextDelta?.({ delta: "\n\n- 《庆余年》", text: "# 今日推荐影片\n\n- 《庆余年》" });
						return {
							modelKey: "local",
							text: "# 今日推荐影片\n\n- 《庆余年》",
							stopReason: "stop",
							usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
						};
					}
					plannerCalls += 1;
					return {
						modelKey: "local",
						text: plannerCalls === 1 ? '[{"verb":"open","target":"应用"},{"verb":"next"}]' : '[{"verb":"next"}]',
						stopReason: "stop",
						usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
					};
				},
		} as unknown as PluginAiApi,
			getWorkspaceCwd: () => "C:/workspace",
			getActiveConversationId: () => "session-1",
			saveMarkdown: async (fileName, content) => {
				savedMarkdown.push({ fileName, content });
				return { path: `C:/workspace/${fileName}` };
			},
			repository: createFarsightRepository(memoryStorage().api as never),
			store: new FarsightActivityStore(),
			locale: () => "zh",
			openExternal: () => undefined,
		});
		const record = await companion.handleTranscript("打开桌面应用查看今日内容，总结成md", "text", {
			submissionKind: "suggestion",
		});
		expect(record?.status).toBe("done");
		expect(savedMarkdown[0]?.fileName).toBe("今日推荐影片.md");
		// 结果只写执行记录与活动面板，不再往对话区发布插件结果卡片。
		expect(record?.agentReply).toContain("# 今日推荐影片");
		expect(record?.steps).toContainEqual(
			expect.objectContaining({ kind: "file", status: "done", target: "C:/workspace/今日推荐影片.md" }),
		);
		expect(record?.sessionId).toBe("session-1");
	});

});

describe("Farsight mode semantics and external app closing", () => {
	function createModeCompanion(overrides: {
		closeApp?: (input: { name: string }) => Promise<{ closed: boolean; message?: string }>;
		launchApp?: (input: { name: string }) => Promise<{ launched: boolean; message?: string }>;
		builtinOpen?: (url: string) => Promise<{ sessionId: string; revision: number; url: string; title?: string }>;
		ai?: PluginAiApi;
	} = {}) {
		const store = new FarsightActivityStore();
		const closeApp = vi.fn(overrides.closeApp ?? (async () => ({ closed: true })));
		const launchApp = vi.fn(overrides.launchApp ?? (async () => ({ launched: true })));
		const builtinOpen = vi.fn(
			overrides.builtinOpen ??
				(async (url: string) => ({ sessionId: "builtin", revision: 1, url, title: "Search" })),
		);
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
				async screenSnapshot() {
					return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
				},
				async act() {
					throw new Error("desktop action should not run");
				},
				launchApp,
				closeApp,
				async overlay() {},
				async permissionStatus() {
					return { supported: true, microphone: true, accessibility: true, screenRecording: true };
				},
				async permissionRequest() {
					return { granted: true };
				},
			} as unknown as PluginDesktopControlApi,
			browser: {
				builtin: { open: builtinOpen, snapshot: vi.fn(), act: vi.fn() },
			} as never,
			ai: overrides.ai ?? ({ async complete() { throw new Error("offline"); } } as unknown as PluginAiApi),
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			refineTranscript: async (text) => text,
		});
		return { companion, store, closeApp, launchApp, builtinOpen };
	}

	it("closes an external app deterministically in auto mode without launching it first", async () => {
		writeFarsightPrefs({ mode: "drive", controlTarget: "own-window" });
		const { companion, closeApp, launchApp } = createModeCompanion();
		const record = await companion.handleTranscript("关闭记事本", "text");
		expect(closeApp).toHaveBeenCalledWith({ name: "Notepad" });
		expect(launchApp).not.toHaveBeenCalled();
		expect(record?.status).toBe("done");
		expect(record?.steps[0]).toMatchObject({ kind: "close_os", status: "done", note: "已关闭" });
	});

	it("requires confirmation for closing an app in dry-run mode", async () => {
		writeFarsightPrefs({ mode: "dry-run", controlTarget: "own-window" });
		const { companion, store, closeApp } = createModeCompanion();
		const initial = await companion.handleTranscript("关闭记事本", "text");
		expect(initial).toBeNull();
		expect(closeApp).not.toHaveBeenCalled();
		const pending = store.getState().active?.steps[0];
		expect(pending).toMatchObject({ kind: "close_os", status: "confirm" });
		expect(pending?.id).toBeTruthy();
		const record = await companion.resolveConfirm(pending!.id!, true);
		expect(closeApp).toHaveBeenCalledWith({ name: "Notepad" });
		expect(record?.status).toBe("done");
		writeFarsightPrefs({ mode: "drive" });
	});

	it("keeps guide mode read-only for close commands", async () => {
		writeFarsightPrefs({ mode: "guide", controlTarget: "own-window" });
		const { companion, closeApp, launchApp } = createModeCompanion();
		await companion.handleTranscript("关闭记事本", "text");
		expect(closeApp).not.toHaveBeenCalled();
		expect(launchApp).not.toHaveBeenCalled();
		writeFarsightPrefs({ mode: "drive" });
	});

	it("does not navigate the browser in dry-run until the preview step is confirmed", async () => {
		writeFarsightPrefs({ mode: "dry-run", controlTarget: "own-window" });
		const { companion, store, builtinOpen } = createModeCompanion();
		const initial = await companion.handleTranscript("搜索今天的新闻", "text");
		expect(initial).toBeNull();
		expect(builtinOpen).not.toHaveBeenCalled();
		const pending = store.getState().active?.steps[0];
		expect(pending).toMatchObject({ kind: "builtin_open", status: "confirm" });
		const record = await companion.resolveConfirm(pending!.id!, true);
		expect(builtinOpen).toHaveBeenCalledWith(
			"https://www.bing.com/search?q=" + encodeURIComponent("今天的新闻"),
		);
		expect(record?.status).toBe("done");
		writeFarsightPrefs({ mode: "drive" });
	});

	it("sanitizes noisy streamed transcripts before semantic refinement", async () => {
		writeFarsightPrefs({ mode: "drive", controlTarget: "own-window" });
		const refine = vi.fn(async (text: string) => text);
		const store = new FarsightActivityStore();
		const companion = new FarsightCompanion({
			desktopControl: {
				async elementSnapshot() {
					return { target: "own-window", revision: 1, elements };
				},
			} as unknown as PluginDesktopControlApi,
			ai: { async complete() { throw new Error("unused"); } } as unknown as PluginAiApi,
			repository: createFarsightRepository(memoryStorage().api as never),
			store,
			locale: () => "zh",
			openExternal: () => undefined,
			refineTranscript: refine,
		});
		await companion.handleTranscript("\u200b嗯，帮我把窗口里的事情安排一下。谢谢观看", "stream");
		expect(refine).toHaveBeenCalledWith("帮我把窗口里的事情安排一下", expect.objectContaining({ mode: "drive" }));
		expect(
			store.getState().events.some((event) => event.type === "transcript" && event.text === "帮我把窗口里的事情安排一下"),
		).toBe(true);
	});
});
