import type { Disposable } from "./disposable.js";

export interface PluginConnectionClient {
	readonly clientId: string;
	/** Only for services that require one. Stored encrypted and never returned. */
	readonly clientSecret?: string;
}

export interface PluginConnectionStatus {
	readonly providerId: string;
	readonly label: string;
	/** A client id is available, from the manifest or from {@link PluginConnectionsApi.setClient}. */
	readonly configured: boolean;
	readonly connected: boolean;
	/** The grant expired or was withdrawn: ask the user to authorize again. */
	readonly needsReauth: boolean;
	/** Email or user name, when the service tells. */
	readonly account: string | null;
	/** Scopes actually granted. */
	readonly scopes: readonly string[];
	/** Expiry of the current access token in epoch milliseconds. The host renews it by itself. */
	readonly expiresAt: number | null;
	/** Address to register with the service. `null` when any loopback port is accepted. */
	readonly redirectUri: string | null;
}

/**
 * OAuth accounts of this plugin, for the services declared in `plugin.json#providers.oauth`.
 * The host runs the browser flow, stores tokens encrypted and renews them.
 * Requires `connections.manage` and Plugin API `^2.23.0`.
 */
export interface PluginConnectionsApi {
	getStatus(providerId: string): Promise<PluginConnectionStatus>;
	/** Use the user's own OAuth client. Changing it drops the existing grant; `null` removes it. */
	setClient(providerId: string, client: PluginConnectionClient | null): Promise<void>;
	/**
	 * Open the browser and wait for the user, at most 5 minutes. Call it from a user action.
	 * Rejects when the user declines, on timeout and when a newer `authorize` replaces it.
	 */
	authorize(providerId: string, options?: { readonly scopes?: readonly string[] }): Promise<PluginConnectionStatus>;
	/**
	 * A valid access token, renewed when needed. `null` when not connected or when the user must
	 * authorize again. Ask for it before each request instead of storing it. Pass `forceRefresh`
	 * after the service answered 401.
	 */
	getAccessToken(providerId: string, options?: { readonly forceRefresh?: boolean }): Promise<string | null>;
	/** Forget the account, and revoke the grant when the service supports it. Keeps the client. */
	disconnect(providerId: string): Promise<void>;
	onDidChange(listener: (status: PluginConnectionStatus) => void): Disposable;
}
