import type { UserMessage } from "@astravia/ai";
import { describe, expect, it } from "vitest";
import { createSeededConversationDocument } from "../../src/conversation/index.js";
import type { StoredConversation } from "../../src/kernel/index.js";
import { RuntimeSessionProjection } from "../../src/runtime-host/index.js";

function userMessage(text: string): UserMessage {
	return { role: "user", content: text, timestamp: 1 };
}

function setup() {
	const conversation: StoredConversation = {
		sessionId: "session-1",
		createdAt: 1,
		version: 0,
		messages: [userMessage("first")],
		events: [],
	};
	const document = createSeededConversationDocument(
		{ sessionId: "session-1", createdAt: 1 },
		[
			{
				type: "message",
				id: "seed-1",
				parentId: null,
				timestamp: new Date(1).toISOString(),
				message: userMessage("first"),
			},
		],
		"seed-1",
	);
	return { conversation, document };
}

describe("RuntimeSessionProjection history cache", () => {
	it("reuses the projected history until a new event invalidates it", () => {
		const { conversation, document } = setup();
		const projection = new RuntimeSessionProjection(conversation, document);

		const first = projection.readHistory();
		expect(projection.readHistory()).toBe(first);
		expect(first).toHaveLength(1);

		projection.apply({
			type: "message.appended",
			sessionId: "session-1",
			turnId: "turn-1",
			message: userMessage("second"),
			timestamp: 2,
		});

		const afterApply = projection.readHistory();
		expect(afterApply).not.toBe(first);
		expect(afterApply).toHaveLength(2);
		expect(projection.readHistory()).toBe(afterApply);
	});

	it("invalidates the cache when the document is replaced", () => {
		const { conversation, document } = setup();
		const projection = new RuntimeSessionProjection(conversation, document);

		const first = projection.readHistory();
		const nextDocument = createSeededConversationDocument(
			{ sessionId: "session-1", createdAt: 1 },
			[
				{
					type: "message",
					id: "seed-1",
					parentId: null,
					timestamp: new Date(1).toISOString(),
					message: userMessage("first"),
				},
				{
					type: "message",
					id: "seed-2",
					parentId: "seed-1",
					timestamp: new Date(2).toISOString(),
					message: userMessage("replaced"),
				},
			],
			"seed-2",
		);

		projection.replaceDocument(nextDocument);

		const afterReplace = projection.readHistory();
		expect(afterReplace).not.toBe(first);
		expect(afterReplace).toHaveLength(2);
	});
});
