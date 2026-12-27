import type { SandboxPermissionRequest } from "@astravia/runtime-core/sandbox";
import {
	SessionExtensionComposition,
	SessionExtensionFunctionRegistry,
	type SessionExtensionFunctionSource,
} from "@astravia/runtime-core/session-extensions";
import { afterEach, describe, expect, it } from "vitest";
import type { CodingAgentRuntimeCompositionOptions } from "../../src/composition/contracts/index.js";
import { createCodingAgentChildCompositionFactory } from "../../src/composition/subagent/child-composition-policy.js";
import {
	CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION,
	type CodingAgentSandboxAuthorizationFunctionRequest,
} from "../../src/execution/sandbox/authorization-contract.js";
import {
	CODING_AGENT_SANDBOX_AUTHORIZATION_RUNTIME,
	createCodingAgentSandboxAuthorizationSessionExtension,
} from "../../src/execution/sandbox/authorization-session-extension.js";

const WRITE_REQUEST: SandboxPermissionRequest = {
	capability: "file.write",
	toolName: "write",
	target: "../outside.txt",
	resolvedTarget: "/outside.txt",
	grantRoot: "/",
	reason: "outside workspace",
};

describe("subagent sandbox authorization routing", () => {
	const disposals: Array<() => Promise<void> | void> = [];

	afterEach(async () => {
		for (const dispose of disposals.splice(0).reverse()) await dispose();
	});

	it("shows a subagent's sandbox request in the parent session and names the subagent", async () => {
		const hostRequests: CodingAgentSandboxAuthorizationFunctionRequest[] = [];
		const host = new SessionExtensionFunctionRegistry();
		disposals.push(() => host.close());
		host.register(CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION, async (request) => {
			hostRequests.push(request);
			return "allow_once";
		});

		const childFunctions = await childFunctionSource(host);
		const authorization = await authorizationOver(childFunctions);

		await expect(
			authorization.request("child-session", WRITE_REQUEST, false, new AbortController().signal),
		).resolves.toBe("allow_once");
		expect(hostRequests).toEqual([
			expect.objectContaining({
				sessionId: "parent-session",
				origin: { kind: "subagent", sessionId: "child-session", taskName: "review auth module" },
				capability: "file.write",
				target: "../outside.txt",
			}),
		]);
	});

	it("leaves the parent's own requests unchanged", async () => {
		const hostRequests: CodingAgentSandboxAuthorizationFunctionRequest[] = [];
		const host = new SessionExtensionFunctionRegistry();
		disposals.push(() => host.close());
		host.register(CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION, async (request) => {
			hostRequests.push(request);
			return "deny";
		});

		const authorization = await authorizationOver(host);

		await expect(
			authorization.request("parent-session", WRITE_REQUEST, false, new AbortController().signal),
		).resolves.toBe("deny");
		expect(hostRequests).toHaveLength(1);
		expect(hostRequests[0]?.sessionId).toBe("parent-session");
		expect(hostRequests[0]?.origin).toBeUndefined();
	});

	async function childFunctionSource(parentFunctions: SessionExtensionFunctionSource) {
		let childOptions: CodingAgentRuntimeCompositionOptions | undefined;
		const createChild = createCodingAgentChildCompositionFactory({
			parentOptions: { sessionExtensionFunctions: parentFunctions } as CodingAgentRuntimeCompositionOptions,
			createComposition: async (options) => {
				childOptions = options;
				throw new Error("stop after capturing child options");
			},
		});
		await expect(
			createChild({
				sandboxAuthorizationRoute: {
					parentSessionId: "parent-session",
					subagentSessionId: "child-session",
					taskName: "review auth module",
				},
			} as Parameters<typeof createChild>[0]),
		).rejects.toThrow("stop after capturing child options");
		const functions = childOptions?.sessionExtensionFunctions;
		if (!functions) throw new Error("Child composition lost the host function source");
		return functions;
	}

	async function authorizationOver(functions: SessionExtensionFunctionSource) {
		const composition = await SessionExtensionComposition.create({
			createId: () => "sandbox-request-1",
			functions,
			definitions: [createCodingAgentSandboxAuthorizationSessionExtension()],
		});
		disposals.push(() => composition.dispose());
		return composition.services.require(CODING_AGENT_SANDBOX_AUTHORIZATION_RUNTIME);
	}
});
