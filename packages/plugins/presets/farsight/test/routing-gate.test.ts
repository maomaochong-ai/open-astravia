// @vitest-environment jsdom
import type {
	PluginAiApi,
	PluginDesktopAction,
	PluginDesktopControlApi,
	PluginDesktopElement,
} from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FarsightActivityStore } from "../src/activity-store";
import { FarsightCompanion, type FarsightCompanionDeps } from "../src/companion";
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

function createCompanion(options: {
	elements: PluginDesktopElement[];
	plannerText: string;
	onAct?: (action: PluginDesktopAction) => void;
}) {
	const acts: PluginDesktopAction[] = [];
	const store = new FarsightActivityStore();
	const plannerCalls = vi.fn();
	const companion = new FarsightCompanion({
		desktopControl: {
			async elementSnapshot() {
				return { target: "own-window", revision: 1, elements: options.elements };
			},
			async screenSnapshot() {
				return { target: "own-window", revision: 1, dataUrl: "data:image/png;base64,AA==" };
			},
			async act(input: { action: PluginDesktopAction }) {
				acts.push(input.action);
				options.onAct?.(input.action);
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
				plannerCalls();
				return {
					modelKey: "local",
					text: options.plannerText,
					stopReason: "stop",
					usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
				};
			},
		} as unknown as PluginAiApi,
		hostUi: { openSettings: () => undefined, openActivityTab: () => undefined },
		repository: createFarsightRepository(memoryStorage().api as never),
		store,
		locale: () => "zh",
		openExternal: () => undefined,
	} as Partial<FarsightCompanionDeps>);
	return { companion, store, acts, plannerCalls };
}

describe("Farsight routing gates", () => {
	beforeEach(() => {
		writeFarsightPrefs({
			mode: "drive",
			screenControl: true,
			controlTarget: "own-window",
			ttsOn: false,
		});
	});

	it("hands ambiguous quick candidates to the planner instead of guessing an element", async () => {
		const { companion, acts, plannerCalls } = createCompanion({
			elements: [
				{ n: 0, role: "button", name: "保存", x: 1, y: 1, w: 10, h: 10 },
				{ n: 1, role: "button", name: "保存", x: 20, y: 20, w: 10, h: 10 },
			],
			plannerText: '[{"verb":"say","text":"让模型决定"},{"verb":"done"}]',
		});
		const record = await companion.handleTranscript("点击保存", "text");
		expect(plannerCalls).toHaveBeenCalled();
		expect(acts).toHaveLength(0);
		expect(record?.agentReply).toBe("让模型决定");
	});

	it("rejects a high-risk fast candidate, logs it, and requires confirmation for the planner action in auto mode", async () => {
		const { companion, store, acts, plannerCalls } = createCompanion({
			elements: [{ n: 0, role: "button", name: "删除", x: 1, y: 1, w: 10, h: 10 }],
			plannerText: '[{"verb":"click","element":0}]',
		});
		const pending = await companion.handleTranscript("点击删除", "text");
		expect(plannerCalls).toHaveBeenCalled();
		expect(acts).toHaveLength(0);
		expect(pending).toBeNull();
		expect(
			store.getState().events.some((event) => event.type === "service" && event.text.includes("快捷动作未通过校验")),
		).toBe(true);
		expect(store.getState().active?.steps[0]).toMatchObject({ status: "confirm" });

		const stepId = store.getState().active?.steps[0]?.id ?? "";
		const finalized = await companion.resolveConfirm(stepId, true);
		expect(acts).toEqual([{ type: "click", element: 0 }]);
		expect(finalized?.status).toBe("done");
	});

	it("runs L0 control rules without reading the element snapshot", async () => {
		const { companion, store } = createCompanion({
			elements: [],
			plannerText: '[{"verb":"say","text":"should not run"}]',
		});
		const record = await companion.handleTranscript("打开千里眼设置", "text");
		expect(record?.steps[0]).toMatchObject({ kind: "ui_settings", status: "done" });
		expect(record?.submissionKind).toBe("text");
		expect(store.getState().events.some((event) => event.type === "command" && event.via === "quick")).toBe(true);
	});

	it("records voice and text submission kinds when the caller omits an explicit kind", async () => {
		const { companion } = createCompanion({
			elements: [],
			plannerText: '[{"verb":"done","text":"ok"}]',
		});
		const voiceRecord = await companion.handleTranscript("停下", "stream");
		expect(voiceRecord?.submissionKind).toBe("voice");
		const textRecord = await companion.handleTranscript("打开活动面板", "text");
		expect(textRecord?.submissionKind).toBe("text");
	});
});
