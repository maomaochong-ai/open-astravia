import { describe, expect, it } from "vitest";
import { sanitizeVoiceTranscript } from "../src/transcript-clean";

describe("sanitizeVoiceTranscript", () => {
	it("removes fillers, zero-width characters and ASR hallucinations", () => {
		expect(sanitizeVoiceTranscript("\u200b嗯，打开 设置。谢谢观看")).toBe("打开设置");
		expect(sanitizeVoiceTranscript("呃... 打开 千里眼设置")).toBe("打开千里眼设置");
		expect(sanitizeVoiceTranscript("谢谢观看")).toBe("");
		expect(sanitizeVoiceTranscript("...")).toBe("");
	});

	it("collapses spaces between Chinese words and fixes common homophones", () => {
		expect(sanitizeVoiceTranscript("在 古歌 搜索 AI 新闻")).toBe("在谷歌搜索 AI 新闻");
		expect(sanitizeVoiceTranscript("打开 摆渡")).toBe("打开百度");
	});

	it("keeps emergency stop command intact", () => {
		expect(sanitizeVoiceTranscript("停")).toBe("停");
		expect(sanitizeVoiceTranscript("嗯，停")).toBe("停");
	});
});
