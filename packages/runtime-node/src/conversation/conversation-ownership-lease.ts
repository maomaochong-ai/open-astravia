import { randomUUID } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { mkdir, open, readFile, rm, stat, utimes } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname } from "node:path";
import {
	ConversationOwnershipConflictError,
	type ConversationOwnershipHolder,
	type ConversationOwnershipLease,
	type ConversationOwnershipManager,
} from "@astravia/runtime-storage/conversation";
import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { nodeErrorCode } from "./node-error-code.js";
import {
	currentProcessStartedAtMs,
	inspectLocalProcessAsync,
	isLocalProcessAlive,
	type LocalProcessInspection,
	readLocalProcessStartedAtMs,
} from "./process-identity.js";

const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_STALE_AFTER_MS = 2 * 60_000;
const ACQUIRE_RACE_RETRY_COUNT = 3;
const PROCESS_START_TOLERANCE_MS = 5_000;

/**
 * 本进程当前持有的租约 token。
 *
 * 同一 pid 上存在锁文件时只有两种可能：另一个仍然有效的租约（必须报冲突），
 * 或本进程因异常收尾遗留的文件（不回收就会永久锁死自己）。两者只能靠这份
 * 进程级活性登记区分。登记表随模块实例存在，因此这里假定同一个 pid 下
 * 不会有两个模块实例各自装配会话（会话装配在主进程发生，不跑 worker 线程）。
 */
const liveOwnershipTokens = new Set<string>();

const ConversationOwnershipHolderSchema = Type.Object(
	{
		token: Type.String({ minLength: 1 }),
		pid: Type.Integer({ minimum: 1 }),
		hostname: Type.String({ minLength: 1 }),
		acquiredAt: Type.String({ minLength: 1 }),
		processStartedAt: Type.Optional(Type.String({ minLength: 1 })),
	},
	{ additionalProperties: false },
);

export interface FileConversationOwnershipManagerOptions {
	readonly heartbeatIntervalMs?: number;
	readonly staleAfterMs?: number;
	readonly createToken?: () => string;
	readonly now?: () => number;
	readonly pid?: number;
	readonly hostname?: string;
	readonly isProcessAlive?: (pid: number) => boolean | Promise<boolean>;
	readonly readProcessStartedAtMs?: (pid: number) => number | undefined | Promise<number | undefined>;
	readonly inspectProcess?: (pid: number) => LocalProcessInspection | Promise<LocalProcessInspection>;
}

/**
 * 会话进程级所有权，不参与 Repository 的单次写锁。
 *
 * `.owner.lock` 在 Session 生命周期内持续存在；同机进程通过 PID 判断崩溃遗留，
 * 跨主机或无法解析的锁通过心跳时间回收。
 */
export class FileConversationOwnershipManager implements ConversationOwnershipManager {
	private readonly heartbeatIntervalMs: number;
	private readonly staleAfterMs: number;
	private readonly createToken: () => string;
	private readonly now: () => number;
	private readonly pid: number;
	private readonly hostname: string;
	private readonly inspectProcess: (pid: number) => Promise<LocalProcessInspection>;

	constructor(options: FileConversationOwnershipManagerOptions = {}) {
		this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
		this.staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
		this.createToken = options.createToken ?? randomUUID;
		this.now = options.now ?? Date.now;
		this.pid = options.pid ?? process.pid;
		this.hostname = options.hostname ?? hostname();
		if (options.inspectProcess) {
			const inspect = options.inspectProcess;
			this.inspectProcess = async (pid) => await inspect(pid);
		} else if (options.isProcessAlive || options.readProcessStartedAtMs) {
			const isAlive = options.isProcessAlive ?? isLocalProcessAlive;
			const readStartedAt = options.readProcessStartedAtMs ?? readLocalProcessStartedAtMs;
			this.inspectProcess = async (pid) => {
				if (!(await isAlive(pid))) return { alive: false };
				return { alive: true, startedAtMs: await readStartedAt(pid) };
			};
		} else {
			this.inspectProcess = inspectLocalProcessAsync;
		}
		if (this.heartbeatIntervalMs <= 0) throw new Error("heartbeatIntervalMs must be greater than zero");
		if (this.staleAfterMs <= this.heartbeatIntervalMs) {
			throw new Error("staleAfterMs must be greater than heartbeatIntervalMs");
		}
	}

	async acquire(conversationPath: string): Promise<ConversationOwnershipLease> {
		const lockPath = `${conversationPath}.owner.lock`;
		const startedAtMs =
			this.pid === process.pid ? currentProcessStartedAtMs() : (await this.inspectProcess(this.pid)).startedAtMs;
		const holder: ConversationOwnershipHolder = {
			token: this.createToken(),
			pid: this.pid,
			hostname: this.hostname,
			acquiredAt: new Date(this.now()).toISOString(),
			processStartedAt: new Date(startedAtMs ?? this.now()).toISOString(),
		};
		await mkdir(dirname(lockPath), { recursive: true });

		for (let attempt = 0; attempt < ACQUIRE_RACE_RETRY_COUNT; attempt += 1) {
			let handle: FileHandle | undefined;
			try {
				handle = await open(lockPath, "wx");
				await handle.writeFile(JSON.stringify(holder), "utf8");
				await handle.close();
				handle = undefined;
				return this.createLease(conversationPath, lockPath, holder);
			} catch (error) {
				await handle?.close();
				if (nodeErrorCode(error) !== "EEXIST") throw error;
				const existing = await readHolder(lockPath);
				if (!(await this.canReclaim(lockPath, existing))) {
					throw new ConversationOwnershipConflictError(conversationPath, lockPath, existing, { cause: error });
				}
				await rm(lockPath, { force: true });
			}
		}

		throw new ConversationOwnershipConflictError(conversationPath, lockPath, await readHolder(lockPath));
	}

	private createLease(
		conversationPath: string,
		lockPath: string,
		holder: ConversationOwnershipHolder,
	): ConversationOwnershipLease {
		let released = false;
		let releaseOperation: Promise<void> | undefined;
		const heartbeat = setInterval(() => {
			void touchOwnedLock(lockPath, holder.token, this.now()).catch(() => undefined);
		}, this.heartbeatIntervalMs);
		heartbeat.unref();

		liveOwnershipTokens.add(holder.token);
		return {
			conversationPath,
			lockPath,
			holder,
			release() {
				if (released) return Promise.resolve();
				if (!releaseOperation) {
					releaseOperation = (async () => {
						try {
							await releaseOwnedLock(lockPath, holder.token);
							released = true;
							clearInterval(heartbeat);
						} finally {
							liveOwnershipTokens.delete(holder.token);
							releaseOperation = undefined;
						}
					})();
				}
				return releaseOperation;
			},
		};
	}

	private async canReclaim(lockPath: string, holder: ConversationOwnershipHolder | undefined): Promise<boolean> {
		if (holder?.hostname === this.hostname) {
			const inspection = await this.inspectProcess(holder.pid);
			if (!inspection.alive) return true;
			// 同一进程且不是仍在生效的租约：上一次异常收尾遗留的文件，回收而不是报冲突。
			if (holder.pid === this.pid && !liveOwnershipTokens.has(holder.token)) return true;
			const liveStartedAt = inspection.startedAtMs;
			// 对方的启动时间读不到（受保护进程、powershell 被策略拦掉）：拿不到就证明不了
			// 「还是同一个进程实例」。PID 被无关进程复用后，这里若一律报冲突，锁就再也回收不了，
			// 用户看到的是永久 SESSION_LOCKED。退回心跳判定：持有者每 30 s 续一次 mtime。
			if (liveStartedAt === undefined) return this.isStaleByHeartbeat(lockPath);
			const recordedStartedAt = holder.processStartedAt ? Date.parse(holder.processStartedAt) : Number.NaN;
			if (Number.isFinite(recordedStartedAt)) {
				return Math.abs(liveStartedAt - recordedStartedAt) > PROCESS_START_TOLERANCE_MS;
			}
			const acquiredAt = Date.parse(holder.acquiredAt);
			return Number.isFinite(acquiredAt) && liveStartedAt > acquiredAt + PROCESS_START_TOLERANCE_MS;
		}
		return this.isStaleByHeartbeat(lockPath);
	}

	/** 锁文件 mtime 超过 staleAfterMs 即认为持有者已经不再续心跳。 */
	private async isStaleByHeartbeat(lockPath: string): Promise<boolean> {
		try {
			return this.now() - (await stat(lockPath)).mtimeMs >= this.staleAfterMs;
		} catch (error) {
			if (nodeErrorCode(error) === "ENOENT") return true;
			throw error;
		}
	}
}

async function releaseOwnedLock(lockPath: string, holderToken: string): Promise<void> {
	try {
		const current = await readHolder(lockPath);
		if (current?.token === holderToken) await rm(lockPath, { force: true });
	} catch (error) {
		if (nodeErrorCode(error) !== "ENOENT") throw error;
	}
}

async function readHolder(path: string): Promise<ConversationOwnershipHolder | undefined> {
	try {
		const value: unknown = JSON.parse(await readFile(path, "utf8"));
		return Value.Check(ConversationOwnershipHolderSchema, value) ? value : undefined;
	} catch (error) {
		if (nodeErrorCode(error) === "ENOENT" || error instanceof SyntaxError) return undefined;
		throw error;
	}
}

async function touchOwnedLock(path: string, token: string, now: number): Promise<void> {
	if ((await readHolder(path))?.token !== token) return;
	const timestamp = new Date(now);
	await utimes(path, timestamp, timestamp);
}
