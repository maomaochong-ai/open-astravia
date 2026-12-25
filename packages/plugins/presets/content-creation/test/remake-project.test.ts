import { describe, expect, it } from "vitest";
import { applyContentProjectCommands } from "../src/project/commands";
import { createContentProject } from "../src/project/types";
import type { RemakePlan } from "../src/remake/remake-plan";
import { buildRemakeProjectCommands } from "../src/remake/remake-project";

const PLAN: RemakePlan = {
	adaptedTitle: "雨夜重逢",
	logline: "旧友在雨夜重逢并揭开误会。",
	aspectRatio: "9:16",
	characters: [
		{ id: "lin", name: "林夏", role: "女主", description: "记者", visualPrompt: "短发，米色风衣" },
		{ id: "zhou", name: "周野", role: "男主", visualPrompt: "黑色夹克" },
	],
	scenes: [{ id: "street", name: "街口", description: "雨夜", visualPrompt: "霓虹灯下的湿润街道" }],
	shots: [
		{
			index: 1,
			takeId: "t1",
			title: "重逢",
			sceneId: "street",
			characterIds: ["lin", "zhou"],
			durationSec: 5,
			camera: "中景",
			visualPrompt: "两人在雨中对视",
			motionPrompt: "林夏撑伞走近",
			lines: [{ speakerName: "林夏", text: "好久不见", startSec: 0.5, endSec: 1.8 }],
		},
		{
			index: 2,
			takeId: "t1",
			handoff: "reverse",
			title: "回应",
			sceneId: "street",
			characterIds: ["zhou"],
			durationSec: 4,
			camera: "近景",
			visualPrompt: "周野抬头",
			motionPrompt: "周野沉默点头",
			lines: [{ speakerName: "周野", text: "你回来了", startSec: 0.4, endSec: 1.6 }],
		},
	],
};

describe("remake project mapping", () => {
	it("creates character, scene, shot prompt/video and output nodes with every edge", () => {
		const project = createContentProject("C:/project");
		const { commands, nodeIds } = buildRemakeProjectCommands(PLAN, { idPrefix: "remake-test" });
		const next = applyContentProjectCommands(project, commands);

		expect(nodeIds.characters).toEqual({
			lin: "remake-test-character-lin",
			zhou: "remake-test-character-zhou",
		});
		expect(nodeIds.scenes.street).toBe("remake-test-scene-street");
		expect(nodeIds.shotPrompts).toHaveLength(2);
		expect(nodeIds.shotVideos).toHaveLength(2);
		expect(nodeIds.outputNodeId).toBe("remake-test-output");

		const kinds = next.graph.nodes.map((node) => node.kind);
		expect(kinds.filter((kind) => kind === "image-generator")).toHaveLength(3);
		expect(kinds.filter((kind) => kind === "prompt")).toHaveLength(2);
		expect(kinds.filter((kind) => kind === "video-generator")).toHaveLength(2);
		expect(kinds.filter((kind) => kind === "output")).toHaveLength(1);

		const firstVideo = next.graph.nodes.find((node) => node.id === nodeIds.shotVideos[0]);
		expect(firstVideo).toMatchObject({
			kind: "video-generator",
			data: { duration: 5, aspectRatio: "9:16" },
		});
		expect(firstVideo?.data.prompt).toContain("林夏：好久不见");
		expect(firstVideo?.data.prompt).toContain("机位：中景");
		const secondVideo = next.graph.nodes.find((node) => node.id === nodeIds.shotVideos[1]);
		expect(secondVideo?.data.prompt).toContain("镜间关系：reverse");

		const edgesToFirstVideo = next.graph.edges.filter((edge) => edge.target === nodeIds.shotVideos[0]);
		expect(edgesToFirstVideo).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: nodeIds.shotPrompts[0], targetHandle: "prompt" }),
				expect.objectContaining({ source: nodeIds.scenes.street, targetHandle: "image", role: "referenceImages" }),
				expect.objectContaining({ source: nodeIds.characters.lin, targetHandle: "image", role: "referenceImages" }),
				expect.objectContaining({ source: nodeIds.characters.zhou, targetHandle: "image", role: "referenceImages" }),
			]),
		);
		expect(next.graph.edges.filter((edge) => edge.target === nodeIds.outputNodeId)).toHaveLength(2);
		expect(next.workflow).toMatchObject({
			title: "雨夜重逢",
			objective: "旧友在雨夜重逢并揭开误会。",
			deliverables: [{ type: "content", fromNode: nodeIds.outputNodeId }],
		});
	});

	it("omits the output node and deliverable when requested", () => {
		const project = createContentProject("C:/project");
		const { commands, nodeIds } = buildRemakeProjectCommands(PLAN, {
			idPrefix: "remake-no-output",
			includeOutputNode: false,
		});
		const next = applyContentProjectCommands(project, commands);
		expect(nodeIds.outputNodeId).toBeUndefined();
		expect(next.graph.nodes.some((node) => node.kind === "output")).toBe(false);
		expect(next.workflow.deliverables).toEqual([]);
	});

	it("attaches media asset ids so character, scene, shot and output cards show covers", () => {
		const project = createContentProject("C:/project");
		const { commands, nodeIds } = buildRemakeProjectCommands(PLAN, {
			idPrefix: "remake-media",
			media: {
				characterImages: ["asset-char-1", "asset-char-2"],
				sceneImages: ["asset-scene"],
				shotVideos: ["asset-shot-1", "asset-shot-2"],
				outputVideo: "asset-output",
			},
		});
		const next = applyContentProjectCommands(project, commands);
		const nodeById = new Map(next.graph.nodes.map((node) => [node.id, node]));
		expect(nodeById.get(nodeIds.characters.lin!)?.data.assetId).toBe("asset-char-1");
		expect(nodeById.get(nodeIds.characters.zhou!)?.data.assetId).toBe("asset-char-2");
		expect(nodeById.get(nodeIds.scenes.street!)?.data.assetId).toBe("asset-scene");
		expect(nodeById.get(nodeIds.shotVideos[0]!)?.data.assetId).toBe("asset-shot-1");
		expect(nodeById.get(nodeIds.shotVideos[1]!)?.data.assetId).toBe("asset-shot-2");
		expect(nodeById.get(nodeIds.outputNodeId!)?.data.assetId).toBe("asset-output");
	});

	it("writes chosen image/video models into generator node data", () => {
		const project = createContentProject("C:/project");
		const { commands, nodeIds } = buildRemakeProjectCommands(PLAN, {
			idPrefix: "remake-models",
			models: {
				image: { providerId: "p-img", modelId: "img-1" },
				video: { providerId: "p-vid", modelId: "vid-1" },
			},
		});
		const next = applyContentProjectCommands(project, commands);
		const nodeById = new Map(next.graph.nodes.map((node) => [node.id, node]));
		expect(nodeById.get(nodeIds.characters.lin!)?.data).toMatchObject({ providerId: "p-img", modelId: "img-1" });
		expect(nodeById.get(nodeIds.scenes.street!)?.data).toMatchObject({ providerId: "p-img", modelId: "img-1" });
		expect(nodeById.get(nodeIds.shotVideos[0]!)?.data).toMatchObject({ providerId: "p-vid", modelId: "vid-1" });
		expect(nodeById.get(nodeIds.shotVideos[1]!)?.data).toMatchObject({ providerId: "p-vid", modelId: "vid-1" });
		expect(nodeById.get(nodeIds.shotPrompts[0]!)?.data.providerId).toBeUndefined();
	});

	it("uses text-to-video mode without reference image edges when the shot source is text-to-video", () => {
		const project = createContentProject("C:/project");
		const { commands, nodeIds } = buildRemakeProjectCommands(PLAN, {
			idPrefix: "remake-t2v",
			shotSource: "text-to-video",
		});
		const next = applyContentProjectCommands(project, commands);
		const nodeById = new Map(next.graph.nodes.map((node) => [node.id, node]));
		const textVideo = nodeById.get(nodeIds.shotVideos[0]!);
		expect(textVideo?.data.modeId).toBe("text-to-video");
		expect(textVideo?.data.prompt).toContain("林夏：好久不见");
		const edgesToVideo = next.graph.edges.filter((edge) => edge.target === nodeIds.shotVideos[0]);
		expect(edgesToVideo).toEqual([
			expect.objectContaining({ source: nodeIds.shotPrompts[0], targetHandle: "prompt" }),
		]);
		expect(edgesToVideo.some((edge) => edge.role === "referenceImages")).toBe(false);
	});

	it("links every shot video to the owning director when one is provided", () => {
		const project = createContentProject("C:/project");
		const director = {
			id: "director-1",
			kind: "director" as const,
			position: { x: 0, y: 0 },
			status: "idle" as const,
			data: {},
		};
		const { commands, nodeIds } = buildRemakeProjectCommands(PLAN, {
			idPrefix: "remake-directed",
			directorNodeId: director.id,
		});
		const next = applyContentProjectCommands(
			{ ...project, graph: { ...project.graph, nodes: [director] } },
			commands,
		);
		for (const videoId of nodeIds.shotVideos) {
			expect(next.graph.edges).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						source: director.id,
						target: videoId,
						sourceHandle: "text",
						targetHandle: "prompt",
					}),
				]),
			);
		}
	});

	it("keeps image-to-video mode and reference edges by default", () => {
		const project = createContentProject("C:/project");
		const { commands, nodeIds } = buildRemakeProjectCommands(PLAN, { idPrefix: "remake-i2v" });
		const next = applyContentProjectCommands(project, commands);
		const firstVideo = next.graph.nodes.find((node) => node.id === nodeIds.shotVideos[0]);
		expect(firstVideo?.data.modeId).toBeUndefined();
		const edgesToVideo = next.graph.edges.filter((edge) => edge.target === nodeIds.shotVideos[0]);
		expect(edgesToVideo.some((edge) => edge.role === "referenceImages")).toBe(true);
	});
});
