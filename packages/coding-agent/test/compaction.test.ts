import type { AgentMessage } from "@astravia/agent-core";
import type { AssistantMessage, Usage } from "@astravia/ai";
import { getModel } from "@astravia/ai";
import { readFileSync } from "fs";
import { join } from "path";
import { beforeEach, describe, expect, it } from "vitest";
import {
	type CompactionSettings,
	calculateContextTokens,
	compact,
	DEFAULT_COMPACTION_SETTINGS,
	estimateContextTokens,
	estimateTextTokens,
	estimateTokens,
	findCutPoint,
	getLastAssistantUsage,
	prepareCompaction,
	shouldCompact,
} from "../src/compaction/index.js";
import {
	projectCodingAgentSessionContext as buildSessionContext,
	type CodingAgentCompactionEntry as CompactionEntry,
	type CodingAgentModelChangeEntry as ModelChangeEntry,
	type CodingAgentSessionEntry as SessionEntry,
	type CodingAgentSessionMessageEntry as SessionMessageEntry,
	type CodingAgentThinkingLevelEntry as ThinkingLevelChangeEntry,
} from "../src/sessions/index.js";
import { parseCodingAgentLegacySessionDocument } from "../src/sessions/legacy/document.js";

// ============================================================================
// Test fixtures
// ============================================================================

function loadLargeSessionEntries(): SessionEntry[] {
	const sessionPath = join(__dirname, "fixtures/large-session.jsonl");
	const content = readFileSync(sessionPath, "utf-8");
	return [...parseCodingAgentLegacySessionDocument(content).entries];
}

function createMockUsage(input: number, output: number, cacheRead = 0, cacheWrite = 0): Usage {
	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		totalTokens: input + output + cacheRead + cacheWrite,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function createUserMessage(text: string): AgentMessage {
	return { role: "user", content: text, timestamp: Date.now() };
}

function createAssistantMessage(text: string, usage?: Usage): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		usage: usage || createMockUsage(100, 50),
		stopReason: "stop",
		timestamp: Date.now(),
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
	};
}

function createToolResult(text: string): AgentMessage {
	return {
		role: "toolResult",
		toolCallId: "call-1",
		toolName: "read",
		content: [{ type: "text", text }],
		isError: false,
		timestamp: Date.now(),
	};
}

let entryCounter = 0;
let lastId: string | null = null;

function resetEntryCounter() {
	entryCounter = 0;
	lastId = null;
}

// Reset counter before each test to get predictable IDs
beforeEach(() => {
	resetEntryCounter();
});

function createMessageEntry(message: AgentMessage): SessionMessageEntry {
	const id = `test-id-${entryCounter++}`;
	const entry: SessionMessageEntry = {
		type: "message",
		id,
		parentId: lastId,
		timestamp: new Date().toISOString(),
		message,
	};
	lastId = id;
	return entry;
}

function createCompactionEntry(summary: string, firstKeptEntryId: string): CompactionEntry {
	const id = `test-id-${entryCounter++}`;
	const entry: CompactionEntry = {
		type: "compaction",
		id,
		parentId: lastId,
		timestamp: new Date().toISOString(),
		summary,
		firstKeptEntryId,
		tokensBefore: 10000,
	};
	lastId = id;
	return entry;
}

function createModelChangeEntry(provider: string, modelId: string): ModelChangeEntry {
	const id = `test-id-${entryCounter++}`;
	const entry: ModelChangeEntry = {
		type: "model_change",
		id,
		parentId: lastId,
		timestamp: new Date().toISOString(),
		provider,
		modelId,
	};
	lastId = id;
	return entry;
}

function createThinkingLevelEntry(thinkingLevel: string): ThinkingLevelChangeEntry {
	const id = `test-id-${entryCounter++}`;
	const entry: ThinkingLevelChangeEntry = {
		type: "thinking_level_change",
		id,
		parentId: lastId,
		timestamp: new Date().toISOString(),
		thinkingLevel,
	};
	lastId = id;
	return entry;
}

// ============================================================================
// Unit tests
// ============================================================================

describe("Token calculation", () => {
	it("should calculate total context tokens from usage", () => {
		const usage = createMockUsage(1000, 500, 200, 100);
		expect(calculateContextTokens(usage)).toBe(1800);
	});

	it("should handle zero values", () => {
		const usage = createMockUsage(0, 0, 0, 0);
		expect(calculateContextTokens(usage)).toBe(0);
	});

	it("keeps the chars/4 estimate for ASCII text", () => {
		expect(estimateTokens(createToolResult("a".repeat(4000)))).toBe(1000);
	});

	it("estimates CJK text at roughly one token per character instead of chars/4", () => {
		expect(estimateTokens(createToolResult("上下文压缩".repeat(200)))).toBeGreaterThanOrEqual(1000);
	});

	it("triggers compaction before CJK tool results push a 200k window past its hard limit", () => {
		// 复现：上次 usage 147k，本步并行读回 3 段约 1.44 万汉字，真实输入约 193k，已超过 200k 窗口扣掉 16k 输出后的上限。
		const messages: AgentMessage[] = [
			createAssistantMessage("reading", createMockUsage(147_553, 20)),
			...Array.from({ length: 3 }, () => createToolResult("中".repeat(14_400))),
		];
		const tokens = estimateContextTokens(messages).tokens;
		expect(tokens).toBeGreaterThan(183_616);
		expect(shouldCompact(tokens, 200_000, DEFAULT_COMPACTION_SETTINGS)).toBe(true);
	});
});

/**
 * usage 锚定估算的消费面回归。
 *
 * 真实会话实测：provider 的 usage 总量已经包含系统提示词、工具 schema 与缓存读写，
 * 逐字口径只看得见消息文本。曾把两者差额当作「固定开销」再加一次，估算长期高出真实输入
 * 约 1.6 倍，长会话因此每一轮都越过压缩阈值。
 */
describe("Token calculation / usage anchor", () => {
	it("does not count the fixed prefix twice when usage already includes it", () => {
		const messages: AgentMessage[] = [
			createUserMessage("x".repeat(40 * 1024)), // 逐字 10240
			createAssistantMessage("回复", createMockUsage(20_000, 0)),
			createUserMessage("y".repeat(4 * 1024)), // trailing 1024
		];

		const estimate = estimateContextTokens(messages);

		expect(estimate.usageTokens).toBe(20_000);
		// usage 总量就是 provider 看到的完整输入，逐字口径只在没有锚点时兜底。
		expect(estimate.tokens).toBe(21_024);
	});

	it("keeps a long session below the threshold when usage is below it", () => {
		// 实测样本：input 25112 + cacheRead 55680 + output 93 = 80885，
		// 其中约 31k 是系统提示词与工具 schema（逐字口径看不见），可见消息约 50k。
		const messages: AgentMessage[] = [
			createUserMessage("x".repeat(200_000)), // 逐字 50000
			createAssistantMessage("回复", createMockUsage(25_112, 93, 55_680)),
			createUserMessage("y".repeat(4 * 1024)), // trailing 1024
		];

		const estimate = estimateContextTokens(messages);

		expect(estimate.usageTokens).toBe(80_885);
		expect(estimate.tokens).toBe(81_909);
		expect(shouldCompact(estimate.tokens, 128_000, DEFAULT_COMPACTION_SETTINGS)).toBe(false);
	});

	it("matches the pre-anchor total when the literal estimate already agrees", () => {
		const messages: AgentMessage[] = [
			createUserMessage("x".repeat(40 * 1024)), // 10240
			createAssistantMessage("回复", createMockUsage(10_240, 0)),
			createUserMessage("y".repeat(4 * 1024)), // trailing 1024
		];

		expect(estimateContextTokens(messages).tokens).toBe(11_264);
	});

	it("trusts usage below the literal estimate instead of inflating it", () => {
		const messages: AgentMessage[] = [
			createUserMessage("x".repeat(40 * 1024)), // 10240
			createAssistantMessage("回复", createMockUsage(1_000, 0)),
			createUserMessage("y".repeat(4 * 1024)), // trailing 1024
		];

		expect(estimateContextTokens(messages).tokens).toBe(2_024);
	});

	it("estimates the whole context literally when there is no usage anchor", () => {
		const estimate = estimateContextTokens([createUserMessage("x".repeat(4 * 1024))]);

		expect(estimate).toMatchObject({ tokens: 1_024, usageTokens: 0, trailingTokens: 1_024, lastUsageIndex: null });
	});

	it("estimates CJK text far above chars/4", () => {
		const text = "这是一段用来校准上下文估算的中文段落，每个汉字按一个 token 计，长度是真实文本而非常数。".repeat(40);

		expect(estimateTextTokens(text)).toBeGreaterThan((text.length / 4) * 3);
	});

	it.each([
		["no usage at all", createMockUsage(0, 0)],
		["only output tokens", createMockUsage(0, 563)],
	])("keeps the last measured context when a later call reports %s", (_label, usage) => {
		// Magpie 把一条消息里的多个工具调用拆成多次响应，只有第一次带输入用量，其余为 0。
		const unmeasured = createAssistantMessage("second tool call", usage);
		const result = createToolResult("a".repeat(4_000));
		const messages: AgentMessage[] = [
			createAssistantMessage("first tool call", createMockUsage(18_968, 533, 81_885)),
			unmeasured,
			result,
		];

		expect(estimateContextTokens(messages)).toMatchObject({
			tokens: 101_386 + estimateTokens(unmeasured) + estimateTokens(result),
			lastUsageIndex: 0,
		});
	});
});

describe("getLastAssistantUsage", () => {
	it("should find the last non-aborted assistant message usage", () => {
		const entries: SessionEntry[] = [
			createMessageEntry(createUserMessage("Hello")),
			createMessageEntry(createAssistantMessage("Hi", createMockUsage(100, 50))),
			createMessageEntry(createUserMessage("How are you?")),
			createMessageEntry(createAssistantMessage("Good", createMockUsage(200, 100))),
		];

		const usage = getLastAssistantUsage(entries);
		expect(usage).not.toBeNull();
		expect(usage!.input).toBe(200);
	});

	it("should skip aborted messages", () => {
		const abortedMsg: AssistantMessage = {
			...createAssistantMessage("Aborted", createMockUsage(300, 150)),
			stopReason: "aborted",
		};

		const entries: SessionEntry[] = [
			createMessageEntry(createUserMessage("Hello")),
			createMessageEntry(createAssistantMessage("Hi", createMockUsage(100, 50))),
			createMessageEntry(createUserMessage("How are you?")),
			createMessageEntry(abortedMsg),
		];

		const usage = getLastAssistantUsage(entries);
		expect(usage).not.toBeNull();
		expect(usage!.input).toBe(100);
	});

	it("should return undefined if no assistant messages", () => {
		const entries: SessionEntry[] = [createMessageEntry(createUserMessage("Hello"))];
		expect(getLastAssistantUsage(entries)).toBeUndefined();
	});
});

describe("shouldCompact", () => {
	it("should return true when context exceeds threshold", () => {
		const settings: CompactionSettings = {
			enabled: true,
			reserveTokens: 10000,
			minFreePercent: 20,
			keepRecentTokens: 20000,
		};

		// threshold = max(100000-10000, 100000*0.8) = 90000
		expect(shouldCompact(95000, 100000, settings)).toBe(true);
		expect(shouldCompact(89000, 100000, settings)).toBe(false);
	});

	it("should return false when disabled", () => {
		const settings: CompactionSettings = {
			enabled: false,
			reserveTokens: 10000,
			minFreePercent: 20,
			keepRecentTokens: 20000,
		};

		expect(shouldCompact(95000, 100000, settings)).toBe(false);
	});
});

describe("findCutPoint", () => {
	it("should find cut point based on actual token differences", () => {
		// Create entries with cumulative token counts
		const entries: SessionEntry[] = [];
		for (let i = 0; i < 10; i++) {
			entries.push(createMessageEntry(createUserMessage(`User ${i}`)));
			entries.push(
				createMessageEntry(createAssistantMessage(`Assistant ${i}`, createMockUsage(0, 100, (i + 1) * 1000, 0))),
			);
		}

		// 20 entries, last assistant has 10000 tokens
		// keepRecentTokens = 2500: keep entries where diff < 2500
		const result = findCutPoint(entries, 0, entries.length, 2500);

		// Should cut at a valid cut point (user or assistant message)
		expect(entries[result.firstKeptEntryIndex].type).toBe("message");
		const role = (entries[result.firstKeptEntryIndex] as SessionMessageEntry).message.role;
		expect(role === "user" || role === "assistant").toBe(true);
	});

	it("should return startIndex if no valid cut points in range", () => {
		const entries: SessionEntry[] = [createMessageEntry(createAssistantMessage("a"))];
		const result = findCutPoint(entries, 0, entries.length, 1000);
		expect(result.firstKeptEntryIndex).toBe(0);
	});

	it("should keep everything if all messages fit within budget", () => {
		const entries: SessionEntry[] = [
			createMessageEntry(createUserMessage("1")),
			createMessageEntry(createAssistantMessage("a", createMockUsage(0, 50, 500, 0))),
			createMessageEntry(createUserMessage("2")),
			createMessageEntry(createAssistantMessage("b", createMockUsage(0, 50, 1000, 0))),
		];

		const result = findCutPoint(entries, 0, entries.length, 50000);
		expect(result.firstKeptEntryIndex).toBe(0);
	});

	it("cuts at the latest assistant when the budget runs out inside its trailing tool results", () => {
		const entries: SessionEntry[] = [
			createMessageEntry(createUserMessage("read the files")),
			createMessageEntry(createAssistantMessage("batch 1")),
			createMessageEntry(createToolResult("x".repeat(40_000))),
			createMessageEntry(createAssistantMessage("batch 2")), // index 3
			createMessageEntry(createToolResult("x".repeat(40_000))),
			createMessageEntry(createToolResult("x".repeat(40_000))),
		];

		const result = findCutPoint(entries, 0, entries.length, 15_000);

		expect(result).toEqual({ firstKeptEntryIndex: 3, turnStartIndex: 0, isSplitTurn: true });
	});

	it("预算为 0 时只保留最近一步（默认压缩后的行为）", () => {
		const entries: SessionEntry[] = [
			createMessageEntry(createUserMessage("Turn 1")),
			createMessageEntry(createAssistantMessage("A1")),
			createMessageEntry(createUserMessage("Turn 2")),
			createMessageEntry(createAssistantMessage("A2")),
			createMessageEntry(createUserMessage("Turn 3")),
			createMessageEntry(createAssistantMessage("A3")),
		];

		const result = findCutPoint(entries, 0, entries.length, 0);

		// 默认只留最近一步：切点落在最后一轮里，而不是把更早的轮次也留下。
		expect(result.firstKeptEntryIndex).toBeGreaterThanOrEqual(4);
	});

	it("should indicate split turn when cutting at assistant message", () => {
		// Create a scenario where we cut at an assistant message mid-turn
		const entries: SessionEntry[] = [
			createMessageEntry(createUserMessage("Turn 1")),
			createMessageEntry(createAssistantMessage("A1", createMockUsage(0, 100, 1000, 0))),
			createMessageEntry(createUserMessage("Turn 2")), // index 2
			createMessageEntry(createAssistantMessage("A2-1", createMockUsage(0, 100, 5000, 0))), // index 3
			createMessageEntry(createAssistantMessage("A2-2", createMockUsage(0, 100, 8000, 0))), // index 4
			createMessageEntry(createAssistantMessage("A2-3", createMockUsage(0, 100, 10000, 0))), // index 5
		];

		// With keepRecentTokens = 3000, should cut somewhere in Turn 2
		const result = findCutPoint(entries, 0, entries.length, 3000);

		// If cut at assistant message (not user), should indicate split turn
		const cutEntry = entries[result.firstKeptEntryIndex] as SessionMessageEntry;
		if (cutEntry.message.role === "assistant") {
			expect(result.isSplitTurn).toBe(true);
			expect(result.turnStartIndex).toBe(2); // Turn 2 starts at index 2
		}
	});
});

describe("buildSessionContext", () => {
	it("should load all messages when no compaction", () => {
		const entries: SessionEntry[] = [
			createMessageEntry(createUserMessage("1")),
			createMessageEntry(createAssistantMessage("a")),
			createMessageEntry(createUserMessage("2")),
			createMessageEntry(createAssistantMessage("b")),
		];

		const loaded = buildSessionContext(entries);
		expect(loaded.messages.length).toBe(4);
		expect(loaded.thinkingLevel).toBe("off");
		expect(loaded.model).toEqual({ provider: "anthropic", modelId: "claude-sonnet-4-5" });
	});

	it("should handle single compaction", () => {
		// IDs: u1=test-id-0, a1=test-id-1, u2=test-id-2, a2=test-id-3, compaction=test-id-4, u3=test-id-5, a3=test-id-6
		const u1 = createMessageEntry(createUserMessage("1"));
		const a1 = createMessageEntry(createAssistantMessage("a"));
		const u2 = createMessageEntry(createUserMessage("2"));
		const a2 = createMessageEntry(createAssistantMessage("b"));
		const compaction = createCompactionEntry("Summary of 1,a,2,b", u2.id); // keep from u2 onwards
		const u3 = createMessageEntry(createUserMessage("3"));
		const a3 = createMessageEntry(createAssistantMessage("c"));

		const entries: SessionEntry[] = [u1, a1, u2, a2, compaction, u3, a3];

		const loaded = buildSessionContext(entries);
		// summary + kept (u2, a2) + after (u3, a3) = 5
		expect(loaded.messages.length).toBe(5);
		expect(loaded.messages[0].role).toBe("compactionSummary");
		expect((loaded.messages[0] as any).summary).toContain("Summary of 1,a,2,b");
	});

	it("should handle multiple compactions (only latest matters)", () => {
		// First batch
		const u1 = createMessageEntry(createUserMessage("1"));
		const a1 = createMessageEntry(createAssistantMessage("a"));
		const compact1 = createCompactionEntry("First summary", u1.id);
		// Second batch
		const u2 = createMessageEntry(createUserMessage("2"));
		const b = createMessageEntry(createAssistantMessage("b"));
		const u3 = createMessageEntry(createUserMessage("3"));
		const c = createMessageEntry(createAssistantMessage("c"));
		const compact2 = createCompactionEntry("Second summary", u3.id); // keep from u3 onwards
		// After second compaction
		const u4 = createMessageEntry(createUserMessage("4"));
		const d = createMessageEntry(createAssistantMessage("d"));

		const entries: SessionEntry[] = [u1, a1, compact1, u2, b, u3, c, compact2, u4, d];

		const loaded = buildSessionContext(entries);
		// summary + kept from u3 (u3, c) + after (u4, d) = 5
		expect(loaded.messages.length).toBe(5);
		expect((loaded.messages[0] as any).summary).toContain("Second summary");
	});

	it("should keep all messages when firstKeptEntryId is first entry", () => {
		const u1 = createMessageEntry(createUserMessage("1"));
		const a1 = createMessageEntry(createAssistantMessage("a"));
		const compact1 = createCompactionEntry("First summary", u1.id); // keep from first entry
		const u2 = createMessageEntry(createUserMessage("2"));
		const b = createMessageEntry(createAssistantMessage("b"));

		const entries: SessionEntry[] = [u1, a1, compact1, u2, b];

		const loaded = buildSessionContext(entries);
		// summary + all messages (u1, a1, u2, b) = 5
		expect(loaded.messages.length).toBe(5);
	});

	it("should track model and thinking level changes", () => {
		const entries: SessionEntry[] = [
			createMessageEntry(createUserMessage("1")),
			createModelChangeEntry("openai", "gpt-4"),
			createMessageEntry(createAssistantMessage("a")),
			createThinkingLevelEntry("high"),
		];

		const loaded = buildSessionContext(entries);
		// model_change is later overwritten by assistant message's model info
		expect(loaded.model).toEqual({ provider: "anthropic", modelId: "claude-sonnet-4-5" });
		expect(loaded.thinkingLevel).toBe("high");
	});
});

// ============================================================================
// Integration tests with real session data
// ============================================================================

describe("Large session fixture", () => {
	it("should parse the large session", () => {
		const entries = loadLargeSessionEntries();
		expect(entries.length).toBeGreaterThan(100);

		const messageCount = entries.filter((e) => e.type === "message").length;
		expect(messageCount).toBeGreaterThan(100);
	});

	it("should find cut point in large session", () => {
		const entries = loadLargeSessionEntries();
		const result = findCutPoint(entries, 0, entries.length, DEFAULT_COMPACTION_SETTINGS.keepRecentTokens);

		// Cut point should be at a message entry (user or assistant)
		expect(entries[result.firstKeptEntryIndex].type).toBe("message");
		const role = (entries[result.firstKeptEntryIndex] as SessionMessageEntry).message.role;
		expect(role === "user" || role === "assistant").toBe(true);
	});

	it("should load session correctly", () => {
		const entries = loadLargeSessionEntries();
		const loaded = buildSessionContext(entries);

		expect(loaded.messages.length).toBeGreaterThan(100);
		expect(loaded.model).not.toBeNull();
	});
});

// ============================================================================
// LLM integration tests (skipped without API key)
// ============================================================================

describe.skipIf(!process.env.ANTHROPIC_OAUTH_TOKEN)("LLM summarization", () => {
	it("should generate a compaction result for the large session", async () => {
		const entries = loadLargeSessionEntries();
		const model = getModel("anthropic", "claude-sonnet-4-5")!;

		const preparation = prepareCompaction(entries, DEFAULT_COMPACTION_SETTINGS);
		expect(preparation).toBeDefined();

		const compactionResult = await compact(preparation!, model, process.env.ANTHROPIC_OAUTH_TOKEN!);

		expect(compactionResult.summary.length).toBeGreaterThan(100);
		expect(compactionResult.firstKeptEntryId).toBeTruthy();
		expect(compactionResult.tokensBefore).toBeGreaterThan(0);

		console.log("Summary length:", compactionResult.summary.length);
		console.log("First kept entry ID:", compactionResult.firstKeptEntryId);
		console.log("Tokens before:", compactionResult.tokensBefore);
		console.log("\n--- SUMMARY ---\n");
		console.log(compactionResult.summary);
	}, 60000);

	it("should produce valid session after compaction", async () => {
		const entries = loadLargeSessionEntries();
		const loaded = buildSessionContext(entries);
		const model = getModel("anthropic", "claude-sonnet-4-5")!;

		const preparation = prepareCompaction(entries, DEFAULT_COMPACTION_SETTINGS);
		expect(preparation).toBeDefined();

		const compactionResult = await compact(preparation!, model, process.env.ANTHROPIC_OAUTH_TOKEN!);

		// Simulate appending compaction to entries by creating a proper entry
		const lastEntry = entries[entries.length - 1];
		const parentId = lastEntry.id;
		const compactionEntry: CompactionEntry = {
			type: "compaction",
			id: "compaction-test-id",
			parentId,
			timestamp: new Date().toISOString(),
			...compactionResult,
		};
		const newEntries = [...entries, compactionEntry];
		const reloaded = buildSessionContext(newEntries);

		// Should have summary + kept messages
		expect(reloaded.messages.length).toBeLessThan(loaded.messages.length);
		expect(reloaded.messages[0].role).toBe("compactionSummary");
		expect((reloaded.messages[0] as any).summary).toContain(compactionResult.summary);

		console.log("Original messages:", loaded.messages.length);
		console.log("After compaction:", reloaded.messages.length);
	}, 60000);
});
