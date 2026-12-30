// @vitest-environment jsdom
import type {
	PluginAiApi,
	PluginDesktopAction,
	PluginDesktopControlApi,
	PluginDesktopElement,
} from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it } from "vitest";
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
	plannerText = "press #0",
	pointerResolver?: (input: { task: string }) => Promise<{ x: number; y: number; ms?: number } | null>,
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
		async stream() {
			throw new Error("unused");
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
	});
	return { acts, launched, opened, saved, store, companion };
}

describe("FarsightCompanion", () => {
	beforeEach(() => {
		window.localStorage.clear();
		writeFarsightPrefs({ mode: "drive", screenControl: true, ttsOn: false, controlTarget: "own-window" });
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

	it("asks for confirmation on destructive targets and replays only after accept", async () => {
		const harness = createHarness("press #1");
		const record = await harness.companion.handleTranscript("把我刚才说的事处理一下");
		expect(record).toBeNull();
		const active = harness.store.getState().active;
		expect(active?.steps[0]).toMatchObject({ status: "confirm" });
		expect(harness.acts).toHaveLength(0);

		const stepId = active?.steps[0]?.id;
		expect(stepId).toBeDefined();
		const finalized = await harness.companion.resolveConfirm(stepId ?? "", true);
		expect(harness.acts).toEqual([{ type: "click", element: 1 }]);
		expect(finalized?.status).toBe("done");
		expect(harness.store.getState().events.some((event) => event.type === "safety")).toBe(true);
	});

	it("skips a confirmed step without replaying the action", async () => {
		const harness = createHarness("press #1");
		await harness.companion.handleTranscript("把我刚才说的事处理一下");
		const stepId = harness.store.getState().active?.steps[0]?.id ?? "";
		const finalized = await harness.companion.resolveConfirm(stepId, false);
		expect(harness.acts).toHaveLength(0);
		expect(finalized?.steps[0]).toMatchObject({ status: "done", note: "已跳过" });
	});

	it("requires confirmation for every mutating action in dry-run mode", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness("press #0");
		await harness.companion.handleTranscript("把刚才说的事处理一下");
		expect(harness.store.getState().active?.steps[0]).toMatchObject({ status: "confirm" });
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

	it("resolves pointer commands through the Dexter lane and clicks the predicted point", async () => {
		const harness = createHarness('point "blue send button" 500 500', async () => ({ x: 320, y: 480, ms: 88 }));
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
					text: "press #0",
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

	it("populates dry-run target geometry for confirm steps", async () => {
		writeFarsightPrefs({ mode: "dry-run" });
		const harness = createHarness("press #1");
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
						{ verb: "el_click", elementId: 0, raw: "press #0" },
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
		expect(sent).toEqual(["整理一下当前会话"]);
		expect(sendRecord?.status).toBe("done");
		expect(sendRecord?.steps[0]?.note).toBe("已发送");

		const restartRecord = await companion.handleTranscript("停止，改成重新整理当前会话");
		expect(aborted).toHaveLength(2);
		expect(sent).toEqual(["整理一下当前会话", "重新整理当前会话"]);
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
			visionPlanner: async () => [{ verb: "el_click", elementId: 0, raw: "press #0" }],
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
			visionPlanner: async () => [{ verb: "el_click", elementId: 0, raw: "press #0" }],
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
			visionPlanner: async () => [{ verb: "el_click", elementId: 0, raw: "press #0" }],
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
			visionPlanner: async () => [{ verb: "el_click", elementId: 0, raw: "press #0" }],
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

	it("hands typed commands to the host agent when the planner produces no commands", async () => {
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
});
