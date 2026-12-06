import { describe, expect, it } from "vitest";
import { formatSettingsTabPaint, summarizeLongTasks } from "./settings-tab-perf";

describe("summarizeLongTasks", () => {
	it("只统计超过 50ms 的任务，正常帧不计入", () => {
		expect(summarizeLongTasks([16, 49.9, 50, 180])).toEqual({ totalMs: 230, count: 2 });
	});

	it("没有长任务时归零", () => {
		expect(summarizeLongTasks([])).toEqual({ totalMs: 0, count: 0 });
	});
});

describe("formatSettingsTabPaint", () => {
	it("带点击时刻时打出三段耗时", () => {
		const line = formatSettingsTabPaint({
			tab: "appearance",
			clickToCommitMs: 123.44,
			commitToPaintMs: 16.7,
			clickToPaintMs: 140.14,
			longTaskMs: 180,
			longTaskCount: 1,
		});
		expect(line).toBe(
			"[PERF-settings-tab] tab=appearance clickToCommit=123.4 commitToPaint=16.7 clickToPaint=140.1 longTask=180ms/1",
		);
	});

	it("没有点击时刻时省掉点击相关的两段，仍然打出绘制与长任务", () => {
		const line = formatSettingsTabPaint({
			tab: "general",
			commitToPaintMs: 8.2,
			longTaskMs: 0,
			longTaskCount: 0,
		});
		expect(line).toBe("[PERF-settings-tab] tab=general commitToPaint=8.2 longTask=0ms/0");
	});

	it("帧被节流时标记为 throttled，不把秒级空档当成绘制耗时", () => {
		const line = formatSettingsTabPaint({
			tab: "context",
			commitToPaintMs: 2063039.6,
			clickToPaintMs: 2063100,
			throttled: true,
			longTaskMs: 2952,
			longTaskCount: 9,
		});
		expect(line).toBe(
			"[PERF-settings-tab] tab=context commitToPaint=throttled clickToPaint=throttled longTask=2952ms/9",
		);
	});
});
