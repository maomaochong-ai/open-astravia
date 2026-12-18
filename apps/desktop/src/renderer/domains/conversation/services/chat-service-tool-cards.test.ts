import type { ConversationAgentMessageViewModel } from "@shared/conversation";
import { describe, expect, it } from "vitest";
import { extractToolCards, withToolCallEnded } from "./chat-service";

const imageCard = {
	type: "image-gen:preview",
	key: "root-1",
	payload: { images: [{ id: "img-1", url: "astravia-plugin://blob/img-1", rootId: "root-1" }] },
};

describe("plugin tool cards", () => {
	it("keeps card descriptors emitted by a plugin tool result", () => {
		const result = {
			content: [{ type: "text", text: "Generated 1 image(s)." }],
			details: { pluginId: "image-gen", toolId: "generate-image", result: { ok: true }, cards: [imageCard] },
		};

		expect(extractToolCards(result, undefined)).toEqual([imageCard]);
	});

	it("attaches settled cards to the matching tool call block", () => {
		const message = {
			id: "message-1",
			kind: "agent",
			role: "assistant",
			text: "",
			blocks: [
				{
					type: "tool_call",
					id: "block-1",
					toolCallId: "call-1",
					toolName: "generate_image",
					args: { prompt: "a cat" },
					status: "pending",
				},
			],
		} as unknown as ConversationAgentMessageViewModel;

		const next = withToolCallEnded(
			message,
			"call-1",
			{
				content: [{ type: "text", text: "Generated 1 image(s)." }],
				details: { pluginId: "image-gen", cards: [imageCard] },
				isError: false,
			},
			false,
		);
		const block = next.blocks[0];
		expect(block.type).toBe("tool_call");
		if (block.type !== "tool_call") return;
		expect(block.status).toBe("success");
		expect(block.cards).toEqual([imageCard]);
	});
});
