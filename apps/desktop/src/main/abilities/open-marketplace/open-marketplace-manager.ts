import { createHash } from "node:crypto";
import { join } from "node:path";
import type {
	AddMarketplaceSourceInput,
	MarketplaceBlockEntry,
	MarketplaceBlockedRepository,
	MarketplaceSource,
	OpenMarketplaceCatalog,
	OpenMarketplaceMcpRuntimeProgress,
	OpenMarketplaceSnapshot,
	OpenMarketplaceSourceSnapshot,
	UpdateMarketplaceSourceInput,
} from "../../../preload/api-types/abilities.js";
import type { McpServerConfigData } from "../../../preload/api-types/mcp.js";
import { getApplicationCacheService } from "../../cache/application-cache-service.js";
import { getAppLogger } from "../../logger.js";
import { readAbilityLedger } from "../ability-ledger.js";
import {
	type GitHubMarketplaceCredentialStore,
	getGitHubMarketplaceCredentialStore,
} from "./github-marketplace-credentials.js";
import { hasPluginsFromSource } from "./marketplace-blocklist.js";
import {
	type MarketplaceDownloadCounts,
	MarketplaceDownloadStats,
	marketplaceDownloadStatsUrl,
} from "./marketplace-download-stats.js";
import { MarketplaceSourceStore } from "./marketplace-source-store.js";
import { COMMUNITY_MARKETPLACE_SOURCE_ID, DEFAULT_MARKETPLACE_SOURCE_ID } from "./official-marketplace-source.js";
import { OpenMarketplaceService } from "./open-marketplace-service.js";

const log = getAppLogger("open-marketplace");

interface MarketplaceWorker {
	list(): Promise<OpenMarketplaceSnapshot>;
	listCached(): Promise<OpenMarketplaceSnapshot>;
	refresh(): Promise<OpenMarketplaceSnapshot>;
	install(type: "skill" | "plugin", slug: string): Promise<void>;
	prepareMcp(
		slug: string,
		onProgress?: (progress: OpenMarketplaceMcpRuntimeProgress) => void,
	): Promise<McpServerConfigData>;
	mcpSetupStatus(): Promise<Record<string, boolean>>;
}

type MarketplaceWorkerFactory = (
	source: MarketplaceSource,
	cacheRoot: string,
	onBackgroundUpdate: () => void,
) => MarketplaceWorker;

export interface OpenMarketplaceManagerOptions {
	appVersion: string;
	store?: MarketplaceSourceStore;
	cacheRoot?: string;
	workerFactory?: MarketplaceWorkerFactory;
	credentialStore?: GitHubMarketplaceCredentialStore;
	fetchDownloadStats?: (url: string, init?: RequestInit) => Promise<Response>;
	applyBlockList?: ApplyBlockList;
	hasInstalledPlugins?: (sourceId: string) => boolean;
}

type ApplyBlockList = (
	sourceId: string,
	blocked: readonly MarketplaceBlockEntry[],
	blockedRepositories: readonly MarketplaceBlockedRepository[],
) => void | Promise<void>;

function withDownloadCounts(
	snapshot: OpenMarketplaceSnapshot,
	counts: MarketplaceDownloadCounts,
): OpenMarketplaceSnapshot {
	return {
		...snapshot,
		abilities: snapshot.abilities.map((ability) => {
			const downloadCount = ability.type === "plugin" ? counts[ability.slug] : undefined;
			return downloadCount === undefined ? ability : { ...ability, downloadCount };
		}),
	};
}

export class OpenMarketplaceManager {
	private readonly store: MarketplaceSourceStore;
	private readonly cacheRoot: string;
	private readonly workerFactory: MarketplaceWorkerFactory;
	private readonly credentialStore: GitHubMarketplaceCredentialStore;
	private readonly workers = new Map<string, { fingerprint: string; worker: MarketplaceWorker }>();
	private readonly downloadStats = new Map<string, MarketplaceDownloadStats>();
	private readonly fetchDownloadStats: OpenMarketplaceManagerOptions["fetchDownloadStats"];
	private readonly applyBlockList: ApplyBlockList;
	private readonly hasInstalledPlugins: (sourceId: string) => boolean;
	private readonly updateListeners = new Set<(sourceId: string) => void>();

	constructor(options: OpenMarketplaceManagerOptions) {
		const marketplaceCache = getApplicationCacheService().namespace("marketplace");
		this.store = options.store ?? new MarketplaceSourceStore();
		this.credentialStore = options.credentialStore ?? getGitHubMarketplaceCredentialStore();
		this.fetchDownloadStats = options.fetchDownloadStats;
		this.applyBlockList =
			options.applyBlockList ??
			(async (sourceId, blocked, blockedRepositories) => {
				const { applyMarketplaceBlockListInDesktop } = await import("./marketplace-blocklist-production.js");
				applyMarketplaceBlockListInDesktop(sourceId, blocked, blockedRepositories);
			});
		this.hasInstalledPlugins =
			options.hasInstalledPlugins ?? ((sourceId) => hasPluginsFromSource(readAbilityLedger(), sourceId));
		this.cacheRoot = options.cacheRoot ?? marketplaceCache.rootDir;
		this.workerFactory =
			options.workerFactory ??
			((source, cacheRoot, onBackgroundUpdate) =>
				new OpenMarketplaceService({
					rootDir: cacheRoot,
					sourceId: source.id,
					sourceRef: source.ref,
					repository: source.repository,
					archiveUrl: source.archiveUrl,
					getAccessToken: () => this.readCredential(source.id),
					appVersion: options.appVersion,
					onBackgroundUpdate,
					createTemporaryDirectory: options.cacheRoot
						? undefined
						: () => marketplaceCache.createTemporaryDirectory("sync"),
				}));
	}

	subscribeToUpdates(listener: (sourceId: string) => void): () => void {
		this.updateListeners.add(listener);
		return () => this.updateListeners.delete(listener);
	}

	listSources(): MarketplaceSource[] {
		return this.store.list().map((source) => this.describeSource(source));
	}

	addSource(input: AddMarketplaceSourceInput): MarketplaceSource {
		const source = this.store.add(input);
		try {
			if (input.credential?.trim()) this.credentialStore.set(source.id, input.credential);
			return this.describeSource(source);
		} catch (error) {
			this.store.remove(source.id);
			throw error;
		}
	}

	updateSource(id: string, input: UpdateMarketplaceSourceInput): MarketplaceSource {
		// workerFor replaces workers only when their cache identity changes, preserving in-flight syncs.
		const source = this.store.update(id, input);
		if (input.credential?.trim()) this.credentialStore.set(id, input.credential);
		return this.describeSource(source);
	}

	removeSource(id: string): void {
		this.store.remove(id);
		this.workers.delete(id);
		this.credentialStore.remove(id);
	}

	clearSourceCredential(id: string): void {
		this.requireSource(id);
		this.credentialStore.remove(id);
	}

	async list(): Promise<OpenMarketplaceCatalog> {
		return this.collect(false);
	}

	async refresh(): Promise<OpenMarketplaceCatalog> {
		return this.collect(true);
	}

	async listSource(id: string, forceRefresh = false): Promise<OpenMarketplaceSourceSnapshot> {
		const source = this.requireSource(id);
		const worker = this.workerFor(source);
		const snapshot = forceRefresh
			? await worker.refresh()
			: source.autoUpdate
				? await worker.list()
				: await worker.listCached();
		await this.enforceBlockList(snapshot);
		return { ...snapshot, source: this.describeSource(source) };
	}

	async refreshSource(id: string): Promise<OpenMarketplaceSourceSnapshot> {
		return this.listSource(id, true);
	}

	async install(type: "skill" | "plugin", slug: string, sourceId = DEFAULT_MARKETPLACE_SOURCE_ID): Promise<void> {
		const source = this.requireSource(sourceId);
		if (!source.enabled) throw new Error(`Marketplace source is disabled: ${sourceId}`);
		await this.workerFor(source).install(type, slug);
	}

	async prepareMcp(
		slug: string,
		sourceId = DEFAULT_MARKETPLACE_SOURCE_ID,
		onProgress?: (progress: OpenMarketplaceMcpRuntimeProgress) => void,
	): Promise<McpServerConfigData> {
		const source = this.requireSource(sourceId);
		if (!source.enabled) throw new Error(`Marketplace source is disabled: ${sourceId}`);
		const worker = this.workerFor(source);
		return onProgress ? worker.prepareMcp(slug, onProgress) : worker.prepareMcp(slug);
	}

	/**
	 * 各源里声明了安装后步骤的 MCP 能力的完成情况，键为 `sourceId:slug`。
	 * 只读本地标志文件，禁用的源直接跳过。
	 */
	async mcpSetupStatus(): Promise<Record<string, boolean>> {
		const status: Record<string, boolean> = {};
		for (const source of this.store.list()) {
			if (!source.enabled) continue;
			try {
				for (const [slug, completed] of Object.entries(await this.workerFor(source).mcpSetupStatus())) {
					status[`${source.id}:${slug}`] = completed;
				}
			} catch {
				// 单个源读不出来时保留其它源的结果
			}
		}
		return status;
	}

	async removeMcpRuntime(slug: string, sourceId = DEFAULT_MARKETPLACE_SOURCE_ID): Promise<void> {
		const { removeOpenMarketplaceMcpRuntimeInDesktop } = await import("./open-marketplace-production.js");
		await removeOpenMarketplaceMcpRuntimeInDesktop(sourceId, slug);
	}

	private async collect(forceRefresh: boolean): Promise<OpenMarketplaceCatalog> {
		const storedSources = this.store.list();
		const sources = storedSources.map((source) => this.describeSource(source));
		const enabled = sources.filter((source) => source.enabled).sort((a, b) => a.priority - b.priority);
		const settled = await Promise.allSettled(
			enabled.map(async (source) => {
				const worker = this.workerFor(source);
				const snapshot = forceRefresh
					? await worker.refresh()
					: source.autoUpdate
						? await worker.list()
						: await worker.listCached();
				await this.enforceBlockList(snapshot);
				// 只有内置官方源发布下载统计；第三方仓库不做额外请求。
				const counts =
					source.builtin && !source.community ? await this.downloadStatsFor(source).read(forceRefresh) : {};
				return { ...withDownloadCounts(snapshot, counts), source } satisfies OpenMarketplaceSourceSnapshot;
			}),
		);
		this.enforceCommunityBlockListInBackground(sources);
		const snapshots: OpenMarketplaceSourceSnapshot[] = [];
		const failedSourceIds: string[] = [];
		for (const [index, result] of settled.entries()) {
			const source = enabled[index];
			if (!source) continue;
			if (result.status === "rejected") {
				log.error(
					"marketplace source collection failed",
					{
						sourceId: source.id,
						sourceName: source.name,
						repository: source.repository,
						operation: forceRefresh ? "refresh" : "list",
					},
					result.reason,
				);
				failedSourceIds.push(source.id);
				continue;
			}
			snapshots.push(result.value);
			if (result.value.error) failedSourceIds.push(source.id);
		}
		return {
			sources,
			snapshots,
			abilities: snapshots.flatMap((snapshot) => snapshot.abilities),
			failedSourceIds,
		};
	}

	private requireSource(id: string): MarketplaceSource {
		const source = this.store.list().find((item) => item.id === id);
		if (!source) throw new Error(`Marketplace source not found: ${id}`);
		return source;
	}

	private readCredential(sourceId: string): string | undefined {
		return this.credentialStore.get(sourceId);
	}

	private describeSource(source: MarketplaceSource): MarketplaceSource {
		return {
			...source,
			...(source.builtin && source.id === COMMUNITY_MARKETPLACE_SOURCE_ID ? { community: true } : {}),
			...(this.credentialStore.has(source.id) ? { credentialConfigured: true } : {}),
		};
	}

	/** A plugin that cannot be turned off must not take the catalog down with it. */
	private async enforceBlockList(snapshot: OpenMarketplaceSnapshot): Promise<void> {
		if (snapshot.sourceId !== COMMUNITY_MARKETPLACE_SOURCE_ID || snapshot.marketplaceVersion === null) return;
		try {
			await this.applyBlockList(snapshot.sourceId, snapshot.blocked ?? [], snapshot.blockedRepositories ?? []);
		} catch (error) {
			log.error("marketplace block list failed", { sourceId: snapshot.sourceId }, error);
		}
	}

	/** What the community index blocks, also when its catalog is hidden; empty when it was never reachable. */
	async communityBlocks(): Promise<{
		plugins: readonly MarketplaceBlockEntry[];
		repositories: readonly MarketplaceBlockedRepository[];
	}> {
		const source = this.store.list().find((item) => this.describeSource(item).community);
		if (!source) return { plugins: [], repositories: [] };
		try {
			const snapshot = await this.workerFor(source).list();
			return { plugins: snapshot.blocked ?? [], repositories: snapshot.blockedRepositories ?? [] };
		} catch (error) {
			log.warn("marketplace block list unavailable", { sourceId: source.id }, error);
			return { plugins: [], repositories: [] };
		}
	}

	/**
	 * Hiding the community catalog, or no longer updating it, does not uninstall what came from it,
	 * so its blocks are still fetched.
	 */
	private enforceCommunityBlockListInBackground(sources: readonly MarketplaceSource[]): void {
		const source = sources.find((item) => item.community && !(item.enabled && item.autoUpdate));
		if (!source || !this.hasInstalledPlugins(source.id)) return;
		void this.workerFor(source)
			.list()
			.then((snapshot) => this.enforceBlockList(snapshot))
			.catch((error: unknown) => log.warn("marketplace block list unavailable", { sourceId: source.id }, error));
	}

	private notifyUpdated(sourceId: string): void {
		for (const listener of this.updateListeners) listener(sourceId);
	}

	private downloadStatsFor(source: MarketplaceSource): MarketplaceDownloadStats {
		const existing = this.downloadStats.get(source.id);
		if (existing) return existing;
		const stats = new MarketplaceDownloadStats({
			url: marketplaceDownloadStatsUrl(source.repository),
			cachePath: join(this.cacheRoot, source.id, "download-stats.json"),
			onChange: () => this.notifyUpdated(source.id),
			fetcher: this.fetchDownloadStats,
		});
		this.downloadStats.set(source.id, stats);
		return stats;
	}

	private workerFor(source: MarketplaceSource): MarketplaceWorker {
		const fingerprint = `${source.repository}\n${source.archiveUrl}\n${source.ref}`;
		const existing = this.workers.get(source.id);
		if (existing?.fingerprint === fingerprint) return existing.worker;
		const cacheRoot = join(this.cacheRoot, source.id, createHash("sha256").update(fingerprint).digest("hex"));
		const worker = this.workerFactory(source, cacheRoot, () => {
			this.notifyUpdated(source.id);
		});
		this.workers.set(source.id, { fingerprint, worker });
		return worker;
	}
}

let desktopOpenMarketplaceManager: OpenMarketplaceManager | undefined;

export function getOpenMarketplaceManager(appVersion: string): OpenMarketplaceManager {
	desktopOpenMarketplaceManager ??= new OpenMarketplaceManager({ appVersion });
	return desktopOpenMarketplaceManager;
}
