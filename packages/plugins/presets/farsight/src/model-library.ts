/** 本地模型库目录、镜像选择与本机服务健康探测（零云端）。 */

export interface LocalModelSpec {
	id: string;
	name: string;
	role: string;
	tier: "core" | "optional" | "global";
	format: string;
	expectedMb: number;
	hfRepo: string;
	hfRevision?: string;
	hfFile?: string;
	healthUrl?: string;
}

export const LOCAL_MODEL_SPECS: readonly LocalModelSpec[] = [
	{
		id: "streaming-asr",
		name: "Zipformer 流式语音",
		role: "中文实时流式识别（随包复用宿主语音输入）",
		tier: "core",
		format: "ONNX fp32",
		expectedMb: 530,
		hfRepo: "csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20",
		healthUrl: "http://127.0.0.1:8082/",
	},
	{
		id: "sensevoice",
		name: "SenseVoiceSmall",
		role: "中英混说与标点精修",
		tier: "optional",
		format: "ONNX int8",
		expectedMb: 230,
		hfRepo: "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
		healthUrl: "http://127.0.0.1:8081/",
	},
	{
		id: "amphionlive-9b",
		name: "AmphionLive-1.0-9B",
		role: "全双工边说边干（MLX 4-bit，可打断）",
		tier: "optional",
		format: "MLX 4-bit",
		expectedMb: 7580,
		hfRepo: "AmphionLive/AmphionLive-1.0-9B-MLX-4bit",
		healthUrl: "http://127.0.0.1:8769/healthz",
	},
	{
		id: "whisper-base-global",
		name: "Whisper Base（多语种）",
		role: "多语种轻量语音模型（单文件，支持断点续传）",
		tier: "global",
		format: "GGML q8",
		expectedMb: 141,
		hfRepo: "ggerganov/whisper.cpp",
		hfFile: "ggml-base.bin",
	},
	{
		id: "livekit-eou",
		name: "LiveKit Turn-Detector",
		role: "语义停顿断句（14 语种）",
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
		role: "纯离线看屏大脑（Apple Silicon MLX）",
		tier: "optional",
		format: "MLX 4-bit",
		expectedMb: 5392,
		hfRepo: "mlx-community/Qwen2.5-VL-7B-Instruct-4bit",
		healthUrl: "http://127.0.0.1:8086/v1/models",
	},
	{
		id: "dexter-0.8b",
		name: "Dexter-1-0.8B",
		role: "无元素表画面的像素级指针精修",
		tier: "optional",
		format: "MLX fp16",
		expectedMb: 4250,
		hfRepo: "SteelmanLabs/Dexter-1-0.8B",
		healthUrl: "http://127.0.0.1:8084/",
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
				method: "GET",
				signal: controller.signal,
			});
			if (response.ok || response.status === 301 || response.status === 302) {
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
