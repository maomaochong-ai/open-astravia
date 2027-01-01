import { describe, expect, it } from "vitest";
import en from "../locales/en.json";
import zh from "../locales/zh.json";
import { translateFarsight } from "../src/i18n";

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
			"models.state.unsupported",
			"models.requirement.amphion",
			"models.requirement.vlm",
			"models.requirement.vlmWin",
			"models.requirement.dexter",
			"models.note.vlm",
			"models.note.vlmWin",
			"models.role.vlmWin",
			"models.name.vlmWin",
			"models.starting",
			"models.stopping",
			"capsule.suggestionTitle",
			"capsule.suggestion.agentCodeFix",
			"capsule.suggestion.openCalculator",
			"capsule.suggestion.builtinBrowserNews",
			"capsule.suggestion.externalBrowserResearch",
			"capsule.suggestion.guideScreen",
			"capsule.suggestion.agentDelegateMd",
		];
		for (const key of required) {
			expect(zh).toHaveProperty(key);
			expect(en).toHaveProperty(key);
		}
	});

	it("uses double-brace placeholders consistently so no raw templates render", () => {
		for (const catalog of [zh, en]) {
			for (const [key, value] of Object.entries(catalog)) {
				const withoutDouble = value.replace(/\{\{[^}]+\}\}/g, "");
				expect(withoutDouble, key).not.toMatch(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/);
			}
		}
	});

	it("resolves migrated companion and service keys per locale", () => {
		expect(translateFarsight("companion.stop.done", "zh")).toBe("已执行。");
		expect(translateFarsight("companion.stop.done", "en")).toBe("Done.");
		expect(translateFarsight("companion.reply.screenControlOff", "en")).toBe("Screen control is off.");
		expect(translateFarsight("localService.downloadFailed", "en", { status: 404 })).toBe(
			"EOU runtime download failed (HTTP 404)",
		);
		expect(translateFarsight("service.openExternalFailed", "zh", { reason: "denied" })).toBe(
			"无法打开链接：denied",
		);
	});
});
