// @vitest-environment jsdom

import type { OpenSessionOptions, SessionExecutionMode } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withSessionAttach } from "./session-attach.fixture";

const mocks = vi.hoisted(() => ({
	applyLocalRename: vi.fn(),
	ensureLocalSession: vi.fn(),
	loadSessions: vi.fn(async () => undefined),
	navigate: vi.fn(async () => undefined),
	prompt: vi.fn(async (): Promise<unknown> => ({ status: "completed" })),
}));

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

vi.mock("../services/context-composition-cache", () => ({
	resolveSessionContextComposition: () => undefined,
	writeCachedContextComposition: vi.fn(),
}));

interface SessionManagerProbe {
	sendMessage(
		overrideText?: string,
		options?: { stagedInput?: import("@shared/store/atoms").StagedSendInput },
	): Promise<{ status: "sent" | "queued" | "failed"; error?: { message: string }; queueItemId?: string } | undefined>;
	openSession(
		cwd: string,
		sessionPath?: string,
		executionMode?: SessionExecutionMode,
		options?: OpenSessionOptions,
	): Promise<void>;
	sendQueuedNow(runtimeId: string, id: string): Promise<void>;
}

type SessionEventHandler = (event: unknown) => void;

function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
	let resolvePromise: ((value: T) => void) | undefined;
	const promise = new Promise<T>((resolve) => {
		resolvePromise = resolve;
	});
	return { promise, resolve: (value) => resolvePromise?.(value) };
}

function assistantTextDelta(base: Record<string, unknown>, turnId: string, delta: string, sequence: number) {
	return {
		...base,
		eventId: `assistant-${sequence}`,
		sequence,
		channel: "assistant",
		source: "agent",
		turnId,
		modelCallIndex: 0,
		type: "text_delta",
		contentIndex: 0,
		delta,
		partial: { role: "assistant", content: [{ type: "text", text: delta }] },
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

const cwd = "/workspace";
const sessionPath = "/sessions/first.conversation.jsonl";
const runtimeId = "runtime-queue";

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let manager: SessionManagerProbe | null = null;

beforeEach(() => {
	installStorage();
	vi.resetModules();
	vi.clearAllMocks();
	mocks.prompt.mockImplementation(async () => ({ status: "completed" }));
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	container = document.createElement("div");
	document.body.append(container);
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			batchTasks: { resumeTaskWithText: vi.fn() },
			config: { get: vi.fn(async () => ({})) },
			dialog: { persistImages: vi.fn(async () => []) },
			session: withSessionAttach({
				autoTitle: vi.fn(),
				getFullHistory: vi.fn(async () => []),
				openViewer: vi.fn(async () => ({ history: [] })),
				openViewerTail: vi.fn(async () => ({ history: [], truncated: false })),
				getQueueState: vi.fn(async () => ({ paused: false, entries: [] })),
				prompt: mocks.prompt,
				replaceLastUserMessage: vi.fn(async () => ({ leafId: null })),
				subscribe: vi.fn(async () => vi.fn()),
			}),
		},
	});
});

afterEach(async () => {
	await act(async () => {
		await Promise.resolve();
		root?.unmount();
	});
	container?.remove();
	root = null;
	container = null;
	manager = null;
	vi.unstubAllGlobals();
});

async function mount(input: string, streaming: boolean): Promise<ReturnType<typeof getDefaultStore>> {
	const { activeSessionAtom, activeSessionStreamingAtom, chatMessagesAtom, inputValueAtom } = await import(
		"@shared/store/atoms"
	);
	const { useSessionManager } = await import("./useSessionManager");
	const store = getDefaultStore();
	store.set(activeSessionAtom, { cwd, runtimeId, sessionPath });
	store.set(chatMessagesAtom, []);
	store.set(inputValueAtom, input);
	store.set(activeSessionStreamingAtom, streaming);

	function Probe() {
		manager = useSessionManager();
		return null;
	}
	await act(async () => {
		root = createRoot(container as HTMLDivElement);
		root.render(createElement(Probe));
	});
	return store;
}

it("新会话在订阅建立后立即发送，不等待空历史与状态水合", { timeout: 30_000 }, async () => {
	const state = deferred<{
		activeToolNames: never[];
		contextPercent: null;
		contextWindow: number;
		executionMode: "sandbox";
		isStreaming: boolean;
		messageCount: number;
		model: null;
		scenario: "project";
	}>();
	let stateResolved = false;
	const sessionApi = (window as unknown as { astravia: { session: Record<string, unknown> } }).astravia.session;
	const getFullHistory = vi.fn(async () => []);
	sessionApi.create = vi.fn(async () => ({ cwd, sessionId: runtimeId, sessionPath }));
	sessionApi.getFullHistory = getFullHistory;
	sessionApi.getSessionPath = vi.fn(async () => sessionPath);
	sessionApi.getState = vi.fn(() => state.promise);
	sessionApi.updateSettings = vi.fn(async () => undefined);
	mocks.prompt.mockImplementation(async () => {
		// getState 只能由 prompt 触发后释放；若 opener 仍等待状态水合，这个测试会超时。
		expect(stateResolved).toBe(false);
		stateResolved = true;
		state.resolve({
			activeToolNames: [],
			contextPercent: null,
			contextWindow: 128_000,
			executionMode: "sandbox",
			isStreaming: true,
			messageCount: 1,
			model: null,
			scenario: "project",
		});
		return { status: "completed" };
	});
	const store = await mount("立即发送", false);
	const { chatMessagesAtom } = await import("@shared/store/atoms");

	// A new session's attach snapshot is empty and arrives with the subscription.
	sessionApi.attach = vi.fn(async (_sessionId: string, handlers: { onSnapshot: (snapshot: unknown) => void }) => {
		handlers.onSnapshot({ history: [] });
		return vi.fn();
	});
	await act(async () => {
		await manager?.openSession(cwd, undefined, "sandbox", {
			onPromptReady: () => {
				void manager?.sendMessage();
			},
		});
	});

	expect(mocks.prompt).toHaveBeenCalledOnce();
	expect(stateResolved).toBe(true);
	expect(sessionApi.attach).toHaveBeenCalledOnce();
	expect(getFullHistory).not.toHaveBeenCalled();
	expect(store.get(chatMessagesAtom).some((message) => message.kind === "user" && message.text === "立即发送")).toBe(
		true,
	);
});

it("新会话首条消息的 prompt 被主进程拒绝时退出流式态，停止按钮不再卡住", { timeout: 30_000 }, async () => {
	const sessionApi = (window as unknown as { astravia: { session: Record<string, unknown> } }).astravia.session;
	sessionApi.create = vi.fn(async () => ({ cwd, sessionId: runtimeId, sessionPath }));
	sessionApi.getSessionPath = vi.fn(async () => sessionPath);
	sessionApi.getState = vi.fn(async () => ({
		activeToolNames: [],
		contextPercent: null,
		contextWindow: 128_000,
		executionMode: "sandbox",
		isStreaming: false,
		messageCount: 0,
		model: null,
		scenario: "project",
	}));
	sessionApi.updateSettings = vi.fn(async () => undefined);
	// 模型不在目录里时 RuntimeHost.prompt 同步抛错，IPC 以 reject 返回，不会有 turn 开始。
	mocks.prompt.mockImplementation(async () => {
		throw new Error(
			"Error invoking remote method 'astravia:session:prompt': AIError: Model astravia-go/gone is not available",
		);
	});
	const store = await mount("发不出去", false);
	const { activeSessionStreamingAtom } = await import("@shared/store/atoms");
	// 与 useNewSessionSend 一致：先暂存首条消息，prompt-ready 时带着暂存输入发送。
	const { stageNewSessionSend } = await import("../services/staged-new-session-send");
	const stagedInput = stageNewSessionSend(undefined, "interaction-rejected");

	let result: Awaited<ReturnType<SessionManagerProbe["sendMessage"]>>;
	await act(async () => {
		await manager?.openSession(cwd, undefined, "sandbox", {
			onPromptReady: () => {
				void manager?.sendMessage(undefined, { stagedInput: stagedInput ?? undefined }).then((value) => {
					result = value;
				});
			},
		});
	});
	await act(async () => {
		await vi.waitFor(() => expect(result?.status).toBe("failed"));
	});

	expect(store.get(activeSessionStreamingAtom)).toBe(false);
});

it(
	"streaming 中发送：带 streamingBehavior=followUp 直发 kernel，收 queued 回执且不加乐观气泡",
	{ timeout: 10_000 },
	async () => {
		mocks.prompt.mockImplementation(async () => ({ status: "queued", pendingCount: 1, queueItemId: "q-1" }));
		const store = await mount("排队消息", true);
		const { chatMessagesAtom, inputValueAtom } = await import("@shared/store/atoms");

		let result: Awaited<ReturnType<SessionManagerProbe["sendMessage"]>>;
		await act(async () => {
			result = await manager?.sendMessage();
		});

		expect(mocks.prompt).toHaveBeenCalledTimes(1);
		const [, request] = mocks.prompt.mock.calls[0] as unknown as [
			string,
			{ messageId: string; text: string; streamingBehavior?: string },
		];
		expect(request.streamingBehavior).toBe("followUp");
		expect(request.text).toBe("排队消息");
		expect(result).toEqual({ status: "queued", queueItemId: "q-1" });
		// 排队消息不上屏：待消费时由 durable message.appended 事实上屏。
		expect(store.get(chatMessagesAtom)).toEqual([]);
		const { conversationFeedAtom } = await import("@shared/store/atoms");
		expect(store.get(conversationFeedAtom).queuedUsers.find((user) => user.id === request.messageId)).toMatchObject({
			id: request.messageId,
			text: "排队消息",
			inputSegments: [{ kind: "text", text: "排队消息" }],
		});
		// 入队语义下输入框仍然清空。
		expect(store.get(inputValueAtom)).toBe("");
	},
);

it.each(["读取截图", "保存图片"])(
	"%s期间添加图片时，保留完整草稿供用户重新发送",
	{ timeout: 30_000 },
	async (phase) => {
		const store = await mount("检查页面", false);
		const { attachedImagesAtom, browserCapturesAtom, chatMessagesAtom, inputValueAtom, modelSupportsImagesAtom } =
			await import("@shared/store/atoms");
		const captures = [
			{
				version: 1 as const,
				id: "capture-edit",
				imagePath: "/cache/selection.png",
				url: "https://example.test/",
				title: "Example",
				mode: "region" as const,
				width: 100,
				height: 100,
				viewport: { width: 100, height: 100 },
				rect: { x: 0, y: 0, width: 20, height: 20 },
				note: "check this",
			},
		];
		const image = { id: "pasted", data: "aW1n", mimeType: "image/png", name: "pasted.png" };
		const existingImages = phase === "保存图片" ? [{ ...image, id: "initial" }] : [];
		await act(async () => {
			store.set(attachedImagesAtom, existingImages);
			store.set(browserCapturesAtom, captures);
			store.set(modelSupportsImagesAtom, true);
		});
		const started = deferred<void>();
		const release = deferred<void>();
		const waitForEdit = async () => {
			started.resolve(undefined);
			await release.promise;
		};
		vi.stubGlobal("fetch", async () => {
			if (phase === "读取截图") await waitForEdit();
			return { ok: true, blob: async () => new Blob(["png"]) };
		});
		vi.mocked(window.astravia.dialog.persistImages).mockImplementation(async () => {
			if (phase === "保存图片") await waitForEdit();
			return [];
		});
		await act(async () => {
			const pendingSend = manager!.sendMessage();
			await started.promise;
			store.set(attachedImagesAtom, [...existingImages, image]);
			release.resolve(undefined);
			await pendingSend;
		});
		expect(store.get(attachedImagesAtom)).toEqual([...existingImages, image]);
		expect(store.get(browserCapturesAtom)).toEqual(captures);
		expect(store.get(inputValueAtom)).toBe("检查页面");
		expect(store.get(chatMessagesAtom)).toEqual([]);
	},
);

it("失步竞态：以为空闲实则已在跑（回执 queued）时撤掉抢先的乐观气泡", async () => {
	mocks.prompt.mockImplementation(async () => ({ status: "queued", pendingCount: 1, queueItemId: "q-2" }));
	const store = await mount("竞态消息", false);
	const { chatMessagesAtom } = await import("@shared/store/atoms");

	await act(async () => {
		await manager?.sendMessage();
	});

	expect(store.get(chatMessagesAtom).filter((message) => message.kind === "user")).toEqual([]);
});

it("turn 内接力消费：第二条回复的流式内容开新气泡、排在补出的用户气泡之后", async () => {
	let eventHandler: SessionEventHandler | undefined;
	const sessionApi = (window as unknown as { astravia: { session: Record<string, unknown> } }).astravia.session;
	sessionApi.create = vi.fn(async () => ({ cwd, sessionId: runtimeId, sessionPath }));
	sessionApi.getSessionPath = vi.fn(async () => sessionPath);
	sessionApi.getState = vi.fn(async () => ({
		activeToolNames: [],
		contextPercent: null,
		contextWindow: 128_000,
		executionMode: "full-access",
		isStreaming: true,
		messageCount: 0,
		model: null,
		scenario: "project",
	}));
	sessionApi.subscribe = vi.fn(async (_sessionId: string, handler: SessionEventHandler) => {
		eventHandler = handler;
		return vi.fn();
	});
	const store = await mount("", false);
	const { chatMessagesAtom } = await import("@shared/store/atoms");
	await act(async () => {
		await manager?.openSession(cwd, sessionPath);
	});
	if (!eventHandler) throw new Error("subscribe handler not captured");
	const emit = (event: unknown): void => {
		act(() => eventHandler?.(event));
	};
	const base = { schemaVersion: 1, sessionId: runtimeId, eventId: "e", timestamp: Date.now(), source: "runtime-core" };

	emit({ ...base, type: "conversation.turn.started", turnId: "turn-a" });
	emit(assistantTextDelta(base, "turn-a", "回答一", 1));
	// 入队（第二条消息进入 kernel 队列）→ 随后被本轮自然停止点消费。
	emit({
		...base,
		type: "queue.changed",
		paused: false,
		entries: [{ id: "q-2", behavior: "followUp", displayText: "第二条消息" }],
		snapshot: {},
	});
	emit({ ...base, type: "queue.changed", paused: false, entries: [], snapshot: {} });
	emit({ ...base, type: "conversation.turn.started", turnId: "turn-b" });
	emit({
		...base,
		type: "conversation.message.appended",
		turnId: "turn-b",
		messageId: "user-b",
		message: { role: "user", content: "第二条消息", timestamp: base.timestamp },
	});
	emit(assistantTextDelta(base, "turn-b", "回答二", 2));
	// delta 按 100ms 批量落地。
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 150));
	});

	const shape = store
		.get(chatMessagesAtom)
		.flatMap((message) =>
			message.kind !== "event" && (message.text?.length ?? 0) > 0 ? [[message.role, message.text]] : [],
		);
	expect(shape).toEqual([
		["assistant", "回答一"],
		["user", "第二条消息"],
		["assistant", "回答二"],
	]);
});

it("立即发送打断插队：上一回合已 streaming 的部分回复保留，不被吞掉", async () => {
	let eventHandler: SessionEventHandler | undefined;
	const sessionApi = (window as unknown as { astravia: { session: Record<string, unknown> } }).astravia.session;
	sessionApi.create = vi.fn(async () => ({ cwd, sessionId: runtimeId, sessionPath }));
	sessionApi.getSessionPath = vi.fn(async () => sessionPath);
	sessionApi.getState = vi.fn(async () => ({
		activeToolNames: [],
		contextPercent: null,
		contextWindow: 128_000,
		executionMode: "full-access",
		isStreaming: true,
		messageCount: 0,
		model: null,
		scenario: "project",
	}));
	sessionApi.subscribe = vi.fn(async (_sessionId: string, handler: SessionEventHandler) => {
		eventHandler = handler;
		return vi.fn();
	});
	sessionApi.sendQueuedMessageNow = vi.fn(async () => "started");
	// 历史随流程推进：打开会话时只有第一条用户消息；新回合结束后才是完整 canonical
	// （U1、被打断的部分回复 stopReason=aborted、U2、回复二）。
	const historyRef: { current: unknown[] } = {
		current: [{ type: "message", entryId: "e-u1", message: { role: "user", content: "第一条" } }],
	};
	sessionApi.getFullHistory = vi.fn(async () => historyRef.current);
	const canonicalAfterInterrupt = [
		{
			type: "message",
			entryId: "e-u1",
			messageId: "e-u1",
			turnId: "turn-a",
			message: { role: "user", content: "第一条" },
		},
		{
			type: "message",
			entryId: "e-a1",
			turnId: "turn-a",
			message: { role: "assistant", content: [{ type: "text", text: "部分回复" }], stopReason: "aborted" },
		},
		{
			type: "message",
			entryId: "e-u2",
			messageId: "e-u2",
			turnId: "turn-b",
			message: { role: "user", content: "插队消息" },
		},
		{
			type: "message",
			entryId: "e-a2",
			turnId: "turn-b",
			message: { role: "assistant", content: [{ type: "text", text: "回复二" }], stopReason: "end_turn" },
		},
	];
	const store = await mount("", false);
	const { chatMessagesAtom } = await import("@shared/store/atoms");
	await act(async () => {
		await manager?.openSession(cwd, sessionPath);
	});
	if (!eventHandler) throw new Error("subscribe handler not captured");
	const emit = (event: unknown): void => {
		act(() => eventHandler?.(event));
	};
	const base = { schemaVersion: 1, sessionId: runtimeId, eventId: "e", timestamp: Date.now(), source: "runtime-core" };
	const flushTimers = async (): Promise<void> => {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 150));
		});
	};

	// 旧回合：用户消息 + 部分回复 streaming 中，第二条消息已入队。
	emit({ ...base, type: "conversation.turn.started", turnId: "turn-a" });
	emit({
		...base,
		type: "conversation.message.appended",
		turnId: "turn-a",
		messageId: "e-u1",
		message: { role: "user", content: "第一条", timestamp: base.timestamp },
	});
	emit(assistantTextDelta(base, "turn-a", "部分回复", 1));
	await flushTimers();
	emit({
		...base,
		type: "queue.changed",
		paused: false,
		entries: [{ id: "q-2", behavior: "followUp", displayText: "插队消息" }],
		snapshot: {},
	});

	// 用户点「立即发送」：Kernel 原子地 take → cancel → start。queue.changed
	// 只更新抽屉；消息和终态由带身份的持久化事实驱动。
	await act(async () => {
		await manager?.sendQueuedNow(runtimeId, "q-2");
	});
	emit({ ...base, type: "queue.changed", paused: false, entries: [], snapshot: {} });
	expect(store.get(chatMessagesAtom)).toHaveLength(2);
	emit({ ...base, type: "conversation.turn.cancelled", turnId: "turn-a" });
	emit({ ...base, type: "conversation.turn.started", turnId: "turn-b" });
	emit({
		...base,
		type: "conversation.message.appended",
		turnId: "turn-b",
		messageId: "e-u2",
		message: { role: "user", content: "插队消息", timestamp: base.timestamp + 1 },
	});
	const interruptedMessages = store.get(chatMessagesAtom);
	expect(interruptedMessages).toHaveLength(4);
	expect(interruptedMessages[1]).toMatchObject({
		kind: "agent",
		phase: "aborted",
		text: "部分回复",
	});
	expect(interruptedMessages[2]).toMatchObject({ kind: "user", text: "插队消息" });
	expect(interruptedMessages[3]).toMatchObject({ kind: "agent", phase: "streaming", text: "" });
	emit(assistantTextDelta(base, "turn-b", "回复二", 2));
	await flushTimers();
	historyRef.current = canonicalAfterInterrupt;
	emit({ ...base, type: "conversation.turn.completed", turnId: "turn-b", stopReason: "stop" });
	// 等 canonical 重拉落地。
	await flushTimers();

	const shape = store
		.get(chatMessagesAtom)
		.flatMap((message) =>
			message.kind !== "event" && (message.text?.length ?? 0) > 0 ? [[message.role, message.text]] : [],
		);
	// 中途快照与 canonical 落地后都必须保留「部分回复」，且顺序正确。
	expect(shape).toEqual([
		["user", "第一条"],
		["assistant", "部分回复"],
		["user", "插队消息"],
		["assistant", "回复二"],
	]);
});

it("空闲发送：正常上屏乐观气泡并返回 sent", async () => {
	const store = await mount("普通消息", false);
	const { chatMessagesAtom } = await import("@shared/store/atoms");

	let result: Awaited<ReturnType<SessionManagerProbe["sendMessage"]>>;
	await act(async () => {
		result = await manager?.sendMessage();
	});

	expect(result).toEqual({ status: "sent" });
	expect(store.get(chatMessagesAtom).flatMap((message) => (message.kind === "event" ? [] : [message.text]))).toContain(
		"普通消息",
	);
});

it("编辑较早的消息后发送：退回到它之前另开分支再发，不删后续对话", async () => {
	const sessionApi = (window as unknown as { astravia: { session: Record<string, unknown> } }).astravia.session;
	// 主进程边界按到达顺序记账：先回退历史，再发 prompt。
	const historyLog: string[] = [];
	sessionApi.navigateForEdit = async (_sessionId: string, entryId: string) => {
		historyLog.push(`branch-from:${entryId}`);
		return { text: "原来的问题", cancelled: false };
	};
	sessionApi.replaceLastUserMessage = async (_sessionId: string, entryId: string) => {
		historyLog.push(`delete:${entryId}`);
		return { leafId: null };
	};
	mocks.prompt.mockImplementation(async (...args: unknown[]) => {
		historyLog.push(`prompt:${(args[1] as { text: string }).text}`);
		return { status: "completed" };
	});
	const store = await mount("改过的问题", false);
	const { chatMessagesAtom, pendingMessageEditAtom } = await import("@shared/store/atoms");
	// 本地在发送前会校验编辑态是否仍指向 feed 里的消息，先放回被编辑的那条。
	store.set(chatMessagesAtom, [
		{
			kind: "user",
			id: "entry-early",
			entryId: "entry-early",
			deliveryPhase: "completed",
			text: "原来的问题",
			timestamp: 0,
		} as never,
	]);
	store.set(pendingMessageEditAtom, { entryId: "entry-early", mode: "branch" });

	let result: Awaited<ReturnType<SessionManagerProbe["sendMessage"]>>;
	await act(async () => {
		result = await manager?.sendMessage();
	});

	expect(result).toEqual({ status: "sent" });
	expect(historyLog).toEqual(["branch-from:entry-early", "prompt:改过的问题"]);
	expect(store.get(pendingMessageEditAtom)).toBeNull();
	const users = store.get(chatMessagesAtom).flatMap((message) => (message.kind === "user" ? [message] : []));
	// 分支：新消息上屏；回退历史只长新分支，旧消息一条都不删（删除条目绝不能出现）。
	expect(users.map((message) => message.text)).toContain("改过的问题");
	expect(historyLog.some((entry) => entry.startsWith("delete:"))).toBe(false);
});

it("失败回执：即使 error 事件未到达也上屏错误并返回 failed", async () => {
	mocks.prompt.mockImplementation(async () => ({
		status: "failed",
		turnId: "turn-failed-1",
		error: { code: "QUOTA_EXCEEDED", message: "供应商额度已用完", retryable: false, origin: "provider" },
	}));
	const store = await mount("额度测试", false);
	const { activeSessionStreamingAtom, chatMessagesAtom } = await import("@shared/store/atoms");

	let result: Awaited<ReturnType<SessionManagerProbe["sendMessage"]>>;
	await act(async () => {
		result = await manager?.sendMessage();
	});

	expect(result).toEqual({ status: "failed", error: { message: "供应商额度已用完" } });
	expect(store.get(activeSessionStreamingAtom)).toBe(false);
	expect(store.get(chatMessagesAtom).at(-1)).toMatchObject({
		role: "assistant",
		blocks: [{ type: "error", turnId: "turn-failed-1", text: "供应商额度已用完" }],
	});
});

it("失败收尾：agent_end 的落后历史快照不会清掉刚显示的错误卡片", async () => {
	let eventHandler: SessionEventHandler | undefined;
	const sessionApi = (window as unknown as { astravia: { session: Record<string, unknown> } }).astravia.session;
	const autoTitle = vi.fn();
	sessionApi.create = vi.fn(async () => ({ cwd, sessionId: runtimeId, sessionPath }));
	sessionApi.autoTitle = autoTitle;
	sessionApi.getSessionPath = vi.fn(async () => sessionPath);
	sessionApi.getState = vi.fn(async () => ({
		activeToolNames: [],
		contextPercent: null,
		contextWindow: 128_000,
		executionMode: "full-access",
		isStreaming: false,
		messageCount: 1,
		model: null,
		scenario: "project",
	}));
	sessionApi.getFullHistory = vi.fn(async () => [
		{ type: "message", entryId: "user-1", message: { role: "user", content: "额度测试" } },
	]);
	sessionApi.subscribe = vi.fn(async (_sessionId: string, handler: SessionEventHandler) => {
		eventHandler = handler;
		return vi.fn();
	});
	const store = await mount("", false);
	const { chatMessagesAtom } = await import("@shared/store/atoms");
	await act(async () => {
		await manager?.openSession(cwd, sessionPath);
		// An idle session maps its whole history when the renderer is idle.
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	if (!eventHandler) throw new Error("subscribe handler not captured");
	const base = {
		schemaVersion: 1,
		sessionId: runtimeId,
		eventId: "event-error",
		timestamp: Date.now(),
		source: "runtime-core",
	};

	act(() => {
		eventHandler?.({
			...base,
			type: "error",
			turnId: "turn-failed-1",
			retryAttempts: 0,
			error: {
				code: "AI_BILLING_REQUIRED",
				message: "供应商额度已用完",
				retryable: false,
				origin: "provider",
			},
		});
	});
	expect(store.get(chatMessagesAtom).at(-1)).toMatchObject({
		kind: "agent",
		blocks: [expect.objectContaining({ type: "error", turnId: "turn-failed-1", text: "供应商额度已用完" })],
	});

	// The terminal fact refreshes history, which has not persisted the failure yet.
	await act(async () => {
		eventHandler?.({
			...base,
			eventId: "event-end",
			type: "conversation.turn.failed",
			turnId: "turn-failed-1",
			error: { code: "AI_BILLING_REQUIRED", message: "供应商额度已用完", retryable: false, origin: "provider" },
		});
		await Promise.resolve();
		await Promise.resolve();
	});
	expect(sessionApi.getFullHistory).toHaveBeenCalledTimes(2);

	expect(store.get(chatMessagesAtom).at(-1)).toMatchObject({
		kind: "agent",
		blocks: [expect.objectContaining({ type: "error", turnId: "turn-failed-1", text: "供应商额度已用完" })],
	});
	expect(autoTitle).not.toHaveBeenCalled();
});
