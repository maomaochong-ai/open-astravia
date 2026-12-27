import { describe, expect, it, vi } from "vitest";
import { createContentProject, type ContentProjectDocument } from "../src/project/types";
import { ContentGenerationService } from "../src/generation/generation-service";
import { ContentProviderRegistry } from "../src/generation/provider-registry";
import type { ContentArtifactStore, ContentProviderAdapter } from "../src/generation/types";
import type { ContentProjectRepository } from "../src/project/repository";
import { serializeContentProject, serializeContentProjectRuntime } from "../src/project/persistence";
import { ContentCreationWorkspace } from "../src/project/workspace";

describe("ContentGenerationService", () => {
	it("runs a mocked provider and returns the stored artifact to the node", async () => {
		const fixture = await createFixture();

		const result = await fixture.service.runNode("C:/project", "image");

		expect(fixture.generate).toHaveBeenCalledWith(
			expect.objectContaining({
				modeId: "text-to-image",
				providerId: "mock",
				modelId: "mock-image",
				prompt: "A small lighthouse",
			}),
			expect.objectContaining({ readReference: expect.any(Function) }),
		);
		expect(fixture.putGenerated).toHaveBeenCalledOnce();
		expect(result.graph.nodes.find((node) => node.id === "image")).toMatchObject({
			status: "succeeded",
			data: { assetId: expect.any(String) },
		});
		expect(result.jobs[0]).toMatchObject({ status: "succeeded", provider: "mock", model: "mock-image" });
		expect(result.assets[0]).toMatchObject({
			kind: "image",
			mimeType: "image/png",
			filePath: expect.stringMatching(/^output\//),
		});
	});

	it("uses the generated first frame as the last frame image-to-image reference", async () => {
		const fixture = await createFixture();
		await fixture.workspace.dispatch("C:/project", [
			{
				type: "node.add",
				node: {
					id: "last",
					kind: "image-generator",
					position: { x: 400, y: 0 },
					data: { prompt: "Derived final frozen state" },
				},
			},
			{
				type: "node.configure-generated-image-reference",
				targetNodeId: "last",
				referenceSourceNodeId: "image",
			},
		]);

		const firstResult = await fixture.service.runNode("C:/project", "image");
		const firstAssetId = firstResult.graph.nodes.find((node) => node.id === "image")?.data.assetId;
		expect(firstAssetId).toBeTruthy();
		await fixture.service.runNode("C:/project", "last");

		expect(fixture.generate).toHaveBeenCalledTimes(2);
		expect(fixture.generate.mock.calls[1]?.[0]).toEqual(expect.objectContaining({
			modeId: "image-to-image",
			prompt: "Derived final frozen state",
			references: [expect.objectContaining({
				kind: "image",
				slotId: "referenceImages",
			})],
		}));
	});

	it("passes the edit source and spatial instructions to an image-to-image provider", async () => {
		const fixture = await createFixture();
		await fixture.workspace.dispatch("C:/project", [
			{
				type: "asset.add",
				asset: {
					id: "source-image",
					blobId: "source-blob",
					kind: "image",
					name: "source.png",
					mimeType: "image/png",
					createdAt: new Date().toISOString(),
				},
			},
		]);
		await fixture.service.runImageEdit("C:/project", "image", {
			sourceAssetId: "source-image",
			providerId: "mock",
			modelId: "mock-image",
			regions: [{
				id: "region-1",
				kind: "rectangle",
				points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }],
				bounds: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
				instruction: "make this area brighter",
			}],
		});
		expect(fixture.workspace.getSnapshot("C:/project")?.graph.nodes[0]?.data).not.toHaveProperty("modeId");
		expect(fixture.generate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				modeId: "image-to-image",
				references: [expect.objectContaining({ source: { type: "plugin-blob", blobId: "source-blob" } })],
				prompt: expect.stringContaining("make this area brighter"),
			}),
			expect.anything(),
		);
	});

	it("keeps ordinary node runs isolated from the UI image edit request", async () => {
		const fixture = await createFixture();
		await fixture.workspace.dispatch("C:/project", [{
			type: "asset.add",
			asset: {
				id: "source-image",
				blobId: "source-blob",
				kind: "image",
				name: "source.png",
				mimeType: "image/png",
				createdAt: new Date().toISOString(),
			},
		}]);
		await fixture.service.runImageEdit("C:/project", "image", {
			sourceAssetId: "source-image",
			providerId: "mock",
			modelId: "mock-image",
			regions: [{ id: "region", kind: "text", points: [{ x: 0.5, y: 0.5 }], instruction: "remove object" }],
		});
		fixture.generate.mockClear();
		await fixture.service.runNode("C:/project", "image");
		expect(fixture.generate).toHaveBeenCalledWith(
			expect.objectContaining({ modeId: "text-to-image", prompt: "A small lighthouse", references: [] }),
			expect.anything(),
		);
	});

	it("marks the job and node as failed when the provider rejects", async () => {
		const fixture = await createFixture();
		fixture.generate.mockRejectedValueOnce(new Error("provider unavailable"));

		await expect(fixture.service.runNode("C:/project", "image")).rejects.toThrow("provider unavailable");
		const project = fixture.workspace.getSnapshot("C:/project");
		expect(project?.graph.nodes.find((node) => node.id === "image")?.status).toBe("failed");
		expect(project?.jobs[0]).toMatchObject({ status: "failed", error: "provider unavailable" });
		expect(project?.assets).toHaveLength(0);
	});

	it("cancels an active job without marking it failed", async () => {
		const fixture = await createFixture();
		let started!: () => void;
		const startedPromise = new Promise<void>((resolve) => {
			started = resolve;
		});
		fixture.generate.mockImplementationOnce((_request, context) => {
			started();
			return new Promise((_resolve, reject) => {
				context.signal?.addEventListener("abort", () => {
					reject(new DOMException("cancelled", "AbortError"));
				});
			});
		});
		const run = fixture.service.runNode("C:/project", "image");
		await startedPromise;
		const jobId = fixture.workspace.getSnapshot("C:/project")?.jobs[0]?.id;
		expect(jobId).toBeTruthy();

		await fixture.service.cancelJob("C:/project", jobId as string);
		await expect(run).resolves.toBeDefined();
		const project = fixture.workspace.getSnapshot("C:/project");
		expect(project?.jobs[0]).toMatchObject({ status: "cancelled" });
		expect(project?.graph.nodes.find((node) => node.id === "image")?.status).toBe("idle");
		expect(project?.assets).toHaveLength(0);
	});

	it("assigns reference-resolution failures to the corresponding node job", async () => {
		const fixture = await createFixture();
		await fixture.service.importReferences("C:/project", "image", [
			{ name: "missing.png", mimeType: "image/png", data: "reference-data" },
		]);
		fixture.readReference.mockRejectedValueOnce(new Error("reference unavailable"));
		fixture.generate.mockImplementationOnce(async (request, context) => {
			const reference = request.references[0];
			if (!reference) throw new Error("reference fixture is missing");
			await context.readReference(reference);
			throw new Error("provider should not continue after a reference failure");
		});

		await expect(fixture.service.runNode("C:/project", "image")).rejects.toThrow(
			"reference unavailable",
		);
		const project = fixture.workspace.getSnapshot("C:/project");
		expect(project?.graph.nodes.find((node) => node.id === "image")?.status).toBe("failed");
		expect(project?.jobs[0]).toMatchObject({ status: "failed", error: "reference unavailable" });
		expect(fixture.generate).toHaveBeenCalledOnce();
		expect(fixture.readReference).toHaveBeenCalledOnce();
	});

	it("runs video nodes through the same mode-based orchestration", async () => {
		const fixture = await createFixture("video-generator");

		const result = await fixture.service.runNode("C:/project", "image");

		expect(fixture.generate).toHaveBeenCalledWith(
			expect.objectContaining({
				modeId: "text-to-video",
				modelId: "mock-video",
				duration: 8,
				resolution: "1080p",
			}),
			expect.objectContaining({ readReference: expect.any(Function) }),
		);
		expect(result.assets[0]).toMatchObject({
			kind: "video",
			mimeType: "video/mp4",
			duration: 8,
			width: 1920,
			height: 1080,
		});
	});

	it.each(["image-generator", "video-generator"] as const)(
		"recovers an active host job for a %s after the page reloads",
		async (kind) => {
			const fixture = await createFixture(kind);
			await fixture.workspace.dispatch("C:/project", [
				{
					type: "job.start",
					job: {
						id: "local-job",
						nodeId: "image",
						providerId: "mock",
						modelId: kind === "video-generator" ? "mock-video" : "mock-image",
						outputAssetId: "recovered-asset",
					},
				},
				{
					type: "job.attach",
					jobId: "local-job",
					execution: {
						kind: "host-job",
						jobId: "host-job",
						outputKind: kind === "video-generator" ? "video" : "image",
					},
					status: "running",
					progress: 0.4,
				},
			]);

			await fixture.service.recoverActiveJobs("C:/project");

			expect(fixture.resume).toHaveBeenCalledWith(
				expect.objectContaining({ jobId: "host-job" }),
				expect.objectContaining({ signal: expect.any(AbortSignal), onProgress: expect.any(Function) }),
			);
			expect(fixture.workspace.getSnapshot("C:/project")?.jobs[0]).toMatchObject({
				status: "succeeded",
				progress: 1,
				assetId: "recovered-asset",
			});
			expect(fixture.releaseGenerated).toHaveBeenCalledOnce();
		},
	);

	it("ends a legacy active job that has no resumable host handle", async () => {
		const fixture = await createFixture();
		await fixture.workspace.dispatch("C:/project", [
			{
				type: "job.start",
				job: {
					id: "legacy-job",
					nodeId: "image",
					providerId: "mock",
					modelId: "mock-image",
					outputAssetId: "legacy-asset",
				},
			},
		]);

		await fixture.service.recoverActiveJobs("C:/project");

		expect(fixture.workspace.getSnapshot("C:/project")?.jobs[0]).toMatchObject({
			status: "failed",
			errorCode: "provider-failed",
		});
		expect(fixture.workspace.getSnapshot("C:/project")?.graph.nodes[0]?.status).toBe("failed");
		expect(fixture.resume).not.toHaveBeenCalled();
	});

	it("reassigns image references when a video node carries a stale slot from another input system", async () => {
		const fixture = await createFixture("video-generator");
		const imported = await fixture.service.importReferences("C:/project", "image", [
			{ name: "start-frame.png", mimeType: "image/png", data: "reference-data" },
		]);
		const input = imported.graph.nodes.find((node) => node.id === "image")?.data.inputs?.[0];
		expect(input).toBeDefined();
		if (!input) return;
		await fixture.workspace.dispatch("C:/project", [
			{
				type: "node.update",
				nodeId: "image",
				data: {
					modeId: "text-to-video",
					inputs: [{ ...input, slotId: "promptReferences" }],
				},
			},
		]);

		await fixture.service.runNode("C:/project", "image");

		expect(fixture.generate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				modeId: "image-to-video",
				references: [expect.objectContaining({ kind: "image", slotId: "referenceImages" })],
			}),
			expect.objectContaining({ readReference: expect.any(Function) }),
		);
	});

	it("follows an imported portrait image ratio for video generation by default", async () => {
		const fixture = await createFixture("video-generator");
		const imported = await fixture.service.importReferences("C:/project", "image", [
			{
				name: "portrait.png",
				mimeType: "image/png",
				data: "reference-data",
				width: 1080,
				height: 1920,
			},
		]);

		expect(imported.assets[0]).toMatchObject({ width: 1080, height: 1920 });
		await fixture.service.runNode("C:/project", "image");

		expect(fixture.generate).toHaveBeenLastCalledWith(
			expect.objectContaining({ modeId: "image-to-video", aspectRatio: "9:16" }),
			expect.objectContaining({ readReference: expect.any(Function) }),
		);
	});

	it("infers a legacy portrait image ratio when stored dimensions are missing", async () => {
		const fixture = await createFixture("video-generator");
		const close = vi.fn();
		vi.stubGlobal(
			"createImageBitmap",
			vi.fn().mockResolvedValue({ width: 1080, height: 1920, close }),
		);
		fixture.readReference.mockResolvedValueOnce({ data: "AQID", mimeType: "image/webp" });
		try {
			await fixture.service.importReferences("C:/project", "image", [
				{ name: "legacy-portrait.webp", mimeType: "image/webp", data: "AQID" },
			]);
			await fixture.service.runNode("C:/project", "image");

			expect(fixture.generate).toHaveBeenLastCalledWith(
				expect.objectContaining({ modeId: "image-to-video", aspectRatio: "9:16" }),
				expect.objectContaining({ readReference: expect.any(Function) }),
			);
			expect(close).toHaveBeenCalledOnce();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("keeps an explicit landscape ratio for a portrait image", async () => {
		const fixture = await createFixture("video-generator");
		await fixture.service.importReferences("C:/project", "image", [
			{
				name: "portrait.png",
				mimeType: "image/png",
				data: "reference-data",
				width: 1080,
				height: 1920,
			},
		]);
		await fixture.workspace.dispatch("C:/project", [
			{ type: "node.update", nodeId: "image", data: { aspectRatio: "16:9" } },
		]);

		await fixture.service.runNode("C:/project", "image");

		expect(fixture.generate).toHaveBeenLastCalledWith(
			expect.objectContaining({ aspectRatio: "16:9" }),
			expect.objectContaining({ readReference: expect.any(Function) }),
		);
	});

	it("falls back from a stale text-to-video mode when a generated image is connected as first frame", async () => {
		const fixture = await createFixture("video-generator");
		await fixture.workspace.dispatch("C:/project", [
			{
				type: "asset.add",
				asset: {
					id: "generated-image",
					filePath: "output/generated-image.png",
					kind: "image",
					name: "generated-image.png",
					mimeType: "image/png",
					createdAt: "2026-08-07T00:00:00.000Z",
				},
			},
			{
				type: "node.add",
				node: {
					id: "image-source",
					kind: "image-generator",
					position: { x: -300, y: 0 },
					data: { assetId: "generated-image" },
				},
			},
			{
				type: "edge.connect",
				source: "image-source",
				target: "image",
				sourceHandle: "image",
				targetHandle: "image",
			},
			{
				type: "node.update",
				nodeId: "image",
				data: { modeId: "text-to-video" },
			},
		]);

		await fixture.service.runNode("C:/project", "image");

		expect(fixture.generate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				modeId: "image-to-video",
				references: [expect.objectContaining({ kind: "image" })],
			}),
			expect.objectContaining({ readReference: expect.any(Function) }),
		);
	});

	it("prefers an explicit image when an implicit image edge exceeds the video model capacity", async () => {
		const fixture = await createFixture("video-generator");
		const imported = await fixture.service.importReferences("C:/project", "image", [
			{ name: "selected-frame.png", mimeType: "image/png", data: "selected-reference" },
		]);
		const input = imported.graph.nodes.find((node) => node.id === "image")?.data.inputs?.[0];
		expect(input).toBeDefined();
		if (!input) return;
		await fixture.workspace.dispatch("C:/project", [
			{
				type: "asset.add",
				asset: {
					id: "generated-image",
					filePath: "output/generated-image.png",
					kind: "image",
					name: "generated-image.png",
					mimeType: "image/png",
					createdAt: "2026-08-07T00:00:00.000Z",
				},
			},
			{
				type: "node.add",
				node: {
					id: "image-source",
					kind: "image-generator",
					position: { x: -300, y: 0 },
					data: { assetId: "generated-image" },
				},
			},
			{
				type: "edge.connect",
				source: "image-source",
				target: "image",
				sourceHandle: "image",
				targetHandle: "image",
			},
		]);

		await fixture.service.runNode("C:/project", "image");

		expect(fixture.generate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				modeId: "image-to-video",
				references: [
					expect.objectContaining({
						id: input.id,
						source: { type: "plugin-blob", blobId: imported.assets[0]?.blobId },
					}),
				],
			}),
			expect.objectContaining({ readReference: expect.any(Function) }),
		);
	});

	it("imports mixed media into one asset node without creating one node per file", async () => {
		const fixture = await createFixture();
		await fixture.workspace.dispatch("C:/project", [
			{ type: "node.add", node: { id: "assets", kind: "asset", position: { x: 500, y: 0 } } },
		]);

		const result = await fixture.service.importAssets("C:/project", "assets", [
			{ name: "reference.png", mimeType: "image/png", data: "image" },
			{ name: "clip.mp4", mimeType: "video/mp4", data: "video" },
			{ name: "voice.mp3", mimeType: "audio/mpeg", data: "audio" },
		]);

		expect(result.graph.nodes.find((node) => node.id === "assets")?.data.assetIds).toHaveLength(3);
		expect(result.graph.nodes.filter((node) => node.kind === "asset")).toHaveLength(1);
		expect(result.assets.map((asset) => asset.kind)).toEqual(["image", "video", "audio"]);
		expect(fixture.putImported).toHaveBeenCalledTimes(3);
	});

	it("imports media into a prompt and inherits it through the selected connected prompt", async () => {
		const fixture = await createFixture();
		await fixture.workspace.dispatch("C:/project", [
			{
				type: "node.add",
				node: {
					id: "prompt",
					kind: "prompt",
					position: { x: -300, y: 0 },
					data: { prompt: "A lighthouse at blue hour" },
				},
			},
			{
				type: "edge.connect",
				source: "prompt",
				target: "image",
				sourceHandle: "text",
				targetHandle: "prompt",
			},
			{
				type: "node.update",
				nodeId: "image",
				data: {
					promptDocument: {
						version: 1,
						segments: [{ type: "prompt-reference", sourceNodeId: "prompt" }],
					},
				},
			},
		]);
		const imported = await fixture.service.importReferences("C:/project", "prompt", [
			{ name: "mood.png", mimeType: "image/png", data: "reference-data" },
		]);

		expect(imported.graph.nodes.find((node) => node.id === "prompt")?.data.inputs).toMatchObject([
			{ slotId: "promptReferences" },
		]);
		expect(imported.graph.nodes.find((node) => node.id === "prompt")?.data.promptDocument).toMatchObject({
			version: 1,
			segments: [
				{ type: "text", text: "A lighthouse at blue hour" },
				{ type: "asset-reference", bindingId: expect.any(String) },
			],
		});
		await fixture.service.runNode("C:/project", "image");
		expect(fixture.readReference).not.toHaveBeenCalled();
		expect(fixture.generate).toHaveBeenLastCalledWith(
			expect.objectContaining({
				modeId: "image-to-image",
				prompt: "A lighthouse at blue hour",
				references: [
					expect.objectContaining({
						kind: "image",
						slotId: "referenceImages",
						source: { type: "plugin-blob", blobId: imported.assets[0]?.blobId },
					}),
				],
			}),
			expect.objectContaining({ readReference: expect.any(Function) }),
		);
	});

	it("ignores late generation progress and completion after the project is replaced", async () => {
		const fixture = await createFixture();
		let startGeneration!: () => void;
		let finishGeneration!: () => void;
		const generationStarted = new Promise<void>((resolve) => {
			startGeneration = resolve;
		});
		const generationGate = new Promise<void>((resolve) => {
			finishGeneration = resolve;
		});
		fixture.generate.mockImplementationOnce(async (_request, context) => {
			startGeneration();
			await generationGate;
			await context.onProgress?.({ status: "running", progress: 0.5 });
			return {
				kind: "image",
				mimeType: "image/png",
				source: { type: "inline", data: "iVBORw0KGgoAAA" },
			};
		});

		const run = fixture.service.runNode("C:/project", "image");
		await generationStarted;
		// Replacing the project (template import / canvas reset) drops the job while the provider is in flight.
		await fixture.workspace.importDocument(
			"C:/project",
			serializeContentProject(createContentProject("C:/project")),
			true,
		);
		finishGeneration();

		await expect(run).resolves.toBeDefined();
		const project = fixture.workspace.getSnapshot("C:/project");
		expect(project?.jobs).toHaveLength(0);
		expect(project?.assets).toHaveLength(0);
		expect(fixture.releaseGenerated).toHaveBeenCalledOnce();
	});

	it("treats cancelling a job that no longer exists as a no-op", async () => {
		const fixture = await createFixture();
		await expect(fixture.service.cancelJob("C:/project", "missing-job")).resolves.toBeDefined();
		expect(fixture.workspace.getSnapshot("C:/project")?.jobs).toHaveLength(0);
	});
});

async function createFixture(kind: "image-generator" | "video-generator" = "image-generator") {
	const modeId = kind === "video-generator" ? "text-to-video" : "text-to-image";
	const modelId = kind === "video-generator" ? "mock-video" : "mock-image";
	const repository = new MemoryRepository();
	const workspace = new ContentCreationWorkspace(repository);
	await workspace.load("C:/project");
	await workspace.dispatch("C:/project", [
		{
			type: "node.add",
			node: {
				id: "image",
				kind,
				position: { x: 0, y: 0 },
				data: {
					prompt: "A small lighthouse",
					providerId: "mock",
					modelId,
					duration: kind === "video-generator" ? 8 : undefined,
					resolution: kind === "video-generator" ? "1080p" : undefined,
				},
			},
		},
	]);
	const generate = vi.fn<ContentProviderAdapter["generate"]>().mockResolvedValue({
		kind: kind === "video-generator" ? "video" : "image",
		mimeType: kind === "video-generator" ? "video/mp4" : "image/png",
		source: {
			type: "inline",
			data: kind === "video-generator" ? "AAAAIGZ0eXA" : "iVBORw0KGgoAAA",
		},
		duration: kind === "video-generator" ? 8 : undefined,
		width: kind === "video-generator" ? 1920 : undefined,
		height: kind === "video-generator" ? 1080 : undefined,
	});
	const resume = vi.fn<NonNullable<ContentProviderAdapter["resume"]>>().mockResolvedValue({
		kind: kind === "video-generator" ? "video" : "image",
		mimeType: kind === "video-generator" ? "video/mp4" : "image/png",
		source: { type: "host-artifact", artifactId: "recovered-artifact" },
		duration: kind === "video-generator" ? 8 : undefined,
		width: kind === "video-generator" ? 1920 : undefined,
		height: kind === "video-generator" ? 1080 : undefined,
	});
	const provider: ContentProviderAdapter = {
		id: "mock",
		listModels: () => [
			{
				providerId: "mock",
				modelId,
				displayName: kind === "video-generator" ? "Mock Video" : "Mock Image",
				outputKind: kind === "video-generator" ? "video" : "image",
				modes:
					kind === "image-generator"
						? [
								{ id: "text-to-image", inputs: [] },
								{
									id: "image-to-image",
									inputs: [{ id: "referenceImages", accepts: ["image"], minItems: 1, maxItems: 4 }],
								},
							]
						: [
							{ id: modeId, inputs: [] },
							{
								id: "image-to-video",
								inputs: [{ id: "referenceImages", accepts: ["image"], minItems: 1, maxItems: 1 }],
							},
						],
				aspectRatios:
					kind === "video-generator"
						? ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9", "21:9"]
						: ["1:1"],
				...(kind === "video-generator"
					? { resolutions: ["1080p"], defaultResolution: "1080p" }
					: {}),
			},
		],
		generate,
		resume,
	};
	const providers = new ContentProviderRegistry();
	providers.register(provider);
	const putImported = vi.fn<ContentArtifactStore["putImported"]>().mockImplementation(async (id, content) => ({
		blobId: `stored-${id}`,
		mimeType: content.mimeType,
	}));
	const putGenerated = vi
		.fn<ContentArtifactStore["putGenerated"]>()
		.mockImplementation(async (_cwd, fileName, content) => ({
			filePath: `output/${fileName}`,
			mimeType: content.mimeType,
		}));
	const readReference = vi.fn<ContentArtifactStore["readReference"]>().mockResolvedValue({
		data: "reference-data",
		mimeType: "image/png",
	});
	const releaseGenerated = vi.fn<ContentArtifactStore["releaseGenerated"]>().mockResolvedValue(undefined);
	const service = new ContentGenerationService(workspace, providers, {
		putImported,
		putGenerated,
		releaseGenerated,
		readReference,
	});
	return {
		service,
		workspace,
		generate,
		resume,
		putImported,
		putGenerated,
		releaseGenerated,
		readReference,
	};
}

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
