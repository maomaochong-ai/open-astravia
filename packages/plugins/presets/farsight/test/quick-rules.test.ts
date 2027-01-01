import { describe, expect, it } from "vitest";
import { buildBrowserSearchUrl, buildSearchEngineUrl, parseBrowserGoal } from "../src/browser-session";
import { matchQuickRule } from "../src/quick-rules";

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
		expect(parseBrowserGoal("在谷歌搜索AI Agent瘦身 2025")).toEqual({
			kind: "builtin",
			query: "AI Agent瘦身 2025",
			engine: "google",
		});
		expect(parseBrowserGoal("用Chrome在谷歌搜索AI新闻")).toEqual({
			kind: "managed",
			query: "AI新闻",
			engine: "google",
		});
		expect(parseBrowserGoal("百度一下今日天气")).toEqual({
			kind: "builtin",
			query: "今日天气",
			engine: "baidu",
		});
		expect(parseBrowserGoal("打开谷歌搜索一下 AI 新闻")).toEqual({
			kind: "builtin",
			query: "AI 新闻",
			engine: "google",
		});
		expect(parseBrowserGoal("打开谷歌浏览器")).toEqual({
			kind: "managed",
			url: "https://www.bing.com",
		});
		const google = buildSearchEngineUrl("google", "AI Agent 瘦身");
		expect(google).toBe(`https://www.google.com/search?q=${encodeURIComponent("AI Agent 瘦身")}`);
		expect(google).not.toContain("AI Agent 瘦身");
		const quick = matchQuickRule("在谷歌搜索AI Agent瘦身 2025", [], "zh");
		expect(quick?.commands[0]).toMatchObject({
			verb: "builtin_open",
			target: buildSearchEngineUrl("google", "AI Agent瘦身 2025"),
		});
	});
});

describe("Farsight quick rules for internal apps and browsers", () => {
	it("maps built-in and external browser searches to browser_open commands", () => {
		const builtin = matchQuickRule("打开内置浏览器搜索今天的新闻", [], "zh");
		expect(builtin?.commands[0]).toMatchObject({
			verb: "builtin_open",
			target: buildBrowserSearchUrl("今天的新闻"),
		});
		const external = matchQuickRule("打开外部浏览器搜索今天的天气", [], "zh");
		expect(external?.commands[0]).toMatchObject({
			verb: "browser_open",
			target: buildBrowserSearchUrl("今天的天气"),
		});
	});

	it("maps settings and activity panel phrases to direct host UI commands", () => {
		expect(matchQuickRule("打开千里眼设置", [], "zh")?.commands[0]?.verb).toBe("ui_settings");
		expect(matchQuickRule("打开活动面板", [], "zh")?.commands[0]?.verb).toBe("ui_activity");
	});

	it("opens common external apps and leaves complex page tasks to the planner", () => {
		expect(matchQuickRule("打开计算器", [], "zh")?.commands[0]).toMatchObject({
			verb: "open_os",
			target: "Calculator",
		});
		expect(matchQuickRule("打开网页 https://example.com 点击登录", [], "zh")).toBeNull();
		expect(matchQuickRule("搜索今天的热门新闻并总结要点", [], "zh")).toBeNull();
	});
	it("leaves model-driven browser summary tasks to the planner", () => {
		expect(matchQuickRule("打开内置浏览器，搜索今天的热门新闻并总结要点", [], "zh")).toBeNull();
		expect(matchQuickRule("打开桌面 QQ，查看今天有哪些活跃群聊，并总结每个群聊里发了什么消息", [], "zh")).toBeNull();
	});

	it("treats stop-with-agent phrases as a plain agent stop command", () => {
		expect(matchQuickRule("停一下，中止 Agent", [], "zh")?.commands[0]?.verb).toBe("agent_stop");
	});

	it("closes known and named apps without guessing title-bar coordinates", () => {
		expect(matchQuickRule("关闭记事本", [], "zh")?.commands[0]).toMatchObject({
			verb: "close_os",
			target: "Notepad",
		});
		expect(matchQuickRule("退出微信", [], "zh")?.commands[0]).toMatchObject({
			verb: "close_os",
			target: "微信",
		});
		expect(matchQuickRule("close notepad", [], "zh")?.commands[0]).toMatchObject({
			verb: "close_os",
			target: "Notepad",
		});
		// 仅指引模式永远不产生关闭/点击等副作用指令。
		expect(matchQuickRule("关闭记事本", [], "zh", "guide")).toBeNull();
	});
});
