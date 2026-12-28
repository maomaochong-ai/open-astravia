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
		writeFarsightPrefs({ mode: "drive", screenControl: true, ttsOn: false });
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

	it("does not call the planner when screen control is off", async () => {
		writeFarsightPrefs({ screenControl: false });
		const harness = createHarness();
		const record = await harness.companion.handleTranscript("帮我把窗口里的事情安排一下");
		expect(record?.agentReply).toContain("屏幕操控已关闭");
		expect(harness.acts).toHaveLength(0);
	});
});
