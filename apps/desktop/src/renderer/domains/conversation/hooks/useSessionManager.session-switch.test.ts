// @vitest-environment jsdom

import { createConversationUserMessage } from "@shared/conversation";
import { type InputSegment, segmentsToText } from "@shared/lib/input-tokens";
import type { ChatConversationItem, OpenSessionOptions, SessionExecutionMode } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withSessionAttach } from "./session-attach.fixture";

const mocks = vi.hoisted(() => ({
	applyLocalRename: vi.fn(),
	ensureLocalSession: vi.fn(),
	loadSessions: vi.fn(async (_cwd: string) => undefined),
	navigate: vi.fn(async () => undefined),
	perfSessionSwitchBegin: vi.fn(() => "00000000-0000-4000-8000-000000000001"),
	perfSessionSwitchComplete: vi.fn(),
	perfSessionSwitchMark: vi.fn(),
	prompt: vi.fn(),
}));

function visibleTexts(messages: readonly ChatConversationItem[]): Array<string | undefined> {
	return messages.flatMap((message) => (message.kind === "event" ? [] : [message.text]));
}

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.navigate,
}));

vi.mock("@domains/project/hooks/useProjects", () => ({
	useProjectActions: () => ({
		applyLocalRename: mocks.applyLocalRename,
		ensureLocalSession: mocks.ensureLocalSession,
		loadSessions: mocks.loadSessions,
	}),
}));

vi.mock("@domains/plugins/runtime/plugin-events", () => ({
	waitForPluginHostReady: async () => undefined,
	waitForPluginHostFirstReady: async () => undefined,
}));

vi.mock("@domains/plugins/runtime/plugin-host-bridge", () => ({
	pluginSendMessageRef: { current: null },
}));

vi.mock("@shared/i18n", () => ({
	i18n: { t: (key: string) => key },
}));

vi.mock("@shared/lib/app-monitor-events", () => ({
	BUILTIN_KNOWLEDGE_RETRIEVAL_ACTION_ID: "builtin:knowledge-retrieval",
	recordInputActionsUsed: vi.fn(),
	recordInputContextUsed: vi.fn(),
}));

vi.mock("@shared/lib/perf-session-switch", () => ({
	perfSessionSwitchBegin: mocks.perfSessionSwitchBegin,
	perfSessionSwitchComplete: mocks.perfSessionSwitchComplete,
	perfSessionSwitchMark: mocks.perfSessionSwitchMark,
}));

vi.mock("../services/context-composition-cache", () => ({
	resolveSessionContextComposition: () => undefined,
	writeCachedContextComposition: vi.fn(),
}));

interface SessionManagerProbe {
	openSession(
		cwd: string,
		sessionPath?: string,
		executionMode?: SessionExecutionMode,
		options?: OpenSessionOptions,
	): Promise<void>;
	sendMessage(): Promise<unknown>;
}

interface Deferred<T> {
	promise: Promise<T>;
	resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
	let resolvePromise: ((value: T) => void) | undefined;
	const promise = new Promise<T>((resolve) => {
		resolvePromise = resolve;
	});
	return {
		promise,
		resolve(value) {
			resolvePromise?.(value);
		},
	};
}

function installStorage(): void {
	const values = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		clear: () => values.clear(),
		getItem: (key: string) => values.get(key) ?? null,
		removeItem: (key: string) => void values.delete(key),
		setItem: (key: string, value: string) => void values.set(key, value),
	});
}

function userHistory(text: string, entryId: string) {
	return [
		{
			type: "message" as const,
			entryId,
			message: { role: "user" as const, content: text, timestamp: 1 },
		},
	];
}

const cwd = "C:\\workspace";
const firstSessionPath = "C:\\sessions\\first.jsonl";
const firstCanonicalPath = "C:\\sessions\\first.conversation.jsonl";
const secondSessionPath = "C:\\sessions\\second.jsonl";

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let manager: SessionManagerProbe | null = null;
let pendingPrompt: Deferred<void> | null = null;

beforeEach(() => {
	installStorage();
	vi.resetModules();
	vi.clearAllMocks();
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	container = document.createElement("div");
	document.body.append(container);
	pendingPrompt = deferred<void>();
	mocks.prompt.mockImplementation(() => pendingPrompt?.promise ?? Promise.resolve());
});

afterEach(async () => {
	pendingPrompt?.resolve(undefined);
	await act(async () => {
		await Promise.resolve();
		root?.unmount();
	});
	container?.remove();
	root = null;
	container = null;
	manager = null;
	pendingPrompt = null;
	vi.unstubAllGlobals();
});

it("切回仍在执行的会话时保留尚未进入历史快照的乐观用户消息", { timeout: 30_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom, inputSegmentsAtom, inputValueAtom, mentionedFilesAtom } = await import(
		"@shared/store/atoms"
	);
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const inputSegments: InputSegment[] = [
		{ kind: "text", text: "keep " },
		{ kind: "file", path: "C:/workspace/screenshot.png" },
		{ kind: "text", text: " as a file" },
	];
	const inputText = segmentsToText(inputSegments);
	store.set(activeSessionAtom, {
		cwd,
		runtimeId: "runtime-first",
		sessionPath: firstSessionPath,
	});
	store.set(chatMessagesAtom, []);
	store.set(inputValueAtom, inputText);
	store.set(inputSegmentsAtom, inputSegments);
	store.set(mentionedFilesAtom, [{ path: "C:/workspace/screenshot.png", name: "screenshot.png", isDirectory: false }]);

	const getFullHistory = vi.fn(async () => []);
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(async (config: { sessionPath?: string }) => ({
			cwd,
			sessionId: config.sessionPath === firstSessionPath ? "runtime-first" : "runtime-second",
			sessionPath: config.sessionPath === firstSessionPath ? firstCanonicalPath : secondSessionPath,
		})),
		getFullHistory,
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async (sessionId: string) =>
			sessionId === "runtime-first" ? firstSessionPath : secondSessionPath,
		),
		openViewer: vi.fn(async () => ({ history: [] })),
		openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
		getState: vi.fn(async (sessionId: string) => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: sessionId === "runtime-first",
			messageCount: 0,
			model: null,
			scenario: "project" as const,
		})),
		prompt: mocks.prompt,
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	let sendPromise: Promise<unknown> | undefined;
	await act(async () => {
		sendPromise = manager?.sendMessage();
		await Promise.resolve();
	});
	expect(mocks.prompt).toHaveBeenCalledTimes(1);
	expect(mocks.prompt).toHaveBeenCalledWith(
		"runtime-first",
		expect.objectContaining({
			text: inputText,
			attachments: [{ kind: "file", path: "C:/workspace/screenshot.png" }],
		}),
		undefined,
	);
	expect(visibleTexts(store.get(chatMessagesAtom))).toContain(inputText);
	expect(store.get(chatMessagesAtom).find((message) => message.kind === "user")).toMatchObject({
		inputSegments,
		attachments: [{ kind: "file", path: "C:/workspace/screenshot.png" }],
	});

	await act(async () => {
		await manager?.openSession(cwd, secondSessionPath);
		await manager?.openSession(cwd, firstSessionPath);
	});

	// canonical 历史仍为空，但按 runtimeId 保存的待确认气泡必须跨过会话水合继续显示。
	expect(visibleTexts(store.get(chatMessagesAtom))).toContain(inputText);
	expect(store.get(activeSessionAtom)?.sessionPath).toBe(firstCanonicalPath);
	expect(mocks.perfSessionSwitchBegin).toHaveBeenCalledTimes(2);
	expect(sessionApi.create).toHaveBeenNthCalledWith(
		1,
		expect.objectContaining({ sessionPath: secondSessionPath }),
		"conversation",
		{ interactionId: "00000000-0000-4000-8000-000000000001" },
	);
	expect(sessionApi.create).toHaveBeenNthCalledWith(
		2,
		expect.objectContaining({ sessionPath: firstSessionPath }),
		"conversation",
		{ interactionId: "00000000-0000-4000-8000-000000000001" },
	);
	expect(mocks.perfSessionSwitchComplete).toHaveBeenCalledWith("completed", "00000000-0000-4000-8000-000000000001");

	pendingPrompt?.resolve(undefined);
	await sendPromise;
});

it("普通发送后立即进入忙碌态，整轮结束才退出", { timeout: 30_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom, inputValueAtom, isConversationBusyAtom, isStreamingAtom } =
		await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	store.set(activeSessionAtom, { cwd, runtimeId: "runtime-first", sessionPath: firstSessionPath });
	store.set(chatMessagesAtom, []);
	store.set(inputValueAtom, "halo");
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(),
		getFullHistory: vi.fn(async () => []),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async () => firstSessionPath),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: false,
			messageCount: 0,
			model: null,
			scenario: "project" as const,
		})),
		openViewer: vi.fn(async () => ({ history: [] })),
		prompt: mocks.prompt,
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	let sendPromise: Promise<unknown> | undefined;
	await act(async () => {
		sendPromise = manager?.sendMessage();
		await Promise.resolve();
	});

	// prompt IPC 尚未返回（admission 或整轮仍在进行），界面已经显示正在回复与停止按钮。
	expect(store.get(isStreamingAtom)).toBe(true);
	expect(store.get(isConversationBusyAtom)).toBe(true);

	pendingPrompt?.resolve(undefined);
	await act(async () => {
		await sendPromise;
	});
	expect(store.get(isStreamingAtom)).toBe(false);
});

it("新会话先导航并完成一帧绘制，再创建 runtime，同时保留暂存消息", { timeout: 10_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom, pendingSessionCreationAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const frames: FrameRequestCallback[] = [];
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.push(callback);
		return frames.length;
	});
	const onPromptReady = vi.fn();
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(async () => ({
			cwd,
			sessionId: "runtime-new",
			sessionPath: firstCanonicalPath,
		})),
		getFullHistory: vi.fn(async () => []),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async () => firstCanonicalPath),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "sandbox" as const,
			isStreaming: false,
			messageCount: 0,
			model: null,
			scenario: "project" as const,
		})),
		prompt: vi.fn(),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});
	store.set(activeSessionAtom, null);
	const stagedUser = createConversationUserMessage({ id: "staged-user", text: "hello" });
	store.set(chatMessagesAtom, [stagedUser]);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	let opening: Promise<void> | undefined;
	await act(async () => {
		opening = manager?.openSession(cwd, undefined, "sandbox", {
			navigateBeforeCreate: true,
			preserveMessagesBeforeCreate: true,
			onPromptReady,
			interactionId: "interaction-new",
		});
		await Promise.resolve();
	});

	expect(mocks.navigate).toHaveBeenCalledWith({ to: "/" });
	expect(sessionApi.create).not.toHaveBeenCalled();
	expect(store.get(pendingSessionCreationAtom)).toEqual({ cwd, interactionId: "interaction-new" });
	expect(store.get(chatMessagesAtom)).toEqual([stagedUser]);

	await act(async () => {
		frames.shift()?.(0);
		frames.shift()?.(16);
		await opening;
	});

	expect(sessionApi.create).toHaveBeenCalledOnce();
	expect(onPromptReady).toHaveBeenCalledOnce();
	expect(store.get(pendingSessionCreationAtom)).toBeNull();
	expect(store.get(activeSessionAtom)?.runtimeId).toBe("runtime-new");
	expect(store.get(chatMessagesAtom)).toEqual([stagedUser]);
});

it("已有会话先提交加载态，快速切换时只有最后一次打开可以提交", { timeout: 10_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom, pendingSessionOpenAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const frames: FrameRequestCallback[] = [];
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.push(callback);
		return frames.length;
	});
	const firstCreate = deferred<{ cwd: string; sessionId: string; sessionPath: string }>();
	const secondCreate = deferred<{ cwd: string; sessionId: string; sessionPath: string }>();
	const firstViewer = deferred<{ history: ReturnType<typeof userHistory> }>();
	const secondViewer = deferred<{ history: ReturnType<typeof userHistory> }>();
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn((config: { sessionPath?: string }) =>
			config.sessionPath === firstSessionPath ? firstCreate.promise : secondCreate.promise,
		),
		delete: vi.fn(async () => undefined),
		getFullHistory: vi.fn(async (sessionId: string) =>
			sessionId === "runtime-second" ? userHistory("second preview", "second-preview") : [],
		),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async (sessionId: string) =>
			sessionId === "runtime-first" ? firstCanonicalPath : secondSessionPath,
		),
		openViewer: vi.fn((path: string) => (path === firstSessionPath ? firstViewer.promise : secondViewer.promise)),
		openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: false,
			messageCount: 0,
			model: null,
			scenario: "project" as const,
		})),
		prompt: vi.fn(),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});
	store.set(activeSessionAtom, { cwd, runtimeId: "runtime-current", sessionPath: "C:\\sessions\\current.jsonl" });
	store.set(chatMessagesAtom, [createConversationUserMessage({ id: "old", text: "old session" })]);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	let firstOpening: Promise<void> | undefined;
	await act(async () => {
		firstOpening = manager?.openSession(cwd, firstSessionPath, undefined, { interactionId: "open-first" });
		await Promise.resolve();
		await Promise.resolve();
	});

	expect(store.get(pendingSessionOpenAtom)).toEqual({
		cwd,
		interactionId: "open-first",
		sessionPath: firstSessionPath,
	});
	expect(store.get(activeSessionAtom)).toBeNull();
	expect(store.get(chatMessagesAtom)).toEqual([]);
	expect(sessionApi.create).not.toHaveBeenCalled();
	expect(sessionApi.openViewer).toHaveBeenCalledWith(firstSessionPath);

	let secondOpening: Promise<void> | undefined;
	await act(async () => {
		secondOpening = manager?.openSession(cwd, secondSessionPath, undefined, { interactionId: "open-second" });
		await Promise.resolve();
		await Promise.resolve();
	});
	expect(store.get(pendingSessionOpenAtom)?.interactionId).toBe("open-second");

	await act(async () => {
		secondViewer.resolve({ history: userHistory("second preview", "second-preview") });
		await Promise.resolve();
	});
	expect(store.get(activeSessionAtom)).toBeNull();
	expect(visibleTexts(store.get(chatMessagesAtom))).toEqual(["second preview"]);
	expect(mocks.perfSessionSwitchMark).toHaveBeenCalledWith("session-preview-history-committed", "open-second");
	expect(mocks.perfSessionSwitchMark).not.toHaveBeenCalledWith("session-create-end", "open-second");
	expect(sessionApi.create).not.toHaveBeenCalled();
	const previewMessages = store.get(chatMessagesAtom);

	await act(async () => {
		frames.shift()?.(0);
		frames.shift()?.(16);
		await Promise.resolve();
	});
	expect(sessionApi.create).toHaveBeenCalledOnce();
	expect(sessionApi.create).toHaveBeenCalledWith(
		expect.objectContaining({ sessionPath: secondSessionPath }),
		"conversation",
		{ interactionId: "open-second" },
	);

	await act(async () => {
		secondCreate.resolve({ cwd, sessionId: "runtime-second", sessionPath: secondSessionPath });
		await secondOpening;
	});
	expect(store.get(activeSessionAtom)?.runtimeId).toBe("runtime-second");
	expect(store.get(pendingSessionOpenAtom)).toBeNull();
	expect(store.get(chatMessagesAtom)).toBe(previewMessages);
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(mocks.perfSessionSwitchMark).toHaveBeenCalledWith("session-history-commit-skipped-equivalent", "open-second");

	await act(async () => {
		firstViewer.resolve({ history: userHistory("stale first preview", "first-preview") });
		firstCreate.resolve({ cwd, sessionId: "runtime-first", sessionPath: firstCanonicalPath });
		await firstOpening;
	});

	expect(store.get(activeSessionAtom)?.runtimeId).toBe("runtime-second");
	expect(store.get(chatMessagesAtom)).toBe(previewMessages);
	expect(mocks.perfSessionSwitchComplete).toHaveBeenCalledWith("cancelled", "open-first");
	expect(mocks.perfSessionSwitchComplete).toHaveBeenCalledWith("completed", "open-second");
	// 被取代的已有会话只是取回了 Runtime 句柄，它的文件就是用户真正的对话：绝不删。
	expect(sessionApi.delete).not.toHaveBeenCalled();
});

it("会话恢复期间立即接受发送并在订阅就绪后派发到目标 Runtime", { timeout: 10_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom, inputValueAtom, pendingSessionOpenAtom } = await import(
		"@shared/store/atoms"
	);
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const frames: FrameRequestCallback[] = [];
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.push(callback);
		return frames.length;
	});
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(async () => ({ cwd, sessionId: "runtime-second", sessionPath: secondSessionPath })),
		getFullHistory: vi.fn(async () => userHistory("history", "history-user")),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async () => secondSessionPath),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: false,
			messageCount: 1,
			model: null,
			scenario: "project" as const,
		})),
		openViewer: vi.fn(async () => ({ history: userHistory("history", "history-user") })),
		openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
		prompt: mocks.prompt,
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn(async () => []) },
			session: withSessionAttach(sessionApi),
		},
	});
	store.set(activeSessionAtom, { cwd, runtimeId: "runtime-current", sessionPath: firstSessionPath });
	store.set(chatMessagesAtom, []);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	let opening: Promise<void> | undefined;
	let sending: Promise<unknown> | undefined;
	await act(async () => {
		opening = manager?.openSession(cwd, secondSessionPath, undefined, { interactionId: "open-send" });
		await Promise.resolve();
		await Promise.resolve();
		store.set(inputValueAtom, "send while restoring");
		sending = manager?.sendMessage();
		await Promise.resolve();
	});

	expect(store.get(pendingSessionOpenAtom)?.interactionId).toBe("open-send");
	expect(visibleTexts(store.get(chatMessagesAtom))).toEqual(["history", "send while restoring"]);
	expect(store.get(inputValueAtom)).toBe("");
	expect(mocks.prompt).not.toHaveBeenCalled();

	await act(async () => {
		frames.shift()?.(0);
		frames.shift()?.(16);
		await opening;
		await Promise.resolve();
	});
	expect(sessionApi.subscribe).toHaveBeenCalledWith("runtime-second", expect.any(Function));
	expect(mocks.prompt).toHaveBeenCalledWith(
		"runtime-second",
		expect.objectContaining({ text: "send while restoring" }),
		undefined,
	);
	const messagesAfterDispatch = store.get(chatMessagesAtom);
	expect(visibleTexts(messagesAfterDispatch)).toEqual(["history", "send while restoring", ""]);
	expect(messagesAfterDispatch.at(-1)).toMatchObject({
		kind: "agent",
		role: "assistant",
		phase: "streaming",
	});

	pendingPrompt?.resolve(undefined);
	await sending;
});

it("已有会话创建失败时退出加载态并保留可诊断错误", { timeout: 10_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom, pendingSessionOpenAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const failure = new Error("restore failed");
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: {
				autoTitle: vi.fn(),
				create: vi.fn(async () => Promise.reject(failure)),
				openViewer: vi.fn(async () => ({ history: [] })),
				openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
				prompt: vi.fn(),
			},
		},
	});
	store.set(activeSessionAtom, { cwd, runtimeId: "runtime-current", sessionPath: firstSessionPath });
	store.set(chatMessagesAtom, []);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});
	await act(async () => {
		await manager?.openSession(cwd, secondSessionPath, undefined, { interactionId: "open-failed" });
	});

	expect(store.get(pendingSessionOpenAtom)).toBeNull();
	expect(store.get(activeSessionAtom)).toBeNull();
	expect(store.get(chatMessagesAtom).at(-1)).toMatchObject({
		kind: "agent",
		blocks: [expect.objectContaining({ type: "error", text: failure.message })],
	});
	expect(mocks.perfSessionSwitchComplete).toHaveBeenCalledWith("failed", "open-failed");
});

it("只读历史预览失败时回退到 Runtime 历史水合", { timeout: 10_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom, pendingSessionOpenAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(async () => ({
			cwd,
			sessionId: "runtime-fallback",
			sessionPath: firstCanonicalPath,
		})),
		// The attach snapshot carries the Runtime history.
		getFullHistory: vi.fn(async () => userHistory("runtime fallback", "fallback-user")),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async () => firstCanonicalPath),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: false,
			messageCount: 1,
			model: null,
			scenario: "project" as const,
		})),
		openViewer: vi.fn(async () => Promise.reject(new Error("preview unavailable"))),
		openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
		prompt: vi.fn(),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});
	store.set(activeSessionAtom, null);
	store.set(chatMessagesAtom, []);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});
	await act(async () => {
		await manager?.openSession(cwd, firstSessionPath, undefined, { interactionId: "open-fallback" });
	});

	expect(store.get(activeSessionAtom)?.runtimeId).toBe("runtime-fallback");
	expect(store.get(pendingSessionOpenAtom)).toBeNull();
	// The whole history is mapped when the renderer is idle.
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(visibleTexts(store.get(chatMessagesAtom))).toEqual(["runtime fallback"]);
	expect(mocks.perfSessionSwitchMark).toHaveBeenCalledWith("session-preview-history-failed", "open-fallback");
	expect(mocks.perfSessionSwitchComplete).toHaveBeenCalledWith("completed", "open-fallback");
});

// 回归：session.prompt 的 IPC 直到整轮 turn 结束才 resolve。首发派发一旦被 await，
// getState 回填（scenario / activeToolNames / 上下文用量）与 pending 过渡的结束都会
// 被推迟到本轮流式输出之后，期间 scenario=null 会让插件页签与输入栏动作整体消失。
it("新会话首发不等整轮 prompt 跑完就回填会话状态", { timeout: 10_000 }, async () => {
	const { activeSessionAtom, activeToolNamesAtom, chatMessagesAtom, currentScenarioAtom, pendingSessionCreationAtom } =
		await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const frames: FrameRequestCallback[] = [];
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.push(callback);
		return frames.length;
	});
	// 整轮 turn 尚未结束：onPromptReady 永不 resolve。
	const runningTurn = deferred<void>();
	const onPromptReady = vi.fn(async () => {
		await runningTurn.promise;
	});
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(async () => ({ cwd, sessionId: "runtime-new", sessionPath: firstCanonicalPath })),
		getFullHistory: vi.fn(async () => []),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async () => firstCanonicalPath),
		getState: vi.fn(async () => ({
			activeToolNames: ["read_file"],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "sandbox" as const,
			isStreaming: true,
			messageCount: 0,
			model: null,
			scenario: "conversation" as const,
		})),
		prompt: vi.fn(),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});
	store.set(activeSessionAtom, null);
	store.set(chatMessagesAtom, [createConversationUserMessage({ id: "staged-user", text: "design something" })]);
	store.set(currentScenarioAtom, "conversation");
	store.set(activeToolNamesAtom, new Set(["read_file"]));

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	let opening: Promise<void> | undefined;
	await act(async () => {
		opening = manager?.openSession(cwd, undefined, "sandbox", {
			navigateBeforeCreate: true,
			preserveMessagesBeforeCreate: true,
			onPromptReady,
			interactionId: "interaction-running-turn",
		});
		await Promise.resolve();
	});

	await act(async () => {
		frames.shift()?.(0);
		frames.shift()?.(16);
		await opening;
	});

	expect(onPromptReady).toHaveBeenCalledOnce();
	// 首条 Prompt 仍在跑，但会话状态必须已经回填，插件插槽不能因 scenario=null 消失。
	expect(sessionApi.getState).toHaveBeenCalledWith("runtime-new");
	expect(store.get(currentScenarioAtom)).toBe("conversation");
	expect(store.get(activeToolNamesAtom)).toEqual(new Set(["read_file"]));
	// pending 过渡也不能挂到整轮结束，否则本轮内的后续发送会一直等下去。
	expect(store.get(pendingSessionCreationAtom)).toBeNull();

	runningTurn.resolve(undefined);
});

it("新会话在 create 返回前被取代时回收刚建出来的空壳", { timeout: 10_000 }, async () => {
	const { activeSessionAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const frames: FrameRequestCallback[] = [];
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.push(callback);
		return frames.length;
	});
	const shellPath = "C:\\sessions\\shell.conversation.jsonl";
	const shellCreate = deferred<{ cwd: string; sessionId: string; sessionPath: string }>();
	const existingViewer = deferred<{ history: ReturnType<typeof userHistory> }>();
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn((config: { sessionPath?: string }) =>
			config.sessionPath === undefined
				? shellCreate.promise
				: Promise.resolve({ cwd, sessionId: "runtime-existing", sessionPath: secondSessionPath }),
		),
		delete: vi.fn(async () => undefined),
		getFullHistory: vi.fn(async () => []),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async (sessionId: string) =>
			sessionId === "runtime-shell" ? shellPath : secondSessionPath,
		),
		openViewer: vi.fn(() => existingViewer.promise),
		openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "sandbox" as const,
			isStreaming: false,
			messageCount: 0,
			model: null,
			scenario: "project" as const,
		})),
		prompt: vi.fn(),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});
	store.set(activeSessionAtom, null);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	// 用户新建一个会话说了一半就点开会话列表里的另一个会话。
	let newOpening: Promise<void> | undefined;
	await act(async () => {
		newOpening = manager?.openSession(cwd, undefined, "sandbox", {
			navigateBeforeCreate: true,
			interactionId: "open-new",
		});
		await Promise.resolve();
	});
	await act(async () => {
		frames.shift()?.(0);
		frames.shift()?.(16);
		await Promise.resolve();
	});
	expect(sessionApi.create).toHaveBeenCalledOnce();

	let existingOpening: Promise<void> | undefined;
	await act(async () => {
		existingOpening = manager?.openSession(cwd, secondSessionPath, undefined, { interactionId: "open-existing" });
		await Promise.resolve();
		await Promise.resolve();
	});

	// create 现在才返回：没人认领这个新空壳，只能回收掉。
	await act(async () => {
		shellCreate.resolve({ cwd, sessionId: "runtime-shell", sessionPath: shellPath });
		await newOpening;
	});
	expect(sessionApi.delete).toHaveBeenCalledWith(shellPath);

	await act(async () => {
		existingViewer.resolve({ history: userHistory("existing preview", "existing-preview") });
		frames.shift()?.(0);
		frames.shift()?.(16);
		await existingOpening;
	});
});

it("打开侧栏已收录的会话时不再重扫会话列表", { timeout: 10_000 }, async () => {
	const { activeSessionAtom, sessionsMapAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(async (config: { sessionPath?: string }) => ({
			cwd,
			sessionId: config.sessionPath === firstSessionPath ? "runtime-first" : "runtime-second",
			sessionPath: config.sessionPath === firstSessionPath ? firstCanonicalPath : secondSessionPath,
		})),
		delete: vi.fn(async () => undefined),
		getFullHistory: vi.fn(async () => []),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async (sessionId: string) =>
			sessionId === "runtime-first" ? firstCanonicalPath : secondSessionPath,
		),
		openViewer: vi.fn(async () => ({ history: userHistory("preview", "preview-user") })),
		openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: false,
			messageCount: 1,
			model: null,
			scenario: "project" as const,
		})),
		prompt: vi.fn(),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	store.set(activeSessionAtom, null);
	store.set(sessionsMapAtom, new Map());
	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	// 打开一条侧栏还没收录的会话：必须刷新一次列表把它补上。
	await act(async () => {
		await manager?.openSession(cwd, firstSessionPath, undefined, { interactionId: "open-unlisted" });
	});
	expect(mocks.loadSessions).toHaveBeenCalledTimes(1);
	// 测试里没有默认「对话」根目录，opener 的 bucket 归一结果就是项目 cwd 本身。
	const bucket = cwd;

	// 侧栏已经渲染出这条会话：再 list 一趟只会让主进程重扫会话目录。
	mocks.loadSessions.mockClear();
	store.set(
		sessionsMapAtom,
		new Map([
			[bucket, [{ id: "runtime-second", path: secondSessionPath, cwd, firstMessage: "preview", modifiedAt: 1 }]],
		]),
	);
	await act(async () => {
		await manager?.openSession(cwd, secondSessionPath, undefined, { interactionId: "open-listed" });
	});

	expect(mocks.loadSessions).not.toHaveBeenCalled();
	expect(store.get(activeSessionAtom)?.runtimeId).toBe("runtime-second");
});

it("已有会话的 create 在返回前被取代时不会删掉它的文件", { timeout: 10_000 }, async () => {
	const { activeSessionAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const frames: FrameRequestCallback[] = [];
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.push(callback);
		return frames.length;
	});
	async function flushFrames(): Promise<void> {
		await act(async () => {
			for (let index = 0; index < 4; index += 1) frames.shift()?.(index);
			await Promise.resolve();
		});
	}
	const firstCreate = deferred<{ cwd: string; sessionId: string; sessionPath: string }>();
	const firstViewer = deferred<{ history: ReturnType<typeof userHistory> }>();
	const secondViewer = deferred<{ history: ReturnType<typeof userHistory> }>();
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn((config: { sessionPath?: string }) =>
			config.sessionPath === firstSessionPath
				? firstCreate.promise
				: Promise.resolve({ cwd, sessionId: "runtime-second", sessionPath: secondSessionPath }),
		),
		delete: vi.fn(async () => undefined),
		getFullHistory: vi.fn(async () => []),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async (sessionId: string) =>
			sessionId === "runtime-first" ? firstCanonicalPath : secondSessionPath,
		),
		openViewer: vi.fn((path: string) => (path === firstSessionPath ? firstViewer.promise : secondViewer.promise)),
		openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: false,
			messageCount: 0,
			model: null,
			scenario: "project" as const,
		})),
		prompt: vi.fn(),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: withSessionAttach(sessionApi),
		},
	});
	store.set(activeSessionAtom, null);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	// 第一个会话已经发出 create，主进程还在装配（真机上这一步要 0.3s 到 24s）。
	let firstOpening: Promise<void> | undefined;
	await act(async () => {
		firstOpening = manager?.openSession(cwd, firstSessionPath, undefined, { interactionId: "open-first" });
		await Promise.resolve();
	});
	await act(async () => {
		firstViewer.resolve({ history: userHistory("first preview", "first-preview") });
		await Promise.resolve();
	});
	await flushFrames();
	expect(sessionApi.create).toHaveBeenCalledOnce();

	// 用户等不及，又点开了另一个会话。
	let secondOpening: Promise<void> | undefined;
	await act(async () => {
		secondOpening = manager?.openSession(cwd, secondSessionPath, undefined, { interactionId: "open-second" });
		await Promise.resolve();
	});

	// create 现在才回来：它带回的路径就是用户真正的对话文件。
	await act(async () => {
		firstCreate.resolve({ cwd, sessionId: "runtime-first", sessionPath: firstCanonicalPath });
		await firstOpening;
	});
	expect(sessionApi.delete).not.toHaveBeenCalled();

	await act(async () => {
		secondViewer.resolve({ history: userHistory("second preview", "second-preview") });
		await secondOpening;
	});
});

it("截断预览的完整历史尚未提交时，attach 不能用未就绪的游标跳过历史导致尾部截断", { timeout: 30_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const { historyDelta } = await import("@/shared/history-delta");
	const store = getDefaultStore();
	vi.stubGlobal("requestIdleCallback", (callback: () => void) => setTimeout(callback, 0));
	const fullHistory = Array.from({ length: 401 }, (_, index) => ({
		type: "message" as const,
		entryId: `e-${index}`,
		messageId: `m-${index}`,
		message: { role: "user" as const, content: `message ${index}`, timestamp: index + 1 },
	}));
	const tailHistory = fullHistory.slice(-1);
	const openViewer = deferred<{ history: typeof fullHistory }>();
	const createResult = deferred<{ cwd: string; sessionId: string; sessionPath: string }>();
	const attachCursors: unknown[] = [];
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(() => createResult.promise),
		delete: vi.fn(async () => undefined),
		getFullHistory: vi.fn(async () => fullHistory),
		getHistorySince: vi.fn(async () => ({
			mode: "full",
			items: fullHistory,
			length: fullHistory.length,
			anchorEntryId: "e-400",
		})),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async () => secondSessionPath),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: false,
			messageCount: fullHistory.length,
			model: null,
			scenario: "project" as const,
		})),
		openViewer: vi.fn(() => openViewer.promise),
		openViewerTail: vi.fn(async () => ({ history: tailHistory, truncated: true })),
		prompt: vi.fn(),
		attach: vi.fn(
			async (
				_sessionId: string,
				handlers: { onSnapshot: (snapshot: unknown) => void; onEvent: (event: unknown) => void },
				cursor: unknown,
			) => {
				attachCursors.push(cursor);
				const delta = historyDelta(fullHistory as never, (cursor ?? null) as never);
				handlers.onSnapshot(delta.mode === "unchanged" ? { historyUnchanged: true } : { history: fullHistory });
				return vi.fn();
			},
		),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn() },
			session: sessionApi,
		},
	});
	store.set(activeSessionAtom, null);
	store.set(chatMessagesAtom, []);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});

	let opening: Promise<void> | undefined;
	await act(async () => {
		opening = manager?.openSession(cwd, secondSessionPath, undefined, { interactionId: "open-large" });
		await Promise.resolve();
		await Promise.resolve();
	});
	// 完整历史读取返回后开始分片映射（401 条会在第 400 条让出主线程）；此时让 create 返回，
	// attach 会在完整预览提交之前发起。
	await act(async () => {
		openViewer.resolve({ history: fullHistory });
		await Promise.resolve();
	});
	await act(async () => {
		createResult.resolve({ cwd, sessionId: "runtime-large", sessionPath: secondSessionPath });
		await Promise.resolve();
		await Promise.resolve();
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 80));
	});
	await act(async () => {
		await opening;
		await new Promise((resolve) => setTimeout(resolve, 80));
	});

	const items = store.get(chatMessagesAtom);
	expect(items).toHaveLength(fullHistory.length);
	const first = items[0];
	const last = items.at(-1);
	expect(first?.kind === "user" ? first.text : undefined).toBe("message 0");
	expect(last?.kind === "user" ? last.text : undefined).toBe("message 400");
});

it("截断预览的旧对话不再重复读取完整历史，发送气泡先上屏，空闲回填后仍保留", { timeout: 15_000 }, async () => {
	const { activeSessionAtom, chatMessagesAtom, inputValueAtom } = await import("@shared/store/atoms");
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	const idleCallbacks: Array<() => void> = [];
	vi.stubGlobal("requestIdleCallback", (callback: () => void) => {
		idleCallbacks.push(callback);
		return idleCallbacks.length;
	});
	const tailHistory = userHistory("old tail", "e-tail");
	const olderHistory = userHistory("old first", "e-first");
	const fullHistory = [...olderHistory, ...tailHistory];
	const promptDeferred = deferred<unknown>();
	const attachOptions: unknown[] = [];
	const pageRequests: unknown[] = [];
	const sessionApi = {
		autoTitle: vi.fn(),
		create: vi.fn(async () => ({ cwd, sessionId: "runtime-deferred", sessionPath: secondSessionPath })),
		getFullHistory: vi.fn(async () => fullHistory),
		getHistoryPage: vi.fn(async (_sessionId: string, request?: { before?: number; limit?: number }) => {
			pageRequests.push(request);
			if (request?.before === 1) {
				return {
					items: olderHistory,
					start: 0,
					total: 2,
					nextBefore: null,
					cursor: { length: 2, anchorEntryId: "e-tail" },
				};
			}
			return {
				items: tailHistory,
				start: 1,
				total: 2,
				nextBefore: 1,
				cursor: { length: 2, anchorEntryId: "e-tail" },
			};
		}),
		getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
		getSessionPath: vi.fn(async () => secondSessionPath),
		getState: vi.fn(async () => ({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "full-access" as const,
			isStreaming: false,
			messageCount: tailHistory.length,
			model: null,
			scenario: "project" as const,
		})),
		openViewer: vi.fn(async () => ({ history: fullHistory })),
		openViewerTail: vi.fn(async () => ({ history: tailHistory, truncated: true })),
		prompt: vi.fn(() => promptDeferred.promise),
		attach: vi.fn(
			async (
				_sessionId: string,
				handlers: { onSnapshot: (snapshot: unknown) => void; onEvent: (event: unknown) => void },
				_cursor: unknown,
				options?: unknown,
			) => {
				attachOptions.push(options);
				handlers.onSnapshot({ historyDeferred: true });
				return vi.fn();
			},
		),
		subscribe: vi.fn(async () => vi.fn()),
		updateSettings: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn() },
			dialog: { persistImages: vi.fn(async () => []) },
			session: sessionApi,
		},
	});
	store.set(activeSessionAtom, null);
	store.set(chatMessagesAtom, []);

	function Probe() {
		manager = useSessionManager();
		return null;
	}

	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});
	await act(async () => {
		await manager?.openSession(cwd, secondSessionPath, undefined, { interactionId: "open-deferred" });
	});

	// 尾部片段只提交一次；完整历史交给 attach 延迟回传，不再额外读整份文件。
	expect(sessionApi.openViewer).not.toHaveBeenCalled();
	expect(attachOptions).toContainEqual({ deferHistory: true });
	expect(sessionApi.getFullHistory).not.toHaveBeenCalled();
	expect(sessionApi.getHistoryPage).not.toHaveBeenCalled();
	expect(visibleTexts(store.get(chatMessagesAtom))).toEqual(["old tail"]);

	// 打开完成即可发送：乐观气泡不依赖完整历史回填，先出现在列表里。
	await act(async () => {
		store.set(inputValueAtom, "new message");
		void manager?.sendMessage();
		await Promise.resolve();
	});
	expect(visibleTexts(store.get(chatMessagesAtom))).toEqual(["old tail", "new message"]);
	expect(sessionApi.prompt).toHaveBeenCalledWith(
		"runtime-deferred",
		expect.objectContaining({ text: "new message" }),
		undefined,
	);

	// 空闲任务只取最新一页作为规范首屏；更早历史等用户滚到顶部再按需加载。
	await act(async () => {
		idleCallbacks.shift()?.();
		await Promise.resolve();
		await new Promise((resolve) => setTimeout(resolve, 0));
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(sessionApi.getHistoryPage).toHaveBeenCalledTimes(1);
	expect(pageRequests).toEqual([{ limit: 160 }]);
	expect(sessionApi.getFullHistory).not.toHaveBeenCalled();
	expect(visibleTexts(store.get(chatMessagesAtom))).toEqual(["old tail", "new message"]);

	// 向上加载更早一页并合并时，已上屏的消息和本地发送都不能被覆盖掉。
	const { loadEarlierHistory } = await import("../services/session-history-pager");
	await act(async () => {
		await loadEarlierHistory("runtime-deferred");
	});
	expect(sessionApi.getHistoryPage).toHaveBeenCalledTimes(2);
	expect(pageRequests).toEqual([{ limit: 160 }, { before: 1, limit: 160 }]);
	expect(sessionApi.getFullHistory).not.toHaveBeenCalled();
	expect(visibleTexts(store.get(chatMessagesAtom))).toEqual(["old first", "old tail", "new message"]);

	promptDeferred.resolve({ status: "completed" });
});
