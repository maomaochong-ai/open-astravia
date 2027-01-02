import { createHash, type Hash, randomUUID } from "node:crypto";
import { closeSync, type Dirent, openSync, readFileSync, readSync, statSync } from "node:fs";
import { type FileHandle, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
	HistoryEntry,
	ProjectInfo,
	RuntimeSessionCatalog,
	RuntimeSessionFileHistoryReader,
	SessionHistoryInfo,
} from "@astravia/runtime-core";
import {
	type ConversationDocument,
	type ConversationHistoryProjection,
	projectConversationDocumentHistory,
	projectConversationHistory,
} from "@astravia/runtime-core/conversation";
import {
	type ConversationOwnershipManager,
	isConversationFileHeader,
	type ReadConversationFileHeader,
} from "@astravia/runtime-storage/conversation";
import {
	appendConversationFileText,
	applyConversationRecords,
	type ConversationFileParseAccumulator,
	conversationFileFromAccumulator,
	createConversationFileParseAccumulator,
	documentFromFile,
	encodeConversationSessionId,
	parseConversationFile,
} from "./conversation-file-codec.js";
import { acquireConversationFileLock } from "./conversation-file-lock.js";
import { resolveSessionIdFromPath } from "./conversation-file-path.js";
import { FileConversationOwnershipManager } from "./conversation-ownership-lease.js";
import { FileConversationRepository } from "./file-conversation-repository.js";
import { requestHistoryParse } from "./history-parse-worker-pool.js";
import { nodeErrorCode } from "./node-error-code.js";
import type { SessionInfoIndexPort } from "./session-info-index.js";

const CONVERSATION_FILE_SUFFIX = ".conversation.jsonl";
/** 与 renderer 的 NO_MESSAGES_SENTINEL 同值：那里靠它判定“还没取到可用标题”。 */
const NO_MESSAGES_PLACEHOLDER = "(no messages)";
const CONVERSATION_HEADER_READ_BYTES = 64 * 1024;
const LAST_MESSAGE_PREVIEW_LENGTH = 120;

interface CachedSessionHistoryInfo {
	readonly size: number;
	readonly mtimeMs: number;
	readonly info: SessionHistoryInfo;
}
const SESSION_INFO_CACHE_LIMIT = 512;
/** 一次会话列表同时读入/解析的文件数上限；解析本身由线程池并行。 */
const SESSION_LIST_READ_CONCURRENCY = 8;

export async function mapWithConcurrency<T, R>(
	items: readonly T[],
	concurrency: number,
	mapper: (item: T) => Promise<R>,
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	const worker = async (): Promise<void> => {
		while (true) {
			const index = next;
			next += 1;
			if (index >= items.length) return;
			results[index] = await mapper(items[index] as T);
		}
	};
	await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () => worker()));
	return results;
}
/**
 * `SessionHistoryInfo` 只能靠「整份文件读入 + 全量投影」算出来，而列表在每个 Turn 边界都会重列一次。
 * 记住上一份结果，文件大小与 mtime 都没变时只 stat：多会话并发时不再反复解析几 MB 的会话。
 */
const sessionInfoCache = new Map<string, CachedSessionHistoryInfo>();

/**
 * 完整历史投影的缓存。
 *
 * 一次切换会话至少读两遍同一个文件（预览走 viewer、随后 Runtime attach 再读一遍），
 * 而单次「读入 + 解析 + 投影」在 4 MB 会话上要 300 ms 以上，且全程占着主进程事件循环——
 * 用户看到的就是切换会话时整个界面停顿。会话文件是只追加的，大小与 mtime 不变即内容不变，
 * 所以按这两个值命中即可跳过重复解析。
 *
 * 上限按条目数控制：一份几 MB 的历史投影后是几十 MB 级的对象图，留太多会自己变成内存问题。
 */
const HISTORY_CACHE_LIMIT = 12;
/**
 * 缓存同时受文件字节预算约束：条目数只是粗限，真正决定内存的是会话有多大。
 * 一份 3–4 MB 的会话投影成对象图后约 10–20 MB，预算按「已缓存会话的文件字节」计，
 * 这样小会话能多留几份、大会话只留一两份。
 */
const HISTORY_CACHE_BYTE_BUDGET = 16 * 1024 * 1024;
/**
 * 单份会话超过该大小就不再常驻历史缓存。
 *
 * 历史投影后的对象图（文档、累加器、历史条目）通常是原始文件大小的数倍，而且条目
 * 数上限为「至少保留一份」会放行任意大的单文件：一份几十 MB 的旧会话就能让主进程
 * 常驻上百 MB 堆内存。超过上限的会话照常读取，只是不进缓存。
 */
const HISTORY_CACHE_MAX_ENTRY_BYTES = 8 * 1024 * 1024;
let historyCacheBytes = 0;
interface CachedSessionHistory {
	readonly history: readonly HistoryEntry[];
	readonly mtimeNs: bigint;
	readonly size: bigint;
	readonly ino: bigint;
	/**
	 * 已投影的文档与继续追加的解析状态。
	 *
	 * 解析 worker 只回传历史，那份缓存没有这部分，只能命中「文件未变」，变长时回退整份解析。
	 */
	readonly projection?: {
		readonly sessionId: string;
		readonly document: ConversationDocument;
		readonly accumulator: ConversationFileParseAccumulator;
		/** `accumulator.records` 里已经并入 `document` 的条数。 */
		readonly appliedRecords: number;
		/** 上一次历史投影，供文件追加后只投影新增分支节点。 */
		readonly historyProjection: ConversationHistoryProjection;
		/** 已并入缓存的完整文件前缀摘要；文件变长但前缀被改写时不能继续增量。 */
		readonly prefixDigest: string;
		readonly prefixHash: Hash;
	};
}

/** 整份解析的结果；缓存需要它的全部组成部分，不只是历史。 */
interface ProjectedSessionFile {
	readonly history: HistoryEntry[];
	readonly historyProjection: ConversationHistoryProjection;
	readonly sessionId: string;
	readonly document: ConversationDocument;
	readonly accumulator: ConversationFileParseAccumulator;
	readonly appliedRecords: number;
	readonly prefixDigest: string;
	readonly prefixHash: Hash;
}
/** 列表摘要所需的最小投影视图：会话身份、文档（标题与父子关系）与历史（首尾消息）。 */
interface CachedProjectionView {
	readonly history: readonly HistoryEntry[];
	readonly sessionId: string;
	readonly document: ConversationDocument;
}

const historyCache = new Map<string, CachedSessionHistory>();

function forgetCachedHistory(path: string): void {
	const cached = historyCache.get(path);
	if (!cached) return;
	historyCacheBytes -= Number(cached.size);
	historyCache.delete(path);
}

function readCachedHistory(path: string): { history: HistoryEntry[] } | undefined {
	const cached = historyCache.get(path);
	if (!cached) return undefined;
	let stats: { size: bigint; mtimeNs: bigint; ino: bigint };
	try {
		stats = statSyncBigInt(path);
	} catch {
		return undefined;
	}
	// 文件长到超过常驻上限：丢掉旧条目，本次照常整份读取但不回填缓存。
	if (Number(stats.size) > HISTORY_CACHE_MAX_ENTRY_BYTES) {
		forgetCachedHistory(path);
		return undefined;
	}
	if (stats.size === cached.size && stats.mtimeNs === cached.mtimeNs) {
		// 命中也要交出独立的数组：调用方只读单个条目，但不该被允许原地重排缓存里的顺序。
		return { history: [...cached.history] };
	}
	// 会话文件只追加写：同一个文件变长时只解析新增的整行。
	if (stats.ino === cached.ino && stats.size > cached.size) {
		const extended = extendCachedHistory(path, cached, stats);
		if (extended) return { history: [...extended.history] };
	}
	return undefined;
}

/**
 * 命中缓存里那份可继续增量的文档投影。
 *
 * 列表只要摘要，但摘要的标题来自文档里的 `session.name.set`：只靠文件头与尾部读不出来，
 * 所以这里复用「打开会话」那条路已经投影好的文档，而不是把整份文件再解析一遍。
 */
function readCachedProjection(path: string): CachedProjectionView | undefined {
	const cached = historyCache.get(path);
	if (!cached?.projection) return undefined;
	let stats: { size: bigint; mtimeNs: bigint; ino: bigint };
	try {
		stats = statSyncBigInt(path);
	} catch {
		return undefined;
	}
	if (Number(stats.size) > HISTORY_CACHE_MAX_ENTRY_BYTES) {
		forgetCachedHistory(path);
		return undefined;
	}
	let entry: CachedSessionHistory | undefined;
	if (stats.size === cached.size && stats.mtimeNs === cached.mtimeNs) {
		entry = cached;
	} else if (stats.ino === cached.ino && stats.size > cached.size) {
		entry = extendCachedHistory(path, cached, stats);
	}
	const projection = entry?.projection;
	if (!entry || !projection) return undefined;
	return { history: entry.history, sessionId: projection.sessionId, document: projection.document };
}

/**
 * 在缓存投影上叠加文件新增的整行。
 *
 * 读到的末尾不满一行时保留缓存等下次写入（返回原缓存）；新增内容校验不过（序号不对、被整份改写、
 * 切换了文件）返回 undefined，由调用方回退整份解析。
 */
function extendCachedHistory(
	path: string,
	cached: CachedSessionHistory,
	stats: { size: bigint; mtimeNs: bigint; ino: bigint },
): CachedSessionHistory | undefined {
	const projection = cached.projection;
	// 没有文档投影（解析 worker 缓存的历史）时无法接着增量。
	if (!projection) return undefined;
	// 同 inode 且变长不足以证明是追加：整份覆盖写入也可能保留 inode 并让文件更大。
	if (!prefixMatchesSync(path, Number(cached.size), projection.prefixDigest)) return undefined;
	const appendedBytes = Number(stats.size - cached.size);
	const buffer = Buffer.alloc(appendedBytes);
	let bytesRead: number;
	try {
		const descriptor = openSync(path, "r");
		try {
			bytesRead = readSync(descriptor, buffer, 0, buffer.length, Number(cached.size));
		} finally {
			closeSync(descriptor);
		}
	} catch {
		return undefined;
	}
	const lastNewline = buffer.lastIndexOf(0x0a, bytesRead - 1);
	// 还没写完整行：保持原缓存，下次写入再读。
	if (lastNewline < 0) return cached;
	const complete = buffer.subarray(0, lastNewline + 1);
	// 累加器是可变状态，失败时不能污染缓存里的那份。
	const accumulator: ConversationFileParseAccumulator = {
		...projection.accumulator,
		records: [...projection.accumulator.records],
		eventRecords: [...projection.accumulator.eventRecords],
		documentEntryIds: new Set(projection.accumulator.documentEntryIds),
	};
	try {
		appendConversationFileText(accumulator, complete.toString("utf8"), projection.sessionId);
	} catch {
		return undefined;
	}
	const added = accumulator.records.slice(projection.appliedRecords);
	const document = applyConversationRecords(projection.sessionId, projection.document, added);
	const historyProjection = projectConversationHistory(document, projection.historyProjection);
	const prefixHash = projection.prefixHash.copy();
	prefixHash.update(complete);
	const prefixDigest = prefixHash.copy().digest("hex");
	const extended: CachedSessionHistory = {
		history: historyProjection.history,
		// 只并入了一部分新增字节时，让下次的身份比较必然不等，从新的偏移继续读。
		mtimeNs: complete.length === appendedBytes ? stats.mtimeNs : 0n,
		size: cached.size + BigInt(complete.length),
		ino: cached.ino,
		projection: {
			sessionId: projection.sessionId,
			document,
			accumulator,
			appliedRecords: accumulator.records.length,
			historyProjection,
			prefixDigest,
			prefixHash,
		},
	};
	writeCachedHistory(path, extended);
	return extended;
}

const PREFIX_HASH_CHUNK_BYTES = 1024 * 1024;

/** 校验缓存覆盖的文件前缀是否仍与解析时一致。 */
function prefixMatchesSync(path: string, length: number, expectedDigest: string): boolean {
	if (!Number.isSafeInteger(length) || length < 0) return false;
	let descriptor: number | undefined;
	try {
		descriptor = openSync(path, "r");
		const hash = createHash("sha256");
		const buffer = Buffer.allocUnsafe(Math.min(PREFIX_HASH_CHUNK_BYTES, Math.max(1, length)));
		let position = 0;
		while (position < length) {
			const bytesRead = readSync(descriptor, buffer, 0, Math.min(buffer.length, length - position), position);
			if (bytesRead <= 0) return false;
			hash.update(buffer.subarray(0, bytesRead));
			position += bytesRead;
		}
		return hash.digest("hex") === expectedDigest;
	} catch {
		return false;
	} finally {
		if (descriptor !== undefined) closeSync(descriptor);
	}
}

function writeCachedHistory(path: string, entry: CachedSessionHistory): void {
	if (historyCache.has(path)) {
		historyCacheBytes -= Number(historyCache.get(path)?.size ?? 0n);
		historyCache.delete(path);
	}
	if (Number(entry.size) > HISTORY_CACHE_MAX_ENTRY_BYTES) return;
	historyCache.set(path, entry);
	historyCacheBytes += Number(entry.size);
	// 先按条目数上限，再按字节预算：两次裁剪都只丢最久未用的那一份。
	while (
		historyCache.size > HISTORY_CACHE_LIMIT ||
		(historyCacheBytes > HISTORY_CACHE_BYTE_BUDGET && historyCache.size > 1)
	) {
		const oldest = historyCache.keys().next();
		if (oldest.done) break;
		historyCacheBytes -= Number(historyCache.get(oldest.value)?.size ?? 0n);
		historyCache.delete(oldest.value);
	}
}

/** 把整份解析结果与当前文件身份一并入缓存。 */
function cacheProjectedFile(path: string, projected: ProjectedSessionFile): void {
	let stats: { size: bigint; mtimeNs: bigint; ino: bigint };
	try {
		stats = statSyncBigInt(path);
	} catch {
		return;
	}
	writeCachedHistory(path, {
		history: projected.history,
		size: stats.size,
		mtimeNs: stats.mtimeNs,
		ino: stats.ino,
		projection: {
			sessionId: projected.sessionId,
			document: projected.document,
			accumulator: projected.accumulator,
			appliedRecords: projected.appliedRecords,
			historyProjection: projected.historyProjection,
			prefixDigest: projected.prefixDigest,
			prefixHash: projected.prefixHash,
		},
	});
}

/** 只有历史（解析 worker 的产物）：只能命中「文件未变」，变长时回退整份解析。 */
function cacheHistoryOnly(path: string, history: readonly HistoryEntry[]): void {
	let stats: { size: bigint; mtimeNs: bigint; ino: bigint };
	try {
		stats = statSyncBigInt(path);
	} catch {
		return;
	}
	writeCachedHistory(path, { history, size: stats.size, mtimeNs: stats.mtimeNs, ino: stats.ino });
}

function statSyncBigInt(path: string): { size: bigint; mtimeNs: bigint; ino: bigint } {
	const stats = statSync(path, { bigint: true, throwIfNoEntry: false });
	if (!stats) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
	// ino 用来区分「同一文件变长」与「被另一份文件换掉」：后者不能接着增量。
	return { size: stats.size, mtimeNs: stats.mtimeNs, ino: stats.ino };
}

/** 测试与诊断用：清空历史缓存，避免跨用例互相影响。 */
export function clearSessionHistoryCache(): void {
	historyCache.clear();
	historyCacheBytes = 0;
}

/** 测试与诊断用：清空列表摘要的内存缓存，用来验证摘要真的走了落盘索引。 */
export function clearSessionListSummaryCache(): void {
	sessionInfoCache.clear();
}
interface CachedSessionHeader {
	readonly size: number;
	readonly mtimeMs: number;
	readonly sessionId: string;
}
/**
 * 归属判定只需要知道「这个文件是谁的」，不必再读一遍内容；而 access 解析会对列表里每条会话各问一次。
 * 列表这一趟已经读过文件头，这里记住 (size, mtime) → sessionId，命中时只花一次 stat。
 */
const sessionHeaderCache = new Map<string, CachedSessionHeader>();

export interface RuntimeConversationSessionRoot {
	readonly cwd: string;
	readonly sessionDir: string;
}

export interface FileConversationRuntimeSessionCatalogOptions {
	readonly roots?: readonly RuntimeConversationSessionRoot[];
	readonly ownershipManager?: ConversationOwnershipManager;
	readonly artifactCleaner?: ConversationSessionArtifactCleaner;
	/** 跨进程复用列表摘要（见 session-info-index）；宿主不提供时行为与以前完全一致。 */
	readonly sessionInfoIndex?: SessionInfoIndexPort;
}

export interface ConversationSessionArtifactCleaner {
	deleteSessionArtifacts(sessionId: string): Promise<void>;
}

/** Native conversation 文件的离线目录与生命周期适配器。 */
export class FileConversationRuntimeSessionCatalog implements RuntimeSessionCatalog {
	private readonly roots: readonly RuntimeConversationSessionRoot[];
	private readonly ownershipManager: ConversationOwnershipManager;
	private readonly artifactCleaner: ConversationSessionArtifactCleaner | undefined;
	private readonly sessionInfoIndex: SessionInfoIndexPort | undefined;

	constructor(options: FileConversationRuntimeSessionCatalogOptions = {}) {
		this.roots = options.roots ?? [];
		this.ownershipManager = options.ownershipManager ?? new FileConversationOwnershipManager();
		this.artifactCleaner = options.artifactCleaner;
		this.sessionInfoIndex = options.sessionInfoIndex;
	}

	/**
	 * 归属口径必须和「会不会把这个文件列出来」一致。
	 *
	 * 文件头读不出来时，列表靠文件名还原 id 继续显示（见 {@link recoverDamagedSessionHistoryInfo}），
	 * 删除也靠文件名兜底（见 {@link resolveDeletableSessionId}）。如果这里只认完整可读的文件，
	 * 这类残档就会被 access 解析判成「无人认领」——宿主回填全 false，侧栏里既打不开也删不掉，
	 * 只能永远占着一行「未命名会话」。
	 */
	async ownsSession(sessionPath: string): Promise<boolean> {
		return (await resolveOwnedSessionId(sessionPath)) !== undefined;
	}

	async listProjects(): Promise<ProjectInfo[]> {
		const sessionsByCwd = new Map<string, Set<string>>();
		for (const root of this.roots) {
			const sessions = await this.listRoot(root.cwd, root.sessionDir);
			let paths = sessionsByCwd.get(root.cwd);
			if (!paths) {
				paths = new Set<string>();
				sessionsByCwd.set(root.cwd, paths);
			}
			for (const session of sessions) paths.add(resolve(session.path));
		}
		return Array.from(sessionsByCwd, ([cwd, paths]) => ({ cwd, sessionCount: paths.size }))
			.filter(({ sessionCount }) => sessionCount > 0)
			.sort((left, right) => left.cwd.localeCompare(right.cwd));
	}

	async listSessions(cwd: string, sessionDir?: string): Promise<SessionHistoryInfo[]> {
		const roots = sessionDir
			? [{ cwd, sessionDir }]
			: this.roots.filter((root) => resolve(root.cwd) === resolve(cwd));
		const lists = await Promise.all(roots.map((root) => this.listRoot(root.cwd, root.sessionDir)));
		const sessions = new Map<string, SessionHistoryInfo>();
		for (const list of lists) {
			for (const session of list) sessions.set(resolve(session.path), session);
		}
		return Array.from(sessions.values()).sort((left, right) => right.modifiedAt - left.modifiedAt);
	}

	/**
	 * 按路径只读一个会话的列表摘要，不扫描所在目录。
	 *
	 * 「最近打开 / 进行中」这类只关心几个已知路径的查询若走 listSessions，会把整个目录里每个
	 * 会话文件都完整解析一遍；这里复用与列表相同的摘要实现与缓存，读不出来或不是会话文件时返回 undefined。
	 */
	async describeSession(sessionPath: string, fallbackCwd: string): Promise<SessionHistoryInfo | undefined> {
		const path = resolve(sessionPath);
		if (!path.endsWith(CONVERSATION_FILE_SUFFIX)) return undefined;
		try {
			return await readListedSessionHistoryInfo(path, fallbackCwd, this.sessionInfoIndex);
		} catch {
			return undefined;
		}
	}

	async renameSession(sessionPath: string, name: string): Promise<void> {
		const path = resolve(sessionPath);
		await requireConversationHeader(path);
		const lease = await this.ownershipManager.acquire(path);
		const repository = new FileConversationRepository({ rootDir: dirname(path) });
		try {
			const header = await requireConversationHeader(path);
			if (repository.resolveConversationPath(header.sessionId) !== path) {
				throw new Error(`Conversation path does not match its session id: ${path}`);
			}
			await repository.execute(header.sessionId, null, { type: "session.name.set", name });
		} finally {
			await repository.close();
			await lease.release();
		}
	}

	async relocateSession(sessionPath: string, cwd: string): Promise<void> {
		const path = resolve(sessionPath);
		await requireConversationHeader(path);
		const lease = await this.ownershipManager.acquire(path);
		let releaseFileLock: (() => Promise<void>) | undefined;
		try {
			const header = await requireConversationHeader(path);
			releaseFileLock = await acquireConversationFileLock(`${path}.lock`, header.sessionId);
			const text = await readFile(path, "utf8");
			const newline = text.indexOf("\n");
			const record: unknown = JSON.parse(newline === -1 ? text : text.slice(0, newline));
			if (!isConversationFileHeader(record)) throw new Error(`Unsupported native conversation file: ${path}`);
			const next = `${JSON.stringify({ ...record, cwd })}${newline === -1 ? "" : text.slice(newline)}`;
			const temporary = `${path}.${randomUUID()}.tmp`;
			try {
				await writeFile(temporary, next, { encoding: "utf8", flag: "wx" });
				await rename(temporary, path);
			} catch (error) {
				await rm(temporary, { force: true });
				throw error;
			}
		} finally {
			await releaseFileLock?.();
			await lease.release();
		}
	}

	async deleteSessionArtifacts(sessionPath: string): Promise<void> {
		const path = resolve(sessionPath);
		const sessionId = await resolveDeletableSessionId(path);
		const lease = await this.ownershipManager.acquire(path);
		let releaseFileLock: (() => Promise<void>) | undefined;
		try {
			releaseFileLock = await acquireConversationFileLock(`${path}.lock`, sessionId);
			await this.artifactCleaner?.deleteSessionArtifacts(sessionId);
			await rm(join(dirname(path), `${encodeConversationSessionId(sessionId)}.snapshot.json`), {
				force: true,
			});
			// 未发送输入队列是独立 sidecar，主文件删掉后它会永久留在目录里；下一次恢复
			// 也可能把它当成某个新会话的待发队列。
			await rm(`${path}.queue.json`, { force: true });
			await rm(path, { force: true });
			forgetSessionCaches(path);
			this.sessionInfoIndex?.forget(path);
		} finally {
			await releaseFileLock?.();
			await lease.release();
		}
	}

	private async listRoot(cwd: string, sessionDir: string): Promise<SessionHistoryInfo[]> {
		let entries: Dirent<string>[];
		try {
			entries = await readdir(sessionDir, { withFileTypes: true });
		} catch (error) {
			if (nodeErrorCode(error) === "ENOENT") {
				this.sessionInfoIndex?.retainDirectory(sessionDir, new Set());
				return [];
			}
			throw error;
		}
		const entryList = entries.filter((entry) => entry.isFile() && entry.name.endsWith(CONVERSATION_FILE_SUFFIX));
		// 会话被外部删除时不会走 deleteSessionArtifacts，顺手在列目录时把落盘摘要一起收掉。
		this.sessionInfoIndex?.retainDirectory(
			sessionDir,
			new Set(entryList.map((entry) => resolve(join(sessionDir, entry.name)))),
		);
		// 一个项目可能有上百个会话：无界并发会让主进程同时读入大量文件、内存与事件循环一起抖。
		// 限制在固定并发内，线程池负责把解析摊到多个工作线程。
		const sessions = await mapWithConcurrency(entryList, SESSION_LIST_READ_CONCURRENCY, async (entry) => {
			const sessionPath = join(sessionDir, entry.name);
			try {
				return await readListedSessionHistoryInfo(sessionPath, cwd, this.sessionInfoIndex);
			} catch (error) {
				// 文件真的没了才是删除了。其它失败（比如另一写入者正在替换/追写，这一趟读不出完整文件）
				// 只是暂时读不到：返回上一次的结果，否则会话会从侧栏凭空消失。
				if (nodeErrorCode(error) === "ENOENT") return undefined;
				const cached = sessionInfoCache.get(sessionInfoCacheKey(resolve(sessionPath), cwd))?.info;
				if (cached) return cached;
				// 冷启动时还没有缓存：退到“只读文件头”的降级结果，而不是把会话藏起来。
				// 侧栏宁可少一条预览，也不能让用户以为会话被删了。
				return readDegradedSessionHistoryInfo(sessionPath, cwd);
			}
		});
		return sessions.filter(
			(session): session is SessionHistoryInfo => session !== undefined && !isInternalChildSession(session),
		);
	}
}

/**
 * 子代理（普通子代理与蜂巢工蜂）自己的会话记录不属于用户的对话列表：
 * 新记录落在父会话目录的 `.subagents` 下；旧版本误写进用户目录的记录以
 * `<subagent_task>` 任务块开头，也在这里一并隐藏，避免侧栏出现重复会话。
 */
function isInternalChildSession(session: SessionHistoryInfo): boolean {
	if (session.path.replaceAll("\\", "/").split("/").includes(".subagents")) return true;
	return session.firstMessage.trimStart().startsWith("<subagent_task>");
}

/** Native conversation 文件到 Runtime 历史合同的只读投影。 */
export class FileConversationRuntimeSessionFileHistoryReader implements RuntimeSessionFileHistoryReader {
	/** 清空已缓存的解析文档与历史投影，供闲时内存回收调用。 */
	clear(): void {
		clearSessionHistoryCache();
	}

	canRead(sessionPath: string): boolean {
		try {
			const header = readConversationHeaderSync(sessionPath);
			return header !== undefined && isCanonicalConversationPath(sessionPath, header.sessionId);
		} catch {
			return false;
		}
	}

	read(sessionPath: string): { history: HistoryEntry[] } {
		const cached = readCachedHistory(sessionPath);
		if (cached) return cached;
		const result = projectFile(sessionPath, readFileSync(sessionPath, "utf8"));
		cacheProjectedFile(sessionPath, result);
		return { history: result.history };
	}

	async readAsync(sessionPath: string): Promise<{ history: HistoryEntry[] }> {
		const cached = readCachedHistory(sessionPath);
		if (cached) return cached;

		// 大会话才走 worker：解析与投影是同步纯计算，几 MB 的会话会把宿主的事件循环
		// 一起占住（桌面端表现就是所有窗口一起卡）；但 worker 有启动与回传成本，
		// 小会话反而更慢，所以按体积分流。
		if (await isLargeSessionFile(sessionPath, HISTORY_WORKER_MIN_BYTES)) {
			const offThread = await readHistoryOffThread(sessionPath);
			if (offThread) {
				// 解析 worker 只回传历史；没有文档投影就不能接着增量，只能当纯历史缓存用。
				cacheHistoryOnly(sessionPath, offThread.history);
				return offThread;
			}
		}

		// worker 不可用（被裁剪的发行版、构造失败、超时）：回退到调用线程。
		// 宁可慢一点，也不能因为线程策略打不开会话。
		const result = projectFile(sessionPath, await readFile(sessionPath, "utf8"));
		cacheProjectedFile(sessionPath, result);
		return { history: result.history };
	}
}

/**
 * 整份历史（打开会话）的门槛。
 *
 * worker 省下的是「主线程被占住的时长」，代价是线程启动与结果回传的搬运——回传是一次
 * structured clone，几万条历史对象要按值复制。实测（本机）：
 *
 *   4.16 MB / 2400 条   调用线程 488 ms（事件循环完全被占）
 *                       走 worker 2209 ms（事件循环最大阻塞 32 ms）
 *   300 KB / 300 条     调用线程 21 ms  走 worker 972 ms
 *
 * 也就是说：worker 换来的是「不卡住整个应用」，但把「看到内容」推迟了 4 倍。
 * 用户对首屏的期待是快，所以整份历史的门槛仍放在 8 MB——到这一档主线程被占住半秒以上
 * 已经会把别的窗口一起拖慢，值得用延迟换响应。
 */
const HISTORY_WORKER_MIN_BYTES = 2_000_000;
/**
 * 列表摘要（侧栏 / 展开项目 / 切换工作空间）的门槛。
 *
 * 与整份历史不同，摘要回传只有几个字段，几乎没有搬运成本；而列表每次都要读一个项目的
 * 全部会话，任何一份稍大的文件在调用线程解析都会把主线程按住。门槛因此低得多。
 */
const SESSION_INFO_WORKER_MIN_BYTES = 512_000;

async function isLargeSessionFile(sessionPath: string, minBytes: number): Promise<boolean> {
	try {
		const info = await stat(sessionPath);
		return info.size >= minBytes;
	} catch {
		// 读不到大小就按小会话处理：随后那次读取会给出真正的错误。
		return false;
	}
}

async function readHistoryOffThread(sessionPath: string): Promise<{ history: HistoryEntry[] } | undefined> {
	const response = await requestHistoryParse({ kind: "history", sessionPath });
	if (!response) return undefined;
	if (!response.ok) {
		// worker 读到了文件但解析失败：这是真实错误，交给调用方决定怎么报。
		throw new Error(`Failed to parse session history: ${response.error}`);
	}
	if (response.kind !== "history") return undefined;
	return { history: response.history };
}

/**
 * 列表摘要也可以在线程外算：大会话整份解析要一秒以上，而侧栏在每个 Turn 边界都会重列。
 *
 * 与 `readHistoryOffThread` 的差别只在回传内容：这里不回传历史对象图，避免为了几个字段
 * 把几十 MB 搬回主线程。
 */
async function readSessionInfoOffThread(
	sessionPath: string,
	fallbackCwd: string,
): Promise<SessionHistoryInfo | undefined> {
	const response = await requestHistoryParse({ kind: "session-info", sessionPath, fallbackCwd });
	if (!response) return undefined;
	if (!response.ok) throw new Error(`Failed to parse session history: ${response.error}`);
	if (response.kind !== "session-info") return undefined;
	return response.info;
}

/**
 * 把一份会话文件文本投影成历史。
 *
 * 公开是因为解析 worker 要走同一条实现：两条路各写一遍必然会分叉，
 * 而这份投影的语义（分支、压缩、错误合并）都在细节里。
 */
export function projectSessionFileText(sessionPath: string, text: string): { history: HistoryEntry[] } {
	return projectFile(sessionPath, text);
}

/** 同步与异步两条入口共用同一套标题、格式与分支投影，避免两条路各写一遍。 */
function projectFile(sessionPath: string, text: string): ProjectedSessionFile {
	const header = parseConversationHeader(text);
	if (!header || !isCanonicalConversationPath(sessionPath, header.sessionId)) {
		throw new Error(`Unsupported native conversation file: ${sessionPath}`);
	}
	// 累加器与整份解析共用同一套校验：它是后续只追加新行的起点。
	const accumulator = createConversationFileParseAccumulator();
	appendConversationFileText(accumulator, text, header.sessionId);
	const file = conversationFileFromAccumulator(accumulator, header.sessionId);
	const document = documentFromFile(header.sessionId, file);
	const historyProjection = projectConversationHistory(document);
	const prefixHash = createHash("sha256").update(text, "utf8");
	const prefixDigest = prefixHash.copy().digest("hex");
	return {
		history: historyProjection.history,
		historyProjection,
		sessionId: header.sessionId,
		document,
		accumulator,
		appliedRecords: accumulator.records.length,
		prefixDigest,
		prefixHash,
	};
}

function sessionInfoCacheKey(sessionPath: string, fallbackCwd: string): string {
	// 文件头缺 cwd 时才用调用方的兜底值，所以同一个文件可能因为 root 不同需要两份结果。
	return `${sessionPath}\n${fallbackCwd}`;
}

function rememberSessionInfo(key: string, stats: { size: number; mtimeMs: number }, info: SessionHistoryInfo): void {
	if (!sessionInfoCache.has(key) && sessionInfoCache.size >= SESSION_INFO_CACHE_LIMIT) {
		const oldest = sessionInfoCache.keys().next();
		if (!oldest.done) sessionInfoCache.delete(oldest.value);
	}
	sessionInfoCache.set(key, { size: stats.size, mtimeMs: stats.mtimeMs, info });
	rememberSessionHeader(resolve(info.path), stats, info.id);
}

function rememberSessionHeader(path: string, stats: { size: number; mtimeMs: number }, sessionId: string): void {
	if (!sessionHeaderCache.has(path) && sessionHeaderCache.size >= SESSION_INFO_CACHE_LIMIT) {
		const oldest = sessionHeaderCache.keys().next();
		if (!oldest.done) sessionHeaderCache.delete(oldest.value);
	}
	sessionHeaderCache.set(path, { size: stats.size, mtimeMs: stats.mtimeMs, sessionId });
}

/** 文件没了，两份缓存都得跟着掉：否则已删掉的会话会被旧结果重新拉回列表或继续被认领。 */
function forgetSessionCaches(path: string): void {
	for (const key of sessionInfoCache.keys()) {
		if (key.slice(0, path.length) === path && key.charAt(path.length) === "\n") sessionInfoCache.delete(key);
	}
	sessionHeaderCache.delete(path);
}

async function readListedSessionHistoryInfo(
	sessionPath: string,
	fallbackCwd: string,
	sessionInfoIndex: SessionInfoIndexPort | undefined,
): Promise<SessionHistoryInfo> {
	const path = resolve(sessionPath);
	const key = sessionInfoCacheKey(path, fallbackCwd);
	const cached = sessionInfoCache.get(key);
	let stats: { size: number; mtimeMs: number; birthtimeMs: number; ino: number };
	try {
		stats = await stat(path);
	} catch (error) {
		// 文件不在了：缓存也得跟着掉，否则已删掉的会话会被旧结果拉回列表。
		if (nodeErrorCode(error) === "ENOENT") {
			forgetSessionCaches(path);
			sessionInfoIndex?.forget(path);
		}
		throw error;
	}
	if (cached && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs) return cached.info;
	// 重启后内存缓存是空的，但摘要随大小与时间戳落了盘：命中就不必再读一遍文件。
	const indexed = sessionInfoIndex?.lookup(key, stats);
	if (indexed) {
		rememberSessionInfo(key, stats, indexed);
		return indexed;
	}
	const remember = (info: SessionHistoryInfo): SessionHistoryInfo => {
		rememberSessionInfo(key, stats, info);
		sessionInfoIndex?.remember(key, path, stats, info);
		return info;
	};
	// 同一份文件已经被「打开会话」那条路解析过时，直接拿那份文档投影拼摘要：不再读一遍、解析一遍。
	const projection = readCachedProjection(path);
	if (projection) {
		return remember(
			sessionInfoFromDocument(
				path,
				projection.sessionId,
				projection.document,
				projection.history,
				fallbackCwd,
				stats,
			),
		);
	}
	// 稍大的会话就交给工作线程：摘要回传极小，而列表每次都要读整个项目的会话，
	// 留在调用线程解析就会在展开项目、切换工作空间时把所有窗口一起卡住。
	if (stats.size >= SESSION_INFO_WORKER_MIN_BYTES) {
		const offThread = await readSessionInfoOffThread(path, fallbackCwd);
		if (offThread) return remember(offThread);
	}
	return remember(await readSessionHistoryInfo(path, fallbackCwd));
}

async function readSessionHistoryInfo(sessionPath: string, fallbackCwd: string): Promise<SessionHistoryInfo> {
	return await projectSessionFileInfo(sessionPath, await readFile(sessionPath, "utf8"), fallbackCwd);
}

/**
 * 一份会话文件的列表摘要。
 *
 * 公开是因为解析 worker 要走同一条实现：一条路算历史、一条路算摘要，各写一遍迟早会给出
 * 不同的标题与预览。
 */
export async function projectSessionFileInfo(
	sessionPath: string,
	text: string,
	fallbackCwd: string,
): Promise<SessionHistoryInfo> {
	const path = resolve(sessionPath);
	const header = parseConversationHeader(text);
	if (!header || !isCanonicalConversationPath(path, header.sessionId)) {
		throw new Error(`Unsupported native conversation file: ${sessionPath}`);
	}
	const document = documentFromFile(
		header.sessionId,
		parseConversationFile(dropIncompleteTail(text), header.sessionId),
	);
	return sessionInfoFromDocument(
		path,
		header.sessionId,
		document,
		projectConversationDocumentHistory(document),
		fallbackCwd,
		await stat(path),
	);
}

function sessionInfoFromDocument(
	path: string,
	sessionId: string,
	document: ConversationDocument,
	history: readonly HistoryEntry[],
	fallbackCwd: string,
	fileStats: { readonly birthtimeMs: number; readonly mtimeMs: number },
): SessionHistoryInfo {
	const conversationMessages = history.flatMap((entry) => {
		if (entry.type !== "message" || (entry.message.role !== "user" && entry.message.role !== "assistant")) {
			return [];
		}
		return [entry.message];
	});
	// 列表只需要首条用户消息与最后一条消息。旧实现在这里把**每条**消息都抽一遍文本，
	// 上千轮的会话就是上千次 normalize；展开项目、启动首屏都在这个路径上。
	const firstMessage = findFirstUserMessageText(conversationMessages) ?? NO_MESSAGES_PLACEHOLDER;
	const lastMessagePreview = findLastMessageText(conversationMessages)?.slice(0, LAST_MESSAGE_PREVIEW_LENGTH);
	// File mtime is a storage implementation detail: importing/resuming an existing
	// conversation may rewrite or recover the JSONL without any new user activity.
	// Use the already validated history projection so previews, branches and activity
	// time share one source of truth instead of inspecting opaque document entries here.
	const lastMessageActivityAt = conversationMessages.reduce<number | undefined>((latest, message) => {
		if (!Number.isFinite(message.timestamp) || message.timestamp <= 0) return latest;
		return Math.max(latest ?? 0, message.timestamp);
	}, undefined);
	// 创建时间优先取首条消息的时间戳（导图/恢复会改写文件，文件时间不可靠），其次文件创建时间。
	const firstMessageActivityAt = conversationMessages.reduce<number | undefined>((earliest, message) => {
		if (!Number.isFinite(message.timestamp) || message.timestamp <= 0) return earliest;
		return Math.min(earliest ?? Number.MAX_SAFE_INTEGER, message.timestamp);
	}, undefined);
	const modifiedAt = lastMessageActivityAt ?? fileStats.mtimeMs;
	// Windows 上部分文件系统不填 birthtime（返回 0），那时不给 createdAt，让读方回退。
	const createdAt = firstMessageActivityAt ?? (fileStats.birthtimeMs > 0 ? fileStats.birthtimeMs : undefined);
	return {
		id: sessionId,
		path,
		agentId: document.identity.agentId,
		cwd: document.identity.cwd ?? fallbackCwd,
		name: document.name,
		firstMessage,
		modifiedAt,
		...(createdAt === undefined ? {} : { createdAt }),
		lastMessagePreview,
		parentSessionPath: document.identity.parentSessionPath,
		parentEntryId: document.identity.parentEntryId,
	};
}

/**
 * 真读不出完整内容时的降级结果：只靠文件头 + mtime 让会话留在列表里。
 *
 * 侧栏里一条带旧标题的会话，和一条彻底消失的会话，对用户的含义完全不同——后者看起来
 * 就是数据丢了。所以宁可只给文件名和时间，也不返回 undefined。
 */
async function readDegradedSessionHistoryInfo(
	sessionPath: string,
	fallbackCwd: string,
): Promise<SessionHistoryInfo | undefined> {
	try {
		const header = await readConversationHeader(sessionPath);
		if (!header || !isCanonicalConversationPath(sessionPath, header.sessionId)) {
			return await recoverDamagedSessionHistoryInfo(sessionPath, fallbackCwd);
		}
		// v1 文件头只有 sessionId/createdAt：身份与父子关系只在 v2 头上才有。
		const agentId = "agentId" in header ? header.agentId : undefined;
		const cwd = "cwd" in header ? header.cwd : undefined;
		const parentSessionPath = "parentSessionPath" in header ? header.parentSessionPath : undefined;
		const parentEntryId = "parentEntryId" in header ? header.parentEntryId : undefined;
		const info: SessionHistoryInfo = {
			id: header.sessionId,
			path: resolve(sessionPath),
			...(agentId === undefined ? {} : { agentId }),
			cwd: cwd ?? fallbackCwd,
			firstMessage: NO_MESSAGES_PLACEHOLDER,
			modifiedAt: header.createdAt,
			...(parentSessionPath === undefined ? {} : { parentSessionPath }),
			...(parentEntryId === undefined ? {} : { parentEntryId }),
		};
		return info;
	} catch {
		return await recoverDamagedSessionHistoryInfo(sessionPath, fallbackCwd);
	}
}

/**
 * 文件头读不出来时的最后一级兜底。
 *
 * 会话文件被并发删除或迁移打断后，磁盘上可能只剩若干条没有文件头的记录。这里如果
 * 直接放弃，用户看到的就是「会话凭空消失」，而文件明明还在。目录名和文件名都是可逆
 * 编码，所以至少能把 id 与修改时间还原出来，让这个会话继续可见（打开时会明确报错，
 * 也仍然可以删除），而不是静默从侧栏里抹掉。
 */
async function recoverDamagedSessionHistoryInfo(
	sessionPath: string,
	fallbackCwd: string,
): Promise<SessionHistoryInfo | undefined> {
	const path = resolve(sessionPath);
	const sessionId = resolveSessionIdFromPath(dirname(path), path);
	if (!sessionId) return undefined;
	try {
		const stats = await stat(path);
		if (!stats.isFile()) return undefined;
		return {
			id: sessionId,
			path,
			cwd: fallbackCwd,
			firstMessage: NO_MESSAGES_PLACEHOLDER,
			modifiedAt: stats.mtimeMs,
			...(stats.birthtimeMs > 0 ? { createdAt: stats.birthtimeMs } : {}),
		};
	} catch {
		return undefined;
	}
}

/**
 * 写手正在追写时，读到的最后一行可能只有半个 JSON。
 *
 * 丢掉这个未写完的尾巴，是“本趟读不出完整文件”与“文件真的坏了”之间的分界线。
 * 严格校验仍然是写入侧的规则（半行必须被抓到），列表这里只需要能看见会话。
 */
function dropIncompleteTail(text: string): string {
	if (text.length === 0 || text.endsWith("\n")) return text;
	const lastNewline = text.lastIndexOf("\n");
	return lastNewline === -1 ? text : text.slice(0, lastNewline + 1);
}

function extractMessageText(content: unknown): string | undefined {
	if (typeof content === "string") return normalizeMessageText(content);
	if (!Array.isArray(content)) return undefined;
	const text = content
		.flatMap((part) =>
			typeof part === "object" && part !== null && "text" in part && typeof part.text === "string"
				? [part.text]
				: [],
		)
		.join("\n");
	return normalizeMessageText(text);
}

function normalizeMessageText(text: string): string | undefined {
	const normalized = text.replace(/\s+/g, " ").trim();
	return normalized || undefined;
}

/** 列表预览只需要 role / content / timestamp 三件事，不关心消息的其余字段。 */
interface PreviewMessageShape {
	readonly role: string;
	readonly content: unknown;
	readonly timestamp: number;
}

/** 首条有文本的用户消息；遍历到即停，不做全量文本抽取。 */
function findFirstUserMessageText(messages: readonly PreviewMessageShape[]): string | undefined {
	for (const message of messages) {
		if (message.role !== "user") continue;
		const text = extractMessageText(message.content);
		if (text) return text;
	}
	return undefined;
}

/** 最后一条有文本的消息（不区分角色，与原实现的 `messageTexts.at(-1)` 一致）。 */
function findLastMessageText(messages: readonly PreviewMessageShape[]): string | undefined {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const text = extractMessageText(messages[index]?.content);
		if (text) return text;
	}
	return undefined;
}

/**
 * 与列表、删除共用的归属判定：文件头可读且路径与 sessionId 对应，或者文件还在、文件名本身能解出 id。
 *
 * 已经不在磁盘上的路径不算自己的——清理逻辑和 access 解析会据此跳过它，而不是对着不存在的文件报错。
 */
async function resolveOwnedSessionId(sessionPath: string): Promise<string | undefined> {
	const path = resolve(sessionPath);
	const stats = await stat(path).catch(() => undefined);
	if (!stats?.isFile()) return undefined;
	const cached = sessionHeaderCache.get(path);
	if (cached && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs) return cached.sessionId;
	let sessionId: string | undefined;
	try {
		const header = await readConversationHeader(path);
		if (header && isCanonicalConversationPath(path, header.sessionId)) sessionId = header.sessionId;
	} catch {
		// 读不出来（被并发替换、还没写完、没有权限）时只能靠文件名；文件是否存在上面已经判过。
	}
	sessionId ??= resolveSessionIdFromPath(dirname(path), path);
	if (sessionId) rememberSessionHeader(path, stats, sessionId);
	return sessionId;
}

/**
 * 解析待删除会话的 id。
 *
 * 正常会话用文件头；文件头已经读不出来的损坏会话退回文件名里的可逆编码——否则这个
 * 打不开的条目会永久占着侧栏，用户连删掉它都做不到。
 */
async function resolveDeletableSessionId(sessionPath: string): Promise<string> {
	const header = await readConversationHeader(sessionPath).catch((error: unknown) => {
		if (nodeErrorCode(error) === "ENOENT") throw error;
		return undefined;
	});
	if (header && isCanonicalConversationPath(sessionPath, header.sessionId)) return header.sessionId;
	const sessionId = resolveSessionIdFromPath(dirname(sessionPath), sessionPath);
	if (!sessionId) throw new Error(`Unsupported native conversation file: ${sessionPath}`);
	return sessionId;
}

async function requireConversationHeader(sessionPath: string): Promise<ReadConversationFileHeader> {
	const header = await readConversationHeader(sessionPath);
	if (!header || !isCanonicalConversationPath(sessionPath, header.sessionId)) {
		throw new Error(`Unsupported native conversation file: ${sessionPath}`);
	}
	return header;
}

async function readConversationHeader(sessionPath: string): Promise<ReadConversationFileHeader | undefined> {
	let handle: FileHandle | undefined;
	try {
		handle = await open(sessionPath, "r");
		const buffer = Buffer.alloc(CONVERSATION_HEADER_READ_BYTES);
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		return parseConversationHeader(firstCompleteLine(buffer, bytesRead));
	} finally {
		await handle?.close();
	}
}

function readConversationHeaderSync(sessionPath: string): ReadConversationFileHeader | undefined {
	const descriptor = openSync(sessionPath, "r");
	try {
		const buffer = Buffer.alloc(CONVERSATION_HEADER_READ_BYTES);
		return parseConversationHeader(firstCompleteLine(buffer, readSync(descriptor, buffer, 0, buffer.length, 0)));
	} finally {
		closeSync(descriptor);
	}
}

function parseConversationHeader(text: string | undefined): ReadConversationFileHeader | undefined {
	const firstLine = text?.split(/\r?\n/, 1)[0];
	if (!firstLine) return undefined;
	try {
		const value: unknown = JSON.parse(firstLine);
		return isConversationFileHeader(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

function firstCompleteLine(buffer: Buffer, bytesRead: number): string | undefined {
	const text = buffer.toString("utf8", 0, bytesRead);
	const newline = text.indexOf("\n");
	if (newline === -1 && bytesRead === buffer.length) return undefined;
	return (newline === -1 ? text : text.slice(0, newline)).replace(/\r$/, "") || undefined;
}

function isCanonicalConversationPath(sessionPath: string, sessionId: string): boolean {
	return (
		resolve(sessionPath) ===
		resolve(dirname(sessionPath), `${encodeConversationSessionId(sessionId)}${CONVERSATION_FILE_SUFFIX}`)
	);
}
