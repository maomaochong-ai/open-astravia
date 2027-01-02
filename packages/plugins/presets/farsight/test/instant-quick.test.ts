import type { PluginDesktopElement } from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it } from "vitest";
import { GUIDE_SAFE_VERBS } from "../src/commands";
import { matchInstantCommand, resetInstantRepeat } from "../src/instant-commands";
import { isFastCandidateExecutable, matchControlRule, matchFastCandidate } from "../src/quick-rules";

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

	it("does not steal continue from follow-up classification", () => {
		expect(matchInstantCommand("撤销", "drive", "zh", 1000)).not.toBeNull();
		expect(matchInstantCommand("继续", "drive", "zh", 2000)).toBeNull();
		expect(matchInstantCommand("continue", "drive", "en", 2000)).toBeNull();
	});
});

describe("matchFastCandidate", () => {
	it("routes browser searches and explicit URLs to deterministic browser candidates", () => {
		expect(matchFastCandidate("搜索 Astravia 文档", elements, "zh", "drive")?.commands[0]).toMatchObject({
			verb: "builtin_open",
			target: expect.stringContaining("bing.com/search?q=Astravia"),
		});
		expect(matchFastCandidate("打开 https://example.com/news", elements, "zh", "drive")?.commands[0]).toMatchObject({
			verb: "browser_open",
			target: "https://example.com/news",
		});
		expect(matchFastCandidate("搜索今天的热门新闻并总结要点", elements, "zh", "drive")).toBeNull();
	});

	it("clicks uniquely matched Astravia elements by visible name", () => {
		expect(matchFastCandidate("发送消息", elements, "zh", "drive")).toMatchObject({
			commands: [{ verb: "el_click", elementId: 0 }],
		});
		expect(matchFastCandidate("打开设置", elements, "zh", "drive")).toMatchObject({
			commands: [{ verb: "el_click", elementId: 1 }],
		});
		expect(matchFastCandidate("发送消息", [], "zh", "drive")).toBeNull();
	});

	it("leaves agent delegation to the control layer and keeps guide mode read-only", () => {
		expect(matchControlRule("让 Agent 整理一下当前会话", "zh", "drive")).toMatchObject({
			commands: [{ verb: "agent_send", text: "整理一下当前会话" }],
		});
		expect(matchControlRule("tell the agent to summarize this page", "en", "drive")).toMatchObject({
			commands: [{ verb: "agent_send", text: "summarize this page" }],
		});
		expect(matchControlRule("让 Agent 整理一下当前会话", "zh", "guide")).toBeNull();
		expect(matchControlRule("停止，改成重新整理当前会话", "zh", "drive")).toMatchObject({
			commands: [{ verb: "agent_restart", text: "重新整理当前会话" }],
		});
		expect(matchControlRule("打断，重发第三段", "zh", "drive")).toMatchObject({
			commands: [{ verb: "agent_restart", text: "第三段" }],
		});
	});

	it("validates candidates before execution and keeps guide guidance safe", () => {
		const candidate = matchFastCandidate("打开设置", elements, "zh", "drive");
		expect(candidate?.commands).toHaveLength(1);
		expect(isFastCandidateExecutable(candidate?.commands ?? [], elements)).toBe(true);

		const guide = matchFastCandidate("打开设置", elements, "zh", "guide");
		expect(guide?.commands).toMatchObject([{ verb: "guide_point", elementId: 1 }]);
		expect(guide?.commands.every((command) => GUIDE_SAFE_VERBS.has(command.verb))).toBe(true);
		expect(matchFastCandidate("搜索 Astravia", elements, "zh", "guide")).toBeNull();
		expect(matchFastCandidate("打开设置，然后滚动向下", elements, "zh", "guide")).toBeNull();
	});
});
