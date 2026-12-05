import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import type { Api, Message, Model } from "@astravia/ai";
import { createCodingAgentRuntimeSessionSelection } from "@astravia/coding-agent/composition";
import type { CodingAgentRuntimeModelSource } from "@astravia/coding-agent/host-services";
import type { ConversationScenario } from "@astravia/coding-agent/profile";
import { CODING_AGENT_SESSION_PROFILE_STATE_READ } from "@astravia/coding-agent/session-extensions";
import type { HistoryEntry, RuntimeHost, SessionEvent } from "@astravia/runtime-core";
import { DesktopRuntimeBackendPool } from "@astravia/runtime-desktop";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	startOpenAiResponsesTestServer,
	textResponseEvents,
	toolCallResponseEvents,
} from "../../../../cli-host/test/support/openai-responses-test-server.js";
import { createDesktopRuntimeHost } from "./desktop-runtime-host.js";
import { createDesktopPromptRuntimeSources } from "./resource-runtime.js";

vi.mock("electron", () => ({
	app: {
		get isPackaged() {
			return Boolean(process.resourcesPath);
		},
	},
}));

interface RuntimeFixture {
	readonly runtime: RuntimeHost;
	readonly dispose: () => Promise<void>;
}

function codingAgentSelection(scenario: ConversationScenario, enableBackgroundTasks: boolean) {
	return createCodingAgentRuntimeSessionSelection({
		scenario,
		enableBackgroundTasks,
		includeAgentSkills: false,
	});
}

describe("Desktop RuntimeHost production contract", () => {
	const directories: string[] = [];
	const fixtures: RuntimeFixture[] = [];
	beforeEach(async () => {
		const directory = await temporaryDirectory("desktop-runtime-home-");
		vi.stubEnv("ASTRAVIA_HOME", directory);
		vi.stubEnv("ASTRAVIA_CODING_AGENT_DIR", join(directory, "agent"));
		vi.stubEnv("USERPROFILE", directory);
	});

	afterEach(async () => {
		for (const fixture of fixtures.splice(0).reverse()) await fixture.dispose();
		for (const directory of directories.splice(0).reverse()) {
			await rm(directory, { recursive: true, force: true });
		}
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it.runIf(process.platform === "linux")(
		"creates a sandbox session with packaged Bubblewrap before the startup probe",
		async () => {
			const cwd = await temporaryDirectory("desktop-runtime-sandbox-");
			const agentDir = join(cwd, "agent");
			vi.stubGlobal("process", { ...process, resourcesPath: join(cwd, "resources") });
			const binary = join(process.resourcesPath, "sandbox", "linux", process.arch, "bwrap");
			await mkdir(dirname(binary), { recursive: true });
			await writeFile(binary, "#!/bin/sh\necho packaged-bubblewrap\n", { mode: 0o755 });
			await mkdir(agentDir);
			await writeFile(join(agentDir, "settings.json"), JSON.stringify({ shellPath: "/bin/sh" }));
			vi.stubEnv("ASTRAVIA_CODING_AGENT_DIR", agentDir);
			vi.stubEnv("PATH", "");
			vi.stubEnv("ASTRAVIA_LINUX_BWRAP_PATH", "");
			const fixture = createRuntimeFixture("runtime", agentDir);
			fixtures.push(fixture);
			const { sessionId } = await fixture.runtime.createSession({
				cwd,
				sessionDir: join(cwd, "sessions"),
				model: MODEL,
				agent: codingAgentSelection("conversation", false),
				executionMode: "sandbox",
			});
			const bash = fixture.runtime.readSessionAvailableTools(sessionId).get("bash");
			const result = await bash?.execute({
				sessionId,
				turnId: "sandbox-turn",
				toolCallId: "sandbox-command",
				input: { command: "true" },
				signal: new AbortController().signal,
			});
			expect(result?.content).toEqual([{ type: "text", text: expect.stringContaining("packaged-bubblewrap") }]);
		},
	);

	it.runIf(process.platform === "linux")(
		"keeps full access available when the configured Bubblewrap is missing",
		async () => {
			const cwd = await temporaryDirectory("desktop-runtime-missing-bwrap-");
			const missing = join(cwd, "missing");
			vi.stubEnv("ASTRAVIA_LINUX_BWRAP_PATH", relative(process.cwd(), missing));
			const fixture = createRuntimeFixture("runtime", join(cwd, "agent"));
			fixtures.push(fixture);
			const { sessionId } = await fixture.runtime.createSession({
				cwd,
				sessionDir: join(cwd, "sessions"),
				agent: codingAgentSelection("conversation", false),
				model: MODEL,
				executionMode: "full-access",
			});
			await expect(fixture.runtime.setExecutionMode(sessionId, "sandbox")).rejects.toThrow(
				`Configured Linux sandbox binary does not exist: ${missing}`,
			);
		},
	);

	for (const backend of ["runtime"] as const) {
		it(`${backend} preserves the common Desktop host lifecycle contract`, async () => {
			const cwd = await temporaryDirectory(`desktop-${backend}-contract-workspace-`);
			const sessionDir = await temporaryDirectory(`desktop-${backend}-contract-sessions-`);
			const agentStateDir = await temporaryDirectory(`desktop-${backend}-contract-agent-`);
			const fixture = createRuntimeFixture(backend, agentStateDir);
			fixtures.push(fixture);

			const created = await fixture.runtime.createSession({
				cwd,
				sessionDir,
				model: MODEL,
				thinkingLevel: "medium",
				agent: codingAgentSelection("batch", false),
				executionMode: "full-access",
			});
			const sessionPath = fixture.runtime.getSessionPath(created.sessionId);
			if (!sessionPath) throw new Error(`${backend} did not expose a session path`);

			expect(fixture.runtime.getState(created.sessionId)).toMatchObject({
				sessionId: created.sessionId,
				model: MODEL,
				thinkingLevel: "medium",
				executionMode: "full-access",
				isStreaming: false,
				messageCount: 0,
			});
			expect(fixture.runtime.getMessages(created.sessionId)).toEqual([]);
			expect(fixture.runtime.getFullHistory(created.sessionId)).toEqual([]);

			await fixture.runtime.updateSettings(created.sessionId, {
				thinkingLevel: "low",
				steeringMode: "all",
				followUpMode: "one-at-a-time",
			});
			expect(fixture.runtime.getState(created.sessionId).thinkingLevel).toBe("low");

			await fixture.runtime.disposeSession(created.sessionId);
			await fixture.runtime.disposeSession(created.sessionId);
			const resumed = await fixture.runtime.createSession({
				cwd,
				sessionDir,
				sessionPath,
				model: MODEL,
				agent: codingAgentSelection("batch", false),
				executionMode: "full-access",
			});
			expect(fixture.runtime.getSessionPath(resumed.sessionId)).toBe(sessionPath);
			expect(fixture.runtime.getFullHistory(resumed.sessionId)).toEqual([]);
		}, 30_000);
	}

	it("preserves real Tool Loop events, persistence and host-restart recovery", async () => {
		const observations: Record<"runtime", RuntimeLifecycleObservation> = {
			runtime: emptyLifecycleObservation(),
		};

		for (const backend of ["runtime"] as const) {
			const cwd = await temporaryDirectory(`desktop-${backend}-turn-workspace-`);
			const sessionDir = await temporaryDirectory(`desktop-${backend}-turn-sessions-`);
			const agentStateDir = await temporaryDirectory(`desktop-${backend}-turn-agent-`);
			const sourcePath = join(cwd, "message.txt");
			await writeFile(sourcePath, "desktop tool fixture content", "utf8");
			const server = await startOpenAiResponsesTestServer((_request, index) => {
				if (index === 0) {
					return { kind: "events", events: toolCallResponseEvents("read", { path: sourcePath }) };
				}
				return {
					kind: "events",
					events: textResponseEvents(index === 1 ? "The Desktop file was read." : "The Desktop session resumed."),
				};
			});
			const model = { ...MODEL, baseUrl: server.baseUrl };
			const fixture = createRuntimeFixture(backend, agentStateDir, model);
			fixtures.push(fixture);

			try {
				const created = await fixture.runtime.createSession({
					cwd,
					sessionDir,
					model,
					agent: codingAgentSelection("batch", false),
					executionMode: "full-access",
				});
				const events: SessionEvent[] = [];
				const unsubscribe = fixture.runtime.subscribe(created.sessionId, (event) => events.push(event));

				await fixture.runtime.prompt(created.sessionId, { text: "Read message.txt" });
				unsubscribe();

				expect(server.requests).toHaveLength(2);
				const requests = events.filter((event) => event.type === "model.request.started");
				expect(requests.map((event) => event.modelCallIndex)).toEqual([0, 1]);
				for (const request of requests) {
					const firstOutput = events.find(
						(event) => event.channel === "assistant" && event.modelCallIndex === request.modelCallIndex,
					);
					if (!firstOutput || firstOutput.channel !== "assistant") throw new Error("Missing assistant output");
					expect(request.turnId).toBeTruthy();
					expect(firstOutput.turnId).toBe(request.turnId);
					expect(events.indexOf(request)).toBeLessThan(events.indexOf(firstOutput));
				}
				expect(JSON.stringify(server.requests[1]?.body.input)).toContain("desktop tool fixture content");
				const sessionPath = fixture.runtime.getSessionPath(created.sessionId);
				if (!sessionPath) throw new Error(`${backend} did not persist the Tool Loop session`);
				const messagesBeforeResume = fixture.runtime.getMessages(created.sessionId);
				const initial = observeTurn(events, messagesBeforeResume, cwd);

				await fixture.dispose();
				const restartedFixture = createRuntimeFixture(backend, agentStateDir, model);
				fixtures.push(restartedFixture);
				const resumed = await restartedFixture.runtime.createSession({
					cwd,
					sessionDir,
					sessionPath,
					model,
					agent: codingAgentSelection("batch", false),
					executionMode: "full-access",
				});
				const restoredMessages = restartedFixture.runtime.getMessages(resumed.sessionId);
				const resumedEvents: SessionEvent[] = [];
				const unsubscribeResumed = restartedFixture.runtime.subscribe(resumed.sessionId, (event) =>
					resumedEvents.push(event),
				);
				await restartedFixture.runtime.prompt(resumed.sessionId, { text: "Continue after host restart" });
				unsubscribeResumed();
				expect(server.requests).toHaveLength(3);
				expect(resumedEvents.filter((event) => event.type === "model.request.started")).toMatchObject([
					{ modelCallIndex: 0 },
				]);
				const resumedProviderInput = JSON.stringify(server.requests[2]?.body.input);
				observations[backend] = {
					initial,
					resumed: observeTurn(resumedEvents, restartedFixture.runtime.getMessages(resumed.sessionId), cwd),
					historyRestoredBeforePrompt:
						JSON.stringify(observeMessages(restoredMessages)) ===
						JSON.stringify(observeMessages(messagesBeforeResume)),
					sessionIdentityRestored: resumed.sessionId === created.sessionId,
					resumedProviderSawPriorToolResult: resumedProviderInput.includes("desktop tool fixture content"),
					resumedProviderSawPriorAssistant: resumedProviderInput.includes("The Desktop file was read."),
				};
			} finally {
				await server.dispose();
			}
		}

		expect(observations.runtime).toMatchObject({
			initial: {
				lifecycle: ["created", "agent_start", "turn_start", "turn_end", "turn_start", "turn_end", "agent_end"],
				finalAssistantText: "The Desktop file was read.",
				tools: [{ name: "read", isError: false }],
				messageRoles: ["user", "assistant", "toolResult", "assistant"],
			},
			resumed: {
				lifecycle: ["created", "agent_start", "turn_start", "turn_end", "agent_end"],
				finalAssistantText: "The Desktop session resumed.",
				tools: [],
				messageRoles: ["user", "assistant", "toolResult", "assistant", "user", "assistant"],
			},
			historyRestoredBeforePrompt: true,
			sessionIdentityRestored: true,
			resumedProviderSawPriorToolResult: true,
			resumedProviderSawPriorAssistant: true,
		});
		const activeToolObservations = observations.runtime.initial.events.filter(
			({ type }) => type === "active_tools_update",
		);
		expect(activeToolObservations[0]?.source).toBe("runtime-core");
		expect(activeToolObservations[0]?.detail).toContain("read");
		const stableLifecycleEvents = observations.runtime.initial.events.filter(
			(event) => event.type !== "active_tools_update" || event.source === "runtime-core",
		);
		expect(stableLifecycleEvents.map(({ type }) => type)).toEqual([
			"session.lifecycle",
			"active_tools_update",
			"session.extension",
			"session.extension",
			"conversation.turn.started",
			"session.context.state",
			"session.extension",
			"conversation.message.appended",
			"session.context.state",
			"session.lifecycle",
			"session.lifecycle",
			"model.request.started",
			"session.context.state",
			"start",
			"toolcall_start",
			"toolcall_delta",
			"toolcall_end",
			"done",
			"session.extension",
			"session.context.state",
			"conversation.message.appended",
			"session.context.state",
			"usage.update",
			"tool.start",
			"tool.end",
			"session.extension",
			"conversation.message.appended",
			"session.context.state",
			"model.request.started",
			"session.context.state",
			"session.lifecycle",
			"session.lifecycle",
			"start",
			"text_start",
			"text_delta",
			"text_end",
			"done",
			"session.extension",
			"session.context.state",
			"conversation.message.appended",
			"session.context.state",
			"usage.update",
			"session.lifecycle",
			"session.lifecycle",
			"session.extension",
			"conversation.turn.completed",
		]);
	}, 30_000);

	it("preserves history mutations, forks and resumed Provider context", async () => {
		const observations: Partial<Record<"runtime", RuntimeHistoryMutationObservation>> = {};

		for (const backend of ["runtime"] as const) {
			const cwd = await temporaryDirectory(`desktop-${backend}-history-workspace-`);
			const sessionDir = await temporaryDirectory(`desktop-${backend}-history-sessions-`);
			const agentStateDir = await temporaryDirectory(`desktop-${backend}-history-agent-`);
			const responses = [
				"assistant-one",
				"assistant-original",
				"assistant-edited",
				"assistant-replacement",
				"assistant-parent-resumed",
				"assistant-child-resumed",
			];
			const server = await startOpenAiResponsesTestServer((_request, index) =>
				index === responses.length
					? { kind: "hold" }
					: { kind: "events", events: textResponseEvents(responses[index] ?? `unexpected-${index}`) },
			);
			const model = { ...MODEL, baseUrl: server.baseUrl };
			const fixture = createRuntimeFixture(backend, agentStateDir, model);
			fixtures.push(fixture);

			try {
				const created = await fixture.runtime.createSession({
					cwd,
					sessionDir,
					model,
					agent: codingAgentSelection("conversation", false),
					executionMode: "full-access",
				});
				const parentPath = fixture.runtime.getSessionPath(created.sessionId);
				if (!parentPath) throw new Error(`${backend} did not persist the history session`);

				await fixture.runtime.prompt(created.sessionId, { text: "first-user" });
				const firstAssistantId = requireMessageEntryId(
					fixture.runtime,
					created.sessionId,
					"assistant",
					"assistant-one",
				);
				await fixture.runtime.prompt(created.sessionId, { text: "original-user" });
				const originalUserId = requireMessageEntryId(fixture.runtime, created.sessionId, "user", "original-user");
				const navigation = await captureSessionEvents(fixture.runtime, created.sessionId, () =>
					fixture.runtime.navigateForEdit(created.sessionId, originalUserId),
				);
				expect(navigation.result).toEqual({ text: "original-user", cancelled: false });
				expect(observeHistory(fixture.runtime.getFullHistory(created.sessionId))).toEqual([
					historyMessage("user", "first-user", null),
					historyMessage("assistant", "assistant-one", 0),
				]);

				await fixture.runtime.prompt(created.sessionId, { text: "edited-user" });
				expect(observeHistory(fixture.runtime.getFullHistory(created.sessionId))).toEqual([
					historyMessage("user", "first-user", null),
					historyMessage("assistant", "assistant-one", 0),
					historyMessage("user", "edited-user", 1),
					historyMessage("assistant", "assistant-edited", 2),
				]);

				const switched = await captureSessionEvents(fixture.runtime, created.sessionId, () =>
					fixture.runtime.switchBranch(created.sessionId, originalUserId),
				);
				expect(switched.result.leafId).toBeTruthy();
				expect(observeHistory(fixture.runtime.getFullHistory(created.sessionId))).toEqual([
					historyMessage("user", "first-user", null),
					historyMessage("assistant", "assistant-one", 0),
					historyMessage("user", "original-user", 1),
					historyMessage("assistant", "assistant-original", 2),
				]);

				const deleted = await captureSessionEvents(fixture.runtime, created.sessionId, () =>
					fixture.runtime.deleteMessage(created.sessionId, firstAssistantId),
				);
				expect(deleted.result.leafId).toBeTruthy();
				expect(observeHistory(fixture.runtime.getFullHistory(created.sessionId))).toEqual([
					historyMessage("user", "first-user", null),
					historyMessage("user", "original-user", 0),
					historyMessage("assistant", "assistant-original", 1),
				]);

				const replaced = await captureSessionEvents(fixture.runtime, created.sessionId, () =>
					fixture.runtime.replaceLastUserMessage(created.sessionId, originalUserId),
				);
				expect(replaced.result.leafId).toBeTruthy();
				expect(observeHistory(fixture.runtime.getFullHistory(created.sessionId))).toEqual([
					historyMessage("user", "first-user", null),
				]);

				await fixture.runtime.prompt(created.sessionId, { text: "replacement-user" });
				const replacementUserId = requireMessageEntryId(
					fixture.runtime,
					created.sessionId,
					"user",
					"replacement-user",
				);
				const parentBeforeFork = await readFile(parentPath);
				const forked = await captureSessionEvents(fixture.runtime, created.sessionId, () =>
					fixture.runtime.forkSession(created.sessionId, replacementUserId),
				);
				expect(forked.result.text).toBe("replacement-user");
				expect(await readFile(parentPath)).toEqual(parentBeforeFork);

				const parentBeforeRestart = observeHistory(fixture.runtime.getFullHistory(created.sessionId));
				await fixture.dispose();
				const restartedFixture = createRuntimeFixture(backend, agentStateDir, model);
				fixtures.push(restartedFixture);
				const resumedParent = await restartedFixture.runtime.createSession({
					cwd,
					sessionDir,
					sessionPath: parentPath,
					model,
					agent: codingAgentSelection("conversation", false),
					executionMode: "full-access",
				});
				const resumedChild = await restartedFixture.runtime.createSession({
					cwd,
					sessionDir,
					sessionPath: forked.result.path,
					model,
					agent: codingAgentSelection("conversation", false),
					executionMode: "full-access",
				});
				const parentRestored = observeHistory(restartedFixture.runtime.getFullHistory(resumedParent.sessionId));
				const childRestored = observeHistory(restartedFixture.runtime.getFullHistory(resumedChild.sessionId));

				await restartedFixture.runtime.prompt(resumedParent.sessionId, { text: "parent-after-restart" });
				await restartedFixture.runtime.prompt(resumedChild.sessionId, { text: "child-after-restart" });
				expect(server.requests).toHaveLength(6);
				const parentProviderInput = server.requests[4]?.rawBody ?? "";
				const childProviderInput = server.requests[5]?.rawBody ?? "";
				const lastParentUserId = requireMessageEntryId(
					restartedFixture.runtime,
					resumedParent.sessionId,
					"user",
					"parent-after-restart",
				);
				const busyPrompt = restartedFixture.runtime.prompt(resumedParent.sessionId, { text: "busy-user" });
				await waitForProviderRequestCount(server.requests, 7);
				await delay(25);
				const busyHistory = observeHistory(restartedFixture.runtime.getFullHistory(resumedParent.sessionId));
				const busyErrors = await Promise.all([
					captureErrorMessage(() =>
						restartedFixture.runtime.navigateForEdit(resumedParent.sessionId, replacementUserId),
					),
					captureErrorMessage(() =>
						restartedFixture.runtime.switchBranch(resumedParent.sessionId, replacementUserId),
					),
					captureErrorMessage(() =>
						restartedFixture.runtime.deleteMessage(resumedParent.sessionId, replacementUserId),
					),
					captureErrorMessage(() =>
						restartedFixture.runtime.replaceLastUserMessage(resumedParent.sessionId, lastParentUserId),
					),
					captureErrorMessage(() =>
						restartedFixture.runtime.forkSession(resumedParent.sessionId, replacementUserId),
					),
				]);
				const busyHistoryUnchanged =
					JSON.stringify(observeHistory(restartedFixture.runtime.getFullHistory(resumedParent.sessionId))) ===
					JSON.stringify(busyHistory);
				const heldRequestClosed = server.waitForHeldRequestClosed();
				await restartedFixture.runtime.abort(resumedParent.sessionId);
				await Promise.all([busyPrompt.catch(() => undefined), heldRequestClosed]);

				observations[backend] = {
					mutationEvents: [navigation, switched, deleted, replaced, forked].flatMap(({ events }) => events),
					parentRestored: JSON.stringify(parentRestored) === JSON.stringify(parentBeforeRestart),
					childRestored,
					parentProviderSawReplacement: parentProviderInput.includes("replacement-user"),
					parentProviderExcludedRemovedBranches:
						!parentProviderInput.includes("original-user") && !parentProviderInput.includes("edited-user"),
					childProviderSawForkBase: childProviderInput.includes("first-user"),
					childProviderSawForkedTurn:
						childProviderInput.includes("replacement-user") &&
						childProviderInput.includes("assistant-replacement"),
					busyErrors,
					busyHistoryUnchanged,
				};
			} finally {
				await server.dispose();
			}
		}

		expect(observations.runtime).toEqual({
			mutationEvents: [
				"session.extension",
				"session.extension",
				"session.extension",
				"session.extension",
				"session.context.state",
			],
			parentRestored: true,
			childRestored: [
				historyMessage("user", "first-user", null),
				historyMessage("user", "replacement-user", 0),
				historyMessage("assistant", "assistant-replacement", 1),
			],
			parentProviderSawReplacement: true,
			parentProviderExcludedRemovedBranches: true,
			childProviderSawForkBase: true,
			childProviderSawForkedTurn: true,
			busyErrors: [
				"Cannot edit message while the session is streaming",
				"Cannot switch branch while the session is streaming",
				"Cannot delete a message while the session is streaming",
				"Cannot replace a message while the session is streaming",
				"Cannot fork while the session is streaming",
			],
			busyHistoryUnchanged: true,
		});
	}, 60_000);

	for (const backend of ["runtime"] as const) {
		it(`${backend} keeps interactive, automation and batch ownership isolated in one RuntimeHost`, async () => {
			const agentStateDir = await temporaryDirectory(`desktop-${backend}-consumers-agent-`);
			const fixture = createRuntimeFixture(backend, agentStateDir);
			fixtures.push(fixture);
			const scenarios = ["conversation", "automation", "batch"] as const;
			const sessions: Array<{ readonly sessionId: string }> = [];

			for (const scenario of scenarios) {
				const cwd = await temporaryDirectory(`desktop-${backend}-${scenario}-workspace-`);
				const sessionDir = await temporaryDirectory(`desktop-${backend}-${scenario}-sessions-`);
				sessions.push(
					await fixture.runtime.createSession({
						cwd,
						sessionDir,
						model: MODEL,
						agent: codingAgentSelection(scenario, scenario === "conversation"),
						executionMode: "full-access",
					}),
				);
			}

			expect(new Set(sessions.map(({ sessionId }) => sessionId)).size).toBe(3);
			expect(new Set(sessions.map(({ sessionId }) => fixture.runtime.getSessionPath(sessionId))).size).toBe(3);
			expect(
				sessions.map(
					({ sessionId }) =>
						fixture.runtime.invokeSessionExtensionSync(
							sessionId,
							CODING_AGENT_SESSION_PROFILE_STATE_READ,
							undefined,
						).scenario,
				),
			).toEqual(scenarios);

			await fixture.runtime.disposeSession(sessions[1]!.sessionId);
			expect(
				fixture.runtime.invokeSessionExtensionSync(
					sessions[0]!.sessionId,
					CODING_AGENT_SESSION_PROFILE_STATE_READ,
					undefined,
				).scenario,
			).toBe("conversation");
			expect(
				fixture.runtime.invokeSessionExtensionSync(
					sessions[2]!.sessionId,
					CODING_AGENT_SESSION_PROFILE_STATE_READ,
					undefined,
				).scenario,
			).toBe("batch");
		}, 30_000);
	}

	function createRuntimeFixture(
		_backend: "runtime",
		agentStateDir: string,
		model: Model<Api> = MODEL,
	): RuntimeFixture {
		const pool = new DesktopRuntimeBackendPool({
			compositionDefaults: {
				modelRegistry: modelRegistry(model),
				initialModel: model,
				initialThinkingLevel: "off",
				createPromptRuntimeSources: (context) =>
					createDesktopPromptRuntimeSources({ ...context, agentDir: agentStateDir }),
			},
		});
		const runtime = createDesktopRuntimeHost({
			decoratePromptRequest: async (_id, request) => request,
			sessionBackend: pool,
			getDefaultExecutionMode: () => "full-access",
		});
		return {
			runtime,
			dispose: async () => {
				try {
					await runtime.disposeAllSessions();
				} finally {
					await pool.dispose();
				}
			},
		};
	}

	async function temporaryDirectory(prefix: string): Promise<string> {
		const directory = await mkdtemp(join(tmpdir(), prefix));
		directories.push(directory);
		// Stop ancestor resource discovery at the fixture boundary, including on Windows under the user profile.
		await writeFile(join(directory, ".git"), "");
		return directory;
	}
});

interface RuntimeTurnObservation {
	readonly lifecycle: string[];
	readonly finalAssistantText: string;
	readonly tools: Array<{ readonly name: string; readonly isError: boolean }>;
	readonly messageRoles: string[];
	readonly events: RuntimeEventObservation[];
}

interface RuntimeEventObservation {
	readonly type: SessionEvent["type"];
	readonly source: SessionEvent["source"];
	readonly detail?: unknown;
}

interface RuntimeLifecycleObservation {
	readonly initial: RuntimeTurnObservation;
	readonly resumed: RuntimeTurnObservation;
	readonly historyRestoredBeforePrompt: boolean;
	readonly sessionIdentityRestored: boolean;
	readonly resumedProviderSawPriorToolResult: boolean;
	readonly resumedProviderSawPriorAssistant: boolean;
}

interface RuntimeHistoryMutationObservation {
	readonly mutationEvents: SessionEvent["type"][];
	readonly parentRestored: boolean;
	readonly childRestored: NormalizedHistoryMessage[];
	readonly parentProviderSawReplacement: boolean;
	readonly parentProviderExcludedRemovedBranches: boolean;
	readonly childProviderSawForkBase: boolean;
	readonly childProviderSawForkedTurn: boolean;
	readonly busyErrors: string[];
	readonly busyHistoryUnchanged: boolean;
}

interface NormalizedHistoryMessage {
	readonly role: Message["role"];
	readonly text: string;
	readonly parentIndex: number | null;
}

function emptyLifecycleObservation(): RuntimeLifecycleObservation {
	const emptyTurn = (): RuntimeTurnObservation => ({
		lifecycle: [],
		finalAssistantText: "",
		tools: [],
		messageRoles: [],
		events: [],
	});
	return {
		initial: emptyTurn(),
		resumed: emptyTurn(),
		historyRestoredBeforePrompt: false,
		sessionIdentityRestored: false,
		resumedProviderSawPriorToolResult: false,
		resumedProviderSawPriorAssistant: false,
	};
}

function observeTurn(
	events: readonly SessionEvent[],
	messages: readonly Message[],
	cwd: string,
): RuntimeTurnObservation {
	return {
		lifecycle: events.flatMap((event) => (event.type === "session.lifecycle" ? [event.phase] : [])),
		finalAssistantText: observeMessages(messages).finalAssistantText,
		tools: events.flatMap((event) =>
			event.type === "tool.end" ? [{ name: event.toolName, isError: event.isError }] : [],
		),
		messageRoles: messages.map(({ role }) => role),
		events: events.map((event) => observeEvent(event, cwd)),
	};
}

function observeEvent(event: SessionEvent, cwd: string): RuntimeEventObservation {
	const base = { type: event.type, source: event.source };
	switch (event.type) {
		case "session.lifecycle":
			return { ...base, detail: event.phase };
		case "active_tools_update":
			return { ...base, detail: event.activeToolNames };
		case "tool.start":
			return { ...base, detail: { toolName: event.toolName, args: normalizeEventValue(event.args, cwd) } };
		case "tool.end":
			return {
				...base,
				detail: {
					toolName: event.toolName,
					isError: event.isError,
					result: normalizeEventValue(event.result, cwd),
				},
			};
		case "usage.update":
			return {
				...base,
				detail: {
					input: event.input,
					output: event.output,
					cacheRead: event.cacheRead,
					cacheWrite: event.cacheWrite,
					contextPercent: event.contextPercent,
					contextWindow: event.contextWindow,
				},
			};
		default:
			return base;
	}
}

function normalizeEventValue(value: unknown, cwd: string): unknown {
	if (typeof value === "string") return value.replaceAll(cwd, "<workspace>");
	if (Array.isArray(value)) return value.map((entry) => normalizeEventValue(entry, cwd));
	if (typeof value !== "object" || value === null) return value;
	return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeEventValue(entry, cwd)]));
}

function observeMessages(messages: readonly Message[]): {
	readonly finalAssistantText: string;
	readonly roles: string[];
} {
	const assistant = [...messages].reverse().find(({ role }) => role === "assistant");
	const finalAssistantText =
		assistant?.role === "assistant"
			? assistant.content.flatMap((content) => (content.type === "text" ? [content.text] : [])).join("\n")
			: "";
	return { finalAssistantText, roles: messages.map(({ role }) => role) };
}

function observeHistory(history: readonly HistoryEntry[]): NormalizedHistoryMessage[] {
	const messages = history.filter(
		(entry): entry is Extract<HistoryEntry, { type: "message" }> => entry.type === "message",
	);
	const indexById = new Map(
		messages.flatMap((entry, index) => (entry.entryId ? [[entry.entryId, index] as const] : [])),
	);
	return messages.map((entry, index) => ({
		role: entry.message.role,
		text: messageText(entry.message),
		parentIndex: entry.parentId ? (indexById.get(entry.parentId) ?? (index > 0 ? index - 1 : null)) : null,
	}));
}

function historyMessage(role: Message["role"], text: string, parentIndex: number | null): NormalizedHistoryMessage {
	return { role, text, parentIndex };
}

function requireMessageEntryId(runtime: RuntimeHost, sessionId: string, role: Message["role"], text: string): string {
	const entry = runtime
		.getFullHistory(sessionId)
		.find(
			(candidate): candidate is Extract<HistoryEntry, { type: "message" }> =>
				candidate.type === "message" && candidate.message.role === role && messageText(candidate.message) === text,
		);
	if (!entry?.entryId) throw new Error(`Expected ${role} history entry: ${text}`);
	return entry.entryId;
}

async function captureSessionEvents<T>(
	runtime: RuntimeHost,
	sessionId: string,
	operation: () => Promise<T>,
): Promise<{ readonly result: T; readonly events: SessionEvent["type"][] }> {
	const events: SessionEvent["type"][] = [];
	const unsubscribe = runtime.subscribe(sessionId, (event) => events.push(event.type));
	events.length = 0;
	try {
		return { result: await operation(), events };
	} finally {
		unsubscribe();
	}
}

function messageText(message: Message): string {
	if (typeof message.content === "string") return message.content;
	return message.content.flatMap((content) => (content.type === "text" ? [content.text] : [])).join("");
}

async function captureErrorMessage(operation: () => Promise<unknown>): Promise<string> {
	try {
		await operation();
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
	throw new Error("Expected the history mutation to be rejected");
}

async function waitForProviderRequestCount(requests: readonly unknown[], expected: number): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt += 1) {
		if (requests.length >= expected) return;
		await delay(10);
	}
	throw new Error(`Timed out waiting for ${expected} Provider requests; received ${requests.length}`);
}

function delay(milliseconds: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function modelRegistry(model: Model<Api> = MODEL): CodingAgentRuntimeModelSource {
	return {
		refresh() {},
		getAvailable: () => [model],
		find: (provider, modelId) => (provider === model.provider && modelId === model.id ? model : undefined),
		getApiKey: async () => "test-key",
		setServerToken() {},
		loadRemoteModels: async () => undefined,
	};
}

const MODEL: Model<Api> = {
	id: "desktop-runtime-contract-model",
	name: "Desktop Runtime Contract Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 8_000,
	maxTokens: 1_000,
};
