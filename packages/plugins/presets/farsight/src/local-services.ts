import type {
	PluginDownloadsApi,
	PluginNetworkApi,
	PluginServiceApi,
	PluginTranslate,
} from "@astravia-org/plugin-sdk";
import {
	QWEN_PY_BASE64,
	QWEN_SERVER_BASE64,
} from "../service/qwen/runtime-archive";
import { setLiveKitEouBaseUrl } from "./eou";
import { translateFarsight } from "./i18n";
import { modelDownloadDir } from "./model-library";

export const EOU_SERVICE_ID = "livekit-eou";
export const EOU_SERVICE_VERSION = "1.0.0";
export const QWEN_SERVICE_ID = "qwen-vl";

/** 运行时归档发布地址；构建脚本 `scripts/build-eou-runtime.mjs` 产出同名 zip 并回填 SHA。 */
const EOU_RELEASE_BASE = "https://github.com/maomaochong-ai/open-astravia/releases/download/farsight-services-v1";
export const EOU_RUNTIME_URLS: Readonly<Record<string, string>> = {
	"win32-x64": `${EOU_RELEASE_BASE}/farsight-eou-${EOU_SERVICE_VERSION}-win32-x64.zip`,
	"win32-arm64": `${EOU_RELEASE_BASE}/farsight-eou-${EOU_SERVICE_VERSION}-win32-arm64.zip`,
	"darwin-arm64": `${EOU_RELEASE_BASE}/farsight-eou-${EOU_SERVICE_VERSION}-darwin-arm64.zip`,
	"linux-x64": `${EOU_RELEASE_BASE}/farsight-eou-${EOU_SERVICE_VERSION}-linux-x64.zip`,
	"linux-arm64": `${EOU_RELEASE_BASE}/farsight-eou-${EOU_SERVICE_VERSION}-linux-arm64.zip`,
};

export interface FarsightServiceDeps {
	services: PluginServiceApi;
	network: PluginNetworkApi;
	downloads: PluginDownloadsApi;
	/** 插件 i18n 翻译器；缺省按随包 locales 回退。 */
	t?: PluginTranslate;
}

function translateDeps(deps: FarsightServiceDeps, key: string, params?: Record<string, string | number>): string {
	return deps.t ? deps.t(key, params) : translateFarsight(key, undefined, params);
}

let inflightEnsure: Promise<string | null> | null = null;

function normalizePath(value: string): string {
	return value.replace(/\\/g, "/");
}

/** 本地模型库是否已把 EOU 所需权重与分词器下载完整。 */
export function hasEouWeightsDownloaded(
	items: readonly { path: string; status: string }[],
): boolean {
	const related = items.filter((item) => normalizePath(item.path).includes(`/farsight/${EOU_SERVICE_ID}/`));
	const completed = (suffix: string): boolean =>
		related.some((item) => item.status === "completed" && normalizePath(item.path).endsWith(suffix));
	return (
		completed("/onnx/model_q8.onnx") &&
		completed("/tokenizer.json") &&
		completed("/languages.json")
	);
}

/** 当前平台随插件包内置运行时归档时直接使用，避免外部 release 资产未发布导致 404。 */
async function loadEmbeddedEouRuntime(platformTag: string): Promise<string | null> {
	if (platformTag !== "win32-x64") return null;
	try {
		const archive = await import("../service/eou/runtime-archive-win32-x64");
		return archive.EOU_RUNTIME_WIN32_X64_BASE64;
	} catch {
		return null;
	}
}

async function syncBaseUrl(deps: FarsightServiceDeps): Promise<string | null> {
	try {
		const status = await deps.services.getStatus(EOU_SERVICE_ID);
		if (status.phase === "ready") {
			const connection = await deps.services.connection(EOU_SERVICE_ID);
			setLiveKitEouBaseUrl(connection.baseUrl);
			return connection.baseUrl;
		}
		if (status.phase === "stopped" || status.phase === "failed" || status.phase === "disabled") {
			setLiveKitEouBaseUrl(null);
		}
		return null;
	} catch {
		setLiveKitEouBaseUrl(null);
		return null;
	}
}

/** 按宿主受管服务状态同步 EOU 动态回环地址。 */
export async function syncEouService(deps: FarsightServiceDeps): Promise<void> {
	await syncBaseUrl(deps);
}

/**
 * 完整闭环：确保运行时已安装（必要时从固定发布地址下载并通过宿主 SHA-256 校验安装）、
 * 写入当前模型目录配置、启动服务并等待健康检查通过，最后记录动态回环地址。
 */
export async function ensureEouService(deps: FarsightServiceDeps): Promise<string | null> {
	if (inflightEnsure) {
		await inflightEnsure;
		return syncBaseUrl(deps);
	}
	inflightEnsure = (async () => {
		const status = await deps.services.getStatus(EOU_SERVICE_ID);
		if (status.installed && status.phase === "ready") return syncBaseUrl(deps);
		if (!status.installed) {
			const platform = await deps.services.getPlatform();
			const embedded = await loadEmbeddedEouRuntime(platform.tag);
			let payload = embedded;
			if (!payload) {
				const url = EOU_RUNTIME_URLS[platform.tag];
				if (!url) throw new Error(translateDeps(deps, "localService.unsupportedPlatform", { platform: platform.tag }));
				const response = await deps.network.request<string>({
					url,
					method: "GET",
					responseType: "base64",
					timeoutMs: 180_000,
				});
				if (!response.ok || typeof response.body !== "string" || response.body.length === 0) {
					throw new Error(translateDeps(deps, "localService.downloadFailed", { status: response.status }));
				}
				payload = response.body;
			}
			await deps.services.install(EOU_SERVICE_ID, [{ destination: "eou", data: payload }]);
		}
		const baseDir = await deps.downloads.getDefaultDir();
		await deps.services.writeDataFile(
			EOU_SERVICE_ID,
			"config.json",
			JSON.stringify({ modelDir: modelDownloadDir(baseDir, EOU_SERVICE_ID) }),
		);
		let latest = await deps.services.getStatus(EOU_SERVICE_ID);
		if (latest.phase !== "ready" && latest.phase !== "starting") {
			latest = await deps.services.start(EOU_SERVICE_ID);
		}
		if (latest.phase === "failed") {
			throw new Error(latest.message ?? translateDeps(deps, "models.startFailed"));
		}
		return syncBaseUrl(deps);
	})();
	try {
		return await inflightEnsure;
	} finally {
		inflightEnsure = null;
	}
}

/** 停止受管 EOU 服务，并把 EOU 调用地址退回默认外部端口或启发式。 */
export async function stopEouService(deps: FarsightServiceDeps): Promise<void> {
	await deps.services.stop(EOU_SERVICE_ID);
	setLiveKitEouBaseUrl(null);
}

/** 激活时仅在权重已下载完整时才尝试安装/启动 EOU 服务，避免无谓网络请求。 */
/**
 * 首次启动本地 Qwen2.5-VL：安装随插件嵌入的小型 host-node 运行器（仅脚本，不含模型/依赖），
 * 写入当前权重目录后交给宿主启动。运行器会按需创建 Python venv 并安装 mlx-vlm，
 * 与参考项目一致，不把数百 MB 的运行时打进桌面安装包。
 */
export async function ensureQwenService(deps: FarsightServiceDeps, modelDir: string): Promise<void> {
	// Windows/Linux 复用本机 Ollama：启动前先确认 qwen2.5vl 已拉取，避免健康检查长时间超时。
	const isMac =
		typeof window !== "undefined" &&
		typeof navigator !== "undefined" &&
		/mac/i.test(`${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`);
	if (typeof window !== "undefined" && !isMac) {
		let names: string[] = [];
		try {
			const response = await fetch("http://127.0.0.1:11434/api/tags", {
				signal: AbortSignal.timeout(1500),
			});
			if (response.ok) {
				const payload = (await response.json()) as { models?: Array<{ name?: string; model?: string }> };
				names = (payload.models ?? [])
					.map((model) => (typeof model.name === "string" ? model.name : model.model ?? ""))
					.filter(Boolean);
			}
		} catch {
			// Ollama 未运行：按缺少模型处理，并给出安装/拉取指引。
		}
		if (!names.some((name) => /^qwen2\.5vl(?::|$)/i.test(name))) {
			throw new Error(translateDeps(deps, "localService.ollamaModelMissing"));
		}
	}
	const status = await deps.services.getStatus(QWEN_SERVICE_ID);
	if (!status.installed) {
		await deps.services.install(QWEN_SERVICE_ID, [
			{ destination: "qv/server.mjs", data: QWEN_SERVER_BASE64 },
			{ destination: "qv/mlx_vlm_server.py", data: QWEN_PY_BASE64 },
		]);
	}
	await deps.services.writeDataFile(QWEN_SERVICE_ID, "config.json", JSON.stringify({ modelDir }));
	const latest = await deps.services.getStatus(QWEN_SERVICE_ID);
	if (latest.phase !== "ready" && latest.phase !== "starting") {
		await deps.services.start(QWEN_SERVICE_ID);
	}
}

export async function stopQwenService(deps: FarsightServiceDeps): Promise<void> {
	await deps.services.stop(QWEN_SERVICE_ID);
}

export async function maybeEnsureEouService(deps: FarsightServiceDeps): Promise<string | null> {
	try {
		const items = await deps.downloads.list();
		if (!hasEouWeightsDownloaded(items)) {
			await syncEouService(deps);
			return null;
		}
		return await ensureEouService(deps);
	} catch {
		// 服务不可用时回退外部 8085 服务或启发式断句。
		await syncEouService(deps);
		return null;
	}
}
