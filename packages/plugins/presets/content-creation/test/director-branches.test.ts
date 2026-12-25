import { describe, expect, it } from "vitest";
import { getDirectorBranches } from "../src/canvas/director-branches";
import { createDefaultContentNodeData } from "../src/node/definitions";
import type { ContentEdge, ContentNode, ContentNodeKind, ContentScriptShot } from "../src/project/types";

function node(id: string, kind: ContentNodeKind, data: Partial<ContentNode["data"]> = {}): ContentNode {
	return {
		id,
		kind,
		position: { x: 0, y: 0 },
		status: "idle",
		data: { ...createDefaultContentNodeData(kind), ...data },
	};
}

function edge(source: string, target: string): ContentEdge {
	return { id: `${source}->${target}`, source, target };
}

function shot(partial: Partial<ContentScriptShot>): ContentScriptShot {
	return {
		id: "shot-1",
		index: 1,
		title: "重逢",
		scene: "street",
		durationSec: 5,
		camera: "中景",
		visualPrompt: "两人在雨中对视",
		...partial,
	};
}

describe("getDirectorBranches", () => {
	it("marks bound shot nodes connected to the director as the current branch", () => {
		const nodes = [
			node("director", "director", {
				scriptShots: [shot({ imageNodeId: "img-1", videoNodeId: "vid-1", audioNodeId: "aud-1" })],
			}),
			node("img-1", "image-generator"),
			node("vid-1", "video-generator"),
			node("aud-1", "audio-generator"),
		];
		const edges = [edge("director", "img-1"), edge("img-1", "vid-1"), edge("director", "aud-1")];
		const branches = getDirectorBranches(nodes, edges);
		expect(branches && [...branches.current].sort()).toEqual(["aud-1", "img-1", "vid-1"]);
		expect(branches && branches.other.size).toBe(0);
	});

	it("treats unbound downstream media nodes as the other branch", () => {
		const nodes = [
			node("director", "director", {
				scriptShots: [shot({ imageNodeId: "img-new", videoNodeId: "vid-new" })],
			}),
			node("img-new", "image-generator"),
			node("vid-new", "video-generator"),
			node("img-old", "image-generator"),
			node("vid-old", "video-generator"),
		];
		const edges = [
			edge("director", "img-new"),
			edge("img-new", "vid-new"),
			edge("director", "img-old"),
			edge("img-old", "vid-old"),
		];
		const branches = getDirectorBranches(nodes, edges);
		expect(branches && [...branches.current].sort()).toEqual(["img-new", "vid-new"]);
		expect(branches && [...branches.other].sort()).toEqual(["img-old", "vid-old"]);
	});

	it("derives the current branch from prompt-bound shot video nodes fed by the director", () => {
		const nodes = [
			node("director", "director", {
				scriptShots: [shot({ promptNodeId: "prompt-1", videoNodeId: "vid-1" })],
			}),
			node("prompt-1", "prompt"),
			node("vid-1", "video-generator"),
			node("vid-2", "video-generator"),
		];
		const edges = [edge("director", "vid-1"), edge("director", "vid-2")];
		const branches = getDirectorBranches(nodes, edges);
		expect(branches && [...branches.current].sort()).toEqual(["prompt-1", "vid-1"]);
		expect(branches && [...branches.other]).toEqual(["vid-2"]);
	});

	it("only includes an editor when all its visual sources are in the current branch", () => {
		const nodes = [
			node("director", "director", {
				scriptShots: [shot({ imageNodeId: "img-1", videoNodeId: "vid-1" })],
			}),
			node("img-1", "image-generator"),
			node("vid-1", "video-generator"),
			node("vid-old", "video-generator"),
			node("editor-current", "editor"),
			node("editor-mixed", "editor"),
		];
		const edges = [
			edge("director", "img-1"),
			edge("img-1", "vid-1"),
			edge("director", "vid-old"),
			edge("vid-1", "editor-current"),
			edge("vid-old", "editor-current"),
			edge("vid-1", "editor-mixed"),
			edge("vid-old", "editor-mixed"),
		];
		const branches = getDirectorBranches(nodes, edges);
		expect(branches?.current.has("editor-current")).toBe(false);
		expect(branches?.other.has("editor-current")).toBe(true);
		expect(branches?.current.has("editor-mixed")).toBe(false);
	});

	it("returns undefined when there is no director or no shot bindings", () => {
		expect(getDirectorBranches([node("img-1", "image-generator")], [])).toBeUndefined();
		const nodes = [
			node("director", "director", { scriptShots: [shot({})] }),
			node("img-1", "image-generator"),
			node("editor-1", "editor"),
		];
		expect(getDirectorBranches(nodes, [edge("director", "img-1"), edge("img-1", "editor-1")])).toBeUndefined();
	});

	it("does not mark a bound image node as current when it is not connected to the director", () => {
		const nodes = [
			node("director", "director", { scriptShots: [shot({ imageNodeId: "img-1" })] }),
			node("img-1", "image-generator"),
		];
		expect(getDirectorBranches(nodes, [])).toBeUndefined();
	});
});
