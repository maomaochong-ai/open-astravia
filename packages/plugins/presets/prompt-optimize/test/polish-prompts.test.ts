import { describe, expect, it } from "vitest";
import {
	buildConversationContext,
	buildPolishPrompt,
	cleanPolishResult,
	POLISH_SYSTEM_PROMPT,
	polishTemperature,
} from "../src/polish-prompts";
import {
	defaultSettings,
	parseSettings,
	presetInstruction,
	presetName,
	RESULT_COUNT_MAX,
	RESULT_COUNT_MIN,
	usablePresets,
} from "../src/settings";

const t = (key: string) => key;

describe("改写提示词", () => {
	it("系统提示词给出改写动作，而不是只要求保留原文", () => {
		// 回归：以前系统提示词只写「保留每一个细节、不要新增步骤」，直接优化时又没有任何
		// 附加要求，模型于是原样返回，用户看到的就是「输入框没变化」。
		expect(POLISH_SYSTEM_PROMPT).toContain("Make it clear and specific");
		expect(POLISH_SYSTEM_PROMPT).toContain("Write in the same language as the draft");
		expect(POLISH_SYSTEM_PROMPT).toContain("Reply with the rewritten message only");
	});

	it("没有指引时不留下空的 Additional requirements 标题", () => {
		const prompt = buildPolishPrompt("把日志说清楚", "");
		expect(prompt).not.toContain("Additional requirements");
		expect(prompt).not.toContain("Optimization direction");
		expect(prompt).toBe("<draft>\n把日志说清楚\n</draft>");
	});

	it("指引、对话摘录与草稿按固定顺序拼成一条消息", () => {
		const prompt = buildPolishPrompt("再改一次", "keep it short", "[user]\n第一轮\n\n[assistant]\n改好了");

		expect(prompt).toContain("<conversation>");
		expect(prompt).toContain("[assistant]\n改好了");
		expect(prompt).toContain("Additional requirements for the rewrite:\nkeep it short");
		// 草稿始终排在最后，模型不会把摘录误当成本轮要改的内容。
		expect(prompt.trimEnd().endsWith("</draft>")).toBe(true);
		expect(prompt.indexOf("<draft>")).toBeGreaterThan(prompt.indexOf("<conversation>"));
	});

	it("对话摘录从最新往回取，超长保留头尾", () => {
		const long = `${'头'.repeat(400)}${'尾'.repeat(400)}`;
		const excerpt = buildConversationContext(
			[
				{ role: "user", text: "很旧的一轮" },
				{ role: "assistant", text: long },
			],
			{ maxMessages: 6, maxChars: 320, maxCharsPerMessage: 300 },
		);

		expect(excerpt).toContain("[assistant]");
		// 单条超长时保留头尾，中间用省略号接起来。
		expect(excerpt).toContain("…");
		expect(excerpt).not.toContain("[user]");
		expect(buildConversationContext([])).toBeNull();
		expect(buildConversationContext([{ role: "system", text: "x" }])).toBeNull();
	});

	it("代码块与引号包装被剥掉，正文里的不动", () => {
		expect(cleanPolishResult("```\n改写结果\n```")).toBe("改写结果");
		expect(cleanPolishResult("「改写结果」")).toBe("改写结果");
		expect(cleanPolishResult('"改写结果"')).toBe("改写结果");
		expect(cleanPolishResult("保留 `code` 的改写")).toBe("保留 `code` 的改写");
	});

	it("多版本才放开温度", () => {
		expect(polishTemperature(1)).toBe(0.4);
		expect(polishTemperature(3)).toBe(0.9);
	});
});

describe("设置存档", () => {
	it("缺字段、坏 JSON 与非对象都退回默认值，不抛错", () => {
		const fallback = defaultSettings(t);
		expect(parseSettings(null, fallback)).toEqual(fallback);
		expect(parseSettings("not json", fallback)).toEqual(fallback);
		expect(parseSettings([], fallback)).toEqual(fallback);
	});

	it("认得 mode、guidance 与开关，未知 mode 退回 direct", () => {
		const fallback = defaultSettings(t);
		const parsed = parseSettings({ mode: "options", guidance: "用英文输出", useConversation: false }, fallback);

		expect(parsed.mode).toBe("options");
		expect(parsed.guidance).toBe("用英文输出");
		expect(parsed.useConversation).toBe(false);
		expect(parseSettings({ mode: "nonsense" }, fallback).mode).toBe("direct");
	});

	it("版本数被夹在 1..5，缺少或非法时回到 1", () => {
		const fallback = defaultSettings(t);
		expect(parseSettings({ resultCount: 0 }, fallback).resultCount).toBe(RESULT_COUNT_MIN);
		expect(parseSettings({ resultCount: 99 }, fallback).resultCount).toBe(RESULT_COUNT_MAX);
		expect(parseSettings({ resultCount: Number.NaN }, fallback).resultCount).toBe(RESULT_COUNT_MIN);
		expect(parseSettings({}, fallback).resultCount).toBe(1);
	});

	it("方向里名称或指引为空的半成品不进舞台", () => {
		const settings = parseSettings(
			{
				presets: [
					{ id: "a", name: "更具体", instruction: "补上目标" },
					{ id: "b", name: "", instruction: "没有名字" },
					{ id: "c", name: "没指引", instruction: "  " },
				],
			},
			defaultSettings(t),
		);

		expect(usablePresets(settings, t).map((preset) => preset.id)).toEqual(["a"]);
	});
});

describe("内置方向的文案不在存档里", () => {
	// 回归：以前把 t() 的结果写进存档，语言包没就绪时存进了 `preset.clear.name`，
	// 界面上长期显示占位符。现在存档只有 id，名称与指引在渲染/使用时现取。
	it("默认设置只存 id，名称与指引按当前语言现取", () => {
		const tt = (key: string) => `t:${key}`;
		const settings = defaultSettings(tt);

		expect(settings.presets).toEqual([
			{ id: "clear", name: "", instruction: "" },
			{ id: "specific", name: "", instruction: "" },
			{ id: "structured", name: "", instruction: "" },
		]);
		expect(presetName(settings.presets[0]!, tt)).toBe("t:preset.clear.name");
		expect(presetInstruction(settings.presets[0]!, tt)).toBe("t:preset.clear.instruction");
	});

	it("旧存档里的键名被清空，而不是当成用户文案", () => {
		const settings = parseSettings(
			{ presets: [{ id: "clear", name: "preset.clear.name", instruction: "preset.clear.instruction" }] },
			defaultSettings(),
		);

		expect(settings.presets[0]).toEqual({ id: "clear", name: "", instruction: "" });
		expect(presetName(settings.presets[0]!, (key) => `t:${key}`)).toBe("t:preset.clear.name");
	});

	it("用户自己改过的名称保持原样", () => {
		const settings = parseSettings(
			{ presets: [{ id: "clear", name: "更简洁点", instruction: "只留目标" }] },
			defaultSettings(),
		);

		expect(presetName(settings.presets[0]!, (key) => `t:${key}`)).toBe("更简洁点");
		expect(presetInstruction(settings.presets[0]!, (key) => `t:${key}`)).toBe("只留目标");
	});

	it("内置方向永远可用；新建但没写文案的方向不可用", () => {
		const tt = (key: string) => `t:${key}`;
		const settings = parseSettings(
			{
				presets: [
					{ id: "clear", name: "", instruction: "" },
					{ id: "preset-new", name: "", instruction: "" },
				],
			},
			defaultSettings(),
		);

		expect(usablePresets(settings, tt).map((preset) => preset.id)).toEqual(["clear"]);
	});
});
