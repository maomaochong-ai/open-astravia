import { describe, expect, it } from "vitest";
import {
	asAgentHookRegistration,
	asAgentToolRegistration,
	asAppActionRegistration,
	asSystemPromptProviderRegistration,
} from "./plugin-input-parsers.js";

function registration(configuration?: unknown): Record<string, unknown> {
	return {
		id: "tool",
		name: "demo_tool",
		description: "Demo tool",
		parameters: { type: "object" },
		handlerId: "handler",
		...(configuration === undefined ? {} : { configuration }),
	};
}

describe("plugin agent tool configuration parser", () => {
	it("only forwards current tool metadata", () => {
		const parsed = asAgentToolRegistration({
			...registration(),
			scope_use: ["cli"],
			requires: ["knowledge"],
			side_effect: "heavy",
		});
		expect(parsed).toMatchObject({ name: "demo_tool", scope_use: ["cli"], requires: ["knowledge"] });
		expect(parsed).not.toHaveProperty("side_effect");
	});

	it("forwards presentsUi only when the tool declares it", () => {
		expect(asAgentToolRegistration({ ...registration(), presentsUi: true }).presentsUi).toBe(true);
		expect(asAgentToolRegistration({ ...registration(), presentsUi: "yes" }).presentsUi).toBeUndefined();
	});
});

describe("plugin agent hook parser", () => {
	const hook = { id: "guard", eventName: "PreToolUse", handlerId: "handler", scope_use: ["project"] };

	it("keeps a required pre-tool check and defaults to optional", () => {
		expect(asAgentHookRegistration({ ...hook, required: true }).required).toBe(true);
		expect(asAgentHookRegistration(hook).required).toBeUndefined();
		expect(asAgentHookRegistration({ ...hook, required: false }).required).toBeUndefined();
	});

	it("rejects required values it cannot honour instead of silently downgrading them", () => {
		expect(() => asAgentHookRegistration({ ...hook, required: "yes" })).toThrow("required");
		expect(() => asAgentHookRegistration({ ...hook, eventName: "PostToolUse", required: true })).toThrow(
			"PreToolUse",
		);
	});
});

describe("plugin system prompt provider parser", () => {
	const provider = { id: "guidance", handlerId: "handler" };

	it("forwards refresh only when the provider opted in", () => {
		expect(asSystemPromptProviderRegistration({ ...provider, refresh: "user-input" }).refresh).toBe("user-input");
		expect(asSystemPromptProviderRegistration({ ...provider, refresh: "turn" })).not.toHaveProperty("refresh");
		expect(asSystemPromptProviderRegistration(provider)).not.toHaveProperty("refresh");
		expect(() => asSystemPromptProviderRegistration({ ...provider, refresh: "always" })).toThrow("refresh");
	});
});

describe("plugin App Action usage parser", () => {
	const usage = {
		target: "Astravia Desktop settings",
		useWhen: "The user wants to change Astravia settings.",
		avoidWhen: "Editing project configuration files.",
		alternatives: "Edit the project's files instead.",
	};
	const action = {
		id: "settings",
		title: "Settings",
		summary: "Read settings",
		effect: "read",
		inputSchema: { type: "object" },
		handlerId: "handler",
		activationId: "activation",
	};

	it("preserves model-visible usage while stripping unknown fields", () => {
		expect(
			asAppActionRegistration({ ...action, usage: { ...usage, target: ` ${usage.target} `, extra: true } }).usage,
		).toEqual(usage);
	});

	it("allows registrations without routing metadata", () => {
		expect(asAppActionRegistration(action).usage).toBeUndefined();
	});

	it.each([null, [], "settings", {}, { ...usage, target: " " }, { ...usage, useWhen: 1 }])(
		"rejects malformed usage metadata: %j",
		(value) => {
			expect(() => asAppActionRegistration({ ...action, usage: value })).toThrow();
		},
	);
});
