import { describe, expect, it, vi } from "vitest";
import { FEATURED_CANVAS_CASES } from "../src/studio/featured-cases";
import {
	buildFeaturedTemplateCommands,
	loadFeaturedTemplateGraph,
	prepareFeaturedTemplateCommands,
} from "../src/studio/featured-template-apply";
import { assignTemplateMedia, templateMediaSetFor } from "../src/studio/template-media";
import { applyContentProjectCommands } from "../src/project/commands";
import { serializeContentProject } from "../src/project/serialize-project";
import { hydrateContentProject } from "../src/project/hydrate-project";
import { toContentFlowNodes, type ContentNodeActions } from "../src/canvas/graph-flow-adapters";
import { createDefaultContentNodeData } from "../src/node/definitions";
import { createContentProject, type ContentAsset, type ContentProjectDocument } from "../src/project/types";

function emptyProject(): ContentProjectDocument {
	return createContentProject(null);
}

function graphCase(id: string) {
	const item = FEATURED_CANVAS_CASES.find((candidate) => candidate.id === id);
	if (!item) throw new Error(`missing template ${id}`);
	return item;
}

const SMALL_UPSTREAM_TEMPLATE = "canvas-reczz28lmmpCC6od"; // 8-node 赛博修仙

describe("upstream template catalogue", () => {
	it("keeps graph metadata and preview nodes without loading every graph eagerly", () => {
		const items = FEATURED_CANVAS_CASES.filter((item) => item.loadGraph);
		expect(items.length).toBe(112);
		for (const item of items) {
			expect(item.loadGraph, item.id).toBeTypeOf("function");
			expect(item.previewNodes?.length, item.id).toBeGreaterThan(0);
			expect(item.graphMedia).toBe(true);
			expect(item.hasBundle).toBe(true);
		}
	});

	it("loads a ported template graph with remote node media and valid node kinds", async () => {
		const item = graphCase(SMALL_UPSTREAM_TEMPLATE);
		const graph = await loadFeaturedTemplateGraph(item);
		expect(graph?.nodes.length).toBeGreaterThan(8);
		const withMedia = graph!.nodes.filter((node) => typeof node.data?.mediaUrl === "string");
		expect(withMedia.length).toBeGreaterThan(0);
		for (const node of withMedia) {
			expect(node.data?.mediaUrl).toMatch(/^https:\/\//);
			expect(["image", "video", "audio"]).toContain(node.data?.mediaKind);
		}
		const assigned = assignTemplateMedia(graph!, templateMediaSetFor(item));
		for (const node of withMedia) {
			const media = assigned.get(node.id);
			expect(media?.remote, node.id).toBe(true);
			expect(media?.url, node.id).toBe(node.data?.mediaUrl);
		}
	});

	it("streams template node media as remote assets instead of fetching blobs", async () => {
		const item = graphCase(SMALL_UPSTREAM_TEMPLATE);
		const imported = vi.fn(async () => ({}));
		const fetchImpl = vi.fn(async () => {
			throw new Error("must not fetch remote template media");
		});
		const prepared = await prepareFeaturedTemplateCommands(
			emptyProject(),
			item,
			{ importTemplateMediaAssets: imported },
			"C:/project",
			fetchImpl,
		);
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(imported).not.toHaveBeenCalled();
		expect(prepared.mediaImportFailed).toBe(false);
		const assetCommands = prepared.commands.filter((command) => command.type === "asset.add");
		expect(assetCommands.length).toBeGreaterThan(0);
		for (const command of assetCommands) {
			if (command.type !== "asset.add") continue;
			expect(command.asset.remoteUrl).toMatch(/^https:\/\//);
			expect(command.asset.blobId).toBeUndefined();
		}
		const nodeCommands = prepared.commands.filter((command) => command.type === "node.add");
		const mediaNodes = nodeCommands.filter(
			(command) => command.type === "node.add" && command.node.kind !== "prompt",
		);
		for (const command of mediaNodes) {
			if (command.type !== "node.add") continue;
			const asset = assetCommands.find(
				(candidate) =>
					candidate.type === "asset.add" && candidate.asset.id === command.node.data?.assetId,
			);
			expect(asset, command.node.name).toBeTruthy();
		}
	});

	it("applies every ported upstream template graph through the real command pipeline", async () => {
		const items = FEATURED_CANVAS_CASES.filter((item) => item.loadGraph);
		let totalNodes = 0;
		let totalEdges = 0;
		for (const item of items) {
			const base = emptyProject();
			const prepared = await prepareFeaturedTemplateCommands(
				base,
				item,
				{ importTemplateMediaAssets: vi.fn(async () => ({})) },
				null,
			);
			const next = applyContentProjectCommands(base, prepared.commands);
			expect(next.graph.nodes, item.id).toHaveLength(prepared.nodeCount);
			expect(next.assets, item.id).toHaveLength(prepared.importedAssetCount);
			totalNodes += next.graph.nodes.length;
			totalEdges += next.graph.edges.length;
		}
		expect(items).toHaveLength(112);
		expect(totalNodes).toBe(4898);
		expect(totalEdges).toBeGreaterThan(1000);
	}, 30_000);
});

describe("remote template assets", () => {
	it("round-trips remote asset sources through project persistence", async () => {
		const item = graphCase(SMALL_UPSTREAM_TEMPLATE);
		const prepared = await prepareFeaturedTemplateCommands(
			emptyProject(),
			item,
			{ importTemplateMediaAssets: vi.fn(async () => ({})) },
			null,
		);
		const project = applyContentProjectCommands(emptyProject(), prepared.commands);
		const serialized = serializeContentProject(project);
		const remote = serialized.assets.find((asset) => asset.source.storage === "remote");
		expect(remote).toBeTruthy();
		if (!remote || remote.source.storage !== "remote") return;
		const hydrated = hydrateContentProject(serialized, null, {
			schemaVersion: 1,
			projectId: serialized.projectId,
			updatedAt: serialized.updatedAt,
			jobs: [],
			nodeStatuses: {},
		});
		const restored = hydrated.assets.find((asset) => asset.id === remote.id);
		expect(restored?.remoteUrl).toBe(remote.source.url);
	});

	it("adds remote assets before their nodes in the apply command batch", async () => {
		const item = graphCase(SMALL_UPSTREAM_TEMPLATE);
		const prepared = await prepareFeaturedTemplateCommands(
			emptyProject(),
			item,
			{ importTemplateMediaAssets: vi.fn(async () => ({})) },
			null,
		);
		const firstNodeIndex = prepared.commands.findIndex((command) => command.type === "node.add");
		const lastAssetIndex = prepared.commands.reduce(
			(index, command, current) => (command.type === "asset.add" ? current : index),
			-1,
		);
		expect(lastAssetIndex).toBeGreaterThanOrEqual(0);
		expect(lastAssetIndex).toBeLessThan(firstNodeIndex);
	});
});

describe("media node sizing without stored asset dimensions", () => {
	function actions(): ContentNodeActions {
		return {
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
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onToggleLock: () => undefined,
		};
	}

	function mediaProject(asset: Partial<ContentAsset>): ContentProjectDocument {
		const project = emptyProject();
		const data = createDefaultContentNodeData("image-generator", { assetId: "asset-1", aspectRatio: "9:16" });
		project.graph.nodes.push({
			id: "image-node",
			kind: "image-generator",
			name: "Image",
			purpose: "",
			position: { x: 0, y: 0 },
			width: 344,
			height: 194,
			status: "idle",
			data,
		});
		project.assets.push({
			id: "asset-1",
			kind: "image",
			name: "shot.png",
			mimeType: "image/png",
			createdAt: new Date().toISOString(),
			...asset,
		});
		return project;
	}

	it("keeps the last measured node size until the asset reports its dimensions", () => {
		const project = mediaProject({ blobId: "blob-1" });
		const [node] = toContentFlowNodes(project, [], actions(), new Map());
		expect({ width: node?.width, height: node?.height }).toEqual({ width: 344, height: 194 });
	});

	it("refits the node to the asset ratio as soon as dimensions are recorded", () => {
		const project = mediaProject({ blobId: "blob-1", width: 1280, height: 720 });
		const [node] = toContentFlowNodes(project, [], actions(), new Map());
		const expectedWidth = 344;
		expect(node?.width).toBe(expectedWidth);
		expect(node?.height).toBe(Math.round(expectedWidth / (1280 / 720)));
	});

	it("round-trips the editor aspect ratio and persists the media-measured size", () => {
		const item = graphCase(SMALL_UPSTREAM_TEMPLATE);
		return (async () => {
			const prepared = await prepareFeaturedTemplateCommands(
				emptyProject(),
				item,
				{ importTemplateMediaAssets: vi.fn(async () => ({})) },
				null,
			);
			const project = applyContentProjectCommands(emptyProject(), prepared.commands);
			const editor = project.graph.nodes.find((node) => node.kind === "editor");
			expect(editor?.data.aspectRatio).toBeTruthy();
			const serialized = serializeContentProject(project);
			const hydrated = hydrateContentProject(serialized, null, {
				schemaVersion: 1,
				projectId: serialized.projectId,
				updatedAt: serialized.updatedAt,
				jobs: [],
				nodeStatuses: {},
			});
			const restoredEditor = hydrated.graph.nodes.find((node) => node.kind === "editor");
			expect(restoredEditor?.data.aspectRatio).toBe(editor?.data.aspectRatio);
			// Without stored asset dimensions the persisted measured size wins until media reports itself.
			restoredEditor!.width = 344;
			restoredEditor!.height = 194;
			const [flowNode] = toContentFlowNodes(hydrated, [], actions(), new Map()).filter(
				(node) => node.id === restoredEditor!.id,
			);
			expect({ width: flowNode?.width, height: flowNode?.height }).toEqual({ width: 344, height: 194 });
		})();
	});

	it("sizes a template editor node to its output aspect ratio so the film fills the card", () => {
		const project = emptyProject();
		project.graph.nodes.push({
			id: "editor-node",
			kind: "editor",
			name: "成片",
			purpose: "",
			position: { x: 0, y: 0 },
			status: "idle",
			data: createDefaultContentNodeData("editor", { aspectRatio: "16:9", assetId: "asset-final" }),
		});
		project.assets.push({
			id: "asset-final",
			kind: "video",
			name: "final.mp4",
			mimeType: "video/mp4",
			remoteUrl: "https://example.invalid/final.mp4",
			createdAt: new Date().toISOString(),
		});
		const [node] = toContentFlowNodes(project, [], actions(), new Map());
		expect({ width: node?.width, height: node?.height }).toEqual({ width: 344, height: 194 });
	});

	it("still prefers the measured aspect-ratio size for a node without a persisted size", () => {
		const project = mediaProject({ blobId: "blob-1" });
		project.graph.nodes[0]!.width = undefined;
		project.graph.nodes[0]!.height = undefined;
		const [node] = toContentFlowNodes(project, [], actions(), new Map());
		expect({ width: node?.width, height: node?.height }).toEqual({ width: 236, height: 420 });
	});
});

describe("bounded media probing for uploads", () => {
	it("skips unreadable files and keeps the rest of a batch", async () => {
		const { createImportedMediaFileBatch } = await import("../src/node/imported-media-file");
		const probe = await import("../src/node/media-probe");
		const spy = vi.spyOn(probe, "probeMediaMetrics");
		spy.mockImplementation(async (blob: Blob) => {
			if ((blob as File).name === "broken.png") throw new Error("decode failed");
			return { width: 100, height: 50 };
		});
		try {
			const files = [
				new File([new Uint8Array([1])], "a.png", { type: "image/png" }),
				new File([new Uint8Array([2])], "broken.png", { type: "image/png" }),
				new File([new Uint8Array([3])], "b.mp4", { type: "video/mp4" }),
			];
			const { imported, failed } = await createImportedMediaFileBatch(files);
			expect(imported.map((file) => file.name)).toEqual(["a.png", "b.mp4"]);
			expect(failed.map((entry) => entry.name)).toEqual(["broken.png"]);
			expect(imported[0]).toMatchObject({ width: 100, height: 50 });
		} finally {
			spy.mockRestore();
		}
	});
});
