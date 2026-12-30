import { BrowserWindow, net } from "electron";
import { getAppLogger } from "../../logger.js";
import { getSponsorService } from "../../sponsors/sponsor-host.js";
import { getDesktopModelSettingsService } from "../model-settings-host.js";
import type { ModelDefinition, ModelsConfig } from "../model-settings-service.js";
import { getPresetProvider, PRESET_PROVIDERS, type PresetProviderDef, presetCatalogId } from "./catalog.js";
import { type PresetError, toPresetError } from "./errors.js";
import { fetchPresetModels, type PresetModelsResult } from "./fetch.js";
import { applyModelEndpoint } from "./model-endpoints.js";
import {
	enrichModelsFromCatalog,
	enrichModelsFromLookup,
	fetchModelsDevCatalog,
	getCachedModelsDevCatalog,
	isCatalogFresh,
	type ModelsDevCatalog,
	rememberModelsDevCatalog,
	writeModelsDevCatalogCache,
} from "./models-dev.js";
import { MODELS_DEV_SNAPSHOT } from "./models-dev-snapshot.generated.js";
import { selectRemotePresets } from "./remote-presets.js";

const presetLog = getAppLogger("preset-providers");

const FETCH_TIMEOUT_MS = 15_000;
/** 后台同步间隔:12 小时。上游模型目录变动没那么快,再密就是白烧流量。 */
const AUTO_SYNC_INTERVAL_MS = 12 * 60 * 60 * 1000;

/** 下发给渲染层的预设目录条目(内置,不含 key)。 */
export interface PresetProviderInfo {
	id: string;
	displayName: string;
	api: string;
	baseUrl: string;
	icon: string;
	/** 由外部程序接入并管理(如 Magpie),Astravia 里只展示,不能启用。 */
	managedBy?: "magpie";
	/** 服务商官网，用来领取 API Key。 */
	websiteUrl?: string;
	/** 公共目录里该家的模型(免 key 可见)。填 key 后由账号实际可用的 /models 结果取代。 */
	catalogModels: ModelDefinition[];
}

export interface PresetProvidersResult {
	providers: PresetProviderInfo[];
	/** 公共目录最近一次拉取失败的原因。仅在退到随包快照时给出——有实拉数据就不打扰。 */
	catalogError?: PresetError;
	/** 当前目录数据来自哪里,便于排查「模型怎么和线上对不上」。 */
	catalogSource: "live" | "snapshot";
	/** 当前目录数据的抓取时间(ISO)。 */
	catalogFetchedAt?: string;
}

/**
 * 预设服务商目录。模型清单来自 models.dev(公开、免 key),让用户填 key 前就能看到
 * 各家有什么、多少钱;拉不到目录则模型为空——不内置任何会腐烂的默认清单。
 *
 * **只读缓存,绝不在这里等网络**:设置页每次打开都会调它,让 UI 干等一次 3MB 下载
 * (目录不可达时还要等满超时)是不可接受的。缓存过期时在后台刷新,拉到了广播给渲染层。
 */
export async function listPresetProviders(): Promise<PresetProvidersResult> {
	const config = await getDesktopModelSettingsService().getConfig();
	const presets = [...PRESET_PROVIDERS, ...(await listRemotePresets(config))];
	const catalog = await getCachedModelsDevCatalog();
	if (!isCatalogFresh(catalog, Date.now())) void refreshCatalogInBackground();
	const snapshot = isSnapshot(catalog);
	return {
		catalogSource: snapshot ? "snapshot" : "live",
		catalogFetchedAt: catalog?.fetchedAt,
		// 只有退到快照且确实拉失败过才提示:平时用快照(还没轮到刷新)不该报错。
		...(snapshot && catalogLastError ? { catalogError: catalogLastError } : {}),
		providers: presets.map((def) => ({
			id: def.id,
			displayName: def.displayName,
			api: def.api,
			baseUrl: def.baseUrl,
			icon: def.icon,
			...(def.managedBy ? { managedBy: def.managedBy } : {}),
			...(def.websiteUrl ? { websiteUrl: def.websiteUrl } : {}),
			catalogModels: catalogModelsFor(catalog, def),
		})),
	};
}

async function listRemotePresets(config: ModelsConfig): Promise<PresetProviderDef[]> {
	const service = getSponsorService();
	return selectRemotePresets(await service.all(), (sponsor) => service.isActive(sponsor), config.providers);
}

function catalogModelsFor(catalog: ModelsDevCatalog | null, def: PresetProviderDef): ModelDefinition[] {
	const entries = catalog?.providers[presetCatalogId(def)];
	if (!entries) return [];
	const models = Object.values(entries)
		.filter((entry) => def.isChatModel(entry.model.id))
		.map((entry) => entry.model);
	return enrichModelsFromCatalog(catalog, presetCatalogId(def), models);
}

/**
 * 手动刷新公共目录:清掉失败冷却强制重拉,把真实错误原样回给渲染层。
 * 目录拉不到时用户只能看到 0 个模型,必须有一条能自助重试并看到原因的路径。
 */
export async function refreshPresetCatalog(): Promise<{
	ok: boolean;
	error?: PresetError;
	elapsedMs: number;
	modelCount: number;
}> {
	catalogRetryAfter = 0;
	const started = Date.now();
	const catalog = await ensureCatalog(true);
	const elapsed = Date.now() - started;
	const modelCount = catalog
		? Object.values(catalog.providers).reduce((sum, models) => sum + Object.keys(models).length, 0)
		: 0;
	if (!catalog || catalogLastError) {
		const error = catalogLastError ?? { code: "network" as const };
		presetLog.warn(`手动刷新 models.dev 目录失败（${elapsed}ms）：${error.code} ${error.detail ?? ""}`);
		return { ok: false, error, elapsedMs: elapsed, modelCount };
	}
	presetLog.info(`手动刷新 models.dev 目录成功（${elapsed}ms，${modelCount} 个模型）`);
	return { ok: true, elapsedMs: elapsed, modelCount };
}

/**
 * 后台刷新目录,拿到新数据后广播给渲染层——设置页据此重新列一遍,
 * 不必让用户盯着 0 个模型手动重试。
 */
async function refreshCatalogInBackground(): Promise<void> {
	// 比较用户当前实际看到的目录，而不是只比较内存/磁盘缓存槽。无缓存时可见值是随包快照，
	// 若在线刷新失败仍返回同一快照，就不该把它广播成“目录已更新”并触发设置页重新加载。
	const before = await getCachedModelsDevCatalog();
	const catalog = await ensureCatalog();
	if (!catalog || catalog === before) return;
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) win.webContents.send("astravia:models:presets-updated");
	}
}

/** 单飞:并发调用共用同一次网络请求。 */
let catalogInFlight: Promise<ModelsDevCatalog | null> | null = null;
/** 失败退避的截止时刻。目录不可达时反复重试只会让每次开设置页都卡满超时。 */
let catalogRetryAfter = 0;
let catalogLastError: PresetError | null = null;

/** 拉取失败后的冷却时间。 */
const CATALOG_RETRY_COOLDOWN_MS = 10 * 60 * 1000;

/**
 * 取 models.dev 目录,必要时走网络。缓存还新鲜就直接用;过期或没有才拉,
 * 拉失败退回旧缓存并进入冷却——目录不可达时不能让每次调用都干等一次超时。
 *
 * `force` 供用户手动刷新用:此时缓存新鲜也要重拉,否则「刷新目录」按钮在 TTL 内是空操作,
 * 目录内容变了(比如新增了预设服务商)只能干等 12 小时。
 */
async function ensureCatalog(force = false): Promise<ModelsDevCatalog | null> {
	const now = Date.now();
	const cached = await getCachedModelsDevCatalog();
	if (!force && isCatalogFresh(cached, now)) return cached;
	if (!force && now < catalogRetryAfter) return cached;
	if (catalogInFlight) return catalogInFlight;

	catalogInFlight = (async () => {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
		try {
			const fresh = await fetchModelsDevCatalog(net.fetch, now, controller.signal);
			rememberModelsDevCatalog(fresh);
			catalogLastError = null;
			writeModelsDevCatalogCache(fresh);
		} catch (err) {
			catalogRetryAfter = Date.now() + CATALOG_RETRY_COOLDOWN_MS;
			catalogLastError = toPresetError(err, FETCH_TIMEOUT_MS);
			presetLog.warn("拉取 models.dev 目录失败，改用缓存：", err);
		} finally {
			clearTimeout(timer);
			catalogInFlight = null;
		}
		// 拉失败时同样退到快照,别让下游拿着 null 去补元数据(那会连价格都没有)。
		return getCachedModelsDevCatalog();
	})();
	return catalogInFlight;
}

/** 用的是不是随包快照——快照的 fetchedAt 是生成时刻,与实拉数据一模一样,只能按引用认。 */
function isSnapshot(catalog: ModelsDevCatalog | null): boolean {
	return catalog === MODELS_DEV_SNAPSHOT;
}

/**
 * 拉取某预设服务商的模型列表,并用 models.dev 目录补齐价格/上下文等接口不返回的字段。
 * 只读不写——由渲染层拿到结果后连同 key 一起落盘,避免主进程与渲染层各写一次 models.json。
 *
 * apiKey 缺省时读 models.json 里已保存的 key(手动刷新场景)。
 */
export async function refreshPresetModels(
	providerId: string,
	apiKey?: string,
	baseUrl?: string,
): Promise<PresetModelsResult> {
	const config = await getDesktopModelSettingsService().getConfig();
	const builtin = getPresetProvider(providerId);
	const preset = builtin ?? (await listRemotePresets(config)).find((def) => def.id === providerId);
	if (!preset) return { models: [], error: { code: "unknown-provider", params: { provider: providerId } } };

	let key = apiKey?.trim();
	let url = baseUrl?.trim();
	if (!key || !url) {
		const saved = config.providers[providerId];
		key = key || saved?.apiKey?.trim();
		// 用户改过地址（如 Magpie 换端口）时以已保存的为准，否则回到内置默认。
		url = url || saved?.baseUrl?.trim();
	}
	const def = url ? { ...preset, baseUrl: url } : preset;
	if (!key) return { models: [], error: { code: "missing-key" } };

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
	let result: PresetModelsResult;
	try {
		result = await fetchPresetModels(def, key, net.fetch, controller.signal, FETCH_TIMEOUT_MS);
	} finally {
		clearTimeout(timer);
	}
	if (result.models.length === 0) return result;

	const catalog = await ensureCatalog();
	const catalogId = presetCatalogId(def);
	// 走不了预设协议的模型（见 model-endpoints.ts）要么改协议、要么不列出。
	const endpoints = catalog?.modelEndpoints[catalogId];
	const routable = result.models.flatMap((model) => applyModelEndpoint(model, endpoints?.[model.id]) ?? []);
	if (routable.length === 0) return { models: [], error: { code: "empty-models" } };
	// `/models` 是该账号可用模型的事实源；models.dev 只补元数据，不能按第三方 family
	// 或发布日期把服务商明确返回的档位、预览版或账号专属模型删掉。
	const models = builtin
		? enrichModelsFromCatalog(catalog, catalogId, routable)
		: enrichModelsFromLookup(catalog, routable);
	return { ...result, models };
}

/** models.json 里由预设采纳而来、且填了 key 的条目。 */
async function adoptedPresetIds(config: ModelsConfig): Promise<string[]> {
	const remoteIds = new Set((await listRemotePresets(config)).map((def) => def.id));
	return Object.entries(config.providers)
		.filter(([id, provider]) => {
			if (provider.source !== "template") return false;
			if (provider.disabled) return false;
			if (!provider.apiKey?.trim()) return false;
			const presetId = provider.templateId ?? id;
			return Boolean(getPresetProvider(presetId)) || remoteIds.has(presetId);
		})
		.map(([id]) => id);
}

/**
 * 后台同步所有已启用的预设服务商的模型列表并写回 models.json。
 * 单个失败静默跳过(保留本地快照),不影响其它服务商。
 */
export async function syncAdoptedPresets(): Promise<void> {
	// 先热一遍公共目录:即便一家都没启用,设置页也要能免 key 列出各家模型。
	await ensureCatalog();
	const service = getDesktopModelSettingsService();
	const config = await service.getConfig();
	const ids = await adoptedPresetIds(config);
	if (ids.length === 0) return;

	const results = await Promise.all(
		ids.map(async (id) => {
			const templateId = config.providers[id]?.templateId ?? id;
			const result = await refreshPresetModels(
				templateId,
				config.providers[id]?.apiKey,
				config.providers[id]?.baseUrl,
			);
			return { id, result };
		}),
	);

	// 重新读一次:同步期间渲染层可能改过配置,不能拿旧快照整体覆盖。
	const latest = await service.getConfig();
	let changed = false;
	const syncedAt = new Date().toISOString();
	for (const { id, result } of results) {
		const provider = latest.providers[id];
		if (!provider || provider.source !== "template") continue;
		if (result.error || result.models.length === 0) {
			presetLog.warn(
				`同步预设服务商 ${id} 模型失败：${result.error?.code ?? "empty"} ${result.error?.detail ?? ""}`,
			);
			continue;
		}
		latest.providers[id] = { ...provider, models: result.models, modelsSyncedAt: syncedAt };
		changed = true;
	}
	if (changed) await service.replaceConfig(latest);
}

/** 启动时同步一次,之后每 12 小时一次。返回清理函数。 */
export function startPresetModelsAutoSync(): () => void {
	const run = (): void => {
		void syncAdoptedPresets().catch((err) => {
			presetLog.warn("预设模型自动同步失败：", err);
		});
	};
	run();
	const timer = setInterval(run, AUTO_SYNC_INTERVAL_MS);
	return () => clearInterval(timer);
}
