import { describe, expect, it, vi } from "vitest";
import { ContentInteractiveStoryStore } from "../src/interactive/interactive-story-store";
import { InteractiveExportBlockedError, createLocalInteractiveApi } from "../src/interactive/local-api";
import { createStoryFromTemplate, INTERACTIVE_TEMPLATES } from "../src/interactive/templates";
import type { InteractiveStoryDocument } from "../src/interactive/types";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { createContentProject } from "../src/project/types";

const LEGACY_STORY = {
	schemaVersion: 1,
	id: "legacy-1",
	title: "Legacy Story",
	aspectRatio: "9:16",
	startNodeId: "start",
	variables: [{ id: "trust", name: "Trust", type: "number", initialValue: 0 }],
	nodes: [
		{
			id: "start",
			title: "Start",
			role: "main",
			speaker: "Narrator",
			dialogue: "Hello",
			media: { kind: "image", url: "https://example.com/legacy.png" },
			choices: [{ id: "c1", label: "Go", targetNodeId: "end" }],
		},
		{ id: "end", title: "End", role: "ending", choices: [], ending: { id: "end", title: "End", kind: "neutral" } },
	],
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-02T00:00:00.000Z",
};

function createRuntime(projectOverride?: Partial<ReturnType<typeof createContentProject>>) {
	const json = new Map<string, unknown>();
	json.set("interactive-stories.json", {
		version: 1,
		storiesByWorkspace: {
			"C:/project": [LEGACY_STORY, { id: "broken" }],
			other: [LEGACY_STORY],
		},
	});
	const store = new ContentInteractiveStoryStore({
		readJson: async (key) => json.get(key) ?? null,
		writeJson: async (key, value) => {
			json.set(key, value);
		},
	});
	const project = { ...createContentProject("C:/project"), ...projectOverride };
	const notify = vi.fn();
	const exportInteractiveStoryHtml = vi.fn(async (_html: string, fileName: string) => `/saved/${fileName}`);
	const imageModels = [
		{
			providerId: "provider-image",
			modelId: "image-model-a",
			displayName: "Image A",
			outputKind: "image" as const,
			modes: [{ id: "text-to-image" }],
			aspectRatios: ["9:16", "16:9"],
		},
	];
	const videoModels = [
		{
			providerId: "provider-video",
			modelId: "video-model-a",
			displayName: "Video A",
			outputKind: "video" as const,
			modes: [{ id: "text-to-video" }],
			aspectRatios: ["9:16", "16:9"],
		},
	];
	const listModels = vi.fn((kind?: string) => {
		if (kind === "image") return imageModels;
		if (kind === "video") return videoModels;
		return [...imageModels, ...videoModels];
	});
	let generationCounter = 0;
	const runNodeFailures = new Set<string>();
	const runNode = vi.fn(async (_cwd: string | null, nodeId: string) => {
		const source = project.graph.nodes.find((node) => node.id === nodeId);
		if (!source) throw new Error(`node not found: ${nodeId}`);
		if (runNodeFailures.has(source.name ?? "")) throw new Error(`generation failed for ${source.name}`);
		generationCounter += 1;
		const assetId = `gen-asset-${generationCounter}`;
		const isVideo = source.kind === "video-generator";
		const filePath = isVideo ? `output/${assetId}.mp4` : `output/${assetId}.png`;
		project.assets = [
			...project.assets,
			{
				id: assetId,
				kind: isVideo ? "video" : "image",
				name: `${assetId}.${isVideo ? "mp4" : "png"}`,
				mimeType: isVideo ? "video/mp4" : "image/png",
				filePath,
				createdAt: "2026-01-03T00:00:00.000Z",
			},
		];
		project.graph.nodes = project.graph.nodes.map((node) =>
			node.id === nodeId ? { ...node, data: { ...node.data, assetId } } : node,
		);
		return structuredClone(project);
	});
	const dispatch = vi.fn(async (_cwd: string | null, commands: Array<Record<string, unknown>>) => {
		for (const command of commands) {
			if (command.type === "node.add") {
				const input = command.node as {
					id?: string;
					kind: string;
					name?: string;
					position: { x: number; y: number };
					data?: Record<string, unknown>;
				};
				project.graph.nodes = [
					...project.graph.nodes,
					{
						id: input.id ?? `canvas-${project.graph.nodes.length + 1}`,
						kind: input.kind as never,
						name: input.name ?? input.kind,
						position: input.position,
						status: "idle" as const,
						data: { ...(input.data ?? {}) },
					} as never,
				];
			} else if (command.type === "node.delete") {
				const nodeId = command.nodeId as string;
				project.graph.nodes = project.graph.nodes.filter((node) => node.id !== nodeId);
			}
		}
		project.revision += 1;
		return structuredClone(project);
	});
	const resolveAll = vi.fn(async (_cwd: string | null, assets: readonly { id: string }[]) => {
		return new Map(assets.map((asset) => [asset.id, `data:preview/${asset.id}`]));
	});
	const runtime = {
		interactiveStories: store,
		workspace: { load: vi.fn(async () => project), dispatch },
		generation: { listModels, runNode },
		assetPreviewResolver: { resolveAll },
		notify,
		exportInteractiveStoryHtml,
	} as unknown as ContentCreationPluginRuntime;
	return {
		runtime,
		json,
		notify,
		exportInteractiveStoryHtml,
		project,
		listModels,
		runNode,
		dispatch,
		resolveAll,
		runNodeFailures,
	};
}

describe("local interactive api", () => {
	it("migrates legacy workspace stories and skips invalid entries", async () => {
		const { runtime } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project");
		const { stories } = await api.listAllStories();
		expect(stories).toHaveLength(1);
		expect(stories[0]).toMatchObject({
			id: "legacy-1",
			projectId: "local",
			title: "Legacy Story",
			nodeCount: 2,
			endingCount: 1,
			aspectRatio: "9:16",
		});
		const { story } = await api.getStory("local", "legacy-1");
		expect(story.sourceKind).toBe("import");
		expect(story.storyVersion).toBe(1);
		expect(story.projectId).toBe("local");
		expect(story.variables[0]?.showInHud).toBe(false);
		const start = story.nodes.find((node) => node.id === "start");
		expect(start).toMatchObject({
			code: "01",
			media: {
				kind: "image",
				url: "https://example.com/legacy.png",
				posterUrl: "https://example.com/legacy.png",
				durationMs: 5000,
				placeholderConfirmed: true,
			},
			events: [],
		});
		expect(typeof start?.position.x).toBe("number");
	});

	it("supports story CRUD, template/script/blank creation and listing order", async () => {
		const { runtime, json } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project");

		const { stories: initial } = await api.listProjectStories("local");
		expect(initial[0]?.projectName).toBe("Untitled content workflow");

		const blank = (await api.createStory("local", { mode: "blank", title: "Blank story" })).story;
		expect(blank.sourceKind).toBe("blank");
		expect(blank.projectId).toBe("local");

		const template = (
			await api.createStory("local", { mode: "template", templateId: "midnight-station" })
		).story;
		expect(template).toMatchObject({ sourceKind: "template", templateId: "midnight-station" });
		expect(template.nodes.length).toBe(
			INTERACTIVE_TEMPLATES.find((meta) => meta.id === "midnight-station")?.nodeCount,
		);

		const scripted = (
			await api.createStory("local", {
				mode: "script",
				title: "Scripted",
				scriptText: "## 第一场\n你好\n[选项]\n- 继续 -> 第二场\n## 第二场\n结束",
			})
		).story;
		expect(scripted.sourceKind).toBe("script");

		const saved = await api.saveStory("local", template.id, { ...template, title: "Renamed story" });
		expect(saved.story.title).toBe("Renamed story");
		expect(saved.validation.issues.length).toBeGreaterThanOrEqual(0);

		const { stories } = await api.listProjectStories("local");
		expect(stories.map((summary) => summary.id)).toEqual(expect.arrayContaining([blank.id, template.id, scripted.id]));
		const timestamps = stories.map((summary) => summary.updatedAt);
		expect([...timestamps].sort().reverse()).toEqual(timestamps);

		await api.deleteStory("local", blank.id);
		expect((await api.listProjectStories("local")).stories.some((summary) => summary.id === blank.id)).toBe(false);

		const stored = json.get("interactive-stories.json") as { storiesByWorkspace: Record<string, InteractiveStoryDocument[]> };
		expect(stored.storiesByWorkspace["C:/project"]?.every((story) => typeof story.storyVersion === "number")).toBe(true);
	});

	it("imports canvas nodes into a canvas-sourced story with media preview urls", async () => {
		const project = createContentProject("C:/project");
		project.workflow.title = "My Canvas Project";
		project.graph.nodes = [
			{
				id: "n1",
				kind: "image-generator",
				name: "Hero",
				position: { x: 0, y: 0 },
				status: "idle",
				data: { prompt: "a hero on a rooftop", assetId: "a1" },
			},
			{
				id: "n2",
				kind: "prompt",
				name: "Finale",
				position: { x: 320, y: 0 },
				status: "idle",
				data: { prompt: "the final scene" },
			},
		];
		project.assets = [
			{
				id: "a1",
				kind: "image",
				name: "hero.png",
				mimeType: "image/png",
				createdAt: "2026-01-01T00:00:00.000Z",
				previewUrl: "astravia-media://hero",
			},
		];
		const { runtime } = createRuntime(project);
		const api = createLocalInteractiveApi(runtime, "C:/project");
		const imported = await api.importFromCanvas("local");
		expect(imported.importedNodes).toBe(2);
		expect(imported.story.sourceKind).toBe("canvas");
		expect(imported.story.title).toBe("My Canvas Project");
		expect(imported.story.projectName).toBe("My Canvas Project");
		expect(imported.story.nodes.find((node) => node.id === "n1")?.media).toMatchObject({
			url: "astravia-media://hero",
			kind: "image",
		});
		expect(imported.story.nodes.find((node) => node.id === "n2")?.role).toBe("ending");
		expect(imported.story.startNodeId).toBe("n1");
	});

	it("swaps, reverts and fixes node media/timing through the new engine", async () => {
		const { runtime } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project");
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		const start = template.nodes[0]!;
		const story: InteractiveStoryDocument = {
			...template,
			nodes: template.nodes.map((node) =>
				node.id === start.id
					? {
							...node,
							events: [
								{ id: "ev1", kind: "variable_adjust" as const, triggerAtMs: 9000, effects: [] },
							],
						}
					: node,
			),
		};
		await api.saveStory("local", story.id, story);

		const swapped = await api.swapNodeMedia("local", story.id, start.id, {
			kind: "image",
			url: "https://example.com/new.png",
			durationMs: 4000,
			placeholderConfirmed: true,
		});
		expect(swapped.report).toMatchObject({ nodeId: start.id, previousDurationMs: start.media.durationMs, nextDurationMs: 4000 });
		expect(swapped.report.outOfBoundsEvents.length).toBeGreaterThan(0);

		const fixed = await api.fixNodeTiming("local", story.id, start.id);
		expect(fixed.fixedCount).toBeGreaterThan(0);
		const fixedNode = fixed.story.nodes.find((node) => node.id === start.id);
		expect(fixedNode?.events[0]?.triggerAtMs).toBeLessThanOrEqual(4000);

		const reverted = await api.revertNodeMedia("local", story.id, start.id);
		expect(reverted.reverted).toBe(true);
		const revertedNode = reverted.story.nodes.find((node) => node.id === start.id);
		expect(revertedNode?.media.url).toBe(start.media.url);
	});

	it("exports valid stories to HTML and blocks invalid ones with InteractiveExportBlockedError", async () => {
		const { runtime, exportInteractiveStoryHtml } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", {
			locale: "en-US",
			translate: (key) => key,
		});
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		await api.saveStory("local", template.id, template);

		const exported = await api.exportStory("local", template.id, { format: "html", allowPlaceholders: true });
		expect(exported.filename).toBe(`${template.title}.html`);
		expect(exported.summary.nodeCount).toBe(template.nodes.length);
		expect(exported.summary.validation.valid).toBe(true);
		expect(exportInteractiveStoryHtml).toHaveBeenCalledOnce();
		const [html, fileName] = exportInteractiveStoryHtml.mock.calls[0] ?? [];
		expect(fileName).toBe(exported.filename);
		expect(html).toContain("<!doctype html>");

		const blocked = createStoryFromTemplate("fork-road", { projectId: "local" });
		blocked.id = "story-placeholder";
		blocked.nodes = blocked.nodes.map((node, index) =>
			index === 0
				? { ...node, media: { kind: "placeholder", durationMs: 8000 } }
				: node,
		);
		await api.saveStory("local", blocked.id, blocked);
		await expect(api.exportStory("local", blocked.id, { format: "html" })).rejects.toBeInstanceOf(
			InteractiveExportBlockedError,
		);
	});

	it("degrades renderInteractiveVideos with a localized notice and a thrown error", async () => {
		const { runtime, notify } = createRuntime();
		const t = vi.fn((key: string) => `translated:${key}`);
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: t });
		await expect(api.renderInteractiveVideos("local", "story-1")).rejects.toMatchObject({
			message: "translated:interactive.studio.localUnsupported",
			notified: true,
		});
		expect(t).toHaveBeenCalledWith("interactive.studio.localUnsupported");
		expect(notify).toHaveBeenCalledWith("translated:interactive.studio.localUnsupported");
		expect(notify).toHaveBeenCalledTimes(1);
	});

	it("generates node media through a temporary canvas generator node and cleans it up", async () => {
		const { runtime, project, listModels, runNode, dispatch, resolveAll } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		const node = template.nodes[0]!;
		node.visualPrompt = "rooftop at dusk";
		await api.saveStory("local", template.id, template);

		const result = await api.generateNodeMedia("local", template.id, {
			nodeId: node.id,
			target: "image",
			prompt: "a hero on a neon rooftop",
		});

		expect(listModels).toHaveBeenCalledWith("image");
		const addCommand = dispatch.mock.calls[0]?.[1]?.[0] as {
			type: string;
			node: { id: string; kind: string; data: Record<string, unknown>; position: { x: number; y: number } };
		};
		expect(addCommand.type).toBe("node.add");
		expect(addCommand.node.id.startsWith("interactive-temp-")).toBe(true);
		expect(addCommand.node.kind).toBe("image-generator");
		expect(addCommand.node.data).toMatchObject({
			providerId: "provider-image",
			modelId: "image-model-a",
			prompt: "a hero on a neon rooftop",
			aspectRatio: template.aspectRatio,
		});
		expect(addCommand.node.data.modeId).toBe("text-to-image");
		expect(typeof addCommand.node.position.x).toBe("number");
		expect(addCommand.node.position.x).toBeGreaterThanOrEqual(0);
		const deleteCommand = dispatch.mock.calls[1]?.[1]?.[0] as { type: string; nodeId: string };
		expect(deleteCommand).toEqual({ type: "node.delete", nodeId: addCommand.node.id });
		expect(runNode).toHaveBeenCalledWith("C:/project", addCommand.node.id);
		expect(resolveAll).toHaveBeenCalledWith("C:/project", project.assets);
		expect(project.graph.nodes.some((candidate) => candidate.id.startsWith("interactive-temp-"))).toBe(false);

		expect(result).toMatchObject({
			nodeId: node.id,
			target: "image",
			assetPath: "output/gen-asset-1.png",
			modelId: "image-model-a",
			providerId: "provider-image",
			estimatedCostUsd: 0,
			usedParentLastFrame: false,
		});
		expect(result.report.nodeId).toBe(node.id);
		const updated = result.story.nodes.find((candidate) => candidate.id === node.id);
		expect(updated?.media).toMatchObject({
			kind: "image",
			url: "data:preview/gen-asset-1",
			posterUrl: "data:preview/gen-asset-1",
			assetPath: "output/gen-asset-1.png",
			placeholderConfirmed: true,
		});
		const persisted = await api.getStory("local", template.id);
		expect(persisted.story.nodes.find((candidate) => candidate.id === node.id)?.media.url).toBe(
			"data:preview/gen-asset-1",
		);
	});

	it("falls back to the node prompt chain and uses requested video duration", async () => {
		const { runtime, dispatch } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		const node = template.nodes[0]!;
		node.visualPrompt = undefined;
		node.dialogue = "dialogue line";
		await api.saveStory("local", template.id, template);

		const result = await api.generateNodeMedia("local", template.id, {
			nodeId: node.id,
			target: "video",
			durationSec: 8,
		});
		const addCommand = dispatch.mock.calls[0]?.[1]?.[0] as {
			node: { kind: string; data: Record<string, unknown> };
		};
		expect(addCommand.node.kind).toBe("video-generator");
		expect(addCommand.node.data).toMatchObject({ prompt: "dialogue line", duration: 8 });
		const updated = result.story.nodes.find((candidate) => candidate.id === node.id);
		expect(updated?.media.kind).toBe("video");
		expect(updated?.media.durationMs).toBe(8000);
		expect(updated?.media.assetPath).toBe("output/gen-asset-1.mp4");
	});

	it("throws a localized noModel error when no generation model is available", async () => {
		const { runtime, listModels } = createRuntime();
		listModels.mockReturnValue([]);
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		await api.saveStory("local", template.id, template);
		await expect(
			api.generateNodeMedia("local", template.id, { nodeId: template.nodes[0]!.id, target: "image" }),
		).rejects.toThrow("interactive.studio.noModel");
	});

	it("batch generates missing media and skips nodes that already have the target media", async () => {
		const { runtime, runNode } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		const [hasImage, missing, alsoMissing] = template.nodes;
		for (const candidate of template.nodes) {
			candidate.media = { kind: "placeholder", durationMs: 8000 };
		}
		hasImage!.media = {
			kind: "image",
			url: "https://example.com/existing.png",
			durationMs: 5000,
			placeholderConfirmed: true,
		};
		await api.saveStory("local", template.id, template);

		const result = await api.batchGenerateMedia("local", template.id, {
			target: "image",
			onlyMissing: true,
		});
		expect(result.skippedNodeIds).toEqual([hasImage!.id]);
		expect(result.generatedNodeIds).toEqual([missing!.id, alsoMissing!.id]);
		expect(result.failedNodes).toEqual([]);
		expect(result.totalEstimatedCostUsd).toBe(0);
		expect(runNode).toHaveBeenCalledTimes(2);
		expect(result.story.nodes.find((node) => node.id === hasImage!.id)?.media.url).toBe(
			"https://example.com/existing.png",
		);
		expect(result.story.nodes.find((node) => node.id === missing!.id)?.media.url).toBe("data:preview/gen-asset-1");
		expect(result.story.nodes.find((node) => node.id === alsoMissing!.id)?.media.url).toBe(
			"data:preview/gen-asset-2",
		);
		const stored = await api.getStory("local", template.id);
		expect(stored.story.nodes.find((node) => node.id === missing!.id)?.media.url).toBe("data:preview/gen-asset-1");
	});

	it("records per-node batch failures without blocking the remaining nodes", async () => {
		const { runtime, runNodeFailures } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		const [first, second] = template.nodes;
		first!.title = "Broken Scene";
		second!.title = "Working Scene";
		first!.media = { kind: "placeholder", durationMs: 8000 };
		second!.media = { kind: "placeholder", durationMs: 8000 };
		runNodeFailures.add("Broken Scene");
		await api.saveStory("local", template.id, template);

		const result = await api.batchGenerateMedia("local", template.id, {
			target: "image",
			nodeIds: [first!.id, second!.id],
			onlyMissing: true,
		});
		expect(result.generatedNodeIds).toEqual([second!.id]);
		expect(result.failedNodes).toHaveLength(1);
		expect(result.failedNodes[0]?.nodeId).toBe(first!.id);
		expect(result.failedNodes[0]?.message).toContain("generation failed");
		expect(result.skippedNodeIds).toEqual([]);
		expect(result.story.nodes.find((node) => node.id === second!.id)?.media.url).toBe("data:preview/gen-asset-1");
	});

	it("links a scene to a real canvas node and reuses the existing link", async () => {
		const { runtime, project, dispatch } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		const node = template.nodes[0]!;
		node.title = "Rooftop";
		template.production = { imageModel: "provider-image/image-model-a" };
		await api.saveStory("local", template.id, template);

		const linked = await api.linkNodeToCanvas("local", template.id, { nodeId: node.id });
		expect(linked.created).toBe(true);
		expect(linked.canvasId).toBe("default");
		expect(linked.canvasNodeId).not.toContain("interactive-temp-");
		const canvasNode = project.graph.nodes.find((candidate) => candidate.id === linked.canvasNodeId);
		expect(canvasNode).toMatchObject({
			kind: "image-generator",
			name: "Rooftop",
		});
		expect(canvasNode?.data).toMatchObject({
			prompt: expect.any(String),
			aspectRatio: template.aspectRatio,
			providerId: "provider-image",
			modelId: "image-model-a",
		});
		expect(linked.story.nodes.find((candidate) => candidate.id === node.id)?.media.sourceCanvasNodeId).toBe(
			linked.canvasNodeId,
		);
		const persisted = await api.getStory("local", template.id);
		expect(persisted.story.nodes.find((candidate) => candidate.id === node.id)?.media.sourceCanvasNodeId).toBe(
			linked.canvasNodeId,
		);

		const addCallsBefore = dispatch.mock.calls.filter(
			(call) => (call[1]?.[0] as { type?: string } | undefined)?.type === "node.add",
		).length;
		const again = await api.linkNodeToCanvas("local", template.id, { nodeId: node.id });
		expect(again.created).toBe(false);
		expect(again.canvasNodeId).toBe(linked.canvasNodeId);
		const addCallsAfter = dispatch.mock.calls.filter(
			(call) => (call[1]?.[0] as { type?: string } | undefined)?.type === "node.add",
		).length;
		expect(addCallsAfter).toBe(addCallsBefore);
	});

	it("syncs canvas output back into the story and reports unlinked or empty nodes", async () => {
		const { runtime, project } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const template = createStoryFromTemplate("fork-road", { projectId: "local" });
		const node = template.nodes[0]!;
		const other = template.nodes[1]!;
		await api.saveStory("local", template.id, template);

		const unlinked = await api.syncNodeFromCanvas("local", template.id, { nodeId: other.id });
		expect(unlinked.synced).toBe(false);
		expect(unlinked.reason).toBe("interactive.studio.syncNotLinked");

		const linked = await api.linkNodeToCanvas("local", template.id, { nodeId: node.id });
		const noOutput = await api.syncNodeFromCanvas("local", template.id, { nodeId: node.id });
		expect(noOutput.synced).toBe(false);
		expect(noOutput.reason).toBe("interactive.studio.syncNoOutput");

		project.assets = [
			...project.assets,
			{
				id: "canvas-asset-1",
				kind: "video",
				name: "clip.mp4",
				mimeType: "video/mp4",
				filePath: "output/clip.mp4",
				duration: 6,
				createdAt: "2026-01-04T00:00:00.000Z",
			},
		];
		project.graph.nodes = project.graph.nodes.map((candidate) =>
			candidate.id === linked.canvasNodeId
				? { ...candidate, data: { ...candidate.data, assetId: "canvas-asset-1" } }
				: candidate,
		);
		const synced = await api.syncNodeFromCanvas("local", template.id, { nodeId: node.id });
		expect(synced.synced).toBe(true);
		expect(synced.mediaKind).toBe("video");
		expect(synced.report?.nodeId).toBe(node.id);
		expect(synced.story.nodes.find((candidate) => candidate.id === node.id)?.media).toMatchObject({
			kind: "video",
			url: "data:preview/canvas-asset-1",
			assetPath: "output/clip.mp4",
			durationMs: 6000,
			sourceCanvasNodeId: linked.canvasNodeId,
		});
		const persisted = await api.getStory("local", template.id);
		expect(persisted.story.nodes.find((candidate) => candidate.id === node.id)?.media.url).toBe(
			"data:preview/canvas-asset-1",
		);
	});

	it("imports new-model, wrapped and legacy manifests with fresh identity", async () => {
		const { runtime } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		const source = createStoryFromTemplate("fork-road", { projectId: "someone-else" });
		source.startNodeId = "missing-start";

		const imported = await api.importInteractiveManifest("local", {
			manifest: source,
			title: "Imported Title",
		});
		expect(imported.story.id).not.toBe(source.id);
		expect(imported.story.id.startsWith("story-")).toBe(true);
		expect(imported.story.title).toBe("Imported Title");
		expect(imported.story.projectId).toBe("local");
		expect(imported.story.sourceKind).toBe("import");
		expect(imported.story.startNodeId).toBe(imported.story.nodes[0]?.id);
		expect(imported.validation).toBeTruthy();

		const wrapped = await api.importInteractiveManifest("local", { manifest: { story: source } });
		expect(wrapped.story.title).toBe(source.title);

		const legacy = await api.importInteractiveManifest("local", { manifest: LEGACY_STORY });
		expect(legacy.story.id).not.toBe(LEGACY_STORY.id);
		expect(legacy.story.sourceKind).toBe("import");
		expect(legacy.story.projectId).toBe("local");
		expect(legacy.story.nodes).toHaveLength(2);
		expect(legacy.story.title).toBe("Legacy Story");
	});

	it("rejects invalid manifests with the localized error", async () => {
		const { runtime } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });
		await expect(
			api.importInteractiveManifest("local", { manifest: { foo: "bar" } }),
		).rejects.toThrow("interactive.studio.invalidManifest");
		await expect(
			api.importInteractiveManifest("local", { manifest: null }),
		).rejects.toThrow("interactive.studio.invalidManifest");
	});

	it("stamps the current project name on created, imported and saved stories", async () => {
		const { runtime, project } = createRuntime();
		project.workflow.title = "Live Project";
		const api = createLocalInteractiveApi(runtime, "C:/project", { translate: (key) => key });

		const created = await api.createStory("local", { mode: "blank", title: "Created Story" });
		expect(created.story.projectName).toBe("Live Project");

		const imported = await api.importInteractiveManifest("local", { manifest: LEGACY_STORY });
		expect(imported.story.projectName).toBe("Live Project");

		const legacyWithoutName = createStoryFromTemplate("fork-road", { projectId: "local" });
		await api.saveStory("local", legacyWithoutName.id, legacyWithoutName);
		const summaries = (await api.listProjectStories("local")).stories;
		expect(summaries.find((summary) => summary.id === created.story.id)?.projectName).toBe("Live Project");
		expect(summaries.find((summary) => summary.id === imported.story.id)?.projectName).toBe("Live Project");
		expect(summaries.find((summary) => summary.id === legacyWithoutName.id)?.projectName).toBe("Live Project");
	});

	it("lists the 7 upstream templates from the local api", () => {
		const { runtime } = createRuntime();
		const api = createLocalInteractiveApi(runtime, "C:/project");
		expect(api.listTemplates().templates).toHaveLength(7);
	});
});
