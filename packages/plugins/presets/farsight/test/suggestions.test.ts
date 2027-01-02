import { describe, expect, it, vi } from "vitest";
import en from "../locales/en.json";
import zh from "../locales/zh.json";
import {
	buildSuggestionPrompt,
	FARSIGHT_SUGGESTION_CATALOG,
	FARSIGHT_SUGGESTIONS,
	filterSuggestionsForMode,
	generateSuggestionsWithAi,
	groupSuggestionsByCategory,
	parseGeneratedSuggestions,
	pickSuggestionDeck,
	readCachedSuggestionDeck,
	suggestionContextKey,
	suggestionGridLayout,
	suggestionLabel,
	writeCachedSuggestionDeck,
} from "../src/suggestions";

describe("farsight suggestion cards", () => {
	it("keeps ids unique and maps every card to translated text", () => {
		const ids = FARSIGHT_SUGGESTION_CATALOG.map((suggestion) => suggestion.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const suggestion of FARSIGHT_SUGGESTION_CATALOG) {
			expect((zh as Record<string, string>)[suggestion.labelKey]?.trim()).toBeTruthy();
			expect((en as Record<string, string>)[suggestion.labelKey]?.trim()).toBeTruthy();
		}
	});

	it("covers coding, external apps, both browsers, guide and dry-run scenarios", () => {
		const text = FARSIGHT_SUGGESTION_CATALOG.map((s) => (zh as Record<string, string>)[s.labelKey] ?? "").join("\n");
		expect(text).toContain("让 Agent");
		expect(text).toContain("打开计算器");
		expect(text).toContain("内置浏览器");
		expect(text).toContain("外部浏览器");
		expect(text).toContain("指引");
		expect(text).toContain("预演");
		expect(text).not.toContain("QQ");
		expect(text).not.toContain("爱奇艺");
		expect(FARSIGHT_SUGGESTIONS).toHaveLength(6);
		expect(zh["capsule.suggestion.agentCodeFix"]).toContain("测试");
		expect(en["capsule.suggestion.builtinBrowserNews"]).toContain("summarize");
	});

	it("groups cards by category and caches a deck per mode/target/locale", () => {
		const groups = groupSuggestionsByCategory(FARSIGHT_SUGGESTIONS);
		expect(groups.map((group) => group.category)).toEqual(["agent", "apps", "browser"]);
		expect(groups.flatMap((group) => group.items)).toHaveLength(FARSIGHT_SUGGESTIONS.length);

		const storage = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => void storage.set(key, value),
			removeItem: (key: string) => void storage.delete(key),
		});
		const key = suggestionContextKey("drive", "own-window", "zh-CN");
		writeCachedSuggestionDeck(key, FARSIGHT_SUGGESTIONS);
		expect(readCachedSuggestionDeck(key)?.map((item) => item.id)).toEqual(
			FARSIGHT_SUGGESTIONS.map((item) => item.id),
		);
		expect(readCachedSuggestionDeck(suggestionContextKey("guide", "own-window", "zh-CN"))).toBeNull();
		vi.unstubAllGlobals();
	});

	it("distributes suggestion cards evenly and lets the last odd card fill the row", () => {
		expect(suggestionGridLayout(2)).toEqual({ columns: 2, fullRow: new Set() });
		expect(suggestionGridLayout(3)).toEqual({ columns: 3, fullRow: new Set() });
		expect(suggestionGridLayout(6)).toEqual({ columns: 2, fullRow: new Set() });
		const seven = suggestionGridLayout(7);
		expect(seven.columns).toBe(2);
		expect(seven.fullRow.has(6)).toBe(true);
		expect(seven.fullRow.size).toBe(1);
	});

	it("draws a fresh suggestion deck from the broader catalog and avoids the current batch", () => {
		const first = pickSuggestionDeck(FARSIGHT_SUGGESTION_CATALOG, () => 0, [], 6);
		expect(first).toHaveLength(6);
		expect(new Set(first.map((item) => item.id)).size).toBe(6);
		const second = pickSuggestionDeck(
			FARSIGHT_SUGGESTION_CATALOG,
			() => 0,
			first.map((item) => item.id),
			6,
		);
		expect(second).toHaveLength(6);
		expect(second.some((item) => first.some((prev) => prev.id === item.id))).toBe(false);
	});

	it("builds a product-aware suggestion prompt with mode, context and avoid list", () => {
		const { systemPrompt, prompt } = buildSuggestionPrompt(
			{
				locale: "zh-CN",
				mode: "dry-run",
				controlTarget: "frontmost",
				activeGoal: "修复登录页",
				recentGoals: ["打开计算器", "搜索 AI 新闻"],
				recentConversation: ["user: 帮我看下当前页面"],
				lastTranscript: "打开设置",
				workspaceName: "open-astravia",
			},
			{ current: ["打开记事本"], seen: ["打开终端"], count: 6 },
		);
		expect(systemPrompt).toContain("千里眼");
		expect(prompt).toContain("简体中文");
		expect(prompt).toContain("当前模式：dry-run");
		expect(prompt).toContain("操控目标：frontmost");
		expect(prompt).toContain("工作区：open-astravia");
		expect(prompt).toContain("修复登录页");
		expect(prompt).toContain("打开计算器");
		expect(prompt).toContain("当前展示：打开记事本");
		expect(prompt).toContain("打开终端");
		expect(prompt).toContain("JSON 字符串数组");
	});

	it("parses JSON or line-delimited model suggestions and filters explanations and duplicates", () => {
		const fromJson = parseGeneratedSuggestions(
			'```json\n["打开终端","用内置浏览器搜索今天 AI 新闻", "打开终端", "以下是一些建议：", {"text":"让 Agent 审查当前项目改动"}]\n```',
			["用内置浏览器搜索今天 AI 新闻"],
		);
		expect(fromJson.map((item) => item.label)).toEqual(["打开终端", "让 Agent 审查当前项目改动"]);
		expect(fromJson.every((item) => item.id.startsWith("ai-") && item.labelKey === "")).toBe(true);
		expect(fromJson[0]?.icon).toContain("terminal");
		expect(fromJson[1]?.icon).toContain("code");

		const fromLines = parseGeneratedSuggestions(
			"1. 打开计算器\n- 看看当前屏幕告诉我下一步点哪里\n建议你试试这些\n2) 打开计算器",
		);
		expect(fromLines.map((item) => item.label)).toEqual([
			"打开计算器",
			"看看当前屏幕告诉我下一步点哪里",
		]);
	});

	it("filters suggestions by current mode so guide mode never suggests mutating actions", () => {
		const guide = filterSuggestionsForMode(FARSIGHT_SUGGESTION_CATALOG, "guide", (key) => zh[key] ?? key);
		expect(guide.length).toBeGreaterThan(0);
		expect(guide.every((item) => item.modes?.includes("guide") || !item.modes)).toBe(true);
		expect(guide.some((item) => item.id === "open-calculator")).toBe(false);
		const dryRun = pickSuggestionDeck(FARSIGHT_SUGGESTION_CATALOG, () => 0.1, [], 20, "dry-run");
		expect(dryRun.some((item) => item.id === "dry-run-preview")).toBe(true);
		expect(dryRun.some((item) => item.id === "open-calculator")).toBe(true);
		expect(dryRun.some((item) => item.id === "guide-current-page")).toBe(false);
	});

	it("asks the model for mode-appropriate suggestions and filters action cards in guide mode", async () => {
		const { prompt } = buildSuggestionPrompt({ locale: "zh-CN", mode: "guide" });
		expect(prompt).toContain("仅指引模式");
		expect(prompt).not.toContain("覆盖不同能力场景");
		const complete = vi.fn(async () => ({
			modelKey: "test",
			text: '["看看当前屏幕告诉我下一步点哪里","打开计算器","只指引不点击：解释下一步怎么操作","截个图"]',
			stopReason: "stop",
			usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
		}));
		const suggestions = await generateSuggestionsWithAi(
			{ complete } as never,
			{ locale: "zh-CN", mode: "guide" },
			{ count: 6 },
		);
		expect(suggestions?.map((item) => item.label)).toEqual([
			"看看当前屏幕告诉我下一步点哪里",
			"只指引不点击：解释下一步怎么操作",
			"截个图",
		]);
	});

	it("uses the model for fresh suggestions and falls back to null on empty or failed output", async () => {
		const complete = vi.fn(async () => ({
			modelKey: "test",
			text: '["让 Agent 修复当前项目测试","用外部浏览器查今天科技新闻","看看当前屏幕教我下一步操作"]',
			stopReason: "stop",
			usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
		}));
		const suggestions = await generateSuggestionsWithAi(
			{ complete } as never,
			{ locale: "zh-CN", mode: "drive", recentGoals: ["打开计算器"] },
			{ current: ["打开记事本"], seen: ["打开终端"], count: 6 },
		);
		expect(suggestions).toHaveLength(3);
		expect(suggestions?.map((item) => suggestionLabel(item, (key) => key))).toEqual([
			"让 Agent 修复当前项目测试",
			"用外部浏览器查今天科技新闻",
			"看看当前屏幕教我下一步操作",
		]);
		const prompt = (complete.mock.calls[0] as unknown as [{ prompt: string }])[0].prompt;
		expect(prompt).toContain("打开计算器");
		expect(prompt).toContain("打开记事本");

		await expect(
			generateSuggestionsWithAi(
				{ complete: vi.fn(async () => ({ text: "解释：这里是一些建议" })) } as never,
				{ locale: "zh-CN" },
			),
		).resolves.toBeNull();
		await expect(
			generateSuggestionsWithAi(
				{ complete: vi.fn(async () => { throw new Error("offline"); }) } as never,
				{ locale: "zh-CN" },
			),
		).resolves.toBeNull();
	});
});
