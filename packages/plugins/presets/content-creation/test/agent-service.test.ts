import { describe, expect, it, vi } from "vitest";
import { ContentCreationAgentService } from "../src/agent/service";
import type { ContentGenerationService } from "../src/generation/generation-service";
import type { ContentModelDescriptor } from "../src/generation/types";
import { serializeContentProject, serializeContentProjectRuntime } from "../src/project/persistence";
import type { ContentProjectRepository } from "../src/project/repository";
import type { ContentProjectDocument } from "../src/project/types";
import { ContentCreationWorkspace } from "../src/project/workspace";

function createMemoryRepository(): ContentProjectRepository {
	const projects = new Map<string, ContentProjectDocument>();
	return {
		read: async (cwd) => {
			const project = projects.get(cwd ?? "__global__");
			return project
				? { document: serializeContentProject(project), runtime: serializeContentProjectRuntime(project) }
				: null;
		},
		write: async (cwd, project) => {
			projects.set(cwd ?? "__global__", structuredClone(project));
		},
	};
}

function createAgentHarness() {
	const workspace = new ContentCreationWorkspace(createMemoryRepository());
	const runNode = vi.fn(async (cwd: string | null, _nodeId: string) => await workspace.load(cwd));
	const generation = {
		listModels: () => TEST_MODELS,
		runNode,
	} as unknown as ContentGenerationService;
	return {
		workspace,
		runNode,
		agent: new ContentCreationAgentService(workspace, () => generation),
	};
}

const TEST_MODELS: readonly ContentModelDescriptor[] = [
	{
		providerId: "test",
		modelId: "image",
		displayName: "Image",
		outputKind: "image",
		aspectRatios: ["1:1"],
		modes: [
			{ id: "text-to-image", inputs: [] },
			{
				id: "image-to-image",
				inputs: [{ id: "referenceImages", accepts: ["image"], minItems: 1, maxItems: 1 }],
			},
		],
	},
	{
		providerId: "test",
		modelId: "video",
		displayName: "Video",
		outputKind: "video",
		aspectRatios: ["16:9"],
		modes: [
			{ id: "text-to-video", inputs: [] },
			{
				id: "image-to-video",
				inputs: [
					{ id: "firstFrame", accepts: ["image"], minItems: 1, maxItems: 1 },
					{ id: "lastFrame", accepts: ["image"], minItems: 0, maxItems: 1 },
				],
			},
			{
				id: "reference-to-video",
				inputs: [{ id: "referenceImages", accepts: ["image"], minItems: 1, maxItems: 8 }],
			},
			{ id: "video-to-video", inputs: [{ id: "referenceVideos", accepts: ["video"], minItems: 1, maxItems: 1 }] },
		],
	},
];

describe("ContentCreationAgentService", () => {
	it("records one undoable history frame for an atomic Agent edit", async () => {
		const { agent, workspace } = createAgentHarness();
		await agent.edit("C:/project", [
			{ type: "add_node", id: "prompt", kind: "prompt", prompt: "Campaign concept" },
			{ type: "add_node", id: "output", kind: "output" },
			{ type: "connect_nodes", source: "prompt", target: "output", targetInput: "contentSources" },
		]);

		expect(workspace.getHistoryView("C:/project").undoAction).toEqual({ kind: "agent.edit", count: 3 });
		expect((await workspace.undo("C:/project")).graph.nodes).toHaveLength(0);
	});

	it("rejects weak Agent-authored video prompts before committing the edit", async () => {
		const { agent } = createAgentHarness();

		await expect(agent.edit("C:/project", [
			{
				type: "add_node",
				id: "video",
				kind: "video-generator",
				prompt: "Create a premium five-second product ad with an elegant push-in.",
			},
		])).rejects.toMatchObject({
			code: "video-prompt-method-incomplete",
			retryable: true,
			details: { nodeId: "video", recommendedSkill: "direct-video-creation" },
		});

		expect((await agent.inspect("C:/project")).nodes).toHaveLength(0);
	});

	it("compiles and accepts a structured video prompt plan", async () => {
		const { agent } = createAgentHarness();
		const project = await agent.edit("C:/project", [
			{
				type: "add_node",
				id: "video",
				kind: "video-generator",
				duration: 5,
				promptPlan: createVideoPromptPlan(),
			},
		]);

		expect(project.graph.nodes[0]?.data.prompt).toContain("Reference role:");
		expect(project.graph.nodes[0]?.data.prompt).toContain("Camera:");
		expect(project.graph.nodes[0]?.data.prompt).toContain("Final frame:");
	});

	it("also validates an effective video prompt supplied through an upstream prompt node", async () => {
		const { agent } = createAgentHarness();

		await expect(agent.edit("C:/project", [
			{ type: "add_node", id: "prompt", kind: "prompt", prompt: "Premium product reveal." },
			{ type: "add_node", id: "video", kind: "video-generator" },
			{ type: "connect_nodes", source: "prompt", target: "video", targetInput: "promptSources" },
		])).rejects.toMatchObject({ code: "video-prompt-method-incomplete" });
	});

	it("atomically materializes a first/last-frame shot through the Agent service", async () => {
		const { agent } = createAgentHarness();
		const project = await agent.edit("C:/project", [
			{ type: "add_node", id: "first", kind: "image-generator" },
			{ type: "add_node", id: "last", kind: "image-generator" },
			{ type: "add_node", id: "video", kind: "video-generator" },
			{
				type: "configure_video_shot",
				targetNodeId: "video",
				strategy: "automatic",
				controlRequirements: { exactEnding: true },
				aspectRatio: "16:9",
				duration: 5,
				promptPlan: createVideoPromptPlan(),
				keyframes: {
					first: { nodeId: "first", promptPlan: createKeyframePromptPlan("first") },
					last: { nodeId: "last", promptPlan: createKeyframePromptPlan("last") },
				},
			},
		]);

		expect(project.graph.edges).toEqual(expect.arrayContaining([
			expect.objectContaining({ source: "first", target: "last", role: "referenceImages" }),
			expect.objectContaining({ source: "first", target: "video", role: "firstFrame" }),
			expect.objectContaining({ source: "last", target: "video", role: "lastFrame" }),
		]));
		expect(project.graph.nodes.find((node) => node.id === "first")?.data.modeId).toBeUndefined();
		expect(project.graph.nodes.find((node) => node.id === "last")?.data.modeId).toBe("image-to-image");
		const run = await agent.prepareRun("C:/project", ["video"], project.revision);
		expect(run.nodeIds).toEqual(["first", "last", "video"]);
		expect((await agent.inspect("C:/project")).videoPlans).toContainEqual(expect.objectContaining({
			nodeId: "video",
			strategy: "first-last-frame",
		}));
	});

	it("rejects an omni shot without its required scene authority before committing", async () => {
		const { agent } = createAgentHarness();

		await expect(agent.edit("C:/project", [
			{ type: "add_node", id: "person-a", kind: "image-generator" },
			{ type: "add_node", id: "person-b", kind: "image-generator" },
			{ type: "add_node", id: "video", kind: "video-generator" },
			{
				type: "configure_video_shot",
				targetNodeId: "video",
				strategy: "automatic",
				aspectRatio: "16:9",
				controlRequirements: { requiresSceneReference: true },
				promptPlan: createVideoPromptPlan(),
				sources: [
					{ sourceNodeId: "person-a", alias: "personA", semanticRole: "identity", instruction: "Preserve identity" },
					{ sourceNodeId: "person-b", alias: "personB", semanticRole: "identity", instruction: "Preserve identity" },
				],
			},
		])).rejects.toMatchObject({ code: "video-shot-environment-reference-required" });

		expect((await agent.inspect("C:/project")).nodes).toHaveLength(0);
	});

	it("applies destructive and broad edits directly without confirmation", async () => {
		const { agent } = createAgentHarness();
		const applied = await agent.edit("C:/project", [
			{ type: "add_node", id: "prompt", kind: "prompt", name: "Prompt" },
		]);
		expect(applied.graph.nodes).toEqual([expect.objectContaining({ id: "prompt" })]);

		const deleted = await agent.edit("C:/project", [{ type: "delete_node", nodeId: "prompt" }]);
		expect(deleted.graph.nodes).toHaveLength(0);

		const broad = await agent.edit(
			"C:/broad",
			Array.from({ length: 7 }, (_, index) => ({
				type: "add_node",
				id: `prompt-${index}`,
				kind: "prompt",
				name: `Prompt ${index}`,
			})),
		);
		expect(broad.graph.nodes).toHaveLength(7);
	});

	it("applies edits against the inspected revision and rejects stale changes", async () => {
		const { workspace, agent } = createAgentHarness();
		const project = await workspace.dispatch("C:/project", [
			{ type: "node.add", node: { id: "prompt", kind: "prompt", position: { x: 0, y: 0 } } },
		]);
		await workspace.dispatch("C:/project", [
			{ type: "node.set-purpose", nodeId: "prompt", purpose: "并行修改" },
		]);

		await expect(
			agent.edit("C:/project", [{ type: "delete_node", nodeId: "prompt" }], project.revision),
		).rejects.toThrow("project revision conflict");
	});

	it("creates nodes and semantic connections atomically", async () => {
		const { agent } = createAgentHarness();
		const project = await agent.edit(
			"C:/project",
			[
				{ type: "add_node", id: "prompt", kind: "prompt", prompt: "Product photo" },
				{ type: "add_node", id: "image", kind: "image-generator" },
				{ type: "add_node", id: "output", kind: "output" },
				{ type: "connect_nodes", source: "prompt", target: "image", targetInput: "promptSources" },
				{ type: "connect_nodes", source: "image", target: "output", targetInput: "contentSources" },
			],
		);

		expect(project.graph.nodes).toHaveLength(3);
		expect(project.graph.edges).toEqual([
			expect.objectContaining({ source: "prompt", target: "image", sourceHandle: "text", targetHandle: "prompt" }),
			expect.objectContaining({ source: "image", target: "output", sourceHandle: "image", targetHandle: "content" }),
		]);
		expect(project.revision).toBe(1);
		expect(project.graph.nodes.every((node) => node.layoutOwnership === "automatic")).toBe(true);
		expect(project.graph.nodes[1]!.position.x).toBeGreaterThan(project.graph.nodes[0]!.position.x);
		expect(project.graph.nodes[2]!.position.x).toBeGreaterThan(project.graph.nodes[1]!.position.x);
	});

	it("runs selected generation nodes in dependency order after explicit confirmation", async () => {
		const { workspace, agent, runNode } = createAgentHarness();
		const project = await workspace.dispatch("C:/project", [
			{
				type: "node.add",
				node: { id: "image", kind: "image-generator", position: { x: 0, y: 0 }, data: { prompt: "image" } },
			},
			{
				type: "node.add",
				node: { id: "video", kind: "video-generator", position: { x: 400, y: 0 }, data: { prompt: "video" } },
			},
			{ type: "edge.connect", source: "image", target: "video", sourceHandle: "image", targetHandle: "image", role: "firstFrame" },
		]);
		const run = await agent.prepareRun("C:/project", ["video"], project.revision);

		expect(run.status).toBe("awaiting-confirmation");
		expect(run.nodeIds).toEqual(["image", "video"]);
		expect(runNode).not.toHaveBeenCalled();
		await agent.startRun(run.id);
		await vi.waitFor(() => expect(agent.getRun(run.id)?.status).toBe("succeeded"));
		expect(runNode.mock.calls.map((call) => call[1])).toEqual(["image", "video"]);
	});

	it("skips every downstream node after an upstream generation failure", async () => {
		const { workspace, agent, runNode } = createAgentHarness();
		runNode.mockRejectedValueOnce(new Error("provider failed"));
		const project = await workspace.dispatch("C:/project", [
			{
				type: "node.add",
				node: { id: "image", kind: "image-generator", position: { x: 0, y: 0 }, data: { prompt: "image" } },
			},
			{
				type: "node.add",
				node: { id: "video-a", kind: "video-generator", position: { x: 400, y: 0 }, data: { prompt: "a" } },
			},
			{
				type: "node.add",
				node: { id: "video-b", kind: "video-generator", position: { x: 800, y: 0 }, data: { prompt: "b" } },
			},
			{ type: "edge.connect", source: "image", target: "video-a", sourceHandle: "image", targetHandle: "image", role: "firstFrame" },
			{ type: "edge.connect", source: "video-a", target: "video-b", sourceHandle: "video", targetHandle: "video", role: "referenceVideos" },
		]);
		const run = await agent.prepareRun("C:/project", undefined, project.revision);

		await agent.startRun(run.id);
		await vi.waitFor(() => expect(agent.getRun(run.id)?.status).toBe("failed"));
		expect(runNode).toHaveBeenCalledTimes(1);
		expect(agent.getRun(run.id)).toMatchObject({
			failedNodeIds: ["image"],
			skippedNodeIds: ["video-a", "video-b"],
		});
	});

	it("refuses to prepare a roleless mechanical media connection", async () => {
		const { workspace, agent } = createAgentHarness();
		const project = await workspace.dispatch("C:/project", [
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 0, y: 0 }, data: { prompt: "image" } } },
			{ type: "node.add", node: { id: "video", kind: "video-generator", position: { x: 400, y: 0 }, data: { prompt: "video" } } },
			{ type: "edge.connect", source: "image", target: "video", targetHandle: "image" },
		]);

		await expect(agent.prepareRun("C:/project", ["video"], project.revision)).rejects.toMatchObject({
			code: "generation-plan-not-ready",
		});
	});

	it("refuses to run a bare asset edge without concrete asset references", async () => {
		const { workspace, agent } = createAgentHarness();
		const project = await workspace.dispatch("C:/project", [
			{ type: "node.add", node: { id: "assets", kind: "asset", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 400, y: 0 }, data: { prompt: "image" } } },
			{ type: "edge.connect", source: "assets", target: "image" },
		]);

		await expect(agent.prepareRun("C:/project", ["image"], project.revision)).rejects.toMatchObject({
			code: "generation-plan-not-ready",
		});
	});

	it("excludes prompt-less generator nodes from a run-all preparation", async () => {
		const { workspace, agent, runNode } = createAgentHarness();
		const project = await workspace.dispatch("C:/project", [
			{ type: "node.add", node: { id: "ready", kind: "image-generator", position: { x: 0, y: 0 }, data: { prompt: "hero" } } },
			{ type: "node.add", node: { id: "draft", kind: "video-generator", position: { x: 400, y: 0 }, data: {} } },
		]);
		const run = await agent.prepareRun("C:/project", undefined, project.revision);
		expect(run.nodeIds).toEqual(["ready"]);

		await agent.startRun(run.id);
		await vi.waitFor(() => expect(agent.getRun(run.id)?.status).toBe("succeeded"));
		expect(runNode).toHaveBeenCalledTimes(1);
		expect(runNode.mock.calls[0]?.[1]).toBe("ready");
	});
});

function createVideoPromptPlan() {
	return {
		kind: "video-shot",
		sceneFunction: "product reveal",
		referenceRole: "the source image defines product identity and the first frame",
		protectedInvariants: ["geometry", "materials", "existing branding"],
		initialState: "hold the original composition with the product still",
		primaryAction: "a highlight reveals the surface finish",
		secondaryMotion: "one softbox reflection travels across the product",
		camera: {
			framing: "medium-close hero framing",
			movement: "straight push-in",
			direction: "toward the product center",
			speed: "slow ease-in and ease-out",
			motivation: "reveal material texture",
			restPoint: "stable close hero composition",
		},
		lighting: {
			setup: "controlled studio key light",
			behavior: "background exposure remains stable",
		},
		finalState: "settle and hold on the existing branding",
		constraints: ["no geometry drift", "no new text", "no flicker"],
	};
}

function createKeyframePromptPlan(phase: "first" | "last") {
	return {
		kind: "image-keyframe",
		phase,
		sceneFunction: `${phase} frame of the product reveal`,
		referenceRole: "the product reference controls identity, geometry, materials, and branding",
		protectedInvariants: ["product geometry", "materials", "existing branding"],
		visibleState: phase === "first" ? "product rests in a wide hero composition" : "product fills a centered close hero composition",
		composition: {
			framing: phase === "first" ? "wide hero shot" : "close hero shot",
			angle: "eye-level product angle",
			placement: "product centered on its display surface",
			cameraAxis: "straight along the product centerline",
		},
		environment: "controlled dark studio set",
		lighting: { setup: "soft side key and narrow rim", direction: "key enters from camera left" },
		style: "premium product photography with controlled specular highlights",
		constraints: ["frozen readable state", "no motion blur", "no geometry drift"],
	};
}
