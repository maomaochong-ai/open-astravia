import { Type } from "@astravia/ai";
import { describe, expect, it, vi } from "vitest";
import { toolsAdvertisedToModel } from "../src/engine/model-tool-surface.js";
import { executeRuntimeToolCalls } from "../src/engine/tool-executor.js";
import type { RuntimeToolDefinition } from "../src/engine/types.js";

/**
 * 按需加载的第一层合同（ADR-0208 第一段）：
 * 标了 `unlisted` 的工具**不下发给模型**，但模型叫出名字时仍然按正常路径执行。
 *
 * 这里直接测两个真实边界：交给 provider 的工具表、以及执行分派。整条 turn engine 的
 * 端到端路径由 `packages/runtime-core` 的调用帧合同覆盖。
 */

function tool(name: string, options: { unlisted?: boolean } = {}): RuntimeToolDefinition {
	return {
		name,
		description: `${name} tool`,
		inputSchema: Type.Object({}),
		...(options.unlisted ? { unlisted: true } : {}),
		async execute() {
			return { content: [{ type: "text" as const, text: `${name} ran` }], details: {} };
		},
	};
}

describe("toolsAdvertisedToModel", () => {
	it("只留下出列出的工具", () => {
		const names = toolsAdvertisedToModel([tool("visible"), tool("hidden", { unlisted: true })]).map(
			(entry) => entry.name,
		);

		expect(names).toEqual(["visible"]);
	});

	it("全部列出的工具原样通过（既有行为不变）", () => {
		const tools = [tool("a"), tool("b")];
		expect(toolsAdvertisedToModel(tools)).toEqual(tools);
	});
});

describe("executeRuntimeToolCalls", () => {
	it("未列出的工具仍能按名字执行", async () => {
		const hiddenExecute = vi.fn(async () => ({
			content: [{ type: "text" as const, text: "hidden ran" }],
			details: {},
		}));
		const hidden: RuntimeToolDefinition = { ...tool("hidden_tool", { unlisted: true }), execute: hiddenExecute };

		const batch = await executeRuntimeToolCalls({
			calls: [{ type: "toolCall", id: "call-1", name: "hidden_tool", arguments: {} }],
			tools: [tool("visible_tool"), hidden],
			messages: [],
			modelCallIndex: 0,
			signal: new AbortController().signal,
			policy: { authorize: async () => undefined },
			emit: () => undefined,
		});

		expect(hiddenExecute).toHaveBeenCalledOnce();
		expect(batch.results[0]).toMatchObject({ toolName: "hidden_tool", isError: false });
	});

	it("名字不在任何一侧时仍然是「找不到工具」", async () => {
		const batch = await executeRuntimeToolCalls({
			calls: [{ type: "toolCall", id: "call-1", name: "ghost", arguments: {} }],
			tools: [tool("visible_tool")],
			messages: [],
			modelCallIndex: 0,
			signal: new AbortController().signal,
			policy: { authorize: async () => undefined },
			emit: () => undefined,
		});

		expect(batch.results[0]).toMatchObject({ toolName: "ghost", isError: true });
		expect(JSON.stringify(batch.results[0]?.details ?? {})).toContain("AGENT_TOOL_NOT_FOUND");
	});
});
