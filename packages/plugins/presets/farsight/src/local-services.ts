import type { PluginDownloadsApi, PluginNetworkApi, PluginServiceApi } from "@astravia-org/plugin-sdk";
import { setLiveKitEouBaseUrl } from "./eou";
import { modelDownloadDir } from "./model-library";

export const EOU_SERVICE_ID = "livekit-eou";
export const EOU_SERVICE_VERSION = "1.0.0";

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
			const url = EOU_RUNTIME_URLS[platform.tag];
			if (!url) throw new Error(`当前平台（${platform.tag}）没有可用的 EOU 运行时归档`);
			const response = await deps.network.request<string>({
				url,
				method: "GET",
				responseType: "base64",
				timeoutMs: 180_000,
			});
			if (!response.ok || typeof response.body !== "string" || response.body.length === 0) {
				throw new Error(`EOU 运行时下载失败（HTTP ${response.status}）`);
			}
			await deps.services.install(EOU_SERVICE_ID, [{ destination: "eou", data: response.body }]);
		}
		const baseDir = await deps.downloads.getDefaultDir();
		await deps.services.writeDataFile(
			EOU_SERVICE_ID,
			"config.json",
			JSON.stringify({ modelDir: modelDownloadDir(baseDir, EOU_SERVICE_ID) }),
		);
		const latest = await deps.services.getStatus(EOU_SERVICE_ID);
		if (latest.phase !== "ready" && latest.phase !== "starting") {
			await deps.services.start(EOU_SERVICE_ID);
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
