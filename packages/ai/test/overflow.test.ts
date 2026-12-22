import { describe, expect, it } from "vitest";
import type { AssistantMessage, Usage } from "../src/types.js";
import { isContextOverflow } from "../src/utils/overflow.js";

function usage(overrides: Partial<Usage> = {}): Usage {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		...overrides,
	};
}

function message(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: "chat",
		provider: "openai",
		model: "gpt-4o",
		usage: usage(),
		stopReason: "stop",
		timestamp: 0,
		...overrides,
	};
}

describe("isContextOverflow", () => {
	it("does not flag a successful reply whose prompt count is only slightly above the configured window", () => {
		// tokenizer 计数与元数据窗口在窗口附近会有小幅偏差；正常的成功回复
		// input + cacheRead 略超配置窗口（5% 内）不应被判成静默溢出。
		const window = 128_000;
		const result = message({
			usage: usage({ input: 2_000, cacheRead: 130_000 }), // 132000 = 128000 * 1.03125
		});
		expect(isContextOverflow(result, window)).toBe(false);
	});

	it("still flags silent overflow when the prompt count clearly exceeds the window", () => {
		const window = 128_000;
		const result = message({
			usage: usage({ input: 10_000, cacheRead: 130_000 }), // 140000 = 128000 * 1.09375
		});
		expect(isContextOverflow(result, window)).toBe(true);
	});

	it("flags error-based overflow regardless of usage", () => {
		const result = message({
			stopReason: "error",
			errorMessage: "prompt is too long: 213462 tokens > 200000 maximum",
		});
		expect(isContextOverflow(result, 200_000)).toBe(true);
	});

	it("does not flag a normal successful reply within the window", () => {
		const result = message({ usage: usage({ input: 1_000, cacheRead: 50_000 }) });
		expect(isContextOverflow(result, 128_000)).toBe(false);
	});
});
