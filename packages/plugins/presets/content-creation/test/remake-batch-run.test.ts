import { describe, expect, it, vi } from "vitest";
import { ContentCreationAgentService } from "../src/agent/service";
import { ContentGenerationService } from "../src/generation/generation-service";
import { ContentProviderRegistry } from "../src/generation/provider-registry";
import type { ContentArtifactStore, ContentProviderAdapter } from "../src/generation/types";
import { serializeContentProject, serializeContentProjectRuntime } from "../src/project/persistence";
import type { ContentProjectRepository } from "../src/project/repository";
import type { ContentProjectDocument } from "../src/project/types";
import { ContentCreationWorkspace } from "../src/project/workspace";
import type { RemakePlan } from "../src/remake/remake-plan";

class MemoryRepository implements ContentProjectRepository {
	private project: ContentProjectDocument | null = null;

	async read(_cwd: string | null) {
		return this.project
			? {
					document: serializeContentProject(this.project),
					runtime: serializeContentProjectRuntime(this.project),
				}
			: null;
	}

	async write(_cwd: string | null, project: ContentProjectDocument): Promise<void> {
		this.project = structuredClone(project);
	}
}

const PLAN: RemakePlan = {
	adaptedTitle: "批量测试",
	logline: "验证 Remake 落地后批量生成。",
	aspectRatio: "9:16",
	characters: [{ id: "lin", name: "林夏", visualPrompt: "短发风衣" }],
	scenes: [{ id: "street", name: "街口", visualPrompt: "雨夜街道" }],
	shots: [
		{
			index: 1,
			title: "重逢",
			sceneId: "street",
			characterIds: ["lin"],
			durationSec: 5,
			camera: "中景",
			visualPrompt: "雨中对视",
			motionPrompt: "撑伞走近",
			lines: [],
		},
	],
};

async function waitForRun(agent: ContentCreationAgentService, runId: string) {
	const started = Date.now();
	while (Date.now() - started < 3000) {
		const run = agent.getRun(runId);
		if (run?.status === "succeeded" || run?.status === "failed" || run?.status === "cancelled") return run;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error("batch run did not finish in time");
}

describe("Remake batch generation", () => {
	it("prepares and runs every character, scene and shot node in dependency order", async () => {
		const repository = new MemoryRepository();
		const workspace = new ContentCreationWorkspace(repository);
		await workspace.load("C:/project");
		const generate = vi.fn<ContentProviderAdapter["generate"]>().mockImplementation(async (request) => {
			const isVideo = request.modelId === "mock-video-model" || request.modeId === "text-to-video" || request.modeId === "image-to-video";
			return {
				kind: isVideo ? "video" : "image",
				mimeType: isVideo ? "video/mp4" : "image/png",
				source: {
					type: "inline",
					data: isVideo ? "AAAAIGZ0eXA" : "iVBORw0KGgoAAA",
				},
				...(isVideo ? { duration: 5, width: 720, height: 1280 } : { width: 720, height: 1280 }),
			};
		});
		const provider: ContentProviderAdapter = {
			id: "mock",
			listModels: () => [
				{
					providerId: "mock",
					modelId: "mock-image-model",
					displayName: "Mock Image",
					outputKind: "image",
					aspectRatios: ["9:16", "1:1"],
					modes: [{ id: "text-to-image", inputs: [] }],
				},
				{
					providerId: "mock",
					modelId: "mock-video-model",
					displayName: "Mock Video",
					outputKind: "video",
					aspectRatios: ["9:16"],
					durations: [5],
					resolutions: ["720p"],
					defaultResolution: "720p",
					modes: [
						{ id: "text-to-video", inputs: [] },
						{
							id: "image-to-video",
							inputs: [{ id: "referenceImages", accepts: ["image"], minItems: 0, maxItems: 4 }],
						},
					],
				},
			],
			generate,
		};
		const providers = new ContentProviderRegistry();
		providers.register(provider);
		const artifacts: ContentArtifactStore = {
			putImported: vi.fn(async (id, content) => ({ blobId: `stored-${id}`, mimeType: content.mimeType })),
			putGenerated: vi.fn(async (_cwd, fileName, content) => ({
				filePath: `output/${fileName}`,
				mimeType: content.mimeType,
			})),
			releaseGenerated: vi.fn(async () => undefined),
			readReference: vi.fn(async () => ({ data: "reference-data", mimeType: "image/png" })),
		};
		const generation = new ContentGenerationService(workspace, providers, artifacts);
		const agent = new ContentCreationAgentService(workspace, () => generation);

		const applied = await agent.applyRemakePlan("C:/project", PLAN, { idPrefix: "remake-batch" });
		const generationNodes = applied.graph.nodes.filter(
			(node) => node.kind === "image-generator" || node.kind === "video-generator",
		);
		expect(generationNodes).toHaveLength(3);
		const videoNodeId = generationNodes.find((node) => node.kind === "video-generator")?.id;
		const imageNodeIds = generationNodes.filter((node) => node.kind === "image-generator").map((node) => node.id);

		const run = await agent.prepareRun("C:/project", generationNodes.map((node) => node.id));
		expect(run.nodeIds).toHaveLength(3);
		expect(run.nodeIds.indexOf(videoNodeId!)).toBeGreaterThan(run.nodeIds.indexOf(imageNodeIds[0]!));
		expect(run.nodeIds.indexOf(videoNodeId!)).toBeGreaterThan(run.nodeIds.indexOf(imageNodeIds[1]!));

		await agent.startRun(run.id);
		const finished = await waitForRun(agent, run.id);
		expect(finished?.status).toBe("succeeded");
		expect(generate).toHaveBeenCalledTimes(3);
		const finalProject = await workspace.load("C:/project");
		expect(
			finalProject.graph.nodes
				.filter((node) => node.kind === "image-generator" || node.kind === "video-generator")
				.every((node) => node.status === "succeeded" && Boolean(node.data.assetId)),
		).toBe(true);
		expect(finalProject.assets.map((asset) => asset.kind).sort()).toEqual(["image", "image", "video"]);
	});
});
