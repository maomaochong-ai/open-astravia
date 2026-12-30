import { describe, expect, it } from "vitest";
import { classifySession, formatSessionId, resolveSessionId } from "./session-id";

const SESSION_ID = "eff64632-38b2-4a62-bdff-c15fbcbe5c89";
const FILE = "ZWZmNjQ2MzItMzhiMi00YTYyLWJkZmYtYzE1ZmJjYmU1Yzg5.conversation.jsonl";

describe("resolveSessionId", () => {
	it("decodes the base64url conversation file name on every platform", () => {
		expect(resolveSessionId({ id: "unused", path: `/s/${FILE}` })).toBe(SESSION_ID);
		expect(resolveSessionId({ id: "unused", path: `C:\\s\\${FILE}` })).toBe(SESSION_ID);
	});

	it("falls back to the listed id for missing or malformed names", () => {
		expect(resolveSessionId({ id: "legacy", path: "/s/legacy.jsonl" })).toBe("legacy");
		expect(resolveSessionId({ id: "legacy", path: "/s/not-valid.conversation.jsonl" })).toBe("legacy");
	});
});

describe("classifySession", () => {
	it("orders claw, batch, automation, project and conversation by specificity", () => {
		const all = { inClaw: true, inBatch: true, createdByAutomation: true, inProject: true };
		expect(classifySession(all)).toBe("claw");
		expect(classifySession({ ...all, inClaw: false })).toBe("batch");
		expect(classifySession({ ...all, inClaw: false, inBatch: false })).toBe("automation");
		expect(classifySession({ inClaw: false, inBatch: false, createdByAutomation: false, inProject: true })).toBe(
			"project",
		);
		expect(classifySession({ inClaw: false, inBatch: false, createdByAutomation: false, inProject: false })).toBe(
			"conversation",
		);
	});
});

describe("formatSessionId", () => {
	it("prefixes the decoded id with the session kind", () => {
		const session = { id: "unused", path: `/s/${FILE}` };
		expect(formatSessionId("project", session)).toBe(`proj-${SESSION_ID}`);
		expect(formatSessionId("claw", session)).toBe(`claw-${SESSION_ID}`);
	});
});
