import { describe, expect, it } from "vitest";
import { formatDirectorOutputText } from "../src/node/director-output";
import { contentPromptOutputTextFromData } from "../src/node/prompt-document";
import { listConnectedPromptSources } from "../src/node/prompt-sources";
import { applyContentProjectCommands } from "../src/project/commands";
import { hydrateContentProject } from "../src/project/hydrate-project";
import { isContentProjectFile, serializeContentProjectRuntime } from "../src/project/persistence";
import { serializeContentProject } from "../src/project/serialize-project";
import { createContentProject } from "../src/project/types";

const SHOT = {
	id: "shot-1",
	index: 1,
	title: "天台对峙",
	scene: "雨夜天台",
	camera: "俯拍",
	lighting: "霓虹侧光",
	characters: ["林夜", "苏晚"],
	visualPrompt: "雨水反光，两人对峙",
	motionPrompt: "镜头缓慢推近",
	dialogue: "你终于来了",
	sfxPrompt: "雨声与雷声",
	durationSec: 5,
	handoff: "reverse" as const,
	sceneId: "rooftop",
	lines: [{ speakerName: "苏晚", text: "你终于来了", startSec: 0.4, endSec: 1.8 }],
};

describe("director node output and execution data", () => {
	it("formats adapted shots into readable downstream output text", () => {
		const text = formatDirectorOutputText([SHOT], { title: "雨夜重逢" });
		expect(text).toContain("分镜标题：雨夜重逢");
		expect(text).toContain("1. 天台对峙 · 5s");
		expect(text).toContain("场景：雨夜天台");
		expect(text).toContain("镜头：俯拍");
		expect(text).toContain("画面：雨水反光，两人对峙");
		expect(text).toContain("台词：你终于来了");
		expect(formatDirectorOutputText([])).toBe("");
	});

	it("supports localized output labels and separators", () => {
		const text = formatDirectorOutputText([SHOT], {
			title: "Rain Reunion",
			labels: {
				title: "Storyboard title",
				scene: "Scene",
				camera: "Camera",
				visual: "Visual",
				dialogue: "Dialogue",
			},
			separator: ": ",
		});
		expect(text).toContain("Storyboard title: Rain Reunion");
		expect(text).toContain("Scene: 雨夜天台");
		expect(text).toContain("Dialogue: 你终于来了");
	});

	it("serializes and hydrates script and director nodes with output and model fields", () => {
		let project = createContentProject("C:/project");
		project = applyContentProjectCommands(project, [
			{ type: "node.add", node: { id: "director-1", kind: "director", position: { x: 0, y: 0 } } },
			{ type: "node.add", node: { id: "script-1", kind: "script", position: { x: 0, y: 200 } } },
			{
				type: "node.update",
				nodeId: "director-1",
				data: {
					prompt: "雨夜重逢",
					autoCreateWorkflow: false,
					modelKey: "provider/model-a",
					outputText: "分镜输出",
					scriptShots: [SHOT],
				},
			},
			{
				type: "node.update",
				nodeId: "script-1",
				data: {
					prompt: "剧本",
					scriptShots: [SHOT],
					outputText: "脚本文本",
					modelKey: "provider/model-b",
					errorMessage: "上一轮失败",
				},
			},
		]);
		const document = serializeContentProject(project);
		expect(isContentProjectFile(document)).toBe(true);
		const restored = hydrateContentProject(
			document,
			"C:/project",
			serializeContentProjectRuntime(project),
		);
		const director = restored.graph.nodes.find((node) => node.id === "director-1");
		const script = restored.graph.nodes.find((node) => node.id === "script-1");
		expect(director?.kind).toBe("director");
		expect(director?.data).toMatchObject({
			prompt: "雨夜重逢",
			autoCreateWorkflow: false,
			modelKey: "provider/model-a",
			outputText: "分镜输出",
			scriptShots: [SHOT],
		});
		expect(script?.kind).toBe("script");
		expect(script?.data).toMatchObject({
			scriptShots: [SHOT],
			outputText: "脚本文本",
			modelKey: "provider/model-b",
			errorMessage: "上一轮失败",
		});
	});

	it("applies node status and output updates even when prompt is unchanged", () => {
		let project = createContentProject("C:/project");
		project = applyContentProjectCommands(project, [
			{ type: "node.add", node: { id: "director-1", kind: "director", position: { x: 0, y: 0 }, data: { prompt: "same" } } },
		]);
		const updated = applyContentProjectCommands(project, [
			{ type: "node.status", nodeId: "director-1", status: "running" },
		]);
		expect(updated.graph.nodes[0]?.status).toBe("running");
		const withOutput = applyContentProjectCommands(updated, [
			{ type: "node.update", nodeId: "director-1", data: { scriptShots: [SHOT], outputText: "结果" } },
		]);
		expect(withOutput.graph.nodes[0]?.data.outputText).toBe("结果");
		expect(withOutput.graph.nodes[0]?.data.scriptShots).toEqual([SHOT]);
	});

	it("collects text-like inputs for a director from any incoming handle and dedupes them", () => {
		let project = createContentProject("C:/project");
		project = applyContentProjectCommands(project, [
			{ type: "node.add", node: { id: "script-1", kind: "script", position: { x: 0, y: 0 }, data: { prompt: "剧本内容" } } },
			{ type: "node.add", node: { id: "director-1", kind: "director", position: { x: 300, y: 0 } } },
			{ type: "node.add", node: { id: "image-1", kind: "image-generator", position: { x: 0, y: 200 } } },
		]);
		project.graph.edges.push(
			{ id: "e1", source: "script-1", target: "director-1", sourceHandle: "text", targetHandle: "media" },
			{ id: "e2", source: "script-1", target: "director-1", sourceHandle: "text", targetHandle: "prompt" },
			{ id: "e3", source: "image-1", target: "director-1", sourceHandle: "image", targetHandle: "media" },
		);
		const sources = listConnectedPromptSources(project, "director-1");
		expect(sources).toHaveLength(1);
		expect(sources[0]?.nodeId).toBe("script-1");
		expect(sources[0]?.prompt).toBe("剧本内容");
	});

	it("exposes director outputText to downstream prompt consumers and falls back to prompt", () => {
		let project = createContentProject("C:/project");
		project = applyContentProjectCommands(project, [
			{
				type: "node.add",
				node: {
					id: "director-1",
					kind: "director",
					position: { x: 0, y: 0 },
					data: { prompt: "原始故事", outputText: "分镜结果" },
				},
			},
			{ type: "node.add", node: { id: "script-1", kind: "script", position: { x: 300, y: 0 } } },
			{ type: "edge.connect", source: "director-1", target: "script-1", sourceHandle: "text", targetHandle: "prompt" },
		]);
		const sources = listConnectedPromptSources(project, "script-1");
		expect(sources).toHaveLength(1);
		expect(sources[0]?.prompt).toBe("分镜结果");
		expect(contentPromptOutputTextFromData({ prompt: "原始故事", outputText: "分镜结果" })).toBe("分镜结果");
		expect(contentPromptOutputTextFromData({ prompt: "原始故事" })).toBe("原始故事");
	});
});
