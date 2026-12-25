import tplAbCompare from "./template-workflows/tpl-ab-compare-h3-happywan.json";
import tplComicChangan from "./template-workflows/tpl-comic-changan-16x9.json";
import tplDigitalLipsync from "./template-workflows/tpl-digital-human-lipsync.json";
import tplShortDrama from "./template-workflows/tpl-short-drama-9x16.json";
import type { CanvasEdge, CanvasNode } from "./featured-cases";

export interface TemplateWorkflowGraph {
	nodes: CanvasNode[];
	edges: CanvasEdge[];
}

function toGraph(raw: {
	nodes: readonly CanvasNode[];
	edges: readonly CanvasEdge[];
}): TemplateWorkflowGraph {
	return {
		nodes: raw.nodes.map((node) => ({ ...node, data: { ...(node.data ?? {}) } })),
		edges: raw.edges.map((edge) => ({ ...edge })),
	};
}

export const TEMPLATE_WORKFLOWS = {
	"tpl-short-drama-9x16": toGraph(tplShortDrama),
	"tpl-comic-changan-16x9": toGraph(tplComicChangan),
	"tpl-ab-compare-h3-happywan": toGraph(tplAbCompare),
	"tpl-digital-human-lipsync": toGraph(tplDigitalLipsync),
} as const satisfies Record<string, TemplateWorkflowGraph>;

export type TemplateWorkflowId = keyof typeof TEMPLATE_WORKFLOWS;

export function getTemplateWorkflowGraph(id: TemplateWorkflowId): TemplateWorkflowGraph {
	const graph = TEMPLATE_WORKFLOWS[id];
	return {
		nodes: graph.nodes.map((node) => ({ ...node, data: { ...(node.data ?? {}) } })),
		edges: graph.edges.map((edge) => ({ ...edge })),
	};
}
