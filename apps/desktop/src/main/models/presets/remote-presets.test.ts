import { describe, expect, it } from "vitest";
import type { Sponsor, SponsorProvider } from "../../sponsors/sponsor-feed.js";
import { SponsorService } from "../../sponsors/sponsor-service.js";
import { selectRemotePresets } from "./remote-presets.js";

function sponsor(provider: Partial<SponsorProvider> = {}): Sponsor {
	return {
		id: "acme",
		name: "Acme",
		startsAt: 0,
		endsAt: 1,
		tagline: { zh: "", en: "" },
		icon: "",
		placements: {},
		provider: {
			id: "acme",
			name: "Acme",
			api: "openai-completions",
			baseUrl: "https://api.acme.test/v1",
			url: "https://acme.test",
			icon: "data:image/svg+xml;base64,PHN2Zy8+",
			...provider,
		},
	};
}
const ids = (...args: Parameters<typeof selectRemotePresets>) => selectRemotePresets(...args).map((def) => def.id);

describe("selectRemotePresets", () => {
	it("赞助期内追加，按协议选择拉取模型的方式", () => {
		expect(selectRemotePresets([sponsor()], () => true, {})[0]).toMatchObject({
			id: "acme",
			fetcher: "openai-compatible",
			websiteUrl: "https://acme.test",
		});
		expect(selectRemotePresets([sponsor({ api: "anthropic-messages" })], () => true, {})[0]?.fetcher).toBe(
			"anthropic",
		);
	});

	it("不能顶替内置服务商", () => {
		expect(ids([sponsor({ id: "openai" })], () => true, {})).toEqual([]);
	});

	it("不覆盖用户自建的同名服务商", () => {
		expect(ids([sponsor()], () => true, { acme: { baseUrl: "https://mine.test" } })).toEqual([]);
	});

	it("到期后只对已启用的用户保留", () => {
		expect(ids([sponsor()], () => false, {})).toEqual([]);
		expect(ids([sponsor()], () => false, { acme: { source: "template", apiKey: "k" } })).toEqual(["acme"]);
	});

	it("线上 ModelGo 风格的赞助 feed 经赞助服务解析后追加为可启用预设", async () => {
		const icon = "data:image/svg+xml;base64,PHN2Zy8+";
		const feed = {
			schemaVersion: 1,
			sponsors: [
				{
					id: "modelgo",
					name: "ModelGo",
					startsAt: "2026-12-30T00:00:00+08:00",
					endsAt: "2027-01-31T00:00:00+08:00",
					tagline: { zh: "一个 API Key 调用全球主流大模型", en: "One API key for the world's leading models" },
					icon,
					placements: {
						"provider-card": {
							url: "https://modelgo.ai/?utm_source=openvetta&utm_medium=sponsorship&utm_adgroup=provider-card",
							text: {
								zh: "ModelGo 是面向开发者、团队和企业的 AI 模型聚合平台。",
								en: "ModelGo is an AI model platform.",
							},
						},
					},
					provider: {
						id: "modelgo",
						name: "ModelGo",
						api: "openai-completions",
						baseUrl: "https://api.modelgo.ai/v1",
						url: "https://modelgo.ai/?utm_source=openvetta&utm_medium=sponsorship&utm_adgroup=provider",
					},
				},
			],
		};
		const service = new SponsorService({
			urls: ["https://raw.githubusercontent.com/openvetta/vetta-community/sponsors-index/index.json"],
			fetch: async () => new Response(JSON.stringify(feed), { status: 200 }),
			readCache: async () => null,
			writeCache: async () => {},
			onChanged: () => {},
			warn: () => {},
			now: () => Date.parse("2027-01-20T00:00:00+08:00"),
		});

		await service.refresh();
		const active = await service.active();
		expect(selectRemotePresets(await service.all(), (item) => service.isActive(item), {})).toMatchObject([
			{
				id: "modelgo",
				displayName: "ModelGo",
				icon,
				api: "openai-completions",
				baseUrl: "https://api.modelgo.ai/v1",
				fetcher: "openai-compatible",
				websiteUrl: "https://modelgo.ai/?utm_source=openvetta&utm_medium=sponsorship&utm_adgroup=provider",
			},
		]);
		expect(active).toHaveLength(1);
	});
});
