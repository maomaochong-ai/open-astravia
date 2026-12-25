import type { ContentEdge, ContentNode } from "../project/types";

export interface DirectorBranches {
	readonly current: ReadonlySet<string>;
	readonly other: ReadonlySet<string>;
}

const BRANCH_OUTPUT_KINDS = new Set<ContentNode["kind"]>([
	"image-generator",
	"video-generator",
	"audio-generator",
	"editor",
]);

/**
 * Port of upstream `getDirectorBranches`: derives the current shot branch from
 * director `scriptShots` node bindings (image/video/audio/prompt bindings) and
 * treats unbound downstream media nodes as the other branch.
 */
export function getDirectorBranches(
	nodes: readonly ContentNode[],
	edges: readonly ContentEdge[],
): DirectorBranches | undefined {
	const directors = nodes.filter(
		(node) => node.kind === "director" && Array.isArray(node.data.scriptShots),
	);
	if (directors.length === 0) return undefined;
	const incoming = new Map<string, Set<string>>();
	for (const { source, target } of edges) {
		let sources = incoming.get(target);
		if (!sources) {
			sources = new Set();
			incoming.set(target, sources);
		}
		sources.add(source);
	}
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const downstream = new Set(findDownstreamNodeIds(edges, directors.map((node) => node.id)));
	const current = new Set<string>();
	let hasBindings = false;

	for (const director of directors) {
		for (const shot of director.data.scriptShots ?? []) {
			const { imageNodeId, videoNodeId, audioNodeId, promptNodeId } = shot;
			if (imageNodeId || videoNodeId || audioNodeId || promptNodeId) hasBindings = true;

			const image = imageNodeId ? byId.get(imageNodeId) : undefined;
			const imageCurrent = Boolean(
				imageNodeId &&
					image?.kind === "image-generator" &&
					incoming.get(imageNodeId)?.has(director.id),
			);
			if (imageCurrent && imageNodeId) current.add(imageNodeId);

			const prompt = promptNodeId ? byId.get(promptNodeId) : undefined;
			const promptCurrent = Boolean(promptNodeId && prompt?.kind === "prompt");
			if (promptCurrent && promptNodeId) current.add(promptNodeId);

			if (videoNodeId) {
				const video = byId.get(videoNodeId);
				const sources = incoming.get(videoNodeId);
				if (
					video?.kind === "video-generator" &&
					((imageCurrent && imageNodeId && sources?.has(imageNodeId)) ||
						sources?.has(director.id) ||
						promptCurrent)
				) {
					current.add(videoNodeId);
				}
			}

			if (audioNodeId) {
				const audio = byId.get(audioNodeId);
				if (
					audio?.kind === "audio-generator" &&
					(imageCurrent || promptCurrent || incoming.get(audioNodeId)?.has(director.id))
				) {
					current.add(audioNodeId);
				}
			}
		}
	}

	// Editors read every connected clip, even outside the execution scope. Never
	// schedule a mixed edit implicitly. The user can still select it explicitly.
	const editors = nodes.filter((node) => node.kind === "editor" && downstream.has(node.id));
	if (!hasBindings && editors.length < 2) return undefined;
	for (const editor of editors) {
		const sources = [...(incoming.get(editor.id) ?? [])];
		const hasVisual = sources.some((sourceId) => {
			const kind = byId.get(sourceId)?.kind;
			return kind === "video-generator" || kind === "image-generator";
		});
		if (hasVisual && sources.every((sourceId) => current.has(sourceId))) {
			current.add(editor.id);
		}
	}

	const other = new Set(
		nodes
			.filter(
				(node) =>
					downstream.has(node.id) &&
					!current.has(node.id) &&
					BRANCH_OUTPUT_KINDS.has(node.kind),
			)
			.map((node) => node.id),
	);
	// Even a single bound branch must not fall back to running the director again.
	if (current.size > 0 || other.size > 0) return { current, other };
	return undefined;
}

export function findDownstreamNodeIds(
	edges: readonly Pick<ContentEdge, "source" | "target">[],
	startNodeIds: readonly string[],
): string[] {
	if (startNodeIds.length === 0 || edges.length === 0) return [];
	const outgoing = new Map<string, string[]>();
	for (const edge of edges) {
		const list = outgoing.get(edge.source);
		if (list) list.push(edge.target);
		else outgoing.set(edge.source, [edge.target]);
	}
	const visited = new Set<string>();
	const queue = [...startNodeIds];
	while (queue.length > 0) {
		const current = queue.shift();
		if (!current) continue;
		for (const next of outgoing.get(current) ?? []) {
			if (visited.has(next)) continue;
			visited.add(next);
			queue.push(next);
		}
	}
	return [...visited];
}
