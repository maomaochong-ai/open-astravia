import { beforeEach, describe, expect, it, vi } from "vitest";

const RUNTIME_STATE_KEY = "__astraviaPluginHostBridgeRuntimeState_v2";

vi.mock("@shared/store/atoms", async () => {
	const { atom } = await import("jotai");
	return {
		activeSessionAtom: atom(null),
		chatMessagesAtom: atom([]),
		inputValueAtom: atom(""),
		isStreamingAtom: atom(false),
		languageAtom: atom("zh"),
		openSessionFnRef: { current: null },
		pluginConversationOverrideAtom: atom(null),
		promptAttachmentAtom: atom(null),
		selectedModelAtom: atom(null),
		sessionExecutionModeAtom: atom("workspace-write"),
	};
});

beforeEach(() => {
	vi.restoreAllMocks();
	vi.resetModules();
	delete (globalThis as unknown as Record<string, unknown>)[RUNTIME_STATE_KEY];
});

describe("plugin host bridge agent hooks", () => {
	it("reports a handler that throws synchronously instead of leaving the host to time out", async () => {
		const hookListeners: Array<(request: unknown) => void> = [];
		const responses: unknown[] = [];
		const subscribe = () => () => undefined;
		vi.stubGlobal("window", {
			astravia: {
				plugins: {
					onAgentToolRequest: subscribe,
					onAgentHookRequest: (listener: (request: unknown) => void) => {
						hookListeners.push(listener);
						return () => undefined;
					},
					onAgentHandlerReleased: subscribe,
					onAppActionRequest: subscribe,
					onAppActionCancel: subscribe,
					onContinuationRequest: subscribe,
					onSystemPromptRequest: subscribe,
					onMediaProviderRequest: subscribe,
					onOcrProviderRequest: subscribe,
					onOcrProviderCancel: subscribe,
					respondAgentHook: async (requestId: string, result: unknown) => {
						responses.push({ requestId, result });
					},
				},
				session: { subscribe: async () => () => undefined },
			},
		});
		const bridge = await import("./plugin-host-bridge.js");
		bridge.installPluginHostBridge();
		bridge.registerPluginAgentHookHandler({
			pluginId: "demo",
			handlerId: "guard:handler",
			handler: () => {
				throw new Error("policy file missing");
			},
			api: {} as never,
		});

		hookListeners[0]?.({
			requestId: "request-1",
			pluginId: "demo",
			hookId: "guard",
			handlerId: "guard:handler",
			session: { id: "session-1", cwd: "/workspace", scenario: "project" },
			event: { eventName: "PreToolUse" },
		});

		await vi.waitFor(() =>
			expect(responses).toEqual([{ requestId: "request-1", result: { error: "policy file missing" } }]),
		);
	}, 30_000);
});
