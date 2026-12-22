import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";
import {
	emptySessionArchives,
	parseSessionArchives,
	removeSessionArchives,
	type SessionArchives,
	serializeSessionArchives,
	setSessionArchived,
} from "../../shared/session-archives.js";
import { pinSession } from "./session-pins-store.js";

/**
 * 会话归档仓库：~/.astravia/desktop-app/session-archives.json 的单一写者。
 *
 * 侧边栏和配对的手机都经由这里读取，所以两边看到同一份归档状态。启动读一次进
 * 内存，之后所有变更改内存再原子落盘；写入同步、中间没有 await，「读-改-写」
 * 不存在交错窗口。
 */

const DEFAULT_PATH = join(getAstraviaHomePath(), "desktop-app", "session-archives.json");

let cache: SessionArchives | null = null;
let cachePath = DEFAULT_PATH;
const listeners = new Set<(archives: SessionArchives) => void>();

function read(filePath: string): SessionArchives {
	if (!existsSync(filePath)) return emptySessionArchives();
	try {
		return parseSessionArchives(JSON.parse(readFileSync(filePath, "utf-8")) as unknown);
	} catch {
		return emptySessionArchives();
	}
}

function snapshot(filePath: string): SessionArchives {
	if (cache === null || cachePath !== filePath) {
		cachePath = filePath;
		cache = read(filePath);
	}
	return cache;
}

function commit(filePath: string, next: SessionArchives): SessionArchives {
	const current = snapshot(filePath);
	if (next === current) return current;
	cache = next;
	try {
		atomicWriteJSON(filePath, serializeSessionArchives(next));
	} catch {
		// 落盘失败时保留内存态，避免界面回滚到旧值；下一次变更会重试写入。
	}
	for (const listener of listeners) listener(next);
	return next;
}

export function onSessionArchivesChanged(listener: (archives: SessionArchives) => void): () => void {
	listeners.add(listener);
	return () => void listeners.delete(listener);
}

export function listSessionArchives(filePath = DEFAULT_PATH): SessionArchives {
	return snapshot(filePath);
}

export interface ArchiveSessionOptions {
	filePath?: string;
	/** 归档时取消置顶；默认写入主进程 session-pins-store，测试可注入隔离路径或空函数。 */
	unpin?: (path: string) => void;
}

export function archiveSession(
	input: { path: string; archived: boolean; title?: string },
	options: string | ArchiveSessionOptions = DEFAULT_PATH,
): SessionArchives {
	const filePath = typeof options === "string" ? options : (options.filePath ?? DEFAULT_PATH);
	const unpin =
		typeof options === "string"
			? (path: string) => void pinSession({ path, pinned: false })
			: (options.unpin ?? ((path: string) => void pinSession({ path, pinned: false })));
	const current = snapshot(filePath);
	if (!input.archived && !current.has(input.path)) return current;
	if (input.archived) {
		// 归档时自动取消置顶；取消归档后不自动恢复置顶。
		unpin(input.path);
	}
	return commit(filePath, setSessionArchived(current, input));
}

export function forgetSessionArchives(paths: readonly string[], filePath = DEFAULT_PATH): SessionArchives {
	return commit(filePath, removeSessionArchives(snapshot(filePath), paths));
}

/** 仅供测试：丢弃内存缓存，下次访问重新读盘。 */
export function resetSessionArchivesCache(): void {
	cache = null;
	cachePath = DEFAULT_PATH;
}
