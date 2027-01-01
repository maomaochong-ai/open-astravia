/** 本地模型下载编排：宿主下载管理器桥接、共享状态键与进度汇总。 */
import type { PluginDownloadsApi } from "@astravia-org/plugin-sdk";
import {
	DEFAULT_HF_MIRROR,
	DIRECT_HF_ENDPOINT,
	type LocalModelSpec,
	type MirrorEndpoint,
	modelDownloadDir,
	pickBestMirror,
	resolveModelFiles,
} from "./model-library";

/** 与设置页共享的持久化键，修改时必须两侧同步。 */
export const MODEL_DOWNLOAD_STATE_KEY = "astravia.farsight.model-downloads";
export const MODEL_DOWNLOAD_ITEM_KEY = "astravia.farsight.model-download-items";
/** 设置页与活动面板共享的镜像偏好键。 */
export const MODEL_MIRROR_MODE_KEY = "astravia.farsight.mirror-mode";

export type MirrorMode = "auto" | "cn" | "direct";

export function readMirrorMode(): MirrorMode {
	try {
		const raw = window.localStorage.getItem(MODEL_MIRROR_MODE_KEY);
		return raw === "cn" || raw === "direct" ? raw : "auto";
	} catch {
		return "auto";
	}
}

export function writeMirrorMode(mode: MirrorMode): void {
	try {
		window.localStorage.setItem(MODEL_MIRROR_MODE_KEY, mode);
	} catch {
		// 受限环境忽略写入失败。
	}
}

export type HostDownloadStatus = "queued" | "downloading" | "paused" | "completed" | "failed" | "canceled";

export interface HostDownloadItem {
	id: string;
	url: string;
	filename: string;
	path: string;
	totalBytes: number;
	receivedBytes: number;
	status: HostDownloadStatus;
	error?: string;
}

export interface HostDownloadEvent {
	type: "added" | "updated" | "removed";
	item?: HostDownloadItem;
	id?: string;
}

export interface ModelSourceResolveRequest {
	readonly hfRepo: string;
	readonly hfRevision?: string;
	readonly hfFile?: string;
	readonly mirrorMode?: MirrorMode;
}

export interface ModelSourceResolveResult {
	readonly mirror: "cn" | "direct";
	readonly endpoint: string;
	readonly files: ReadonlyArray<{
		readonly url: string;
		readonly filename: string;
		readonly path: string;
		readonly size: number;
	}>;
}

export interface HostDownloadsApi {
	start(params: {
		url: string;
		filename?: string;
		relativePath?: string;
		overwrite?: boolean;
		headers?: Record<string, string>;
		saveDir?: string;
		size?: number;
	}): Promise<HostDownloadItem>;
	/** 宿主侧解析 HuggingFace 清单与镜像；旧宿主缺省时退回渲染层 fetch。 */
	resolveModelSources?(request: ModelSourceResolveRequest): Promise<ModelSourceResolveResult>;
	pause(id: string): Promise<void>;
	resume(id: string): Promise<void>;
	cancel(id: string): Promise<void>;
	remove(id: string, deleteFile: boolean): Promise<void>;
	list(): Promise<HostDownloadItem[]>;
	openFile?(id: string): Promise<void>;
	showInFolder(id: string): Promise<void>;
	getDefaultDir(): Promise<string>;
	onEvent?(handler: (event: HostDownloadEvent) => void): () => void;
}

let hostDownloadsApi: HostDownloadsApi | null = null;
let hostDownloadsSource: PluginDownloadsApi | HostDownloadsApi | null = null;

export function setHostDownloadsHost(api: PluginDownloadsApi | HostDownloadsApi | null): void {
	hostDownloadsSource = api;
	if (!api) {
		hostDownloadsApi = null;
		return;
	}
	hostDownloadsApi = {
		start: (params) => api.start(params),
		pause: (id) => api.pause(id),
		resume: (id) => api.resume(id),
		cancel: (id) => api.cancel(id),
		remove: (id, deleteFile) => api.remove(id, deleteFile),
		list: () => api.list(),
		openFile: (id) => (typeof api.openFile === "function" ? api.openFile(id) : Promise.resolve()),
		showInFolder: (id) => api.showInFolder(id),
		getDefaultDir: () => api.getDefaultDir(),
		...(typeof api.resolveModelSources === "function"
			? {
					resolveModelSources: (request: ModelSourceResolveRequest) => {
						const resolver = api.resolveModelSources;
						if (typeof resolver !== "function") {
							return Promise.reject(new Error("resolveModelSources unavailable"));
						}
						return resolver.call(api, request);
					},
				}
			: {}),
		onEvent: (handler) => {
			const subscribe = api.onEvent;
			if (typeof subscribe !== "function") return () => undefined;
			const subscription = subscribe(handler as never);
			return typeof subscription === "function" ? subscription : () => subscription.dispose();
		},
	};
}

export function getHostDownloads(): HostDownloadsApi | null {
	return hostDownloadsApi;
}

/** 只释放仍由本次激活注入的宿主桥；旧激活迟到的清理不得抹掉新激活的桥。 */
export function releaseHostDownloadsHost(api: PluginDownloadsApi | HostDownloadsApi): void {
	if (hostDownloadsSource === api) {
		hostDownloadsSource = null;
		hostDownloadsApi = null;
	}
}

function readJson(key: string): unknown {
	try {
		const raw = window.localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as unknown) : null;
	} catch {
		return null;
	}
}

function writeJson(key: string, value: unknown): void {
	try {
		window.localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// 受限环境忽略写入失败，保持内存状态。
	}
}

export function readModelDownloadStates(): Record<string, string> {
	const parsed = readJson(MODEL_DOWNLOAD_STATE_KEY);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
	const states: Record<string, string> = {};
	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (typeof value === "string") states[key] = value;
	}
	return states;
}

export function writeModelDownloadStates(states: Record<string, string>): void {
	writeJson(MODEL_DOWNLOAD_STATE_KEY, states);
}

export function readModelDownloadIds(): Record<string, string[]> {
	const parsed = readJson(MODEL_DOWNLOAD_ITEM_KEY);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
	const ids: Record<string, string[]> = {};
	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (Array.isArray(value)) {
			ids[key] = value.filter((item): item is string => typeof item === "string");
		} else if (typeof value === "string") {
			ids[key] = [value];
		}
	}
	return ids;
}

export function writeModelDownloadIds(ids: Record<string, string[]>): void {
	writeJson(MODEL_DOWNLOAD_ITEM_KEY, ids);
}

export interface ModelDownloadProgress {
	receivedBytes: number;
	totalBytes: number;
}

export interface DownloadSpeedSample {
	at: number;
	bytes: number;
}

/** 根据前后两次进度采样计算瞬时下载速度（字节/秒）；无有效增量时返回 0。 */
export function computeDownloadSpeed(
	previous: DownloadSpeedSample | undefined,
	bytes: number,
	now: number,
): number {
	if (!previous || now <= previous.at || bytes <= previous.bytes) return 0;
	return Math.round(((bytes - previous.bytes) * 1000) / (now - previous.at));
}

export function formatDownloadSpeed(bytesPerSecond: number): string {
	if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "";
	const mb = bytesPerSecond / 1048576;
	if (mb >= 1) return `${mb.toFixed(1)} MB/s`;
	return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

export interface ReconciledModelDownloads {
	states: Record<string, string>;
	progress: Record<string, ModelDownloadProgress>;
}

/**
 * 把宿主下载条目汇总回模型状态：全部完成才算已下载，任一失败算失败，
 * 全部暂停算暂停，仍有进行中的条目算下载中。
 */
export function reconcileModelDownloads(
	states: Record<string, string>,
	ids: Record<string, string[]>,
	items: readonly HostDownloadItem[],
): ReconciledModelDownloads {
	const byId = new Map(items.map((item) => [item.id, item]));
	const nextStates = { ...states };
	const progress: Record<string, ModelDownloadProgress> = {};
	for (const [modelId, modelIds] of Object.entries(ids)) {
		if (modelIds.length === 0) continue;
		const related = modelIds
			.map((id) => byId.get(id))
			.filter((item): item is HostDownloadItem => Boolean(item));
		if (related.length === 0) continue;
		progress[modelId] = {
			receivedBytes: related.reduce((sum, item) => sum + item.receivedBytes, 0),
			totalBytes: related.reduce((sum, item) => sum + item.totalBytes, 0),
		};
		if (related.length < modelIds.length) continue;
		if (related.every((item) => item.status === "completed")) nextStates[modelId] = "downloaded";
		else if (related.some((item) => item.status === "failed")) nextStates[modelId] = "failed";
		else if (related.every((item) => item.status === "paused")) nextStates[modelId] = "paused";
		else if (related.every((item) => item.status === "canceled")) nextStates[modelId] = "canceled";
		else if (related.some((item) => item.status === "downloading" || item.status === "queued")) {
			nextStates[modelId] = "downloading";
		} else if (related.some((item) => item.status === "paused")) nextStates[modelId] = "paused";
	}
	return { states: nextStates, progress };
}

/** 下载前确定镜像源：自动择优失败时回落到国内镜像。 */
export function resolveMirror(mode: MirrorMode, fetchImpl: typeof fetch = globalThis.fetch): Promise<MirrorEndpoint> {
	if (mode === "cn") return Promise.resolve(DEFAULT_HF_MIRROR);
	if (mode === "direct") return Promise.resolve(DIRECT_HF_ENDPOINT);
	return pickBestMirror(fetchImpl);
}

export interface StartModelDownloadDeps {
	host: HostDownloadsApi;
	mirrorMode?: MirrorMode;
	fetchImpl?: typeof fetch;
}

export interface StartedModelDownload {
	ids: string[];
	mirror: MirrorEndpoint;
	saveDir: string;
}

/** 一键下载：择优镜像、展开仓库文件清单、逐个交给宿主下载管理器。 */
export async function startModelDownload(
	spec: LocalModelSpec,
	deps: StartModelDownloadDeps,
): Promise<StartedModelDownload> {
	if (spec.bundled) throw new Error("内置模型无需下载");
	const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
	let mirror: MirrorEndpoint;
	let files: readonly {
		readonly url: string;
		readonly filename: string;
		readonly path: string;
		readonly size: number;
	}[];
	if (deps.host.resolveModelSources) {
		const resolved = await deps.host.resolveModelSources({
			hfRepo: spec.hfRepo,
			...(spec.hfRevision ? { hfRevision: spec.hfRevision } : {}),
			...(spec.hfFile ? { hfFile: spec.hfFile } : {}),
			mirrorMode: deps.mirrorMode ?? "auto",
		});
		mirror = {
			endpoint: resolved.endpoint,
			label: resolved.mirror === "cn" ? DEFAULT_HF_MIRROR.label : DIRECT_HF_ENDPOINT.label,
		};
		files = resolved.files;
	} else {
		mirror = await resolveMirror(deps.mirrorMode ?? "auto", fetchImpl);
		files = await resolveModelFiles(spec, mirror, fetchImpl);
	}
	const baseDir = await deps.host.getDefaultDir();
	const saveDir = modelDownloadDir(baseDir, spec.id);
	const ids: string[] = [];
	try {
		for (const file of files) {
			const item = await deps.host.start({
				url: file.url,
				filename: file.filename,
				relativePath: file.path,
				overwrite: true,
				saveDir,
				...(file.size > 0 ? { size: file.size } : {}),
			});
			ids.push(item.id);
		}
	} catch (error) {
		await forEachDownload(ids, (id) => deps.host.cancel(id));
		throw error;
	}
	return { ids, mirror, saveDir };
}

export async function forEachDownload(
	ids: readonly string[],
	action: (id: string) => Promise<void>,
): Promise<void> {
	for (const id of ids) {
		await action(id).catch(() => undefined);
	}
}

export async function pauseModelDownloads(host: HostDownloadsApi, ids: readonly string[]): Promise<void> {
	await forEachDownload(ids, (id) => host.pause(id));
}

export async function resumeModelDownloads(host: HostDownloadsApi, ids: readonly string[]): Promise<void> {
	await forEachDownload(ids, (id) => host.resume(id));
}

export async function cancelModelDownloads(host: HostDownloadsApi, ids: readonly string[]): Promise<void> {
	await forEachDownload(ids, (id) => host.cancel(id));
}

export async function removeModelDownloads(host: HostDownloadsApi, ids: readonly string[]): Promise<void> {
	await forEachDownload(ids, (id) => host.remove(id, true));
}

export async function revealModelDownload(host: HostDownloadsApi, ids: readonly string[]): Promise<void> {
	const first = ids[0];
	if (!first) return;
	await host.showInFolder(first).catch(() => undefined);
}
