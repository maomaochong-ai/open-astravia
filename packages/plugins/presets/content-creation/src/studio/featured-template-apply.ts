import { resolveContentConnectionResult } from "../node/connections";
import { probeMediaMetrics } from "../node/media-probe";
import type { ContentProjectCommand } from "../project/commands";
import type {
	ContentAsset,
	ContentNode,
	ContentNodeData,
	ContentNodeKind,
	ContentProjectDocument,
} from "../project/types";
import { fromUpstreamNodeType, fromUpstreamScriptShot } from "../project/upstream-names";
import type { CanvasEdge, CanvasNode, FeaturedCanvasCase } from "./featured-cases";
import { assignTemplateMedia, templateMediaSetFor, type TemplateMediaKind } from "./template-media";

export function mapFeaturedNodeKind(type: string): ContentNodeKind {
	const key = type.toLowerCase();
	if (key === "text" || key === "director") return "prompt";
	const mapped = fromUpstreamNodeType(key);
	return mapped ?? "prompt";
}

export function resolveFeaturedTemplateGraph(
	item: FeaturedCanvasCase,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } | undefined {
	const built = item.buildGraph?.();
	if (built && built.nodes.length > 0) return built;
	if (item.nodes && item.nodes.length > 0) {
		return { nodes: item.nodes, edges: [] };
	}
	return undefined;
}

/** Resolve sync graphs or lazily load a large ported upstream template graph. */
export async function loadFeaturedTemplateGraph(
	item: FeaturedCanvasCase,
): Promise<{ nodes: CanvasNode[]; edges: CanvasEdge[] } | undefined> {
	const sync = resolveFeaturedTemplateGraph(item);
	if (sync) return sync;
	if (item.loadGraph) {
		const loaded = await item.loadGraph();
		return loaded.nodes.length > 0 ? loaded : undefined;
	}
	return undefined;
}

function parseModelString(raw: string | undefined): { providerId?: string; modelId?: string; modeId?: string } {
	const trimmed = raw?.trim();
	if (!trimmed) return {};
	const parts = trimmed.split("/").filter(Boolean);
	if (parts.length === 0) return {};
	if (parts.length === 1) return { modelId: parts[0] };
	if (parts.length === 2) return { providerId: parts[0], modelId: parts[1] };
	return { providerId: parts[0], modelId: parts[1], modeId: parts.slice(2).join("/") };
}

function mapNodeData(node: CanvasNode, kind: ContentNodeKind): ContentNodeData {
	const source = (node.data ?? {}) as Record<string, unknown>;
	const data: ContentNodeData = {};
	const prompt =
		typeof source.prompt === "string" && source.prompt.trim()
			? source.prompt
			: typeof source.dialogueText === "string" && source.dialogueText.trim()
				? source.dialogueText
				: undefined;
	if (prompt) data.prompt = prompt;
	if (typeof source.aspectRatio === "string") data.aspectRatio = source.aspectRatio;
	if (typeof source.resolution === "string") data.resolution = source.resolution;
	if (typeof source.durationSec === "number") data.duration = source.durationSec;
	const textLike = kind === "prompt" || kind === "script" || kind === "director";
	if (typeof source.model === "string") {
		if (textLike) {
			data.modelKey = source.model.trim() || undefined;
		} else {
			const model = parseModelString(source.model);
			if (model.providerId) data.providerId = model.providerId;
			if (model.modelId) data.modelId = model.modelId;
			if (model.modeId) data.modeId = model.modeId;
		}
	}
	if (textLike && typeof source.modelKey === "string" && source.modelKey.trim()) {
		data.modelKey = source.modelKey.trim();
	}
	if (typeof source.mode === "string" && !data.modeId && kind === "audio-generator") {
		data.modeId = source.mode;
	}
	if (typeof source.voiceId === "string") data.voice = source.voiceId;
	if (Array.isArray(source.scriptShots)) {
		const shots = source.scriptShots
			.map((raw, index) => fromUpstreamScriptShot(raw, index))
			.filter((shot): shot is NonNullable<typeof shot> => Boolean(shot));
		if (shots.length > 0) data.scriptShots = shots;
	}
	if (kind === "editor" && typeof source.aspectRatio === "string") data.aspectRatio = source.aspectRatio;
	return data;
}

/**
 * Template-native coordinates are preserved and shifted to the right of existing nodes so the
 * new sub-graph never overlaps the current canvas content.
 */
export interface FeaturedTemplateApplyOptions {
	/** Maps template-native node id → imported project asset id. */
	assetIdsByNodeId?: ReadonlyMap<string, string>;
	/** Remote assets created for ported upstream template nodes. */
	remoteAssetsByNodeId?: ReadonlyMap<string, ContentAsset>;
	/** Pre-resolved graph for lazily loaded upstream templates. */
	graph?: { nodes: CanvasNode[]; edges: CanvasEdge[] };
}

export function buildFeaturedTemplateCommands(
	project: Pick<ContentProjectDocument, "graph">,
	item: FeaturedCanvasCase,
	options: FeaturedTemplateApplyOptions = {},
): { commands: ContentProjectCommand[]; nodeCount: number; edgeCount: number } {
	const graph = options.graph ?? resolveFeaturedTemplateGraph(item);
	if (!graph || graph.nodes.length === 0) return { commands: [], nodeCount: 0, edgeCount: 0 };

	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	for (const node of graph.nodes) {
		minX = Math.min(minX, node.position.x);
		minY = Math.min(minY, node.position.y);
	}
	let existingMaxRight = Number.NEGATIVE_INFINITY;
	let existingTop = Number.POSITIVE_INFINITY;
	for (const node of project.graph.nodes ?? []) {
		const width = (node as { width?: number }).width ?? 280;
		existingMaxRight = Math.max(existingMaxRight, node.position.x + width);
		existingTop = Math.min(existingTop, node.position.y);
	}
	const hasExisting = (project.graph.nodes?.length ?? 0) > 0;
	const offsetX = hasExisting ? Math.round(existingMaxRight + 120 - minX) : 0;
	const offsetY = hasExisting ? Math.round(existingTop - minY) : 0;

	const existingIds = new Set((project.graph.nodes ?? []).map((node) => node.id));
	const existingEdgeIds = new Set((project.graph.edges ?? []).map((edge) => edge.id));
	const prefix = `tpl-${item.id}`;
	const usedIds = new Set<string>();
	const makeUniqueId = (base: string, taken: Set<string>): string => {
		let candidate = base;
		let suffix = 2;
		while (taken.has(candidate)) {
			candidate = `${base}-${suffix}`;
			suffix += 1;
		}
		taken.add(candidate);
		return candidate;
	};

	const idMap = new Map<string, string>();
	const commands: ContentProjectCommand[] = [];
	for (const asset of options.remoteAssetsByNodeId?.values() ?? []) {
		commands.push({ type: "asset.add", asset });
	}
	for (const node of graph.nodes) {
		const newId = makeUniqueId(`${prefix}-${node.id}`, new Set([...existingIds, ...usedIds]));
		usedIds.add(newId);
		idMap.set(node.id, newId);
	}
	for (const node of graph.nodes) {
		const newId = idMap.get(node.id) ?? node.id;
		const kind = mapFeaturedNodeKind(node.type);
		const label = typeof node.data?.label === "string" ? node.data.label : node.type;
		const data = mapNodeData(node, kind);
		if (data.scriptShots) {
			data.scriptShots = data.scriptShots.map((shot) => ({
				...shot,
				...(shot.imageNodeId
					? { imageNodeId: idMap.get(shot.imageNodeId) ?? shot.imageNodeId }
					: {}),
				...(shot.videoNodeId
					? { videoNodeId: idMap.get(shot.videoNodeId) ?? shot.videoNodeId }
					: {}),
				...(shot.audioNodeId
					? { audioNodeId: idMap.get(shot.audioNodeId) ?? shot.audioNodeId }
					: {}),
				...(shot.promptNodeId
					? { promptNodeId: idMap.get(shot.promptNodeId) ?? shot.promptNodeId }
					: {}),
			}));
		}
		const assetId = options.assetIdsByNodeId?.get(node.id) ?? options.remoteAssetsByNodeId?.get(node.id)?.id;
		if (
			assetId &&
			(kind === "image-generator" || kind === "video-generator" || kind === "audio-generator" || kind === "editor")
		) {
			data.assetId = assetId;
		}
		commands.push({
			type: "node.add",
			node: {
				id: newId,
				kind,
				name: label,
				position: {
					x: Math.round(node.position.x + offsetX),
					y: Math.round(node.position.y + offsetY),
				},
				data,
			},
		});
	}

	// Upstream template canvases can carry ports or types the local contract rejects; drop those
	// edges instead of letting one bad connection abort the whole template apply.
	const simulatedNodes: ContentNode[] = graph.nodes.map((node) => ({
		id: idMap.get(node.id) ?? node.id,
		kind: mapFeaturedNodeKind(node.type),
		name: "",
		purpose: "",
		position: { x: 0, y: 0 },
		status: "idle",
		data: {},
	}));
	const simulatedProject = {
		graph: { nodes: simulatedNodes, edges: [] },
	} as unknown as ContentProjectDocument;
	const simulatedById = new Map(simulatedNodes.map((node) => [node.id, node]));

	let edgeCount = 0;
	for (const edge of graph.edges ?? []) {
		const source = idMap.get(edge.source);
		const target = idMap.get(edge.target);
		if (!source || !target) continue;
		const sourceNode = simulatedById.get(source);
		const targetNode = simulatedById.get(target);
		if (!sourceNode || !targetNode) continue;
		const resolution = resolveContentConnectionResult(
			simulatedProject,
			sourceNode,
			targetNode,
			edge.sourceHandle,
			edge.targetHandle,
		);
		if (!resolution.ok) continue;
		const edgeId = makeUniqueId(`${prefix}-${edge.id}`, new Set([...existingEdgeIds, ...usedIds]));
		usedIds.add(edgeId);
		commands.push({
			type: "edge.connect",
			id: edgeId,
			source,
			target,
			...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
			...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
		});
		simulatedProject.graph.edges.push({
			id: edgeId,
			source,
			target,
			sourceHandle: resolution.connection.sourceHandle,
			targetHandle: resolution.connection.targetHandle,
		});
		edgeCount += 1;
	}

	return { commands, nodeCount: graph.nodes.length, edgeCount };
}

export function resolveStudioSampleId(
	remakeSampleId: string | undefined,
	samples: readonly { readonly id: string }[],
): string | undefined {
	if (!remakeSampleId) return undefined;
	const direct = samples.find((sample) => sample.id === remakeSampleId);
	if (direct) return direct.id;
	const stripped = remakeSampleId.replace(/^sample-/, "");
	const matched = samples.find((sample) => sample.id === stripped || `sample-${sample.id}` === remakeSampleId);
	return matched?.id;
}

export interface TemplateMediaImportFile {
	name: string;
	kind: TemplateMediaKind;
	mimeType: string;
	dataBase64: string;
	width?: number;
	height?: number;
	duration?: number;
}

export interface TemplateMediaImporter {
	importTemplateMediaAssets(
		cwd: string | null,
		files: ReadonlyArray<TemplateMediaImportFile>,
	): Promise<Record<string, string>>;
}

export interface PreparedFeaturedTemplateApply {
	commands: ContentProjectCommand[];
	nodeCount: number;
	edgeCount: number;
	mediaImportFailed: boolean;
	importedAssetCount: number;
}

/** Chunked byte → base64 conversion so large template videos do not overflow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunkSize = 0x8000;
	for (let index = 0; index < bytes.length; index += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
	}
	return btoa(binary);
}

type FetchLike = (input: string) => Promise<{
	ok: boolean;
	status?: number;
	arrayBuffer(): Promise<ArrayBuffer>;
}>;

function safeUniqueName(base: string, used: Set<string>): string {
	let candidate = base || "template-media";
	let suffix = 2;
	while (used.has(candidate)) {
		const dot = candidate.lastIndexOf(".");
		candidate =
			dot > 0 ? `${base.slice(0, dot)}-${suffix}${base.slice(dot)}` : `${base}-${suffix}`;
		suffix += 1;
	}
	used.add(candidate);
	return candidate;
}

/**
 * Resolve a template graph into canvas commands, importing the node media static assets as
 * project assets first. Fetch/import failures fall back to a media-less apply instead of blocking.
 */
export async function prepareFeaturedTemplateCommands(
	project: Pick<ContentProjectDocument, "graph">,
	item: FeaturedCanvasCase,
	runtime: TemplateMediaImporter,
	cwd: string | null,
	fetchImpl: FetchLike = (input) => fetch(input),
): Promise<PreparedFeaturedTemplateApply> {
	const graph = await loadFeaturedTemplateGraph(item);
	if (!graph) {
		const base = buildFeaturedTemplateCommands(project, item);
		return { ...base, mediaImportFailed: false, importedAssetCount: 0 };
	}
	const assigned = assignTemplateMedia(graph, templateMediaSetFor(item));
	const assetIdsByNodeId = new Map<string, string>();
	const remoteAssetsByNodeId = new Map<string, ContentAsset>();
	const createdAt = new Date().toISOString();
	for (const [nodeId, media] of assigned) {
		if (!media.remote) continue;
		remoteAssetsByNodeId.set(nodeId, {
			id: crypto.randomUUID(),
			kind: media.kind,
			name: media.name,
			mimeType: media.mimeType,
			remoteUrl: media.url,
			createdAt,
		});
	}
	let mediaImportFailed = false;
	let importedAssetCount = 0;

	const hasBlobMedia = [...assigned.values()].some((media) => !media.remote);
	if (hasBlobMedia && typeof runtime.importTemplateMediaAssets === "function") {
		const filesByUrl = new Map<string, TemplateMediaImportFile>();
		const nameByUrl = new Map<string, string>();
		const usedNames = new Set<string>();
		for (const media of assigned.values()) {
			if (media.remote) continue;
			const existingName = nameByUrl.get(media.url);
			if (existingName) continue;
			const name = safeUniqueName(media.name, usedNames);
			nameByUrl.set(media.url, name);
			filesByUrl.set(media.url, {
				name,
				kind: media.kind,
				mimeType: media.mimeType,
				dataBase64: "",
			});
		}
		try {
			const loaded: TemplateMediaImportFile[] = [];
			for (const [url, file] of filesByUrl) {
				const response = await fetchImpl(url);
				if (!response.ok) throw new Error(`Failed to fetch template media: ${url}`);
				const buffer = await response.arrayBuffer();
				const metrics = await probeMediaMetrics(new Blob([buffer], { type: file.mimeType }), file.mimeType);
				loaded.push({ ...file, dataBase64: bytesToBase64(new Uint8Array(buffer)), ...metrics });
			}
			const idByName = await runtime.importTemplateMediaAssets(cwd, loaded);
			importedAssetCount = Object.keys(idByName).length;
			for (const [nodeId, media] of assigned) {
				if (media.remote) continue;
				const name = nameByUrl.get(media.url);
				const assetId = name ? idByName[name] : undefined;
				if (assetId) assetIdsByNodeId.set(nodeId, assetId);
			}
		} catch {
			mediaImportFailed = true;
			assetIdsByNodeId.clear();
		}
	}

	const built = buildFeaturedTemplateCommands(project, item, {
		assetIdsByNodeId,
		remoteAssetsByNodeId,
		graph,
	});
	return {
		...built,
		mediaImportFailed,
		importedAssetCount: importedAssetCount + remoteAssetsByNodeId.size,
	};
}
