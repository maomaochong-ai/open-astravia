import type { Message } from "@astravia/ai";
import { describe, expect, it } from "vitest";
import {
	applyStoredEventToConversationDocument,
	type ConversationDocument,
	createEmptyConversationDocument,
	projectConversationDocumentHistory,
	selectConversationDocumentMessages,
} from "../../src/conversation/index.js";
import type { RuntimeMessageOrigin } from "../../src/runtime-execution-observation.js";

describe("conversation continuation history projection", () => {
	it("keeps internal continuations in model context without exposing them as human input", () => {
		let document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		document = appendMessage(document, 1, {
			role: "user",
			content: "start",
			timestamp: 1,
		});
		document = appendMessage(
			document,
			2,
			{
				role: "user",
				content: "Continue the response from where you stopped.",
				timestamp: 2,
			},
			{ kind: "continuation", source: "model-length" },
		);

		expect(selectConversationDocumentMessages(document)).toHaveLength(2);
		expect(projectConversationDocumentHistory(document)).toEqual([
			expect.objectContaining({
				type: "message",
				message: expect.objectContaining({ role: "user", content: "start" }),
			}),
		]);
	});

	it("keeps the text of context shown to the user, and only that context", () => {
		let document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		document = appendContext(document, 1, "task-notification", "<task-notification>done</task-notification>", true);
		document = appendContext(document, 2, "subagent-result", "private", false);

		expect(projectConversationDocumentHistory(document)).toEqual([
			expect.objectContaining({
				type: "custom_marker",
				customType: "task-notification",
				displayText: "<task-notification>done</task-notification>",
			}),
			expect.not.objectContaining({ displayText: expect.anything() }),
		]);
	});
});

function appendContext(
	document: ConversationDocument,
	sequence: number,
	type: string,
	text: string,
	display: boolean,
): ConversationDocument {
	return applyStoredEventToConversationDocument(
		document,
		{
			type: "context.appended",
			sessionId: "session-1",
			turnId: "turn-1",
			record: { type, content: [{ type: "text", text }], modelVisible: true, display },
			timestamp: sequence,
		},
		sequence,
	);
}

function appendMessage(
	document: ConversationDocument,
	sequence: number,
	message: Message,
	origin?: RuntimeMessageOrigin,
): ConversationDocument {
	return applyStoredEventToConversationDocument(
		document,
		{
			type: "message.appended",
			sessionId: "session-1",
			turnId: "turn-1",
			message,
			...(origin ? { origin } : {}),
			timestamp: sequence,
		},
		sequence,
	);
}
