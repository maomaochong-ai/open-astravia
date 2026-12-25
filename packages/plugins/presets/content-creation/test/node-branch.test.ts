import { describe, expect, it } from "vitest";
import { applyContentProjectCommands } from "../src/project/commands";
import { createContentProject } from "../src/project/types";
import { toContentFlowNodes } from "../src/canvas/graph-flow-adapters";

describe("node.branch (A/B branch)", () => {
	it("clones node data without outputs, copies incoming edges and places the branch below-right", () => {
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "script-1", kind: "script", position: { x: 0, y: 0 }, data: { prompt: "剧本" } } },
			{
				type: "node.add",
				node: {
					id: "director-1",
					kind: "director",
					name: "AI 分镜导演台",
					position: { x: 100, y: 50 },
					data: {
						prompt: "雨夜重逢",
						modelKey: "provider/model",
						autoCreateWorkflow: false,
						scriptShots: [
							{ id: "shot-1", index: 1, title: "天台", scene: "雨夜", visualPrompt: "对峙", durationSec: 5 },
						],
						outputText: "旧输出",
						errorMessage: "旧错误",
					},
				},
			},
			{ type: "edge.connect", source: "script-1", target: "director-1", sourceHandle: "text", targetHandle: "prompt" },
		]);
		const branched = applyContentProjectCommands(project, [
			{ type: "node.branch", nodeId: "director-1", id: "director-b" },
		]);
		const branch = branched.graph.nodes.find((node) => node.id === "director-b");
		expect(branch).toMatchObject({
			kind: "director",
			name: "AI 分镜导演台 (Branch B)",
			position: { x: 130, y: 270 },
			status: "idle",
			locked: false,
		});
		expect(branch?.data).toMatchObject({
			prompt: "雨夜重逢",
			modelKey: "provider/model",
			autoCreateWorkflow: false,
			scriptShots: [
				{ id: "shot-1", index: 1, title: "天台", scene: "雨夜", visualPrompt: "对峙", durationSec: 5 },
			],
		});
		expect(branch?.data.outputText).toBeUndefined();
		expect(branch?.data.errorMessage).toBeUndefined();
		const incomingToBranch = branched.graph.edges.filter((edge) => edge.target === "director-b");
		expect(incomingToBranch).toHaveLength(1);
		expect(incomingToBranch[0]).toMatchObject({
			source: "script-1",
			target: "director-b",
			sourceHandle: "text",
			targetHandle: "prompt",
		});
		expect(incomingToBranch[0]?.id).not.toBe(project.graph.edges[0]?.id);
	});

	it("wires the branch callback through the flow node adapter", () => {
		const calls: string[] = [];
		const actions = {
			onDelete: () => undefined,
			onDuplicate: () => undefined,
			onBranchNode: (nodeId: string) => {
				calls.push(nodeId);
			},
			onToggleLock: () => undefined,
			onRename: async () => undefined,
			onUpdate: async () => undefined,
			onResize: () => undefined,
			onRunNode: async () => undefined,
			onRunImageEdit: async () => undefined,
			onImportAssets: async () => undefined,
			onImportReferences: async () => undefined,
			onSetKeyframeSource: async () => undefined,
			onClearKeyframeSource: async () => undefined,
			onAddToTimeline: async () => undefined,
		};
		const project = applyContentProjectCommands(createContentProject("C:/project"), [
			{ type: "node.add", node: { id: "director", kind: "director", position: { x: 0, y: 0 } } },
		]);
		const [node] = toContentFlowNodes(project, [], actions, new Map());
		expect(typeof node?.data.onBranchNode).toBe("function");
		(node?.data.onBranchNode as () => void)();
		expect(calls).toEqual(["director"]);
	});
});
