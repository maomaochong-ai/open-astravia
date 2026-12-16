// @vitest-environment jsdom

import { type AutomationDraft, emptyAutomationDraft } from "@domains/scheduler/automation-draft";
import { describe, expect, it } from "vitest";
import { toSchedulerApprovalJsonData } from "./SchedulerApprovalFields";

function draftWith(patch: Partial<AutomationDraft>): AutomationDraft {
	return {
		...emptyAutomationDraft({ conversationCwd: "C:/default", template: "t", now: 0 }),
		name: "Daily",
		prompt: "Summarize",
		...patch,
	};
}

describe("scheduler approval payload", () => {
	it.each(["create", "update"] as const)(
		"omits host-only agent and Claw fields for %s when an agent is selected",
		(operation) => {
			const payload = toSchedulerApprovalJsonData(
				draftWith({ agentProfileId: "agent-7", notifyClaw: true }),
				operation,
			);

			expect(payload).not.toHaveProperty("agentProfileId");
			expect(payload).not.toHaveProperty("notifyClaw");
			expect(payload).toMatchObject({ name: "Daily", prompt: "Summarize" });
		},
	);

	it.each(["create", "update"] as const)(
		"omits agentProfileId for %s when the draft has no selected agent",
		(operation) => {
			const payload = toSchedulerApprovalJsonData(draftWith({ agentProfileId: null }), operation);

			expect(payload).not.toHaveProperty("agentProfileId");
		},
	);
});
