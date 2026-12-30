// 子代理并发压测：Swarm 实施计划阶段 0a。默认不跑，用 ASTRAVIA_PERF=1 打开。
// 用生产 Composition 跑真实的子代理、真实的工具执行和会话持久化，只把模型换成按节奏输出的模拟模型，
// 记录整个过程中事件循环延迟的分布。结果写到 ASTRAVIA_PERF_OUT（缺省打印）。
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { Session as InspectorSession } from "node:inspector/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import type { Api, Context, Model } from "@astravia/ai";
import { createPacedAssistantStream, type PacedAssistantTurn, type PacedStreamTiming } from "@astravia/ai/testing";
import type { HistoryEntry } from "@astravia/runtime-core";
import { RuntimeHost } from "@astravia/runtime-core";
import { diffHistory } from "@astravia/runtime-core/conversation";
import { FileConversationRuntimeSessionFileHistoryReader } from "@astravia/runtime-node/conversation";
import { describe, expect, it } from "vitest";
import type { CodingAgentRuntimeModelSource } from "../../src/adapters/runtime-core/model-runtime-adapter.js";
import { bindCodingAgentSdkSessionRuntime } from "../../src/host/sdk-session/runtime-binding.js";
import { CodingAgentSdkSessionAdapter } from "../../src/host/sdk-session/session-adapter.js";
import { CodingAgentSdkSessionCapabilityHost } from "../../src/host/sdk-session/session-capability-host.js";
import { createCodingAgentRuntimeComposition } from "../fixtures/conversation-persistence.js";

const ENABLED = process.env.ASTRAVIA_PERF === "1";
const COUNTS = (process.env.ASTRAVIA_PERF_COUNTS ?? "1,3,5,8").split(",").map(Number);
const CHILD_TURNS = Number(process.env.ASTRAVIA_PERF_TURNS ?? 6);
const REPEATS = Number(process.env.ASTRAVIA_PERF_REPEATS ?? 1);
/** 父会话已有的历史大小（字符）。general 子代理会带上整份父会话历史。 */
const PARENT_CHARS = Number(process.env.ASTRAVIA_PERF_PARENT_CHARS ?? 0);
/**
 * 模拟桌面端打开全部子代理记录：每 80ms 检查子会话文件，有变化就增量读取，只序列化变化的部分
 * （与 apps/desktop/src/main/conversations/session-history-viewer.ts 相同：首次整份，之后只发变化）。
 */
const VIEWERS = process.env.ASTRAVIA_PERF_VIEWERS === "1";
/** 设置后只在计时区间内录 CPU profile，写到这个目录。录 profile 的那轮数字不要拿来报告。 */
const PROFILE_DIR = process.env.ASTRAVIA_PERF_PROFILE_DIR;
/** monitorEventLoopDelay 记录的是两次采样之间的总间隔，含采样周期本身；报告时减掉它，只看「超出」的延迟。 */
const RESOLUTION_MS = 10;
const TIMING: PacedStreamTiming = {
	firstEventMs: Number(process.env.ASTRAVIA_PERF_FIRST_MS ?? 400),
	charsPerSecond: Number(process.env.ASTRAVIA_PERF_CPS ?? 300),
	chunkChars: Number(process.env.ASTRAVIA_PERF_CHUNK ?? 12),
};

const MODEL: Model<Api> = {
	id: "paced-model",
	name: "Paced Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 8_000,
};

const PROSE =
	"检查了调用方与类型定义，这一处改动会影响三个模块的导入路径，需要同步更新测试夹具与快照。The change touches the import graph, so fixtures and snapshots follow. ";

function prose(chars: number): string {
	return PROSE.repeat(Math.ceil(chars / PROSE.length)).slice(0, chars);
}

interface DelayStats {
	readonly p50: number;
	readonly p99: number;
	readonly max: number;
}

interface RunResult {
	readonly children: number;
	readonly round: number;
	readonly wallMs: number;
	/** 超出采样周期的事件循环延迟。 */
	readonly eventLoopDelayMs: DelayStats;
	readonly cpuMs: { readonly user: number; readonly system: number };
	readonly heapUsedMb: number;
	readonly viewerEmits: number;
	readonly viewerBytes: number;
	/** 首次整份推送之后，单次推送的最大字节数；不随记录长度增长。 */
	readonly viewerMaxUpdateBytes: number;
	readonly modelCalls: number;
	readonly childrenFinished: number;
	readonly toolErrors: number;
	readonly filesWritten: number;
}

describe.skipIf(!ENABLED)("subagent concurrency load", () => {
	const results: RunResult[] = [];
	let idle: DelayStats | undefined;

	it("measures the idle event loop as a noise floor", async () => {
		const histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
		histogram.enable();
		await new Promise((resolve) => setTimeout(resolve, 3_000));
		histogram.disable();
		idle = delayStats(histogram);
	});

	// 各规模交错执行（1,3,5,8,1,3,5,8…），让预热与漂移不偏向任何一档。
	for (let round = 1; round <= REPEATS; round++) {
		for (const count of COUNTS) {
			it(`round ${round}: runs ${count} paced subagents concurrently`, { timeout: 600_000 }, async () => {
				const result = await runLoad(count, round);
				results.push(result);
				expect(result.childrenFinished).toBe(count);
				expect(result.toolErrors).toBe(0);
				expect(result.filesWritten).toBe(count * writesPerChild());
			});
		}
	}

	it("reports", async () => {
		const report = JSON.stringify(
			{
				timing: TIMING,
				childTurns: CHILD_TURNS,
				parentChars: PARENT_CHARS,
				viewers: VIEWERS,
				resolutionMs: RESOLUTION_MS,
				node: process.version,
				idle,
				results,
			},
			null,
			2,
		);
		if (process.env.ASTRAVIA_PERF_OUT) await writeFile(process.env.ASTRAVIA_PERF_OUT, report);
		else console.log(report);
	});
});

function delayStats(histogram: ReturnType<typeof monitorEventLoopDelay>): DelayStats {
	const excess = (ns: number) => Math.max(0, Math.round((ns / 1e6 - RESOLUTION_MS) * 10) / 10);
	return { p50: excess(histogram.percentile(50)), p99: excess(histogram.percentile(99)), max: excess(histogram.max) };
}

function writesPerChild(): number {
	let writes = 0;
	for (let turn = 0; turn < CHILD_TURNS - 1; turn++) if (turn % 3 === 1) writes++;
	return writes;
}

async function runLoad(count: number, round: number): Promise<RunResult> {
	const root = await mkdtemp(join(tmpdir(), "astravia-subagent-load-"));
	const workspace = join(root, "workspace");
	const conversationDir = join(root, "conversations");
	await mkdir(join(workspace, "out"), { recursive: true });
	await writeFile(join(workspace, "big.txt"), Array.from({ length: 2000 }, (_, i) => `line ${i} ${PROSE}`).join("\n"));

	let modelCalls = 0;
	let toolErrors = 0;
	let childFinals = 0;
	let allDone: () => void = () => {};
	const finished = new Promise<void>((resolve) => {
		allDone = resolve;
	});

	const streamFn = (model: Model<Api>, context: Context, options?: { signal?: AbortSignal }) => {
		modelCalls++;
		// 真实 provider 每次请求都会把整份上下文序列化成请求体。
		JSON.stringify({ system: context.systemPrompt, messages: context.messages, tools: context.tools });
		const last = context.messages.at(-1);
		if (last?.role === "toolResult" && last.isError) toolErrors++;
		const turn = planTurn(context, count, () => {
			childFinals++;
			if (childFinals === count) allDone();
		});
		return createPacedAssistantStream(model, turn, TIMING, options?.signal);
	};

	const composition = await createCodingAgentRuntimeComposition({
		conversationDir,
		cwd: workspace,
		modelRegistry: modelRegistry(),
		initialModel: MODEL,
		initialThinkingLevel: "off",
		enableSubagents: true,
		subagentMaxConcurrent: count,
		activation: { mode: "explicit", toolNames: ["spawn_agent", "read", "write", "bash"] },
		streamFn,
	});
	const runtimeHost = new RuntimeHost({
		sessionBackend: composition.runtimeHostBackend,
		getDefaultExecutionMode: () => "full-access",
	});
	const created = await runtimeHost.createSession({
		agent: {
			id: composition.agentRuntime.agentId,
			sessionConfiguration: { sessionId: "perf-parent", includeAgentSkills: false },
		},
		sessionId: "perf-parent",
	});
	const view = runtimeHost.getSessionView(created.sessionId);
	const session = new CodingAgentSdkSessionAdapter(
		bindCodingAgentSdkSessionRuntime(view, new CodingAgentSdkSessionCapabilityHost({ readSession: () => view })),
	);

	const viewer = VIEWERS ? startViewers(conversationDir) : undefined;
	const histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
	const profiler = PROFILE_DIR ? new InspectorSession() : undefined;
	if (profiler) {
		profiler.connect();
		await profiler.post("Profiler.enable");
		await profiler.post("Profiler.start");
	}
	const cpuStart = process.cpuUsage();
	const started = performance.now();
	histogram.enable();
	try {
		await session.prompt(PARENT_CHARS > 0 ? `PERF-PARENT\n${prose(PARENT_CHARS)}` : "PERF-PARENT");
		await finished;
	} finally {
		histogram.disable();
		viewer?.stop();
		if (profiler && PROFILE_DIR) {
			const { profile } = await profiler.post("Profiler.stop");
			await writeFile(join(PROFILE_DIR, `subagents-${count}-round-${round}.cpuprofile`), JSON.stringify(profile));
			profiler.disconnect();
		}
	}
	const wallMs = performance.now() - started;
	const cpu = process.cpuUsage(cpuStart);
	const filesWritten = (await readdir(join(workspace, "out"))).length;
	const heapUsedMb = process.memoryUsage().heapUsed / 1024 / 1024;

	await session.close();
	await runtimeHost.close();
	await composition.dispose();
	await rm(root, { recursive: true, force: true });

	return {
		children: count,
		round,
		wallMs: Math.round(wallMs),
		eventLoopDelayMs: delayStats(histogram),
		cpuMs: { user: Math.round(cpu.user / 1000), system: Math.round(cpu.system / 1000) },
		heapUsedMb: Math.round(heapUsedMb),
		viewerEmits: viewer?.emits ?? 0,
		viewerBytes: viewer?.bytes ?? 0,
		viewerMaxUpdateBytes: viewer?.maxUpdateBytes ?? 0,
		modelCalls,
		childrenFinished: childFinals,
		toolErrors,
		filesWritten,
	};
}

function startViewers(conversationDir: string) {
	const reader = new FileConversationRuntimeSessionFileHistoryReader();
	const sizes = new Map<string, number>();
	const known = new Map<string, readonly HistoryEntry[]>();
	const state = { emits: 0, bytes: 0, maxUpdateBytes: 0, stop: () => clearInterval(timer) };
	const timer = setInterval(async () => {
		for (const file of await listJsonl(join(conversationDir, ".subagents"))) {
			const size = (await stat(file)).size;
			if (sizes.get(file) === size) continue;
			sizes.set(file, size);
			try {
				const { history } = await reader.read(file);
				const patch = diffHistory(known.get(file) ?? [], history);
				if (!patch) continue;
				known.set(file, history);
				// webContents.send 会对推送的内容做结构化克隆，这里用序列化近似。
				const bytes = JSON.stringify(patch).length;
				state.bytes += bytes;
				state.emits++;
				if (patch.start > 0) state.maxUpdateBytes = Math.max(state.maxUpdateBytes, bytes);
			} catch {
				// 文件还没写出完整头部。
			}
		}
	}, 80);
	return state;
}

async function listJsonl(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
	return entries
		.filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
		.map((entry) => join(entry.parentPath, entry.name));
}

/** 按上下文决定这次模型调用输出什么：父会话一次派出全部子代理，子代理按轮次读、写、跑命令。 */
function planTurn(context: Context, count: number, onChildFinal: () => void): PacedAssistantTurn {
	// general 子代理会带上父会话历史，所以按任务标记定位，只数标记之后的助手轮次。
	const taskIndex = context.messages.findIndex(
		(message) => message.role === "user" && JSON.stringify(message.content).includes("PERF-CHILD:"),
	);
	const assistantTurns = context.messages
		.slice(taskIndex + 1)
		.filter((message) => message.role === "assistant").length;
	if (taskIndex < 0) {
		if (assistantTurns > 0) return { text: "收到。" };
		return {
			text: prose(120),
			toolCalls: Array.from({ length: count }, (_, i) => ({
				id: `spawn-${i}`,
				name: "spawn_agent",
				arguments: { task_name: `worker_${i}`, agent_type: "general", message: `PERF-CHILD:${i} 按脚本工作` },
			})),
		};
	}
	const child = /PERF-CHILD:(\d+)/.exec(JSON.stringify(context.messages[taskIndex]?.content));
	if (!child) throw new Error("child task marker disappeared");
	const id = child[1];
	if (assistantTurns >= CHILD_TURNS - 1) {
		onChildFinal();
		return { text: prose(800) };
	}
	const callId = `c${id}-t${assistantTurns}`;
	switch (assistantTurns % 3) {
		case 0:
			return {
				text: prose(600),
				toolCalls: [{ id: callId, name: "read", arguments: { path: "big.txt", limit: 400 } }],
			};
		case 1:
			return {
				text: prose(600),
				toolCalls: [
					{
						id: callId,
						name: "write",
						arguments: { path: `out/w${id}-${assistantTurns}.txt`, content: prose(2000) },
					},
				],
			};
		default:
			return { text: prose(600), toolCalls: [{ id: callId, name: "bash", arguments: { command: "ls -la" } }] };
	}
}

function modelRegistry(): CodingAgentRuntimeModelSource {
	return {
		refresh() {},
		getAvailable: () => [MODEL],
		find: (provider, modelId) => (provider === MODEL.provider && modelId === MODEL.id ? MODEL : undefined),
		getApiKey: async () => "test-key",
		setServerToken() {},
		loadRemoteModels: async () => undefined,
	};
}
