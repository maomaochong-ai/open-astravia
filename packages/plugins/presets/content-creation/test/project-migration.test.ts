import { describe, expect, it } from "vitest";
import { assignContentReferenceSlots } from "../src/generation/model-inputs";
import type { ContentModelDescriptor } from "../src/generation/types";
import { listContentAssetReferenceCandidates } from "../src/node/reference-candidates";
import { migrateContentProjectDocument } from "../src/project/migrate-project";
import { serializeContentProject } from "../src/project/persistence";
import { createContentProject } from "../src/project/types";

describe("content project migrations", () => {
	it("replaces persisted media URLs with stable blob identifiers", () => {
		const legacy = {
			...createContentProject("C:/project"),
			schemaVersion: 1,
			assets: [
				{
					id: "asset",
					kind: "image",
					name: "Reference",
					mimeType: "image/png",
					url: "astravia-media://stale-path",
					createdAt: "2026-01-01T00:00:00.000Z",
				},
			],
		};

		const migrated = migrateContentProjectDocument(legacy, null, "C:/project");

		expect(migrated?.project.schemaVersion).toBe(7);
		expect(migrated?.project.assets).toEqual([
			{
				id: "asset",
				blobId: "asset",
				kind: "image",
				name: "Reference",
				mimeType: "image/png",
				createdAt: "2026-01-01T00:00:00.000Z",
			},
		]);
	});

	it("moves inline jobs and node statuses into runtime state while persisting node names", () => {
		const current = createContentProject("C:/project", "2026-01-01T00:00:00.000Z");
		const legacy = {
			...current,
			schemaVersion: 2,
			graph: {
				edges: [],
				nodes: [
					{
						id: "prompt",
						kind: "prompt",
						position: { x: 0, y: 0 },
						status: "failed",
						data: { label: "电影提示词", prompt: "夜晚的城市" },
					},
				],
			},
			jobs: [
				{
					id: "job",
					nodeId: "prompt",
					provider: "provider",
					model: "model",
					status: "failed",
					progress: 1,
					createdAt: current.createdAt,
					updatedAt: current.updatedAt,
				},
			],
		};

		const migrated = migrateContentProjectDocument(legacy, null, "C:/project");

		expect(migrated?.migrated).toBe(true);
		expect(migrated?.project.graph.nodes[0]).toMatchObject({ name: "电影提示词", status: "failed" });
		expect(migrated?.project.graph.nodes[0]?.purpose).toBeTruthy();
		expect(migrated?.project.graph.nodes[0]?.data).not.toHaveProperty("label");
		expect(migrated?.project.jobs).toHaveLength(1);
	});

	it("round-trips frame and omni-reference roles without losing inactive mode inputs", () => {
		const project = createContentProject("C:/project", "2026-08-10T00:00:00.000Z");
		project.assets.push(
			{ id: "first", blobId: "first", kind: "image", name: "first.png", mimeType: "image/png", createdAt: project.createdAt },
			{ id: "last", blobId: "last", kind: "image", name: "last.png", mimeType: "image/png", createdAt: project.createdAt },
			{ id: "video", blobId: "video", kind: "video", name: "video.mp4", mimeType: "video/mp4", createdAt: project.createdAt },
		);
		project.graph.nodes.push({
			id: "generator",
			kind: "video-generator",
			position: { x: 0, y: 0 },
			status: "idle",
			data: {
				modeId: "image-to-video",
				inputs: [
					{ id: "first-binding", assetId: "first", slotId: "firstFrame" },
					{ id: "last-binding", assetId: "last", slotId: "lastFrame" },
					{ id: "video-binding", assetId: "video", slotId: "referenceVideos" },
				],
			},
		});

		const restored = migrateContentProjectDocument(serializeContentProject(project), null, "C:/project")?.project;

		expect(restored?.graph.nodes[0]?.data.inputs).toEqual([
			expect.objectContaining({ assetId: "first", slotId: "firstFrame" }),
			expect.objectContaining({ assetId: "last", slotId: "lastFrame" }),
			expect.objectContaining({ assetId: "video", slotId: "referenceVideos" }),
		]);
	});

	it("migrates v4 video input groups into role-preserving v5 media sources", () => {
		const current = serializeContentProject(createContentProject("C:/project", "2026-08-10T00:00:00.000Z"));
		const legacy = {
			...current,
			schemaVersion: 4,
			nodes: [{
				id: "first",
				name: "first",
				purpose: "first",
				type: "image-generator",
				content: { versions: { original: { segments: [{ type: "text", value: "frame" }] } }, activeVersion: "original" },
				inputs: { promptSources: [], referenceImages: [] },
				generation: { model: { selection: "automatic" } },
				produces: { type: "image" },
				result: { state: "not-generated" },
			}, {
				id: "video",
				name: "video",
				purpose: "video",
				type: "video-generator",
				content: { versions: { original: { segments: [{ type: "text", value: "move" }] } }, activeVersion: "original" },
				inputs: {
					promptSources: [],
					startImages: [{ fromNode: "first", output: "image", assetIds: [], role: "firstFrame" }],
					referenceVideos: [],
				},
				generation: { model: { selection: "automatic" } },
				produces: { type: "video" },
				result: { state: "not-generated" },
			}],
			view: { nodes: { first: { x: 0, y: 0 }, video: { x: 400, y: 0 } } },
		};

		const migrated = migrateContentProjectDocument(legacy, null, "C:/project");
		expect(migrated?.project.schemaVersion).toBe(7);
		expect(serializeContentProject(migrated!.project).nodes[1]).toMatchObject({
			inputs: { mediaSources: [{ fromNode: "first", output: "image", role: "firstFrame" }] },
		});
	});

	it("marks every established v5 canvas position as user-owned", () => {
		const project = createContentProject("C:/project", "2026-08-10T00:00:00.000Z");
		project.graph.nodes.push({
			id: "prompt",
			kind: "prompt",
			position: { x: 40, y: 80 },
			status: "idle",
			data: {},
		});
		const current = serializeContentProject(project);
		const legacy = {
			...current,
			schemaVersion: 5,
			view: {
				nodes: Object.fromEntries(
					Object.entries(current.view.nodes).map(([nodeId, view]) => {
						const { layoutOwnership: _layoutOwnership, ...legacyView } = view;
						return [nodeId, legacyView];
					}),
				),
			},
		};

		const migrated = migrateContentProjectDocument(legacy, null, "C:/project");

		expect(migrated?.project.schemaVersion).toBe(7);
		expect(migrated?.project.graph.nodes.every((node) => node.layoutOwnership === "user")).toBe(true);
	});

	it("persists the manualSize flag through serialize and hydrate", () => {
		const project = createContentProject("C:/project");
		project.graph.nodes = [
			{
				id: "resized",
				kind: "prompt",
				position: { x: 0, y: 0 },
				width: 500,
				height: 300,
				manualSize: true,
				status: "idle",
				data: { prompt: "hello" },
			},
			{
				id: "auto",
				kind: "prompt",
				position: { x: 100, y: 0 },
				width: 380,
				height: 248,
				status: "idle",
				data: { prompt: "world" },
			},
		];
		const serialized = serializeContentProject(project);
		expect(serialized.view.nodes.resized?.manualSize).toBe(true);
		expect(serialized.view.nodes.auto?.manualSize).toBeUndefined();
		const restored = migrateContentProjectDocument(serialized, null, "C:/project")?.project;
		expect(restored?.graph.nodes.find((node) => node.id === "resized")?.manualSize).toBe(true);
		expect(restored?.graph.nodes.find((node) => node.id === "auto")?.manualSize).toBeUndefined();
	});

	it("stores several roleless video image edges as reference images that resolve to reference-to-video", () => {
		const project = videoProjectWithImages(3);
		const restored = migrateContentProjectDocument(serializeContentProject(project), null, "C:/project")?.project;
		const videoEdges = restored?.graph.edges.filter((edge) => edge.target === "video") ?? [];
		expect(videoEdges.map((edge) => edge.role)).toEqual(["referenceImages", "referenceImages", "referenceImages"]);

		const connected = listContentAssetReferenceCandidates(restored!, "video").filter(
			(candidate) => candidate.origin === "connected",
		);
		expect(connected.map((candidate) => candidate.slotId)).toEqual([
			"referenceImages",
			"referenceImages",
			"referenceImages",
		]);
		const assignment = assignContentReferenceSlots(
			REFERENCE_VIDEO_MODEL,
			connected.map((candidate) => ({ slotId: candidate.slotId ?? "", kind: candidate.asset.kind })),
			[],
		);
		expect(assignment.reason).toBeNull();
		expect(assignment.mode?.id).toBe("reference-to-video");
	});

	it("keeps a single roleless video image edge as the first frame", () => {
		const serialized = serializeContentProject(videoProjectWithImages(1));
		expect(serialized.nodes.find((node) => node.id === "video")).toMatchObject({
			inputs: { mediaSources: [{ fromNode: "image-0", output: "image", role: "firstFrame" }] },
		});
		const restored = migrateContentProjectDocument(serialized, null, "C:/project")?.project;
		expect(restored?.graph.edges.find((edge) => edge.target === "video")?.role).toBe("firstFrame");
	});

	it("repairs saved video documents whose connected images were all stored as first frames", () => {
		const serialized = serializeContentProject(videoProjectWithImages(2));
		const legacy = {
			...serialized,
			nodes: serialized.nodes.map((node) =>
				node.type === "video-generator"
					? {
							...node,
							inputs: {
								...node.inputs,
								mediaSources: node.inputs.mediaSources.map((source) => ({
									...source,
									role: "firstFrame",
								})),
							},
						}
					: node,
			),
		};

		const restored = migrateContentProjectDocument(legacy, null, "C:/project")?.project;
		expect(restored?.graph.edges.filter((edge) => edge.target === "video").map((edge) => edge.role)).toEqual([
			"referenceImages",
			"referenceImages",
		]);
		expect(listContentAssetReferenceCandidates(restored!, "video").filter((candidate) => candidate.origin === "connected"))
			.toEqual(
				expect.arrayContaining([
					expect.objectContaining({ slotId: "referenceImages" }),
					expect.objectContaining({ slotId: "referenceImages" }),
				]),
			);
	});
});

const REFERENCE_VIDEO_MODEL: ContentModelDescriptor = {
	providerId: "host-media",
	modelId: "seedance-reference",
	displayName: "Seedance Reference",
	outputKind: "video",
	modes: [
		{ id: "text-to-video", inputs: [] },
		{
			id: "image-to-video",
			inputs: [{ id: "firstFrame", accepts: ["image"], minItems: 1, maxItems: 1 }],
		},
		{
			id: "reference-to-video",
			inputs: [{ id: "referenceImages", accepts: ["image"], minItems: 0, maxItems: 999 }],
			minTotalItems: 1,
		},
	],
	aspectRatios: ["16:9"],
};

function videoProjectWithImages(count: number) {
	const project = createContentProject("C:/project", "2026-08-10T00:00:00.000Z");
	for (let index = 0; index < count; index += 1) {
		project.assets.push({
			id: `asset-${index}`,
			blobId: `asset-${index}`,
			kind: "image",
			name: `frame-${index}.png`,
			mimeType: "image/png",
			createdAt: "2026-08-10T00:00:00.000Z",
		});
		project.graph.nodes.push({
			id: `image-${index}`,
			kind: "image-generator",
			position: { x: 0, y: index * 140 },
			status: "idle",
			data: { prompt: `frame ${index}`, assetId: `asset-${index}` },
		});
		project.graph.edges.push({
			id: `edge-${index}`,
			source: `image-${index}`,
			target: "video",
			sourceHandle: "image",
			targetHandle: "image",
		});
	}
	project.graph.nodes.push({
		id: "video",
		kind: "video-generator",
		position: { x: 400, y: 0 },
		status: "idle",
		data: { prompt: "reference the connected images" },
	});
	return project;
}
