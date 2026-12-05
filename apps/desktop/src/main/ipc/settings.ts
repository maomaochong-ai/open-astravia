import { ipcMain } from "electron";
import { getModelTransport, setModelTransport } from "../agent-settings/model-transport-settings.js";
import { readAgentSettingsDocument, updateAgentSettingsDocument } from "../agent-settings/settings-document-store.js";
import { DEFAULT_SERVER_URL, DEFAULT_SITE_URL } from "../constants.js";
import { startLegacyMagpieMigration, takeMagpieHandoverNotice } from "../models/magpie-handover.js";
import { startModelsConfigWatcher } from "../models/model-settings-host.js";
import {
	listPresetProviders,
	refreshPresetCatalog,
	refreshPresetModels,
	startPresetModelsAutoSync,
} from "../models/presets/sync.js";

export function readSettings(): Record<string, unknown> {
	return readAgentSettingsDocument();
}

/**
 * 锁内读-改-写 settings.json。所有「读出整份 → 改几个键 → 整份写回」都必须走这里。
 *
 * settings.json 是**跨进程**共享的：runtime-node 的 NodeScopedTextStorage 用
 * proper-lockfile 锁同一个文件，同机再跑一个客户端实例（dev + 打包版）也会写它。
 * 无锁的读-改-写之间被别的进程插一次写，就会整份覆盖回旧内容——落到 token 上
 * 就是把已经轮换掉的 serverRefreshToken 写回去，下次 refresh 出示的即是已撤销值，
 * 服务端按重放处理，用户直接掉登录。
 *
 * 用与 coding-agent 相同的库和锁文件（`<path>.lock`）才能真正互斥。
 * 文件尚不存在时不加锁（与 coding-agent 的处理一致）：此时没有别的内容可覆盖。
 */
export function updateSettings(mutate: (settings: Record<string, unknown>) => void): void {
	updateAgentSettingsDocument(mutate);
}

export function registerSettingsIpc(): () => void {
	// 清理 settings.json 中残留的 serverUrl，现在统一由环境变量管理
	if ("serverUrl" in readSettings()) {
		updateSettings((settings) => {
			delete settings.serverUrl;
		});
	}

	ipcMain.handle("astravia:settings:get-server-url", () => {
		return DEFAULT_SERVER_URL;
	});

	ipcMain.handle("astravia:settings:get-site-url", () => {
		return DEFAULT_SITE_URL;
	});

	ipcMain.handle("astravia:settings:get-model-transport", () => getModelTransport());

	ipcMain.handle("astravia:settings:set-model-transport", (_event, value: unknown) => setModelTransport(value));

	// 预设服务商目录内置在客户端;模型清单取自 models.dev 公共目录,免 key 可见。
	ipcMain.handle("astravia:models:list-presets", async () => {
		return listPresetProviders();
	});

	// 手动刷新某预设服务商的模型列表:只拉不写,由渲染层连同 key 一起落盘。
	ipcMain.handle(
		"astravia:models:refresh-preset-models",
		async (_event, providerId: unknown, apiKey: unknown, baseUrl: unknown) => {
			if (typeof providerId !== "string" || !providerId.trim()) {
				return { models: [], error: { code: "unknown-provider", params: { provider: String(providerId) } } };
			}
			return refreshPresetModels(
				providerId.trim(),
				typeof apiKey === "string" ? apiKey : undefined,
				typeof baseUrl === "string" ? baseUrl : undefined,
			);
		},
	);

	// 手动刷新公共目录:清掉失败冷却强制重拉,错误原样回给渲染层。
	ipcMain.handle("astravia:models:refresh-preset-catalog", async () => {
		return refreshPresetCatalog();
	});

	// 启动时同步一次已启用预设服务商的模型列表,之后每 12 小时一次。
	// 即便用户从不打开设置页,ModelSelector 也能拿到上游最新模型。失败静默(保留本地快照)。
	const stopPresetAutoSync = startPresetModelsAutoSync();
	// Magpie 这类外部程序会直接改 models.json，盯住它，免得要重启才看得到。
	const stopModelsConfigWatcher = startModelsConfigWatcher();
	// Magpie 改为在其 Agents 页接入:旧版在 Astravia 里启用的条目升级后删掉,界面加载好后领取提示弹一次。
	startLegacyMagpieMigration();
	ipcMain.handle("astravia:models:take-magpie-handover-notice", () => takeMagpieHandoverNotice());

	return () => {
		stopPresetAutoSync();
		stopModelsConfigWatcher();
		ipcMain.removeHandler("astravia:settings:get-server-url");
		ipcMain.removeHandler("astravia:settings:get-site-url");
		ipcMain.removeHandler("astravia:models:list-presets");
		ipcMain.removeHandler("astravia:models:take-magpie-handover-notice");
		ipcMain.removeHandler("astravia:models:refresh-preset-catalog");
		ipcMain.removeHandler("astravia:models:refresh-preset-models");
		ipcMain.removeHandler("astravia:settings:get-model-transport");
		ipcMain.removeHandler("astravia:settings:set-model-transport");
	};
}
