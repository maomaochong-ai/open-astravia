import { describe, expect, it, vi } from "vitest";
import {
	CatalogRoutedRuntimeHostSessionBackend,
	RuntimeHost,
	type RuntimeHostSessionAssembly,
	type RuntimeHostSessionBackend,
	type RuntimeSessionCatalog,
	type RuntimeSessionCreateRequest,
} from "../../src/index.js";
import type { SessionContextRecord } from "../../src/kernel/index.js";

describe("CatalogRoutedRuntimeHostSessionBackend", () => {
	it("coalesces concurrent creation requests for the same persisted Session path", async () => {
		const entered = deferred();
		const proceed = deferred();
		const createAssembly = vi.fn(async (request: RuntimeSessionCreateRequest) => {
			entered.resolve();
			await proceed.promise;
			const created = assembly("session-shared");
			return {
				...created,
				lifecycle: { ...created.lifecycle, sessionPath: request.sessionPath },
			};
		});
		const sessionBackend: RuntimeHostSessionBackend = { createAssembly };
		const runtime = new RuntimeHost({ sessionBackend });
		const config = { sessionPath: "C:/sessions/shared.conversation.jsonl" };

		const first = runtime.createSession(config);
		await entered.promise;
		const second = runtime.createSession(config);

		expect(createAssembly).toHaveBeenCalledOnce();
		proceed.resolve();
		expect(await Promise.all([first, second])).toEqual([
			{ sessionId: "session-shared" },
			{ sessionId: "session-shared" },
		]);

		await runtime.close();
	});

	it("waits for a session being resumed before renaming it", async () => {
		const sessionPath = "C:/sessions/resuming.conversation.jsonl";
		const entered = deferred();
		const proceed = deferred();
		const names: string[] = [];
		const createAssembly = async (request: RuntimeSessionCreateRequest) => {
			entered.resolve();
			await proceed.promise;
			const created = assembly("session-resuming");
			return {
				...created,
				lifecycle: { ...created.lifecycle, sessionPath: request.sessionPath },
				historyController: {
					...created.historyController,
					setName: async (name: string) => {
						names.push(name);
					},
				},
			};
		};
		let catalogRenameAttempted = false;
		const runtime = new RuntimeHost({
			sessionBackend: { createAssembly },
			sessionCatalog: {
				...catalog(() => true),
				renameSession: async () => {
					catalogRenameAttempted = true;
					throw new Error("Conversation is already owned by another runtime");
				},
			},
		});

		const creating = runtime.createSession({ sessionPath });
		await entered.promise;
		const renaming = runtime.renameSession(sessionPath, "新标题");
		await Promise.resolve();

		expect(catalogRenameAttempted).toBe(false);
		proceed.resolve();
		await creating;
		await renaming;
		expect(names).toEqual(["新标题"]);
		expect(catalogRenameAttempted).toBe(false);
		await runtime.close();
	});

	it("exposes a session-scoped view without creating a second lifecycle owner", async () => {
		const dispose = vi.fn(async () => {});
		const retry = vi.fn(async () => {});
		const sessionBackend: RuntimeHostSessionBackend = {
			createAssembly: async () => ({
				...assembly("session-view"),
				lifecycle: { sessionId: "session-view", sessionPath: "C:/sessions/view.jsonl", dispose },
				corePorts: {
					...assembly("session-view").corePorts,
					turnControl: {
						...assembly("session-view").corePorts.turnControl,
						retry,
					},
				},
			}),
		};
		const runtime = new RuntimeHost({ sessionBackend });
		const { sessionId } = await runtime.createSession();
		const session = runtime.getSessionView(sessionId);

		expect(session.sessionId).toBe("session-view");
		expect(session.sessionPath).toBe("C:/sessions/view.jsonl");
		expect(session.readState().isStreaming).toBe(false);
		await session.retry();
		expect(retry).toHaveBeenCalledOnce();

		await session.dispose();
		expect(dispose).toHaveBeenCalledOnce();
		expect(() => session.readState()).toThrow("Session not found");
	});

	it("forwards waiting prompt admission with its context and cancellation owner", async () => {
		const promptWhenAvailable = vi.fn(async () => ({ status: "completed" as const, turnId: "turn-1" }));
		const base = assembly("session-waiting-prompt");
		const sessionBackend: RuntimeHostSessionBackend = {
			createAssembly: async () => ({
				...base,
				corePorts: {
					...base.corePorts,
					turnControl: { ...base.corePorts.turnControl, promptWhenAvailable },
				},
			}),
		};
		const runtime = new RuntimeHost({ sessionBackend });
		const { sessionId } = await runtime.createSession();
		const controller = new AbortController();
		const context: readonly SessionContextRecord[] = [
			{
				type: "test.context",
				content: [{ type: "text", text: "attached" }],
				modelVisible: false,
			},
		];

		await expect(
			runtime.promptWhenAvailable(sessionId, { text: "continue", context }, controller.signal),
		).resolves.toEqual({ status: "completed", turnId: "turn-1" });
		expect(promptWhenAvailable).toHaveBeenCalledWith(
			{
				text: "continue",
				context,
				images: undefined,
				streamingBehavior: undefined,
				promptRef: undefined,
				attachments: undefined,
				modelKey: undefined,
				reasoning: undefined,
				metadata: undefined,
			},
			controller.signal,
		);
		await runtime.close();
	});

	it("forwards the caller's message id so the durable user message keeps the optimistic identity", async () => {
		const prompt = vi.fn(async () => ({ status: "queued" as const, pendingCount: 1, queueItemId: "q-1" }));
		const promptWhenAvailable = vi.fn(async () => ({ status: "completed" as const, turnId: "turn-1" }));
		const base = assembly("session-message-id");
		const sessionBackend: RuntimeHostSessionBackend = {
			createAssembly: async () => ({
				...base,
				corePorts: {
					...base.corePorts,
					turnControl: { ...base.corePorts.turnControl, prompt, promptWhenAvailable },
				},
			}),
		};
		const runtime = new RuntimeHost({ sessionBackend });
		const { sessionId } = await runtime.createSession();

		await runtime.prompt(sessionId, { text: "queued", messageId: "user-7", streamingBehavior: "followUp" });
		await runtime.promptWhenAvailable(sessionId, { text: "waiting", messageId: "user-8" });

		expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ messageId: "user-7" }));
		expect(promptWhenAvailable).toHaveBeenCalledWith(expect.objectContaining({ messageId: "user-8" }), undefined);
		await runtime.close();
	});

	it("uses the explicit default backend only for new sessions", async () => {
		const defaultBackend = backend("default");
		const legacyBackend = backend("legacy");
		const greenfieldBackend = backend("greenfield");
		const onRoute = vi.fn();
		const routed = new CatalogRoutedRuntimeHostSessionBackend({
			defaultBackend,
			defaultRouteId: "greenfield",
			routes: [
				{ id: "legacy", catalog: catalog((path) => path.endsWith(".jsonl")), backend: legacyBackend },
				{
					id: "greenfield",
					catalog: catalog((path) => path.endsWith(".conversation.jsonl")),
					backend: greenfieldBackend,
				},
			],
			onRoute,
		});

		await routed.createAssembly(request());

		expect(defaultBackend.createAssembly).toHaveBeenCalledOnce();
		expect(legacyBackend.createAssembly).not.toHaveBeenCalled();
		expect(greenfieldBackend.createAssembly).not.toHaveBeenCalled();
		expect(onRoute).toHaveBeenCalledWith({ routeId: "greenfield", source: "default" });
	});

	it("routes an existing path to the first catalog that owns its format", async () => {
		const defaultBackend = backend("default");
		const legacyBackend = backend("legacy");
		const greenfieldBackend = backend("greenfield");
		const onRoute = vi.fn();
		const routed = new CatalogRoutedRuntimeHostSessionBackend({
			defaultBackend,
			routes: [
				{ id: "legacy", catalog: catalog((path) => path.endsWith(".legacy.jsonl")), backend: legacyBackend },
				{
					id: "greenfield",
					catalog: catalog((path) => path.endsWith(".conversation.jsonl")),
					backend: greenfieldBackend,
				},
			],
			onRoute,
		});
		const input = request("C:/sessions/example.conversation.jsonl");

		await routed.createAssembly(input);

		expect(greenfieldBackend.createAssembly).toHaveBeenCalledWith(input);
		expect(defaultBackend.createAssembly).not.toHaveBeenCalled();
		expect(legacyBackend.createAssembly).not.toHaveBeenCalled();
		expect(onRoute).toHaveBeenCalledWith({ routeId: "greenfield", source: "catalog" });
	});

	it("rejects unknown persisted formats instead of falling back", async () => {
		const defaultBackend = backend("default");
		const onRoute = vi.fn();
		const routed = new CatalogRoutedRuntimeHostSessionBackend({
			defaultBackend,
			routes: [{ catalog: catalog(() => false), backend: backend("known") }],
			onRoute,
		});

		await expect(routed.createAssembly(request("C:/sessions/unknown.data"))).rejects.toThrow(
			"No RuntimeHost session backend owns",
		);
		expect(defaultBackend.createAssembly).not.toHaveBeenCalled();
		expect(onRoute).not.toHaveBeenCalled();
	});
});

function backend(sessionId: string): RuntimeHostSessionBackend & {
	readonly createAssembly: ReturnType<typeof vi.fn>;
} {
	return {
		createAssembly: vi.fn(async () => assembly(sessionId)),
	};
}

function catalog(owns: (path: string) => boolean): RuntimeSessionCatalog {
	return {
		ownsSession: async (path) => owns(path),
		listProjects: async () => [],
		listSessions: async () => [],
		renameSession: async () => {},
		deleteSessionArtifacts: async () => {},
	};
}

function request(sessionPath?: string): RuntimeSessionCreateRequest {
	return {
		sessionPath,
		executionMode: "full-access",
		getSessionId: () => undefined,
	};
}

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((complete) => {
		resolve = complete;
	});
	return { promise, resolve };
}

function assembly(sessionId: string): RuntimeHostSessionAssembly {
	return {
		lifecycle: { sessionId, sessionPath: undefined, dispose: async () => {} },
		historyReader: { readHistory: () => [] },
		historyController: {
			navigateForEdit: async () => ({ text: "", cancelled: false }),
			switchBranch: async () => ({ leafId: "" }),
			appendBranchSummary: async () => ({ entryId: "" }),
			deleteMessage: async () => ({ leafId: null }),
			replaceLastUserMessage: async () => ({ leafId: null }),
			forkSession: async () => ({ path: "", text: "" }),
			setName: async () => {},
		},
		executionController: { isBusy: () => false, reconfigure: async () => {} },
		workspaceView: { readWorkingDirectory: () => undefined },
		configurationController: {
			setSteeringMode: () => {},
			setFollowUpMode: () => {},
		},
		modelController: {
			selectModel: async () => {},
			setThinkingLevel: () => {},
			refreshAuth: async () => {},
		},
		modelView: {
			readCurrentModel: () => undefined,
			refreshAvailableModels: () => {},
			readAvailableModels: () => [],
			resolveApiKey: async () => undefined,
		},
		corePorts: {
			turnControl: {
				prompt: async () => undefined,
				promptWhenAvailable: async () => undefined,
				continue: async () => {},
				retry: async () => {},
				abort: async () => {},
			},
			eventStream: { subscribe: () => () => {} },
			stateReader: {
				readState: () => ({
					thinkingLevel: "off",
					activeToolNames: [],
					isStreaming: false,
					messageCount: 0,
					contextPercent: 0,
					contextWindow: 0,
				}),
				readMessages: () => [],
			},
		},
	};
}
