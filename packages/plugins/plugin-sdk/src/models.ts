export interface PluginModelDefinition {
	id: string;
	name?: string;
	api?: string;
	reasoning?: boolean;
	/** Chat input supported by the model. Omitted uses the host default (text). */
	input?: ("text" | "image")[];
	/** Provider-native choices; omitted or empty uses the host's API preset. */
	reasoningLevels?: string[];
	/** Used when no user choice exists; otherwise the first declared level wins. */
	defaultReasoningLevel?: string;
	contextWindow?: number;
	maxTokens?: number;
}

export interface PluginModelProviderConfig {
	baseUrl?: string;
	apiKey?: string;
	api?: string;
	displayName?: string;
	authHeader?: boolean;
	/**
	 * "external" declares that something on the request path (for example a local compression
	 * gateway) keeps the conversation inside the context window, so Astravia skips its own
	 * automatic compaction and tool-result truncation for this provider's models.
	 * Omitted means Astravia manages context. Overflow recovery and manual compaction still run.
	 * Needs Plugin API `^2.19.0`.
	 */
	contextManagement?: "external";
	headers?: Record<string, string>;
	models?: PluginModelDefinition[];
}

/** A model provider the user configured in Astravia that a local gateway can front. Never carries credentials. */
export interface PluginGatewayProvider {
	id: string;
	displayName: string;
	/** Models whose requests can be routed. Other models on the provider always connect directly. */
	models: PluginGatewayModel[];
	/** Present while the user has this plugin's gateway turned on for the provider. */
	gateway?: PluginProviderGateway;
}

export interface PluginGatewayModel {
	id: string;
	name: string;
	api: string;
	baseUrl: string;
	contextWindow: number;
	maxTokens?: number;
}

export interface PluginProviderGateway {
	/** A service this plugin declares in plugin.json. */
	service: string;
	/** Root-relative path on that service. `{baseUrl}` is replaced with the model's base URL, verbatim. */
	path: string;
	/** Applies only while requests actually go through the gateway. */
	contextManagement?: "external";
}

/** Reconciles the complete set of provider ids owned by the calling plugin. */
export interface PluginModelsApi {
	replaceOwnedProviders(providers: Record<string, PluginModelProviderConfig>): Promise<void>;
	/**
	 * Reads back what the host currently holds for this plugin, keyed by the same
	 * local provider ids `replaceOwnedProviders` accepts.
	 *
	 * `replaceOwnedProviders` deletes by omission, so a plugin that cannot read its
	 * own published state can only clobber it — every write has to reconstruct the
	 * whole truth from whatever its (often eventually consistent) upstream happens
	 * to report at that instant. Read this first and reconcile against it, so a
	 * model that is merely not visible yet is not mistaken for one the user lost.
	 *
	 * `apiKey` comes back masked; supply the real credential on the next write.
	 */
	listOwnedProviders(): Promise<Record<string, PluginModelProviderConfig>>;
	/**
	 * Providers the user configured with an API key whose requests this plugin's gateway could carry.
	 * Excludes this plugin's own providers and providers another plugin already fronts.
	 * Needs `models.gateway` and Plugin API `^2.19.0`.
	 */
	listGatewayProviders(): Promise<PluginGatewayProvider[]>;
	/** Turns this plugin's gateway on, or off with null, for one provider. The host asks the user the first time; resolves false when they decline or when turned off. */
	setProviderGateway(providerId: string, gateway: PluginProviderGateway | null): Promise<boolean>;
}
