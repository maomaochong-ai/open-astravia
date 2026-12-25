import type { ContentCreationPluginRuntime } from "../plugin/runtime";

export interface AppliedNodeSelection {
	/** Node ids from the stored workflow that still exist on the active canvas. */
	nodeIds: string[];
	/** Node ids from the stored workflow that are gone (canvas switched, nodes deleted …). */
	missing: string[];
}

/**
 * A stored remake workflow can outlive the nodes it points at: the user can switch the active
 * canvas, delete nodes, or open the record in another project. `prepareRun` rejects unknown ids
 * with `node not found`, so callers filter the stored ids against the project before preparing.
 * When the project cannot be read (or no workspace is attached) the ids are returned untouched so
 * `prepareRun` surfaces the real failure.
 */
export async function existingAppliedNodeIds(
	runtime: ContentCreationPluginRuntime,
	cwd: string | null,
	nodeIds: readonly string[],
): Promise<AppliedNodeSelection> {
	if (nodeIds.length === 0) return { nodeIds: [], missing: [] };
	if (!cwd) return { nodeIds: [], missing: [...nodeIds] };
	const load = runtime.workspace?.load;
	if (typeof load !== "function") return { nodeIds: [...nodeIds], missing: [] };
	try {
		const project = await load.call(runtime.workspace, cwd);
		const known = new Set(project?.graph?.nodes?.map((node) => node.id) ?? []);
		const existing: string[] = [];
		const missing: string[] = [];
		for (const id of nodeIds) {
			if (known.has(id)) existing.push(id);
			else missing.push(id);
		}
		return { nodeIds: existing, missing };
	} catch {
		return { nodeIds: [...nodeIds], missing: [] };
	}
}
