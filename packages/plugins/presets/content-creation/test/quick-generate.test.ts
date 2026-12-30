import type { PluginAgentToolRegistration, PluginContext } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { ContentCreationAgentService } from "../src/agent/service";
import type { ContentGenerationService } from "../src/generation/generation-service";
import type { ContentLocalAssetService } from "../src/generation/local-asset-service";
import type { ContentModelDescriptor } from "../src/generation/types";
import { ContentRunApprovalStore } from "../src/plugin/run-approval";
import { CONTENT_EXECUTE_TOOL_NAME, registerContentCreationTools } from "../src/plugin/tools";
import { serializeContentProject, serializeContentProjectRuntime } from "../src/project/persistence";
import type { ContentProjectRepository } from "../src/project/repository";
import type { ContentProjectDocument } from "../src/project/types";
import { ContentCreationWorkspace } from "../src/project/workspace";

const QUICK_GENERATE_MODELS: readonly ContentModelDescriptor[] = [
	{
		providerId: "test",
		modelId: "image",
		displayName: "Image",
		outputKind: "image",
		aspectRatios: ["1:1", "16:9", "9:16"],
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
		modes: [{ id: "text-to-video", inputs: [] }],
	},
	{
		providerId: "test",
		modelId: "speech",
		displayName: "Speech",
		outputKind: "audio",
		aspectRatios: [],
		modes: [{ id: "text-to-speech", inputs: [] }],
	},
];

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

function createQuickGenerateHarness(selectedNodeIds: readonly string[] = []) {
	const workspace = new ContentCreationWorkspace(createMemoryRepository());
	const runNode = vi.fn(async (cwd: string | null, _nodeId: string) => await workspace.load(cwd));
	const generation = {
		listModels: () => QUICK_GENERATE_MODELS,
		runNode,
	} as unknown as ContentGenerationService;
	const agent = new ContentCreationAgentService(workspace, () => generation);
	const runApprovals = new ContentRunApprovalStore();
	const openActivityTab = vi.fn();
	const registered = new Map<string, PluginAgentToolRegistration<unknown>>();
	const ctx = {
		agent: {
			registerTool: (tool: PluginAgentToolRegistration<unknown>) => {
				if (!tool.name) throw new Error("registered tool name is required");
				registered.set(tool.name, tool);
				return { dispose() {} };
			},
		},
		ui: { openActivityTab },
	} as unknown as PluginContext;
	const localAssets = { list: vi.fn(), import: vi.fn() } as unknown as ContentLocalAssetService;
	let selection: readonly string[] = selectedNodeIds;
	registerContentCreationTools(ctx, agent, runApprovals, localAssets, () => selection);
	const executeTool = registered.get(CONTENT_EXECUTE_TOOL_NAME);
	if (!executeTool) throw new Error("execute tool was not registered");
	return {
		workspace,
		agent,
		runApprovals,
		runNode,
		openActivityTab,
		setSelection: (nodeIds: readonly string[]) => {
			selection = nodeIds;
		},
		generate: (input: Record<string, unknown>) =>
			executeTool.handler({
				session: { id: "session", cwd: "C:/project" },
				trigger: { input: { operation: "generate", input } },
			} as unknown as Parameters<PluginAgentToolRegistration<unknown>["handler"]>[0]),
	};
}

function createTextToVideoPlan() {
	return {
		kind: "text-to-video-plan",
		sceneFunction: "Open the short film with a single striking establishing shot",
		referenceRole: "The written world definition is authoritative for every visible element",
		protectedInvariants: ["Overcast night palette", "Wet asphalt reflections"],
		initialState: "An empty neon-lit alley with light rain and no characters in frame",
		primaryAction: "A distant silhouette walks toward the camera along the reflective street",
		secondaryMotion: "Rain streaks and puddle ripples respond to each footstep",
		camera: {
			framing: "Wide low-angle establishing composition",
			movement: "a slow dolly-in",
			direction: "forward along the alley axis",
			speed: "steadily with a soft ease-out",
			motivation: "revealing the approaching figure",
			restPoint: "a medium shot of the figure beneath the neon sign",
		},
		lighting: {
			setup: "Cyan and magenta neon signs with a cold ambient key",
			behavior: "Neon reflections shimmer on wet surfaces without clipping",
		},
		finalState: "The figure stops beneath the neon sign and turns toward camera",
		constraints: ["No text overlays", "No camera shake"],
		worldDefinition: {
			subject: "A lone traveler in a dark coat",
			environment: "A rain-soaked narrow alley at night",
			visualStyle: "Cinematic 35mm neo-noir with shallow depth of field",
		},
	};
}

describe("one-call content generation", () => {
	it("creates the project node and prepares a confirmed run for an image", async () => {
		const { generate, workspace, agent, runApprovals, runNode, openActivityTab } = createQuickGenerateHarness();

		const result = await generate({
			kind: "image",
			prompt: "Neon-lit rainy alley hero frame, 35mm cinematic",
			aspectRatio: "9:16",
		}) as { ok: boolean; status: string; nodeId: string; run: { id: string; nodeIds: string[] } };

		expect(result).toMatchObject({ ok: true, status: "awaiting-confirmation" });
		expect(result.run.nodeIds).toEqual([result.nodeId]);
		expect(runApprovals.getSnapshot()).toEqual([result.run.id]);
		expect(openActivityTab).toHaveBeenCalledWith(
			"workspace",
			expect.objectContaining({ width: "max", cwd: "C:/project" }),
		);

		const project = await workspace.load("C:/project");
		expect(project.graph.nodes).toEqual([
			expect.objectContaining({
				id: result.nodeId,
				kind: "image-generator",
				layoutOwnership: "automatic",
				data: expect.objectContaining({ prompt: "Neon-lit rainy alley hero frame, 35mm cinematic", aspectRatio: "9:16" }),
			}),
		]);
		expect(runNode).not.toHaveBeenCalled();

		await agent.startRun(result.run.id);
		await vi.waitFor(() => expect(agent.getRun(result.run.id)?.status).toBe("succeeded"));
		expect(runNode).toHaveBeenCalledWith("C:/project", result.nodeId);
	});

	it("reuses the single selected image-generator node instead of adding another node", async () => {
		const { generate, workspace, setSelection } = createQuickGenerateHarness();
		const created = await generate({ kind: "image", prompt: "first prompt" }) as { nodeId: string };
		setSelection([created.nodeId]);

		const result = await generate({ kind: "image", prompt: "updated prompt", aspectRatio: "16:9" }) as {
			ok: boolean;
			nodeId: string;
			reused: boolean;
		};

		expect(result).toMatchObject({ ok: true, nodeId: created.nodeId, reused: true });
		const project = await workspace.load("C:/project");
		expect(project.graph.nodes).toHaveLength(1);
		expect(project.graph.nodes[0]).toMatchObject({
			id: created.nodeId,
			kind: "image-generator",
			data: expect.objectContaining({ prompt: "updated prompt", aspectRatio: "16:9" }),
		});
	});

	it("updates an explicit targetNodeId for an existing video-generator node", async () => {
		const { generate, workspace } = createQuickGenerateHarness();
		const created = await generate({ kind: "video", promptPlan: createTextToVideoPlan(), duration: 5 }) as {
			nodeId: string;
		};

		const result = await generate({
			kind: "video",
			targetNodeId: created.nodeId,
			promptPlan: createTextToVideoPlan(),
			duration: 8,
		}) as { ok: boolean; nodeId: string; reused: boolean };

		expect(result).toMatchObject({ ok: true, nodeId: created.nodeId, reused: true });
		const project = await workspace.load("C:/project");
		expect(project.graph.nodes).toHaveLength(1);
		expect(project.graph.nodes[0]).toMatchObject({
			id: created.nodeId,
			kind: "video-generator",
			data: expect.objectContaining({ duration: 8 }),
		});
	});

	it("rejects a targetNodeId whose kind does not match the requested generation", async () => {
		const { generate, workspace } = createQuickGenerateHarness();
		const image = await generate({ kind: "image", prompt: "hero" }) as { nodeId: string };

		const result = await generate({
			kind: "video",
			targetNodeId: image.nodeId,
			promptPlan: createTextToVideoPlan(),
		}) as { ok: boolean; error: string };

		expect(result).toMatchObject({
			ok: false,
			error: "targetNodeId must identify an existing video-generator node",
		});
		expect((await workspace.load("C:/project")).graph.nodes).toHaveLength(1);
	});

	it("binds already-imported reference assets to the generated image node", async () => {
		const { generate, workspace } = createQuickGenerateHarness();
		await workspace.dispatch("C:/project", [
			{
				type: "asset.add",
				asset: {
					id: "hero",
					blobId: "hero",
					kind: "image",
					name: "hero.png",
					mimeType: "image/png",
					createdAt: new Date().toISOString(),
				},
			},
		]);

		const result = await generate({
			kind: "image",
			prompt: "Editorial product hero on a warm paper backdrop",
			referenceAssetIds: ["hero"],
		}) as { ok: boolean; nodeId: string };

		expect(result).toMatchObject({ ok: true, nodeId: expect.any(String) });
		const project = await workspace.load("C:/project");
		const generator = project.graph.nodes.find((node) => node.id === result.nodeId);
		expect(generator?.data.inputs).toEqual([
			expect.objectContaining({ assetId: "hero", slotId: "referenceImages" }),
		]);
		expect(project.graph.edges).toEqual([
			expect.objectContaining({ target: result.nodeId, role: "referenceImages" }),
		]);
	});

	it("compiles a video prompt plan and prepares the video run in one call", async () => {
		const { generate, workspace } = createQuickGenerateHarness();

		const result = await generate({
			kind: "video",
			promptPlan: createTextToVideoPlan(),
			duration: 5,
			resolution: "720p",
		}) as { ok: boolean; nodeId: string };

		expect(result).toMatchObject({ ok: true, nodeId: expect.any(String) });
		const project = await workspace.load("C:/project");
		const node = project.graph.nodes.find((candidate) => candidate.id === result.nodeId);
		expect(node?.kind).toBe("video-generator");
		expect(node?.data.prompt).toContain("Reference role:");
		expect(node?.data.prompt).toContain("Final frame:");
		expect(node?.data.duration).toBe(5);
	});

	it("rejects a weak video prompt without leaving a partial node behind", async () => {
		const { generate, workspace } = createQuickGenerateHarness();

		const result = await generate({ kind: "video", prompt: "Slow push-in product reveal" });

		expect(result).toMatchObject({ ok: false, code: "video-prompt-method-incomplete" });
		expect((await workspace.load("C:/project")).graph.nodes).toHaveLength(0);
	});

	it("stores the voice on one-call audio generation", async () => {
		const { generate, workspace } = createQuickGenerateHarness();

		const result = await generate({ kind: "audio", prompt: "You thought this was the end?", voice: "nova" }) as {
			ok: boolean;
			nodeId: string;
		};

		expect(result).toMatchObject({ ok: true, nodeId: expect.any(String) });
		const project = await workspace.load("C:/project");
		expect(project.graph.nodes.find((node) => node.id === result.nodeId)).toMatchObject({
			kind: "audio-generator",
			data: expect.objectContaining({ prompt: "You thought this was the end?", voice: "nova" }),
		});
	});
});
