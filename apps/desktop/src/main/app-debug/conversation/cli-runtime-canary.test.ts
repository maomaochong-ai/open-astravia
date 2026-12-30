import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ActionRpcRuntime } from "@astravia/action-rpc";
import { ACTION_RPC_ENDPOINT_FILE_ENV } from "@astravia/action-rpc";
import type { Api, Model } from "@astravia/ai";
import { codingAgentSessionShardPath } from "@astravia/coding-agent/bootstrap";
import { ENV_AGENT_DIR } from "@astravia/coding-agent/config";
import type { CodingAgentRuntimeModelSource } from "@astravia/coding-agent/host-services";
import { CatalogRoutedRuntimeSessionAccessResolver, RuntimeHost, type SessionEvent } from "@astravia/runtime-core";
import { DesktopRuntimeBackendPool, DesktopRuntimeSessionCatalog } from "@astravia/runtime-desktop";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
	type OpenAiResponsesTestServer,
	startOpenAiResponsesTestServer,
	textResponseEvents,
} from "../../../../../cli-host/test/support/openai-responses-test-server.js";
import { createDesktopPromptRuntimeSources } from "../../agent-runtime/resource-runtime.js";
import { DesktopConversationService } from "../../conversations/desktop-conversation-service.js";
import { type DesktopLocalRpcServerHandle, startDesktopLocalRpcServer } from "../../local-rpc/server.js";
import { AppDebugCatalog } from "../catalog.js";
import { createDebugRpcRuntime } from "../rpc.js";
import { AppDebugRuntime } from "../runtime.js";
import { createConversationDebugDefinitions } from "./definitions.js";

vi.mock("../../logger.js", () => ({
	getAppLogger: () => ({
		debug: () => undefined,
		error: () => undefined,
		info: () => undefined,
		warn: () => undefined,
	}),
}));

vi.mock("../../app-monitor/app-monitor-service.js", () => ({
	monitorRuntimeSession: () => undefined,
}));

vi.mock("../../ipc/fs.js", () => ({
	allowProjectRoot: () => undefined,
	DEFAULT_CONVERSATION_CWD: "C:/astravia/conversation",
	DEFAULT_CONVERSATION_SESSION_DIR: "C:/astravia/conversation/.astravia/sessions",
	DEFAULT_IM_CONVERSATION_CWD: "C:/astravia/im",
	DEFAULT_IM_CONVERSATION_SESSION_DIR: "C:/astravia/im/.astravia/sessions",
	KB_PROCESSING_CWD: "C:/astravia/knowledge",
	KB_PROCESSING_SESSION_DIR: "C:/astravia/knowledge/.astravia/sessions",
	readDesktopConfig: async () => ({
		defaultAgentMode: "work",
		defaultExecutionMode: "full-access",
		experimental: { agentSkills: false },
	}),
}));

vi.mock("../../plugins/plugin-catalog.js", () => ({
	pluginAgentContributionService: {
		buildRuntimeConfig: () => undefined,
	},
}));

vi.mock("../../agent-swarm/swarm-session-service-instance.js", () => ({
	swarmSessionService: {
		findByCoordinator: () => undefined,
		toolRegistrations: () => [],
	},
}));

vi.mock("../../runtime.js", () => ({
	getSharedRuntime: () => {
		throw new Error("Unexpected shared runtime access in CLI canary");
	},
}));

vi.mock("../../sandbox/capability.js", () => ({
	assertSandboxAvailableForMode: async () => undefined,
}));

const debugCliPath = fileURLToPath(new URL("../../../../../cli-host/src/debug-cli.ts", import.meta.url));
const repositoryRoot = fileURLToPath(new URL("../../../../../..", import.meta.url));
const firstPrompt = "Reply with exactly DESKTOP_CLI_CANARY_FIRST.";
const secondPrompt = "Reply with exactly DESKTOP_CLI_CANARY_SECOND.";
const automaticCompactionPrompt = `Reply with exactly DESKTOP_CLI_CANARY_AUTO. ${"automatic compaction payload ".repeat(350)}`;
const automaticCompactionContinuation = `Reply with exactly DESKTOP_CLI_CANARY_AUTO_AFTER_COMPACTION. ${"continued compaction payload ".repeat(350)}`;
const compactionSummary = `## Primary Goal
Verify the Desktop CLI can create and continue a persistent conversation.

## Current State
The first and second canary prompts completed successfully. Preserve both results for the retained conversation tail.`;
const INTEGRATION_TEST_TIMEOUT_MS = 30_000;

const completedOperationSchema = z
	.object({
		operationId: z.string().uuid(),
		sessionId: z.string().min(1),
		sessionPath: z.string().min(1),
		cwd: z.string().min(1),
		status: z.literal("completed"),
		stopReason: z.string().min(1),
		assistantText: z.string(),
		messageCount: z.number().int().nonnegative(),
	})
	.strict();

const completedCliResponseSchema = z
	.object({
		ok: z.literal(true),
		result: completedOperationSchema,
	})
	.strict();

const sessionSummarySchema = z
	.object({
		id: z.string().min(1),
		sessionPath: z.string().min(1),
		cwd: z.string().min(1),
	})
	.passthrough();

const listCliResponseSchema = z
	.object({
		ok: z.literal(true),
		result: z.array(sessionSummarySchema),
	})
	.strict();

const compactCliResponseSchema = z
	.object({
		ok: z.literal(true),
		result: z
			.object({
				status: z.literal("compacted"),
				sessionId: z.string().min(1),
				sessionPath: z.string().min(1),
				cwd: z.string().min(1),
				tokensBefore: z.number().int().nonnegative(),
				firstKeptEntryId: z.string().min(1),
				summaryChars: z.number().int().positive(),
			})
			.strict(),
	})
	.strict();

interface CliResult {
	readonly code: number;
	readonly stdout: string;
	readonly stderr: string;
}

describe("Astravia CLI Desktop Runtime canary", { timeout: INTEGRATION_TEST_TIMEOUT_MS }, () => {
	const directories: string[] = [];
	const originalAgentDir = process.env[ENV_AGENT_DIR];
	let provider: OpenAiResponsesTestServer | undefined;
	let runtime: RuntimeHost | undefined;
	let pool: DesktopRuntimeBackendPool | undefined;
	let rpcServer: DesktopLocalRpcServerHandle | undefined;

	afterEach(async () => {
		await rpcServer?.close();
		rpcServer = undefined;
		await runtime?.disposeAllSessions();
		runtime = undefined;
		await pool?.dispose();
		pool = undefined;
		await provider?.dispose();
		provider = undefined;
		for (const directory of directories.splice(0).reverse()) {
			await rm(directory, { recursive: true, force: true });
		}
		if (originalAgentDir === undefined) delete process.env[ENV_AGENT_DIR];
		else process.env[ENV_AGENT_DIR] = originalAgentDir;
	}, INTEGRATION_TEST_TIMEOUT_MS);

	it("creates, continues, manually and automatically compacts, and lists persistent conversations", async () => {
		const root = await temporaryDirectory("astravia-desktop-cli-canary-");
		const workspace = join(root, "workspace");
		const agentDir = join(root, "agent");
		const endpointFilePath = join(root, "action-server.json");
		await mkdir(workspace);
		await mkdir(agentDir);
		process.env[ENV_AGENT_DIR] = agentDir;

		provider = await startOpenAiResponsesTestServer(({ body }) => {
			const input = JSON.stringify(body.input);
			if (input.includes("UNTRUSTED_SUMMARY_INPUT_JSON")) {
				return {
					kind: "events",
					events: textResponseEvents(`<analysis>canary</analysis><summary>${compactionSummary}</summary>`),
				};
			}
			if (input.includes("DESKTOP_CLI_CANARY_SECOND")) {
				return { kind: "events", events: textResponseEvents("DESKTOP_CLI_CANARY_SECOND") };
			}
			if (input.includes("DESKTOP_CLI_CANARY_AUTO_AFTER_COMPACTION")) {
				return { kind: "events", events: textResponseEvents("DESKTOP_CLI_CANARY_AUTO_AFTER_COMPACTION") };
			}
			if (input.includes("DESKTOP_CLI_CANARY_AUTO")) {
				return { kind: "events", events: textResponseEvents("DESKTOP_CLI_CANARY_AUTO") };
			}
			if (input.includes("DESKTOP_CLI_CANARY_FIRST")) {
				return { kind: "events", events: textResponseEvents("DESKTOP_CLI_CANARY_FIRST") };
			}
			return { kind: "events", events: textResponseEvents("Desktop CLI Canary") };
		});

		const model: Model<Api> = {
			...canaryModel,
			baseUrl: provider.baseUrl,
			contextWindow: 2_000,
			maxTokens: 500,
		};
		pool = new DesktopRuntimeBackendPool({
			compositionDefaults: {
				modelRegistry: modelRegistry(model),
				initialModel: model,
				initialThinkingLevel: "off",
				createPromptRuntimeSources: createDesktopPromptRuntimeSources,
				resolveCompactionSettings: () => ({
					enabled: true,
					reserveTokens: 400,
					minFreePercent: 20,
					keepRecentTokens: 1,
				}),
			},
		});
		const sessionCatalog = new DesktopRuntimeSessionCatalog({
			resolveRoots: () => [
				{ cwd: workspace, sessionDir: codingAgentSessionShardPath(workspace) },
				{ cwd: workspace, sessionDir: join(workspace, ".astravia", "sessions") },
			],
		});
		const observedCompactions: Array<
			Extract<SessionEvent, { readonly type: "compaction.start" | "compaction.end" }>
		> = [];
		runtime = new RuntimeHost({
			sessionBackend: pool,
			sessionCatalog,
			sessionAccessResolver: new CatalogRoutedRuntimeSessionAccessResolver([
				{
					catalog: sessionCatalog,
					access: {
						readHistory: true,
						resume: true,
						rename: true,
						delete: true,
					},
				},
			]),
			getDefaultExecutionMode: () => "full-access",
			sessionCompactionObserver: (event) => observedCompactions.push(event),
		});

		const catalog = new AppDebugCatalog();
		const service = new DesktopConversationService(runtime);
		for (const definition of createConversationDebugDefinitions(service)) catalog.register(definition);
		rpcServer = await startDesktopLocalRpcServer(
			{
				actions: emptyActionRuntime,
				debug: createDebugRpcRuntime(new AppDebugRuntime(catalog)),
			},
			{ endpointFilePath },
		);
		expect(existsSync(endpointFilePath)).toBe(true);

		const createResponse = completedCliResponseSchema.parse(
			await runAstraviaDebug(endpointFilePath, "conversation.create", {
				cwd: workspace,
				prompt: firstPrompt,
				executionMode: "full-access",
				modelKey: `${model.provider}/${model.id}`,
				timeoutMs: 30_000,
			}),
		);
		expect(createResponse.result).toMatchObject({
			cwd: workspace,
			assistantText: "DESKTOP_CLI_CANARY_FIRST",
			messageCount: 2,
		});
		expect(existsSync(createResponse.result.sessionPath)).toBe(true);

		const continueResponse = completedCliResponseSchema.parse(
			await runAstraviaDebug(endpointFilePath, "conversation.continue", {
				sessionPath: createResponse.result.sessionPath,
				prompt: secondPrompt,
				executionMode: "full-access",
				modelKey: `${model.provider}/${model.id}`,
				timeoutMs: 30_000,
			}),
		);
		expect(continueResponse.result).toMatchObject({
			sessionPath: createResponse.result.sessionPath,
			cwd: workspace,
			assistantText: "DESKTOP_CLI_CANARY_SECOND",
			messageCount: 4,
		});

		const compactResponse = compactCliResponseSchema.parse(
			await runAstraviaDebug(endpointFilePath, "conversation.compact", {
				sessionPath: createResponse.result.sessionPath,
				executionMode: "full-access",
				customInstructions: "Preserve canary decisions",
			}),
		);
		expect(compactResponse.result).toMatchObject({
			status: "compacted",
			sessionId: createResponse.result.sessionId,
			sessionPath: createResponse.result.sessionPath,
			cwd: workspace,
		});
		const persistedCompaction = await readPersistedCompaction(createResponse.result.sessionPath, "manual");
		expect(persistedCompaction).toMatchObject({
			reason: "manual",
			firstKeptEntryId: compactResponse.result.firstKeptEntryId,
			tokensBefore: compactResponse.result.tokensBefore,
			hasTurnId: false,
		});
		expect(persistedCompaction.summary).toContain(compactionSummary);
		expect(compactResponse.result.summaryChars).toBe(persistedCompaction.summary.length);

		const automaticResponse = completedCliResponseSchema.parse(
			await runAstraviaDebug(endpointFilePath, "conversation.create", {
				cwd: workspace,
				prompt: automaticCompactionPrompt,
				executionMode: "full-access",
				modelKey: `${model.provider}/${model.id}`,
				timeoutMs: 30_000,
			}),
		);
		expect(automaticResponse.result).toMatchObject({
			cwd: workspace,
			assistantText: "DESKTOP_CLI_CANARY_AUTO",
		});
		const initialAutomaticEnd = observedCompactions.find(
			(event) => event.sessionId === automaticResponse.result.sessionId && event.type === "compaction.end",
		);
		expect(initialAutomaticEnd).toMatchObject({
			type: "compaction.end",
			success: false,
			reason: "threshold",
			// 压缩策略改为上报机器码、由 UI 按语言翻译，断言跟随源码契约。
			errorMessage: "compaction.skipped.noEligiblePrefix",
		});

		const automaticContinuationResponse = completedCliResponseSchema.parse(
			await runAstraviaDebug(endpointFilePath, "conversation.continue", {
				sessionPath: automaticResponse.result.sessionPath,
				prompt: automaticCompactionContinuation,
				executionMode: "full-access",
				modelKey: `${model.provider}/${model.id}`,
				timeoutMs: 30_000,
			}),
		);
		expect(automaticContinuationResponse.result).toMatchObject({
			sessionId: automaticResponse.result.sessionId,
			assistantText: "DESKTOP_CLI_CANARY_AUTO_AFTER_COMPACTION",
		});
		const automaticSessionEvents = observedCompactions.filter(
			(event) => event.sessionId === automaticResponse.result.sessionId,
		);
		const automaticStart = automaticSessionEvents.filter((event) => event.type === "compaction.start").at(-1);
		const automaticEnd = automaticSessionEvents.find((event) => event.type === "compaction.end" && event.success);
		if (!automaticEnd) {
			throw new Error(`Automatic compaction did not succeed: ${JSON.stringify(automaticSessionEvents)}`);
		}
		expect(automaticStart).toMatchObject({
			type: "compaction.start",
			reason: "threshold",
			contextWindow: 2_000,
			thresholdTokens: 1_600,
		});
		if (automaticStart?.type !== "compaction.start") throw new Error("Automatic compaction did not start");
		expect(automaticStart.contextTokens).toBeGreaterThan(automaticStart.thresholdTokens ?? Number.MAX_SAFE_INTEGER);
		expect(automaticEnd).toMatchObject({
			type: "compaction.end",
			success: true,
			reason: "threshold",
		});
		const persistedAutomaticCompaction = await readPersistedCompaction(
			automaticResponse.result.sessionPath,
			"threshold",
		);
		expect(persistedAutomaticCompaction).toMatchObject({ reason: "threshold", hasTurnId: true });
		expect(persistedAutomaticCompaction.summary).toContain(compactionSummary);

		const listResponse = listCliResponseSchema.parse(
			await runAstraviaDebug(endpointFilePath, "conversation.list", { cwd: workspace, limit: 20 }),
		);
		expect(listResponse.result).toContainEqual(
			expect.objectContaining({
				sessionPath: createResponse.result.sessionPath,
				cwd: workspace,
			}),
		);
		expect(provider.requests.some(({ rawBody }) => rawBody.includes("DESKTOP_CLI_CANARY_FIRST"))).toBe(true);
		expect(provider.requests.some(({ rawBody }) => rawBody.includes("DESKTOP_CLI_CANARY_SECOND"))).toBe(true);
		expect(
			provider.requests.some(
				({ rawBody }) =>
					rawBody.includes("UNTRUSTED_SUMMARY_INPUT_JSON") && rawBody.includes("Preserve canary decisions"),
			),
		).toBe(true);

		await runtime.disposeAllSessions();
		expect(() => runtime?.getState(createResponse.result.sessionId)).toThrow("Session not found");
		runtime = undefined;
		await pool.dispose();
		expect(pool.readScopeCount()).toBe(0);
		pool = undefined;
		await rpcServer.close();
		rpcServer = undefined;
		expect(existsSync(endpointFilePath)).toBe(false);
	});

	async function temporaryDirectory(prefix: string): Promise<string> {
		const directory = await mkdtemp(join(tmpdir(), prefix));
		directories.push(directory);
		return directory;
	}
});

interface PersistedCompaction {
	readonly reason: string;
	readonly summary: string;
	readonly firstKeptEntryId: string;
	readonly tokensBefore: number;
	readonly hasTurnId: boolean;
}

async function readPersistedCompaction(
	sessionPath: string,
	expectedReason: "manual" | "threshold",
): Promise<PersistedCompaction> {
	const records: unknown[] = (await readFile(sessionPath, "utf8"))
		.trim()
		.split(/\r?\n/)
		.map((line) => JSON.parse(line));
	for (const record of records) {
		if (!isRecord(record) || !isRecord(record.event) || record.event.type !== "context.compacted") continue;
		const compaction = record.event.record;
		if (
			!isRecord(compaction) ||
			compaction.reason !== expectedReason ||
			typeof compaction.summary !== "string" ||
			typeof compaction.firstKeptEntryId !== "string" ||
			typeof compaction.tokensBefore !== "number"
		) {
			continue;
		}
		return {
			reason: expectedReason,
			summary: compaction.summary,
			firstKeptEntryId: compaction.firstKeptEntryId,
			tokensBefore: compaction.tokensBefore,
			hasTurnId: "turnId" in record.event,
		};
	}
	throw new Error(`${expectedReason} compaction record was not persisted: ${sessionPath}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function runAstraviaDebug(endpointFilePath: string, debugId: string, input: unknown): Promise<unknown> {
	const result = await runCli(["debug", "run", debugId, JSON.stringify(input)], {
		...process.env,
		[ACTION_RPC_ENDPOINT_FILE_ENV]: endpointFilePath,
	});
	if (result.code !== 0) {
		throw new Error(
			`Astravia CLI failed with code ${result.code}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
		);
	}
	return JSON.parse(result.stdout) as unknown;
}

async function runCli(args: readonly string[], env: NodeJS.ProcessEnv): Promise<CliResult> {
	return await new Promise<CliResult>((resolve, reject) => {
		const child = spawn("bun", [debugCliPath, ...args], {
			cwd: repositoryRoot,
			env,
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.on("data", (chunk: string) => {
			stderr += chunk;
		});
		child.once("error", reject);
		child.once("exit", (code, signal) => {
			if (signal) {
				reject(new Error(`Astravia CLI exited with signal ${signal}\nstderr:\n${stderr}`));
				return;
			}
			resolve({ code: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() });
		});
	});
}

function modelRegistry(model: Model<Api>): CodingAgentRuntimeModelSource {
	return {
		refresh() {},
		getAvailable: () => [model],
		find: (provider, modelId) => (provider === model.provider && modelId === model.id ? model : undefined),
		getApiKey: async () => "test-key",
		setServerToken() {},
		loadRemoteModels: async () => undefined,
	};
}

const emptyActionRuntime: ActionRpcRuntime = {
	search: () => [],
	describe: () => ({}),
	run: () => ({}),
};

const canaryModel: Model<Api> = {
	id: "desktop-cli-canary-model",
	name: "Desktop CLI Canary Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 8_000,
	maxTokens: 1_000,
};
