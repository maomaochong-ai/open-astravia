import { randomUUID } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { open, readFile, rm, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { CONVERSATION_STORAGE_ERROR_CODES, ConversationStorageError } from "@astravia/runtime-storage/conversation";
import { nodeErrorCode } from "./node-error-code.js";

/**
 * 拿锁的超时预算。
 *
 * 10s×50ms 原本是 1 秒：大会话上一次 append 持锁就能超过 1 秒，于是任何并发的
 * 创建 / 恢复都会直接失败（用户看到的是“点发送没反应”）。总预算放到 10 秒，
 * 退避从 10ms 递增到 200ms 封顶：短竞争仍尽快拿到，长写不再把等待方打挂。
 */
const FILE_LOCK_RETRY_COUNT = 60;
const FILE_LOCK_RETRY_DELAY_MS = 10;
const FILE_LOCK_RETRY_DELAY_MAX_MS = 200;
const FILE_LOCK_STALE_MS = 5 * 60 * 1000;

export async function acquireConversationFileLock(path: string, sessionId: string): Promise<() => Promise<void>> {
	const token = randomUUID();
	for (let attempt = 0; attempt < FILE_LOCK_RETRY_COUNT; attempt += 1) {
		let handle: FileHandle | undefined;
		try {
			handle = await open(path, "wx");
			await handle.writeFile(token, "utf8");
			await handle.close();
			handle = undefined;
			return async () => {
				try {
					if ((await readFile(path, "utf8")) === token) await rm(path, { force: true });
				} catch (error) {
					if (nodeErrorCode(error) !== "ENOENT") throw error;
				}
			};
		} catch (error) {
			await handle?.close();
			if (nodeErrorCode(error) !== "EEXIST") throw error;
			if (await isStaleLock(path)) {
				await rm(path, { force: true });
				continue;
			}
			// 指数式退避封顶 200ms：前几次快速重试给短竞争，长写不会把等待方叠成高频轮询。
			await delay(Math.min(FILE_LOCK_RETRY_DELAY_MS * 2 ** Math.min(attempt, 5), FILE_LOCK_RETRY_DELAY_MAX_MS));
		}
	}
	throw new ConversationStorageError(
		CONVERSATION_STORAGE_ERROR_CODES.WRITE_LOCK_TIMEOUT,
		`Timed out acquiring conversation file lock: ${sessionId}`,
	);
}

async function isStaleLock(path: string): Promise<boolean> {
	try {
		return Date.now() - (await stat(path)).mtimeMs >= FILE_LOCK_STALE_MS;
	} catch (error) {
		if (nodeErrorCode(error) === "ENOENT") return false;
		throw error;
	}
}
