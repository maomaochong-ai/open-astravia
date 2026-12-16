import { createConversationAgentMessage, createConversationUserMessage } from "@shared/conversation";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import { describe, expect, it } from "vitest";
import { collectReplySegments } from "./replySegments";

const agent = (id: string, authorId = "astravia", text = id): ChatConversationItem => ({
	...createConversationAgentMessage({ id, text, blocks: [], timestamp: 1 }),
	authorId,
});
const user = (id: string): ChatConversationItem =>
	createConversationUserMessage({ id, text: id, deliveryPhase: "completed" });

describe("collectReplySegments", () => {
	it("joins agent messages with nothing in between into one reply, per author", () => {
		const segments = collectReplySegments([
			user("u1"),
			agent("a1"),
			agent("a2"),
			agent("a3"),
			user("u2"),
			agent("a4"),
			agent("m1", "member"),
		]);

		expect([...segments.keys()]).toEqual(["a1", "a2", "a3"]);
		expect(segments.get("a1")).toMatchObject({ resumes: null, continued: true });
		expect(segments.get("a2")).toMatchObject({ resumes: { previousEndedAt: 1 }, continued: true });
		expect(segments.get("a3")).toMatchObject({ resumes: { previousEndedAt: 1 }, continued: false });
	});

	it("keeps each place unchanged while the reply's last message streams", () => {
		const before = collectReplySegments([agent("a1"), agent("a2", "astravia", "the build")]);
		const after = collectReplySegments([agent("a1"), agent("a2", "astravia", "the build passed")], before);

		expect(after.get("a1")).toBe(before.get("a1"));
		expect(after.get("a2")).toBe(before.get("a2"));
	});
});
