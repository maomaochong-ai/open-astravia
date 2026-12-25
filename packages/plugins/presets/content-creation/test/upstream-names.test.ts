import { describe, expect, it } from "vitest";
import { applyContentProjectCommands } from "../src/project/commands";
import { hydrateContentProject } from "../src/project/hydrate-project";
import { serializeContentProject, serializeContentProjectRuntime } from "../src/project/persistence";
import { createContentProject } from "../src/project/types";
import {
	fromUpstreamModelField,
	fromUpstreamNodeType,
	fromUpstreamOutputHandle,
	fromUpstreamScriptShot,
	normalizeImportedNodeData,
	normalizePortHandle,
	toUpstreamModelField,
	toUpstreamNodeType,
	toUpstreamOutputHandle,
	toUpstreamScriptShot,
} from "../src/project/upstream-names";
import { resolveContentConnection } from "../src/node/connections";

describe("upstream naming mapping", () => {
	it("maps node kinds to and from upstream node types", () => {
		expect(toUpstreamNodeType("prompt")).toBe("text");
		expect(toUpstreamNodeType("image-generator")).toBe("image");
		expect(toUpstreamNodeType("video-generator")).toBe("video");
		expect(toUpstreamNodeType("audio-generator")).toBe("audio");
		expect(toUpstreamNodeType("script")).toBe("script");
		expect(fromUpstreamNodeType("text")).toBe("prompt");
		expect(fromUpstreamNodeType("image")).toBe("image-generator");
		expect(fromUpstreamNodeType("video")).toBe("video-generator");
		expect(fromUpstreamNodeType("audio")).toBe("audio-generator");
		expect(fromUpstreamNodeType("script")).toBe("script");
		expect(fromUpstreamNodeType("director")).toBe("director");
		expect(fromUpstreamNodeType("unknown")).toBeUndefined();
	});

	it("maps upstream output handles and input aliases onto internal handles", () => {
		expect(fromUpstreamOutputHandle("out_text")).toBe("text");
		expect(fromUpstreamOutputHandle("out_image")).toBe("image");
		expect(fromUpstreamOutputHandle("out_video")).toBe("video");
		expect(fromUpstreamOutputHandle("out_audio")).toBe("audio");
		expect(toUpstreamOutputHandle("script", "text")).toBe("out_text");
		expect(toUpstreamOutputHandle("image-generator", "image")).toBe("out_image");
		expect(toUpstreamOutputHandle("video-generator", "video")).toBe("out_video");
		expect(normalizePortHandle("script", "source", "out_text")).toBe("text");
		expect(normalizePortHandle("script", "target", "ref_image")).toBe("ref_image");
		expect(normalizePortHandle("script", "target", "media")).toBeUndefined();
		expect(normalizePortHandle("image-generator", "target", "ref_image")).toBe("reference");
		expect(normalizePortHandle("video-generator", "target", "ref_image")).toBe("image");
		expect(normalizePortHandle("video-generator", "target", "first_frame")).toBe("image");
		expect(normalizePortHandle("script", "target", "unknown_port")).toBe("unknown_port");
	});

	it("maps model field aliases both ways", () => {
		expect(fromUpstreamModelField({ model: "provider/model" })).toBe("provider/model");
		expect(fromUpstreamModelField({ modelKey: "provider/a", model: "provider/b" })).toBe("provider/a");
		expect(fromUpstreamModelField({})).toBeUndefined();
		expect(toUpstreamModelField(" provider/model ")).toBe("provider/model");
		expect(toUpstreamModelField("")).toBeUndefined();
	});

	it("normalizes upstream ScriptShot fields and serializes them back", () => {
		const shot = fromUpstreamScriptShot(
			{
				id: "s1",
				index: 2,
				title: "对峙",
				scene: "天台",
				camera: "俯拍",
				lighting: "霓虹",
				characters: ["林夜", "苏晚"],
				visualPrompt: "两人对峙",
				motionPrompt: "推近",
				dialogue: "你来了",
				sfxPrompt: "雨声",
				durationSec: 4,
				handoff: "reverse",
				sceneId: "rooftop",
				lines: [{ speakerName: "苏晚", text: "你来了", startSec: 0.2, endSec: 1.2 }],
				imageNodeId: "img-1",
				videoNodeId: "vid-1",
				promptNodeId: "prompt-1",
			},
			1,
		);
		expect(shot).toMatchObject({
			id: "s1",
			index: 2,
			title: "对峙",
			lighting: "霓虹",
			characters: ["林夜", "苏晚"],
			motionPrompt: "推近",
			sfxPrompt: "雨声",
			handoff: "reverse",
			sceneId: "rooftop",
			imageNodeId: "img-1",
			videoNodeId: "vid-1",
			promptNodeId: "prompt-1",
		});
		const upstream = toUpstreamScriptShot(shot!);
		expect(upstream).toMatchObject({
			id: "s1",
			lighting: "霓虹",
			motionPrompt: "推近",
			lines: [{ speakerName: "苏晚", text: "你来了", startSec: 0.2, endSec: 1.2 }],
		});
		expect(upstream).not.toHaveProperty("promptNodeId");
	});

	it("normalizes imported template data model and shots", () => {
		expect(
			normalizeImportedNodeData("director", {
				model: "provider/model",
				scriptShots: [{ title: "Shot", scene: "街", visualPrompt: "画面", durationSec: 5 }],
			}),
		).toMatchObject({
			modelKey: "provider/model",
			scriptShots: [{ title: "Shot", scene: "街", visualPrompt: "画面", durationSec: 5 }],
		});
		expect(normalizeImportedNodeData("image-generator", { model: "provider/img" })).toEqual({});
	});

	it("accepts upstream port handles and legacy media handles in connections", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "script", kind: "script", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "video", kind: "video-generator", position: { x: 300, y: 0 } } },
			{ type: "node.add", node: { id: "image", kind: "image-generator", position: { x: 0, y: 300 } } },
		]);
		const scriptNode = project.graph.nodes.find((node) => node.id === "script")!;
		const videoNode = project.graph.nodes.find((node) => node.id === "video")!;
		const imageNode = project.graph.nodes.find((node) => node.id === "image")!;
		expect(resolveContentConnection(project, scriptNode, videoNode, "out_text", "prompt")).toEqual({
			sourceHandle: "text",
			targetHandle: "prompt",
		});
		expect(resolveContentConnection(project, imageNode, scriptNode, "out_image", "ref_image")).toEqual({
			sourceHandle: "image",
			targetHandle: "ref_image",
		});
		expect(resolveContentConnection(project, imageNode, scriptNode, "image", "media")).toEqual({
			sourceHandle: "image",
			targetHandle: "ref_image",
		});
		const applied = applyContentProjectCommands(project, [
			{
				type: "edge.connect",
				source: "script",
				target: "video",
				sourceHandle: "out_text",
				targetHandle: "prompt",
			},
		]);
		expect(applied.graph.edges[0]).toMatchObject({
			source: "script",
			target: "video",
			sourceHandle: "text",
			targetHandle: "prompt",
		});
	});

	it("hydrates the upstream model alias and serializes both model names", () => {
		const project = createContentProject("C:/project");
		project.graph.nodes.push({
			id: "script-1",
			kind: "script",
			name: "Script",
			position: { x: 0, y: 0 },
			status: "idle",
			data: {
				prompt: "雨夜",
				modelKey: "provider/model",
				scriptShots: [
					{
						id: "s1",
						index: 1,
						title: "镜头",
						scene: "街口",
						visualPrompt: "两人",
						durationSec: 5,
					},
				],
			},
		});
		const document = serializeContentProject(project);
		const runtime = serializeContentProjectRuntime(project);
		const scriptDocument = document.nodes.find((node) => node.id === "script-1");
		expect(scriptDocument).toMatchObject({ modelKey: "provider/model", model: "provider/model" });
		const restored = hydrateContentProject(document, "C:/project", runtime);
		expect(restored.graph.nodes.find((node) => node.id === "script-1")?.data.modelKey).toBe(
			"provider/model",
		);

		const aliasDocument = {
			...document,
			nodes: document.nodes.map((node) => {
				if (node.id !== "script-1" || !("modelKey" in node)) return node;
				const { modelKey: _modelKey, ...rest } = node;
				return { ...rest, model: "provider/model" } as typeof node;
			}),
		};
		const viaAlias = hydrateContentProject(aliasDocument, "C:/project", runtime);
		expect(viaAlias.graph.nodes.find((node) => node.id === "script-1")?.data.modelKey).toBe(
			"provider/model",
		);
	});
});
