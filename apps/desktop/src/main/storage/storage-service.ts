import { readdir, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { StorageCleanFailure, StorageCleanResult, StorageScan } from "../../shared/storage.js";
import type { ProcessUsage } from "./process-usage.js";
import {
	cleanStorage,
	findBlockReason,
	purgeStagedStorage,
	type StorageCleanOrigin,
	type StorageUsageSnapshot,
	trashStorageOwner,
} from "./storage-cleaner.js";
import type { StorageScanInput } from "./storage-scanner.js";

/** 再旧的结论不足以支撑删除，要求先重新扫描。 */
const SCAN_VALID_MS = 60 * 60 * 1000;

export class StorageScanRequiredError extends Error {
	constructor() {
		super("Storage scan is missing or outdated. Scan again before cleaning.");
		this.name = "StorageScanRequiredError";
	}
}

export interface StorageServiceDependencies {
	home: string;
	/** Electron 会话数据目录的绝对路径。 */
	appDataDir: string;
	conversationSessionDir: string;
	readSessionCwd(sessionPath: string): Promise<string | undefined>;
	runningSessionPaths(): string[];
	readProcessUsage(): Promise<ProcessUsage | null>;
	clearAppCache(): Promise<void>;
	trash(path: string): Promise<void>;
	onError(path: string, error: unknown): void;
	resolveSessionRoots?(): readonly { readonly cwd: string; readonly sessionDir: string }[];
	runScan?(input: StorageScanInput): Promise<StorageScan>;
	now?(): number;
}

type SessionActivity = StorageScanInput["sessions"];

export class StorageService {
	private lastScan?: StorageScan;
	private scanning?: Promise<StorageScan>;
	private queue: Promise<unknown> = Promise.resolve();

	constructor(private readonly deps: StorageServiceDependencies) {}

	/** 并发请求共用同一次扫描；与清理互斥，避免量到删了一半的目录。 */
	scan(): Promise<StorageScan> {
		this.scanning ??= this.exclusive(() => this.performScan()).finally(() => {
			this.scanning = undefined;
		});
		return this.scanning;
	}

	getLastScan(): StorageScan | null {
		if (!this.lastScan || this.now() - this.lastScan.scannedAt > SCAN_VALID_MS) return null;
		return this.lastScan;
	}

	clean(ids: readonly string[], origin: StorageCleanOrigin): Promise<StorageCleanResult> {
		return this.exclusive(async () => {
			const scan = this.getLastScan();
			if (!scan) throw new StorageScanRequiredError();
			const sessions = await this.readSessions();
			const result = await cleanStorage(ids, scan.candidates, await this.readUsage(), origin, {
				home: this.deps.home,
				clearAppCache: this.deps.clearAppCache,
				trash: this.deps.trash,
				onError: this.deps.onError,
				now: () => this.now(),
				sessionUpdatedAt: (cwd) => {
					const times = sessions.filter((session) => session.cwd === cwd).map((session) => session.updatedAt);
					return times.length > 0 ? Math.max(...times) : null;
				},
			});
			const cleaned = new Set(result.items.filter((item) => item.ok).map((item) => item.id));
			this.lastScan = { ...scan, candidates: scan.candidates.filter((candidate) => !cleaned.has(candidate.id)) };
			return result;
		});
	}

	/** 设置页确认后把整个对话目录或项目移到废纸篓；成功返回 null，否则返回原因。 */
	trashOwner(path: string): Promise<StorageCleanFailure | null> {
		return this.exclusive(async () => {
			const scan = this.getLastScan();
			if (!scan) throw new StorageScanRequiredError();
			const owner = scan.explorer.owners.find((item) => item.path === path);
			if (!owner) return "not-found";
			// 消息渠道的对话由网关维护目录，不能绕过它删除。
			if (path.startsWith("im-gateway/")) return "not-allowed";
			const failure = await trashStorageOwner({ path, bytes: owner.bytes }, await this.readUsage(), {
				home: this.deps.home,
				trash: this.deps.trash,
				onError: this.deps.onError,
				now: () => this.now(),
			});
			if (failure) return failure;
			this.lastScan = {
				...scan,
				candidates: scan.candidates.filter((candidate) => candidate.owner !== path),
				largest: scan.largest.filter((item) => item.path !== path),
				explorer: {
					totalBytes: scan.explorer.totalBytes - owner.bytes,
					owners: scan.explorer.owners.filter((item) => item !== owner),
				},
			};
			return null;
		});
	}

	private async performScan(): Promise<StorageScan> {
		await purgeStagedStorage(this.deps.home).catch((error: unknown) => this.deps.onError(this.deps.home, error));
		const appDataDir = relative(this.deps.home, this.deps.appDataDir);
		// 只看是否真的跑到数据目录之外：`..foo` 这种名字开头的目录仍是内部路径，
		// 用 startsWith("..") 判断会把它误当成越界。
		const insideHome =
			appDataDir !== "" && appDataDir !== ".." && !appDataDir.startsWith(`..${sep}`) && !isAbsolute(appDataDir);
		const sessionStores = (this.deps.resolveSessionRoots?.() ?? []).flatMap((root) => {
			const relativePath = relative(this.deps.home, root.sessionDir).replaceAll("\\", "/");
			if (!relativePath || relativePath.startsWith("..") || isAbsolute(relativePath)) return [];
			const title = root.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? root.cwd;
			return [{ path: relativePath, title, group: "conversations" as const }];
		});
		const scan = await (this.deps.runScan ?? runScanWorker)({
			home: this.deps.home,
			now: this.now(),
			sessions: await this.readSessions(),
			appDataDir: insideHome ? appDataDir.replaceAll("\\", "/") : undefined,
			sessionStores,
		});
		const usage = await this.readUsage();
		const homes = [...new Set([this.deps.home, await realpath(this.deps.home)])];
		this.lastScan = {
			...scan,
			candidates: scan.candidates.map((candidate) => {
				const blocked = findBlockReason(candidate, homes, usage);
				return blocked ? { ...candidate, blocked } : candidate;
			}),
		};
		return this.lastScan;
	}

	private async readUsage(): Promise<StorageUsageSnapshot> {
		const processes = await this.deps.readProcessUsage();
		// 进程信息要几百毫秒，运行中的会话放在其后读取，离删除动作越近越好。
		const running = this.deps.runningSessionPaths();
		const cwds = await Promise.all(running.map((path) => this.deps.readSessionCwd(path)));
		return {
			hasRunningSession: running.length > 0,
			runningCwds: cwds.filter((cwd): cwd is string => cwd !== undefined),
			processes,
		};
	}

	private async readSessions(): Promise<SessionActivity> {
		const dir = this.deps.conversationSessionDir;
		const names = await readdir(dir).catch(() => [] as string[]);
		const sessions: SessionActivity = [];
		for (const name of names) {
			if (!name.endsWith(".jsonl")) continue;
			const sessionPath = join(dir, name);
			const [cwd, info] = await Promise.all([
				this.deps.readSessionCwd(sessionPath),
				stat(sessionPath).catch(() => null),
			]);
			if (cwd && info) sessions.push({ cwd, sessionPath, updatedAt: info.mtimeMs });
		}
		return sessions;
	}

	private exclusive<T>(task: () => Promise<T>): Promise<T> {
		const next = this.queue.then(task, task);
		this.queue = next.catch(() => undefined);
		return next;
	}

	private now(): number {
		return this.deps.now?.() ?? Date.now();
	}
}

function runScanWorker(input: StorageScanInput): Promise<StorageScan> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(join(dirname(fileURLToPath(import.meta.url)), "storage-scan-worker.js"), {
			workerData: input,
		});
		worker.once("message", (scan: StorageScan) => resolve(scan));
		worker.once("error", reject);
		worker.once("exit", (code) => reject(new Error(`Storage scan worker exited with code ${code}`)));
		worker.unref();
	});
}
