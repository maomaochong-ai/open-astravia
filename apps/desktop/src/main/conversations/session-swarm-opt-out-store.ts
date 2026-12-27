import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { atomicWriteJSONAsync } from "@astravia/toolkit/atomic-write";

/**
 * 会话级「不用蜂巢」的落盘位置：与会话文件同目录的一份 sessionId → true 索引。
 * 和会话的工作模式索引放在同一处，删项目 / 清会话目录时一并消失。
 */
const STORE_FILE_NAME = "swarm-opt-out.json";

export function resolveSwarmOptOutStorePath(sessionPath: string): string {
	return join(dirname(sessionPath), STORE_FILE_NAME);
}

function sessionKey(sessionPath: string): string {
	return basename(sessionPath).replace(/\.jsonl$/i, "");
}

async function readStore(storePath: string): Promise<Record<string, true>> {
	try {
		const raw: unknown = JSON.parse(await readFile(storePath, "utf8"));
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
		const result: Record<string, true> = {};
		for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
			if (value === true) result[key] = true;
		}
		return result;
	} catch {
		return {};
	}
}

/** 该会话是否在创建时明确选择了「不用蜂巢」；没有记录返回 false。 */
export async function readSessionSwarmOptOut(sessionPath: string): Promise<boolean> {
	const store = await readStore(resolveSwarmOptOutStorePath(sessionPath));
	return store[sessionKey(sessionPath)] === true;
}

/** 固化该会话「不用蜂巢」的选择；只写不删，打开旧会话不会改变用户的选择。 */
export async function recordSessionSwarmOptOut(sessionPath: string): Promise<void> {
	const storePath = resolveSwarmOptOutStorePath(sessionPath);
	const store = await readStore(storePath);
	const key = sessionKey(sessionPath);
	if (store[key] === true) return;
	await atomicWriteJSONAsync(storePath, { ...store, [key]: true });
}
