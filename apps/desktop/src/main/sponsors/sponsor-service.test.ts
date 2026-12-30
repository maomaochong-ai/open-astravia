import { describe, expect, it } from "vitest";
import { parseSponsorFeed, toSponsorInfo } from "./sponsor-feed.js";
import { SponsorService, type SponsorServiceOptions } from "./sponsor-service.js";

const IMAGE = "data:image/svg+xml;base64,PHN2Zy8+";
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
		expect(toSponsorInfo(sponsor, providers).configured).toBe(configured);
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
});
