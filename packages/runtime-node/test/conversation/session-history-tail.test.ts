import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MessageAppendedEvent, TurnCompletedEvent, TurnStartedEvent } from "@astravia/runtime-core/kernel";
import { describe, expect, it } from "vitest";
import { FileConversationRepository } from "../../src/conversation/index.js";
import { parseHistoryTailText, readSessionHistoryTail } from "../../src/conversation/session-history-tail.js";

function line(type: string, extra: Record<string, unknown> = {}): string {
	return JSON.stringify({ type, ...extra });
}

/**
 * 尾部预览的读取规则：丢被切断的首行、跳过坏行、保留其余带 type 的记录。
 * 这几条决定「首屏能否在几十毫秒内出现」，也决定坏了半行时会不会整块空白。
 */
describe("会话文件尾部解析", () => {
	// 回归：会话文件每行是 `{ recordType, event }` 信封，`event` 是 Runtime 事件而不是
	// HistoryEntry。只 JSON.parse 就把行当历史用，渲染层投影时会抛错，首屏两段式整块失效，
	// 切换回退到完整创建路径（实测 1s → 8s）。
	it("把 message.appended 事件还原成 message 条目", () => {
		const record = JSON.stringify({
			recordType: "conversation.event",
			sequence: 2,
			event: {
				type: "message.appended",
				turnId: "turn-1",
				messageId: "user-1",
				message: { role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 },
			},
			documentEntry: null,
		});
		const entries = parseHistoryTailText(`{"recordType":"conversation.header"}\n${record}\n`, false);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ type: "message", turnId: "turn-1", messageId: "user-1" });
		expect((entries[0] as { message: { role: string } }).message.role).toBe("user");
	});

	it("丢掉依赖前后文的事件（turn 边界、用量、文件头）", () => {
		const text = [
			JSON.stringify({ recordType: "conversation.header", schemaVersion: 2 }),
			JSON.stringify({ recordType: "conversation.event", event: { type: "turn.started", turnId: "t1" } }),
			JSON.stringify({ recordType: "conversation.event", event: { type: "usage.update", inputTokens: 5 } }),
		].join("\n");
		expect(parseHistoryTailText(text, false)).toEqual([]);
	});

	it("丢掉被切断的首行，其余按原样返回", () => {
		const text = `{"type":"mess${"\n"}${line("message", { a: 1 })}\n${line("message", { a: 2 })}\n`;
		const entries = parseHistoryTailText(text);
		expect(entries).toHaveLength(2);
		expect((entries[0] as unknown as { a: number }).a).toBe(1);
	});

	it("末行没有换行也照样读出来（文件正在被追写）", () => {
		const text = `${line("message", { a: 1 })}\n${line("message", { a: 2 })}`;
		expect(parseHistoryTailText(text, false)).toHaveLength(2);
	});

	it("尾部包含旧版超大工具结果时仍能读出其余条目", () => {
		const huge = JSON.stringify({
			recordType: "conversation.event",
			event: {
				type: "message.appended",
				turnId: "turn-1",
				messageId: "tool-1",
				message: {
					role: "toolResult",
					toolCallId: "call-1",
					toolName: "swarm_spawn",
					content: [{ type: "text", text: "ok" }],
					details: { workers: [{ baseSnapshot: { files: { "big.txt": "x".repeat(1_100_000) } } }] },
					isError: false,
					timestamp: 1,
				},
				timestamp: 2,
			},
		});
		const text = `${huge}\n${line("message", { a: 3 })}\n`;
		const entries = parseHistoryTailText(text, false);
		expect(entries).toHaveLength(2);
		expect((entries[0] as { message?: { toolName?: string } }).message?.toolName).toBe("swarm_spawn");
	});

	it("单行损坏只跳过那一行，不影响其它条目", () => {
		const text = `${line("message", { a: 1 })}\n{ broken json\n${line("message", { a: 3 })}\n`;
		const entries = parseHistoryTailText(text, false);
		expect(entries).toHaveLength(2);
	});

	it("没有 type 字段的 JSON 不算历史条目", () => {
		const text = `${line("message", { a: 1 })}\n{"foo":"bar"}\n`;
		expect(parseHistoryTailText(text, false)).toHaveLength(1);
	});

	it("空文本与只有空行的文本返回空数组，不抛错", () => {
		expect(parseHistoryTailText("")).toEqual([]);
		expect(parseHistoryTailText("\n\n")).toEqual([]);
	});

	it("CRLF 行尾正常工作（Windows 上写出的文件）", () => {
		const text = `${line("message", { a: 1 })}\r\n${line("message", { a: 2 })}\r\n`;
		expect(parseHistoryTailText(text, false)).toHaveLength(2);
	});

	it("小会话按完整严格投影返回（带 entryId、与完整读取一致），不把有损片段当整份历史", async () => {
		const rootDir = await mkdtemp(join(tmpdir(), "astravia-tail-preview-"));
		try {
			const repository = new FileConversationRepository({ rootDir });
			const sessionId = "tail-small";
			await repository.create({ sessionId, createdAt: 10, cwd: join(rootDir, "workspace") });
			const started: TurnStartedEvent = {
				type: "turn.started",
				sessionId,
				turnId: "turn-1",
				snapshotId: "snapshot-1",
				timestamp: 1,
			};
			const user: MessageAppendedEvent = {
				type: "message.appended",
				sessionId,
				turnId: "turn-1",
				messageId: "user-1",
				message: { role: "user", content: "你好", timestamp: 2 },
				timestamp: 2,
			};
			const assistant: MessageAppendedEvent = {
				type: "message.appended",
				sessionId,
				turnId: "turn-1",
				messageId: "assistant-1",
				message: {
					role: "assistant",
					content: [{ type: "text", text: "在的" }],
					api: "openai-responses",
					provider: "openai",
					model: "test-model",
					usage: {
						input: 1,
						output: 1,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 2,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "stop",
					timestamp: 3,
				},
				timestamp: 3,
			};
			const completed: TurnCompletedEvent = {
				type: "turn.completed",
				sessionId,
				turnId: "turn-1",
				stopReason: "stop",
				timestamp: 4,
			};
			await repository.append(sessionId, 0, [started, user, assistant, completed]);
			const path = repository.resolveConversationPath(sessionId);
			await repository.close();

			const preview = await readSessionHistoryTail(path);
			expect(preview.truncated).toBe(false);
			const entries = preview.history.filter((entry) => entry.type === "message");
			expect(entries).toHaveLength(2);
			expect(entries.map((entry) => (entry as { entryId?: string }).entryId)).toEqual(["event-2", "event-3"]);
			expect(entries.map((entry) => (entry as { messageId?: string }).messageId)).toEqual(["user-1", "assistant-1"]);
		} finally {
			await rm(rootDir, { recursive: true, force: true });
		}
	});
});
