import catalog from "./upstream/catalog.json";
import type { CanvasEdge, CanvasNode, FeaturedCanvasCase } from "./featured-cases";

interface UpstreamCatalogEntry {
	id: string;
	titleZh: string;
	titleEn: string;
	subtitleZh: string;
	subtitleEn: string;
	badgeZh: string;
	badgeEn: string;
	category: string;
	kind: string;
	aspectRatio: string;
	nodeCount: number;
	estCost: string;
	durationLabel?: string;
	episodesLabel?: string;
	posterGradient: string;
	posterAccent: string;
	posterTagZh: string;
	posterTagEn: string;
	coverFile?: string;
	sampleVideo?: string;
	tags?: string[];
	author?: string;
	featured?: boolean;
	sourceUrl?: string;
	creationPrompt?: string;
	models?: string[];
	workflowMode?: "canvas" | "agent-remix";
	hasGraph?: boolean;
	previewNodes?: CanvasNode[];
}

type GraphModule = { nodes: CanvasNode[]; edges: CanvasEdge[] };

const graphLoaders = import.meta.glob("./upstream/graphs/*.json", {
	import: "default",
}) as Record<string, () => Promise<GraphModule>>;

const coverUrls = import.meta.glob("../assets/upstream-covers/*", {
	eager: true,
	query: "?url",
	import: "default",
}) as Record<string, string>;

function coverUrlFor(fileName: string | undefined): string | undefined {
	if (!fileName) return undefined;
	return coverUrls[`../assets/upstream-covers/${fileName}`];
}

function toFeaturedCase(entry: UpstreamCatalogEntry): FeaturedCanvasCase {
	const graphLoader = graphLoaders[`./upstream/graphs/${entry.id}.json`];
	const coverImage = coverUrlFor(entry.coverFile);
	const hasGraph = Boolean(entry.hasGraph && graphLoader);
	const base: FeaturedCanvasCase = {
		id: entry.id,
		category: entry.category as FeaturedCanvasCase["category"],
		kind: entry.kind,
		aspectRatio: entry.aspectRatio as FeaturedCanvasCase["aspectRatio"],
		titleZh: entry.titleZh,
		titleEn: entry.titleEn,
		subtitleZh: entry.subtitleZh,
		subtitleEn: entry.subtitleEn,
		badgeZh: entry.badgeZh,
		badgeEn: entry.badgeEn,
		nodeCount: entry.nodeCount,
		estCost: entry.estCost,
		posterGradient: entry.posterGradient,
		posterAccent: entry.posterAccent,
		posterTagZh: entry.posterTagZh,
		posterTagEn: entry.posterTagEn,
		coverPosition: "center center",
		...(coverImage ? { coverImage } : {}),
		...(coverImage && entry.sampleVideo ? { sample: { poster: coverImage, video: entry.sampleVideo } } : {}),
		...(entry.durationLabel ? { durationLabel: entry.durationLabel } : {}),
		...(entry.episodesLabel ? { episodesLabel: entry.episodesLabel } : {}),
		...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {}),
		...(entry.creationPrompt ? { creationPrompt: entry.creationPrompt } : {}),
		...(entry.models?.length ? { models: entry.models } : {}),
		...(entry.tags?.length ? { tags: entry.tags } : {}),
		...(entry.author ? { author: entry.author } : {}),
		...(entry.featured ? { featured: true } : {}),
		...(entry.workflowMode ? { workflowMode: entry.workflowMode } : {}),
		...(entry.previewNodes?.length ? { previewNodes: entry.previewNodes } : {}),
		hasBundle: hasGraph,
	};
	if (!hasGraph || !graphLoader) return base;
	return {
		...base,
		graphMedia: true,
		loadGraph: async () => {
			const graph = await graphLoader();
			return {
				nodes: graph.nodes.map((node) => ({ ...node, data: { ...(node.data ?? {}) } })),
				edges: graph.edges.map((edge) => ({ ...edge })),
			};
		},
	};
}

/** All visible templates imported from the upstream OpenTV Prism catalogue. */
export const UPSTREAM_TEMPLATE_CASES: FeaturedCanvasCase[] = (catalog as UpstreamCatalogEntry[]).map(toFeaturedCase);
