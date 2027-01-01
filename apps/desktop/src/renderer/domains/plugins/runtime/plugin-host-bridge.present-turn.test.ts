import { beforeEach, describe, expect, it, vi } from "vitest";

const RUNTIME_STATE_KEY = "__astraviaPluginHostBridgeRuntimeState_v2";

const atoms = await vi.hoisted(async () => {
	const { atom } = await import("jotai");
	return {
		activeSessionAtom: atom<{ runtimeId: string; cwd: string; sessionPath: string | null } | null>(null),
		chatMessagesAtom: atom([]),
		inputValueAtom: atom(""),
		isStreamingAtom: atom(false),
		languageAtom: atom("zh"),
		openSessionFnRef: { current: null as null | ((cwd: string) => Promise<void>) },
		pluginConversationOverrideAtom: atom<{ id: string | null; cwd: string | null } | null>(null),
		promptAttachmentAtom: atom(null),
		selectedModelAtom: atom(null),
		sessionExecutionModeAtom: atom("workspace-write"),
		conversationFeedAtom: atom({
			runtimeId: null as string | null,
			items: [] as unknown[],
			durableIds: new Set<string>(),
			historyRevision: 0,
			sequence: 0,
			queuedUsers: [] as unknown[],
			activeTurnId: null as string | null,
			awaitingRetry: null as unknown,
			localSequence: 0,
		}),
	};
});

vi.mock("@shared/store/atoms", () => atoms);

const rename = vi.fn(async () => undefined);
const autoTitle = vi.fn(async () => null as string | null);
const appendMetadata = vi.fn(async () => undefined);

beforeEach(() => {
	vi.clearAllMocks();
	vi.resetModules();
	delete (globalThis as unknown as Record<string, unknown>)[RUNTIME_STATE_KEY];
	vi.stubGlobal("window", {
		astravia: {
			plugins: {
				onAgentToolRequest: () => () => undefined,
				onAgentHookRequest: () => () => undefined,
				onAgentHandlerReleased: () => () => undefined,
				onAppActionRequest: () => () => undefined,
				onAppActionCancel: () => () => undefined,
				onContinuationRequest: () => () => undefined,
				onSystemPromptRequest: () => () => undefined,
				onMediaProviderRequest: () => () => undefined,
				onOcrProviderRequest: () => () => undefined,
				onOcrProviderCancel: () => () => undefined,
			},
			session: {
				subscribe: async () => () => undefined,
				rename,
				autoTitle,
				appendMetadata,
			},
		},
	});
});

describe("plugin conversation bridge: plugin-opened session titles", () => {
	it(
		"gives a plugin-opened untitled session a fallback title and asks the host title model for a better one",
		{ timeout: 120_000 },
		async () => {
			const { getDefaultStore } = await import("jotai");
			const store = getDefaultStore();
			store.set(atoms.activeSessionAtom, null);
			const open = vi.fn(async (cwd: string) => {
				store.set(atoms.activeSessionAtom, { runtimeId: "runtime-new", cwd, sessionPath: "/sessions/new.jsonl" });
			});
			atoms.openSessionFnRef.current = open;
			const bridge = await import("./plugin-host-bridge.js");
			bridge.installPluginHostBridge();

			await bridge.pluginHostBridge.conversation.presentTurn?.(
				{
					id: "turn-1",
					pluginId: "farsight",
					source: "suggestion",
					goal: "打开计算器",
					actions: [],
					reply: "已打开计算器。",
					status: "done",
					startedAt: 1,
					endedAt: 2,
				},
				{ workspaceCwd: "/workspace", persist: true },
			);

			expect(open).toHaveBeenCalledWith("/workspace", undefined, "workspace-write", { navigate: true });
			expect(rename).toHaveBeenCalledWith("/sessions/new.jsonl", "打开计算器");
			expect(autoTitle).toHaveBeenCalledWith("runtime-new", "打开计算器", "已打开计算器。");
			expect(appendMetadata).toHaveBeenCalledWith(
				"runtime-new",
				expect.any(String),
				expect.objectContaining({ id: "turn-1" }),
			);
		},
	);

	it(
		"does not rename an already open conversation when presenting a plugin turn into it",
		{ timeout: 120_000 },
		async () => {
			const { getDefaultStore } = await import("jotai");
			const store = getDefaultStore();
			store.set(atoms.activeSessionAtom, {
				runtimeId: "runtime-existing",
				cwd: "/workspace",
				sessionPath: "/sessions/existing.jsonl",
			});
			const bridge = await import("./plugin-host-bridge.js");
			bridge.installPluginHostBridge();

			await bridge.pluginHostBridge.conversation.presentTurn?.(
				{
					id: "turn-2",
					pluginId: "farsight",
					source: "text",
					goal: "点击设置",
					actions: [],
					reply: "已点击设置。",
					status: "done",
					startedAt: 1,
					endedAt: 2,
				},
				{ workspaceCwd: "/workspace", persist: true },
			);

			expect(rename).not.toHaveBeenCalled();
			expect(autoTitle).not.toHaveBeenCalled();
			expect(appendMetadata).toHaveBeenCalledWith(
				"runtime-existing",
				expect.any(String),
				expect.objectContaining({ id: "turn-2" }),
			);
		},
	);
});
