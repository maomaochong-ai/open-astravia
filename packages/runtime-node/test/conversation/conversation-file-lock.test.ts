import type { FileHandle } from "node:fs/promises";
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireConversationFileLock } from "../../src/conversation/conversation-file-lock.js";
import { CONVERSATION_STORAGE_ERROR_CODES, FileConversationRepository } from "../../src/conversation/index.js";

const fsControl = vi.hoisted(() => ({ failNextLockWrite: false }));

vi.mock("node:fs/promises", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs/promises")>();
	return {
		...actual,
		open: async (path: string | URL | Buffer, flags: string | number, mode?: number) => {
			const handle = await actual.open(path, flags, mode);
			if (!fsControl.failNextLockWrite) return handle;
			fsControl.failNextLockWrite = false;
			return {
				writeFile: async () => {
					throw new Error("simulated lock write failure");
				},
				close: async () => {
					await handle.close();
				},
			} as unknown as FileHandle;
		},
	};
});

const temporaryRoots: string[] = [];

afterEach(async () => {
	fsControl.failNextLockWrite = false;
	await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const FAST_OPTIONS = { timeoutMs: 500, retryDelayMs: 5, retryDelayMaxMs: 10 } as const;
const SHORT_TIMEOUT_OPTIONS = { timeoutMs: 120, retryDelayMs: 5, retryDelayMaxMs: 10 } as const;
const DEAD_PID = 2_147_483_632;

describe("acquireConversationFileLock", () => {
	it("立即接管 owner 进程已退出的孤儿锁", async () => {
		const lockPath = await temporaryLockPath();
		await writeFile(
			lockPath,
			JSON.stringify({
				token: "dead-owner",
				pid: DEAD_PID,
				hostname: hostname(),
				createdAt: Date.now(),
			}),
			"utf8",
		);

		const release = await acquireConversationFileLock(lockPath, "orphan-session", FAST_OPTIONS);

		const owner = parseOwner(await readFile(lockPath, "utf8"));
		expect(owner.token).not.toBe("dead-owner");
		expect(owner.pid).toBe(process.pid);
		await release();
		await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("不误抢存活进程持有的锁", async () => {
		const lockPath = await temporaryLockPath();
		const holder = {
			token: "live-holder",
			pid: process.ppid,
			hostname: hostname(),
			createdAt: Date.now(),
		};
		await writeFile(lockPath, JSON.stringify(holder), "utf8");

		await expect(acquireConversationFileLock(lockPath, "live-session", SHORT_TIMEOUT_OPTIONS)).rejects.toMatchObject({
			code: CONVERSATION_STORAGE_ERROR_CODES.WRITE_LOCK_TIMEOUT,
			message: expect.stringContaining("live-session"),
		});
		expect(parseOwner(await readFile(lockPath, "utf8"))).toEqual(holder);
	});

	it("回收本进程遗留但不在活锁登记里的锁", async () => {
		const lockPath = await temporaryLockPath();
		await writeFile(
			lockPath,
			JSON.stringify({
				token: "leaked-by-crashed-release",
				pid: process.pid,
				hostname: hostname(),
				createdAt: Date.now(),
			}),
			"utf8",
		);

		const release = await acquireConversationFileLock(lockPath, "leaked-session", FAST_OPTIONS);

		expect(parseOwner(await readFile(lockPath, "utf8")).token).not.toBe("leaked-by-crashed-release");
		await release();
	});

	it("锁的主机名不是本机时只按 mtime 判陈旧", async () => {
		const lockPath = await temporaryLockPath();
		await writeFile(
			lockPath,
			JSON.stringify({
				token: "foreign-owner",
				pid: DEAD_PID,
				hostname: "some-other-host",
				createdAt: Date.now(),
			}),
			"utf8",
		);

		await expect(
			acquireConversationFileLock(lockPath, "foreign-session", SHORT_TIMEOUT_OPTIONS),
		).rejects.toMatchObject({ code: CONVERSATION_STORAGE_ERROR_CODES.WRITE_LOCK_TIMEOUT });

		await ageLockFile(lockPath);
		const release = await acquireConversationFileLock(lockPath, "foreign-session", FAST_OPTIONS);
		expect(parseOwner(await readFile(lockPath, "utf8")).token).not.toBe("foreign-owner");
		await release();
	});

	it("旧格式纯 token 锁文件仍按 mtime 判陈旧", async () => {
		const lockPath = await temporaryLockPath();
		await writeFile(lockPath, "legacy-token", "utf8");

		await expect(
			acquireConversationFileLock(lockPath, "legacy-session", SHORT_TIMEOUT_OPTIONS),
		).rejects.toMatchObject({ code: CONVERSATION_STORAGE_ERROR_CODES.WRITE_LOCK_TIMEOUT });
		expect(await readFile(lockPath, "utf8")).toBe("legacy-token");

		await ageLockFile(lockPath);
		const release = await acquireConversationFileLock(lockPath, "legacy-session", FAST_OPTIONS);
		expect(parseOwner(await readFile(lockPath, "utf8")).token).not.toBe("legacy-token");
		await release();
	});

	it("空锁文件不会被当成陈旧锁立即抢占", async () => {
		const lockPath = await temporaryLockPath();
		await writeFile(lockPath, "", "utf8");

		await expect(
			acquireConversationFileLock(lockPath, "empty-lock-session", SHORT_TIMEOUT_OPTIONS),
		).rejects.toMatchObject({ code: CONVERSATION_STORAGE_ERROR_CODES.WRITE_LOCK_TIMEOUT });
		expect(await readFile(lockPath, "utf8")).toBe("");

		await ageLockFile(lockPath);
		const release = await acquireConversationFileLock(lockPath, "empty-lock-session", FAST_OPTIONS);
		expect(parseOwner(await readFile(lockPath, "utf8")).pid).toBe(process.pid);
		await release();
	});

	it("写入失败时清理本次创建的锁文件，后续获取不再超时", async () => {
		const lockPath = await temporaryLockPath();
		fsControl.failNextLockWrite = true;

		await expect(acquireConversationFileLock(lockPath, "write-fail-session", FAST_OPTIONS)).rejects.toThrow(
			"simulated lock write failure",
		);
		await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });

		const release = await acquireConversationFileLock(lockPath, "write-fail-session", FAST_OPTIONS);
		await release();
	});

	it("锁文件记录 owner 元数据，释放兼容旧格式 token", async () => {
		const lockPath = await temporaryLockPath();
		const release = await acquireConversationFileLock(lockPath, "owner-session", FAST_OPTIONS);

		const owner = parseOwner(await readFile(lockPath, "utf8"));
		expect(owner).toMatchObject({ pid: process.pid, hostname: hostname() });
		expect(owner.token.length).toBeGreaterThan(0);
		expect(typeof owner.createdAt).toBe("number");

		await writeFile(lockPath, owner.token, "utf8");
		await release();
		await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("释放不会删除已被替换的锁", async () => {
		const lockPath = await temporaryLockPath();
		const release = await acquireConversationFileLock(lockPath, "replaced-session", FAST_OPTIONS);
		const replacement = {
			token: "replacement-owner",
			pid: process.ppid,
			hostname: hostname(),
			createdAt: Date.now(),
		};
		await writeFile(lockPath, JSON.stringify(replacement), "utf8");

		await release();

		expect(parseOwner(await readFile(lockPath, "utf8"))).toEqual(replacement);
	});

	it("同进程内按锁路径排队，前一方释放后立即接棒", async () => {
		const lockPath = await temporaryLockPath();
		const firstRelease = await acquireConversationFileLock(lockPath, "queued-session", FAST_OPTIONS);
		const firstToken = parseOwner(await readFile(lockPath, "utf8")).token;

		const secondAcquire = acquireConversationFileLock(lockPath, "queued-session", FAST_OPTIONS);
		await delay(10);
		await firstRelease();
		const secondRelease = await secondAcquire;

		const secondToken = parseOwner(await readFile(lockPath, "utf8")).token;
		expect(secondToken).not.toBe(firstToken);
		await secondRelease();
		await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("同进程等待超时后不卡住后续获取", async () => {
		const lockPath = await temporaryLockPath();
		const firstRelease = await acquireConversationFileLock(lockPath, "queue-timeout-session", FAST_OPTIONS);

		await expect(
			acquireConversationFileLock(lockPath, "queue-timeout-session", SHORT_TIMEOUT_OPTIONS),
		).rejects.toMatchObject({ code: CONVERSATION_STORAGE_ERROR_CODES.WRITE_LOCK_TIMEOUT });

		await firstRelease();
		const nextRelease = await acquireConversationFileLock(lockPath, "queue-timeout-session", FAST_OPTIONS);
		await nextRelease();
		await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("并发获取保持互斥", async () => {
		const lockPath = await temporaryLockPath();
		let active = 0;
		let maxActive = 0;
		const run = async () => {
			const release = await acquireConversationFileLock(lockPath, "mutex-session", {
				timeoutMs: 2_000,
				retryDelayMs: 5,
				retryDelayMaxMs: 10,
			});
			active += 1;
			maxActive = Math.max(maxActive, active);
			await delay(5);
			active -= 1;
			await release();
		};

		await Promise.all([run(), run(), run(), run()]);

		expect(maxActive).toBe(1);
		await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("孤儿锁不会让已有会话的 load 与 readDocument 超时", async () => {
		const root = await mkdtemp(join(tmpdir(), "astravia-conversation-file-lock-repo-"));
		temporaryRoots.push(root);
		const repository = new FileConversationRepository({ rootDir: root });
		await repository.create({ sessionId: "existing-session", createdAt: 1 });
		const lockPath = `${repository.resolveConversationPath("existing-session")}.lock`;
		await writeFile(
			lockPath,
			JSON.stringify({
				token: "crashed-owner",
				pid: DEAD_PID,
				hostname: hostname(),
				createdAt: Date.now(),
			}),
			"utf8",
		);

		const [conversation, document] = await Promise.all([
			repository.load("existing-session"),
			repository.readDocument("existing-session"),
		]);

		expect(conversation.sessionId).toBe("existing-session");
		expect(document.identity.sessionId).toBe("existing-session");
		await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
		await repository.close();
	});
});

async function temporaryLockPath(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "astravia-conversation-file-lock-"));
	temporaryRoots.push(root);
	return join(root, "session.conversation.jsonl.lock");
}

async function ageLockFile(lockPath: string): Promise<void> {
	const staleAt = new Date(Date.now() - 10 * 60 * 1000);
	await utimes(lockPath, staleAt, staleAt);
}

function parseOwner(raw: string): { token: string; pid: number; hostname: string; createdAt: number } {
	const value: unknown = JSON.parse(raw);
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("lock is not an object");
	return value as { token: string; pid: number; hostname: string; createdAt: number };
}
