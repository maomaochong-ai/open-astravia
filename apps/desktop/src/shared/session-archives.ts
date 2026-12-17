/**
 * 会话归档的纯领域模型。
 *
 * 归档按会话文件路径记录，不改动会话文件、消息记录或附件，只影响默认可见性。
 * 主进程仓库 `~/.astravia/desktop-app/session-archives.json` 是唯一写者，侧边栏与
 * 配对的手机都读它；这里只放不依赖 fs/electron 的纯函数，两个进程共用同一套语义。
 */

export const SESSION_ARCHIVES_SCHEMA_VERSION = 1;

/** 归档变更广播通道：主进程在每次写盘后推送最新快照。 */
export const SESSION_ARCHIVES_CHANGED_CHANNEL = "astravia:session-archives:changed";

/** 会话路径 → 归档时间（epoch ms），越新越靠前。 */
export type SessionArchives = ReadonlyMap<string, number>;

export interface SessionArchivesSnapshot {
	archives: ReadonlyArray<{ path: string; archivedAt: number }>;
}

export function emptySessionArchives(): SessionArchives {
	return new Map();
}

export function parseSessionArchives(value: unknown): Map<string, number> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return new Map();
	const input = value as { schemaVersion?: unknown; archives?: unknown };
	if (input.schemaVersion !== SESSION_ARCHIVES_SCHEMA_VERSION || !Array.isArray(input.archives)) return new Map();
	return readArchiveEntries(input.archives);
}

/** 快照（跨进程传输的形状）转回 Map；无效条目丢弃。 */
export function sessionArchivesFromSnapshot(snapshot: SessionArchivesSnapshot | undefined): Map<string, number> {
	return readArchiveEntries(Array.isArray(snapshot?.archives) ? snapshot.archives : []);
}

export function toSessionArchivesSnapshot(archives: SessionArchives): SessionArchivesSnapshot {
	return { archives: Array.from(archives, ([path, archivedAt]) => ({ path, archivedAt })) };
}

export function serializeSessionArchives(
	archives: SessionArchives,
): { schemaVersion: number } & SessionArchivesSnapshot {
	return { schemaVersion: SESSION_ARCHIVES_SCHEMA_VERSION, ...toSessionArchivesSnapshot(archives) };
}

/** 时钟不前进时新归档仍排在最前：归档时间单调递增。 */
export function setSessionArchived(
	current: SessionArchives,
	input: { path: string; archived: boolean; archivedAt?: number },
): Map<string, number> {
	const next = new Map(current);
	if (input.archived) {
		let latestArchive = 0;
		for (const archivedAt of current.values()) latestArchive = Math.max(latestArchive, archivedAt);
		next.set(input.path, input.archivedAt ?? Math.max(Date.now(), latestArchive + 1));
	} else next.delete(input.path);
	return next;
}

export function removeSessionArchives(current: SessionArchives, paths: Iterable<string>): SessionArchives {
	let next: Map<string, number> | undefined;
	for (const path of paths) {
		if (!current.has(path)) continue;
		next ??= new Map(current);
		next.delete(path);
	}
	return next ?? current;
}

function readArchiveEntries(entries: readonly unknown[]): Map<string, number> {
	const archives = new Map<string, number>();
	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
		const path = Reflect.get(entry, "path");
		const archivedAt = Reflect.get(entry, "archivedAt");
		if (typeof path !== "string" || path.trim().length === 0) continue;
		if (typeof archivedAt !== "number" || !Number.isFinite(archivedAt) || archivedAt <= 0) continue;
		archives.set(path, archivedAt);
	}
	return archives;
}
