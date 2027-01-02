import { existsSync } from "node:fs";
import { appendFile, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MessageAppendedEvent, TurnCompletedEvent, TurnStartedEvent } from "@astravia/runtime-core/kernel";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mapWithConcurrency } from "../../src/conversation/file-conversation-session-services.js";
import {
	ConversationOwnershipConflictError,
	clearSessionHistoryCache,
	FileConversationOwnershipManager,
	FileConversationRepository,
	FileConversationRuntimeSessionCatalog,
	FileConversationRuntimeSessionFileHistoryReader,
} from "../../src/conversation/index.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
	await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

describe("Greenfield runtime session services", () => {
	it("keeps sidebar ordering based on message activity when a session file is touched while opening", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "older", createdAt: 10, cwd });
		await repository.append("older", 0, [
			started("older", 100),
			userMessage("older", "older question", 110),
			assistantMessage("older", "older answer", 120),
			completed("older", 130),
		]);
		await repository.create({ sessionId: "newer", createdAt: 20, cwd });
		await repository.append("newer", 0, [
			started("newer", 200),
			userMessage("newer", "newer question", 210),
			assistantMessage("newer", "newer answer", 220),
			completed("newer", 230),
		]);
		const olderPath = repository.resolveConversationPath("older");
		await repository.close();

		// Import/resume may rewrite or touch the file without adding a new message. That
		// storage detail must not make a merely opened conversation look newly active.
		const touchedAt = new Date("2030-01-01T00:00:00.000Z");
		await utimes(olderPath, touchedAt, touchedAt);

		const catalog = new FileConversationRuntimeSessionCatalog();
		const sessions = await catalog.listSessions(cwd, rootDir);

		expect(sessions.map(({ id, modifiedAt }) => ({ id, modifiedAt }))).toEqual([
			{ id: "newer", modifiedAt: 220 },
			{ id: "older", modifiedAt: 120 },
		]);
	});

	it("falls back to file modification time when a session has no conversation messages", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "empty", createdAt: 10, cwd });
		const sessionPath = repository.resolveConversationPath("empty");
		await repository.close();
		const touchedAt = new Date("2026-08-27T12:00:00.000Z");
		await utimes(sessionPath, touchedAt, touchedAt);

		const catalog = new FileConversationRuntimeSessionCatalog();
		const [session] = await catalog.listSessions(cwd, rootDir);

		expect(session?.modifiedAt).toBe(touchedAt.getTime());
	});

	it("hides child subagent sessions from the user conversation list", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "ordinary", createdAt: 10, cwd });
		await repository.append("ordinary", 0, [
			started("ordinary", 100),
			userMessage("ordinary", "normal question", 110),
			assistantMessage("ordinary", "normal answer", 120),
			completed("ordinary", 130),
		]);
		// 旧版本误写进用户目录的子代理会话：首条用户消息是 <subagent_task> 任务块。
		await repository.create({ sessionId: "legacy-child", createdAt: 20, cwd });
		await repository.append("legacy-child", 0, [
			started("legacy-child", 200),
			userMessage("legacy-child", "<subagent_task>\nid: worker-1\n</subagent_task>\n\nwork", 210),
			assistantMessage("legacy-child", "done", 220),
			completed("legacy-child", 230),
		]);
		const subagentsDir = join(rootDir, ".subagents", "parent-1");
		const childRepository = new FileConversationRepository({ rootDir: subagentsDir });
		await childRepository.create({ sessionId: "child-in-hidden-dir", createdAt: 30, cwd });
		await childRepository.append("child-in-hidden-dir", 0, [
			started("child-in-hidden-dir", 300),
			userMessage("child-in-hidden-dir", "child work", 310),
			completed("child-in-hidden-dir", 320),
		]);
		await repository.close();
		await childRepository.close();

		const catalog = new FileConversationRuntimeSessionCatalog({ roots: [{ cwd, sessionDir: rootDir }] });
		expect((await catalog.listSessions(cwd, rootDir)).map((session) => session.id)).toEqual(["ordinary"]);
		expect((await catalog.listSessions(cwd, subagentsDir)).map((session) => session.id)).toEqual([]);
	});

	it("lists, reads, renames and deletes conversation artifacts without exposing storage details", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		const sessionId = "greenfield/session";
		await repository.create({ sessionId, createdAt: 100, agentId: "reviewer" });
		await repository.append(sessionId, 0, [
			started(sessionId),
			userMessage(sessionId, "hello"),
			assistantMessage(sessionId, "world"),
			completed(sessionId),
		]);
		const stored = await repository.load(sessionId);
		await repository.saveSnapshot(sessionId, {
			sessionId,
			version: stored.version,
			messages: stored.messages,
			createdAt: 200,
		});
		const sessionPath = repository.resolveConversationPath(sessionId);
		const snapshotPath = sessionPath.replace(/\.conversation\.jsonl$/, ".snapshot.json");
		await repository.close();
		await writeFile(join(rootDir, "corrupt.conversation.jsonl"), "not-json\n", "utf8");

		const catalog = new FileConversationRuntimeSessionCatalog({
			roots: [{ cwd, sessionDir: rootDir }],
			artifactCleaner: {
				deleteSessionArtifacts: vi.fn(async (deletedSessionId) => {
					expect(deletedSessionId).toBe(sessionId);
				}),
			},
		});
		const reader = new FileConversationRuntimeSessionFileHistoryReader();

		expect(await catalog.listProjects()).toEqual([{ cwd, sessionCount: 1 }]);
		expect(await catalog.listSessions(cwd, rootDir)).toEqual([
			expect.objectContaining({
				id: sessionId,
				path: sessionPath,
				agentId: "reviewer",
				cwd,
				firstMessage: "hello",
				lastMessagePreview: "world",
			}),
		]);
		expect(await catalog.ownsSession(sessionPath)).toBe(true);
		expect(reader.canRead(sessionPath)).toBe(true);
		const syncHistory = reader.read(sessionPath);
		expect(syncHistory.history).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					type: "message",
					message: expect.objectContaining({ role: "user", content: "hello" }),
				}),
			]),
		);
		// 打开会话的预览走异步入口，两条路必须给出同一份历史；否则首屏会和
		// 之后接上的会话不一致。
		expect(await reader.readAsync(sessionPath)).toEqual(syncHistory);

		await catalog.renameSession(sessionPath, "renamed");
		expect((await catalog.listSessions(cwd, rootDir))[0]?.name).toBe("renamed");

		await catalog.deleteSessionArtifacts(sessionPath);
		expect(existsSync(sessionPath)).toBe(false);
		expect(existsSync(`${sessionPath}.lock`)).toBe(false);
		expect(existsSync(`${sessionPath}.owner.lock`)).toBe(false);
		expect(existsSync(snapshotPath)).toBe(false);
	});

	it("keeps the session file when auxiliary artifact cleanup fails so deletion can be retried", async () => {
		const rootDir = await createTemporaryRoot();
		const repository = new FileConversationRepository({ rootDir });
		const sessionId = "retryable-cleanup";
		await repository.create({ sessionId, createdAt: 100 });
		const sessionPath = repository.resolveConversationPath(sessionId);
		await repository.close();
		const catalog = new FileConversationRuntimeSessionCatalog({
			artifactCleaner: {
				deleteSessionArtifacts: async () => {
					throw new Error("artifact cleanup failed");
				},
			},
		});

		await expect(catalog.deleteSessionArtifacts(sessionPath)).rejects.toThrow("artifact cleanup failed");
		expect(existsSync(sessionPath)).toBe(true);
	});

	it("keeps a session listed while another writer is still appending its last record", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "streaming", createdAt: 100, cwd });
		await repository.append("streaming", 0, [
			started("streaming", 100),
			userMessage("streaming", "半写完的一轮", 110),
		]);
		const sessionPath = repository.resolveConversationPath("streaming");
		await repository.close();

		// 追写中的数据只落在缓冲区一半：文件末尾缺换行与右花括号。
		// 写作侧必须拒绝这种文件，但列表不能因此把会话从侧栏藏起来。
		const complete = await readFile(sessionPath, "utf8");
		await writeFile(sessionPath, `${complete}{"recordType":"conversation.event","schemaVer`);

		const sessions = await new FileConversationRuntimeSessionCatalog().listSessions(cwd, rootDir);

		expect(sessions).toHaveLength(1);
		expect(sessions[0]).toEqual(expect.objectContaining({ id: "streaming", firstMessage: "半写完的一轮" }));
	});

	it("keeps first user message and last non-empty preview across a long conversation", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "long", createdAt: 100, cwd });
		// 中间夹一轮没有文本的消息：首尾预览必须跳过它，和旧的「先抽全部文本再取首尾」一致。
		const turns = [
			started("long", 100),
			userMessage("long", "第一条问题", 110),
			assistantMessage("long", "第一条回答", 120),
		];
		for (let index = 2; index <= 40; index += 1) {
			turns.push(userMessage("long", `第 ${index} 条问题`, 100 + index * 10));
			turns.push(assistantMessage("long", `第 ${index} 条回答`, 100 + index * 10 + 1));
		}
		turns.push(userMessage("long", "   ", 900), assistantMessage("long", "最后一条有内容的回答", 901));
		await repository.append("long", 0, turns);
		await repository.close();

		const [session] = await new FileConversationRuntimeSessionCatalog().listSessions(cwd, rootDir);

		expect(session).toEqual(
			expect.objectContaining({
				id: "long",
				firstMessage: "第一条问题",
				lastMessagePreview: "最后一条有内容的回答",
				modifiedAt: 901,
			}),
		);
	});

	it("falls back to the file header instead of dropping a session whose body cannot be parsed", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "damaged", createdAt: 100, cwd });
		await repository.append("damaged", 0, [started("damaged", 100), userMessage("damaged", "hello", 110)]);
		const sessionPath = repository.resolveConversationPath("damaged");
		await repository.close();

		// 头部完好、正文里有一行真坏了的记录：标题读不出来，但会话必须还在。
		const lines = (await readFile(sessionPath, "utf8")).split("\n");
		await writeFile(sessionPath, `${lines[0]}\n{not json}\n`);

		const sessions = await new FileConversationRuntimeSessionCatalog().listSessions(cwd, rootDir);

		expect(sessions).toHaveLength(1);
		expect(sessions[0]).toEqual(
			expect.objectContaining({ id: "damaged", path: sessionPath, cwd, firstMessage: "(no messages)" }),
		);
	});

	it("rejects lifecycle writes while another process-lifetime owner holds the conversation", async () => {
		const rootDir = await createTemporaryRoot();
		const repository = new FileConversationRepository({ rootDir });
		const sessionId = "owned-session";
		await repository.create({ sessionId, createdAt: 100 });
		const sessionPath = repository.resolveConversationPath(sessionId);
		await repository.close();

		const ownershipManager = new FileConversationOwnershipManager();
		const owner = await ownershipManager.acquire(sessionPath);
		const catalog = new FileConversationRuntimeSessionCatalog({ ownershipManager });
		try {
			await expect(catalog.renameSession(sessionPath, "blocked")).rejects.toBeInstanceOf(
				ConversationOwnershipConflictError,
			);
			await expect(catalog.deleteSessionArtifacts(sessionPath)).rejects.toBeInstanceOf(
				ConversationOwnershipConflictError,
			);
			expect(existsSync(sessionPath)).toBe(true);
		} finally {
			await owner.release();
		}

		await catalog.deleteSessionArtifacts(sessionPath);
		expect(existsSync(sessionPath)).toBe(false);
	});
});

async function createTemporaryRoot(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "astravia-runtime-session-services-"));
	temporaryRoots.push(root);
	return root;
}

function started(sessionId: string, timestamp = 1): TurnStartedEvent {
	return {
		type: "turn.started",
		sessionId,
		turnId: "turn-1",
		snapshotId: "snapshot-1",
		timestamp,
	};
}

function userMessage(sessionId: string, text: string, timestamp = 2): MessageAppendedEvent {
	return {
		type: "message.appended",
		sessionId,
		turnId: "turn-1",
		message: { role: "user", content: text, timestamp },
		timestamp,
	};
}

function assistantMessage(sessionId: string, text: string, timestamp = 3): MessageAppendedEvent {
	return {
		type: "message.appended",
		sessionId,
		turnId: "turn-1",
		message: {
			role: "assistant",
			content: [{ type: "text", text }],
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
			timestamp,
		},
		timestamp,
	};
}

function completed(sessionId: string, timestamp = 4): TurnCompletedEvent {
	return {
		type: "turn.completed",
		sessionId,
		turnId: "turn-1",
		stopReason: "stop",
		timestamp,
	};
}

describe("单会话摘要", () => {
	it("describes one session exactly as the listing does, and nothing for other files", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "one", createdAt: 10 });
		await repository.append("one", 0, [started("one", 100), userMessage("one", "only question", 110)]);
		const sessionPath = repository.resolveConversationPath("one");
		await repository.close();

		const catalog = new FileConversationRuntimeSessionCatalog();
		const [listed] = await catalog.listSessions(cwd, rootDir);
		expect(listed).toMatchObject({ firstMessage: "only question", cwd });
		expect(await catalog.describeSession(sessionPath, cwd)).toEqual(listed);
		expect(await catalog.describeSession(join(rootDir, "missing.conversation.jsonl"), cwd)).toBeUndefined();
		await writeFile(join(rootDir, "notes.txt"), "not a session");
		expect(await catalog.describeSession(join(rootDir, "notes.txt"), cwd)).toBeUndefined();
	});
});

describe("会话列表并发读取", () => {
	it("按固定并发上限读取并保持结果顺序，避免整目录同时读入内存", async () => {
		let active = 0;
		let maxActive = 0;
		const results = await mapWithConcurrency([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 8, async (index) => {
			active += 1;
			maxActive = Math.max(maxActive, active);
			await new Promise((resolveDelay) => setTimeout(resolveDelay, 2));
			active -= 1;
			return index * 2;
		});

		expect(maxActive).toBe(8);
		expect(results).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
	});
});

describe("会话历史投影缓存", () => {
	it("同一版本重复读取不再重新解析，但文件追加后立刻看到新消息", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "cache-1", createdAt: 10, cwd });
		await repository.append("cache-1", 0, [
			started("cache-1", 100),
			userMessage("cache-1", "第一问", 110),
			assistantMessage("cache-1", "第一答", 120),
			completed("cache-1", 130),
		]);
		const path = repository.resolveConversationPath("cache-1");
		await repository.close();

		const reader = new FileConversationRuntimeSessionFileHistoryReader();
		clearSessionHistoryCache();
		const first = reader.read(path);
		const second = reader.read(path);

		expect(second.history).toEqual(first.history);
		// 命中缓存的证据：条目对象是同一批（没有重新解析），但返回的数组是新的，
		// 调用方原地重排不会污染缓存。条目因此必须按只读对待。
		expect(second.history[0]).toBe(first.history[0]);
		expect(second.history).not.toBe(first.history);

		// 追加一条消息后大小变化，缓存必须失效
		const appendRepository = new FileConversationRepository({ rootDir });
		await appendRepository.append("cache-1", 4, [userMessage("cache-1", "第二问", 200)]);
		await appendRepository.close();

		const third = reader.read(path);
		expect(third.history.length).toBeGreaterThan(first.history.length);
	});

	it("超过常驻上限的单份大会话照常读取，但不再常驻主进程历史缓存", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "cache-oversized", createdAt: 10, cwd });
		await repository.append("cache-oversized", 0, [
			started("cache-oversized", 100),
			userMessage("cache-oversized", `超大消息 ${"长".repeat(3 * 1024 * 1024)}`, 110),
			completed("cache-oversized", 130),
		]);
		const path = repository.resolveConversationPath("cache-oversized");
		await repository.close();
		expect((await stat(path)).size).toBeGreaterThan(8 * 1024 * 1024);

		const reader = new FileConversationRuntimeSessionFileHistoryReader();
		clearSessionHistoryCache();
		const first = reader.read(path);
		const second = reader.read(path);

		// 两次都是重新解析：条目对象不是同一批，说明没有把几百 MB 级的投影常驻下来。
		expect(second.history[0]).not.toBe(first.history[0]);
		expect(second.history).toEqual(first.history);
	});

	it("正在追加的半行不影响上一次结果，文件复原后仍与首次一致", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "cache-partial", createdAt: 10, cwd });
		await repository.append("cache-partial", 0, [
			started("cache-partial", 100),
			userMessage("cache-partial", "第一问", 110),
		]);
		const path = repository.resolveConversationPath("cache-partial");
		await repository.close();

		const reader = new FileConversationRuntimeSessionFileHistoryReader();
		clearSessionHistoryCache();
		const original = await readFile(path, "utf8");
		const first = reader.read(path);

		// 写盘写到一半（行尾没有换行）：只增量读到的那半行不成记录，应继续沿用上一次结果。
		await appendFile(path, '{"recordType":"conversation.event","schemaVersion":2,', "utf8");
		expect(reader.read(path).history).toEqual(first.history);

		// 复原成原文件：内容回到上一版，仍要能读到同样的历史。
		await writeFile(path, original, "utf8");
		expect(reader.read(path).history).toEqual(first.history);
	});

	it("文件被整份改写（不是追加）时重建投影，不沿用旧内容", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "cache-rewrite", createdAt: 10, cwd });
		await repository.append("cache-rewrite", 0, [
			started("cache-rewrite", 100),
			userMessage("cache-rewrite", "old text", 110),
		]);
		const path = repository.resolveConversationPath("cache-rewrite");
		await repository.close();

		const reader = new FileConversationRuntimeSessionFileHistoryReader();
		clearSessionHistoryCache();
		expect(reader.read(path).history.length).toBeGreaterThan(0);

		const original = await readFile(path, "utf8");
		await writeFile(path, original.replace("old text", "new text"), "utf8");

		const serialized = JSON.stringify(reader.read(path).history);
		expect(serialized).toContain("new text");
		expect(serialized).not.toContain("old text");
	});

	it("clear() 释放已缓存的历史投影，再次读取重新解析", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId: "cache-clear", createdAt: 10, cwd });
		await repository.append("cache-clear", 0, [
			started("cache-clear", 100),
			userMessage("cache-clear", "第一问", 110),
			completed("cache-clear", 130),
		]);
		const path = repository.resolveConversationPath("cache-clear");
		await repository.close();

		const reader = new FileConversationRuntimeSessionFileHistoryReader();
		clearSessionHistoryCache();
		const first = reader.read(path);
		const cached = reader.read(path);
		expect(cached.history[0]).toBe(first.history[0]);

		reader.clear();
		const afterClear = reader.read(path);
		expect(afterClear.history[0]).not.toBe(first.history[0]);
		expect(afterClear.history).toEqual(first.history);
	});

	it("列表复用已解析的文档投影，并跟着追加与改名更新", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const repository = new FileConversationRepository({ rootDir });
		const sessionId = "cache-listing";
		await repository.create({ sessionId, createdAt: 100, cwd });
		await repository.append(sessionId, 0, [
			started(sessionId, 100),
			userMessage(sessionId, "第一问", 110),
			assistantMessage(sessionId, "第一答", 120),
			completed(sessionId, 130),
		]);
		const sessionPath = repository.resolveConversationPath(sessionId);
		await repository.close();
		clearSessionHistoryCache();

		const catalog = new FileConversationRuntimeSessionCatalog();
		const reader = new FileConversationRuntimeSessionFileHistoryReader();
		// 打开会话那条路先解析一次；随后列表必须能直接吃这份投影（含文档里的标题），
		// 而不是再把整份文件读一遍——那正是长会话切回侧栏时把主线程按住的地方。
		await reader.readAsync(sessionPath);
		expect(await catalog.listSessions(cwd, rootDir)).toEqual([
			expect.objectContaining({
				id: sessionId,
				firstMessage: "第一问",
				lastMessagePreview: "第一答",
				modifiedAt: 120,
			}),
		]);

		const appended = new FileConversationRepository({ rootDir });
		const { version } = await appended.load(sessionId);
		await appended.append(sessionId, version, [
			started(sessionId, 300),
			userMessage(sessionId, "追问", 310),
			assistantMessage(sessionId, "追答", 320),
			completed(sessionId, 330),
		]);
		await appended.close();
		await catalog.renameSession(sessionPath, "renamed");

		// 改名是追加在文件末尾的一条文档操作，文件头与尾部预览都读不出来：只有文档投影知道。
		expect((await catalog.listSessions(cwd, rootDir))[0]).toEqual(
			expect.objectContaining({
				id: sessionId,
				name: "renamed",
				firstMessage: "第一问",
				lastMessagePreview: "追答",
				modifiedAt: 320,
			}),
		);
	});

	it("文件被覆盖改写且变得更大时，不把新的尾部接到旧前缀上", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const sessionId = "cache-grow";
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId, createdAt: 10, cwd });
		await repository.append(sessionId, 0, [started(sessionId, 100), userMessage(sessionId, "old text", 110)]);
		const sessionPath = repository.resolveConversationPath(sessionId);
		await repository.close();

		const reader = new FileConversationRuntimeSessionFileHistoryReader();
		clearSessionHistoryCache();
		expect(JSON.stringify(reader.read(sessionPath).history)).toContain("old text");

		const appended = new FileConversationRepository({ rootDir });
		const { version } = await appended.load(sessionId);
		await appended.append(sessionId, version, [userMessage(sessionId, "追加一问", 200)]);
		await appended.close();
		const grown = await readFile(sessionPath, "utf8");
		// 与追加后的文件等长、但前缀里已经改了一个词：只看 inode 与大小会误走增量。
		await writeFile(sessionPath, grown.replace("old text", "new text"), "utf8");

		const serialized = JSON.stringify(reader.read(sessionPath).history);
		expect(serialized).toContain("new text");
		expect(serialized).not.toContain("old text");
		expect(serialized).toContain("追加一问");
	});

	it("连续外部追加后持续增量读取，结果与冷解析一致", async () => {
		const rootDir = await createTemporaryRoot();
		const cwd = join(rootDir, "workspace");
		const sessionId = "cache-chain";
		const repository = new FileConversationRepository({ rootDir });
		await repository.create({ sessionId, createdAt: 10, cwd });
		await repository.append(sessionId, 0, [started(sessionId, 100), userMessage(sessionId, "第一问", 110)]);
		const sessionPath = repository.resolveConversationPath(sessionId);
		await repository.close();

		const reader = new FileConversationRuntimeSessionFileHistoryReader();
		clearSessionHistoryCache();
		expect(JSON.stringify(reader.read(sessionPath).history)).toContain("第一问");

		for (const [message, timestamp] of [
			["第二问", 200],
			["第三问", 300],
		] as const) {
			const writer = new FileConversationRepository({ rootDir });
			const { version } = await writer.load(sessionId);
			await writer.append(sessionId, version, [userMessage(sessionId, message, timestamp)]);
			await writer.close();
			expect(JSON.stringify(reader.read(sessionPath).history)).toContain(message);
		}

		const warm = reader.read(sessionPath).history;
		clearSessionHistoryCache();
		const cold = reader.read(sessionPath).history;
		expect(warm).toEqual(cold);
	});
});
