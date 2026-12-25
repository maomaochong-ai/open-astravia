import { describe, expect, it } from "vitest";
import { applyContentProjectCommands } from "../src/project/commands";
import { hydrateContentProject } from "../src/project/hydrate-project";
import { serializeContentProject } from "../src/project/serialize-project";
import { createContentProject } from "../src/project/types";

describe("audio generator project persistence", () => {
	it("round-trips an audio generator node, prompt edge and audio result", () => {
		const project = createContentProject("C:/project");
		const next = applyContentProjectCommands(project, [
			{ type: "node.add", node: { id: "prompt", kind: "prompt", position: { x: 0, y: 0 }, data: { prompt: "你好世界" } } },
			{
				type: "node.add",
				node: {
					id: "voice",
					kind: "audio-generator",
					position: { x: 400, y: 0 },
					data: {
						prompt: "你好世界",
						providerId: "openai-audio",
						modelId: "tts-1",
						modeId: "text-to-speech",
						voice: "nova",
					},
				},
			},
			{ type: "edge.connect", source: "prompt", target: "voice", sourceHandle: "text", targetHandle: "prompt" },
			{
				type: "asset.add",
				asset: {
					id: "audio-1",
					blobId: "audio-blob",
					kind: "audio",
					name: "voice.mp3",
					mimeType: "audio/mpeg",
					createdAt: "2026-01-01T00:00:00.000Z",
				},
			},
			{ type: "node.update", nodeId: "voice", data: { assetId: "audio-1" } },
		]);

		const serialized = serializeContentProject(next);
		const audioNode = serialized.nodes.find((node) => node.id === "voice");
		expect(audioNode).toMatchObject({
			type: "audio-generator",
			produces: { type: "audio" },
			generation: {
				model: { selection: "specific", providerId: "openai-audio", modelId: "tts-1", modeId: "text-to-speech" },
				voice: "nova",
			},
			result: { state: "available", assetId: "audio-1" },
		});

		const hydrated = hydrateContentProject(serialized, "C:/project", {
			schemaVersion: 1,
			projectId: next.projectId,
			updatedAt: next.updatedAt,
			jobs: [],
			nodeStatuses: {},
		});
		const hydratedVoice = hydrated.graph.nodes.find((node) => node.id === "voice");
		expect(hydratedVoice).toMatchObject({
			kind: "audio-generator",
			data: {
				prompt: "你好世界",
				providerId: "openai-audio",
				modelId: "tts-1",
				modeId: "text-to-speech",
				voice: "nova",
				assetId: "audio-1",
			},
		});
		expect(hydrated.graph.edges).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					source: "prompt",
					target: "voice",
					sourceHandle: "text",
					targetHandle: "prompt",
				}),
			]),
		);
	});
});
