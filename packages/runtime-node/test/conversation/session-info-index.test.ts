import { mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SessionHistoryInfo } from "@astravia/runtime-core";
import type { MessageAppendedEvent, TurnStartedEvent } from "@astravia/runtime-core/kernel";
import { afterEach, describe, expect, it } from "vitest";
import {
	clearSessionListSummaryCache,
	createFileSessionInfoIndex,
	FileConversationRepository,
	FileConversationRuntimeSessionCatalog,
} from "../../src/conversation/index.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
	await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

const fileStats = { size: 100, mtimeMs: 1_000, ino: 7 };

function info(firstMessage: string, path = "/sessions/a.conversation.jsonl"): SessionHistoryInfo {
	return { id: "a", path, cwd: "/workspace", firstMessage, modifiedAt: 5 };
}

describe("文件索引：会话摘要的跨进程复用", () => {
	it("写盘后由新实例读回，大小、mtime、inode 全一致才算命中", async () => {
		const indexPath = join(await createTemporaryRoot(), "cache", "index.json");
		const index = createFileSessionInfoIndex({ filePath: indexPath });
		index.remember("key-a", "/sessions/a.conversation.jsonl", fileStats, info("来自索引"));
		index.flush();

		const reloaded = createFileSessionInfoIndex({ filePath: indexPath });
		expect(reloaded.lookup("key-a", fileStats)?.firstMessage).toBe("来自索引");
		expect(reloaded.lookup("key-a", { ...fileStats, size: 101 })).toBeUndefined();
		expect(reloaded.lookup("key-a", { ...fileStats, mtimeMs: 1_001 })).toBeUndefined();
		// 文件被换掉但大小与时间戳恰好相同：inode 不同就不是同一份内容。
		expect(reloaded.lookup("key-a", { ...fileStats, ino: 8 })).toBeUndefined();
		expect(reloaded.lookup("key-missing", fileStats)).toBeUndefined();
	});

	it("forget 按路径清掉该会话的全部 cwd 变体", async () => {
		const indexPath = join(await createTemporaryRoot(), "index.json");
		const index = createFileSessionInfoIndex({ filePath: indexPath });
		index.remember("p\n/cwd-a", "p", fileStats, info("一"));
		index.remember("p\n/cwd-b", "p", fileStats, info("二"));
		index.remember("q\n/cwd-a", "q", fileStats, info("三"));

		index.forget("p");

		expect(index.lookup("p\n/cwd-a", fileStats)).toBeUndefined();
		expect(index.lookup("p\n/cwd-b", fileStats)).toBeUndefined();
		expect(index.lookup("q\n/cwd-a", fileStats)?.firstMessage).toBe("三");
	});

	it("超过条目上限时丢弃最早写入的记录", async () => {
		const indexPath = join(await createTemporaryRoot(), "index.json");
		const index = createFileSessionInfoIndex({ filePath: indexPath, entryLimit: 2 });
		index.remember("a", "a", fileStats, info("一"));
		index.remember("b", "b", fileStats, info("二"));
		index.remember("c", "c", fileStats, info("三"));
		index.flush();

		const reloaded = createFileSessionInfoIndex({ filePath: indexPath, entryLimit: 2 });
		expect(reloaded.lookup("a", fileStats)).toBeUndefined();
		expect(reloaded.lookup("b", fileStats)?.firstMessage).toBe("二");
		expect(reloaded.lookup("c", fileStats)?.firstMessage).toBe("三");
	});

	it("索引损坏或版本不符时退回空索引，不影响列表", async () => {
		const root = await createTemporaryRoot();
		const corruptPath = join(root, "corrupt.json");
		await writeFile(corruptPath, '{"schemaVersion":1,"records":[{"key":', "utf8");
		expect(createFileSessionInfoIndex({ filePath: corruptPath }).lookup("a", fileStats)).toBeUndefined();

		const futurePath = join(root, "future.json");
		await writeFile(
			futurePath,
			JSON.stringify({
				schemaVersion: 99,
				records: [{ key: "a", ...fileStats, path: "a", info: info("一") }],
			}),
			"utf8",
		);
		expect(createFileSessionInfoIndex({ filePath: futurePath }).lookup("a", fileStats)).toBeUndefined();
	});

	it("会话被外部删除后，下次列目录会把它从落盘索引里清掉", async () => {
		const root = await createTemporaryRoot();
		const cwd = join(root, "workspace");
		const repository = new FileConversationRepository({ rootDir: root });
		for (const sessionId of ["kept", "deleted"]) {
			await repository.create({ sessionId, createdAt: 100, cwd });
			await repository.append(sessionId, 0, [started(sessionId, 110), userMessage(sessionId, sessionId, 120)]);
		}
		const keptPath = repository.resolveConversationPath("kept");
		const deletedPath = repository.resolveConversationPath("deleted");
		await repository.close();

		const indexPath = join(root, "cache", "session-info-index.v1.json");
		const firstIndex = createFileSessionInfoIndex({ filePath: indexPath });
		const first = new FileConversationRuntimeSessionCatalog({ sessionInfoIndex: firstIndex });
		expect(await first.listSessions(cwd, root)).toHaveLength(2);
		firstIndex.flush();
		const deletedStats = await stat(deletedPath);

		await rm(deletedPath);
		clearSessionListSummaryCache();
		const nextIndex = createFileSessionInfoIndex({ filePath: indexPath });
		const next = new FileConversationRuntimeSessionCatalog({ sessionInfoIndex: nextIndex });
		expect((await next.listSessions(cwd, root)).map((session) => session.id)).toEqual(["kept"]);
		nextIndex.flush();

		const reloaded = createFileSessionInfoIndex({ filePath: indexPath });
		expect(reloaded.lookup(`${resolve(deletedPath)}\n${cwd}`, deletedStats)).toBeUndefined();
		expect(reloaded.lookup(`${resolve(keptPath)}\n${cwd}`, await stat(keptPath))?.id).toBe("kept");
	});

	it("保持其他目录的索引记录不受当前目录清理影响", async () => {
		const indexPath = join(await createTemporaryRoot(), "index.json");
		const index = createFileSessionInfoIndex({ filePath: indexPath });
		const first = join(resolve("/sessions/one"), "a.conversation.jsonl");
		const second = join(resolve("/sessions/two"), "b.conversation.jsonl");
		index.remember(`k1`, first, fileStats, info("一", first));
		index.remember(`k2`, second, fileStats, info("二", second));

		index.retainDirectory("/sessions/one", new Set());

		expect(index.lookup("k1", fileStats)).toBeUndefined();
		expect(index.lookup("k2", fileStats)?.firstMessage).toBe("二");
	});

	it("索引写盘失败时不影响已计算的摘要，后续仍可重试", async () => {
		const root = await createTemporaryRoot();
		const blockedPath = join(root, "not-a-directory");
		await writeFile(blockedPath, "occupied", "utf8");
		const index = createFileSessionInfoIndex({ filePath: join(blockedPath, "index.json") });

		expect(() => {
			index.remember("key-a", "/sessions/a.conversation.jsonl", fileStats, info("内存可用"));
			index.flush();
		}).not.toThrow();
		expect(index.lookup("key-a", fileStats)?.firstMessage).toBe("内存可用");
	});

	it("重启后命中索引就不解析会话文件，文件变了才重新解析", async () => {
		const root = await createTemporaryRoot();
		const cwd = join(root, "workspace");
		const sessionId = "restart-hit";
		const repository = new FileConversationRepository({ rootDir: root });
		await repository.create({ sessionId, createdAt: 100, cwd });
		await repository.append(sessionId, 0, [
			started(sessionId, 110),
			userMessage(sessionId, "真实标题", 120),
			assistantMessage(sessionId, "真实预览", 130),
		]);
		const sessionPath = repository.resolveConversationPath(sessionId);
		await repository.close();

		const indexPath = join(root, "cache", "session-info-index.v1.json");
		const firstIndex = createFileSessionInfoIndex({ filePath: indexPath });
		const first = new FileConversationRuntimeSessionCatalog({ sessionInfoIndex: firstIndex });
		const [listed] = await first.listSessions(cwd, root);
		if (!listed) throw new Error("列表里应当有这个会话");
		expect(listed.firstMessage).toBe("真实标题");
		firstIndex.flush();

		// 往索引里写一个与磁盘不同的标题：命中索引时列表必须照索引返回，
		// 说明这条路真的没有再解析会话文件。
		const onDisk = await stat(sessionPath);
		const seeded = createFileSessionInfoIndex({ filePath: indexPath });
		seeded.remember(`${resolve(sessionPath)}\n${cwd}`, resolve(sessionPath), onDisk, {
			...listed,
			firstMessage: "来自索引",
		});
		seeded.flush();

		clearSessionListSummaryCache();
		const restarted = new FileConversationRuntimeSessionCatalog({
			sessionInfoIndex: createFileSessionInfoIndex({ filePath: indexPath }),
		});
		const [afterRestart] = await restarted.listSessions(cwd, root);
		expect(afterRestart?.firstMessage).toBe("来自索引");
		expect(afterRestart?.lastMessagePreview).toBe(listed.lastMessagePreview);

		// 会话被追加（mtime 前进）就必须重新解析，返回磁盘上的真实内容。
		const changed = new Date(onDisk.mtimeMs + 5_000);
		await utimes(sessionPath, changed, changed);
		const [afterChange] = await restarted.listSessions(cwd, root);
		expect(afterChange?.firstMessage).toBe("真实标题");
	});
});

async function createTemporaryRoot(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "astravia-session-info-index-"));
	temporaryRoots.push(root);
	return root;
}

function started(sessionId: string, timestamp = 1): TurnStartedEvent {
	return { type: "turn.started", sessionId, turnId: "turn-1", snapshotId: "snapshot-1", timestamp };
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
