/** 本地模型库目录、镜像选择与本机服务健康探测（零云端）。 */

export interface LocalModelSpec {
	id: string;
	name: string;
	/** 本地化名称键；缺省时回退到 name。 */
	nameKey?: string;
	role: string;
	/** 本地化职责说明键；缺省时回退到 role。 */
	roleKey?: string;
	tier: "core" | "optional" | "global";
	format: string;
	expectedMb: number;
	hfRepo: string;
	hfRevision?: string;
	hfFile?: string;
	healthUrl?: string;
	/** 仅能在该桌面平台运行（MLX 模型仅 Apple Silicon macOS）。 */
	platform?: "darwin";
	/** 支持多个桌面平台的模型显式列出平台；为空时沿用 platform 或全平台。 */
	platforms?: readonly ("darwin" | "win32" | "linux")[];
	/** 不支持当前平台时展示的硬件/系统要求文案键。 */
	requirementKey?: string;
	/** 始终展示的安装/运行说明文案键。 */
	noteKey?: string;
	/** 随宿主分发，不需要下载。 */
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

/** 不支持当前平台的模型（例如 Windows 上的 MLX 模型）不提供下载入口，避免下载数 GB 权重后无法运行。 */
export function isModelSupportedOnPlatform(
	spec: Pick<LocalModelSpec, "platform" | "platforms">,
	platform: string = detectClientPlatform(),
): boolean {
	if (platform === "unknown") return true;
	if (spec.platforms && spec.platforms.length > 0) {
		return spec.platforms.includes(platform as "darwin" | "win32" | "linux");
	}
	return !spec.platform || platform === spec.platform;
}

export const LOCAL_MODEL_SPECS: readonly LocalModelSpec[] = [
	{
		id: "streaming-asr",
		name: "Zipformer 流式语音",
		nameKey: "models.name.streaming",
		role: "中文实时流式识别（随包复用宿主语音输入）",
		roleKey: "models.role.streaming",
		tier: "core",
		format: "ONNX fp32",
		expectedMb: 530,
		hfRepo: "csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20",
		healthUrl: "http://127.0.0.1:8082/",
		bundled: true,
	},
	{
		id: "sensevoice",
		name: "SenseVoiceSmall",
		nameKey: "models.name.sensevoice",
		role: "中英混说与标点精修",
		roleKey: "models.role.sensevoice",
		tier: "optional",
		format: "ONNX int8",
		expectedMb: 230,
		hfRepo: "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
		healthUrl: "http://127.0.0.1:8081/",
	},
	{
		id: "amphion-live",
		name: "AmphionLive-1.0-9B",
		nameKey: "models.name.amphion",
		role: "全双工边说边干（MLX 4-bit，可打断）",
		roleKey: "models.role.amphion",
		tier: "optional",
		format: "MLX 4-bit",
		expectedMb: 7580,
		hfRepo: "AmphionLive/AmphionLive-1.0-9B-MLX-4bit",
		healthUrl: "http://127.0.0.1:8769/healthz",
		platform: "darwin",
		requirementKey: "models.requirement.amphion",
	},
	{
		id: "whisper-base",
		name: "Whisper Base（多语种）",
		nameKey: "models.name.whisper",
		role: "多语种轻量语音模型（单文件，支持断点续传）",
		roleKey: "models.role.whisper",
		tier: "global",
		format: "GGML q8",
		expectedMb: 141,
		hfRepo: "ggerganov/whisper.cpp",
		hfFile: "ggml-base.bin",
	},
	{
		id: "livekit-eou",
		name: "LiveKit Turn-Detector",
		nameKey: "models.name.eou",
		role: "语义停顿断句（14 语种）",
		roleKey: "models.role.eou",
		tier: "core",
		format: "ONNX q8",
		expectedMb: 389,
		hfRepo: "livekit/turn-detector",
		hfRevision: "v0.4.1-intl",
		healthUrl: "http://127.0.0.1:8085/",
	},
	{
		id: "qwen2.5-vl-7b",
		name: "Qwen2.5-VL-7B-Instruct",
		nameKey: "models.name.vlm",
		role: "纯离线看屏大脑（Apple Silicon MLX）",
		roleKey: "models.role.vlm",
		tier: "optional",
		format: "MLX 4-bit",
		expectedMb: 5392,
		hfRepo: "mlx-community/Qwen2.5-VL-7B-Instruct-4bit",
		healthUrl: "http://127.0.0.1:8086/v1/models",
		platform: "darwin",
		requirementKey: "models.requirement.vlm",
		noteKey: "models.note.vlm",
	},
	{
		id: "qwen2.5-vl-3b",
		name: "Qwen2.5-VL-3B-Instruct",
		nameKey: "models.name.vlmWin",
		role: "内置纯离线看屏大脑（Windows/Linux Python + Transformers，无需 Ollama）",
		roleKey: "models.role.vlmWin",
		tier: "optional",
		format: "Transformers",
		expectedMb: 7000,
		hfRepo: "Qwen/Qwen2.5-VL-3B-Instruct",
		healthUrl: "http://127.0.0.1:8086/v1/models",
		platforms: ["win32", "linux"],
		requirementKey: "models.requirement.vlmWin",
		noteKey: "models.note.vlmWin",
	},
	{
		id: "dexter-0.8b",
		name: "Dexter-1-0.8B",
		nameKey: "models.name.dexter",
		role: "无元素表画面的像素级指针精修",
		roleKey: "models.role.dexter",
		tier: "optional",
		format: "MLX fp16",
		expectedMb: 4250,
		hfRepo: "SteelmanLabs/Dexter-1-0.8B",
		healthUrl: "http://127.0.0.1:8084/",
		platform: "darwin",
		requirementKey: "models.requirement.dexter",
	},
];

export interface MirrorEndpoint {
	endpoint: string;
	label: string;
}

export const DEFAULT_HF_MIRROR: MirrorEndpoint = { endpoint: "https://hf-mirror.com", label: "国内镜像 (hf-mirror)" };
export const DIRECT_HF_ENDPOINT: MirrorEndpoint = { endpoint: "https://huggingface.co", label: "海外直连 (HuggingFace)" };

/** 构建下载地址；hfFile 省略时返回仓库页地址（多文件模型需受管服务展开）。 */
export function buildModelDownloadUrl(spec: LocalModelSpec, mirror: MirrorEndpoint): string {
	if (!spec.hfFile) return `${mirror.endpoint}/${spec.hfRepo}`;
	const revision = spec.hfRevision ?? "main";
	return `${mirror.endpoint}/${spec.hfRepo}/resolve/${revision}/${spec.hfFile}`;
}

/** 并行探测 HF 直连与国内镜像的延迟，取更快可达者；两者都失败时回落国内镜像。 */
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
	const [direct, mirror] = await Promise.all([probe(DIRECT_HF_ENDPOINT), probe(DEFAULT_HF_MIRROR)]);
	if (direct && mirror) return direct.ms <= mirror.ms + 150 ? direct.mirror : mirror.mirror;
	if (mirror) return mirror.mirror;
	if (direct) return direct.mirror;
	return DEFAULT_HF_MIRROR;
}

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

/** 解析仓库树接口返回的文件列表，过滤说明文件与缓存目录。 */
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
	spec: Pick<LocalModelSpec, "hfRepo" | "hfRevision">,
	path: string,
): string {
	const revision = spec.hfRevision ?? "main";
	const encodedPath = path
		.split("/")
		.map((segment) => encodeURIComponent(segment))
		.join("/");
	return `${mirror.endpoint}/${spec.hfRepo}/resolve/${revision}/${encodedPath}`;
}

/** 解析模型需要下载的全部文件：单文件直接返回，多文件通过仓库树接口枚举。 */
export async function resolveModelFiles(
	spec: LocalModelSpec,
	mirror: MirrorEndpoint,
	fetchImpl: typeof fetch = globalThis.fetch,
): Promise<RemoteFile[]> {
	if (spec.hfFile) {
		return [
			{
				url: buildRemoteFileUrl(mirror, spec, spec.hfFile),
				filename: spec.hfFile,
				path: spec.hfFile,
				size: 0,
			},
		];
	}
	const revision = spec.hfRevision ?? "main";
	const response = await fetchImpl(`${mirror.endpoint}/api/models/${spec.hfRepo}/tree/${revision}?recursive=true`, {
		method: "GET",
	});
	if (!response.ok) throw new Error(`模型文件清单读取失败（HTTP ${response.status}）`);
	const files = parseHfTree(await response.json());
	if (files.length === 0) throw new Error("模型仓库没有可下载文件");
	return files.map((file) => ({
		url: buildRemoteFileUrl(mirror, spec, file.path),
		filename: file.path.split("/").pop() ?? file.path,
		path: file.path,
		size: file.size,
	}));
}

/** 每个模型独立保存目录；多级路径文件重名时由宿主下载器去重。 */
export function modelDownloadDir(baseDir: string, modelId: string): string {
	const separator = baseDir.includes("\\") ? "\\" : "/";
	return `${baseDir.replace(/[\\/]+$/, "")}${separator}farsight${separator}${modelId}`;
}

/** 探测本机模型服务健康状态；请求失败视为未运行。 */
export async function probeModelService(
	spec: LocalModelSpec,
	fetchImpl: typeof fetch = globalThis.fetch,
	timeoutMs = 800,
): Promise<boolean> {
	if (!spec.healthUrl) return false;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchImpl(spec.healthUrl, { method: "GET", signal: controller.signal });
		return response.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

export function formatModelSizeMb(mb: number): string {
	if (!Number.isFinite(mb) || mb <= 0) return "";
	return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}
