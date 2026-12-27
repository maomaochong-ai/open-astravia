import type { ContentBlock } from "@shared/store/atoms";
import { expect, it } from "vitest";
import { selectReplyActivity } from "./replyActivityModel";

const text: ContentBlock = { type: "text", id: "t", text: "hi" };
const thinking: ContentBlock = { type: "thinking", id: "k", text: "hmm" };
const tool = (status: "pending" | "success"): ContentBlock => ({
	type: "tool_call",
	toolCallId: status,
	toolName: "read",
	args: {},
	status,
});

it("follows a reply from waiting through thinking and tools to writing", () => {
	expect(selectReplyActivity([])).toBe("waiting");
	expect(selectReplyActivity([thinking])).toBe("thinking");
	expect(selectReplyActivity([thinking, tool("pending")])).toBe("tool");
	expect(selectReplyActivity([thinking, tool("success")])).toBe("waiting");
	expect(selectReplyActivity([tool("success"), text])).toBe("writing");
	expect(selectReplyActivity([], "plain")).toBe("writing");
});

it("stays on the tool while one of several calls is still running", () => {
	expect(selectReplyActivity([tool("pending"), tool("success"), text])).toBe("tool");
});
