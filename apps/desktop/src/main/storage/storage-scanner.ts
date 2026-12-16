import { type Dirent, lstatSync, readdirSync, readFileSync, type Stats } from "node:fs";
import { join } from "node:path";
import {
	STORAGE_GROUP_IDS,
	STORAGE_IDLE_DAYS,
	type StorageCandidate,
	type StorageCandidateKind,
	type StorageGroupId,
	type StorageNode,
	type StorageOwnerTree,
	type StorageScan,
} from "../../shared/storage.js";
import {
	BUILD_MANIFESTS,
	BUILD_OUTPUT_NAMES,
	DEPENDENCY_LOCKFILES,
	hasSensitiveName,
	STORAGE_STAGING_DIR,
} from "./storage-rules.js";

/**
 * 纯文件系统扫描，跑在独立 worker 里：十几 GB 的目录有几十万个文件，放主进程会拖慢输入。
 * 因此这里刻意用同步 API，既不占主线程，也不占主进程共用的 libuv 线程池。
 */
export interface StorageScanInput {
	home: string;
	now: number;
	/** 对话目录绝对路径 → 会话文件与最近写入时间。 */
	sessions: { cwd: string; sessionPath: string; updatedAt: number }[];
	/** Electron 会话数据位于数据目录内时的相对路径。 */
	appDataDir?: string;
	/** 额外要作为「会话」展示的存储目录（默认对话、各项目分片、团队会话等），路径相对数据目录。 */
	sessionStores?: readonly {
		readonly path: string;
		readonly title?: string;
		readonly group?: "conversations" | "projects";
	}[];
}

const LARGEST_LIMIT = 8;
/** 逐层查看时每层最多列出的项数；再多也看不清，其余合并显示。 */
const EXPLORER_LIMIT = 12;
const EXPLORER_MIN_SHARE = 0.01;
/** 更小的项目不值得让用户逐条过目。 */
const MIN_REVIEW_BYTES = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const TOP_LEVEL_GROUPS: Record<string, StorageGroupId> = {
	conversation: "conversations",
	"im-gateway": "conversations",
	workspace: "projects",
	knowledges: "knowledge",
	agent: "history",
	"agent-teams": "history",
	"plugin-data": "plugins",
	"plugin-services": "plugins",
	"plugin-images": "plugins",
	plugins: "plugins",
	skills: "plugins",
	runtimes: "runtimes",
	"electron-user-data": "app",
	"desktop-app": "app",
	cache: "app",
	"image-cache": "app",
	"turn-snapshots": "plugins",
};

interface OwnerWalk {
	path: string;
	group: "conversations" | "projects";
	newestFileAt: number;
	candidates: StorageCandidate[];
}

export function scanStorage(input: StorageScanInput): StorageScan {
	const seenLinks = new Set<string>();
	const groups = new Map<StorageGroupId, number>(STORAGE_GROUP_IDS.map((id) => [id, 0]));
	const candidates: StorageCandidate[] = [];
	const owners: StorageOwnerTree[] = [];
	const sessionByCwd = new Map<string, { sessionPath: string; updatedAt: number }>();
	for (const session of input.sessions) {
		const known = sessionByCwd.get(session.cwd);
		if (!known || known.updatedAt < session.updatedAt) sessionByCwd.set(session.cwd, session);
	}

	const abs = (path: string) => join(input.home, path);

	/** 同一 inode 的硬链接只计一次；符号链接只算自身，绝不跟随。 */
	function fileBytes(stat: Stats): number {
		if (stat.nlink > 1 && stat.ino !== 0) {
			const key = `${stat.dev}:${stat.ino}`;
			if (seenLinks.has(key)) return 0;
			seenLinks.add(key);
		}
		return stat.blocks > 0 ? stat.blocks * 512 : stat.size;
	}

	function measure(path: string): number {
		let bytes = 0;
		const pending = [path];
		for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
			for (const entry of entriesOf(abs(current))) {
				const child = `${current}/${entry.name}`;
				if (entry.isDirectory()) pending.push(child);
				else {
					const stat = statOf(abs(child));
					if (stat) bytes += fileBytes(stat);
				}
			}
		}
		return bytes;
	}

	function addCandidate(
		target: StorageCandidate[],
		fields: Omit<StorageCandidate, "id" | "lastActiveAt"> & { lastActiveAt?: number | null },
	): void {
		target.push({ ...fields, id: `${fields.kind}:${fields.path}`, lastActiveAt: fields.lastActiveAt ?? null });
	}

	function containsSensitive(path: string): boolean {
		return entriesOf(abs(path)).some(
			(entry) => hasSensitiveName(entry.name) || (entry.isDirectory() && containsSensitive(`${path}/${entry.name}`)),
		);
	}

	function walkOwned(path: string, owner: OwnerWalk): { bytes: number; children: StorageNode[] } {
		let bytes = 0;
		const nodes: StorageNode[] = [];
		const entries = entriesOf(abs(path));
		const names = new Set(entries.map((entry) => entry.name));
		for (const entry of entries) {
			const child = `${path}/${entry.name}`;
			if (!entry.isDirectory()) {
				const stat = statOf(abs(child));
				if (!stat) continue;
				const size = fileBytes(stat);
				bytes += size;
				if (size > 0) nodes.push({ name: entry.name, bytes: size, directory: false });
				if (entry.name !== ".DS_Store") owner.newestFileAt = Math.max(owner.newestFileAt, stat.mtimeMs);
				continue;
			}
			// 版本库与会话数据只计体积，里面永远不产生候选。
			if (entry.name === ".git" || entry.name === ".astravia") {
				const size = measure(child);
				bytes += size;
				if (size > 0) nodes.push({ name: entry.name, bytes: size, directory: true });
				continue;
			}
			const found = classifyOwned(child, entry.name, names);
			if (!found) {
				const inner = walkOwned(child, owner);
				bytes += inner.bytes;
				if (inner.bytes > 0) {
					nodes.push({
						name: entry.name,
						bytes: inner.bytes,
						directory: true,
						...(inner.children.length > 0 ? { children: inner.children } : {}),
					});
				}
				continue;
			}
			const childBytes = measure(child);
			bytes += childBytes;
			if (childBytes > 0) nodes.push({ name: entry.name, bytes: childBytes, directory: true });
			if (childBytes < MIN_REVIEW_BYTES) continue;
			addCandidate(owner.candidates, {
				...found,
				group: owner.group,
				path: child,
				owner: owner.path,
				bytes: childBytes,
				tier: "review",
			});
		}
		const children = nodes
			.filter((node) => node.bytes >= bytes * EXPLORER_MIN_SHARE)
			.sort((a, b) => b.bytes - a.bytes)
			.slice(0, EXPLORER_LIMIT);
		return { bytes, children };
	}

	function classifyOwned(
		path: string,
		name: string,
		siblings: ReadonlySet<string>,
	): Pick<StorageCandidate, "kind" | "disposal" | "restoreCommand" | "evidence"> | null {
		if (name === "node_modules") {
			if (!siblings.has("package.json"))
				return { ...UNRESTORABLE, kind: "dependencies", evidence: ["no package.json"] };
			const lock = DEPENDENCY_LOCKFILES.find(([file]) => siblings.has(file));
			return lock
				? {
						kind: "dependencies",
						disposal: "delete",
						restoreCommand: lock[1],
						evidence: ["package.json", `lockfile: ${lock[0]}`],
					}
				: {
						kind: "dependencies",
						disposal: "trash",
						restoreCommand: "npm install",
						evidence: ["package.json", "no lockfile: versions may differ after reinstall"],
					};
		}
		if (statOf(abs(`${path}/pyvenv.cfg`))) {
			const manifests = ["uv.lock", "poetry.lock", "pyproject.toml", "requirements.txt"].filter((file) =>
				siblings.has(file),
			);
			return {
				...UNRESTORABLE,
				kind: "python-venv",
				evidence: manifests.length > 0 ? manifests.map((file) => `manifest: ${file}`) : ["no dependency manifest"],
			};
		}
		if (BUILD_OUTPUT_NAMES.has(name)) {
			const manifest = BUILD_MANIFESTS.find((file) => siblings.has(file));
			// 部署目录常把数据库和密钥放进产物目录，那可能是唯一副本。
			if (!manifest || containsSensitive(path)) return null;
			return { ...UNRESTORABLE, kind: "build-output", evidence: [`manifest: ${manifest}`] };
		}
		return null;
	}

	function scanOwners(root: string, group: "conversations" | "projects"): number {
		let bytes = 0;
		for (const entry of entriesOf(abs(root))) {
			const path = `${root}/${entry.name}`;
			if (!entry.isDirectory()) {
				const stat = statOf(abs(path));
				if (stat) bytes += fileBytes(stat);
				continue;
			}
			if (entry.name === ".astravia") {
				bytes += measure(path);
				continue;
			}
			const owner: OwnerWalk = { path, group, newestFileAt: 0, candidates: [] };
			const { bytes: ownerBytes, children: allChildren } = walkOwned(path, owner);
			// 小项目也要能逐层看，大项目里的零碎则不必带给界面。
			const children = pruneNodes(allChildren, Math.min(MIN_REVIEW_BYTES, ownerBytes * EXPLORER_MIN_SHARE));
			bytes += ownerBytes;
			const session = sessionByCwd.get(abs(path));
			const lastActiveAt = Math.max(owner.newestFileAt, session?.updatedAt ?? 0) || null;
			owners.push({ path, group, bytes: ownerBytes, lastActiveAt, sessionPath: session?.sessionPath, children });
			for (const candidate of owner.candidates) {
				candidate.lastActiveAt = lastActiveAt;
				const idle = lastActiveAt !== null && input.now - lastActiveAt >= STORAGE_IDLE_DAYS * DAY_MS;
				if (
					root === "conversation" &&
					candidate.kind === "dependencies" &&
					candidate.disposal === "delete" &&
					idle
				) {
					candidate.tier = "manual";
				}
				candidates.push(candidate);
			}
		}
		return bytes;
	}

	function scanCacheDir(path: string, kind: StorageCandidateKind, group: StorageGroupId): void {
		const bytes = measure(path);
		if (bytes === 0) return;
		addCandidate(candidates, {
			kind,
			group,
			path,
			bytes,
			tier: "manual",
			disposal: "delete",
			restoreCommand: null,
			evidence: ["downloaded again when needed"],
		});
	}

	/** 每个非 Git 项目一个影子仓库；删掉只丢上一轮的撤回能力，下一轮重新建立。 */
	function scanTurnSnapshots(): void {
		const root = "turn-snapshots";
		for (const entry of entriesOf(abs(root))) {
			if (!entry.isDirectory()) continue;
			const path = `${root}/${entry.name}`;
			const bytes = measure(path);
			if (bytes === 0) continue;
			addCandidate(candidates, {
				kind: "turn-snapshot",
				group: "plugins",
				path,
				bytes,
				lastActiveAt: statOf(abs(path))?.mtimeMs ?? null,
				tier: "manual",
				disposal: "delete",
				restoreCommand: null,
				evidence: ["recreated on the next turn; the last turn of that folder can no longer be reverted"],
			});
		}
	}

	function scanNpxPackages(): void {
		const root = "runtimes/.npm-cache/_npx";
		for (const entry of entriesOf(abs(root))) {
			if (!entry.isDirectory()) continue;
			const path = `${root}/${entry.name}`;
			const bytes = measure(path);
			if (bytes < MIN_REVIEW_BYTES) continue;
			addCandidate(candidates, {
				kind: "npx-package",
				group: "runtimes",
				path,
				bytes,
				lastActiveAt: statOf(abs(path))?.mtimeMs ?? null,
				tier: "review",
				disposal: "delete",
				restoreCommand: null,
				evidence: readNpxPackageNames(abs(path)).map((name) => `package: ${name}`),
			});
		}
	}

	let totalBytes = 0;
	for (const entry of entriesOf(input.home)) {
		// 上次清理中断留下的残余由清理流程回收，不计入用户看到的数字。
		if (entry.name === STORAGE_STAGING_DIR) continue;
		const group = TOP_LEVEL_GROUPS[entry.name] ?? "other";
		let bytes = 0;
		if (!entry.isDirectory()) {
			const stat = statOf(abs(entry.name));
			if (stat) bytes = fileBytes(stat);
		} else if (entry.name === "conversation") bytes = scanOwners("conversation", "conversations");
		else if (entry.name === "workspace") bytes = scanOwners("workspace", "projects");
		else if (entry.name === "im-gateway") {
			for (const child of entriesOf(abs(entry.name))) {
				const path = `${entry.name}/${child.name}`;
				if (child.name === "conversation" && child.isDirectory()) bytes += scanOwners(path, "conversations");
				else if (child.isDirectory()) bytes += measure(path);
				else {
					const stat = statOf(abs(path));
					if (stat) bytes += fileBytes(stat);
				}
			}
		} else bytes = measure(entry.name);
		totalBytes += bytes;
		groups.set(group, (groups.get(group) ?? 0) + bytes);
	}

	// 缓存目录已在上面整体计过一次；单独量它们时硬链接去重要重新开始。
	seenLinks.clear();
	scanCacheDir("runtimes/.npm-cache/_cacache", "npm-cache", "runtimes");
	scanCacheDir("runtimes/.npm-cache/_prebuilds", "npm-cache", "runtimes");
	scanCacheDir("runtimes/.pip-cache", "pip-cache", "runtimes");
	if (input.appDataDir) {
		scanCacheDir(`${input.appDataDir}/Cache`, "app-cache", "app");
		scanCacheDir(`${input.appDataDir}/Code Cache`, "app-cache", "app");
	}
	scanTurnSnapshots();
	scanNpxPackages();

	for (const candidate of candidates) {
		if (candidate.tier !== "manual") continue;
		groups.set(candidate.group, Math.max(0, (groups.get(candidate.group) ?? 0) - candidate.bytes));
	}

	const listedOwnerPaths = new Set(owners.map((owner) => owner.path));
	const addSessionStoreOwner = (
		path: string,
		group: "conversations" | "projects",
		title: string | undefined,
	): void => {
		const normalized = path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
		if (!normalized || listedOwnerPaths.has(normalized)) return;
		if (!statOf(abs(normalized))?.isDirectory()) return;
		listedOwnerPaths.add(normalized);
		const owner: OwnerWalk = { path: normalized, group, newestFileAt: 0, candidates: [] };
		const { bytes: ownerBytes, children: allChildren } = walkOwned(normalized, owner);
		const children = pruneNodes(allChildren, Math.min(MIN_REVIEW_BYTES, ownerBytes * EXPLORER_MIN_SHARE));
		const lastActiveAt = owner.newestFileAt || null;
		owners.push({
			path: normalized,
			group,
			...(title ? { title } : {}),
			bytes: ownerBytes,
			lastActiveAt,
			children,
		});
		// 会话文件不产生清理候选；owner.candidates 这里留空。
		void owner.candidates;
	};
	for (const store of input.sessionStores ?? []) {
		addSessionStoreOwner(store.path, store.group ?? "conversations", store.title);
	}
	// 历史会话分片（agent/sessions）里可能还有未在 roots 中列出的项目 / 团队会话工作区；
	// 同一层的其他会话目录也作为可查看的 owner 列出。
	for (const entry of entriesOf(abs("agent/sessions"))) {
		if (!entry.isDirectory()) continue;
		const path = `agent/sessions/${entry.name}`;
		if (listedOwnerPaths.has(path)) continue;
		const title = entry.name.replace(/^--|--$/g, "");
		addSessionStoreOwner(path, "conversations", title);
	}

	owners.sort((a, b) => b.bytes - a.bytes);
	return {
		scannedAt: input.now,
		home: input.home,
		totalBytes,
		groups: STORAGE_GROUP_IDS.map((id) => ({ id, bytes: groups.get(id) ?? 0 })),
		candidates: candidates.sort((a, b) => b.bytes - a.bytes),
		largest: owners.slice(0, LARGEST_LIMIT).map(({ children: _children, ...owner }) => owner),
		explorer: {
			totalBytes: owners.reduce((sum, owner) => sum + owner.bytes, 0),
			owners,
		},
	};
}

function pruneNodes(nodes: readonly StorageNode[], minBytes: number): StorageNode[] {
	return nodes
		.filter((node) => node.bytes >= minBytes)
		.map(({ children, ...node }) => {
			const kept = pruneNodes(children ?? [], minBytes);
			return kept.length > 0 ? { ...node, children: kept } : node;
		});
}

const UNRESTORABLE = { disposal: "trash", restoreCommand: null } as const;

function entriesOf(path: string): Dirent[] {
	try {
		return readdirSync(path, { withFileTypes: true });
	} catch {
		return [];
	}
}

function statOf(path: string): Stats | undefined {
	try {
		return lstatSync(path);
	} catch {
		return undefined;
	}
}

function readNpxPackageNames(path: string): string[] {
	try {
		const manifest = JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as { dependencies?: unknown };
		return manifest.dependencies && typeof manifest.dependencies === "object"
			? Object.keys(manifest.dependencies)
			: [];
	} catch {
		return [];
	}
}
