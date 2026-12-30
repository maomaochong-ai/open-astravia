import { describe, expect, it } from "vitest";
import type { Sponsor, SponsorProvider } from "../../sponsors/sponsor-feed.js";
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
});
