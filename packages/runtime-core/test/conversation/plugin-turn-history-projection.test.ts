import { describe, expect, it } from "vitest";
import {
	applyConversationDocumentCommand,
	createEmptyConversationDocument,
	projectConversationDocumentHistory,
	selectConversationDocumentMessages,
} from "../../src/conversation/index.js";

describe("plugin conversation turn history projection", () => {
	it("projects persisted plugin turns as UI-only custom markers", () => {
		const initial = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		const turn = { id: "turn-1", pluginId: "farsight", goal: "g", reply: "r", status: "done" };
		const { document } = applyConversationDocumentCommand(initial, {
			type: "custom.append",
			entryId: "plugin-turn-1",
			customType: "astravia.plugin-turn.v1",
			data: turn,
			timestamp: "2027-01-01T00:00:00.000Z",
		});

		expect(projectConversationDocumentHistory(document)).toEqual([
			{
				type: "custom_marker",
				customType: "astravia.plugin-turn.v1",
				details: turn,
				timestamp: "2027-01-01T00:00:00.000Z",
			},
		]);
		expect(selectConversationDocumentMessages(document)).toEqual([]);
	});
});
