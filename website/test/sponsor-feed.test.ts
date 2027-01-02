import { describe, expect, it } from "vitest";

import { isSponsorActive, parseSponsorFeed, selectHomepageSponsor } from "../src/lib/sponsor-feed";

const ICON = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";

function feed(overrides: Record<string, unknown> = {}) {
	return {
		schemaVersion: 1,
		sponsors: [
			{
				id: "acme",
				name: "Acme",
				startsAt: "2026-01-01T00:00:00Z",
				endsAt: "2027-01-01T00:00:00Z",
				tagline: { zh: "中文标语", en: "English tagline" },
				icon: ICON,
				logo: { light: ICON, dark: ICON },
				placements: { homepage: { url: "https://acme.test/?from=home" } },
				...overrides,
			},
		],
	};
}

describe("首页广告位配置", () => {
	const now = Date.parse("2026-06-01T00:00:00Z");

	it("解析带 homepage 展示位的有效赞助商", () => {
		const sponsors = parseSponsorFeed(feed());
		expect(sponsors).toHaveLength(1);
		const sponsor = sponsors?.[0];
		expect(sponsor).toMatchObject({
			id: "acme",
			name: "Acme",
			url: "https://acme.test/?from=home",
			tagline: { zh: "中文标语", en: "English tagline" },
			logo: { light: ICON, dark: ICON },
		});
		expect(sponsor && isSponsorActive(sponsor, now)).toBe(true);
		expect(selectHomepageSponsor(sponsors ?? [], now)?.id).toBe("acme");
	});

	it("过滤没有 homepage 展示位、URL 非 https 或字段缺失的条目", () => {
		expect(parseSponsorFeed(feed({ placements: {} }))).toEqual([]);
		expect(parseSponsorFeed(feed({ placements: { homepage: { url: "http://acme.test" } } }))).toEqual([]);
		expect(parseSponsorFeed(feed({ tagline: { zh: "只有中文" } }))).toEqual([]);
	});

	it("过了有效期或尚未开始时不选中", () => {
		const sponsors = parseSponsorFeed(feed()) ?? [];
		expect(selectHomepageSponsor(sponsors, Date.parse("2027-02-01T00:00:00Z"))).toBeNull();
		expect(selectHomepageSponsor(sponsors, Date.parse("2025-12-01T00:00:00Z"))).toBeNull();
	});

	it("结构版本不对或重复 id 时安全退化", () => {
		expect(parseSponsorFeed({ schemaVersion: 2, sponsors: [] })).toBeNull();
		const duplicate = feed();
		duplicate.sponsors.push({ ...duplicate.sponsors[0] });
		expect(parseSponsorFeed(duplicate)).toHaveLength(1);
	});
});
