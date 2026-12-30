import { describe, expect, it } from "vitest";
import en from "../locales/en.json";
import zh from "../locales/zh.json";

describe("plugin locales", () => {
	it("keeps zh and en catalogs aligned", () => {
		expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
		for (const [key, value] of Object.entries(zh)) {
			expect(typeof value).toBe("string");
			expect((en as Record<string, string>)[key]?.trim().length).toBeGreaterThan(0);
		}
	});

	it("covers every model library label used by the view", () => {
		const required = [
			"tabs.models",
			"models.entryTitle",
			"models.entryHint",
			"models.mirror",
			"models.mirror.auto",
			"models.mirror.cn",
			"models.mirror.direct",
			"models.hostUnavailable",
			"models.running",
			"models.download",
			"models.pause",
			"models.resume",
			"models.cancel",
			"models.remove",
			"models.reveal",
			"models.state.bundled",
			"models.state.idle",
			"models.state.downloading",
			"models.state.paused",
			"models.state.downloaded",
			"models.state.failed",
			"models.state.canceled",
		];
		for (const key of required) {
			expect(zh).toHaveProperty(key);
			expect(en).toHaveProperty(key);
		}
	});
});
