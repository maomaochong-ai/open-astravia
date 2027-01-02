import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { SessionHistoryInfo } from "@astravia/runtime-core";

/**
 * 侧栏列表摘要的跨进程索引。
 *
 * 摘要只能靠「整份文件读入 + 全量投影」算出来（见 projectSessionFileInfo），20 MB 的会话
 * 要两秒上下，而这笔开销每个进程都要重付一次——`sessionInfoCache` 活在内存里，重启即失效。
 * 相比之下摘要本身只有几个字段，把它连同 (size, mtime, ino) 落一个文件，重启后只花一次 stat
 * 就能还原列表，应用更新也不会清掉它（位置在 `~/.astravia` 而不是 `versions/<v>`）。
 *
 * 这里是纯缓存：删掉文件、读到坏数据都只退回「重新解析」，不影响任何持久化格式。
 */
const SESSION_INFO_INDEX_SCHEMA_VERSION = 1;
const SESSION_INFO_INDEX_ENTRY_LIMIT = 1000;
const DEFAULT_FLUSH_DELAY_MS = 1500;

export interface SessionHistoryInfoFileStats {
	readonly size: number;
	readonly mtimeMs: number;
	readonly ino: number;
}

interface SessionInfoIndexRecord {
	readonly key: string;
	readonly path: string;
	readonly size: number;
	readonly mtimeMs: number;
	readonly ino: number;
	readonly info: SessionHistoryInfo;
}

/**
 * 会话目录只认这个窄接口：读写时机由 catalog 决定，落盘格式与生命周期归实现方。
 */
export interface SessionInfoIndexPort {
	/** 只在内存缓存未命中时调用；返回 `undefined` 表示需要重新计算。 */
	lookup(key: string, stats: SessionHistoryInfoFileStats): SessionHistoryInfo | undefined;
	remember(key: string, path: string, stats: SessionHistoryInfoFileStats, info: SessionHistoryInfo): void;
	forget(sessionPath: string): void;
	/**
	 * 列完目录后清掉该目录里磁盘上已不存在的记录。
	 *
	 * 会话被外部删除（不经宿主 deleteSessionArtifacts）时不会触发 forget；若不在下次
	 * 列目录时收拾，旧摘要会一直占着索引条目直到被 LRU 挤掉。
	 */
	retainDirectory(directory: string, existingSessionPaths: ReadonlySet<string>): void;
}

export interface FileSessionInfoIndexOptions {
	readonly filePath: string;
	readonly flushDelayMs?: number;
	readonly entryLimit?: number;
}

export interface FileSessionInfoIndex extends SessionInfoIndexPort {
	/** 立即落盘；等待中的防抖写入会被取消。 */
	flush(): void;
	/** 丢弃内存状态；下次访问时重新读盘。测试与诊断用。 */
	reset(): void;
}

export function createFileSessionInfoIndex(options: FileSessionInfoIndexOptions): FileSessionInfoIndex {
	return new SessionInfoIndexStore(options);
}

class SessionInfoIndexStore implements FileSessionInfoIndex {
	private readonly filePath: string;
	private readonly flushDelayMs: number;
	private readonly entryLimit: number;
	private records: Map<string, SessionInfoIndexRecord> | undefined;
	private dirty = false;
	private timer: NodeJS.Timeout | undefined;
	/** 每次写入递增；异步写完成前若版本已变，就不再 rename（让更新的一次赢）。 */
	private version = 0;
	private asyncFlushInFlight = false;

	constructor(options: FileSessionInfoIndexOptions) {
		this.filePath = options.filePath;
		this.flushDelayMs = options.flushDelayMs ?? DEFAULT_FLUSH_DELAY_MS;
		this.entryLimit = options.entryLimit ?? SESSION_INFO_INDEX_ENTRY_LIMIT;
	}

	lookup(key: string, stats: SessionHistoryInfoFileStats): SessionHistoryInfo | undefined {
		const record = this.load().get(key);
		if (!record) return undefined;
		if (record.size !== stats.size || record.mtimeMs !== stats.mtimeMs) return undefined;
		// 文件被换掉但大小与时间戳恰好相同：inode 不同就是别的文件，不能沿用旧摘要。
		if (record.ino !== 0 && stats.ino !== 0 && record.ino !== stats.ino) return undefined;
		return record.info;
	}

	remember(key: string, path: string, stats: SessionHistoryInfoFileStats, info: SessionHistoryInfo): void {
		const records = this.load();
		records.delete(key);
		records.set(key, {
			key,
			path,
			size: stats.size,
			mtimeMs: stats.mtimeMs,
			ino: stats.ino,
			info,
		});
		// Map 的迭代顺序就是写入顺序：超限时丢最早写入的那条。
		for (const oldest of records.keys()) {
			if (records.size <= this.entryLimit) break;
			records.delete(oldest);
		}
		this.scheduleFlush();
	}

	forget(sessionPath: string): void {
		const records = this.load();
		for (const key of records.keys()) {
			// key 的构造见 catalog 的 sessionInfoCacheKey：`<path>\n<fallbackCwd>`。
			if (key.slice(0, sessionPath.length) === sessionPath && key.charAt(sessionPath.length) === "\n") {
				records.delete(key);
			}
		}
		this.scheduleFlush();
	}

	retainDirectory(directory: string, existingSessionPaths: ReadonlySet<string>): void {
		const resolvedDirectory = resolve(directory);
		const records = this.load();
		let changed = false;
		for (const [key, record] of records) {
			if (dirname(record.path) !== resolvedDirectory) continue;
			if (existingSessionPaths.has(record.path)) continue;
			records.delete(key);
			changed = true;
		}
		if (changed) this.scheduleFlush();
	}

	flush(): void {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = undefined;
		}
		if (!this.dirty) return;
		const records = this.records;
		this.dirty = false;
		if (!records) return;
		const version = ++this.version;
		const payload = JSON.stringify({
			schemaVersion: SESSION_INFO_INDEX_SCHEMA_VERSION,
			records: [...records.values()],
		});
		const temporaryPath = `${this.filePath}.tmp`;
		try {
			mkdirSync(dirname(this.filePath), { recursive: true });
			writeFileSync(temporaryPath, payload, "utf8");
			if (this.version === version) renameSync(temporaryPath, this.filePath);
		} catch {
			// 缓存写不进去（只读盘、被占用）只影响下次启动的速度，不能让它冒到列表调用方。
			// 这一批标记为脏：下一次 remember 会重新排一次写盘，不会把已算好的摘要白白丢掉。
			this.dirty = true;
		}
	}

	reset(): void {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = undefined;
		}
		this.records = undefined;
		this.dirty = false;
	}

	private scheduleFlush(): void {
		this.dirty = true;
		if (this.timer) return;
		this.timer = setTimeout(() => {
			this.timer = undefined;
			// 防抖到期后走异步写：这一写入落在侧栏刷新的同一条主线程上，同步写盘会
			// 直接变成一次卡顿尖峰（1000 条记录的 JSON 不小）。
			void this.flushAsync();
		}, this.flushDelayMs);
		// 侧栏已经画完了，别为一个缓存写盘拖住进程退出。
		this.timer.unref?.();
	}

	/** 异步落盘；并发调用会合并成一次，写入期间又有新记录时再排一轮。 */
	private async flushAsync(): Promise<void> {
		if (this.asyncFlushInFlight) return;
		this.asyncFlushInFlight = true;
		try {
			while (this.dirty) {
				const records = this.records;
				if (!records) return;
				this.dirty = false;
				const version = ++this.version;
				const payload = JSON.stringify({
					schemaVersion: SESSION_INFO_INDEX_SCHEMA_VERSION,
					records: [...records.values()],
				});
				const temporaryPath = `${this.filePath}.tmp`;
				try {
					await mkdir(dirname(this.filePath), { recursive: true });
					await writeFile(temporaryPath, payload, "utf8");
					// 期间又一次 flush 已经写入更新的内容：这次就不覆盖它了。
					if (this.version === version) await rename(temporaryPath, this.filePath);
				} catch {
					this.dirty = true;
					return;
				}
			}
		} finally {
			this.asyncFlushInFlight = false;
		}
	}

	private load(): Map<string, SessionInfoIndexRecord> {
		this.records ??= readRecords(this.filePath);
		return this.records;
	}
}

function readRecords(filePath: string): Map<string, SessionInfoIndexRecord> {
	const records = new Map<string, SessionInfoIndexRecord>();
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(filePath, "utf8"));
	} catch {
		// 没有索引（首次运行）或内容被破坏：都当作空索引，宁可慢一次也不要报错。
		return records;
	}
	const entries = isRecord(parsed) ? parsed.records : undefined;
	if (!isRecord(parsed) || parsed.schemaVersion !== SESSION_INFO_INDEX_SCHEMA_VERSION) return records;
	if (!Array.isArray(entries)) return records;
	for (const entry of entries) {
		const record = toRecord(entry);
		if (record) records.set(record.key, record);
	}
	return records;
}

function toRecord(value: unknown): SessionInfoIndexRecord | undefined {
	if (!isRecord(value)) return undefined;
	const { key, path, size, mtimeMs, ino, info } = value;
	if (typeof key !== "string" || typeof path !== "string") return undefined;
	if (!isFiniteNumber(size) || !isFiniteNumber(mtimeMs) || !isFiniteNumber(ino)) return undefined;
	const parsedInfo = toInfo(info);
	if (!parsedInfo) return undefined;
	return { key, path, size, mtimeMs, ino, info: parsedInfo };
}

function toInfo(value: unknown): SessionHistoryInfo | undefined {
	if (!isRecord(value)) return undefined;
	const { id, path, cwd, firstMessage, modifiedAt } = value;
	if (typeof id !== "string" || typeof path !== "string") return undefined;
	if (typeof cwd !== "string" || typeof firstMessage !== "string") return undefined;
	if (!isFiniteNumber(modifiedAt)) return undefined;
	return value as unknown as SessionHistoryInfo;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}
