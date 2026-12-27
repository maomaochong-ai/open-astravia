import { describe, expect, it } from "vitest";
import { applyContentProjectCommands, ContentProjectCommandError } from "../src/project/commands";
import { createContentProject } from "../src/project/types";

describe("applyContentProjectCommands", () => {
	it("rejects deleting a node with an active generation job", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 0, y: 0 } } },
			{ type: "job.start", job: { id: "job", nodeId: "image", providerId: "provider", modelId: "model", outputAssetId: "asset" } },
		]);

		expect(() => applyContentProjectCommands(project, [{ type: "node.delete", nodeId: "image" }])).toThrowError(
			ContentProjectCommandError,
		);
	});

	it("cancels an active job and returns its node to idle", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 0, y: 0 } } },
			{ type: "job.start", job: { id: "job", nodeId: "image", providerId: "provider", modelId: "model", outputAssetId: "asset" } },
		]);
		const cancelled = applyContentProjectCommands(project, [{ type: "job.cancel", jobId: "job" }]);
		expect(cancelled.jobs[0]).toMatchObject({ status: "cancelled" });
		expect(cancelled.graph.nodes[0]?.status).toBe("idle");

		const afterFail = applyContentProjectCommands(cancelled, [
			{ type: "job.fail", jobId: "job", error: "late failure" },
		]);
		expect(afterFail.jobs[0]).toMatchObject({ status: "cancelled" });
	});

	it("applies a command batch atomically and increments one revision", () => {
		const project = createContentProject("C:/project", "2026-01-01T00:00:00.000Z");
		const next = applyContentProjectCommands(
			project,
			[
				{ type: "node.add", node: { id: "prompt", kind: "prompt", position: { x: 10, y: 20 } } },
				{ type: "node.add", node: { id: "video", kind: "video-generator", position: { x: 300, y: 20 } } },
				{ type: "edge.connect", source: "prompt", target: "video" },
			],
			"2026-01-02T00:00:00.000Z",
		);

		expect(next.revision).toBe(1);
		expect(next.updatedAt).toBe("2026-01-02T00:00:00.000Z");
		expect(next.graph.nodes).toHaveLength(2);
		expect(next.graph.nodes.map((node) => node.name)).toEqual(["prompt 1", "video-generator 1"]);
		expect(next.graph.edges).toHaveLength(1);
		expect(next.graph.edges[0]).toMatchObject({ sourceHandle: "text", targetHandle: "prompt" });
		expect(next.graph.nodes[1]?.data).toEqual({ duration: 5, resolution: "720p" });
		expect(project.graph.nodes).toHaveLength(0);
	});

	it("persists an explicit node name and rejects empty renames", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "prompt", kind: "prompt", name: "分镜提示词", position: { x: 0, y: 0 } } },
		]);
		const renamed = applyContentProjectCommands(project, [
			{ type: "node.rename", nodeId: "prompt", name: "电影提示词" },
		]);

		expect(renamed.graph.nodes[0]?.name).toBe("电影提示词");
		expect(() =>
			applyContentProjectCommands(renamed, [{ type: "node.rename", nodeId: "prompt", name: "  " }]),
		).toThrow(ContentProjectCommandError);
	});

	it("replaces the effective prompt document when a plain prompt is updated", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "video", kind: "video-generator", position: { x: 0, y: 0 } } },
			{ type: "node.update", nodeId: "video", data: { prompt: "First directing prompt" } },
		]);
		const updated = applyContentProjectCommands(project, [
			{ type: "node.update", nodeId: "video", data: { prompt: "Second directing prompt" } },
		]);

		expect(updated.graph.nodes[0]?.data.promptDocument).toEqual({
			version: 1,
			segments: [{ type: "text", text: "Second directing prompt" }],
		});
	});

	it("rebuilds a stale prompt document when an update spreads node data with a new prompt", () => {
		const staleDocument = { version: 1 as const, segments: [] };
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{
				type: "node.add",
				node: { id: "script", kind: "script", position: { x: 0, y: 0 }, data: { promptDocument: staleDocument } as never },
			},
		]);
		const script = project.graph.nodes[0]!;
		expect(script.data.promptDocument).toEqual(staleDocument);

		const updated = applyContentProjectCommands(project, [
			{
				type: "node.update",
				nodeId: "script",
				data: { ...script.data, prompt: "雨夜霓虹街头", promptDocument: staleDocument },
			},
		]);
		expect(updated.graph.nodes[0]?.data.promptDocument).toEqual({
			version: 1,
			segments: [{ type: "text", text: "雨夜霓虹街头" }],
		});

		const withReferenceDocument = {
			version: 1 as const,
			segments: [
				{ type: "text" as const, text: "参考这个" },
				{ type: "asset-reference" as const, bindingId: "binding" },
			],
		};
		const preserved = applyContentProjectCommands(updated, [
			{
				type: "node.update",
				nodeId: "script",
				data: { prompt: "参考这个", promptDocument: withReferenceDocument },
			},
		]);
		expect(preserved.graph.nodes[0]?.data.promptDocument).toEqual(withReferenceDocument);
	});

	it("drops a stale prompt optimization when the prompt text changes", () => {
		const optimization = { text: "optimized wording", modelKey: "m", createdAt: "2026-01-01T00:00:00.000Z" };
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{
				type: "node.add",
				node: { id: "prompt", kind: "prompt", position: { x: 0, y: 0 }, data: { prompt: "rainy rooftop" } },
			},
			{ type: "node.update", nodeId: "prompt", data: { promptOptimization: optimization } },
		]);
		expect(project.graph.nodes[0]?.data.promptOptimization).toEqual(optimization);

		const edited = applyContentProjectCommands(project, [
			{ type: "node.update", nodeId: "prompt", data: { prompt: "sunny rooftop" } },
		]);
		expect(edited.graph.nodes[0]?.data.prompt).toBe("sunny rooftop");
		expect(edited.graph.nodes[0]?.data.promptOptimization).toBeUndefined();

		const spreadEdited = applyContentProjectCommands(project, [
			{ type: "node.update", nodeId: "prompt", data: { ...project.graph.nodes[0]!.data, prompt: "sunny rooftop" } },
		]);
		expect(spreadEdited.graph.nodes[0]?.data.promptOptimization).toBeUndefined();

		const reoptimized = applyContentProjectCommands(project, [
			{
				type: "node.update",
				nodeId: "prompt",
				data: { prompt: "sunny rooftop", promptOptimization: { ...optimization, text: "new optimized" } },
			},
		]);
		expect(reoptimized.graph.nodes[0]?.data.promptOptimization?.text).toBe("new optimized");
	});

	it("stores workflow intent and semantic node purpose", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{
				type: "workflow.update",
				workflow: {
					title: "产品发布视频",
					objective: "生成一支介绍核心功能的短视频",
					deliverables: [{ type: "video", fromNode: "video", description: "最终成片" }],
				},
			},
			{
				type: "node.add",
				node: {
					id: "video",
					kind: "video-generator",
					name: "主视频",
					purpose: "根据分镜提示词生成最终成片",
					position: { x: 0, y: 0 },
				},
			},
		]);

		expect(project.workflow).toMatchObject({ title: "产品发布视频", deliverables: [{ fromNode: "video" }] });
		expect(project.graph.nodes[0]).toMatchObject({ purpose: "根据分镜提示词生成最终成片" });
	});

	it("links text nodes to text nodes, rejects incompatible connections and allows multiple prompt sources", () => {
		const prompts = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "first", kind: "prompt", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "second", kind: "prompt", position: { x: 200, y: 0 } } },
		]);
		const linked = applyContentProjectCommands(prompts, [
			{ type: "edge.connect", source: "first", target: "second" },
		]);
		expect(linked.graph.edges).toEqual([
			expect.objectContaining({ source: "first", target: "second", targetHandle: "prompt" }),
		]);

		const incompatible = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "audio", kind: "audio-generator", position: { x: 200, y: 0 } } },
		]);
		expect(() =>
			applyContentProjectCommands(incompatible, [{ type: "edge.connect", source: "image", target: "audio" }]),
		).toThrow(ContentProjectCommandError);

		const occupied = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "first", kind: "prompt", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "second", kind: "prompt", position: { x: 0, y: 100 } } },
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 200, y: 0 } } },
			{ type: "edge.connect", source: "first", target: "image", targetHandle: "prompt" },
		]);
		const multiplePrompts = applyContentProjectCommands(occupied, [
				{ type: "edge.connect", source: "second", target: "image", targetHandle: "prompt" },
			]);
		expect(multiplePrompts.graph.edges).toHaveLength(2);

		const chained = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "a", kind: "image-generator", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "b", kind: "image-generator", position: { x: 200, y: 0 } } },
			{ type: "edge.connect", source: "a", target: "b", sourceHandle: "image", targetHandle: "reference" },
		]);
		expect(() =>
			applyContentProjectCommands(chained, [
				{ type: "edge.connect", source: "b", target: "a", sourceHandle: "image", targetHandle: "reference" },
			]),
		).toThrow("connection would create a cycle: b -> a -> b");
	});

	it("returns structured connection diagnostics", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "prompt", kind: "prompt", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 300, y: 0 } } },
		]);

		try {
			applyContentProjectCommands(project, [
				{ type: "edge.connect", source: "prompt", target: "image", targetHandle: "reference" },
			]);
			throw new Error("expected connection failure");
		} catch (error) {
			expect(error).toBeInstanceOf(ContentProjectCommandError);
			expect(error).toMatchObject({ code: "connection-type-mismatch" });
		}
	});

	it("binds concrete assets and removes their bindings with the connection", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{
				type: "asset.add",
				asset: {
					id: "asset-image",
					kind: "image",
					name: "reference.png",
					mimeType: "image/png",
					createdAt: "2026-01-01T00:00:00.000Z",
				},
			},
			{
				type: "node.add",
				node: { id: "assets", kind: "asset", position: { x: 0, y: 0 }, data: { assetIds: ["asset-image"] } },
			},
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 300, y: 0 } } },
			{
				type: "node.bind-assets",
				sourceNodeId: "assets",
				targetNodeId: "image",
				assetIds: ["asset-image"],
				targetHandle: "reference",
				slotId: "referenceImages",
			},
		]);
		const edgeId = project.graph.edges[0]?.id;
		expect(project.graph.nodes.find((node) => node.id === "image")?.data.inputs).toEqual([
			expect.objectContaining({ assetId: "asset-image", sourceNodeId: "assets", slotId: "referenceImages" }),
		]);

		const disconnected = applyContentProjectCommands(project, [{ type: "edge.delete", edgeId: edgeId! }]);
		expect(disconnected.graph.nodes.find((node) => node.id === "image")?.data.inputs).toEqual([]);
	});

	it("configures first and last frame dependencies as role-specific edges", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "first", kind: "image-generator", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "last", kind: "image-generator", position: { x: 0, y: 300 } } },
			{ type: "node.add", node: { id: "video", kind: "video-generator", position: { x: 400, y: 0 } } },
			{
				type: "node.configure-generation",
				targetNodeId: "video",
				plan: {
					intent: "interpolate-frames",
					providerId: "host-media",
					modelId: "frame-video",
					modeId: "image-to-video",
					bindings: [
						{ sourceNodeId: "first", assetIds: [], kind: "image", slotId: "firstFrame", targetHandle: "image" },
						{ sourceNodeId: "last", assetIds: [], kind: "image", slotId: "lastFrame", targetHandle: "image" },
					],
				},
			},
		]);

		expect(project.graph.edges).toEqual([
			expect.objectContaining({ source: "first", target: "video", role: "firstFrame" }),
			expect.objectContaining({ source: "last", target: "video", role: "lastFrame" }),
		]);
		expect(project.graph.nodes.find((node) => node.id === "video")?.data).toMatchObject({
			providerId: "host-media",
			modelId: "frame-video",
			modeId: "image-to-video",
		});
	});

	it("sets fixed and dynamic keyframe sources without mixing their ownership", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{
				type: "asset.add",
				asset: {
					id: "project-last-frame",
					kind: "image",
					name: "Last frame",
					mimeType: "image/png",
					createdAt: "2026-01-01T00:00:00.000Z",
				},
			},
			{
				type: "asset.add",
				asset: {
					id: "generated-first-frame",
					kind: "image",
					name: "First frame",
					mimeType: "image/png",
					createdAt: "2026-01-01T00:00:00.000Z",
				},
			},
			{
				type: "node.add",
				node: {
					id: "upstream-image",
					kind: "image-generator",
					position: { x: 0, y: 0 },
					data: { assetId: "generated-first-frame" },
				},
			},
			{ type: "node.add", node: { id: "video", kind: "video-generator", position: { x: 400, y: 0 } } },
			{ type: "edge.connect", source: "upstream-image", target: "video", targetHandle: "image" },
			{
				type: "node.set-keyframe-source",
				targetNodeId: "video",
				slotId: "firstFrame",
				assetId: "generated-first-frame",
				sourceNodeId: "upstream-image",
			},
			{
				type: "node.set-keyframe-source",
				targetNodeId: "video",
				slotId: "lastFrame",
				assetId: "project-last-frame",
			},
		]);
		const video = project.graph.nodes.find((node) => node.id === "video");

		expect(project.graph.edges).toEqual([
			expect.objectContaining({ source: "upstream-image", target: "video", role: "firstFrame" }),
		]);
		expect(video?.data.inputs).toEqual([
			expect.objectContaining({ assetId: "project-last-frame", slotId: "lastFrame" }),
		]);

		const cleared = applyContentProjectCommands(project, [
			{ type: "node.clear-keyframe-source", targetNodeId: "video", slotId: "firstFrame" },
		]);
		expect(cleared.graph.edges).toEqual([]);
		expect(cleared.graph.nodes.find((node) => node.id === "video")?.data.inputs).toHaveLength(1);
	});

	it("atomically replaces image references for dependent first/last-frame generation", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "shared-prompt", kind: "prompt", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "stale", kind: "image-generator", position: { x: 0, y: 200 } } },
			{ type: "node.add", node: { id: "first", kind: "image-generator", position: { x: 300, y: 0 } } },
			{ type: "node.add", node: { id: "last", kind: "image-generator", position: { x: 600, y: 0 } } },
			{ type: "edge.connect", source: "shared-prompt", target: "first", targetHandle: "prompt" },
			{
				type: "edge.connect",
				source: "stale",
				target: "last",
				targetHandle: "reference",
				role: "referenceImages",
			},
		]);

		const configured = applyContentProjectCommands(project, [
			{
				type: "node.configure-generated-image-reference",
				targetNodeId: "last",
				referenceSourceNodeId: "first",
			},
		]);

		expect(configured.graph.edges).toEqual(expect.arrayContaining([
			expect.objectContaining({ source: "shared-prompt", target: "first", targetHandle: "prompt" }),
			expect.objectContaining({
				source: "first",
				target: "last",
				targetHandle: "reference",
				role: "referenceImages",
			}),
		]));
		expect(configured.graph.edges.some((edge) => edge.source === "stale")).toBe(false);
		expect(configured.graph.nodes.find((node) => node.id === "last")?.data).toMatchObject({
			modeId: "image-to-image",
			inputs: [],
		});
	});

	it("duplicates a node with independent data and an offset position", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{
				type: "node.add",
				node: { id: "source", kind: "image-generator", position: { x: 20, y: 30 }, data: { prompt: "A scene" } },
			},
		]);
		const next = applyContentProjectCommands(project, [{ type: "node.duplicate", nodeId: "source" }]);

		expect(next.graph.nodes).toHaveLength(2);
		expect(next.graph.nodes[1]).toMatchObject({ kind: "image-generator", position: { x: 60, y: 70 }, status: "idle" });
		expect(next.graph.nodes[1]?.data).toEqual(project.graph.nodes[0]?.data);
		expect(next.graph.nodes[1]?.data).not.toBe(project.graph.nodes[0]?.data);
	});

	it("locks node geometry until the node is unlocked", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "node", kind: "prompt", position: { x: 10, y: 20 } } },
			{ type: "node.lock", nodeId: "node", locked: true },
		]);

		expect(() =>
			applyContentProjectCommands(project, [{ type: "node.move", nodeId: "node", position: { x: 40, y: 50 } }]),
		).toThrow(ContentProjectCommandError);
		const unlocked = applyContentProjectCommands(project, [{ type: "node.lock", nodeId: "node", locked: false }]);
		const moved = applyContentProjectCommands(unlocked, [
			{ type: "node.move", nodeId: "node", position: { x: 40, y: 50 } },
		]);
		expect(moved.graph.nodes[0]).toMatchObject({ locked: false, position: { x: 40, y: 50 } });
	});

	it("distinguishes user geometry changes from automatic layout placements", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{
				type: "node.add",
				node: {
					id: "node",
					kind: "prompt",
					position: { x: 0, y: 0 },
					layoutOwnership: "automatic",
				},
			},
		]);
		const automaticallyPlaced = applyContentProjectCommands(project, [
			{ type: "node.layout", nodeId: "node", position: { x: 200, y: 100 } },
		]);
		const manuallyMoved = applyContentProjectCommands(automaticallyPlaced, [
			{ type: "node.move", nodeId: "node", position: { x: 240, y: 140 } },
		]);

		expect(automaticallyPlaced.graph.nodes[0]).toMatchObject({
			position: { x: 200, y: 100 },
			layoutOwnership: "automatic",
		});
		expect(manuallyMoved.graph.nodes[0]).toMatchObject({
			position: { x: 240, y: 140 },
			layoutOwnership: "user",
		});
	});

	it("removes dependent edges and timeline clips with a node", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "source", kind: "video-generator", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "output", kind: "output", position: { x: 300, y: 0 } } },
			{ type: "edge.connect", source: "source", target: "output" },
			{
				type: "timeline.clip.add",
				clip: { id: "clip", trackId: "video-1", sourceNodeId: "source", start: 0, duration: 5, sourceIn: 0, speed: 1 },
			},
		]);

		const next = applyContentProjectCommands(project, [{ type: "node.delete", nodeId: "source" }]);

		expect(next.graph.edges).toHaveLength(0);
		expect(next.timeline.tracks[0]?.clips).toHaveLength(0);
	});

	it("moves and trims a clip while preserving timeline coordinates", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "source", kind: "video-generator", position: { x: 0, y: 0 } } },
			{
				type: "timeline.clip.add",
				clip: { id: "clip", trackId: "video-1", sourceNodeId: "source", start: 2, duration: 6, sourceIn: 1, speed: 1 },
			},
		]);
		const next = applyContentProjectCommands(project, [
			{ type: "timeline.clip.move", clipId: "clip", trackId: "video-1", start: 8 },
			{ type: "timeline.clip.trim", clipId: "clip", sourceIn: 2.5, duration: 3.5 },
		]);

		expect(next.timeline.tracks[0]?.clips[0]).toMatchObject({ start: 8, sourceIn: 2.5, duration: 3.5 });
	});

	it("rejects invalid clip duration without mutating the source", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "source", kind: "video-generator", position: { x: 0, y: 0 } } },
		]);

		expect(() =>
			applyContentProjectCommands(project, [
				{
					type: "timeline.clip.add",
					clip: { trackId: "video-1", sourceNodeId: "source", start: 0, duration: 0, sourceIn: 0, speed: 1 },
				},
			]),
		).toThrow(ContentProjectCommandError);
		expect(project.timeline.tracks[0]?.clips).toHaveLength(0);
	});
});
