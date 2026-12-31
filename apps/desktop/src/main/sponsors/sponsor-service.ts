import { isSponsorActive, parseSponsorFeed, type Sponsor } from "./sponsor-feed.js";

/**
 * 赞助内容优先读取 Astravia 官方市场仓库的线上配置（可选覆盖）；该仓库尚未发布赞助配置时
 * 会立即 404 并回退到上游社区仓库维护的赞助索引，当前 ModelGo 等赞助商配置发布在那里。
 * 配置文件全部缺失或不可达时静默回退为不展示。
 * 每个来源都 raw 排前面：jsDelivr 会缓存分支内容，只在 raw 不可达时兜底。
 */
export const SPONSOR_FEED_URLS: readonly string[] = [
	"https://raw.githubusercontent.com/maomaochong-ai/astravia-official-marketplace/gh-pages/sponsors/index.json",
	"https://cdn.jsdelivr.net/gh/maomaochong-ai/astravia-official-marketplace@gh-pages/sponsors/index.json",
	"https://raw.githubusercontent.com/openvetta/vetta-community/sponsors-index/index.json",
	"https://cdn.jsdelivr.net/gh/openvetta/vetta-community@sponsors-index/index.json",
];

const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;

interface CachedFeed {
	readonly url: string;
	readonly etag?: string;
	readonly feed: unknown;
}

export interface SponsorServiceOptions {
	readonly urls: readonly string[];
	readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
	readonly readCache: () => Promise<unknown>;
	readonly writeCache: (value: CachedFeed) => Promise<void>;
	readonly onChanged: () => void;
	readonly warn: (message: string, error: unknown) => void;
	readonly now?: () => number;
}

/** 赞助配置：平时只读缓存，后台定时更新；拉不到就继续用上一份，到期与否始终按当前时间判断。 */
export class SponsorService {
	private readonly now: () => number;
	private cached: CachedFeed | null = null;
	private sponsors: readonly Sponsor[] = [];
	private loading: Promise<void> | undefined;

	constructor(private readonly options: SponsorServiceOptions) {
		this.now = options.now ?? Date.now;
	}

	/** 配置里的全部赞助商，含未开始与已结束的。 */
	async all(): Promise<readonly Sponsor[]> {
		this.loading ??= this.loadCache();
		await this.loading;
		return this.sponsors;
	}

	async active(): Promise<Sponsor[]> {
		const now = this.now();
		return (await this.all()).filter((sponsor) => isSponsorActive(sponsor, now));
	}

	isActive(sponsor: Sponsor): boolean {
		return isSponsorActive(sponsor, this.now());
	}

	async refresh(): Promise<void> {
		await this.all();
		for (const url of this.options.urls) {
			try {
				if (await this.refreshFrom(url)) return;
			} catch (error) {
				this.options.warn(`拉取赞助配置失败：${url}`, error);
			}
		}
	}

	start(): () => void {
		void this.refresh();
		const timer = setInterval(() => void this.refresh(), REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	}

	/** 返回 false 表示这个地址给不出可用的配置，换下一个。 */
	private async refreshFrom(url: string): Promise<boolean> {
		// ETag 只对发出它的那个地址有意义。
		const etag = this.cached?.url === url ? this.cached.etag : undefined;
		const response = await this.options.fetch(url, {
			headers: etag ? { "if-none-match": etag } : {},
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
		if (response.status === 304) return true;
		if (!response.ok) return false;
		const feed: unknown = await response.json();
		const sponsors = parseSponsorFeed(feed);
		if (!sponsors) return false;

		const changed = JSON.stringify(sponsors) !== JSON.stringify(this.sponsors);
		const nextEtag = response.headers.get("etag");
		this.cached = { url, feed, ...(nextEtag ? { etag: nextEtag } : {}) };
		this.sponsors = sponsors;
		if (changed) this.options.onChanged();
		await this.options.writeCache(this.cached);
		return true;
	}

	private async loadCache(): Promise<void> {
		try {
			const cached = await this.options.readCache();
			if (cached === null || typeof cached !== "object") return;
			const { url, etag, feed } = cached as Record<string, unknown>;
			const sponsors = parseSponsorFeed(feed);
			if (typeof url !== "string" || !sponsors) return;
			this.cached = { url, feed, ...(typeof etag === "string" ? { etag } : {}) };
			this.sponsors = sponsors;
		} catch {
			// 没有缓存或缓存损坏：等下一次拉取。
		}
	}
}
