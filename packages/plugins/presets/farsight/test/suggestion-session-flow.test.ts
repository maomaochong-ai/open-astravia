import type { PluginAiApi, PluginConversationTurn, PluginDesktopControlApi } from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FarsightActivityStore } from "../src/activity-store";
import { FarsightCompanion } from "../src/companion";
import { writeFarsightPrefs } from "../src/preferences";
import { createFarsightRepository } from "../src/repository";
import { createFarsightTaskSender } from "../src/session-delegate";

const SUGGESTION_TEXT = "在当前项目里写一个能直接运行的小工具，并说明如何运行";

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

function createCompanionHarness(options: {
	activeSessionId: string | null;
	cwd: string | null;
	createSession?: (cwd: string, opts?: { navigate?: boolean }) => Promise<{
		id: string | null;
		cwd: string | null;
		sessionPath: string | null;
	}>;
}) {
	let activeSessionId = options.activeSessionId;
	const created: Array<{ cwd: string; navigate?: boolean }> = [];
	const prompts: string[] = [];
	const turns: PluginConversationTurn[] = [];
	const store = new FarsightActivityStore();
	const desktopControl = {
		async elementSnapshot() {
			return {
				target: "own-window",
				revision: 1,
				elements: [{ n: 0, role: "button", name: "运行", x: 100, y: 100, w: 80, h: 32 }],
			};
		},
	} as unknown as PluginDesktopControlApi;
	const ai = {
		async stream() {
			return {
				modelKey: "local",
				text: `delegate "${SUGGESTION_TEXT}"`,
				stopReason: "stop",
				usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
			};
		},
	} as unknown as PluginAiApi;
	const sender = createFarsightTaskSender({
		getActiveConversationId: () => activeSessionId,
		getWorkspaceCwd: () => options.cwd,
		createSession: async (cwd, opts) => {
			created.push({ cwd, ...(opts ? { navigate: opts.navigate } : {}) });
			const state = await options.createSession!(cwd, opts);
			activeSessionId = state.id;
			return state;
		},
		sendPrompt: async (prompt) => {
			prompts.push(prompt);
			return { status: "sent" };
		},
		onConversationState: (state) => {
			activeSessionId = state.id;
		},
		t: (key) => key,
	});
	const companion = new FarsightCompanion({
		desktopControl,
		ai,
		presentTurn: async (turn) => {
			turns.push(turn);
		},
		getWorkspaceCwd: () => options.cwd,
		getActiveConversationId: () => activeSessionId,
		conversation: {
			abort: async () => undefined,
			sendPrompt: async (text) => {
				prompts.push(text);
				return { status: "sent" };
			},
			createTaskSession: (prompt) => sender(prompt),
		},
		repository: createFarsightRepository(memoryStorage().api as never),
		store,
		locale: () => "zh",
		openExternal: () => undefined,
	});
	return { companion, created, prompts, turns, getActiveSessionId: () => activeSessionId };
}

describe("Farsight suggestion card session flow", () => {
	beforeEach(() => {
		writeFarsightPrefs({
			mode: "drive",
			screenControl: true,
			ttsOn: false,
			controlTarget: "own-window",
			visionModel: "host-agent",
		});
	});

	it("continues the already open conversation when a suggestion card starts a task", async () => {
		const createSession = vi.fn();
		const harness = createCompanionHarness({
			activeSessionId: "session-open",
			cwd: "C:/workspace",
			createSession,
		});
		const record = await harness.companion.handleTranscript(SUGGESTION_TEXT, "text", {
			submissionKind: "suggestion",
		});
		expect(record?.steps.some((step) => step.kind === "agent")).toBe(true);
		expect(createSession).not.toHaveBeenCalled();
		expect(harness.created).toHaveLength(0);
		expect(harness.prompts).toHaveLength(1);
		expect(harness.prompts[0]).toContain(SUGGESTION_TEXT);
		expect(harness.getActiveSessionId()).toBe("session-open");
		expect(harness.turns).toHaveLength(1);
		expect(harness.turns[0]?.source).toBe("suggestion");
	});

	it("routes a coding suggestion through the session-scoped agent sender", async () => {
		const createSession = vi.fn();
		const harness = createCompanionHarness({
			activeSessionId: "session-open",
			cwd: "C:/workspace",
			createSession,
		});
		const record = await harness.companion.handleTranscript("让 Agent 在当前项目运行测试并修复失败用例", "text", {
			submissionKind: "suggestion",
		});
		expect(record?.status).toBe("done");
		expect(record?.steps.some((step) => step.kind === "agent_send")).toBe(true);
		expect(createSession).not.toHaveBeenCalled();
		expect(harness.prompts[0]).toContain("在当前项目运行测试并修复失败用例");
	});

	it("creates and opens a new conversation for a coding suggestion without an open session", async () => {
		const harness = createCompanionHarness({
			activeSessionId: null,
			cwd: "C:/workspace",
			createSession: async (cwd) => ({ id: "session-coding", cwd, sessionPath: "/sessions/coding.jsonl" }),
		});
		const record = await harness.companion.handleTranscript("让 Agent 在当前项目运行测试并修复失败用例", "text", {
			submissionKind: "suggestion",
		});
		expect(record?.status).toBe("done");
		expect(harness.created).toEqual([{ cwd: "C:/workspace", navigate: true }]);
		expect(harness.getActiveSessionId()).toBe("session-coding");
		expect(harness.prompts[0]).toContain("在当前项目运行测试并修复失败用例");
	});

	it("creates and opens a new conversation when a suggestion card runs without an open session", async () => {
		const harness = createCompanionHarness({
			activeSessionId: null,
			cwd: "C:/workspace",
			createSession: async (cwd) => ({ id: "session-new", cwd, sessionPath: "/sessions/new.jsonl" }),
		});
		const record = await harness.companion.handleTranscript(SUGGESTION_TEXT, "text", {
			submissionKind: "suggestion",
		});
		expect(record?.status).toBe("done");
		expect(harness.created).toEqual([{ cwd: "C:/workspace", navigate: true }]);
		expect(harness.prompts).toHaveLength(1);
		expect(harness.prompts[0]).toContain(SUGGESTION_TEXT);
		expect(harness.getActiveSessionId()).toBe("session-new");
		expect(record?.agentSessionPath).toBe("/sessions/new.jsonl");
		expect(harness.turns[0]?.source).toBe("suggestion");
		expect(harness.turns[0]?.status).toBe("done");
	});
});
