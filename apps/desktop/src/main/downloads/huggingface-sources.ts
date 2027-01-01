import type {
	ModelSourceFile,
	ModelSourceMirrorMode,
	ModelSourceRequest,
	ModelSourceResult,
} from "../../preload/api-types/downloads.js";

const USER_AGENT = "Astravia/1.0";
const CN_ENDPOINT = "https://hf-mirror.com";
const DIRECT_ENDPOINT = "https://huggingface.co";
const MIRROR_PROBE_TIMEOUT_MS = 2_000;
const TREE_TIMEOUT_MS = 20_000;
const IGNORED_FILES = new Set([".gitattributes", ".gitignore", "README.md", "LICENSE", "LICENSE.md", "config.yaml"]);

interface Mirror {
	readonly kind: "cn" | "direct";
	readonly endpoint: string;
}

const CN_MIRROR: Mirror = { kind: "cn", endpoint: CN_ENDPOINT };
const DIRECT_MIRROR: Mirror = { kind: "direct", endpoint: DIRECT_ENDPOINT };

function mirrorCandidates(mode: ModelSourceMirrorMode | undefined): readonly Mirror[] {
	if (mode === "cn") return [CN_MIRROR];
	if (mode === "direct") return [DIRECT_MIRROR];
	return [CN_MIRROR, DIRECT_MIRROR];
}

function encodePath(path: string): string {
	return path
		.split("/")
		.filter((part) => part.length > 0)
		.map((part) => encodeURIComponent(part))
		.join("/");
}

function assertSafeHfRepo(repo: string): string {
	const trimmed = repo.trim();
	if (!trimmed || trimmed.includes("\\") || trimmed.includes("..") || /\s/.test(trimmed)) {
		throw new Error("无效的模型仓库地址");
	}
	return trimmed;
}

function assertSafeRelativePath(path: string): string {
	const normalized = path.replace(/\\/g, "/");
	if (!normalized || normalized.startsWith("/") || normalized.includes("\0")) {
		throw new Error("无效的模型文件路径");
	}
	const parts = normalized.split("/");
	if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes(":"))) {
		throw new Error("模型文件路径不能包含路径穿越");
	}
	return parts.join("/");
}

function fileUrl(mirror: Mirror, repo: string, revision: string, path: string): string {
	return `${mirror.endpoint}/${repo}/resolve/${encodeURIComponent(revision)}/${encodePath(path)}`;
}

function treeUrl(mirror: Mirror, repo: string, revision: string): string {
	return `${mirror.endpoint}/api/models/${repo}/tree/${encodeURIComponent(revision)}?recursive=true`;
}

function parseTreeFiles(payload: unknown): { path: string; size: number }[] {
	if (!Array.isArray(payload)) throw new Error("模型文件清单格式无效");
	const files: { path: string; size: number }[] = [];
	for (const entry of payload) {
		if (entry === null || typeof entry !== "object") continue;
		const record = entry as { type?: unknown; path?: unknown; size?: unknown };
		if (record.type !== "file" || typeof record.path !== "string") continue;
		let path: string;
		try {
			path = assertSafeRelativePath(record.path);
		} catch {
			continue;
		}
		const base = path.split("/").pop() ?? path;
		if (IGNORED_FILES.has(base) || path.startsWith(".cache/")) continue;
		const size =
			typeof record.size === "number" && Number.isFinite(record.size) && record.size > 0
				? Math.floor(record.size)
				: 0;
		files.push({ path, size });
	}
	return files.sort((left, right) => left.path.localeCompare(right.path));
}

async function probeFile(
	fetchImpl: typeof fetch,
	mirror: Mirror,
	repo: string,
	revision: string,
	path: string,
	timeoutMs = MIRROR_PROBE_TIMEOUT_MS,
): Promise<{ mirror: Mirror; size: number; ms: number } | null> {
	const started = Date.now();
	try {
		const response = await fetchImpl(fileUrl(mirror, repo, revision, path), {
			method: "HEAD",
			redirect: "follow",
			headers: { "User-Agent": USER_AGENT, Accept: "*/*" },
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!response.ok) return null;
		const length = Number(response.headers.get("content-length") ?? "");
		return {
			mirror,
			size: Number.isFinite(length) && length > 0 ? length : 0,
			ms: Date.now() - started,
		};
	} catch {
		return null;
	}
}

async function probeMirror(
	fetchImpl: typeof fetch,
	mirror: Mirror,
	repo: string,
	timeoutMs = MIRROR_PROBE_TIMEOUT_MS,
): Promise<{ mirror: Mirror; ms: number } | null> {
	const started = Date.now();
	try {
		const response = await fetchImpl(`${mirror.endpoint}/api/models/${repo}`, {
			method: "HEAD",
			redirect: "follow",
			headers: { "User-Agent": USER_AGENT, Accept: "*/*" },
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!response.ok && response.status !== 301 && response.status !== 302 && response.status !== 405) {
			return null;
		}
		return { mirror, ms: Date.now() - started };
	} catch {
		return null;
	}
}

async function fetchTree(
	fetchImpl: typeof fetch,
	mirror: Mirror,
	repo: string,
	revision: string,
): Promise<ModelSourceFile[]> {
	let response: Response;
	try {
		response = await fetchImpl(treeUrl(mirror, repo, revision), {
			method: "GET",
			headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
			signal: AbortSignal.timeout(TREE_TIMEOUT_MS),
		});
	} catch (error) {
		throw new Error(`模型文件清单读取失败：${error instanceof Error ? error.message : String(error)}`);
	}
	if (!response.ok) throw new Error(`模型文件清单读取失败（HTTP ${response.status}）`);
	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		throw new Error("模型文件清单不是有效的 JSON");
	}
	const files = parseTreeFiles(payload);
	if (files.length === 0) throw new Error("模型仓库没有可下载文件");
	return files.map((file) => ({
		url: fileUrl(mirror, repo, revision, file.path),
		filename: file.path.split("/").pop() ?? file.path,
		path: file.path,
		size: file.size,
	}));
}

async function selectMirror(
	fetchImpl: typeof fetch,
	repo: string,
	mode: ModelSourceMirrorMode | undefined,
): Promise<Mirror> {
	const candidates = mirrorCandidates(mode);
	if (candidates.length === 1) return candidates[0] as Mirror;
	const [cn, direct] = candidates as [Mirror, Mirror];
	const [cnProbe, directProbe] = await Promise.all([
		probeMirror(fetchImpl, cn, repo),
		probeMirror(fetchImpl, direct, repo),
	]);
	if (cnProbe && directProbe) return directProbe.ms <= cnProbe.ms + 150 ? direct : cn;
	if (directProbe) return direct;
	if (cnProbe) return cn;
	return CN_MIRROR;
}

async function resolveTreeWithFallback(
	fetchImpl: typeof fetch,
	repo: string,
	revision: string,
	mode: ModelSourceMirrorMode | undefined,
): Promise<{ mirror: Mirror; files: ModelSourceFile[] }> {
	const preferred = await selectMirror(fetchImpl, repo, mode);
	try {
		return { mirror: preferred, files: await fetchTree(fetchImpl, preferred, repo, revision) };
	} catch (error) {
		// 自动模式下一条线路失败时换另一条；用户明确指定镜像时保留其真实错误，便于定位。
		if (mode !== undefined && mode !== "auto") throw error;
		const fallback = preferred.kind === "cn" ? DIRECT_MIRROR : CN_MIRROR;
		try {
			return { mirror: fallback, files: await fetchTree(fetchImpl, fallback, repo, revision) };
		} catch {
			throw error;
		}
	}
}

async function resolveSingleFile(
	fetchImpl: typeof fetch,
	repo: string,
	revision: string,
	file: string,
	mode: ModelSourceMirrorMode | undefined,
): Promise<{ mirror: Mirror; files: ModelSourceFile[] }> {
	const safeFile = assertSafeRelativePath(file);
	const candidates = mirrorCandidates(mode);
	if (candidates.length === 1) {
		const mirror = candidates[0] as Mirror;
		const probed = await probeFile(fetchImpl, mirror, repo, revision, safeFile);
		return {
			mirror,
			files: [
				{
					url: fileUrl(mirror, repo, revision, safeFile),
					filename: safeFile.split("/").pop() ?? safeFile,
					path: safeFile,
					size: probed?.size ?? 0,
				},
			],
		};
	}
	const probes = await Promise.all(candidates.map((mirror) => probeFile(fetchImpl, mirror, repo, revision, safeFile)));
	const available = probes.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
	const chosen = available.sort((left, right) => left.ms - right.ms)[0];
	const mirror = chosen?.mirror ?? CN_MIRROR;
	return {
		mirror,
		files: [
			{
				url: fileUrl(mirror, repo, revision, safeFile),
				filename: safeFile.split("/").pop() ?? safeFile,
				path: safeFile,
				size: chosen?.size ?? 0,
			},
		],
	};
}

/**
 * 在主进程解析模型下载源。渲染进程直接 fetch 镜像 API 会受到 CORS 与无 UA 限流影响，
 * 这里像参考实现一样由宿主发起请求并带上 User-Agent，自动模式还支持失败后切换镜像。
 */
export async function resolveHuggingFaceSources(
	request: ModelSourceRequest,
	fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ModelSourceResult> {
	if (typeof request !== "object" || request === null) throw new Error("无效的模型源请求");
	const repo = assertSafeHfRepo(request.hfRepo);
	const revision =
		typeof request.hfRevision === "string" && request.hfRevision.trim() ? request.hfRevision.trim() : "main";
	const mirrorMode = request.mirrorMode === "cn" || request.mirrorMode === "direct" ? request.mirrorMode : "auto";
	const resolved =
		typeof request.hfFile === "string" && request.hfFile.trim()
			? await resolveSingleFile(fetchImpl, repo, revision, request.hfFile.trim(), mirrorMode)
			: await resolveTreeWithFallback(fetchImpl, repo, revision, mirrorMode);
	return {
		mirror: resolved.mirror.kind,
		endpoint: resolved.mirror.endpoint,
		files: resolved.files,
	};
}
