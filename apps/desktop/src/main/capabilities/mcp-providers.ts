import { bindCapability, type CapabilityRegistry } from "@astravia/capability-runtime";
import {
	CAPABILITY_ERROR_CODES,
	CapabilityError,
	type Disposable,
	DOMAIN_MCP_CAPABILITIES,
} from "@astravia-org/capability-sdk";
import { getDesktopMcpSettingsService } from "../mcp/mcp-settings-service.js";

const DOMAIN_MCP_PROVIDER_OWNER = "astravia.domain.mcp";

function assertNotAborted(signal: AbortSignal): void {
	if (signal.aborted) {
		throw new CapabilityError(CAPABILITY_ERROR_CODES.ABORTED, "Capability invocation was aborted");
	}
}

export function registerDesktopMcpProviders(registry: CapabilityRegistry): Disposable {
	const mcp = getDesktopMcpSettingsService();
	return registry.registerOwner(DOMAIN_MCP_PROVIDER_OWNER, [
		bindCapability(DOMAIN_MCP_CAPABILITIES.LIST_SERVERS, {
			execute: async (input, context) => {
				assertNotAborted(context.signal);
				return mcp.list(input);
			},
		}),
		bindCapability(DOMAIN_MCP_CAPABILITIES.GET_SERVER, {
			execute: async ({ name, scope, cwd }, context) => {
				assertNotAborted(context.signal);
				return mcp.get(name, { scope, cwd });
			},
		}),
		bindCapability(DOMAIN_MCP_CAPABILITIES.UPSERT_SERVER, {
			execute: async ({ name, data, scope, cwd }, context) => {
				assertNotAborted(context.signal);
				return mcp.upsert(name, data, { scope, cwd });
			},
		}),
		bindCapability(DOMAIN_MCP_CAPABILITIES.SET_SERVER_ENABLED, {
			execute: async ({ name, enabled, scope, cwd }, context) => {
				assertNotAborted(context.signal);
				await mcp.setEnabled(name, enabled, { scope, cwd });
			},
		}),
		bindCapability(DOMAIN_MCP_CAPABILITIES.REMOVE_SERVER, {
			execute: async ({ name, scope, cwd }, context) => {
				assertNotAborted(context.signal);
				await mcp.remove(name, { scope, cwd });
			},
		}),
	]);
}
