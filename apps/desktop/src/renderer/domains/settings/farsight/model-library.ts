/** 千里眼本地模型库目录、镜像择优与远程文件清单解析（与 farsight 插件目录保持一致）。 */

export interface DownloadSpeedSample {
	at: number;
	bytes: number;
}

/** 根据前后两次进度采样计算瞬时下载速度（字节/秒）；无有效增量时返回 0。 */
export function computeDownloadSpeed(previous: DownloadSpeedSample | undefined, bytes: number, now: number): number {
	if (!previous || now <= previous.at || bytes <= previous.bytes) return 0;
	return Math.round(((bytes - previous.bytes) * 1000) / (now - previous.at));
}

export function formatDownloadSpeed(bytesPerSecond: number): string {
	if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "";
	const mb = bytesPerSecond / 1048576;
	if (mb >= 1) return `${mb.toFixed(1)} MB/s`;
	return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

export interface FarsightModelEntry {
	id: string;
	name: string;
	roleKey: string;
	tierKey: string;
	expectedMb?: number;
	healthUrl?: string;
	hfRepo: string;
	hfRevision?: string;
	/** 单文件模型直接给出文件名；多文件模型通过仓库树接口枚举。 */
	hfFile?: string;
	/** 仅能在该桌面平台运行（MLX 模型仅 Apple Silicon macOS）。 */
	platform?: "darwin";
	/** 支持多个桌面平台的模型显式列出平台；为空时沿用 platform 或全平台。 */
	platforms?: readonly ("darwin" | "win32" | "linux")[];
	/** 不支持当前平台时展示的硬件/系统要求文案键。 */
	requirementKey?: string;
	/** 始终展示的安装/运行说明文案键。 */
	noteKey?: string;
	/** 随宿主语音输入分发，无需下载。 */
	bundled?: boolean;
}

function detectClientPlatform(): string {
	if (typeof navigator === "undefined") return "unknown";
	const hint = `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`;
	if (/mac/i.test(hint)) return "darwin";
	if (/win/i.test(hint)) return "win32";
	if (/linux/i.test(hint)) return "linux";
	return "unknown";
}

export function isModelPlatformSupported(
	model: Pick<FarsightModelEntry, "platform" | "platforms">,
	platform: string = detectClientPlatform(),
): boolean {
	if (platform === "unknown") return true;
	if (model.platforms && model.platforms.length > 0) {
		return model.platforms.includes(platform as "darwin" | "win32" | "linux");
	}
	return !model.platform || platform === model.platform;
}

const OLLAMA_VISION_MODEL_RE = /(?:vl|vision|llava|moondream|minicpm-v|gemma3)/i;

/** 判断 Ollama 模型名是否可作为本地看屏模型（含 Windows/Linux 常见替代模型）。 */
export function isVisionModelName(name: string): boolean {
	return OLLAMA_VISION_MODEL_RE.test(name);
}

export const FARSIGHT_MODELS: readonly FarsightModelEntry[] = [
	{
		id: "streaming-asr",
		name: "Zipformer Streaming ASR",
		roleKey: "farsight.models.role.streaming",
		tierKey: "farsight.models.tier.bundled",
		expectedMb: 530,
		hfRepo: "csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20",
		bundled: true,
	},
	{
		id: "sensevoice",
		name: "SenseVoiceSmall",
		roleKey: "farsight.models.role.sensevoice",
		tierKey: "farsight.models.tier.recommended",
		expectedMb: 230,
		hfRepo: "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
		healthUrl: "http://127.0.0.1:8081/",
	},
	{
		id: "amphion-live",
		name: "AmphionLive",
		roleKey: "farsight.models.role.amphion",
		tierKey: "farsight.models.tier.flagship",
		expectedMb: 7580,
		hfRepo: "AmphionLive/AmphionLive-1.0-9B-MLX-4bit",
		healthUrl: "http://127.0.0.1:8769/healthz",
		platform: "darwin",
		requirementKey: "farsight.models.requirement.amphion",
	},
	{
		id: "whisper-base",
		name: "Whisper Base",
		roleKey: "farsight.models.role.whisper",
		tierKey: "farsight.models.tier.fallback",
		expectedMb: 141,
		hfRepo: "ggerganov/whisper.cpp",
		hfFile: "ggml-base.bin",
	},
	{
		id: "livekit-eou",
		name: "LiveKit Turn-Detector",
		roleKey: "farsight.models.role.eou",
		tierKey: "farsight.models.tier.pairing",
		expectedMb: 389,
		hfRepo: "livekit/turn-detector",
		hfRevision: "v0.4.1-intl",
		healthUrl: "http://127.0.0.1:8085/",
	},
	{
		id: "qwen2.5-vl-7b",
		name: "Qwen2.5-VL-7B-Instruct",
		roleKey: "farsight.models.role.vlm",
		tierKey: "farsight.models.tier.offline",
		expectedMb: 5392,
		hfRepo: "mlx-community/Qwen2.5-VL-7B-Instruct-4bit",
		healthUrl: "http://127.0.0.1:8086/v1/models",
		platform: "darwin",
		requirementKey: "farsight.models.requirement.vlm",
		noteKey: "farsight.models.note.vlm",
	},
	{
		id: "qwen2.5-vl-3b",
		name: "Qwen2.5-VL-3B-Instruct",
		roleKey: "farsight.models.role.vlmWin",
		tierKey: "farsight.models.tier.offline",
		expectedMb: 7000,
		hfRepo: "Qwen/Qwen2.5-VL-3B-Instruct",
		healthUrl: "http://127.0.0.1:8086/v1/models",
		platforms: ["win32", "linux"],
		requirementKey: "farsight.models.requirement.vlmWin",
		noteKey: "farsight.models.note.vlmWin",
	},
	{
		id: "dexter-0.8b",
		name: "Dexter-1-0.8B",
		roleKey: "farsight.models.role.dexter",
		tierKey: "farsight.models.tier.advanced",
		expectedMb: 4250,
		hfRepo: "SteelmanLabs/Dexter-1-0.8B",
		healthUrl: "http://127.0.0.1:8084/",
		platform: "darwin",
		requirementKey: "farsight.models.requirement.dexter",
	},
];

export interface MirrorEndpoint {
	endpoint: string;
	label: string;
}

export const DIRECT_HF_MIRROR: MirrorEndpoint = { endpoint: "https://huggingface.co", label: "海外直连" };
export const CN_HF_MIRROR: MirrorEndpoint = { endpoint: "https://hf-mirror.com", label: "国内镜像" };

export interface ModelFile {
	path: string;
	size: number;
}

export interface RemoteFile {
	url: string;
	filename: string;
	path: string;
	size: number;
}

const IGNORED_FILES = new Set([".gitattributes", ".gitignore", "README.md", "LICENSE", "LICENSE.md", "config.yaml"]);

/** 解析 huggingface `/api/models/<repo>/tree/<rev>?recursive=true` 返回的文件列表。 */
export function parseHfTree(payload: unknown): ModelFile[] {
	if (!Array.isArray(payload)) return [];
	const files: ModelFile[] = [];
	for (const entry of payload) {
		if (entry === null || typeof entry !== "object") continue;
		const record = entry as { type?: unknown; path?: unknown; size?: unknown };
		if (record.type !== "file" || typeof record.path !== "string") continue;
		const path = record.path;
		const base = path.split("/").pop() ?? path;
		if (IGNORED_FILES.has(base) || path.startsWith(".cache/")) continue;
		const size = typeof record.size === "number" && Number.isFinite(record.size) ? record.size : 0;
		files.push({ path, size });
	}
	return files.sort((a, b) => a.path.localeCompare(b.path));
}

export function buildRemoteFileUrl(
	mirror: MirrorEndpoint,
	model: Pick<FarsightModelEntry, "hfRepo" | "hfRevision">,
	path: string,
): string {
	const revision = model.hfRevision ?? "main";
	const encodedPath = path
		.split("/")
		.map((segment) => encodeURIComponent(segment))
		.join("/");
	return `${mirror.endpoint}/${model.hfRepo}/resolve/${revision}/${encodedPath}`;
}

export type FarsightMirrorMode = "auto" | "cn" | "direct";
export const FARSIGHT_MIRROR_MODE_KEY = "astravia.farsight.mirror-mode";

export function readFarsightMirrorMode(): FarsightMirrorMode {
	try {
		const raw = window.localStorage.getItem(FARSIGHT_MIRROR_MODE_KEY);
		return raw === "cn" || raw === "direct" ? raw : "auto";
	} catch {
		return "auto";
	}
}

export function writeFarsightMirrorMode(mode: FarsightMirrorMode): void {
	try {
		window.localStorage.setItem(FARSIGHT_MIRROR_MODE_KEY, mode);
	} catch {
		// 受限环境忽略写入失败。
	}
}

export async function resolveMirror(
	mode: FarsightMirrorMode,
	fetchImpl: typeof fetch = globalThis.fetch,
): Promise<MirrorEndpoint> {
	if (mode === "cn") return CN_HF_MIRROR;
	if (mode === "direct") return DIRECT_HF_MIRROR;
	return pickBestMirror(fetchImpl);
}

export async function pickBestMirror(
	fetchImpl: typeof fetch = globalThis.fetch,
	timeoutMs = 1400,
): Promise<MirrorEndpoint> {
	const probe = async (mirror: MirrorEndpoint): Promise<{ mirror: MirrorEndpoint; ms: number } | null> => {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		const started = Date.now();
		try {
			const response = await fetchImpl(`${mirror.endpoint}/api/models/ggerganov/whisper.cpp`, {
				method: "HEAD",
				signal: controller.signal,
			});
			if (response.ok || response.status === 301 || response.status === 302 || response.status === 405) {
				return { mirror, ms: Date.now() - started };
			}
			return null;
		} catch {
			return null;
		} finally {
			clearTimeout(timer);
		}
	};
	const [direct, mirror] = await Promise.all([probe(DIRECT_HF_MIRROR), probe(CN_HF_MIRROR)]);
	if (direct && mirror) return direct.ms <= mirror.ms + 150 ? direct.mirror : mirror.mirror;
	if (mirror) return mirror.mirror;
	if (direct) return direct.mirror;
	return CN_HF_MIRROR;
}

/** 解析某模型需要下载的全部远程文件（单文件直接返回，多文件走仓库树接口）。 */
export async function resolveModelFiles(
	model: FarsightModelEntry,
	mirror: MirrorEndpoint,
	fetchImpl: typeof fetch = globalThis.fetch,
): Promise<RemoteFile[]> {
	if (model.hfFile) {
		return [
			{
				url: buildRemoteFileUrl(mirror, model, model.hfFile),
				filename: model.hfFile,
				path: model.hfFile,
				size: 0,
			},
		];
	}
	const revision = model.hfRevision ?? "main";
	const response = await fetchImpl(`${mirror.endpoint}/api/models/${model.hfRepo}/tree/${revision}?recursive=true`, {
		method: "GET",
	});
	if (!response.ok) throw new Error(`模型文件清单读取失败（HTTP ${response.status}）`);
	const files = parseHfTree(await response.json());
	if (files.length === 0) throw new Error("模型仓库没有可下载文件");
	return files.map((file) => ({
		url: buildRemoteFileUrl(mirror, model, file.path),
		filename: file.path.split("/").pop() ?? file.path,
		path: file.path,
		size: file.size,
	}));
}

/** 每个模型独立保存目录，文件名直接落盘（多级路径文件重名时由宿主下载器后缀去重）。 */
export function modelDownloadDir(baseDir: string, modelId: string): string {
	const separator = baseDir.includes("\\") ? "\\" : "/";
	return `${baseDir.replace(/[\\/]+$/, "")}${separator}farsight${separator}${modelId}`;
}

export interface FarsightDownloadLike {
	id: string;
	path: string;
	status: "queued" | "downloading" | "paused" | "completed" | "failed" | "canceled";
	receivedBytes: number;
	totalBytes: number;
}

export interface FarsightReconciledDownloads {
	states: Record<string, string>;
	ids: Record<string, string[]>;
	progress: Record<string, { received: number; total: number }>;
}

function modelIdFromDownloadPath(path: string, knownIds: ReadonlySet<string>): string | null {
	const normalized = path.replace(/\\/g, "/");
	const parts = normalized.split("/");
	const index = parts.indexOf("farsight");
	if (index < 0) return null;
	const modelId = parts[index + 1] ?? "";
	return knownIds.has(modelId) ? modelId : null;
}

/**
 * 以宿主下载管理器的真实条目为准对账模型状态：
 * - 宿主里已删除的记录不再保留在本地状态与 ID 映射中；
 * - 本地 ID 丢失时按 farsight/<modelId>/ 保存目录反查恢复；
 * - 全部完成才算已下载，任一失败算失败，其余按进行中/暂停/取消归类。
 */
export function reconcileFarsightDownloads(
	models: readonly FarsightModelEntry[],
	_storedStates: Record<string, string>,
	storedIds: Record<string, string[]>,
	items: readonly FarsightDownloadLike[],
): FarsightReconciledDownloads {
	const knownIds = new Set(models.map((model) => model.id));
	const byId = new Map(items.map((item) => [item.id, item]));
	const claimed = new Set<string>();
	const states: Record<string, string> = {};
	const ids: Record<string, string[]> = {};
	const progress: Record<string, { received: number; total: number }> = {};

	for (const model of models) {
		if (model.bundled) {
			states[model.id] = "bundled";
			continue;
		}
		const nextIds: string[] = [];
		for (const id of storedIds[model.id] ?? []) {
			if (byId.has(id) && !claimed.has(id)) {
				claimed.add(id);
				nextIds.push(id);
			}
		}
		for (const item of items) {
			if (claimed.has(item.id)) continue;
			if (modelIdFromDownloadPath(item.path, knownIds) !== model.id) continue;
			claimed.add(item.id);
			nextIds.push(item.id);
		}
		if (nextIds.length === 0) {
			states[model.id] = "idle";
			continue;
		}
		ids[model.id] = nextIds;
		const related = nextIds.map((id) => byId.get(id)).filter((item): item is FarsightDownloadLike => Boolean(item));
		progress[model.id] = {
			received: related.reduce((sum, item) => sum + item.receivedBytes, 0),
			total: related.reduce((sum, item) => sum + item.totalBytes, 0),
		};
		if (related.every((item) => item.status === "completed")) states[model.id] = "downloaded";
		else if (related.some((item) => item.status === "failed")) states[model.id] = "failed";
		else if (related.every((item) => item.status === "canceled")) states[model.id] = "canceled";
		else if (related.some((item) => item.status === "downloading" || item.status === "queued")) {
			states[model.id] = "downloading";
		} else if (related.some((item) => item.status === "paused")) states[model.id] = "paused";
		else states[model.id] = "idle";
	}
	return { states, ids, progress };
}

export function formatModelSizeMb(mb: number): string {
	if (!Number.isFinite(mb) || mb <= 0) return "";
	return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}
