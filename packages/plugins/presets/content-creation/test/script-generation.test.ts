import { describe, expect, it } from "vitest";
import {
	buildScriptGenerationPrompt,
	parseScriptGenerationResponse,
	resolveScriptSourceText,
} from "../src/node/script-generation";

describe("script generation helpers", () => {
	it("builds a JSON storyboard prompt with optional language", () => {
		const prompt = buildScriptGenerationPrompt("雨夜重逢", { language: "Chinese" });
		expect(prompt.systemPrompt).toContain("Return exactly one JSON object");
		expect(prompt.systemPrompt).toContain("shots");
		expect(prompt.systemPrompt).toContain("Write titles, scene and dialogue in Chinese.");
		expect(prompt.prompt).toContain("雨夜重逢");
	});

	it("parses fenced JSON shots and keeps upstream optional fields", () => {
		const response = [
			"```json",
			JSON.stringify({
				script: "完整分镜脚本正文",
				shots: [
					{
						title: "重逢",
						scene: "雨夜街口",
						camera: "中景",
						lighting: "霓虹",
						characters: ["林夏", "周野"],
						visualPrompt: "两人对望",
						motionPrompt: "撑伞走近",
						dialogue: "好久不见",
						sfxPrompt: "雨声",
						durationSec: 99,
						handoff: "reverse",
						lines: [{ speakerName: "林夏", text: "好久不见", startSec: 0.2, endSec: 1.8 }],
					},
					{ scene: "暗巷", visualPrompt: "警灯闪烁" },
				],
			}),
			"```",
		].join("\n");
		const parsed = parseScriptGenerationResponse(response, "fallback");
		expect(parsed.outputText).toBe("完整分镜脚本正文");
		expect(parsed.scriptShots).toHaveLength(2);
		expect(parsed.scriptShots[0]).toMatchObject({
			index: 1,
			title: "重逢",
			scene: "雨夜街口",
			lighting: "霓虹",
			characters: ["林夏", "周野"],
			motionPrompt: "撑伞走近",
			sfxPrompt: "雨声",
			durationSec: 15,
			handoff: "reverse",
			lines: [{ speakerName: "林夏", text: "好久不见", startSec: 0.2, endSec: 1.8 }],
		});
		expect(parsed.scriptShots[1]).toMatchObject({
			index: 2,
			title: "Shot 2",
			scene: "暗巷",
			visualPrompt: "警灯闪烁",
			durationSec: 5,
		});
	});

	it("throws on invalid JSON or empty shots", () => {
		expect(() => parseScriptGenerationResponse("not json", "fallback")).toThrow(/invalid JSON/);
		expect(() => parseScriptGenerationResponse('{"script":"x","shots":[]}', "fallback")).toThrow(
			/no shots/,
		);
	});

	it("resolves script source text with upstream priority prompt → outputText → shots", () => {
		expect(resolveScriptSourceText({ prompt: " prompt ", outputText: "output" })).toBe("prompt");
		expect(resolveScriptSourceText({ prompt: "", outputText: " output " })).toBe("output");
		expect(
			resolveScriptSourceText({
				prompt: "",
				outputText: "",
				scriptShots: [
					{ id: "s1", index: 1, title: "镜头 1", scene: "街口", visualPrompt: "两人", dialogue: "台词", durationSec: 5 },
				],
			}),
		).toBe("镜头 1: 两人 台词");
		expect(resolveScriptSourceText({})).toBe("");
	});
});
