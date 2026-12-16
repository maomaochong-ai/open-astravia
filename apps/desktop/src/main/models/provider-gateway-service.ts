import type { Api, Model } from "@astravia/ai";
import type { CodingAgentModelRuntime } from "@astravia/coding-agent/host-services";
import type { ModelGatewayProvider, ModelProviderGateway } from "@astravia-org/capability-sdk";
import type { ProviderGatewayRecord, ProviderGatewayRecords, ProviderGatewayStore } from "./provider-gateway-store.js";

export interface ProviderGatewayConsentRequest {
	readonly pluginName: string;
	readonly providerName: string;
}

/** What the gateway rules read from an installed plugin. */
export interface ProviderGatewayPlugin {
	readonly id: string;
	readonly name: string;
	readonly enabled: boolean;
	readonly serviceProviders?: readonly { readonly id: string }[];
}

export interface ProviderGatewayServiceDependencies {
	readonly store: ProviderGatewayStore;
	listPlugins(): readonly ProviderGatewayPlugin[];
	/** The service's loopback origin while it is in phase `ready`; undefined otherwise. */
	readyServiceBaseUrl(pluginId: string, serviceId: string): string | undefined;
	readonly models: Pick<CodingAgentModelRuntime, "getAvailable" | "isUsingOAuth" | "isRemote">;
	/** Provider settings as the user saved them (models.json); only naming and the off switch are read. */
	readProviderSettings(): Promise<Readonly<Record<string, { displayName?: string; disabled?: boolean }>>>;
	apiHonorsGatewayUrl(api: Api): boolean;
	/** Asks the user; true only when they allow it. */
	confirm(request: ProviderGatewayConsentRequest): Promise<boolean>;
}

/**
 * Lets a plugin put one of its local services in front of a provider the user configured with an API key.
 * The record only says where requests should go; whether a given call actually goes there is decided by
 * `resolveModelForCall` at call time, so a stopped service never strands a session.
 */
export class ProviderGatewayService {
	private records: ProviderGatewayRecords | undefined;
	private pending: Promise<unknown> = Promise.resolve();

	constructor(private readonly dependencies: ProviderGatewayServiceDependencies) {}

	/** The model a session call is sent to. Untouched unless every routing condition holds right now. */
	resolveModelForCall(model: Model<Api>): Model<Api> {
		const record = this.readRecords()[model.provider];
		if (!record?.enabled) return model;
		const plugin = this.dependencies.listPlugins().find((candidate) => candidate.id === record.pluginId);
		if (!plugin?.enabled) return model;
		if (!this.canRoute(model)) return model;
		const serviceBaseUrl = this.dependencies.readyServiceBaseUrl(record.pluginId, record.service);
		if (!serviceBaseUrl) return model;
		return {
			...model,
			gatewayUrl: serviceBaseUrl + record.path.replaceAll("{baseUrl}", () => model.baseUrl),
			...(record.contextManagement ? { contextManagement: record.contextManagement } : {}),
		};
	}

	async listGatewayProviders(pluginId: string): Promise<ModelGatewayProvider[]> {
		const records = this.readRecords();
		const settings = await this.dependencies.readProviderSettings();
		const byProvider = new Map<string, ModelGatewayProvider["models"]>();
		for (const model of this.dependencies.models.getAvailable()) {
			const provider = model.provider;
			if (provider.startsWith(`${pluginId}.`) || settings[provider]?.disabled) continue;
			const record = records[provider];
			if (record?.enabled && record.pluginId !== pluginId) continue;
			if (!this.canRoute(model)) continue;
			const models = byProvider.get(provider) ?? [];
			models.push({
				id: model.id,
				name: model.name,
				api: model.api,
				baseUrl: model.baseUrl,
				contextWindow: model.contextWindow,
				...(model.maxTokens ? { maxTokens: model.maxTokens } : {}),
			});
			byProvider.set(provider, models);
		}
		return [...byProvider].map(([id, models]) => {
			const record = records[id];
			return {
				id,
				displayName: settings[id]?.displayName ?? id,
				models,
				...(record?.enabled && record.pluginId === pluginId ? { gateway: gatewayOf(record) } : {}),
			};
		});
	}

	/** Serialized so two prompts never race over the same file. */
	setProviderGateway(pluginId: string, providerId: string, gateway: ModelProviderGateway | null): Promise<boolean> {
		const run = this.pending.then(() => this.applyProviderGateway(pluginId, providerId, gateway));
		this.pending = run.catch(() => undefined);
		return run;
	}

	/** Forgets every gateway an uninstalled plugin set up. */
	removePlugin(pluginId: string): void {
		const records = this.readRecords();
		const kept = Object.fromEntries(Object.entries(records).filter(([, record]) => record.pluginId !== pluginId));
		if (Object.keys(kept).length !== Object.keys(records).length) this.writeRecords(kept);
	}

	private async applyProviderGateway(
		pluginId: string,
		providerId: string,
		gateway: ModelProviderGateway | null,
	): Promise<boolean> {
		const existing = this.readRecords()[providerId];
		const owned = existing?.pluginId === pluginId ? existing : undefined;
		if (gateway === null) {
			if (owned?.enabled) this.writeRecord(providerId, { ...owned, enabled: false });
			return false;
		}
		if (existing?.enabled && !owned) {
			throw new Error(`Provider ${providerId} already goes through a gateway of plugin ${existing.pluginId}`);
		}
		const plugin = this.dependencies.listPlugins().find((candidate) => candidate.id === pluginId);
		if (!plugin) throw new Error(`Plugin not found: ${pluginId}`);
		if (!plugin.serviceProviders?.some((service) => service.id === gateway.service)) {
			throw new Error(`Service provider not declared: ${pluginId}/${gateway.service}`);
		}
		const provider = (await this.listGatewayProviders(pluginId)).find((candidate) => candidate.id === providerId);
		if (!provider) {
			throw new Error(`Provider ${providerId} cannot go through a gateway: it needs an API key and a supported API`);
		}
		if (owned?.service !== gateway.service || owned.path !== gateway.path) {
			const allowed = await this.dependencies.confirm({
				pluginName: plugin.name,
				providerName: provider.displayName,
			});
			if (!allowed) return false;
		}
		this.writeRecord(providerId, { pluginId, ...gatewayOf(gateway), enabled: true });
		return true;
	}

	/** Rules that hold per model: the adapter sends to gatewayUrl, and the provider uses an API key. */
	private canRoute(model: Model<Api>): boolean {
		return (
			this.dependencies.apiHonorsGatewayUrl(model.api) &&
			!this.dependencies.models.isUsingOAuth(model) &&
			!this.dependencies.models.isRemote(model)
		);
	}

	private readRecords(): ProviderGatewayRecords {
		this.records ??= this.dependencies.store.read();
		return this.records;
	}

	private writeRecord(providerId: string, record: ProviderGatewayRecord): void {
		this.writeRecords({ ...this.readRecords(), [providerId]: record });
	}

	private writeRecords(records: ProviderGatewayRecords): void {
		this.dependencies.store.write(records);
		this.records = records;
	}
}

function gatewayOf(source: ModelProviderGateway): ModelProviderGateway {
	return {
		service: source.service,
		path: source.path,
		...(source.contextManagement ? { contextManagement: source.contextManagement } : {}),
	};
}
