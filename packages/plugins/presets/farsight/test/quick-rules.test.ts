import type { PluginDesktopElement as DesktopElement } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { buildBrowserSearchUrl, buildSearchEngineUrl, parseBrowserGoal } from "../src/browser-session";
import { assessCommandRisk, type FarsightCommand } from "../src/commands";
import {
	isFastCandidateExecutable,
	matchControlRule,
	matchFastCandidate,
} from "../src/quick-rules";

const elements: DesktopElement[] = [
	{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 },
	{ n: 1, role: "button", name: "设置", x: 10, y: 10, w: 40, h: 40 },
	{ n: 2, role: "button", name: "删除", x: 200, y: 100, w: 80, h: 32 },
	{ n: 3, role: "button", name: "保存", x: 300, y: 100, w: 80, h: 32 },
	{ n: 4, role: "button", name: "保存", x: 400, y: 100, w: 80, h: 32 },
];

describe("Farsight browser goal parsing", () => {
	it("routes built-in, external and generic searches to deterministic browser URLs", () => {
		expect(parseBrowserGoal("打开内置浏览器搜索今天的新闻")).toEqual({
			kind: "builtin",
			query: "今天的新闻",
		});
		expect(parseBrowserGoal("打开外部浏览器搜索今天的天气")).toEqual({
			kind: "managed",
			query: "今天的天气",
		});
		expect(parseBrowserGoal("打开浏览器，搜索今天的热门新闻并总结要点")).toEqual({
			kind: "builtin",
			query: "今天的热门新闻",
		});
		expect(parseBrowserGoal("搜索今天的新闻")).toEqual({ kind: "builtin", query: "今天的新闻" });
	});

	it("keeps explicit URLs on the managed browser unless the built-in browser is named", () => {
		expect(parseBrowserGoal("打开网页 https://example.com 点击登录")).toEqual({
			kind: "managed",
			url: "https://example.com",
		});
		expect(parseBrowserGoal("在内置浏览器打开 https://example.com")).toEqual({
			kind: "builtin",
			url: "https://example.com",
		});
	});

	it("does not hijack project or code searches", () => {
		expect(parseBrowserGoal("搜索项目里的旧日志")).toBeNull();
		expect(parseBrowserGoal("总结当前项目最近的改动")).toBeNull();
	});

	it("routes explicit search engines to encoded URLs instead of desktop typing", () => {
		const google = buildSearchEngineUrl("google", "AI Agent 瘦身");
		expect(google).toBe(`https://www.google.com/search?q=${encodeURIComponent("AI Agent 瘦身")}`);
		expect(google).not.toContain("AI Agent 瘦身");
		const candidate = matchFastCandidate("在谷歌搜索AI Agent瘦身 2025", [], "zh");
		expect(candidate?.commands[0]).toMatchObject({
			verb: "builtin_open",
			target: buildSearchEngineUrl("google", "AI Agent瘦身 2025"),
		});
	});
});

describe("L0 control rules", () => {
	it("keeps unambiguous control primitives deterministic without elements", () => {
		expect(matchControlRule("停一下，中止 Agent", "zh", "drive")?.commands[0]?.verb).toBe("agent_stop");
		expect(matchControlRule("打开千里眼设置", "zh", "drive")?.commands[0]?.verb).toBe("ui_settings");
		expect(matchControlRule("打开活动面板", "zh", "drive")?.commands[0]?.verb).toBe("ui_activity");
		expect(matchControlRule("停止，改成重新整理当前会话", "zh", "drive")?.commands[0]).toMatchObject({
			verb: "agent_restart",
			text: "重新整理当前会话",
		});
		expect(matchControlRule("让 Agent 整理一下当前会话", "zh", "drive")?.commands[0]).toMatchObject({
			verb: "agent_send",
			text: "整理一下当前会话",
		});
	});

	it("keeps guide mode read-only and leaves mixed clauses to the model", () => {
		expect(matchControlRule("让 Agent 整理一下当前会话", "zh", "guide")).toBeNull();
		expect(matchControlRule("停止，改成重新整理当前会话", "zh", "guide")).toBeNull();
		// 控制原语 + 动作混合子句不再由正则拆分顺序执行，交给模型规划。
		expect(matchControlRule("停止，然后打开设置", "zh", "drive")).toBeNull();
	});
});

describe("L1 fast candidates", () => {
	it("maps built-in and external browser searches to browser candidates", () => {
		const builtin = matchFastCandidate("打开内置浏览器搜索今天的新闻", [], "zh", "drive");
		expect(builtin?.commands[0]).toMatchObject({
			verb: "builtin_open",
			target: buildBrowserSearchUrl("今天的新闻"),
		});
		const external = matchFastCandidate("打开外部浏览器搜索今天的天气", [], "zh", "drive");
		expect(external?.commands[0]).toMatchObject({
			verb: "browser_open",
			target: buildBrowserSearchUrl("今天的天气"),
		});
	});

	it("opens common external apps and leaves complex tasks to the model", () => {
		expect(matchFastCandidate("打开计算器", [], "zh", "drive")?.commands[0]).toMatchObject({
			verb: "open_os",
			target: "Calculator",
		});
		expect(matchFastCandidate("打开网页 https://example.com 点击登录", [], "zh", "drive")).toBeNull();
		expect(matchFastCandidate("搜索今天的热门新闻并总结要点", [], "zh", "drive")).toBeNull();
		expect(matchFastCandidate("打开内置浏览器，搜索今天的热门新闻并总结要点", [], "zh", "drive")).toBeNull();
		expect(matchFastCandidate("打开桌面 QQ，查看今天有哪些活跃群聊，并总结每个群聊里发了什么消息", [], "zh", "drive")).toBeNull();
	});

	it("only clicks an element when exactly one visible target matches", () => {
		expect(matchFastCandidate("发送消息", elements, "zh", "drive")?.commands).toMatchObject([
			{ verb: "el_click", elementId: 0 },
		]);
		expect(matchFastCandidate("打开设置", elements, "zh", "drive")?.commands).toMatchObject([
			{ verb: "el_click", elementId: 1 },
		]);
		// 同名元素不唯一时不猜，交给模型基于更多上下文判断。
		expect(matchFastCandidate("点击保存", elements, "zh", "drive")).toBeNull();
		expect(matchFastCandidate("发送消息", [], "zh", "drive")).toBeNull();
	});

	it("keeps whitelisted app closing but delegates arbitrary names and focused typing to the model", () => {
		expect(matchFastCandidate("关闭记事本", [], "zh", "drive")?.commands[0]).toMatchObject({
			verb: "close_os",
			target: "Notepad",
		});
		expect(matchFastCandidate("退出微信", [], "zh", "drive")?.commands[0]).toMatchObject({
			verb: "close_os",
			target: "微信",
		});
		// 不在白名单里的应用名与裸输入不再走快速路径。
		expect(matchFastCandidate("关闭记事本测试版", [], "zh", "drive")).toBeNull();
		expect(matchFastCandidate("输入 hello", elements, "zh", "drive")).toBeNull();
		// 多步子句交给模型。
		expect(matchFastCandidate("发送消息，然后打开设置", elements, "zh", "drive")).toBeNull();
	});

	it("is read-only in guide mode", () => {
		const single = matchFastCandidate("打开设置", elements, "zh", "guide");
		expect(single?.commands).toMatchObject([{ verb: "guide_point", elementId: 1 }]);
		expect(matchFastCandidate("搜索 Astravia", elements, "zh", "guide")).toBeNull();
		expect(matchFastCandidate("关闭记事本", [], "zh", "guide")).toBeNull();
	});
});

describe("fast candidate validation gate", () => {
	const map = new Map(elements.map((element) => [element.n, element]));

	it("accepts safe single-step commands targeting existing elements", () => {
		const click: FarsightCommand = { verb: "el_click", elementId: 0, raw: "press #0" };
		expect(isFastCandidateExecutable([click], elements)).toBe(true);
		const open: FarsightCommand = { verb: "open_os", target: "Calculator", raw: "open Calculator" };
		expect(isFastCandidateExecutable([open], elements)).toBe(true);
		expect(assessCommandRisk(click, map).risk).toBe("allow");
	});

	it("rejects unsafe verbs, missing targets and safety-gated (confirm) actions", () => {
		const missing: FarsightCommand = { verb: "el_click", elementId: 99, raw: "press #99" };
		expect(isFastCandidateExecutable([missing], elements)).toBe(false);
		const risky: FarsightCommand = { verb: "el_click", elementId: 2, raw: "press #2" };
		expect(assessCommandRisk(risky, map).risk).toBe("confirm");
		expect(isFastCandidateExecutable([risky], elements)).toBe(false);
		const forbidden: FarsightCommand = { verb: "agent_send", text: "整理", raw: "agent" };
		expect(isFastCandidateExecutable([forbidden], elements)).toBe(false);
		expect(isFastCandidateExecutable([], elements)).toBe(false);
	});
});
