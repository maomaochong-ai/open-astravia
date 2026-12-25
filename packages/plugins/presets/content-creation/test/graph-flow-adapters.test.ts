import { describe, expect, it } from "vitest";
import { CONTENT_FLOW_SOURCE_HANDLE_ID, CONTENT_FLOW_TARGET_HANDLE_ID } from "../src/canvas/flow-handles";
import { resolveContentFlowConnection, toContentFlowEdges, toContentFlowNodes } from "../src/canvas/graph-flow-adapters";
import { applyContentProjectCommands } from "../src/project/commands";
import { createContentProject } from "../src/project/types";

describe("content graph flow adapters", () => {
	it("renders typed domain edges through the centered visual handles", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "prompt", kind: "prompt", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "video", kind: "video-generator", position: { x: 300, y: 0 } } },
			{ type: "edge.connect", source: "prompt", target: "video" },
		]);

		expect(project.graph.edges[0]).toMatchObject({ sourceHandle: "text", targetHandle: "prompt" });
		expect(toContentFlowEdges(project)[0]).toMatchObject({
			sourceHandle: CONTENT_FLOW_SOURCE_HANDLE_ID,
			targetHandle: CONTENT_FLOW_TARGET_HANDLE_ID,
		});
	});

	it("uses upstream empty-state sizes until a node has content", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "prompt-empty", kind: "prompt", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "prompt-text", kind: "prompt", position: { x: 0, y: 0 }, data: { prompt: "hello" } } },
			{ type: "node.add", node: { id: "audio-empty", kind: "audio-generator", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "audio-ready", kind: "audio-generator", position: { x: 0, y: 0 }, data: { assetId: "a1" } } },
			{ type: "node.add", node: { id: "image-empty", kind: "image-generator", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "video-empty", kind: "video-generator", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "editor-empty", kind: "editor", position: { x: 0, y: 0 } } },
		]);
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
		};
		const nodes = new Map(toContentFlowNodes(project, [], actions, new Map()).map((node) => [node.id, node]));
		expect({ width: nodes.get("prompt-empty")?.width, height: nodes.get("prompt-empty")?.height }).toEqual({ width: 292, height: 248 });
		expect({ width: nodes.get("prompt-text")?.width, height: nodes.get("prompt-text")?.height }).toEqual({ width: 380, height: 248 });
		expect({ width: nodes.get("audio-empty")?.width, height: nodes.get("audio-empty")?.height }).toEqual({ width: 292, height: 248 });
		expect({ width: nodes.get("audio-ready")?.width, height: nodes.get("audio-ready")?.height }).toEqual({ width: 400, height: 248 });
		expect({ width: nodes.get("image-empty")?.width, height: nodes.get("image-empty")?.height }).toEqual({ width: 420, height: 263 });
		expect({ width: nodes.get("video-empty")?.width, height: nodes.get("video-empty")?.height }).toEqual({ width: 320, height: 320 });
		expect({ width: nodes.get("editor-empty")?.width, height: nodes.get("editor-empty")?.height }).toEqual({ width: 400, height: 260 });
	});

	it("derives generation takes from succeeded jobs for media nodes", () => {
		const base = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "img", kind: "image-generator", position: { x: 0, y: 0 } } },
		]);
		const project = {
			...base,
			assets: [
				{ id: "a1", kind: "image" as const, name: "1.png", mimeType: "image/png", createdAt: "2026-01-01T00:00:00Z" },
				{ id: "a2", kind: "image" as const, name: "2.png", mimeType: "image/png", createdAt: "2026-01-01T00:01:00Z" },
			],
			jobs: [
				{ id: "j1", nodeId: "img", provider: "p", model: "m", status: "succeeded" as const, progress: 1, assetId: "a1", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
				{ id: "j2", nodeId: "img", provider: "p", model: "m", status: "succeeded" as const, progress: 1, assetId: "a2", createdAt: "2026-01-01T00:01:00Z", updatedAt: "2026-01-01T00:01:00Z" },
			],
		};
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
		};
		const nodes = toContentFlowNodes(project, [], actions, new Map());
		expect(nodes[0]?.data.generationTakes?.map((take) => take.assetId)).toEqual(["a1", "a2"]);
	});

	it("leaves unnamed nodes to the localized kind fallback and refits auto-sized images to asset ratio", () => {
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
		};
		const base = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "img", kind: "image-generator", position: { x: 0, y: 0 }, data: { assetId: "a-img" } } },
		]);
		const project = {
			...base,
			assets: [
				{
					id: "a-img",
					kind: "image" as const,
					name: "wide.png",
					mimeType: "image/png",
					width: 1920,
					height: 1080,
					createdAt: "2026-01-01T00:00:00.000Z",
				},
			],
			graph: {
				...base.graph,
				// Stale persisted auto size from the empty/config ratio must not win over the asset ratio.
				nodes: base.graph.nodes.map((node) => ({ ...node, width: 420, height: 263 })),
			},
		};
		const flow = toContentFlowNodes(project, [], actions, new Map())[0]!;
		expect(flow.data.name).toBe("");
		expect({ width: flow.width, height: flow.height }).toEqual({ width: 344, height: 194 });
	});

	it("recomputes automatic sizes when a node switches between empty and content, but keeps manual resizes", () => {
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
		};
		const emptyProject = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "prompt", kind: "prompt", position: { x: 0, y: 0 } } },
		]);
		expect(emptyProject.graph.nodes[0]?.width).toBe(292);

		const withText = applyContentProjectCommands(emptyProject, [
			{ type: "node.update", nodeId: "prompt", data: { prompt: "hello" } as never },
		]);
		expect(toContentFlowNodes(withText, [], actions, new Map())[0]?.width).toBe(380);

		const cleared = applyContentProjectCommands(withText, [
			{ type: "node.update", nodeId: "prompt", data: { prompt: "" } as never },
		]);
		expect(toContentFlowNodes(cleared, [], actions, new Map())[0]?.width).toBe(292);

		const resized = applyContentProjectCommands(withText, [
			{ type: "node.resize", nodeId: "prompt", width: 500, height: 300 },
			{ type: "node.update", nodeId: "prompt", data: { prompt: "" } as never },
		]);
		expect(resized.graph.nodes[0]?.manualSize).toBe(true);
		const resolved = toContentFlowNodes(resized, [], actions, new Map())[0];
		expect({ width: resolved?.width, height: resolved?.height }).toEqual({ width: 500, height: 300 });

		const automaticAgain = applyContentProjectCommands(resized, [
			{ type: "node.resize", nodeId: "prompt", width: 380, height: 248, automatic: true },
		]);
		expect(automaticAgain.graph.nodes[0]?.manualSize).toBeUndefined();
		expect(toContentFlowNodes(automaticAgain, [], actions, new Map())[0]?.width).toBe(292);
	});

	it("attaches project entities to director and script nodes and forwards script actions", async () => {
		const scriptCalls: Array<[string, string, string, unknown]> = [];
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
			onScriptAction: async (nodeId: string, action: string, prompt: string, options?: unknown) => {
				scriptCalls.push([nodeId, action, prompt, options]);
			},
		};
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "director", kind: "director", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "script", kind: "script", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "prompt", kind: "prompt", position: { x: 0, y: 0 } } },
		]);
		const entities = [
			{ id: "ent-1", name: "Lin", kind: "character" as const, description: "Lead", visualPrompt: "portrait" },
		];
		const nodes = new Map(
			toContentFlowNodes(project, [], actions, new Map(), entities).map((node) => [node.id, node]),
		);
		expect(nodes.get("director")?.data.entities).toEqual(entities);
		expect(nodes.get("script")?.data.entities).toEqual(entities);
		expect(nodes.get("prompt")?.data.entities).toBeUndefined();
		await nodes.get("script")?.data.onScriptAction?.("generate", "雨夜", { modelKey: "m" });
		expect(scriptCalls).toEqual([["script", "generate", "雨夜", { modelKey: "m" }]]);
	});

	it("uses measured automatic heights for director nodes and exposes the auto-height callback", () => {
		const autoResizeCalls: Array<[string, number, number]> = [];
		const onAutoResize = (...args: [string, number, number]) => {
			autoResizeCalls.push(args);
		};
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onAutoResize,
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
		};
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "director", kind: "director", position: { x: 0, y: 0 } } },
			{ type: "node.resize", nodeId: "director", width: 440, height: 196, automatic: true },
		]);
		const [node] = toContentFlowNodes(project, [], actions, new Map());
		expect({ width: node?.width, height: node?.height }).toEqual({ width: 440, height: 196 });
		expect(node?.data.manualSize).toBe(false);
		expect(typeof node?.data.onAutoResizeHeight).toBe("function");
		(node?.data.onAutoResizeHeight as (height: number) => void)(214);
		expect(autoResizeCalls).toEqual([["director", 440, 214]]);
	});

	it("keeps auto-measured script heights while deriving width from empty/content state", () => {
		const autoResizeCalls: Array<[string, number, number]> = [];
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onAutoResize: (...args: [string, number, number]) => {
				autoResizeCalls.push(args);
			},
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
		};
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "script-empty", kind: "script", position: { x: 0, y: 0 } } },
			{
				type: "node.add",
				node: { id: "script-text", kind: "script", position: { x: 400, y: 0 }, data: { prompt: "雨夜" } },
			},
			{ type: "node.resize", nodeId: "script-empty", width: 292, height: 268, automatic: true },
			{ type: "node.resize", nodeId: "script-text", width: 440, height: 340, automatic: true },
		]);
		const nodes = new Map(toContentFlowNodes(project, [], actions, new Map()).map((node) => [node.id, node]));
		expect({ width: nodes.get("script-empty")?.width, height: nodes.get("script-empty")?.height }).toEqual({
			width: 292,
			height: 268,
		});
		expect({ width: nodes.get("script-text")?.width, height: nodes.get("script-text")?.height }).toEqual({
			width: 440,
			height: 340,
		});
		(nodes.get("script-text")?.data.onAutoResizeHeight as (height: number) => void)(360);
		expect(autoResizeCalls).toEqual([["script-text", 440, 360]]);
	});

	it("auto-sizes rich empty prompt and audio nodes while keeping content sizes fixed", () => {
		const autoResizeCalls: Array<[string, number, number]> = [];
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onAutoResize: (...args: [string, number, number]) => {
				autoResizeCalls.push(args);
			},
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
		};
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "prompt-empty", kind: "prompt", position: { x: 0, y: 0 } } },
			{
				type: "node.add",
				node: { id: "prompt-text", kind: "prompt", position: { x: 400, y: 0 }, data: { prompt: "hello" } },
			},
			{ type: "node.add", node: { id: "audio-empty", kind: "audio-generator", position: { x: 800, y: 0 } } },
			{ type: "node.resize", nodeId: "prompt-empty", width: 292, height: 268, automatic: true },
			{ type: "node.resize", nodeId: "prompt-text", width: 380, height: 268, automatic: true },
			{ type: "node.resize", nodeId: "audio-empty", width: 292, height: 262, automatic: true },
		]);
		const nodes = new Map(toContentFlowNodes(project, [], actions, new Map()).map((node) => [node.id, node]));
		expect({ width: nodes.get("prompt-empty")?.width, height: nodes.get("prompt-empty")?.height }).toEqual({
			width: 292,
			height: 268,
		});
		expect({ width: nodes.get("prompt-text")?.width, height: nodes.get("prompt-text")?.height }).toEqual({
			width: 380,
			height: 248,
		});
		expect({ width: nodes.get("audio-empty")?.width, height: nodes.get("audio-empty")?.height }).toEqual({
			width: 292,
			height: 262,
		});
		expect(typeof nodes.get("prompt-empty")?.data.onAutoResizeHeight).toBe("function");
		expect(nodes.get("prompt-text")?.data.onAutoResizeHeight).toBeUndefined();
		expect(typeof nodes.get("audio-empty")?.data.onAutoResizeHeight).toBe("function");
		(nodes.get("prompt-empty")?.data.onAutoResizeHeight as (height: number) => void)(272);
		expect(autoResizeCalls).toEqual([["prompt-empty", 292, 272]]);
	});

	it("infers compatible typed ports from a visual node-to-node connection", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "prompt", kind: "prompt", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "video", kind: "video-generator", position: { x: 300, y: 0 } } },
		]);

		expect(resolveContentFlowConnection(project, { source: "prompt", target: "video" })).toEqual({
			sourceHandle: "text",
			targetHandle: "prompt",
		});
	});
});
