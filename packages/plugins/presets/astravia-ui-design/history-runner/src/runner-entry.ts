/**
 * 设计历史的 node 侧执行体（ADR-0069）。
 *
 * 为什么要有一个独立进程：git 对象文件是无扩展名的二进制。插件的 `fs.readFile`
 * 只对已知二进制扩展名返回 base64，其余按 utf8 解，object 文件走那条路必然损坏。
 * 所以历史读写全部留在 node 侧，渲染进程只发 JSON 指令。
 *
 * 直接使用 Node 原生 `node:zlib` + `node:crypto` 读写标准 Git 松散对象（blob/tree/commit），
 * 不再捆绑 ~390 KB 的 isomorphic-git，把单次冷启动解析开销压缩 20×，同时保持
 * `git --git-dir=.history fsck --full --strict` 100% 兼容。
 *
 * 协议：`node runner.mjs '<json>'` → stdout 一行 JSON。约定 `{ok:true,...}` /
 * `{ok:false,error}`，调用方不解析 stderr。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { unzipSync, type Zippable, zipSync } from "fflate";

/** gitdir 不叫 `.git`：叫 `.git` 会让放进代码仓库的设计变成 embedded repository。 */
const GIT_DIR_NAME = ".history";

/**
 * 永远不进历史的顶层条目。
 *
 * `node_modules` 是性能前提而不是整洁问题：装两个库后设计目录会从 4 个文件涨到
 * 七千多个（ADR-0068 实测），每个回合遍历一遍会明显拖慢回合结束。所以下面的
 * 工作区遍历直接剪掉这些目录，而不是遍历完再过滤。
 */
const IGNORED_TOP_LEVEL = new Set([
	GIT_DIR_NAME,
	".git",
	".snapshots",
	".astravia-design-build",
	"node_modules",
	".notes.json",
	".DS_Store",
]);

const AUTHOR = { name: "Astravia", email: "design@astravia.local" };

/** 画布 manifest。它是生成物式的高频写入，单独变化不构成一个版本。 */
const MANIFEST_FILE = "design.json";

/** 画布正在查看旧版本的标记（插件侧读写，这里只需知道它不算历史内容）。 */
const PEEK_FILE = "peek.json";

/** 本地工作区 stat 缓存（mtime + size → blob oid），避免未改动文件重复读盘哈希。 */
const STAT_CACHE_FILE = ".astravia-design-stat-cache.json";

/** racy-git 防护窗口（毫秒）：与缓存写入或当前时刻过于接近的 mtime 总是回退到内容哈希。 */
const RACY_WINDOW_MS = 5;

/** 提交信息体里的机读尾注：变更文件清单在提交时就已知，存下来省得 log 时逐个算 diff。 */
const TRAILER_PREFIX = "astravia-history: ";

interface CommitTrailer {
	files: string[];
	/** 恢复提交指向的源版本，普通提交没有。 */
	restoredFrom?: string;
}

export interface HistoryCommit {
	sha: string;
	title: string;
	timestamp: number;
	files: string[];
	restoredFrom?: string;
}

interface StatCacheEntry {
	mtimeMs: number;
	size: number;
	oid: string;
}

interface StatCacheData {
	savedAtMs: number;
	entries: Record<string, StatCacheEntry>;
}

interface LoadedStatCache {
	safeBeforeMs: number;
	entries: Record<string, StatCacheEntry>;
}

interface HeadEntry {
	oid: string;
	mode: string;
}

interface WorkEntry {
	oid: string;
	mode: string;
	buf: Buffer | null;
}

interface DirNode {
	files: Array<{ name: string; oid: string; mode: string }>;
	dirs: Map<string, DirNode>;
}

interface GitTreeItem {
	mode: string;
	path: string;
	oid: string;
	type: "blob" | "tree";
}

interface ParsedCommit {
	tree: string;
	parents: string[];
	timestamp: number;
	message: string;
}

function gitdirOf(dir: string): string {
	return join(dir, GIT_DIR_NAME);
}

function toUint8View(buf: Buffer): Uint8Array {
	return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function objectPath(gitdir: string, oid: string): string {
	return join(gitdir, "objects", oid.slice(0, 2), oid.slice(2));
}

function gitObjectOid(type: "blob" | "tree" | "commit", body: Buffer): string {
	return createHash("sha1").update(`${type} ${body.byteLength}\0`).update(body).digest("hex");
}

/** 写标准 Git 松散对象（同 oid 幂等跳过，避免重复压缩与写盘）。 */
function writeGitObject(gitdir: string, type: "blob" | "tree" | "commit", body: Buffer): string {
	const header = Buffer.from(`${type} ${body.byteLength}\0`, "utf8");
	const full = Buffer.concat([header, body]);
	const oid = createHash("sha1").update(full).digest("hex");
	const target = objectPath(gitdir, oid);
	if (fs.existsSync(target)) return oid;
	fs.mkdirSync(dirname(target), { recursive: true });
	const deflated = deflateSync(full, { level: 1 });
	const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
	fs.writeFileSync(tmp, deflated);
	try {
		fs.renameSync(tmp, target);
	} catch {
		fs.rmSync(tmp, { force: true });
		if (!fs.existsSync(target)) fs.writeFileSync(target, deflated);
	}
	return oid;
}

function readGitObject(gitdir: string, oid: string, expectedType?: "blob" | "tree" | "commit"): { type: string; body: Buffer } {
	const raw = inflateSync(fs.readFileSync(objectPath(gitdir, oid)));
	const nul = raw.indexOf(0);
	if (nul < 0) throw new Error(`corrupt git object: ${oid}`);
	const header = raw.subarray(0, nul).toString("utf8");
	const space = header.indexOf(" ");
	if (space < 0) throw new Error(`corrupt git object header: ${oid}`);
	const type = header.slice(0, space);
	if (expectedType && type !== expectedType) {
		throw new Error(`expected git ${expectedType} for ${oid}, got ${type}`);
	}
	return { type, body: raw.subarray(nul + 1) };
}

function parseTreeBody(body: Buffer): GitTreeItem[] {
	const items: GitTreeItem[] = [];
	let offset = 0;
	while (offset < body.byteLength) {
		const space = body.indexOf(0x20, offset);
		if (space < 0) break;
		const nul = body.indexOf(0x00, space + 1);
		if (nul < 0 || nul + 21 > body.byteLength) break;
		const rawMode = body.subarray(offset, space).toString("utf8");
		const name = body.subarray(space + 1, nul).toString("utf8");
		const oid = body.subarray(nul + 1, nul + 21).toString("hex");
		const isTree = rawMode === "40000" || rawMode === "040000";
		items.push({
			mode: isTree ? "040000" : rawMode.padStart(6, "0"),
			path: name,
			oid,
			type: isTree ? "tree" : "blob",
		});
		offset = nul + 21;
	}
	return items;
}

function parseCommitBody(body: Buffer): ParsedCommit {
	const text = body.toString("utf8");
	const sep = text.indexOf("\n\n");
	const headerBlock = sep >= 0 ? text.slice(0, sep) : text;
	const message = sep >= 0 ? text.slice(sep + 2) : "";
	let tree = "";
	const parents: string[] = [];
	let timestamp = 0;
	for (const line of headerBlock.split("\n")) {
		if (line.startsWith("tree ")) {
			tree = line.slice(5).trim();
		} else if (line.startsWith("parent ")) {
			parents.push(line.slice(7).trim());
		} else if (line.startsWith("author ")) {
			const match = line.match(/>\s+(\d+)\s+[+-]\d{4}$/);
			if (match) timestamp = Number(match[1]);
		}
	}
	return { tree, parents, timestamp, message };
}

function formatTimezoneOffset(offsetMinutes: number): string {
	// JS getTimezoneOffset() is minutes behind UTC (+480 for UTC-8, -480 for UTC+8)
	const sign = offsetMinutes <= 0 ? "+" : "-";
	const abs = Math.abs(offsetMinutes);
	const hh = String(Math.floor(abs / 60)).padStart(2, "0");
	const mm = String(abs % 60).padStart(2, "0");
	return `${sign}${hh}${mm}`;
}

/** 仓库不在就建，已存在就什么都不做。 */
function ensureRepository(dir: string): void {
	const gitdir = gitdirOf(dir);
	if (fs.existsSync(join(gitdir, "HEAD"))) return;
	fs.mkdirSync(join(gitdir, "objects"), { recursive: true });
	fs.mkdirSync(join(gitdir, "refs", "heads"), { recursive: true });
	fs.writeFileSync(join(gitdir, "HEAD"), "ref: refs/heads/main\n", "utf8");
	fs.writeFileSync(
		join(gitdir, "config"),
		"[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n",
		"utf8",
	);
}

function resolveRef(gitdir: string, ref: string, depth = 0): string | null {
	if (depth > 8) return null;
	if (/^[0-9a-f]{40}$/i.test(ref)) return ref.toLowerCase();
	const candidates = ref === "HEAD" ? [join(gitdir, "HEAD")] : [join(gitdir, ref), join(gitdir, "refs", "heads", ref)];
	for (const candidate of candidates) {
		if (!fs.existsSync(candidate)) continue;
		const raw = fs.readFileSync(candidate, "utf8").trim();
		if (raw.startsWith("ref: ")) {
			return resolveRef(gitdir, raw.slice(5).trim(), depth + 1);
		}
		if (/^[0-9a-f]{40}$/i.test(raw)) return raw.toLowerCase();
	}
	// Check packed-refs fallback if a repo was ever packed
	const packedPath = join(gitdir, "packed-refs");
	if (fs.existsSync(packedPath)) {
		const lines = fs.readFileSync(packedPath, "utf8").split("\n");
		for (const line of lines) {
			if (!line || line.startsWith("#") || line.startsWith("^")) continue;
			const [oid, name] = line.split(" ");
			if (name === ref && oid && /^[0-9a-f]{40}$/i.test(oid)) return oid.toLowerCase();
		}
	}
	return null;
}

function writeRef(gitdir: string, ref: string, sha: string): void {
	const target = join(gitdir, ref);
	fs.mkdirSync(dirname(target), { recursive: true });
	fs.writeFileSync(target, `${sha}\n`, "utf8");
}

/** 当前 HEAD 指向的分支 ref（如 `refs/heads/main`）；分离 HEAD 时退回 `HEAD`。 */
function currentBranchRef(gitdir: string): string {
	try {
		const raw = fs.readFileSync(join(gitdir, "HEAD"), "utf8").trim();
		if (raw.startsWith("ref: ")) return raw.slice(5).trim();
	} catch {
		// fall through
	}
	return "refs/heads/main";
}

function hasCommits(dir: string): boolean {
	return resolveRef(gitdirOf(dir), "HEAD") !== null;
}

/**
 * 工作区里参与版本控制的相对路径。自己走而不是交给外部 walker：
 * 剪枝必须发生在**下降之前**，否则 node_modules 已经被遍历完了。
 */
function walkWorktreeSync(dir: string): string[] {
	const found: string[] = [];
	const descend = (relative: string): void => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(join(dir, relative), { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (!relative && IGNORED_TOP_LEVEL.has(entry.name)) continue;
			const rel = relative ? `${relative}/${entry.name}` : entry.name;
			if (entry.isDirectory()) {
				descend(rel);
			} else if (entry.isFile()) {
				found.push(rel);
			}
		}
	};
	descend("");
	return found.sort();
}

function loadStatCache(gitdir: string): LoadedStatCache {
	const cachePath = join(gitdir, STAT_CACHE_FILE);
	try {
		const stat = fs.statSync(cachePath);
		const parsed: unknown = JSON.parse(fs.readFileSync(cachePath, "utf8"));
		if (typeof parsed !== "object" || parsed === null) return { safeBeforeMs: 0, entries: {} };
		const data = parsed as Partial<StatCacheData>;
		if (typeof data.savedAtMs !== "number" || typeof data.entries !== "object" || data.entries === null) {
			return { safeBeforeMs: 0, entries: {} };
		}
		const safeBeforeMs = Math.min(data.savedAtMs, stat.mtimeMs, Date.now()) - RACY_WINDOW_MS;
		return { safeBeforeMs, entries: data.entries };
	} catch {
		return { safeBeforeMs: 0, entries: {} };
	}
}

function saveStatCache(gitdir: string, entries: Record<string, StatCacheEntry>): void {
	const payload: StatCacheData = { savedAtMs: Date.now(), entries };
	try {
		fs.writeFileSync(join(gitdir, STAT_CACHE_FILE), JSON.stringify(payload));
	} catch {
		// 缓存写入失败不影响历史正确性，下次退回全量哈希即可。
	}
}

function invalidateStatCache(gitdir: string): void {
	fs.rmSync(join(gitdir, STAT_CACHE_FILE), { force: true });
	fs.rmSync(join(gitdir, "index"), { force: true });
}

function buildMessage(title: string, trailer: CommitTrailer): string {
	const head = title.trim().split("\n")[0]?.slice(0, 200) || "更新设计";
	return `${head}\n\n${TRAILER_PREFIX}${JSON.stringify(trailer)}\n`;
}

function parseMessage(message: string): { title: string; trailer: CommitTrailer } {
	const lines = message.split("\n");
	const title = lines[0] ?? "";
	const trailerLine = lines.find((line) => line.startsWith(TRAILER_PREFIX));
	if (!trailerLine) return { title, trailer: { files: [] } };
	try {
		const parsed: unknown = JSON.parse(trailerLine.slice(TRAILER_PREFIX.length));
		if (typeof parsed !== "object" || parsed === null) return { title, trailer: { files: [] } };
		const record = parsed as { files?: unknown; restoredFrom?: unknown };
		return {
			title,
			trailer: {
				files: Array.isArray(record.files) ? record.files.filter((f): f is string => typeof f === "string") : [],
				restoredFrom: typeof record.restoredFrom === "string" ? record.restoredFrom : undefined,
			},
		};
	} catch {
		return { title, trailer: { files: [] } };
	}
}

/** 递归读取某个 commit 的 tree，纯读 tree 对象，不解压任何 blob。 */
function readCommitTree(gitdir: string, commitRefOrOid: string): Map<string, HeadEntry> {
	const oid = resolveRef(gitdir, commitRefOrOid);
	if (!oid) throw new Error(`commit not found: ${commitRefOrOid}`);
	const { body } = readGitObject(gitdir, oid, "commit");
	const parsed = parseCommitBody(body);
	const entries = new Map<string, HeadEntry>();
	const descend = (treeOid: string, prefix: string): void => {
		const { body: treeBody } = readGitObject(gitdir, treeOid, "tree");
		for (const item of parseTreeBody(treeBody)) {
			const rel = prefix ? `${prefix}/${item.path}` : item.path;
			if (item.type === "tree") {
				descend(item.oid, rel);
			} else {
				entries.set(rel, { oid: item.oid, mode: item.mode });
			}
		}
	};
	descend(parsed.tree, "");
	return entries;
}

interface WorktreeDiff {
	headOid: string | null;
	headEntries: Map<string, HeadEntry>;
	workEntries: Map<string, WorkEntry>;
	changed: string[];
	nextCacheEntries: Record<string, StatCacheEntry>;
	cacheDirty: boolean;
}

/**
 * 在内存里直接对比工作区与 HEAD 树：零 `.history/index` 读写、零 O(N²) `git.add`。
 * commit 与 status 共用——「有没有变、变了什么」永远是同一个答案。
 */
function diffWorktree(dir: string): WorktreeDiff {
	const gitdir = gitdirOf(dir);
	const headOid = resolveRef(gitdir, "HEAD");
	const headEntries = headOid ? readCommitTree(gitdir, headOid) : new Map<string, HeadEntry>();
	const statCache = loadStatCache(gitdir);
	const workFiles = walkWorktreeSync(dir);

	const workEntries = new Map<string, WorkEntry>();
	const nextCacheEntries: Record<string, StatCacheEntry> = {};
	let cacheDirty = false;
	const isWindows = process.platform === "win32";

	for (const rel of workFiles) {
		const fullPath = join(dir, rel);
		let stat: fs.Stats;
		try {
			stat = fs.statSync(fullPath);
		} catch {
			continue;
		}
		const cached = statCache.entries[rel];
		let oid: string;
		let buf: Buffer | null = null;
		if (
			cached &&
			cached.mtimeMs === stat.mtimeMs &&
			cached.size === stat.size &&
			stat.mtimeMs < statCache.safeBeforeMs
		) {
			oid = cached.oid;
		} else {
			buf = fs.readFileSync(fullPath);
			oid = gitObjectOid("blob", buf);
			cacheDirty = true;
		}
		const mode = headEntries.get(rel)?.mode ?? (!isWindows && (stat.mode & 0o111) !== 0 ? "100755" : "100644");
		workEntries.set(rel, { oid, mode, buf });
		nextCacheEntries[rel] = { mtimeMs: stat.mtimeMs, size: stat.size, oid };
	}

	if (!cacheDirty) {
		for (const key of Object.keys(statCache.entries)) {
			if (!workEntries.has(key)) {
				cacheDirty = true;
				break;
			}
		}
	}

	const changed: string[] = [];
	for (const [rel, entry] of workEntries) {
		if (headEntries.get(rel)?.oid !== entry.oid) changed.push(rel);
	}
	for (const rel of headEntries.keys()) {
		if (!workEntries.has(rel)) changed.push(rel);
	}
	changed.sort();

	return { headOid, headEntries, workEntries, changed, nextCacheEntries, cacheDirty };
}

/** Git canonical tree entry ordering: directories compare with a trailing `/`. */
function compareGitTreeEntries(a: GitTreeItem, b: GitTreeItem): number {
	const nameA = a.type === "tree" ? `${a.path}/` : a.path;
	const nameB = b.type === "tree" ? `${b.path}/` : b.path;
	if (nameA < nameB) return -1;
	if (nameA > nameB) return 1;
	return 0;
}

function writeTreeObject(gitdir: string, entries: GitTreeItem[]): string {
	entries.sort(compareGitTreeEntries);
	const parts: Buffer[] = [];
	for (const entry of entries) {
		// Git canonical tree mode omits leading zero on directories ("40000", not "040000")
		const mode = entry.type === "tree" ? "40000" : entry.mode.replace(/^0+/, "");
		parts.push(Buffer.from(`${mode} ${entry.path}\0`, "utf8"));
		parts.push(Buffer.from(entry.oid, "hex"));
	}
	return writeGitObject(gitdir, "tree", Buffer.concat(parts));
}

function writeNestedTree(gitdir: string, workEntries: Map<string, WorkEntry>): string {
	const root: DirNode = { files: [], dirs: new Map() };
	for (const [rel, entry] of workEntries) {
		const parts = rel.split("/");
		let node = root;
		for (let i = 0; i < parts.length - 1; i += 1) {
			const segment = parts[i]!;
			let child = node.dirs.get(segment);
			if (!child) {
				child = { files: [], dirs: new Map() };
				node.dirs.set(segment, child);
			}
			node = child;
		}
		node.files.push({ name: parts[parts.length - 1]!, oid: entry.oid, mode: entry.mode });
	}

	const build = (node: DirNode): string => {
		const entries: GitTreeItem[] = node.files.map((file) => ({
			mode: file.mode,
			path: file.name,
			oid: file.oid,
			type: "blob",
		}));
		for (const [name, child] of node.dirs) {
			entries.push({
				mode: "040000",
				path: name,
				oid: build(child),
				type: "tree",
			});
		}
		return writeTreeObject(gitdir, entries);
	};

	return build(root);
}

/**
 * @param skipManifestOnly 只有 design.json 变了就不落版本。
 */
function commit(
	dir: string,
	title: string,
	restoredFrom?: string,
	skipManifestOnly = false,
): HistoryCommit | null {
	const gitdir = gitdirOf(dir);
	ensureRepository(dir);
	const diff = diffWorktree(dir);
	if (diff.changed.length === 0 || (skipManifestOnly && diff.changed.every((file) => file === MANIFEST_FILE))) {
		if (diff.cacheDirty) saveStatCache(gitdir, diff.nextCacheEntries);
		return null;
	}

	// 只写新增或内容有变化的 blob，未改动的文件直接复用 HEAD 里的 oid。
	for (const [rel, entry] of diff.workEntries) {
		if (diff.headEntries.get(rel)?.oid !== entry.oid) {
			const buf = entry.buf ?? fs.readFileSync(join(dir, rel));
			writeGitObject(gitdir, "blob", buf);
		}
	}

	const rootTreeOid = writeNestedTree(gitdir, diff.workEntries);
	const message = buildMessage(title, { files: diff.changed, restoredFrom });
	const timestamp = Date.now();
	const seconds = Math.floor(timestamp / 1000);
	const tz = formatTimezoneOffset(new Date(timestamp).getTimezoneOffset());
	const ident = `${AUTHOR.name} <${AUTHOR.email}> ${seconds} ${tz}`;
	const commitLines = [`tree ${rootTreeOid}`];
	if (diff.headOid) commitLines.push(`parent ${diff.headOid}`);
	commitLines.push(`author ${ident}`, `committer ${ident}`, "", message);
	const sha = writeGitObject(gitdir, "commit", Buffer.from(commitLines.join("\n"), "utf8"));
	writeRef(gitdir, currentBranchRef(gitdir), sha);
	saveStatCache(gitdir, diff.nextCacheEntries);
	return { sha, title: parseMessage(message).title, timestamp, files: diff.changed, restoredFrom };
}

function log(dir: string, limit: number): HistoryCommit[] {
	const gitdir = gitdirOf(dir);
	let current = resolveRef(gitdir, "HEAD");
	const commits: HistoryCommit[] = [];
	while (current && commits.length < limit) {
		const { body } = readGitObject(gitdir, current, "commit");
		const parsed = parseCommitBody(body);
		const { title, trailer } = parseMessage(parsed.message);
		commits.push({
			sha: current,
			title,
			timestamp: parsed.timestamp * 1000,
			files: trailer.files,
			restoredFrom: trailer.restoredFrom,
		});
		current = parsed.parents[0] ?? null;
	}
	return commits;
}

function pruneEmptyParents(dir: string, filePath: string): void {
	let current = dirname(filePath);
	while (current !== dir && current.startsWith(dir)) {
		try {
			const remaining = fs.readdirSync(current);
			if (remaining.length > 0) break;
			fs.rmdirSync(current);
		} catch {
			break;
		}
		current = dirname(current);
	}
}

/**
 * 直接把目标 commit 的树写回工作区（不依赖 `.history/index`，也不碰 `IGNORED_TOP_LEVEL`）。
 * 删除不在目标树中的工作区设计文件，仅覆写内容不一致的文件，最后清掉 stat 缓存。
 */
function checkoutTree(dir: string, sha: string): void {
	const gitdir = gitdirOf(dir);
	const targetEntries = readCommitTree(gitdir, sha);
	const workFiles = walkWorktreeSync(dir);
	const statCache = loadStatCache(gitdir);
	const existingSet = new Set(workFiles);

	for (const rel of workFiles) {
		if (!targetEntries.has(rel)) {
			const fullPath = join(dir, rel);
			fs.rmSync(fullPath, { force: true });
			pruneEmptyParents(dir, fullPath);
		}
	}

	const isWindows = process.platform === "win32";
	for (const [rel, entry] of targetEntries) {
		if (existingSet.has(rel)) {
			try {
				const stat = fs.statSync(join(dir, rel));
				const cached = statCache.entries[rel];
				if (
					cached &&
					cached.mtimeMs === stat.mtimeMs &&
					cached.size === stat.size &&
					stat.mtimeMs < statCache.safeBeforeMs &&
					cached.oid === entry.oid
				) {
					continue;
				}
			} catch {
				// fall through and write
			}
		}
		const { body } = readGitObject(gitdir, entry.oid, "blob");
		const fullPath = join(dir, rel);
		fs.mkdirSync(dirname(fullPath), { recursive: true });
		fs.writeFileSync(fullPath, body);
		if (!isWindows && entry.mode === "100755") {
			fs.chmodSync(fullPath, 0o755);
		}
	}

	invalidateStatCache(gitdir);
}

function restore(dir: string, sha: string, title: string): HistoryCommit | null {
	checkoutTree(dir, sha);
	return commit(dir, title, sha);
}

function checkoutOnly(dir: string, sha: string): void {
	checkoutTree(dir, sha);
}

/** 某个版本里一个文件的内容（预览、对比用）。 */
function show(dir: string, sha: string, filepath: string): string | null {
	try {
		const gitdir = gitdirOf(dir);
		const oid = resolveRef(gitdir, sha);
		if (!oid) return null;
		const { body: commitBody } = readGitObject(gitdir, oid, "commit");
		let treeOid = parseCommitBody(commitBody).tree;
		const segments = filepath.replaceAll("\\", "/").replace(/^\/+/, "").split("/").filter(Boolean);
		for (let i = 0; i < segments.length; i += 1) {
			const seg = segments[i]!;
			const { body: treeBody } = readGitObject(gitdir, treeOid, "tree");
			const item = parseTreeBody(treeBody).find((entry) => entry.path === seg);
			if (!item) return null;
			if (i === segments.length - 1) {
				if (item.type !== "blob") return null;
				return readGitObject(gitdir, item.oid, "blob").body.toString("utf8");
			}
			if (item.type !== "tree") return null;
			treeOid = item.oid;
		}
		return null;
	} catch {
		return null;
	}
}

/** 内容哈希：给物化后的 runner 做版本标识，也用于调试。 */
export function contentDigest(text: string): string {
	return createHash("sha1").update(text).digest("hex").slice(0, 12);
}

/** 把 `.history/` 打成一个 zip 落到 `out`（导出 `.astravia-design-share` 用）。 */
function packHistory(dir: string, out: string): number {
	const gitdir = gitdirOf(dir);
	if (!fs.existsSync(gitdir)) return 0;
	const entries: Zippable = {};
	const walk = (relative: string): void => {
		for (const entry of fs.readdirSync(join(gitdir, relative), { withFileTypes: true })) {
			const rel = relative ? `${relative}/${entry.name}` : entry.name;
			if (rel === "thumbs" || rel.startsWith("thumbs/")) continue;
			if (rel === PEEK_FILE || rel === STAT_CACHE_FILE) continue;
			if (entry.isDirectory()) {
				walk(rel);
			} else if (entry.isFile()) {
				const view = toUint8View(fs.readFileSync(join(gitdir, rel)));
				entries[rel] = [view, { level: rel.startsWith("objects/") ? 0 : 1 }];
			}
		}
	};
	walk("");
	const zipped = zipSync(entries);
	fs.writeFileSync(out, zipped);
	return zipped.byteLength;
}

/** 从 zip 还原 `.history/`。已经有历史就不覆盖——导入产生的是一份新设计。 */
function unpackHistory(dir: string, from: string): number {
	const gitdir = gitdirOf(dir);
	if (fs.existsSync(join(gitdir, "HEAD"))) return 0;
	const entries = unzipSync(toUint8View(fs.readFileSync(from)));
	let written = 0;
	for (const [rel, bytes] of Object.entries(entries)) {
		if (rel.endsWith("/") || rel === STAT_CACHE_FILE) continue;
		const target = join(gitdir, rel);
		fs.mkdirSync(dirname(target), { recursive: true });
		fs.writeFileSync(target, bytes);
		written++;
	}
	return written;
}

interface Request {
	cmd: string;
	dir: string;
	title?: string;
	sha?: string;
	filepath?: string;
	limit?: number;
	out?: string;
	from?: string;
	skipManifestOnly?: boolean;
}

function dispatch(request: Request): unknown {
	switch (request.cmd) {
		case "init": {
			ensureRepository(request.dir);
			return { initialized: true, hasCommits: hasCommits(request.dir) };
		}
		case "commit": {
			const result = commit(request.dir, request.title ?? "更新设计", undefined, request.skipManifestOnly === true);
			return { committed: result !== null, commit: result };
		}
		case "log":
			return { commits: log(request.dir, request.limit ?? 100) };
		case "restore": {
			if (!request.sha) throw new Error("restore requires sha");
			const result = restore(request.dir, request.sha, request.title ?? "恢复到历史版本");
			return { committed: result !== null, commit: result };
		}
		case "pack": {
			if (!request.out) throw new Error("pack requires out");
			return { size: packHistory(request.dir, request.out) };
		}
		case "unpack": {
			if (!request.from) throw new Error("unpack requires from");
			return { files: unpackHistory(request.dir, request.from) };
		}
		case "status": {
			ensureRepository(request.dir);
			const diff = diffWorktree(request.dir);
			if (diff.cacheDirty) saveStatCache(gitdirOf(request.dir), diff.nextCacheEntries);
			return { changed: diff.changed, dirty: diff.changed.length > 0, files: diff.changed };
		}
		case "checkout": {
			if (!request.sha) throw new Error("checkout requires sha");
			checkoutOnly(request.dir, request.sha);
			return { checkedOut: request.sha };
		}
		case "show": {
			if (!request.sha || !request.filepath) throw new Error("show requires sha and filepath");
			return { content: show(request.dir, request.sha, request.filepath) };
		}
		default:
			throw new Error(`unknown command: ${request.cmd}`);
	}
}

function main(): void {
	const raw = process.argv[2];
	if (!raw) {
		process.stdout.write(`${JSON.stringify({ ok: false, error: "missing request" })}\n`);
		process.exitCode = 1;
		return;
	}
	try {
		const request = JSON.parse(raw) as Request;
		const payload = dispatch(request);
		process.stdout.write(`${JSON.stringify({ ok: true, ...(payload as object) })}\n`);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
		process.exitCode = 1;
	}
}

main();
