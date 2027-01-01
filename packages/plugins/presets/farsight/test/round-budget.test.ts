import { describe, expect, it } from "vitest";
import { allowsDragGoal, classifyFollowUp, deriveMarkdownFileName, wantsMarkdownOutput } from "../src/companion";
import { estimateRoundBudget, progressScore } from "../src/round-budget";

describe("adaptive round budget", () => {
	it("scales from simple UI actions to cross-screen reading and summarization", () => {
		const simple = estimateRoundBudget("打开设置", "drive");
		const complex = estimateRoundBudget("打开桌面应用，查看全部列表并逐个滚动总结成 markdown", "drive", {
			hasBrowser: false,
		});
		expect(simple.initial).toBeLessThan(complex.initial);
		expect(complex.initial).toBeGreaterThanOrEqual(12);
		expect(complex.hardCap).toBeGreaterThan(complex.initial);
		expect(complex.hardCap).toBeLessThanOrEqual(24);
	});

	it("does not hardcode app names", () => {
		const a = estimateRoundBudget("打开任意应用查看内容并总结", "drive");
		const b = estimateRoundBudget("打开另一个应用查看内容并总结", "drive");
		expect(a.initial).toBe(b.initial);
	});

	it("uses a tiny budget for guide mode and a higher cap for browser tasks", () => {
		expect(estimateRoundBudget("告诉我下一步点哪里", "guide").initial).toBeLessThanOrEqual(2);
		const browser = estimateRoundBudget("查看今天的热门新闻并总结要点", "drive", { hasBrowser: true });
		const desktop = estimateRoundBudget("查看今天的热门新闻并总结要点", "drive", { hasBrowser: false });
		expect(browser.initial).toBeGreaterThan(desktop.initial);
	});

	it("counts only new observations or distinct actions as progress", () => {
		const base = { observationLog: ["screen: a"], steps: [{ text: "press ALT+TAB" }] };
		expect(progressScore(base)).toBe(2);
		expect(progressScore({ ...base, steps: [...base.steps, { text: "press ALT+TAB" }] })).toBe(2);
		expect(progressScore({ ...base, observationLog: [...base.observationLog, "screen: b"] })).toBe(3);
	});
});

describe("follow-up and markdown helpers", () => {
	it("classifies text-only follow-ups, UI follow-ups and new tasks", () => {
		expect(classifyFollowUp("把刚才的总结再详细一点", "done")).toBe("text");
		expect(classifyFollowUp("把结果整理成 Markdown", "done")).toBe("text");
		expect(classifyFollowUp("继续查看第二个群聊", "done")).toBe("ui");
		expect(classifyFollowUp("继续", "partial")).toBe("ui");
		expect(classifyFollowUp("打开浏览器搜索天气", "done")).toBe("none");
	});

	it("derives markdown filename from explicit name or the model's final heading", () => {
		expect(wantsMarkdownOutput("总结成推荐影片md")).toBe(true);
		expect(wantsMarkdownOutput("帮我看看这个应用")).toBe(false);
		expect(deriveMarkdownFileName("写成 notes.md", "# 标题")).toBe("notes.md");
		expect(deriveMarkdownFileName("总结成推荐影片md", "# 今日热播剧推荐：家庭与悬疑")).toBe("今日热播剧推荐：家庭与悬疑.md");
		expect(deriveMarkdownFileName("整理一下", "普通段落\n第二行")).toBe("普通段落.md");
	});
});
