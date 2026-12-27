import { describe, expect, it } from "vitest";
import { parseDesktopPluginHookResult } from "./coding-agent-hook-result.js";

describe("parseDesktopPluginHookResult", () => {
	it("maps event-specific results to Coding Agent effects", () => {
		expect(
			parseDesktopPluginHookResult("PermissionRequest", {
				action: "continue",
				permissionDecision: "deny",
				permissionMessage: "policy denied",
			}),
		).toMatchObject({ permissionDecision: "deny", permissionMessage: "policy denied" });
		expect(
			parseDesktopPluginHookResult("Stop", {
				action: "continue-agent",
				continuationFragments: ["continue checking"],
			}),
		).toMatchObject({ shouldBlock: true, continuationFragments: ["continue checking"] });
	});

	it("maps a rejected reply and refuses results that would not reach the model as intended", () => {
		const parse = (value: unknown) => parseDesktopPluginHookResult("AssistantMessagePreCommit", value);
		expect(parse(undefined).replyRejection).toBeUndefined();
		expect(parse({ action: "continue" }).replyRejection).toBeUndefined();
		expect(
			parse({ action: "reject", feedback: " fix it ", maxRetries: 0, onExhausted: "fail" }).replyRejection,
		).toEqual({ feedback: "fix it", maxRetries: 0, onExhausted: "fail" });
		expect(() => parse({ action: "reject", feedback: " " })).toThrow("requires feedback");
		expect(() => parse({ action: "reject", feedback: "x", maxRetries: 11 })).toThrow("maxRetries");
		expect(() => parse({ action: "reject", feedback: "x", onExhausted: "hide" })).toThrow("onExhausted");
		expect(() => parse({ action: "block", reason: "x" })).toThrow("action is invalid");
		expect(() => parseDesktopPluginHookResult("Stop", { action: "reject", feedback: "x" })).toThrow(
			"action is invalid",
		);
	});

	it("rejects fields outside the selected action and event contract", () => {
		expect(() =>
			parseDesktopPluginHookResult("PostToolUse", {
				action: "continue",
				updatedToolInput: {},
			}),
		).toThrow("updatedToolInput is not allowed");
		expect(() =>
			parseDesktopPluginHookResult("PreToolUse", {
				action: "block",
				reason: "blocked",
				additionalContexts: ["unexpected"],
			}),
		).toThrow("additionalContexts is not allowed");
	});
});
