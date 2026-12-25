import { describe, expect, it } from "vitest";
import { canvasAssetScopeKey, collectCanvasAssets } from "../src/canvas/canvas-asset-scope";
import { applyContentProjectCommands } from "../src/project/commands";
import { createContentProject } from "../src/project/types";

function asset(id: string, filePath: string) {
	return {
		id,
		kind: "image" as const,
		name: `${id}.png`,
		mimeType: "image/png",
		filePath,
		createdAt: "2026-01-01T00:00:00.000Z",
	};
}

describe("canvas asset working set", () => {
	it("returns only assets referenced by nodes on the active canvas", () => {
		const base = createContentProject("C:/project");
		const project = {
			...base,
			assets: [asset("used-output", "output/used.png"), asset("unused-timeline", "output/old.png"), asset("input-ref", "assets/ref.png")],
			graph: applyContentProjectCommands(base, [
				{
					type: "node.add",
					node: { id: "image", kind: "image-generator", position: { x: 0, y: 0 }, data: { assetId: "used-output" } },
				},
				{
					type: "node.add",
					node: {
						id: "video",
						kind: "video-generator",
						position: { x: 300, y: 0 },
						data: { inputs: [{ id: "binding", assetId: "input-ref", slotId: "firstFrame" }] },
					},
				},
			]).graph,
		};

		expect(collectCanvasAssets(project).map((item) => item.id)).toEqual(["used-output", "input-ref"]);
	});

	it("changes the scope key only when referenced preview sources change", () => {
		const base = createContentProject("C:/project");
		const project = {
			...base,
			assets: [asset("a1", "output/a1.png"), asset("a2", "output/a2.png")],
			graph: applyContentProjectCommands(base, [
				{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 0, y: 0 }, data: { assetId: "a1" } } },
			]).graph,
		};
		const key1 = canvasAssetScopeKey(project.cwd, collectCanvasAssets(project));
		const renamedUnused = {
			...project,
			assets: [asset("a1", "output/a1.png"), asset("a2", "output/renamed.png")],
		};
		expect(canvasAssetScopeKey(renamedUnused.cwd, collectCanvasAssets(renamedUnused))).toBe(key1);
		const regenerated = {
			...project,
			assets: [asset("a1", "output/a1-v2.png"), asset("a2", "output/a2.png")],
		};
		expect(canvasAssetScopeKey(regenerated.cwd, collectCanvasAssets(regenerated))).not.toBe(key1);
	});
});
