import type { PluginDesktopElement } from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it } from "vitest";
import { matchInstantCommand, resetInstantRepeat } from "../src/instant-commands";
import { matchQuickRule } from "../src/quick-rules";

const elements: PluginDesktopElement[] = [
	{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 },
	{ n: 1, role: "button", name: "设置", x: 10, y: 10, w: 40, h: 40 },
];

describe("matchInstantCommand", () => {
	beforeEach(() => resetInstantRepeat());

	it("handles unambiguous viewport primitives without a model", () => {
		expect(matchInstantCommand("放大", "drive", "zh")).toMatchObject({
			commands: [{ verb: "key", combo: "cmd+=" }],
		});
		expect(matchInstantCommand("往下翻", "drive", "zh")).toMatchObject({
			commands: [{ verb: "scroll", dy: 420 }],
		});
		expect(matchInstantCommand("open finder", "drive", "en")).toMatchObject({
			commands: [{ verb: "open_os", target: "finder" }],
		});
	});

	it("rejects multi-clause tasks and guide mode", () => {
		expect(matchInstantCommand("放大，然后发送消息", "drive", "zh")).toBeNull();
		expect(matchInstantCommand("放大", "guide", "zh")).toBeNull();
	});

	it("repeats the last instant command within the 15s window", () => {
		expect(matchInstantCommand("撤销", "drive", "zh", 1000)).not.toBeNull();
		expect(matchInstantCommand("再来一次", "drive", "zh", 5000)).toMatchObject({
			commands: [{ verb: "key", combo: "cmd+z" }],
		});
		expect(matchInstantCommand("再来一次", "drive", "zh", 30_000)).toBeNull();
	});
});

describe("matchQuickRule", () => {
	it("maps search phrases to an external URL", () => {
		const match = matchQuickRule("搜索 Astravia 文档", elements, "zh");
		expect(match?.openUrl).toContain("bing.com/search?q=");
		expect(match?.commands[0]?.verb).toBe("open_os");
	});

	it("clicks Astravia elements by visible name", () => {
		expect(matchQuickRule("发送消息", elements, "zh")).toMatchObject({
			commands: [{ verb: "el_click", elementId: 0 }],
		});
		expect(matchQuickRule("打开设置", elements, "zh")).toMatchObject({
			commands: [{ verb: "el_click", elementId: 1 }],
		});
	});

	it("returns null when the target element is missing", () => {
		expect(matchQuickRule("发送消息", [], "zh")).toBeNull();
	});
});
