import { bindCapability, type CapabilityRegistry } from "@astravia/capability-runtime";
import {
	CAPABILITY_ERROR_CODES,
	CapabilityError,
	type Disposable,
	DOMAIN_MODEL_CAPABILITIES,
} from "@astravia-org/capability-sdk";
import { getDesktopModelSettingsService } from "../models/model-settings-host.js";
import { probeModelProvider } from "../models/probe.js";
import { getProviderGatewayService } from "../models/provider-gateway-host.js";

const DOMAIN_MODEL_PROVIDER_OWNER = "astravia.domain.model";

function assertNotAborted(signal: AbortSignal): void {
	if (signal.aborted) {
		throw new CapabilityError(CAPABILITY_ERROR_CODES.ABORTED, "Capability invocation was aborted");
	}
}

export function registerDesktopModelProviders(registry: CapabilityRegistry): Disposable {
	const models = getDesktopModelSettingsService();
	return registry.registerOwner(DOMAIN_MODEL_PROVIDER_OWNER, [
		bindCapability(DOMAIN_MODEL_CAPABILITIES.LIST, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return models.list();
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.GET_CONFIG, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				return models.getSanitizedConfig();
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.GET_PROVIDER, {
			execute: async ({ provider }, context) => {
				assertNotAborted(context.signal);
				return models.getSanitizedProvider(provider);
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.PROBE, {
			execute: async (input, context) => {
				assertNotAborted(context.signal);
				return probeModelProvider(input);
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.VALIDATE_KEY, {
			execute: async ({ modelKey, operation }, context) => {
				assertNotAborted(context.signal);
				await models.validateModelKey(modelKey, operation);
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.SET_DEFAULT, {
			execute: async ({ modelKey }, context) => {
				assertNotAborted(context.signal);
				return models.setDefault(modelKey);
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.UPSERT_PROVIDER, {
			execute: async ({ provider, data }, context) => {
				assertNotAborted(context.signal);
				return models.upsertProvider(provider, data);
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.REMOVE_PROVIDER, {
			execute: async ({ provider }, context) => {
				assertNotAborted(context.signal);
				await models.removeProvider(provider);
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.REPLACE_OWNED_PROVIDERS, {
			execute: async ({ owner, providers }, context) => {
				assertNotAborted(context.signal);
				await models.replaceOwnedProviders(owner, providers);
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.LIST_OWNED_PROVIDERS, {
			execute: async ({ owner }, context) => {
				assertNotAborted(context.signal);
				return { providers: await models.listOwnedProviders(owner) };
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.LIST_GATEWAY_PROVIDERS, {
			execute: async ({ owner }, context) => {
				assertNotAborted(context.signal);
				return { providers: await getProviderGatewayService().listGatewayProviders(owner) };
			},
		}),
		bindCapability(DOMAIN_MODEL_CAPABILITIES.SET_PROVIDER_GATEWAY, {
			execute: async ({ owner, providerId, gateway }, context) => {
				assertNotAborted(context.signal);
				return { enabled: await getProviderGatewayService().setProviderGateway(owner, providerId, gateway) };
			},
		}),
	]);
}
