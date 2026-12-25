import type { ContentProjectDocument } from "../project/types";

const MAX_REFERENCE_DEPTH = 8;

/**
 * Canvas asset working set: every project asset referenced by a node on the active canvas graph.
 * Previews for assets outside this scope are not needed to paint the canvas, so resolving them
 * during canvas open would only waste IPC, base64 memory and decode time.
 */
export function collectCanvasAssets(project: ContentProjectDocument): ContentProjectDocument["assets"] {
	if (project.assets.length === 0 || project.graph.nodes.length === 0) return [];
	const knownIds = new Set(project.assets.map((asset) => asset.id));
	const referencedIds = new Set<string>();
	const visit = (value: unknown, depth: number): void => {
		if (value === null || value === undefined || depth > MAX_REFERENCE_DEPTH) return;
		if (typeof value === "string") {
			if (knownIds.has(value)) referencedIds.add(value);
			return;
		}
		if (Array.isArray(value)) {
			for (const item of value) visit(item, depth + 1);
			return;
		}
		if (typeof value === "object") {
			for (const item of Object.values(value)) visit(item, depth + 1);
		}
	};
	for (const node of project.graph.nodes) visit(node.data, 0);
	return project.assets.filter((asset) => referencedIds.has(asset.id));
}

/** Stable key for the working set's preview sources, used to avoid re-resolving on unrelated project edits. */
export function canvasAssetScopeKey(cwd: string | null, assets: ContentProjectDocument["assets"]): string {
	return [
		cwd ?? "",
		...assets.map((asset) => `${asset.id}:${asset.filePath ?? ""}:${asset.blobId ?? ""}`),
	].join("\u0001");
}
