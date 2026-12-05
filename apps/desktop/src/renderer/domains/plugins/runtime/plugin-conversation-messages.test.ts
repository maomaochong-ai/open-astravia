// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { toPluginConversationMessage } from "./plugin-host-bridge";

/**
 * 插件看到的对话消息要带「这条助手消息调用过哪些工具」：插件据此判断
 * 「这个会话做过某类事」，不必自己另存状态（Plugin API 2.14.0）。
 */
type ChatItem = Parameters<typeof toPluginConversationMessage>[0];

function agentMessage(blocks: readonly { type: string; toolName?: string }[]): ChatItem {
	return {
		id: "m1",
		kind: "agent",
		role: "assistant",
		text: "done",
		timestamp: 1,
		blocks,
	} as unknown as ChatItem;
}

describe("toPluginConversationMessage", () => {
	it("把助手消息里的工具名去重后带上，按首次出现顺序", () => {
		const mapped = toPluginConversationMessage(
			agentMessage([
				{ type: "text" },
				{ type: "tool_call", toolName: "astravia_design_create" },
				{ type: "tool_call", toolName: "astravia_design_status" },
				{ type: "tool_call", toolName: "astravia_design_create" },
			]),
		);

		expect(mapped?.toolNames).toEqual(["astravia_design_create", "astravia_design_status"]);
	});

	it("没调用工具时省略该字段，而不是给一个空数组", () => {
		expect(toPluginConversationMessage(agentMessage([{ type: "text" }]))).not.toHaveProperty("toolNames");
	});

	it("事件行不是消息，直接丢掉", () => {
		expect(toPluginConversationMessage({ kind: "event", id: "e1" } as unknown as ChatItem)).toBeNull();
	});

	it("同一条消息重复映射得到同一个对象（流式输出不该把整段历史重扫一遍）", () => {
		const message = agentMessage([{ type: "tool_call", toolName: "astravia_design_create" }]);
		expect(toPluginConversationMessage(message)).toBe(toPluginConversationMessage(message));
	});
});
