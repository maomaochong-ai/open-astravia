import type {
	ContentAsset,
	ContentNode,
	ContentNodeData,
	ContentNodeInputBinding,
	ContentProjectDocument,
} from "../project/types";
import { isContentInputBindingAvailable } from "./material-assets";
import {
	contentPromptOutputTextFromData,
	contentPromptTextFromData,
	listContentPromptBindingIds,
	listContentPromptSourceNodeIds,
} from "./prompt-document";

export const PROMPT_REFERENCE_SLOT_ID = "promptReferences";

export interface ContentPromptReference {
	binding: ContentNodeInputBinding;
	asset: ContentAsset;
}

export interface ConnectedPromptSource {
	nodeId: string;
	label?: string;
	prompt: string;
	references: readonly ContentPromptReference[];
}

export function listContentPromptReferences(
	project: ContentProjectDocument,
	node: Pick<ContentNode, "id" | "data">,
): ContentPromptReference[] {
	const bindings = node.data.promptDocument
		? listContentPromptBindingIds(node.data.promptDocument).flatMap((bindingId) => {
				const binding = node.data.inputs?.find((candidate) => candidate.id === bindingId);
				return binding ? [binding] : [];
			})
		: (node.data.inputs ?? []);
	return bindings.flatMap((binding) => {
		if (!isContentInputBindingAvailable(project, node.id, binding)) return [];
		const asset = project.assets.find((candidate) => candidate.id === binding.assetId);
		return asset ? [{ binding, asset }] : [];
	});
}

export function listConnectedPromptSources(
	project: ContentProjectDocument,
	targetNodeId: string,
): ConnectedPromptSource[] {
	const targetNode = project.graph.nodes.find((node) => node.id === targetNodeId);
	// Upstream DirectorNode collects text-like inputs from every incoming edge regardless of handle id.
	const acceptAnyHandle = targetNode?.kind === "director";
	const seen = new Set<string>();
	const sources: ConnectedPromptSource[] = [];
	for (const edge of project.graph.edges) {
		if (edge.target !== targetNodeId) continue;
		if (!acceptAnyHandle && edge.targetHandle !== "prompt") continue;
		if (seen.has(edge.source)) continue;
		const source = project.graph.nodes.find(
			(node) =>
				node.id === edge.source &&
				(node.kind === "prompt" || node.kind === "script" || node.kind === "director"),
		);
		if (!source) continue;
		seen.add(source.id);
		sources.push({
			nodeId: source.id,
			label: source.name,
			prompt: contentPromptOutputTextFromData(source.data),
			references: listContentPromptReferences(project, source),
		});
	}
	return sources;
}

export function resolveConnectedPromptSource(
	sources: readonly ConnectedPromptSource[],
	data: ContentNodeData,
): ConnectedPromptSource | null {
	return resolveConnectedPromptSources(sources, data)[0] ?? null;
}

export function resolveConnectedPromptSources(
	sources: readonly ConnectedPromptSource[],
	data: ContentNodeData,
): ConnectedPromptSource[] {
	if (data.promptDocument) {
		return listContentPromptSourceNodeIds(data.promptDocument).flatMap((sourceNodeId) => {
			const source = sources.find((candidate) => candidate.nodeId === sourceNodeId);
			return source ? [source] : [];
		});
	}
	if (data.promptSourceNodeId === null) return [];
	if (data.promptSourceNodeId) {
		const source = sources.find((candidate) => candidate.nodeId === data.promptSourceNodeId);
		return source ? [source] : [];
	}
	if (contentPromptTextFromData(data)) return [];
	return sources[0] ? [sources[0]] : [];
}

/** Effective prompt a node executes with: generator doc resolution, or text-node fallback chain. */
export function resolveNodeExecutionPrompt(
	project: ContentProjectDocument,
	node: Pick<ContentNode, "id" | "kind" | "data">,
): string {
	const connected = listConnectedPromptSources(project, node.id);
	if (
		node.kind === "image-generator" ||
		node.kind === "video-generator" ||
		node.kind === "audio-generator"
	) {
		return resolveContentPrompt(connected, node.data).trim();
	}
	const local = node.data.prompt?.trim() ?? "";
	if (local) return local;
	if (node.kind === "director") {
		const output = node.data.outputText?.trim() ?? "";
		if (output) return output;
	}
	return connected
		.map((source) => source.prompt.trim())
		.filter(Boolean)
		.join("\n\n");
}

export function resolveContentPrompt(
	sources: readonly ConnectedPromptSource[],
	data: ContentNodeData,
): string {
	if (data.promptDocument) {
		return data.promptDocument.segments
			.flatMap((segment) => {
				if (segment.type === "text") return [segment.text];
				if (segment.type === "asset-reference") {
					const token = contentMediaReferenceToken(data, segment.bindingId);
					return token ? [token] : [];
				}
				return [sources.find((source) => source.nodeId === segment.sourceNodeId)?.prompt ?? ""];
			})
			.join("")
			.trim();
	}
	return resolveConnectedPromptSource(sources, data)?.prompt.trim() ?? contentPromptTextFromData(data);
}

function contentMediaReferenceToken(data: ContentNodeData, bindingId: string): string | null {
	const bindings = data.inputs ?? [];
	const binding = bindings.find((candidate) => candidate.id === bindingId);
	if (!binding) return null;
	const label =
		binding.slotId === "referenceImages"
			? "Picture"
			: binding.slotId === "referenceVideos" || binding.slotId === "referenceVideo"
				? "Video"
				: binding.slotId === "referenceAudios"
					? "Audio"
					: null;
	if (!label) return null;
	const sameRole = bindings.filter((candidate) => candidate.slotId === binding.slotId);
	const index = sameRole.findIndex((candidate) => candidate.id === bindingId);
	return index < 0 ? null : `<${label} ${index + 1}>`;
}
