// 上下文构成只估算发给模型的内容：图片按固定成本、不透明字段不计入。
import { describe, expect, it } from "vitest";
import {
	buildContextCompositionReport,
	HeuristicTokenEstimator,
	messageSection,
} from "../../src/context-composition/index.js";

const model = { provider: "test", modelId: "test-model", contextWindow: 100_000 } as const;

describe("message sections estimate only model-visible content", () => {
	it("counts an image at a fixed cost instead of its base64 length", async () => {
		const heavy = "A".repeat(400_000);
		const report = await buildContextCompositionReport(
			{
				callId: "call-1",
				snapshotId: "snapshot-1",
				createdAt: 1,
				model,
				sections: [
					messageSection({
						id: "message:0",
						kind: "user_input",
						source: { owner: "user", id: "current-input" },
						message: {
							role: "user",
							content: [
								{ type: "text", text: "look at this" },
								{ type: "image", data: heavy, mimeType: "image/png" },
							],
						} as never,
					}),
				],
			},
			new HeuristicTokenEstimator(),
		);

		const section = report.sections[0];
		expect(section?.characters).toBe("look at this".length);
		expect(section?.estimatedTokens).toBe(1200 + Math.ceil("look at this".length / 4));
	});

	it("ignores usage, details and timestamps that never reach the model", async () => {
		const report = await buildContextCompositionReport(
			{
				callId: "call-1",
				snapshotId: "snapshot-1",
				createdAt: 1,
				model,
				sections: [
					messageSection({
						id: "message:1",
						kind: "history",
						source: { owner: "unknown", id: "history:1" },
						message: {
							role: "assistant",
							content: [{ type: "text", text: "done" }],
							usage: { input: 999_999, output: 999_999 },
							timestamp: 1,
						} as never,
					}),
				],
			},
			new HeuristicTokenEstimator(),
		);

		expect(report.sections[0]?.estimatedTokens).toBe(Math.ceil("done".length / 4));
	});
});
