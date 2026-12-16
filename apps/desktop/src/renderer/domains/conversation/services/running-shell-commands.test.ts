import type { ChatAgentMessageViewModel, ChatConversationItem } from "@shared/store/atoms";
import { describe, expect, it } from "vitest";
import { countRunningShellCommands } from "./running-shell-commands";

function agent(blocks: ChatAgentMessageViewModel["blocks"]): ChatConversationItem {
	return {
		id: "agent-1",
		kind: "agent",
		role: "assistant",
		turnId: "turn-1",
		authorId: "agent",
		phase: "streaming",
		blocks,
	};
}

describe("countRunningShellCommands", () => {
	it("只统计仍在执行的 shell 命令", () => {
		const items: ChatConversationItem[] = [
			agent([
				{ type: "tool_call", toolCallId: "a", toolName: "bash", args: {}, status: "pending" },
				{ type: "tool_call", toolCallId: "b", toolName: "shell", args: {}, status: "pending" },
				{ type: "tool_call", toolCallId: "c", toolName: "bash", args: {}, status: "success" },
				{ type: "tool_call", toolCallId: "d", toolName: "read", args: {}, status: "pending" },
			]),
		];

		expect(countRunningShellCommands(items)).toBe(2);
	});

	it("没有在执行中的命令时返回 0", () => {
		expect(countRunningShellCommands([])).toBe(0);
		expect(
			countRunningShellCommands([
				{
					id: "user-1",
					kind: "user",
					role: "user",
					turnId: "turn-1",
					authorId: "user",
					deliveryPhase: "completed",
					text: "hi",
				},
			]),
		).toBe(0);
	});
});
