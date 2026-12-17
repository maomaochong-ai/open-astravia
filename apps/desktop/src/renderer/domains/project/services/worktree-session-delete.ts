import type { DesktopWorktreesApi } from "@preload/api-types/worktrees";
import type { SessionWorktree } from "@/shared/worktrees-ipc";

interface DeletableSession {
	readonly path: string;
	readonly cwd: string;
}

/**
 * 删除会话时能不能顺带删掉它的 worktree（ADR-0172）：只有 Astravia 建的（`managed`），
 * 而且没有别的会话还在里面运行。用户自己建的 worktree 一律不提供。
 */
export async function deletableWorktree(
	session: DeletableSession,
	siblings: readonly DeletableSession[],
): Promise<SessionWorktree | null> {
	if (siblings.some((other) => other.path !== session.path && other.cwd === session.cwd)) return null;
	const worktree = await window.astravia.worktrees.describeSession(session.cwd).catch(() => null);
	return worktree?.managed ? worktree : null;
}

function inside(root: string, cwd: string): boolean {
	const base = root.replace(/[\\/]+$/, "");
	return cwd === base || cwd.startsWith(`${base}/`) || cwd.startsWith(`${base}\\`);
}

/**
 * 删掉一个已删除 worktree 里的会话之后，里面再没有别的会话，快照就没人会用了，一并丢掉。
 * `remaining` 是删除之后还在的会话。
 */
export async function discardSnapshotIfUnused(
	api: DesktopWorktreesApi,
	sessionCwd: string,
	remaining: readonly { readonly cwd: string }[],
): Promise<void> {
	const snapshot = await api.describeSnapshot(sessionCwd).catch(() => null);
	if (!snapshot) return;
	if (remaining.some((session) => inside(snapshot.worktreePath, session.cwd))) return;
	await api.discardSnapshot(snapshot.worktreePath).catch(() => undefined);
}
