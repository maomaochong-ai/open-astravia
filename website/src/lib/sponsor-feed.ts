/**
 * 官网「广告位」数据来自与桌面端相同的线上赞助配置：
 * 优先 Astravia 官方市场仓库，未发布时回退到上游社区维护的赞助索引。
 * 只在展示位 `homepage` 配置了链接且在有效期内的赞助商才会出现在首页。
 */
export const SPONSOR_FEED_URLS: readonly string[] = [
	"https://raw.githubusercontent.com/maomaochong-ai/astravia-official-marketplace/gh-pages/sponsors/index.json",
	"https://cdn.jsdelivr.net/gh/maomaochong-ai/astravia-official-marketplace@gh-pages/sponsors/index.json",
	"https://raw.githubusercontent.com/openvetta/vetta-community/sponsors-index/index.json",
	"https://cdn.jsdelivr.net/gh/openvetta/vetta-community@sponsors-index/index.json",
];

export type SponsorText = { readonly zh: string; readonly en: string };
export type SponsorLogoSet = { readonly light?: string; readonly dark?: string };

export type HomepageSponsor = {
	readonly id: string;
	readonly name: string;
	readonly startsAt: number;
	readonly endsAt: number;
	readonly tagline: SponsorText;
	readonly icon?: string;
	readonly logo?: SponsorLogoSet;
	readonly url: string;
};

const DATA_IMAGE = /^data:image\/(?:svg\+xml|png);base64,[A-Za-z0-9+/]+=*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
	return typeof value === "string" && value.trim() !== "";
}

function parseText(value: unknown): SponsorText | null {
	if (!isRecord(value) || !nonEmpty(value.zh) || !nonEmpty(value.en)) return null;
	return { zh: value.zh, en: value.en };
}

function parseImage(value: unknown): string | undefined {
	return typeof value === "string" && DATA_IMAGE.test(value) ? value : undefined;
}

function parseLogo(value: unknown): SponsorLogoSet | undefined {
	if (!isRecord(value)) return undefined;
	const light = parseImage(value.light);
	const dark = parseImage(value.dark);
	if (!light && !dark) return undefined;
	return { ...(light ? { light } : {}), ...(dark ? { dark } : {}) };
}

function parseHttpsUrl(value: unknown): string | null {
	return typeof value === "string" && URL.canParse(value) && new URL(value).protocol === "https:" ? value : null;
}

/** 解析远程配置。格式版本不符或结构错误返回 null；单个坏条目只丢自己。 */
export function parseSponsorFeed(value: unknown): HomepageSponsor[] | null {
	if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.sponsors)) return null;
	const seen = new Set<string>();
	const out: HomepageSponsor[] = [];
	for (const entry of value.sponsors) {
		if (!isRecord(entry) || !nonEmpty(entry.id) || !nonEmpty(entry.name) || seen.has(entry.id)) continue;
		const startsAt = typeof entry.startsAt === "string" ? Date.parse(entry.startsAt) : Number.NaN;
		const endsAt = typeof entry.endsAt === "string" ? Date.parse(entry.endsAt) : Number.NaN;
		const tagline = parseText(entry.tagline);
		if (Number.isNaN(startsAt) || Number.isNaN(endsAt) || startsAt >= endsAt || !tagline) continue;
		const placements = isRecord(entry.placements) ? entry.placements : {};
		const homepage = isRecord(placements.homepage) ? placements.homepage : null;
		const url = parseHttpsUrl(homepage?.url);
		if (!url) continue;
		seen.add(entry.id);
		out.push({
			id: entry.id,
			name: entry.name,
			startsAt,
			endsAt,
			tagline,
			icon: parseImage(entry.icon),
			logo: parseLogo(entry.logo),
			url,
		});
	}
	return out;
}

export function isSponsorActive(sponsor: HomepageSponsor, now: number): boolean {
	return sponsor.startsAt <= now && now < sponsor.endsAt;
}

/** 多个赞助商同时有效时取配置顺序中的第一个。 */
export function selectHomepageSponsor(sponsors: readonly HomepageSponsor[], now: number): HomepageSponsor | null {
	return sponsors.find((sponsor) => isSponsorActive(sponsor, now)) ?? null;
}


const HOMEPAGE_SPONSOR_CACHE_KEY = "astravia-homepage-sponsor";

/** 读取上次成功获取的首页广告，离线或网络抖动时继续展示真实赞助商。 */
export function readCachedHomepageSponsor(now: number): HomepageSponsor | null {
	try {
		if (typeof localStorage === "undefined") return null;
		const raw = localStorage.getItem(HOMEPAGE_SPONSOR_CACHE_KEY);
		if (!raw) return null;
		const value: unknown = JSON.parse(raw);
		if (!isRecord(value)) return null;
		const url = parseHttpsUrl(value.url);
		const tagline = parseText(value.tagline);
		if (!url || !tagline) return null;
		const sponsor: HomepageSponsor = {
			id: String(value.id ?? ""),
			name: String(value.name ?? ""),
			startsAt: typeof value.startsAt === "number" ? value.startsAt : Number.NaN,
			endsAt: typeof value.endsAt === "number" ? value.endsAt : Number.NaN,
			tagline,
			icon: parseImage(value.icon),
			logo: parseLogo(value.logo),
			url,
		};
		if (!sponsor.id || !sponsor.name) return null;
		return isSponsorActive(sponsor, now) ? sponsor : null;
	} catch {
		return null;
	}
}

export function writeCachedHomepageSponsor(sponsor: HomepageSponsor): void {
	try {
		if (typeof localStorage === "undefined") return;
		localStorage.setItem(HOMEPAGE_SPONSOR_CACHE_KEY, JSON.stringify(sponsor));
	} catch {
		// 隐私模式或配额不足：缓存失败不影响当前展示。
	}
}
