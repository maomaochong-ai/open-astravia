import { randomUUID } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { open, readFile, rm, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CONVERSATION_STORAGE_ERROR_CODES, ConversationStorageError } from "@astravia/runtime-storage/conversation";
import { nodeErrorCode } from "./node-error-code.js";
import { isLocalProcessAlive } from "./process-identity.js";

/**
 * 拿锁的超时预算。
 *
 * 10s×50ms 原本是 1 秒：大会话上一次 append 持锁就能超过 1 秒，于是任何并发的
 * 创建 / 恢复都会直接失败（用户看到的是“点发送没反应”）。总预算放到 15 秒，
 * 退避从 10ms 递增到 200ms 封顶：短竞争仍尽快拿到，长写不再把等待方打挂。
 * 崩溃遗留的孤儿锁会按 owner 进程存活立即回收，不会把整段预算耗满。
 */
const FILE_LOCK_TIMEOUT_MS = 15_000;
const FILE_LOCK_RETRY_DELAY_MS = 10;
const FILE_LOCK_RETRY_DELAY_MAX_MS = 200;
const FILE_LOCK_STALE_MS = 5 * 60 * 1000;

export interface ConversationFileLockOptions {
	readonly timeoutMs?: number;
	readonly retryDelayMs?: number;
	readonly retryDelayMaxMs?: number;
	readonly staleAfterMs?: number;
	readonly isProcessAlive?: (pid: number) => boolean;
}

interface ConversationFileLockOwner {
	readonly token: string;
	readonly pid: number;
	readonly hostname: string;
	readonly createdAt: number;
}

/**
 * 本进程仍持有的锁 token。
 *
 * 锁文件里写着本进程的 pid 时只有两种可能：另一个 Repository 实例仍持有，
 * 或本进程异常收尾遗留（释放失败、旧版本写入中途失败）。两者只能靠这份进程级
 * 登记区分，否则遗留文件会把自己锁死到 mtime 陈旧阈值。
 */
const liveLockTokens = new Set<string>();
/**
 * 同进程内按锁路径排队。
 *
 * 会话装配会为同一目录建多个 Repository 实例（每个会话组合各一份），同一会话的
 * load / readDocument 并行时它们会在文件锁上互相轮询；进程内先排队既避免自抢，
 * 也避免等待方在长读取期间把重试预算耗尽。跨进程互斥仍由锁文件保证。
 */
const inProcessTails = new Map<string, Promise<void>>();
const currentHostname = hostname();

export async function acquireConversationFileLock(
	path: string,
	sessionId: string,
	options: ConversationFileLockOptions = {},
): Promise<() => Promise<void>> {
	const token = randomUUID();
	const timeoutMs = options.timeoutMs ?? FILE_LOCK_TIMEOUT_MS;
	const retryDelayMs = options.retryDelayMs ?? FILE_LOCK_RETRY_DELAY_MS;
	const retryDelayMaxMs = options.retryDelayMaxMs ?? FILE_LOCK_RETRY_DELAY_MAX_MS;
	const staleAfterMs = options.staleAfterMs ?? FILE_LOCK_STALE_MS;
	const isProcessAlive = options.isProcessAlive ?? isLocalProcessAlive;
	const deadline = Date.now() + timeoutMs;
	const releaseInProcessTurn = await enterInProcessQueue(resolve(path), deadline, sessionId);
	const content = JSON.stringify({
		token,
		pid: process.pid,
		hostname: currentHostname,
		createdAt: Date.now(),
	} satisfies ConversationFileLockOwner);
	let retryDelay = retryDelayMs;

	try {
		for (;;) {
			let handle: FileHandle | undefined;
			try {
				handle = await open(path, "wx");
				await handle.writeFile(content, "utf8");
				await handle.close();
				handle = undefined;
				liveLockTokens.add(token);
				return async () => {
					liveLockTokens.delete(token);
					try {
						const current = await readFile(path, "utf8");
						if (lockTokenOf(current) === token) await rm(path, { force: true });
					} catch (error) {
						if (nodeErrorCode(error) !== "ENOENT") throw error;
					} finally {
						releaseInProcessTurn();
					}
				};
			} catch (error) {
				if (handle !== undefined) {
					// open("wx") 已创建文件但写入/关闭失败：不清掉就会留下无主锁文件，
					// 后续所有获取方都要等满陈旧阈值（或超时）才能继续。
					await handle.close().catch(() => undefined);
					await rm(path, { force: true }).catch(() => undefined);
				}
				if (nodeErrorCode(error) !== "EEXIST") throw error;
				if (await isStaleLock(path, staleAfterMs, isProcessAlive)) {
					await rm(path, { force: true });
					continue;
				}
				const remaining = deadline - Date.now();
				if (remaining <= 0) break;
				// 指数式退避封顶 200ms：前几次快速重试给短竞争，长写不会把等待方叠成高频轮询。
				await delay(Math.min(retryDelay, remaining));
				retryDelay = Math.min(retryDelay * 2, retryDelayMaxMs);
			}
		}
		throw new ConversationStorageError(
			CONVERSATION_STORAGE_ERROR_CODES.WRITE_LOCK_TIMEOUT,
			`Timed out acquiring conversation file lock: ${sessionId}`,
		);
	} catch (error) {
		releaseInProcessTurn();
		throw error;
	}
}

async function enterInProcessQueue(key: string, deadline: number, sessionId: string): Promise<() => void> {
	const previous = inProcessTails.get(key) ?? Promise.resolve();
	let releaseGate = () => {};
	const gate = new Promise<void>((resolveGate) => {
		releaseGate = resolveGate;
	});
	const tail = previous.then(() => gate);
	inProcessTails.set(key, tail);
	void tail.then(() => {
		if (inProcessTails.get(key) === tail) inProcessTails.delete(key);
	});
	const remaining = deadline - Date.now();
	const acquired = remaining > 0 && (await waitForPrevious(previous, remaining));
	if (!acquired) {
		releaseGate();
		throw new ConversationStorageError(
			CONVERSATION_STORAGE_ERROR_CODES.WRITE_LOCK_TIMEOUT,
			`Timed out acquiring conversation file lock: ${sessionId}`,
		);
	}
	return () => {
		releaseGate();
	};
}

function waitForPrevious(previous: Promise<void>, timeoutMs: number): Promise<boolean> {
	return new Promise((resolveWait) => {
		let settled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const finish = (acquired: boolean) => {
			if (settled) return;
			settled = true;
			if (timer !== undefined) clearTimeout(timer);
			resolveWait(acquired);
		};
		timer = setTimeout(() => finish(false), timeoutMs);
		previous.then(
			() => finish(true),
			() => finish(true),
		);
	});
}

async function isStaleLock(
	path: string,
	staleAfterMs: number,
	isProcessAlive: (pid: number) => boolean,
): Promise<boolean> {
	let raw: string;
	let mtimeMs: number;
	try {
		raw = await readFile(path, "utf8");
		mtimeMs = (await stat(path)).mtimeMs;
	} catch (error) {
		// 锁已经释放（或刚好被别的等待方回收）：本次可直接重试，不必再退避。
		if (nodeErrorCode(error) === "ENOENT") return true;
		throw error;
	}
	const owner = parseLockOwner(raw);
	if (owner && owner.hostname === currentHostname) {
		if (!isProcessAlive(owner.pid)) return true;
		if (owner.pid === process.pid && !liveLockTokens.has(owner.token)) return true;
	}
	return Date.now() - mtimeMs >= staleAfterMs;
}

/** 兼容旧格式（纯 token 文本）与新格式（JSON owner 元数据）。 */
function parseLockOwner(raw: string): ConversationFileLockOwner | undefined {
	const text = raw.trim();
	if (!text.startsWith("{")) return undefined;
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return undefined;
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	const record = value as Record<string, unknown>;
	const { token, pid, hostname: ownerHostname, createdAt } = record;
	if (typeof token !== "string" || token.length === 0) return undefined;
	if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
	if (typeof ownerHostname !== "string" || ownerHostname.length === 0) return undefined;
	if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return undefined;
	return { token, pid, hostname: ownerHostname, createdAt };
}

function lockTokenOf(raw: string): string | undefined {
	const owner = parseLockOwner(raw);
	if (owner) return owner.token;
	const token = raw.trim();
	return token.length > 0 ? token : undefined;
}
