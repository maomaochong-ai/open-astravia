import { describe, expect, it } from "vitest";
import { buildAllToolsPlan } from "../src/canvas/all-tools";
import { applyContentProjectCommands } from "../src/project/commands";
import { createContentProject } from "../src/project/types";

const t = (key: string) => key;

describe("canvas all-tools workflows", () => {
	it("creates an editor wired to existing video and audio nodes and opens the workbench", () => {
		const project = createContentProject("C:/project");
		project.graph.nodes.push(
			{ id: "video", kind: "video-generator", position: { x: 0, y: 0 }, status: "idle", data: {} },
			{ id: "audio", kind: "audio-generator", position: { x: 0, y: 200 }, status: "idle", data: {} },
			{ id: "image", kind: "image-generator", position: { x: 0, y: 400 }, status: "idle", data: {} },
		);

		const plan = buildAllToolsPlan(project, "editor-workbench", t);
		expect(plan?.open).toMatchObject({ target: "editor" });
		const next = applyContentProjectCommands(project, plan?.commands ?? []);
		const editor = next.graph.nodes.find((node) => node.id === plan?.open?.nodeId);
		expect(editor?.kind).toBe("editor");
		expect(next.graph.edges).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: "video", target: editor?.id }),
				expect.objectContaining({ source: "audio", target: editor?.id }),
			]),
		);
		expect(next.graph.edges.some((edge) => edge.source === "image")).toBe(false);
	});

	it("builds a batch storyboard chain from text into the director node", () => {
		const plan = buildAllToolsPlan(createContentProject("C:/project"), "batch-storyboard", t);
		const next = applyContentProjectCommands(createContentProject("C:/project"), plan?.commands ?? []);
		const kinds = next.graph.nodes.map((node) => node.kind);
		expect(kinds).toEqual(["prompt", "director"]);
		expect(next.graph.edges).toHaveLength(1);
		expect(next.graph.edges[0]).toMatchObject({ sourceHandle: "text", targetHandle: "prompt" });
	});

	it("wires first and last frame images into a first-last-frame video node", () => {
		const plan = buildAllToolsPlan(createContentProject("C:/project"), "first-last-frame", t);
		const next = applyContentProjectCommands(createContentProject("C:/project"), plan?.commands ?? []);
		const roles = next.graph.edges.map((edge) => edge.role).sort();
		expect(roles).toEqual(["firstFrame", "lastFrame"]);
		expect(next.graph.edges.every((edge) => edge.targetHandle === "image")).toBe(true);
	});

	it("builds a short-drama pipeline that applies cleanly through the command pipeline", () => {
		const plan = buildAllToolsPlan(createContentProject("C:/project"), "short-drama", t);
		const next = applyContentProjectCommands(createContentProject("C:/project"), plan?.commands ?? []);
		expect(next.graph.nodes.map((node) => node.kind)).toEqual([
			"prompt",
			"image-generator",
			"video-generator",
			"audio-generator",
			"editor",
		]);
		expect(next.graph.edges).toHaveLength(5);
		expect(next.graph.edges).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ sourceHandle: "text", targetHandle: "prompt" }),
				expect.objectContaining({ role: "firstFrame" }),
			]),
		);
	});

	it("opens a fresh 3D stage bound to the new node", () => {
		const plan = buildAllToolsPlan(createContentProject("C:/project"), "director-3d", t);
		expect(plan?.open).toMatchObject({ target: "director3d" });
		expect(plan?.open?.sourceNodeId).toBe(plan?.open?.nodeId);
		const next = applyContentProjectCommands(createContentProject("C:/project"), plan?.commands ?? []);
		expect(next.graph.nodes[0]).toMatchObject({ id: plan?.open?.nodeId, kind: "stage3d" });

		const modeling = buildAllToolsPlan(createContentProject("C:/project"), "modeling-3d", t);
		expect(modeling?.open).toMatchObject({ target: "director3d", initialModelCodeOpen: true });
	});
});
