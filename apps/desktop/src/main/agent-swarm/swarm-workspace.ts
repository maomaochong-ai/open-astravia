import { execFile } from "node:child_process";
import { cp, lstat, mkdir, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import type { TreeSnapshot } from "@astravia/agent-swarm";
import { git, locate } from "../worktrees/worktree-git.js";

/** 不参与快照/落地比较与删除的目录：git 元数据与依赖目录。 */
const EXCLUDED_DIRECTORIES = new Set([".git", "node_modules"]);
/**
 * 超过该大小的文本文件不进快照：它仍留在原目录/工作副本里原地参与后续操作，
 * 只是不参与三方合并。否则一个仓库里的巨型生成文件就能把快照撑到上百 MB，
 * 让每次 snapshotTree / 外部快照落盘 / 工蜂副本初始化都长时间卡住主进程。
 */
const MAX_SNAPSHOT_FILE_BYTES = 1024 * 1024;

export interface WorkingCopyResult {
	readonly path: string;
	readonly kind: "worktree" | "clone";
}

/**
 * 为一只工蜂开出工作副本：
 * - git 仓库优先 `git worktree add --detach`，再把基准快照（含未提交文本改动）写进去；
 * - 非 git 目录尝试廉价克隆（macOS `cp -c` / Linux reflink），失败退回普通目录复制。
 */
export async function createWorkingCopy(
	baseDir: string,
	copyDir: string,
	baseSnapshot: TreeSnapshot,
): Promise<WorkingCopyResult> {
	await rm(copyDir, { recursive: true, force: true });
	const repo = await locate(baseDir).catch(() => null);
	if (repo) {
		const added = await git(baseDir, ["worktree", "add", "--detach", copyDir, "HEAD"]);
		if (added.code === 0) {
			await applyTree(copyDir, baseSnapshot);
			return { path: copyDir, kind: "worktree" };
		}
	}
	const cheap = await cheapClone(baseDir, copyDir);
	if (!cheap) await createWorkerCopy(baseDir, copyDir);
	return { path: copyDir, kind: "clone" };
}

async function cheapClone(baseDir: string, copyDir: string): Promise<boolean> {
	const args =
		process.platform === "darwin" ? ["-c", "-R", baseDir, copyDir] : ["-a", "--reflink=auto", baseDir, copyDir];
	await rm(copyDir, { recursive: true, force: true });
	const ok = await new Promise<boolean>((resolve) => {
		execFile("cp", args, { windowsHide: true }, (error) => resolve(error === null));
	});
	if (!ok) {
		await rm(copyDir, { recursive: true, force: true });
		return false;
	}
	return true;
}

/**
 * 蜂巢工作副本的文件系统适配层：把纯领域的合并逻辑接到真实目录。
 *
 * - `snapshotTree` 把目录读成完整树（相对路径 → 文本内容）；二进制文件与超过
 *   {@link MAX_SNAPSHOT_FILE_BYTES} 的巨型文本文件不参与三方合并，直接从树里跳过
 *   （它们留在 base 原地，不因合并被改写或误删）。
 * - `createWorkerCopy` 为一只工蜂复制出一份隔离的工作副本。
 * - `applyTree` 让目标目录收敛到给定完整树：写入/覆盖文件，并删除不在树里的文件。
 */

export async function snapshotTree(dir: string): Promise<TreeSnapshot> {
	const files: Record<string, string> = {};
	for (const relativePath of await listCandidatePaths(dir)) {
		const content = await readSnapshotFile(join(dir, ...relativePath.split("/")));
		if (content !== undefined) files[relativePath] = content;
	}
	return { files };
}

async function readSnapshotFile(fullPath: string): Promise<string | undefined> {
	try {
		const info = await lstat(fullPath);
		if (!info.isFile() || info.size > MAX_SNAPSHOT_FILE_BYTES) return undefined;
		const buffer = await readFile(fullPath);
		if (looksBinary(buffer)) return undefined;
		return buffer.toString("utf8");
	} catch {
		// 读取期间文件被删除或不可读：不属于可见快照。
		return undefined;
	}
}

export async function createWorkerCopy(baseDir: string, workerCopyDir: string): Promise<string> {
	await rm(workerCopyDir, { recursive: true, force: true });
	await mkdir(workerCopyDir, { recursive: true });
	await cp(baseDir, workerCopyDir, { recursive: true, force: true, errorOnExist: false });
	return workerCopyDir;
}

export async function applyTree(dir: string, snapshot: TreeSnapshot): Promise<void> {
	// 只删除快照可见的文件：二进制与被 git 忽略的产物不在树里，不能因为“缺失”被误删。
	const existing = await listSnapshotPaths(dir);
	const desired = new Set(Object.keys(snapshot.files));
	for (const relativePath of existing) {
		if (desired.has(relativePath)) continue;
		await rm(treeTarget(dir, relativePath), { force: true });
	}
	for (const [relativePath, content] of Object.entries(snapshot.files)) {
		const target = treeTarget(dir, relativePath);
		await mkdir(dirname(target), { recursive: true });
		// 目标若是 worktree 里原有的符号链接，先删链接再写，避免跨链接改写外部目标。
		const existing = await lstat(target).catch(() => null);
		if (existing?.isSymbolicLink()) await rm(target, { force: true });
		await writeFile(target, content, "utf8");
	}
}

/**
 * 把快照里的相对路径解析到目标目录内；拒绝绝对路径、空段、`.`、`..` 以及反斜杠/盘符，
 * 避免被篡改或旧格式的快照通过路径穿越读写目标目录之外的文件。
 */
function treeTarget(dir: string, relativePath: string): string {
	const segments = relativePath.split("/");
	if (
		relativePath.length === 0 ||
		relativePath.startsWith("/") ||
		segments.some(
			(segment) =>
				segment.length === 0 ||
				segment === "." ||
				segment === ".." ||
				segment.includes("\\") ||
				segment.includes(":"),
		)
	) {
		throw new Error(`Unsafe swarm snapshot path: ${relativePath}`);
	}
	return join(dir, ...segments);
}

/**
 * 与 {@link snapshotTree} 共用的可见文件列表（相对路径）：
 * - git 仓库只取已跟踪 + 未忽略的未跟踪文件：工作区里常见的 node_modules、构建产物、
 *   临时目录都已被忽略，逐文件遍历整个大目录会把快照拖到分钟级并吃掉大量内存；
 * - 其它目录遍历时跳过 `.git` 与 `node_modules`。
 * 两处都用 `lstat` / dirent 只接受普通文件：符号链接一律跳过，避免把仓库外内容带进
 * 快照（还会被持久化），或在落地时穿过 worktree 里的符号链接改写外部目标。
 */
async function listCandidatePaths(dir: string): Promise<string[]> {
	const result: string[] = [];
	const repo = await locate(dir).catch(() => null);
	if (repo) {
		const listed = await git(dir, ["ls-files", "-z", "-co", "--exclude-standard"]);
		if (listed.code === 0) {
			for (const relativePath of listed.stdout.split("\0")) {
				if (!relativePath) continue;
				try {
					const info = await lstat(join(dir, ...relativePath.split("/")));
					if (info.isFile()) result.push(relativePath);
				} catch {
					// 索引里有、工作区已删除的条目直接跳过。
				}
			}
			return result;
		}
	}
	await collectWalkPaths(dir, dir, result);
	return result;
}

async function collectWalkPaths(root: string, current: string, result: string[]): Promise<void> {
	const entries = await readdir(current, { withFileTypes: true });
	for (const entry of entries) {
		if (EXCLUDED_DIRECTORIES.has(entry.name)) continue;
		const fullPath = join(current, entry.name);
		if (entry.isDirectory()) {
			await collectWalkPaths(root, fullPath, result);
			continue;
		}
		if (!entry.isFile()) continue;
		result.push(toPortablePath(relative(root, fullPath)));
	}
}

/** 与 {@link snapshotTree} 使用同一可见性规则列出会被纳入快照的文件。 */
async function listSnapshotPaths(dir: string): Promise<string[]> {
	const result: string[] = [];
	for (const relativePath of await listCandidatePaths(dir)) {
		try {
			const fullPath = join(dir, ...relativePath.split("/"));
			const info = await lstat(fullPath);
			if (!info.isFile() || info.size > MAX_SNAPSHOT_FILE_BYTES) continue;
			if (await isBinaryFile(fullPath)) continue;
			result.push(relativePath);
		} catch {
			// 读取期间文件消失或不可读：不属于可见文件。
		}
	}
	return result;
}

async function isBinaryFile(fullPath: string): Promise<boolean> {
	const handle = await open(fullPath, "r");
	try {
		const buffer = Buffer.alloc(8_192);
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		for (let index = 0; index < bytesRead; index += 1) {
			if (buffer[index] === 0) return true;
		}
		return false;
	} finally {
		await handle.close();
	}
}

/** 前 8 KB 里出现 NUL 字节即视为二进制（对文本与代码足够的启发式）。 */
function looksBinary(buffer: Buffer): boolean {
	const limit = Math.min(buffer.length, 8_192);
	for (let index = 0; index < limit; index++) {
		if (buffer[index] === 0) return true;
	}
	return false;
}

/** 树键统一用正斜杠，跨平台稳定。 */
function toPortablePath(path: string): string {
	return path.split(sep).join("/");
}
