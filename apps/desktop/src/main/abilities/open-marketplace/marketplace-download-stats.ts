import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { getAppLogger } from "../../logger.js";

const MAX_STATS_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 5 * 60 * 1000;
const log = getAppLogger("open-marketplace");

/** 插件 slug → 各版本累计下载次数。 */
export type MarketplaceDownloadCounts = Readonly<Record<string, number>>;

export interface MarketplaceDownloadStatsOptions {
	url: string;
	cachePath: string;
	/** 数字有变化时触发；此时 read() 已返回新值。 */
	onChange: () => void;
	fetcher?: (url: string, init?: RequestInit) => Promise<Response>;
	now?: () => number;
}

/** 统计放在独立分支：gh-pages 每次发布都会重建，且内容变化会触发市场包重新下载。 */
export function marketplaceDownloadStatsUrl(repository: string): string {
	return process.env.ASTRAVIA_MARKETPLACE_STATS_URL?.trim() || `${repository}/raw/refs/heads/stats/stats.json`;
}

export function parseMarketplaceDownloadCounts(text: string): MarketplaceDownloadCounts {
	if (Buffer.byteLength(text, "utf8") > MAX_STATS_BYTES) throw new Error("Marketplace stats are too large");
	const input = JSON.parse(text) as { schemaVersion?: unknown; downloads?: unknown } | null;
	const downloads = input?.downloads;
	if (input?.schemaVersion !== 1 || downloads == null || typeof downloads !== "object" || Array.isArray(downloads)) {
		throw new Error("Marketplace stats are invalid");
	}
	return Object.fromEntries(
		Object.entries(downloads).filter(
			(entry): entry is [string, number] => Number.isSafeInteger(entry[1]) && (entry[1] as number) >= 0,
		),
	);
}

function sameCounts(left: MarketplaceDownloadCounts, right: MarketplaceDownloadCounts): boolean {
	const keys = Object.keys(left);
	return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/** 下载次数只是装饰信息：读取永不等待网络，失败时沿用上次的数字且不影响市场。 */
export class MarketplaceDownloadStats {
	private counts: MarketplaceDownloadCounts | undefined;
	private nextRefreshAt = 0;
	private refreshing = false;

	constructor(private readonly options: MarketplaceDownloadStatsOptions) {}

	async read(force = false): Promise<MarketplaceDownloadCounts> {
		if (!this.counts) {
			const cached = await this.readCache();
			this.counts ??= cached;
		}
		const now = this.options.now?.() ?? Date.now();
		if (!this.refreshing && (force || now >= this.nextRefreshAt)) {
			this.refreshing = true;
			void this.refresh(now).finally(() => {
				this.refreshing = false;
			});
		}
		return this.counts;
	}

	private async readCache(): Promise<MarketplaceDownloadCounts> {
		try {
			return parseMarketplaceDownloadCounts(await readFile(this.options.cachePath, "utf8"));
		} catch {
			return {};
		}
	}

	private async refresh(now: number): Promise<void> {
		this.nextRefreshAt = now + RETRY_INTERVAL_MS;
		try {
			const response = await (this.options.fetcher ?? fetch)(this.options.url, {
				headers: { Accept: "application/json", "User-Agent": "Astravia-Desktop" },
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
			});
			if (!response.ok) throw new Error(`Marketplace stats download failed: ${response.status}`);
			const counts = parseMarketplaceDownloadCounts(await response.text());
			this.nextRefreshAt = now + REFRESH_INTERVAL_MS;
			if (sameCounts(this.counts ?? {}, counts)) return;
			this.counts = counts;
			this.options.onChange();
			await this.writeCache(counts);
		} catch (error) {
			log.warn("marketplace download stats unavailable", { url: this.options.url }, error);
		}
	}

	private async writeCache(counts: MarketplaceDownloadCounts): Promise<void> {
		const { cachePath } = this.options;
		const temporaryPath = `${cachePath}.tmp`;
		await mkdir(dirname(cachePath), { recursive: true });
		await writeFile(temporaryPath, JSON.stringify({ schemaVersion: 1, downloads: counts }), "utf8");
		await rename(temporaryPath, cachePath);
	}
}
