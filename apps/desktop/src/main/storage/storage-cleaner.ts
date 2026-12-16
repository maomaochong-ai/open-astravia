import { randomUUID } from "node:crypto";
import { appendFile, lstat, mkdir, readdir, realpath, rename, rm } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import {
	STORAGE_IDLE_DAYS,
	type StorageBlockReason,
	type StorageCandidate,
	type StorageCleanFailure,
	type StorageCleanItemResult,
	type StorageCleanResult,
} from "../../shared/storage.js";
import type { ProcessUsage } from "./process-usage.js";
import { BUILD_MANIFESTS, DEPENDENCY_LOCKFILES, hasSensitiveName, STORAGE_STAGING_DIR } from "./storage-rules.js";

const CLEANUP_LOG = "storage-cleanup-log.jsonl";
const DAY_MS = 24 * 60 * 60 * 1000;
const INSTALL_COMMAND =
	/(\bnpm(-cli\.js)?|\bpnpm(\.c?js)?|\byarn(\.js)?|\bpip[\d.]*|-m pip)["']?\s+(install|ci|i|add|update|upgrade|download|wheel)\b/i;

/** 清理时刻的占用情况；扫描时的结论可能已经过时，每次清理前重新取。 */
export interface StorageUsageSnapshot {
	hasRunningSession: boolean;
	runningCwds: string[];
	/** null 表示读不到进程信息。 */
	processes: ProcessUsage | null;
}

export type StorageCleanOrigin = "settings" | "agent";

export interface StorageCleanerDependencies {
	home: string;
	clearAppCache(): Promise<void>;
	trash(path: string): Promise<void>;
	now(): number;
	/** 对话目录当前的最后写入时间，用来发现扫描之后又用过的对话。 */
	sessionUpdatedAt(cwd: string): number | null;
	onError(path: string, error: unknown): void;
}

function isWithin(path: string, root: string): boolean {
	return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

export function findBlockReason(
	candidate: Pick<StorageCandidate, "kind" | "owner" | "path" | "evidence">,
	homes: readonly string[],
	usage: StorageUsageSnapshot,
): StorageBlockReason | undefined {
	// 主进程的模型请求走 Chromium 网络栈，清缓存会掐断进行中的请求。
	if (candidate.kind === "app-cache") return usage.hasRunningSession ? "running-session" : undefined;
	// 生成中的回合结束时要拿开头的快照比对，删掉它这一轮就没有审阅了。
	if (candidate.kind === "turn-snapshot" && usage.hasRunningSession) return "running-session";
	const owners = candidate.owner ? homes.map((home) => join(home, candidate.owner ?? "")) : [];
	if (owners.some((owner) => usage.runningCwds.some((cwd) => isWithin(cwd, owner) || isWithin(owner, cwd)))) {
		return "running-session";
	}
	if (!usage.processes) return "usage-unknown";
	const { commands, cwds } = usage.processes;
	if (candidate.kind === "npm-cache" || candidate.kind === "pip-cache") {
		return commands.some((command) => INSTALL_COMMAND.test(command)) ? "install-running" : undefined;
	}
	const roots = [...owners, ...homes.map((home) => join(home, candidate.path))];
	if (cwds.some((cwd) => roots.some((root) => isWithin(cwd, root)))) return "in-use";
	if (commands.some((command) => roots.some((root) => command.includes(root)))) return "in-use";
	if (candidate.kind === "npx-package") {
		// npx 启动的服务可能改写自己的进程标题，路径就看不到了；它的父进程仍带着包名。
		const names = candidate.evidence.flatMap((fact) => (fact.startsWith("package: ") ? [fact.slice(9)] : []));
		// 括号不能省：`&&` 优先级高于 `||`，不括起来会变成「任何 npx 命令都算占用」，
		// 一个无关的 npx 进程就能把清理拦住。
		const runsThisPackage = (command: string): boolean =>
			/\bnpx\b|npm exec/.test(command) && names.some((name) => command.includes(name));
		if (commands.some(runsThisPackage)) {
			return "in-use";
		}
	}
	return undefined;
}

export async function cleanStorage(
	ids: readonly string[],
	candidates: readonly StorageCandidate[],
	usage: StorageUsageSnapshot,
	origin: StorageCleanOrigin,
	deps: StorageCleanerDependencies,
): Promise<StorageCleanResult> {
	const realHome = await realpath(deps.home);
	const homes = [...new Set([deps.home, realHome])];
	const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
	const items: StorageCleanItemResult[] = [];
	let appCacheCleared = false;

	for (const id of new Set(ids)) {
		const candidate = byId.get(id);
		if (!candidate) {
			items.push({ id, path: "", bytes: 0, disposal: "delete", ok: false, reason: "not-found" });
			continue;
		}
		const base = { id, path: candidate.path, bytes: candidate.bytes, disposal: candidate.disposal };
		const refusal = await refuse(candidate, realHome, homes, usage, origin, deps);
		if (refusal) {
			items.push({ ...base, ok: false, reason: refusal });
			continue;
		}
		const target = join(realHome, candidate.path);
		try {
			if (candidate.kind === "app-cache") {
				// 这两个目录正被 Chromium 打开着，只能请它自己清。
				if (!appCacheCleared) await deps.clearAppCache();
				appCacheCleared = true;
			} else if (candidate.disposal === "trash") {
				await deps.trash(target);
			} else {
				const staged = join(realHome, STORAGE_STAGING_DIR, randomUUID());
				await mkdir(dirname(staged), { recursive: true });
				await rename(target, staged);
				await rm(staged, { recursive: true, force: true, maxRetries: 3 }).catch((error: unknown) =>
					deps.onError(staged, error),
				);
			}
			items.push({ ...base, ok: true });
			await appendFile(
				join(realHome, CLEANUP_LOG),
				`${JSON.stringify({
					at: new Date(deps.now()).toISOString(),
					origin,
					path: candidate.path,
					bytes: candidate.bytes,
					disposal: candidate.disposal,
					restoreCommand: candidate.restoreCommand,
				})}\n`,
			).catch((error: unknown) => deps.onError(CLEANUP_LOG, error));
		} catch (error) {
			deps.onError(candidate.path, error);
			items.push({ ...base, ok: false, reason: "failed" });
		}
	}

	const sum = (disposal: StorageCandidate["disposal"]) =>
		items.reduce((total, item) => total + (item.ok && item.disposal === disposal ? item.bytes : 0), 0);
	return { freedBytes: sum("delete"), trashedBytes: sum("trash"), items };
}

/** 把整个对话目录或项目移到废纸篓；只接受扫描列出的路径，删除前同样核对占用与符号链接。 */
export async function trashStorageOwner(
	owner: { path: string; bytes: number },
	usage: StorageUsageSnapshot,
	deps: Pick<StorageCleanerDependencies, "home" | "trash" | "now" | "onError">,
): Promise<StorageCleanFailure | null> {
	const realHome = await realpath(deps.home);
	const homes = [...new Set([deps.home, realHome])];
	const subject = { kind: "build-output" as const, owner: owner.path, path: owner.path, evidence: [] };
	const blocked = findBlockReason(subject, homes, usage);
	if (blocked) return blocked;
	const target = join(realHome, owner.path);
	if (!(await isRealDirectory(target))) return "changed";
	try {
		await deps.trash(target);
	} catch (error) {
		deps.onError(owner.path, error);
		return "failed";
	}
	const entry = { at: new Date(deps.now()).toISOString(), origin: "settings", ...owner, disposal: "trash" };
	await appendFile(join(realHome, CLEANUP_LOG), `${JSON.stringify(entry)}\n`).catch((error: unknown) =>
		deps.onError(CLEANUP_LOG, error),
	);
	return null;
}

/** 自身是目录，且任何一级父目录都不是符号链接。 */
async function isRealDirectory(target: string): Promise<boolean> {
	try {
		const parent = dirname(target);
		return (await lstat(target)).isDirectory() && (await realpath(parent)) === parent;
	} catch {
		return false;
	}
}

/** 清掉上次中途退出留下的残余。 */
export async function purgeStagedStorage(home: string): Promise<void> {
	await rm(join(home, STORAGE_STAGING_DIR), { recursive: true, force: true });
}

async function refuse(
	candidate: StorageCandidate,
	realHome: string,
	homes: readonly string[],
	usage: StorageUsageSnapshot,
	origin: StorageCleanOrigin,
	deps: StorageCleanerDependencies,
): Promise<StorageCleanFailure | undefined> {
	if (origin === "settings" && candidate.tier !== "manual") return "not-allowed";
	const blocked = findBlockReason(candidate, homes, usage);
	if (blocked) return blocked;
	if (origin === "settings" && candidate.owner) {
		const updatedAt = deps.sessionUpdatedAt(join(deps.home, candidate.owner));
		if (updatedAt !== null && deps.now() - updatedAt < STORAGE_IDLE_DAYS * DAY_MS) return "changed";
	}
	if (candidate.kind === "app-cache") return undefined;
	return (await isUnchanged(candidate, realHome)) ? undefined : "changed";
}

/** 扫描之后目录可能被换成符号链接、清单可能没了、产物里可能多了数据库：删除前按原规则重新核对。 */
async function isUnchanged(candidate: StorageCandidate, realHome: string): Promise<boolean> {
	const target = join(realHome, candidate.path);
	const parent = dirname(target);
	try {
		if (!(await isRealDirectory(target))) return false;
		if (candidate.kind === "python-venv") return (await lstat(join(target, "pyvenv.cfg"))).isFile();
		if (candidate.kind !== "dependencies" && candidate.kind !== "build-output") return true;
		const siblings = new Set(await readdir(parent));
		if (candidate.kind === "build-output") {
			return BUILD_MANIFESTS.some((file) => siblings.has(file)) && !(await containsSensitive(target));
		}
		return (
			candidate.disposal === "trash" ||
			(siblings.has("package.json") && DEPENDENCY_LOCKFILES.some(([file]) => siblings.has(file)))
		);
	} catch {
		return false;
	}
}

async function containsSensitive(path: string): Promise<boolean> {
	for (const entry of await readdir(path, { withFileTypes: true })) {
		if (hasSensitiveName(entry.name)) return true;
		if (entry.isDirectory() && (await containsSensitive(join(path, entry.name)))) return true;
	}
	return false;
}
