import { describe, expect, expectTypeOf, it } from "vitest";
import type {
	PluginBottomPanelContextValue,
	PluginBottomPanelTerminalRequest,
	PluginBrowserApi,
	PluginCodingAgentHookEventOf,
	PluginCodingAgentHookRegistration,
	PluginCodingAgentHookResult,
	PluginContext,
	PluginOfficialSchedulerPrecheck,
	PluginOfficialSchedulerTaskCreateData,
	PluginOfficialSchedulerTaskUpdateData,
} from "../src/index.js";
import { PLUGIN_CODING_AGENT_HOOK_EVENT_NAMES, PLUGIN_PERMISSIONS } from "../src/index.js";

describe("plugin-sdk public API", () => {
	it("exports the runtime permission catalog from the package root", () => {
		expect(PLUGIN_PERMISSIONS).toContain("network.fetch");
		expect(PLUGIN_PERMISSIONS).toContain("browser.read");
		expect(PLUGIN_PERMISSIONS).toContain("browser.open");
		expect(PLUGIN_PERMISSIONS).toContain("browser.interact");
		expect(PLUGIN_PERMISSIONS).toContain("shell.openExternal");
		expect(PLUGIN_PERMISSIONS).toContain("terminal.run");
	});

	it("lets bottom panels open a host terminal and reveal instances", () => {
		expectTypeOf<PluginBottomPanelContextValue["openTerminal"]>().toEqualTypeOf<
			(request: PluginBottomPanelTerminalRequest) => string
		>();
		expectTypeOf<PluginBottomPanelContextValue["revealInstance"]>().toEqualTypeOf<(instanceId: string) => boolean>();
	});

	it("exposes browser as a required facade with a display-only open method", () => {
		expectTypeOf<PluginContext["browser"]>().toEqualTypeOf<PluginBrowserApi>();
		expectTypeOf<PluginContext["browser"]["open"]>().toEqualTypeOf<(url: string) => void>();
	});

	it("exports the canonical Coding Agent Hook event catalog and event-specific types", () => {
		expect(PLUGIN_CODING_AGENT_HOOK_EVENT_NAMES).toHaveLength(13);
		expect(PLUGIN_CODING_AGENT_HOOK_EVENT_NAMES).toContain("PermissionRequest");
		expect(PLUGIN_CODING_AGENT_HOOK_EVENT_NAMES).toContain("AssistantMessagePreCommit");
		expectTypeOf<PluginCodingAgentHookEventOf<"PreToolUse">["eventName"]>().toEqualTypeOf<"PreToolUse">();
		expectTypeOf<
			Extract<PluginCodingAgentHookResult<"Stop">, { action: "continue-agent" }>
		>().toEqualTypeOf<{
			action: "continue-agent";
			continuationFragments: readonly string[];
		}>();
		const registration = {
			id: "guard",
			eventName: "PreToolUse",
			scope_use: ["cli"],
			handler: ({ event }) => ({
				action: "continue",
				updatedToolInput: { observedTool: event.tool.hostName },
			}),
		} satisfies PluginCodingAgentHookRegistration<"PreToolUse">;
		expect(registration.eventName).toBe("PreToolUse");
	});

	it("exposes an optional scheduler precheck in official plugin task data", () => {
		expectTypeOf<PluginOfficialSchedulerTaskCreateData["precheck"]>().toEqualTypeOf<
			PluginOfficialSchedulerPrecheck | undefined
		>();
		expectTypeOf<PluginOfficialSchedulerTaskUpdateData["precheck"]>().toEqualTypeOf<
			PluginOfficialSchedulerPrecheck | null | undefined
		>();
	});
});
