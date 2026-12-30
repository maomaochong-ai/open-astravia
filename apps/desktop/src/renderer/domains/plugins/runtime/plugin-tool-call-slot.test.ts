// @vitest-environment jsdom
import type { PluginAgentToolRegistration, PluginPermission } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { beforeEach, expect, it, vi } from "vitest";
import { createPluginContext } from "./plugin-context";
import { PluginLocalContributions } from "./plugin-local-contributions";

vi.mock("../../../router", () => ({ router: { navigate: vi.fn() } }));

/** What the main process ends up holding: a later push for the same tool replaces the earlier one. */
let registered: Map<string, { rendersCard?: boolean }>;

beforeEach(() => {
	registered = new Map();
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			plugins: {
				internalCapabilities: {},
				registerAgentTool: async (_pluginId: string, tool: { name: string; rendersCard?: boolean }) => {
					registered.set(tool.name, { ...tool });
				},
			},
		},
	});
});

function createContext() {
	const permissions: PluginPermission[] = ["ui.slot.tool-call", "agent.tools.register", "agent.toolHandler.execute"];
	const plugin = {
		id: "slot-test",
		name: "Slot Test",
		version: "1.0.0",
		activeVersion: "1.0.0",
		pluginApiVersion: "^2.0.0",
		permissions,
		grantedPermissions: permissions,
		allowedNetworkHosts: [],
		allowedBrowserHosts: [],
		declaredCommands: [],
		grantedCommandNames: [],
		defaultLocale: "en",
		locales: {},
		styleUrls: [],
		enabled: true,
	} as unknown as InstalledPlugin;
	const contributions = new PluginLocalContributions();
	const ctx = createPluginContext({
		plugin,
		contributions,
		secretsApi: {
			get: async () => undefined,
			has: async () => false,
			keys: async () => [],
			set: async () => {},
			delete: async () => {},
			onChange: () => ({ dispose: () => {} }),
		},
		onChanged: () => {},
		disposers: [],
		pendingRuntimeRegistrations: [],
		activationId: "activation-1",
		capabilitySessionId: "capability-1",
	});
	return { ctx, contributions };
}

const tool = (name: string): PluginAgentToolRegistration => ({
	id: name,
	name,
	description: name,
	parameters: { type: "object", properties: {} },
	scope_use: ["project"],
	handler: async () => ({ ok: true }),
});

it("treats only a standalone view as a deliverable card, whichever of tool and view registers first", () => {
	const { ctx, contributions } = createContext();
	const component = () => null;
	ctx.agent.registerTool(tool("card_first"));
	ctx.ui.registerToolCallSlot({ id: "a", toolName: "card_first", component });
	ctx.agent.registerTool(tool("fold_first"));
	ctx.ui.registerToolCallSlot({ id: "b", toolName: "fold_first", component, foldable: true });
	ctx.ui.registerToolCallSlot({ id: "c", toolName: "fold_later", component, foldable: true });
	ctx.agent.registerTool(tool("fold_later"));

	expect([...registered].map(([name, entry]) => [name, entry.rendersCard === true])).toEqual([
		["card_first", true],
		["fold_first", false],
		["fold_later", false],
	]);
	expect(contributions.toolCallSlots.map((slot) => slot.foldable)).toEqual([false, true, true]);
});
