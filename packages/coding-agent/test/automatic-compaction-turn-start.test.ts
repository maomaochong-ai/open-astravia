import type { AssistantMessage, Model } from "@astravia/ai";
import { emptyHookDispatchOutcome } from "@astravia/ecosystem-adapter/hooks";
import type { RuntimeSessionObservationEvent } from "@astravia/runtime-core";
import { createSeededConversationDocument } from "@astravia/runtime-core/conversation";
import {
	ConsecutiveFailureCircuitBreaker,
	type ContextCompactionRecord,
	type ContextPreparationInput,
} from "@astravia/runtime-core/kernel";
import { describe, expect, it, vi } from "vitest";
import type { CompactionSettings } from "../src/compaction/index.js";
import {
	CodingAgentAutomaticCompactionStrategy,
	isContextOverWindowAtTurnStart,
} from "../src/compaction/runtime/automatic-compaction-strategy.js";
import { CompactionPrefireCache } from "../src/compaction/runtime/compaction-prefire-cache.js";

const SETTINGS: CompactionSettings = {
	enabled: true,
	reserveTokens: 20_000,
	minFreePercent: 10,
	keepRecentTokens: 1,
};

const MODEL = {
	id: "fixture-model",
	name: "Fixture",
	api: "openai-completions",
	provider: "fixture",
	baseUrl: "http://127.0.0.1",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 1_000_000,
} as unknown as Model<"openai-completions">;

function assistantWithUsage(totalTokens: number): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text: "working" }],
		api: "openai-completions",
		provider: "fixture",
		model: "fixture-model",
		usage: {
			input: totalTokens,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: totalTokens + 1,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: 10,
	};
}

/** 两轮对话的种子文档：压缩需要至少一个可切的用户轮次边界。 */
function seededDocument() {
	return createSeededConversationDocument(
		{ sessionId: "session-1", createdAt: 1, cwd: "C:/workspace" },
		[
			{
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: "2026-01-01T00:00:00.000Z",
				message: { role: "user", content: [{ type: "text", text: "first request" }], timestamp: 1 },
			},
			{
				type: "message",
				id: "a1",
				parentId: "u1",
				timestamp: "2026-01-01T00:00:01.000Z",
				message: { ...assistantWithUsage(20), timestamp: 2 },
			},
			{
				type: "message",
				id: "u2",
				parentId: "a1",
				timestamp: "2026-01-01T00:00:02.000Z",
				message: { role: "user", content: [{ type: "text", text: "second request" }], timestamp: 3 },
			},
			{
				type: "message",
				id: "a2",
				parentId: "u2",
				timestamp: "2026-01-01T00:00:03.000Z",
				message: { ...assistantWithUsage(20), timestamp: 4 },
			},
		],
		"a2",
	);
}

function createStrategy(generateCompaction = vi.fn()) {
	const observations: RuntimeSessionObservationEvent[] = [];
	const resolveApiKey = async () => "fixture-key";
	const compaction =
		generateCompaction.getMockImplementation() === undefined
			? async () => ({ summary: "earlier work", firstKeptEntryId: "u2", tokensBefore: 1_100_000 })
			: generateCompaction;
	const strategy = new CodingAgentAutomaticCompactionStrategy({
		resolveApiKey,
		hookRuntime: {
			markSessionStart: () => undefined,
			runPreCompact: async () => emptyHookDispatchOutcome(),
			runPostCompact: async () => emptyHookDispatchOutcome(),
		},
		memoryRollover: undefined,
		generateCompaction: compaction,
		failureRecovery: { recover: async () => undefined },
		circuitBreaker: new ConsecutiveFailureCircuitBreaker({ now: () => 1_000 }),
		prefire: new CompactionPrefireCache({ resolveApiKey, generateCompaction: compaction, canAttempt: () => true }),
		recordFactory: { now: () => 1_000, readCompactionWorkState: () => ({ todos: [], backgroundTasks: [] }) },
		recordEstimatedTokens: () => undefined,
	});
	return { strategy, observations };
}

function preparationInput(
	usageTokens: number,
	observations: RuntimeSessionObservationEvent[] = [],
): ContextPreparationInput {
	const history = assistantWithUsage(usageTokens);
	return {
		sessionId: "session-1",
		turnId: "turn-1",
		messages: [history],
		historyMessages: [history],
		transientMessages: [],
		reason: "turn_start",
		tokenBudget: MODEL.contextWindow,
		reservedOutputTokens: 8_000,
		modelBinding: { model: MODEL },
		document: seededDocument(),
		reportObservation: async (observation: RuntimeSessionObservationEvent) => {
			observations.push(observation);
		},
	};
}

describe("turn-start automatic compaction", () => {
	it("compacts before the request when the history already exceeds the window", async () => {
		const { strategy } = createStrategy();
		const observations: RuntimeSessionObservationEvent[] = [];
		const input = preparationInput(1_056_405, observations);

		const prepared = await strategy.prepare(input, new AbortController().signal, SETTINGS, undefined);

		expect(prepared.compaction).toBeDefined();
		const record = prepared.compaction as ContextCompactionRecord;
		expect(record.reason).toBe("threshold");
		expect(record.firstKeptEntryId).toBe("u2");
		// 压缩后的请求必须回到窗口以内，否则这一轮仍然会溢出。
		expect(prepared.estimatedTokens).toBeLessThan(MODEL.contextWindow);
		// 压缩步骤真的开始了（结束事件由 Turn 管线在提交后发）。
		expect(observations.map((item) => item.type)).toEqual(["compaction.start"]);
	});

	it("leaves a turn start below the window to prefire", async () => {
		const { strategy } = createStrategy();
		const input = preparationInput(900_000);

		const prepared = await strategy.prepare(input, new AbortController().signal, SETTINGS, undefined);

		expect(prepared.compaction).toBeUndefined();
		expect(prepared.estimatedTokens).toBe(900_001);
	});

	it("never compacts at turn start when the user disabled compaction", async () => {
		const { strategy } = createStrategy();
		const input = preparationInput(2_000_000);

		const prepared = await strategy.prepare(
			input,
			new AbortController().signal,
			{ ...SETTINGS, enabled: false },
			undefined,
		);

		expect(prepared.compaction).toBeUndefined();
	});
});

describe("isContextOverWindowAtTurnStart", () => {
	it("only fires above the window with compaction enabled", () => {
		expect(isContextOverWindowAtTurnStart(1_056_405, 1_048_576, SETTINGS)).toBe(true);
		expect(isContextOverWindowAtTurnStart(1_048_576, 1_048_576, SETTINGS)).toBe(false);
		expect(isContextOverWindowAtTurnStart(900_000, 1_048_576, SETTINGS)).toBe(false);
		expect(isContextOverWindowAtTurnStart(2_000_000, 1_048_576, { ...SETTINGS, enabled: false })).toBe(false);
		expect(isContextOverWindowAtTurnStart(2_000_000, 0, SETTINGS)).toBe(false);
	});
});
