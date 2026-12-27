import { describe, expect, it, vi } from "vitest";
import {
	buildRemakeAdaptationPrompt,
	parseRemakeAdaptationResponse,
	RemakeAdaptationError,
	RemakeAdaptationService,
} from "../src/remake/adaptation";

const MODEL_RESPONSE = "{\n  \"adaptedTitle\": \"雨夜重逢\",\n  \"logline\": \"旧友在雨夜重逢。\",\n  \"aspectRatio\": \"9:16\",\n  \"characters\": [\n    { \"id\": \"lin\", \"name\": \"林夏\", \"role\": \"女主\", \"visualPrompt\": \"短发风衣\" }\n  ],\n  \"scenes\": [\n    { \"id\": \"street\", \"name\": \"街口\", \"description\": \"雨夜\", \"visualPrompt\": \"霓虹街道\" }\n  ],\n  \"shots\": [\n    {\n      \"takeId\": \"t1\",\n      \"title\": \"重逢\",\n      \"sceneId\": \"street\",\n      \"characterIds\": [\"lin\"],\n      \"durationSec\": 5,\n      \"camera\": \"中景\",\n      \"visualPrompt\": \"雨中对视\",\n      \"motionPrompt\": \"撑伞走近\",\n      \"lines\": [{ \"speakerName\": \"林夏\", \"text\": \"好久不见\", \"startSec\": 0.5, \"endSec\": 1.8 }]\n    }\n  ]\n}\n";

describe("remake adaptation", () => {
	it("builds an adaptation prompt containing source material, breakdown and constraints", () => {
		const { systemPrompt, prompt } = buildRemakeAdaptationPrompt({
			sourceText: "旧友在雨夜重逢",
			title: "雨夜",
			aspectRatio: "9:16",
			targetDurationSec: 60,
			allowedDurations: [5, 8],
			breakdown: {
				videoPath: "ref.mp4",
				durationSec: 12.5,
				width: 1080,
				height: 1920,
				sceneThreshold: 0.3,
				shots: [
					{ index: 1, startSec: 0, endSec: 1.5, durationSec: 1.5 },
					{ index: 2, startSec: 1.5, endSec: 12.5, durationSec: 11 },
				],
			},
		});
		expect(systemPrompt).toContain("Return exactly one JSON object");
		expect(prompt).toContain("旧友在雨夜重逢");
		expect(prompt).toContain("Detected shots: 1:0-1.5s, 2:1.5-12.5s");
		expect(prompt).toContain("Allowed shot/take durations: 5, 8s");
	});

	it("weaves a lead cast into the prompt when swap_actor supplies one", () => {
		const { prompt } = buildRemakeAdaptationPrompt({
			sourceText: "旧友在雨夜重逢",
			leadCast: { name: "林夏", description: "短发风衣女侦探" },
		});
		expect(prompt).toContain("Lead cast");
		expect(prompt).toContain("Name: 林夏");
		expect(prompt).toContain("Description: 短发风衣女侦探");
	});

	it("leaves the prompt unchanged when no lead cast is supplied", () => {
		const withCast = buildRemakeAdaptationPrompt({
			sourceText: "旧友在雨夜重逢",
			leadCast: { name: "林夏" },
		}).prompt;
		const withoutCast = buildRemakeAdaptationPrompt({ sourceText: "旧友在雨夜重逢" }).prompt;
		const emptyCast = buildRemakeAdaptationPrompt({
			sourceText: "旧友在雨夜重逢",
			leadCast: {},
		}).prompt;
		expect(withoutCast).not.toContain("Lead cast");
		expect(emptyCast).not.toContain("Lead cast");
		expect(withCast).toContain("Lead cast");
	});

	it("parses fenced JSON and normalizes the plan", () => {
		const plan = parseRemakeAdaptationResponse(MODEL_RESPONSE);
		expect(plan).toMatchObject({
			adaptedTitle: "雨夜重逢",
			aspectRatio: "9:16",
			characters: [expect.objectContaining({ id: "lin", name: "林夏" })],
			scenes: [expect.objectContaining({ id: "street" })],
			shots: [
				expect.objectContaining({
					takeId: "t1",
					title: "重逢",
					sceneId: "street",
					characterIds: ["lin"],
					durationSec: 5,
					lines: [expect.objectContaining({ speakerName: "林夏", text: "好久不见" })],
				}),
			],
		});

		expect(() => parseRemakeAdaptationResponse("not json")).toThrow(RemakeAdaptationError);
		expect(() => parseRemakeAdaptationResponse('{"shots": []}')).toThrow("at least one shot");
	});

	it("calls the host AI, validates the plan and returns usage", async () => {
		const complete = vi.fn().mockResolvedValue({
			modelKey: "model-a",
			text: MODEL_RESPONSE,
			stopReason: "stop",
			usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
		});
		const service = new RemakeAdaptationService({ complete });
		const result = await service.adapt({
			sourceText: "旧友在雨夜重逢",
			allowedDurations: [5],
			modelKey: "model-a",
		});
		expect(complete).toHaveBeenCalledWith(
			expect.objectContaining({ modelKey: "model-a", systemPrompt: expect.any(String) }),
		);
		expect(result.validation.ok).toBe(true);
		expect(result.modelKey).toBe("model-a");
		expect(result.usage?.totalTokens).toBe(30);
	});

	it("routes an abortable request through host streaming so stop actually cancels it", async () => {
		const complete = vi.fn();
		const stream = vi.fn().mockRejectedValue(new DOMException("aborted", "AbortError"));
		const service = new RemakeAdaptationService({ complete, stream });
		const controller = new AbortController();
		controller.abort();
		await expect(
			service.adapt({ sourceText: "旧友在雨夜重逢", signal: controller.signal }),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(stream).toHaveBeenCalledWith(
			expect.objectContaining({ prompt: expect.any(String) }),
			expect.objectContaining({ signal: controller.signal }),
		);
		expect(complete).not.toHaveBeenCalled();
	});
});
