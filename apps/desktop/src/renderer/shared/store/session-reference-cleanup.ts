import type { getDefaultStore } from "jotai";
import { lastActiveSessionAtom } from "./chat-atoms";
import { forgetRemovedConversationPaths, spacesAtom } from "./spaces";

type JotaiStore = ReturnType<typeof getDefaultStore>;

function normalizeDirectoryPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/\/+$/, "");
}

function isInsideDirectory(path: string, normalizedDirectory: string): boolean {
	const normalizedPath = normalizeDirectoryPath(path);
	return normalizedPath === normalizedDirectory || normalizedPath.startsWith(`${normalizedDirectory}/`);
}

/**
 * 会话被删除后，清掉仍指向它的持久化入口（空间记住的位置、刷新后恢复的当前会话），
 * 避免下次启动或切空间时拿旧路径去 session.create，弹出「对话没能打开」。
 */
export function forgetRemovedSessionReferences(store: JotaiStore, sessionPaths: Iterable<string>): void {
	const paths = new Set(sessionPaths);
	if (paths.size === 0) return;
	store.set(spacesAtom, (state) => forgetRemovedConversationPaths(state, paths));
	const lastActive = store.get(lastActiveSessionAtom);
	if (lastActive && paths.has(lastActive.sessionPath)) store.set(lastActiveSessionAtom, null);
}

/** 整个会话工作目录被回收（如设置页把它移到废纸篓）时，按目录清掉残留引用。 */
export function forgetRemovedSessionReferencesInDirectory(store: JotaiStore, directory: string): void {
	const normalized = normalizeDirectoryPath(directory);
	if (!normalized) return;
	store.set(spacesAtom, (state) => {
		const paths = new Set<string>();
		for (const location of Object.values(state.locations)) {
			if (location.kind === "conversation" && isInsideDirectory(location.cwd, normalized)) {
				paths.add(location.path);
			}
		}
		return forgetRemovedConversationPaths(state, paths);
	});
	const lastActive = store.get(lastActiveSessionAtom);
	if (lastActive && isInsideDirectory(lastActive.cwd, normalized)) store.set(lastActiveSessionAtom, null);
}
