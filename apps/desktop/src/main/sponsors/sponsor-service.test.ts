import { describe, expect, it } from "vitest";
import { parseSponsorFeed, toSponsorInfo } from "./sponsor-feed.js";
import { SPONSOR_FEED_URLS, SponsorService, type SponsorServiceOptions } from "./sponsor-service.js";

const IMAGE = "data:image/svg+xml;base64,PHN2Zy8+";
/** 与线上 feed 同结构的 ModelGo 赞助配置（图标换成小 data URL，避免测试依赖网络与大载荷）。 */
const MODELGO_FEED = {
	schemaVersion: 1,
	sponsors: [
		{
			id: "modelgo",
			name: "ModelGo",
			startsAt: "2026-12-30T00:00:00+08:00",
			endsAt: "2027-01-31T00:00:00+08:00",
			tagline: { zh: "一个 API Key 调用全球主流大模型", en: "One API key for the world's leading models" },
			icon: IMAGE,
			placements: {
				"provider-card": {
					url: "https://modelgo.ai/?utm_source=openvetta&utm_medium=sponsorship&utm_campaign=app&utm_adgroup=provider-card",
					text: {
						zh: "ModelGo 是面向开发者、团队和企业的 AI 模型聚合平台。",
						en: "ModelGo is an AI model platform for developers, teams and businesses.",
					},
				},
				welcome: {
					url: "https://modelgo.ai/?utm_source=openvetta&utm_medium=sponsorship&utm_campaign=app&utm_adgroup=welcome",
				},
			},
			provider: {
				id: "modelgo",
				name: "ModelGo",
				api: "openai-completions",
				baseUrl: "https://api.modelgo.ai/v1",
				url: "https://modelgo.ai/?utm_source=openvetta&utm_medium=sponsorship&utm_campaign=app&utm_adgroup=provider",
			},
		},
	],
};
const PROVIDER = {
	id: "acme",
	name: "Acme",
	api: "openai-completions",
	baseUrl: "https://api.acme.test/v1",
	url: "https://acme.test/?from=provider",
};
const SPONSOR = {
	id: "acme",
	name: "Acme",
	startsAt: "2027-01-05T00:00:00+08:00",
	endsAt: "2027-02-05T00:00:00+08:00",
	tagline: { zh: "一句话", en: "One line" },
	icon: IMAGE,
	placements: {
		welcome: { url: "https://acme.test/?from=welcome" },
		homepage: { url: "https://acme.test/?from=homepage" },
	},
};
const DURING = Date.parse("2027-01-20T00:00:00Z");
const feed = (...sponsors: unknown[]) => ({ schemaVersion: 1, sponsors });
const json = (value: unknown, headers?: Record<string, string>) => new Response(JSON.stringify(value), { headers });

function createService(overrides: Partial<SponsorServiceOptions> = {}) {
	const saved: unknown[] = [];
	const changes: number[] = [];
	const options: SponsorServiceOptions = {
		urls: ["https://primary.test", "https://fallback.test"],
		fetch: async () => json(feed(SPONSOR)),
		readCache: async () => null,
		writeCache: async (value) => void saved.push(value),
		onChanged: () => void changes.push(changes.length),
		warn: () => {},
		now: () => DURING,
		...overrides,
	};
	return { service: new SponsorService(options), saved, changes };
}

describe("parseSponsorFeed", () => {
	it("写错的赞助商只丢它自己，桌面端用不到的展示位忽略", () => {
		const sponsors = parseSponsorFeed(feed({ ...SPONSOR, id: "broken", endsAt: "soon" }, SPONSOR));
		expect(sponsors?.map((sponsor) => sponsor.id)).toEqual(["acme"]);
		expect(sponsors?.[0]?.placements).toEqual({ welcome: { url: "https://acme.test/?from=welcome" } });
	});

	it.each(["javascript:alert(1)", "http://acme.test", "https://user:pass@acme.test"])("不接受跳转到 %s", (url) => {
		expect(parseSponsorFeed(feed({ ...SPONSOR, placements: { welcome: { url } } }))?.[0]?.placements).toEqual({});
	});

	it("图标只接受内嵌的 SVG 与 PNG，避免打开界面时请求外部地址", () => {
		expect(parseSponsorFeed(feed({ ...SPONSOR, icon: "https://acme.test/a.png" }))).toEqual([]);
	});

	it("服务商信息不合规时只去掉服务商", () => {
		const read = (change: object) =>
			parseSponsorFeed(feed({ ...SPONSOR, provider: { ...PROVIDER, ...change } }))?.[0];
		expect(read({})?.provider?.baseUrl).toBe(PROVIDER.baseUrl);
		expect(read({ baseUrl: "http://api.acme.test" })).toMatchObject({ id: "acme" });
		expect(read({ baseUrl: "http://api.acme.test" })?.provider).toBeUndefined();
		expect(read({ api: "unknown" })?.provider).toBeUndefined();
	});

	it("读不懂的格式版本整份作废", () => {
		expect(parseSponsorFeed({ schemaVersion: 2, sponsors: [] })).toBeNull();
		expect(parseSponsorFeed("<html>")).toBeNull();
	});

	it("缺失或空配置回退为空列表", () => {
		expect(parseSponsorFeed(feed())).toEqual([]);
		expect(parseSponsorFeed({})).toBeNull();
		expect(parseSponsorFeed(null)).toBeNull();
	});
});

describe("toSponsorInfo", () => {
	const [sponsor] = parseSponsorFeed(feed({ ...SPONSOR, provider: PROVIDER })) ?? [];
	it.each([
		["从内置列表启用", { acme: { baseUrl: "https://old.acme.test" } }, true],
		["自己填了同一个地址", { mine: { baseUrl: "https://api.acme.test/other" } }, true],
		["只配置了别家", { openai: { baseUrl: "https://api.openai.com/v1" } }, false],
	])("%s", (_name, providers, configured) => {
		if (!sponsor) throw new Error("fixture");
		const info = toSponsorInfo(sponsor, providers);
		expect(info.providerId).toBe("acme");
		expect(info.configured).toBe(configured);
	});

	it("解析线上 ModelGo 配置时保留服务商、展示位与介绍", () => {
		const [modelgo] = parseSponsorFeed(MODELGO_FEED) ?? [];
		if (!modelgo) throw new Error("fixture");
		expect(modelgo.provider).toMatchObject({
			id: "modelgo",
			name: "ModelGo",
			baseUrl: "https://api.modelgo.ai/v1",
			icon: IMAGE,
		});
		expect(modelgo.placements["provider-card"]?.text?.zh).toContain("ModelGo");
		const info = toSponsorInfo(modelgo, {});
		expect(info).toMatchObject({
			id: "modelgo",
			providerId: "modelgo",
			configured: false,
			tagline: MODELGO_FEED.sponsors[0]?.tagline,
		});
	});
});

describe("SPONSOR_FEED_URLS", () => {
	it("保留 Astravia 官方市场覆盖地址，并以可用的上游社区赞助索引兜底", () => {
		expect(SPONSOR_FEED_URLS[0]).toBe(
			"https://raw.githubusercontent.com/maomaochong-ai/astravia-official-marketplace/gh-pages/sponsors/index.json",
		);
		expect(SPONSOR_FEED_URLS).toContain(
			"https://raw.githubusercontent.com/openvetta/vetta-community/sponsors-index/index.json",
		);
		expect(SPONSOR_FEED_URLS).toContain(
			"https://cdn.jsdelivr.net/gh/openvetta/vetta-community@sponsors-index/index.json",
		);
		expect(new Set(SPONSOR_FEED_URLS).size).toBe(SPONSOR_FEED_URLS.length);
		expect(SPONSOR_FEED_URLS.every((url) => url.startsWith("https://"))).toBe(true);
	});
});

describe("SponsorService", () => {
	it("只在起止时间内展示", async () => {
		let now = Date.parse(SPONSOR.startsAt) - 1;
		const { service } = createService({ now: () => now });
		await service.refresh();
		expect(await service.active()).toEqual([]);
		now = Date.parse(SPONSOR.startsAt);
		expect(await service.active()).toHaveLength(1);
		now = Date.parse(SPONSOR.endsAt);
		expect(await service.active()).toEqual([]);
		expect(await service.all()).toHaveLength(1);
	});

	it("主地址不可用时换备用地址", async () => {
		const { service } = createService({
			fetch: async (url) => {
				if (url.includes("primary")) throw new Error("offline");
				return json(feed(SPONSOR));
			},
		});
		await service.refresh();
		expect(await service.active()).toHaveLength(1);
	});

	it("全部失败时继续用缓存", async () => {
		const { service, saved } = createService({
			readCache: async () => ({ url: "https://primary.test", feed: feed(SPONSOR) }),
			fetch: async () => new Response("", { status: 503 }),
		});
		await service.refresh();
		expect(await service.active()).toHaveLength(1);
		expect(saved).toEqual([]);
	});

	it("内容没变时带 ETag 询问，不重复通知界面", async () => {
		let published = feed(SPONSOR);
		let etag = '"v1"';
		const statuses: number[] = [];
		const { service, changes } = createService({
			fetch: async (_url, init) => {
				const known = new Headers(init.headers).get("if-none-match") === etag;
				const response = known ? new Response(null, { status: 304 }) : json(published, { etag });
				statuses.push(response.status);
				return response;
			},
		});
		await service.refresh();
		await service.refresh();
		expect(statuses).toEqual([200, 304]);
		expect(changes).toHaveLength(1);
		published = feed();
		etag = '"v2"';
		await service.refresh();
		expect(changes).toHaveLength(2);
		expect(await service.active()).toEqual([]);
	});

	it("首次全部地址失败或配置缺失时不展示也不抛出", async () => {
		const { service, changes } = createService({
			fetch: async () => new Response("not found", { status: 404 }),
		});
		await expect(service.refresh()).resolves.toBeUndefined();
		expect(await service.active()).toEqual([]);
		expect(changes).toEqual([]);
	});

	it("主地址返回 404 时不阻断，按顺序回退到能返回 ModelGo 配置的地址", async () => {
		const requested: string[] = [];
		const saved: { url: string }[] = [];
		const { service, changes } = createService({
			urls: SPONSOR_FEED_URLS,
			fetch: async (url) => {
				requested.push(url);
				if (url === "https://raw.githubusercontent.com/openvetta/vetta-community/sponsors-index/index.json") {
					return json(MODELGO_FEED, { etag: '"modelgo-v1"' });
				}
				return new Response("not found", { status: 404 });
			},
			writeCache: async (value) => void saved.push(value as { url: string }),
		});

		await service.refresh();

		expect(requested.slice(0, 3)).toEqual([SPONSOR_FEED_URLS[0], SPONSOR_FEED_URLS[1], SPONSOR_FEED_URLS[2]]);
		expect(await service.active()).toMatchObject([{ id: "modelgo", provider: { id: "modelgo" } }]);
		expect(saved.map((entry) => entry.url)).toEqual([SPONSOR_FEED_URLS[2]]);
		expect(changes).toHaveLength(1);
	});

	it("回退到备用地址后，ETag 只带在曾返回它的地址上", async () => {
		const requests: { url: string; etag: string | null }[] = [];
		const { service } = createService({
			urls: ["https://primary.test", "https://fallback.test"],
			fetch: async (url, init) => {
				requests.push({ url, etag: new Headers(init.headers).get("if-none-match") });
				if (url === "https://primary.test") return new Response("not found", { status: 404 });
				return new Headers(init.headers).get("if-none-match") === '"v1"'
					? new Response(null, { status: 304 })
					: json(feed(SPONSOR), { etag: '"v1"' });
			},
		});

		await service.refresh();
		await service.refresh();

		expect(requests).toEqual([
			{ url: "https://primary.test", etag: null },
			{ url: "https://fallback.test", etag: null },
			{ url: "https://primary.test", etag: null },
			{ url: "https://fallback.test", etag: '"v1"' },
		]);
	});
});
