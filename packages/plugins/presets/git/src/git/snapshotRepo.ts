import type { PluginCommandRunResult } from "@astravia-org/plugin-sdk";
import { resolveRepoRoot } from "./run";
import { getGitCommand, notifyInfo, shadowRepoCache, translate } from "./runtime";

/**
 * 一个目录的轮次快照存在哪里。
 *
 * Git 工作区直接用仓库自己的对象库；其它目录（SVN 检出、普通文件夹）在数据目录下的
 * `turn-snapshots/` 里开一个**影子仓库**：一个裸 git 目录，把它当作工作树。项目本身
 * 因此不会多出 `.git`，它自己的版本控制也看不到任何东西。两种存储都通过
 * {@link snapshotGit} 回答同一组问题，所以 diff、撤回与逐行留言不必分两套实现。
 */
export type SnapshotRepo = { kind: "repo"; root: string } | { kind: "shadow"; root: string; gitDir: string };

/** 一次影子快照最多接纳多少新文件；超过即判定目录太大。 */
export const SHADOW_MAX_NEW_FILES = 20_000;

/** 不小于这个大小的文件不进影子快照。 */
export const SHADOW_LARGE_FILE_BYTES = 5 * 1024 * 1024;

/** 影子仓库超过这个体积就不再取快照。 */
export const SHADOW_MAX_STORE_BYTES = 500 * 1024 * 1024;

/** 除审阅仍在引用的树之外保留的快照数：最近一份，加上期间开始的一轮。 */
const SHADOW_KEEP_RECENT = 3;

const KEEP_REF_PREFIX = "refs/astravia/keep/";

/** 替身大文件的空 blob（`git hash-object -w /dev/null` 的 SHA-1）。 */
export const SKIPPED_BLOB = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";

/**
 * 不该进快照的目录：其它版本控制系统的元数据、依赖与构建产物。Git 仓库靠 `.gitignore`
 * 回答这个问题；没有 `.gitignore` 的普通目录否则会把 `node_modules` 整个搬进快照。
 * 目录里真有的 `.gitignore` 仍会在上面叠加生效。
 */
const SHADOW_EXCLUDED_DIRS = [
	".git",
	".svn",
	".hg",
	".bzr",
	"CVS",
	"node_modules",
	"bower_components",
	".venv",
	"venv",
	"__pycache__",
	".gradle",
	".next",
	".nuxt",
	".turbo",
	".cache",
	"dist",
	"build",
	"target",
	// Unity 与 Unreal 的缓存：占了游戏项目的大半体积，全不是源码。
	"Library",
	"Temp",
	"Intermediate",
	"DerivedDataCache",
];

const SHADOW_EXCLUDED_FILES = [".DS_Store", "Thumbs.db"];

/** 限制影子 `git add` 只收该收的东西。 */
export const SHADOW_PATHSPEC = [
	".",
	...SHADOW_EXCLUDED_DIRS.map((dir) => `:(exclude,glob)**/${dir}/**`),
	...SHADOW_EXCLUDED_FILES.map((file) => `:(exclude,glob)**/${file}`),
];

interface ShadowEntry {
	gitDir: string;
	disabled: boolean;
}

/**
 * 换行符转换会让写回的文件与原件不同（Windows 上的 git 默认 `core.autocrlf=true`），
 * 所以影子命令按原字节存取。
 */
const SHADOW_CONFIG = ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false"];

/** 在项目目录里对快照存储跑一条 git 命令。 */
export function snapshotGit(
	repo: SnapshotRepo,
	args: string[],
	options: { env?: Record<string, string>; timeoutMs?: number; stdoutEncoding?: "utf8" | "base64" } = {},
): Promise<PluginCommandRunResult> {
	// 用 `--work-tree=.` 而不是绝对路径：远程项目的 `root` 是 `ssh://` 工作区标识，
	// 只有 cwd 会被宿主翻译到远端机器上。
	const prefix = repo.kind === "shadow" ? [...SHADOW_CONFIG, `--git-dir=${repo.gitDir}`, "--work-tree=."] : [];
	return getGitCommand().run("git", [...prefix, ...args], { cwd: repo.root, ...options });
}

export function gitFailure(res: PluginCommandRunResult, what: string): Error {
	return new Error(res.stderr.trim() || `git ${what} failed (exit ${res.exitCode})`);
}

/** `root` 的影子仓库名：稳定、且能当文件名。 */
export function shadowRepoName(root: string): string {
	// 两趟不同偏移的 FNV-1a：64 位足以把无关项目分开。
	let a = 0x811c9dc5;
	let b = 0x01000193;
	for (let i = 0; i < root.length; i++) {
		const c = root.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193) >>> 0;
		b = Math.imul(b ^ c, 0x811c9dc5) >>> 0;
	}
	const base = root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
	const slug = base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "").slice(0, 40) || "project";
	return `${slug}-${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}.git`;
}

/** 按文件系统的方式比较路径：Windows 的分隔符与盘符大小写都会变。 */
function comparablePath(path: string): string {
	const slashed = path.replace(/\\/g, "/").replace(/\/+$/, "");
	return /^[A-Za-z]:\//.test(slashed) ? slashed.toLowerCase() : slashed;
}

async function openShadow(root: string): Promise<ShadowEntry | null> {
	const git = getGitCommand();
	// git 在跑项目的那台机器上展开 `~`：这是唯一能给远程项目指出其 home 的写法。
	const home = await git.run("git", ["-c", "astravia.home=~/.astravia", "config", "--type=path", "--get", "astravia.home"], {
		cwd: root,
	});
	const astraviaHome = home.stdout.trim();
	if (home.exitCode !== 0 || !astraviaHome || astraviaHome.startsWith("~")) return null;
	// Astravia 自己的目录（每个纯对话在 conversation/ 下有一个）不是给人审阅的项目。
	// workspace/ 是例外：新建项目默认落在这里。
	const astraviaRoot = `${comparablePath(astraviaHome)}/`;
	const dir = `${comparablePath(root)}/`;
	if (dir.startsWith(astraviaRoot) && !dir.startsWith(`${astraviaRoot}workspace/`)) return null;
	const gitDir = `${astraviaHome}/turn-snapshots/${shadowRepoName(root)}`;
	// 对已存在的仓库再 init 不会动内容；空模板免得 git 把示例钩子复制进去。
	// 即便用户默认 SHA-256 也用 SHA-1：替身大文件用的是 SHA-1 的空 blob。
	const init = await git.run(
		"git",
		["-c", "init.defaultObjectFormat=sha1", "init", "--bare", "--quiet", "--template=", gitDir],
		{ cwd: root },
	);
	if (init.exitCode !== 0) return null;
	const flag = await git.run("git", [`--git-dir=${gitDir}`, "config", "--get", "astravia.disabled"], { cwd: root });
	return { gitDir, disabled: flag.stdout.trim() === "true" };
}

/**
 * `cwd` 的快照存储；没有时返回 null：git 不可用、目录已被判定太大，或者它不是 Git
 * 仓库而 `allowShadow` 关闭（此时不会开影子仓库）。
 */
export async function resolveSnapshotRepo(cwd: string, { allowShadow = true } = {}): Promise<SnapshotRepo | null> {
	const root = await resolveRepoRoot(cwd);
	if (root) return { kind: "repo", root };
	if (!allowShadow) return null;
	const cache = shadowRepoCache<Promise<ShadowEntry | null>>();
	let entry = cache.get(cwd);
	if (!entry) {
		entry = openShadow(cwd).catch(() => null);
		cache.set(cwd, entry);
		// 失败（git 还没装）下一轮重试，不记成结论。
		void entry.then((value) => {
			if (!value) cache.delete(cwd);
		});
	}
	const shadow = await entry;
	if (!shadow || shadow.disabled) return null;
	return { kind: "shadow", root: cwd, gitDir: shadow.gitDir };
}

/**
 * 下一次快照时重新打开影子仓库。设置 → 存储空间可以在应用运行期间把它删掉；
 * 重开等于重建，而不是之后每一轮都失败。
 */
export function forgetShadowRepo(cwd: string): void {
	shadowRepoCache().delete(cwd);
}

/** 影子快照放弃了这个目录时抛出；存储已停用。 */
export class ShadowRepoDisabled extends Error {}

/**
 * 拒绝操作自 `repo` 解析之后已被停用的存储：再取一次快照会把刚腾出来的空间填回去，
 * 而且没有东西再来裁它。
 */
export async function assertShadowEnabled(repo: SnapshotRepo & { kind: "shadow" }): Promise<void> {
	const entry = await shadowRepoCache<Promise<ShadowEntry | null>>().get(repo.root);
	if (entry?.disabled) throw new ShadowRepoDisabled(`Turn snapshots disabled for ${repo.root}`);
}

/**
 * 停止给一个目录取影子快照并释放已占的空间。记在影子仓库自己的配置里，重启与换机器都生效。
 */
export async function disableShadowRepo(repo: SnapshotRepo & { kind: "shadow" }): Promise<ShadowRepoDisabled> {
	await snapshotGit(repo, ["config", "astravia.disabled", "true"]);
	const entry = await shadowRepoCache<Promise<ShadowEntry | null>>().get(repo.root);
	if (entry) entry.disabled = true;
	const refs = await snapshotGit(repo, ["for-each-ref", "--format=%(refname)", KEEP_REF_PREFIX]);
	for (const ref of refs.stdout.split("\n").filter(Boolean)) await snapshotGit(repo, ["update-ref", "-d", ref]);
	await snapshotGit(repo, ["read-tree", "--empty"]);
	await snapshotGit(repo, ["prune", "--expire=now"]);
	notifyInfo(translate("review.shadowDisabled"));
	return new ShadowRepoDisabled(`Turn snapshots disabled for ${repo.root}`);
}

/** 影子快照即将第一次收进来的东西。 */
export interface NewFiles {
	files: string[];
	/**
	 * 目录里的 Git 仓库（以 `dir/` 列出）。对没有任何提交的仓库 `git add` 会直接失败，
	 * 所以它们留在快照之外。
	 */
	nestedRepos: string[];
}

/**
 * 列出一个影子快照会新增的文件。会带进太多文件的目录在哈希任何内容之前就被停用；
 * 其它失败只让这一次快照作废。
 */
export async function listNewFiles(repo: SnapshotRepo & { kind: "shadow" }, timeoutMs: number): Promise<NewFiles> {
	let res: PluginCommandRunResult;
	try {
		res = await snapshotGit(repo, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...SHADOW_PATHSPEC], { timeoutMs });
	} catch (error) {
		// 宿主会拒绝超限输出：那是几十万个新文件。
		if (/output exceeded/i.test(error instanceof Error ? error.message : String(error))) throw await disableShadowRepo(repo);
		throw error;
	}
	if (res.exitCode !== 0) throw gitFailure(res, "ls-files");
	const entries = res.stdout.split("\0").filter(Boolean);
	if (entries.length > SHADOW_MAX_NEW_FILES) throw await disableShadowRepo(repo);
	return {
		files: entries.filter((entry) => !entry.endsWith("/")),
		nestedRepos: entries.filter((entry) => entry.endsWith("/")),
	};
}

/** 把嵌套仓库挡在影子 `git add` 之外的 pathspec。 */
export function nestedRepoExcludes(nestedRepos: readonly string[]): string[] {
	return nestedRepos.map((dir) => `:(exclude,literal)${dir}`);
}

/**
 * 解析 `ls-files --debug -z`：每个路径以 NUL 结尾，后面跟着它缩进的 stat 行（其中一行是
 * `size: N`），一直延续到下一个路径。
 */
export function parseIndexSizes(raw: string): Map<string, number> {
	const out = new Map<string, number>();
	const chunks = raw.split("\0");
	let path = chunks[0] ?? "";
	for (let i = 1; i < chunks.length; i++) {
		const chunk = chunks[i] ?? "";
		const cut = chunk.lastIndexOf("\n");
		const stats = cut === -1 ? chunk : chunk.slice(0, cut);
		const size = /\bsize: (\d+)/.exec(stats);
		if (path && size) out.set(path, Number(size[1]));
		path = cut === -1 ? "" : chunk.slice(cut + 1);
	}
	return out;
}

/** 每条 `ls-files` / `update-index` 命令的字符数：远在 Windows 的 32K 限制之内。 */
const BATCH_CHARS = 8_000;

/** 把 `paths` 分批，使每批（每个路径再加 `overhead` 个字符）放得进一条命令行。 */
function batchPaths(paths: readonly string[], overhead = 1): string[][] {
	const batches: string[][] = [];
	let current: string[] = [];
	let chars = 0;
	for (const path of paths) {
		const cost = path.length + overhead;
		if (current.length > 0 && chars + cost > BATCH_CHARS) {
			batches.push(current);
			current = [];
			chars = 0;
		}
		current.push(path);
		chars += cost;
	}
	if (current.length > 0) batches.push(current);
	return batches;
}

/**
 * 把刚暂存的 `added` 里的大文件从影子索引里拿掉。每个换成空占位并标 skip-worktree，
 * 之后 `git add -A` 既不会再哈希它，也不会报它变了。返回是否丢掉过东西（它的 blob
 * 就等下一次 prune 回收）。
 */
export async function evictLargeFiles(repo: SnapshotRepo & { kind: "shadow" }, added: readonly string[]): Promise<boolean> {
	const large: string[] = [];
	for (const batch of batchPaths(added)) {
		const res = await snapshotGit(repo, ["--literal-pathspecs", "ls-files", "--debug", "-z", "--", ...batch]);
		if (res.exitCode !== 0) throw gitFailure(res, "ls-files");
		for (const [path, size] of parseIndexSizes(res.stdout)) if (size >= SHADOW_LARGE_FILE_BYTES) large.push(path);
	}
	if (large.length === 0) return false;
	const empty = await snapshotGit(repo, ["hash-object", "-w", "/dev/null"]);
	if (empty.exitCode !== 0) throw gitFailure(empty, "hash-object");
	// update-index 的每个路径都要跟在 `--cacheinfo 100644,<blob>,` 后面（--skip-worktree 那条更短）。
	for (const batch of batchPaths(large, `--cacheinfo 100644,${SKIPPED_BLOB},`.length + 2)) {
		const cacheinfo = batch.flatMap((path) => ["--cacheinfo", `100644,${SKIPPED_BLOB},${path}`]);
		const put = await snapshotGit(repo, ["update-index", "--add", ...cacheinfo]);
		if (put.exitCode !== 0) throw gitFailure(put, "update-index");
		const skip = await snapshotGit(repo, ["update-index", "--skip-worktree", "--", ...batch]);
		if (skip.exitCode !== 0) throw gitFailure(skip, "update-index");
	}
	return true;
}

let keepSequence = 0;

/**
 * 用一个 ref 钉住新快照树。影子仓库会立刻回收没被引用的东西，所以树必须在下次 prune
 * 之前钉住。ref 名按创建时间排序。
 */
export async function keepTree(repo: SnapshotRepo & { kind: "shadow" }, tree: string): Promise<void> {
	const name = `${Date.now().toString().padStart(15, "0")}-${(keepSequence++ % 10_000).toString().padStart(4, "0")}`;
	const res = await snapshotGit(repo, ["update-ref", `${KEEP_REF_PREFIX}${name}`, tree]);
	if (res.exitCode !== 0) throw gitFailure(res, "update-ref");
}

/** 仓库对象在磁盘上占的字节数，来自 `count-objects -v`（它按 KiB 报）。 */
export function parseObjectStoreBytes(raw: string): number {
	let kib = 0;
	for (const line of raw.split("\n")) {
		const match = /^(size|size-pack|size-garbage): (\d+)$/.exec(line.trim());
		if (match) kib += Number(match[2]);
	}
	return kib * 1024;
}

/**
 * 除了仍在用的和最近几份之外，删掉全部快照，再一次性回收它们的对象。影子仓库只服务
 * 「上一轮」的审阅，所以体积大约是一份压缩后的项目。超过 {@link SHADOW_MAX_STORE_BYTES}
 * 就停用该目录。
 *
 * 必须在快照队列里跑：已经写入但还没钉住的树会被一起回收。
 */
export async function pruneShadowRepo(repo: SnapshotRepo & { kind: "shadow" }, inUse: ReadonlySet<string>): Promise<void> {
	const refs = await snapshotGit(repo, ["for-each-ref", "--sort=refname", "--format=%(refname) %(objectname)", KEEP_REF_PREFIX]);
	if (refs.exitCode !== 0) throw gitFailure(refs, "for-each-ref");
	const entries = refs.stdout
		.split("\n")
		.filter(Boolean)
		.map((line) => line.split(" ") as [string, string]);
	const recent = new Set(entries.slice(-SHADOW_KEEP_RECENT).map(([ref]) => ref));
	for (const [ref, tree] of entries) {
		if (recent.has(ref) || inUse.has(tree)) continue;
		await snapshotGit(repo, ["update-ref", "-d", ref]);
	}
	const prune = await snapshotGit(repo, ["prune", "--expire=now"]);
	if (prune.exitCode !== 0) throw gitFailure(prune, "prune");
	const count = await snapshotGit(repo, ["count-objects", "-v"]);
	if (count.exitCode === 0 && parseObjectStoreBytes(count.stdout) > SHADOW_MAX_STORE_BYTES) {
		throw await disableShadowRepo(repo);
	}
}
