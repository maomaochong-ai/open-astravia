import type { PluginDesktopElement } from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it } from "vitest";
import { GUIDE_SAFE_VERBS } from "../src/commands";
import { matchInstantCommand, resetInstantRepeat } from "../src/instant-commands";
import { matchQuickRule, splitQuickClauses } from "../src/quick-rules";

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
		// 常见系统应用走零模型即时打开，其余语义指令仍交由模型规划器执行。
		expect(matchInstantCommand("打开计算器", "drive", "zh")).toBeNull();
		expect(matchInstantCommand("open finder", "drive", "en")).toMatchObject({
			commands: [{ verb: "open_os", target: "finder" }],
		});
		expect(matchInstantCommand("打开微信", "drive", "zh")).toMatchObject({
			commands: [{ verb: "open_os", target: "微信" }],
		});
	});

	it("rejects multi-clause tasks and guide mode", () => {
		expect(matchInstantCommand("放大，然后发送消息", "drive", "zh")).toBeNull();
		expect(matchInstantCommand("放大", "guide", "zh")).toBeNull();
		expect(matchInstantCommand("停止", "guide", "zh")).toBeNull();
	});

	it("maps emergency stop to the agent stop verb", () => {
		expect(matchInstantCommand("停止", "drive", "zh")).toMatchObject({
			commands: [{ verb: "agent_stop" }],
		});
		expect(matchInstantCommand("stop", "drive", "en")).toMatchObject({
			commands: [{ verb: "agent_stop" }],
		});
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
	it("routes browser searches and explicit URLs to deterministic browser commands", () => {
		expect(matchQuickRule("搜索 Astravia 文档", elements, "zh")?.commands[0]).toMatchObject({
			verb: "builtin_open",
			target: expect.stringContaining("bing.com/search?q=Astravia"),
		});
		expect(matchQuickRule("打开 https://example.com/news", elements, "zh")?.commands[0]).toMatchObject({
			verb: "browser_open",
			target: "https://example.com/news",
		});
		expect(matchQuickRule("搜索今天的热门新闻并总结要点", elements, "zh")).toBeNull();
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

	it("sends explicit agent requests as agent_send and stays read-only in guide mode", () => {
		expect(matchQuickRule("让 Agent 整理一下当前会话", elements, "zh")).toMatchObject({
			commands: [{ verb: "agent_send", text: "整理一下当前会话" }],
		});
		expect(matchQuickRule("tell the agent to summarize this page", elements, "en")).toMatchObject({
			commands: [{ verb: "agent_send", text: "summarize this page" }],
		});
		expect(matchQuickRule("让 Agent 整理一下当前会话", elements, "zh", "guide")).toBeNull();
	});

	it("maps stop-and-rephrase phrases to agent_restart without hijacking joined clauses", () => {
		expect(matchQuickRule("停止，改成重新整理当前会话", elements, "zh")).toMatchObject({
			commands: [{ verb: "agent_restart", text: "重新整理当前会话" }],
		});
		expect(matchQuickRule("打断，重发第三段", elements, "zh")).toMatchObject({
			commands: [{ verb: "agent_restart", text: "第三段" }],
		});
		expect(matchQuickRule("停止，然后打开设置", elements, "zh")).toMatchObject({
			commands: [{ verb: "agent_stop" }, { verb: "el_click", elementId: 1 }],
		});
		expect(matchQuickRule("停止，改成重新整理当前会话", elements, "zh", "guide")).toBeNull();
	});

	it("clicks any visible element by name and types into the focused field", () => {
		expect(matchQuickRule("点击设置", elements, "zh")).toMatchObject({
			commands: [{ verb: "el_click", elementId: 1 }],
		});
		expect(matchQuickRule("输入 hello", elements, "zh")).toMatchObject({
			commands: [{ verb: "type", text: "hello" }],
		});
		expect(matchQuickRule("输入 hello", elements, "zh", "guide")).toBeNull();
		expect(matchQuickRule("收起胶囊", elements, "zh")).toBeNull();
	});

	it("splits multi-clause commands on connectors and runs them in order", () => {
		expect(splitQuickClauses("打开设置，然后滚动向下")).toEqual(["打开设置", "滚动向下"]);
		expect(splitQuickClauses("打开设置，再滚动向下")).toEqual(["打开设置", "滚动向下"]);
		expect(splitQuickClauses("open settings, then scroll down")).toEqual(["open settings", "scroll down"]);
		expect(splitQuickClauses("发送消息")).toEqual(["发送消息"]);

		const mixed = matchQuickRule("打开设置，然后滚动向下", elements, "zh");
		expect(mixed?.commands).toMatchObject([
			{ verb: "el_click", elementId: 1 },
			{ verb: "scroll", dy: 420 },
		]);
		expect(mixed?.reply).toContain("已打开设置");
		expect(mixed?.reply).toContain("已向下滚动");

		const chained = matchQuickRule("发送消息，然后打开设置", elements, "zh");
		expect(chained?.commands).toMatchObject([
			{ verb: "el_click", elementId: 0 },
			{ verb: "el_click", elementId: 1 },
		]);
	});

	it("keeps single-clause behavior intact and routes plain searches without splitting queries", () => {
		expect(matchQuickRule("搜索 Astravia，文档", elements, "zh")?.commands[0]).toMatchObject({
			verb: "builtin_open",
			target: expect.stringContaining("bing.com/search?q="),
		});
		expect(matchQuickRule("发送消息", elements, "zh")?.commands).toHaveLength(1);
		expect(matchQuickRule("打开设置，然后不存在的事情", elements, "zh")).toBeNull();
	});

	it("keeps quick rules read-only in guide mode", () => {
		const single = matchQuickRule("打开设置", elements, "zh", "guide");
		expect(single?.commands).toMatchObject([{ verb: "guide_point", elementId: 1 }]);
		expect(single?.commands.every((command) => GUIDE_SAFE_VERBS.has(command.verb))).toBe(true);
		expect(matchQuickRule("搜索 Astravia", elements, "zh", "guide")).toBeNull();
		expect(matchQuickRule("打开设置，然后滚动向下", elements, "zh", "guide")).toBeNull();

		const chained = matchQuickRule("发送消息，然后打开设置", elements, "zh", "guide");
		expect(chained?.commands.map((command) => command.verb)).toEqual(["guide_point", "guide_point"]);
		expect(chained?.commands.every((command) => GUIDE_SAFE_VERBS.has(command.verb))).toBe(true);
	});
});
