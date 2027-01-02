import { describe, expect, it } from "vitest";
import { adviseFarsightDelegation } from "../src/delegation-policy";

describe("adviseFarsightDelegation", () => {
	it("keeps simple desktop commands on the local lane without subagent advice", () => {
		expect(adviseFarsightDelegation("点击发送")).toEqual({
			useSubagents: false,
			longRunning: false,
			reasons: [],
		});
		expect(adviseFarsightDelegation("打开设置页")).toEqual({
			useSubagents: false,
			longRunning: false,
			reasons: [],
		});
	});

	it("recommends subagents for parallel multi-target research and comparison", () => {
		const advice = adviseFarsightDelegation("帮我分别调研三个开源项目并对比它们的许可证");
		expect(advice.useSubagents).toBe(true);
		expect(advice.longRunning).toBe(true);
		expect(advice.reasons).toContain("parallel-research");
	});

	it("marks long running tasks for an extended host reply timeout without forcing subagents", () => {
		const advice = adviseFarsightDelegation("持续监控下载进度直到完成");
		expect(advice.useSubagents).toBe(false);
		expect(advice.longRunning).toBe(true);
		expect(advice.reasons).toContain("long-running");
	});

	it("does not advise subagents for a single-site browser search", () => {
		const advice = adviseFarsightDelegation("用浏览器搜索今天的新闻并总结");
		expect(advice.useSubagents).toBe(false);
		expect(advice.longRunning).toBe(false);
	});
});
