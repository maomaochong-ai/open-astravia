import { Type } from "@sinclair/typebox";
import { describe, expect, it } from "vitest";
import { agentLoop } from "../src/agent-loop.js";
import type { AgentContext, AgentEvent, AgentLoopConfig, AgentMessage, AgentTool } from "../src/types.js";
import {
	createAssistantMessage,
	createModel,
	createUserMessage,
	identityConverter,
	MockAssistantStream,
} from "./support/agent-loop-fixtures.js";

/**
 * 工具参数校验失败时，模型看到的是「哪个字段不对」，而不是自己刚写的那一整份参数。
 *
 * 上游 0.6.44 的同类改动就是「短错误 + 点名字段」：完整诊断会回显收到的全部参数，
 * 长参数（一整份文件正文）会让错误本身又占掉上千 token，而模型已经知道它写了什么。
 */
describe("工具参数校验失败的消息", () => {
	it("只报字段与约束，不回显收到的参数", async () => {
		const schema = Type.Object({ path: Type.String(), description: Type.Optional(Type.String({ maxLength: 10 })) });
		const tool: AgentTool<typeof schema, { path: string }> = {
			name: "write",
			label: "Write",
			description: "Write a file",
			parameters: schema,
			async execute() {
				return { content: [{ type: "text" as const, text: "should not run" }], details: { path: "" } };
			},
		};

		const context: AgentContext = { systemPrompt: "", messages: [], tools: [tool] };
		const userPrompt: AgentMessage = createUserMessage("write it");

		let callIndex = 0;
		const streamFn = () => {
			const stream = new MockAssistantStream();
			queueMicrotask(() => {
				if (callIndex === 0) {
					const message = createAssistantMessage(
						[
							{
								type: "toolCall",
								id: "tool-1",
								name: "write",
								// 故意超长：旧实现会把这一整段原样回显给模型。
								arguments: { path: "report.md", description: "x".repeat(400) },
							},
						],
						"toolUse",
					);
					stream.push({ type: "done", reason: "toolUse", message });
				} else {
					stream.push({
						type: "done",
						reason: "stop",
						message: createAssistantMessage([{ type: "text", text: "done" }]),
					});
				}
				callIndex += 1;
			});
			return stream;
		};

		const events: AgentEvent[] = [];
		const config: AgentLoopConfig = { model: createModel(), convertToLlm: identityConverter };
		for await (const event of agentLoop([userPrompt], context, config, undefined, streamFn)) {
			events.push(event);
		}

		const end = events.find((event) => event.type === "tool_execution_end");
		expect(end?.type).toBe("tool_execution_end");
		if (end?.type !== "tool_execution_end") return;
		const text = end.result.content[0];
		expect(text?.type).toBe("text");
		if (text?.type !== "text") return;
		expect(end.isError).toBe(true);
		expect(text.text).toContain("Invalid input for write");
		expect(text.text).toContain("description");
		// 关键：不再把收到的参数原样带回给模型。
		expect(text.text).not.toContain("x".repeat(50));
		expect(text.text.length).toBeLessThan(300);
	});
});
