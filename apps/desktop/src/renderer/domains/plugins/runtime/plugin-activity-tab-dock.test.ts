// @vitest-environment jsdom
import type { PluginActivityTabContribution, PluginPermission } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { expect, it, vi } from "vitest";
import { PluginLocalContributions } from "./plugin-local-contributions";
import { createPluginUiApi } from "./plugin-ui-context";

function setup() {
	vi.spyOn(console, "debug").mockImplementation(() => undefined);
	const permissions: PluginPermission[] = ["ui.slot.activity-tab"];
	const contributions = new PluginLocalContributions();
	const ui = createPluginUiApi({
		plugin: { id: "demo", name: "Demo", permissions, grantedPermissions: permissions } as unknown as InstalledPlugin,
		contributions,
		onChanged: () => {},
		disposers: [],
		agentContributions: { handlers: [] } as never,
		capabilitySessionId: "session-1",
	});
	const register = (id: string, conversationDock?: PluginActivityTabContribution["conversationDock"]) =>
		ui.registerActivityTab({ id, label: id, component: () => null, conversationDock });
	return { contributions, register };
}

it("only floats the conversation over tabs that asked for it, the way they asked", () => {
	const { contributions, register } = setup();
	register("canvas", true);
	register("board", { align: "right", inset: { right: 60 } });
	register("history");
	register("files", false);
	expect(contributions.activityTabs.map((tab) => [tab.id, tab.conversationDock])).toEqual([
		["canvas", {}],
		["board", { align: "right", inset: { right: 60 } }],
		["history", undefined],
		["files", undefined],
	]);
});

it.each([
	["width", { width: 100 }],
	["height", { height: 2 }],
	["inset", { inset: "x" as never }],
	["inset.right", { inset: { right: -1 } }],
	["align", { align: "top" as never }],
	["bubble.foreground", { bubble: { background: "red" } as never }],
])("rejects an invalid %s at registration", (field, options) => {
	const { contributions, register } = setup();
	expect(() => register("canvas", options)).toThrow(`conversationDock.${field}`);
	expect(contributions.activityTabs).toEqual([]);
});
