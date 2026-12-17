import { describe, expect, it } from "vitest";
import {
	type AutomationDraft,
	automationDraftFrom,
	automationDraftToInput,
	automationDraftToPatch,
	canSubmitAutomationDraft,
	emptyAutomationDraft,
} from "./automation-draft";

function draftWith(patch: Partial<AutomationDraft>): AutomationDraft {
	return { ...emptyAutomationDraft({ conversationCwd: "C:/default", template: "t", now: 0 }), ...patch };
}

describe("automation draft title", () => {
	it("lets a new task be created with only a prompt and titles it from the prompt's first line", () => {
		const draft = draftWith({ prompt: "\n  Summarize today's commits  \nThen email me" });
		expect(canSubmitAutomationDraft(draft)).toBe(true);
		expect(automationDraftToInput(draft).name).toBe("Summarize today's commits");
	});

	it("skips the leading skill token, falls back to the skill name, and truncates long lines", () => {
		expect(automationDraftToInput(draftWith({ prompt: "@skill:review Check open PRs" })).name).toBe("Check open PRs");
		expect(automationDraftToInput(draftWith({ prompt: "@skill:review " })).name).toBe("review");
		expect(automationDraftToInput(draftWith({ prompt: "长".repeat(50) })).name).toBe(`${"长".repeat(40)}…`);
	});

	it("keeps an explicit title and still requires a prompt", () => {
		expect(automationDraftToInput(draftWith({ name: "  Daily  ", prompt: "Summarize" })).name).toBe("Daily");
		expect(canSubmitAutomationDraft(draftWith({ name: "Daily", prompt: "   " }))).toBe(false);
	});
});

describe("automation draft Claw delivery", () => {
	it("only adds notifyClaw to new tasks when it is on, and always states it when editing", () => {
		expect(automationDraftToInput(draftWith({ prompt: "Summarize" }))).not.toHaveProperty("notifyClaw");
		expect(automationDraftToInput(draftWith({ prompt: "Summarize", notifyClaw: true })).notifyClaw).toBe(true);
		expect(automationDraftToPatch(draftWith({ prompt: "Summarize" })).notifyClaw).toBe(false);
	});
});

describe("automation draft precheck", () => {
	it("only adds precheck to new tasks when a command is set, and clears it when editing", () => {
		expect(automationDraftToInput(draftWith({ prompt: "Summarize" }))).not.toHaveProperty("precheck");
		expect(
			automationDraftToInput(draftWith({ prompt: "Summarize", precheckCommand: "  test -f ready.txt  " })).precheck,
		).toEqual({ command: "test -f ready.txt" });
		expect(
			automationDraftToInput(draftWith({ prompt: "Summarize", precheckCommand: "true", precheckTimeoutSeconds: 90 }))
				.precheck,
		).toEqual({ command: "true", timeoutSeconds: 90 });
		expect(automationDraftToPatch(draftWith({ prompt: "Summarize" })).precheck).toBeNull();
		expect(
			automationDraftFrom(
				{ precheck: { command: "test -f ready.txt", timeoutSeconds: 12 } },
				{ conversationCwd: "C:/default", template: "t", now: 0 },
			),
		).toMatchObject({ precheckCommand: "test -f ready.txt", precheckTimeoutSeconds: 12 });
	});

	it("requires a valid timeout when a precheck command is set", () => {
		expect(canSubmitAutomationDraft(draftWith({ prompt: "Summarize", precheckCommand: "true" }))).toBe(true);
		expect(
			canSubmitAutomationDraft(
				draftWith({ prompt: "Summarize", precheckCommand: "true", precheckTimeoutSeconds: 0 }),
			),
		).toBe(false);
		expect(
			canSubmitAutomationDraft(
				draftWith({ prompt: "Summarize", precheckCommand: "true", precheckTimeoutSeconds: 3601 }),
			),
		).toBe(false);
	});
});

describe("automation draft agent", () => {
	it("only adds agentProfileId to new tasks when one is chosen, and clears it when editing", () => {
		expect(automationDraftToInput(draftWith({ prompt: "Summarize" }))).not.toHaveProperty("agentProfileId");
		expect(automationDraftToInput(draftWith({ prompt: "Summarize", agentProfileId: "agent-7" })).agentProfileId).toBe(
			"agent-7",
		);
		expect(automationDraftToPatch(draftWith({ prompt: "Summarize" })).agentProfileId).toBeNull();
		expect(
			automationDraftFrom({ agentProfileId: "agent-7" }, { conversationCwd: "C:/default", template: "t", now: 0 })
				.agentProfileId,
		).toBe("agent-7");
	});
});
