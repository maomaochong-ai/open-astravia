import { describe, expect, it } from "vitest";
import { buildRecoveryPrompt, canAutoRecover, classifyStepFailure } from "../src/recovery";

describe("classifyStepFailure", () => {
	it("separates permission, stale, no-target, timeout and service failures", () => {
		expect(classifyStepFailure("frontmost 目标需要 accessibility 权限（当前未授权）")).toBe("permission");
		expect(classifyStepFailure("snapshot revision is stale")).toBe("stale");
		expect(classifyStepFailure("无目标")).toBe("no-target");
		expect(classifyStepFailure("Request timed out")).toBe("timeout");
		expect(classifyStepFailure("service unreachable ECONNREFUSED")).toBe("service");
		expect(classifyStepFailure("something odd happened")).toBe("unknown");
	});

	it("auto-recovers only failures that a refreshed snapshot can heal", () => {
		expect(canAutoRecover("stale")).toBe(true);
		expect(canAutoRecover("no-target")).toBe(true);
		expect(canAutoRecover("permission")).toBe(false);
		expect(canAutoRecover("timeout")).toBe(false);
		expect(canAutoRecover("service")).toBe(false);
	});
});

describe("buildRecoveryPrompt", () => {
	it("includes goal, failed step, reason and language", () => {
		const zh = buildRecoveryPrompt({ goal: "打开设置", stepText: "点击 #3", note: "无目标", locale: "zh-CN" });
		expect(zh).toContain("打开设置");
		expect(zh).toContain("点击 #3");
		expect(zh).toContain("无目标");
		expect(zh).toContain("修复");
		const en = buildRecoveryPrompt({ goal: "Open settings", stepText: "Click #3", note: "no target", locale: "en" });
		expect(en).toContain("Open settings");
		expect(en).toContain("Click #3");
		expect(en).toContain("no target");
		expect(buildRecoveryPrompt({ goal: "g", stepText: "s", note: "  ", locale: "en" })).toContain("unknown reason");
	});
});
