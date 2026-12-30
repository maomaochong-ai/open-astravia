import type {
	PluginConnectionClient,
	PluginConnectionStatus,
	PluginOAuthProviderManifest,
} from "@astravia-org/plugin-sdk";
import type { CredentialRef, CredentialVault } from "../credentials/credential-vault.js";
import { asRecord } from "./plugin-host-json-store.js";
import type { OAuthCallbackServer } from "./plugin-oauth-callback.js";
import {
	createAuthorizationRequest,
	exchangeAuthorizationCode,
	type OAuthClient,
	type OAuthFetch,
	OAuthServerError,
	type OAuthTokens,
	refreshTokens,
	revokeToken,
} from "./plugin-oauth-protocol.js";

const CREDENTIAL_NAMESPACE = "plugin-connections";
const AUTHORIZE_TIMEOUT_MS = 5 * 60_000;
/** 快到期就先换，避免令牌在请求途中失效。 */
const REFRESH_AHEAD_MS = 60_000;

interface StoredConnection {
	/** 用户自己填的应用；没有时用清单里的 clientId。 */
	readonly client?: OAuthClient;
	readonly tokens?: OAuthTokens;
	/** 令牌属于哪个应用：换了应用，旧令牌不能再用。 */
	readonly tokenClientId?: string;
	readonly needsReauth?: boolean;
}

export interface PluginConnectionServiceDependencies {
	readonly vault: Pick<CredentialVault, "get" | "put" | "remove" | "listRefs">;
	resolveProvider(pluginId: string, providerId: string): PluginOAuthProviderManifest;
	/** 显示给用户的名字；清单里的 label 可能是语言包 key。 */
	resolveLabel(pluginId: string, provider: PluginOAuthProviderManifest): string;
	readonly fetch: OAuthFetch;
	openBrowser(url: string): Promise<void>;
	openCallbackServer(options: { port?: number; host?: "127.0.0.1" | "localhost" }): Promise<OAuthCallbackServer>;
	onChanged(pluginId: string, providerId: string): void;
}

/** 插件的 OAuth 账号（ADR-0200）。宿主只做通用流程，不替任何平台注册应用。 */
export class PluginConnectionService {
	private readonly authorizing = new Map<string, AbortController>();
	private readonly refreshing = new Map<string, Promise<string | null>>();

	constructor(private readonly dependencies: PluginConnectionServiceDependencies) {}

	status(pluginId: string, providerId: string): PluginConnectionStatus {
		const provider = this.dependencies.resolveProvider(pluginId, providerId);
		const stored = this.read(pluginId, providerId);
		const tokens = usableTokens(provider, stored);
		return {
			providerId,
			label: this.dependencies.resolveLabel(pluginId, provider),
			configured: effectiveClient(provider, stored) !== undefined,
			connected: tokens !== undefined && !stored.needsReauth,
			needsReauth: tokens !== undefined && stored.needsReauth === true,
			account: tokens?.account ?? null,
			scopes: tokens?.scopes ?? [],
			expiresAt: tokens?.expiresAt ?? null,
			redirectUri: provider.redirectPort
				? `http://${provider.redirectHost ?? "127.0.0.1"}:${provider.redirectPort}/callback`
				: null,
		};
	}

	setClient(pluginId: string, providerId: string, client: PluginConnectionClient | null): void {
		const provider = this.dependencies.resolveProvider(pluginId, providerId);
		const stored = this.read(pluginId, providerId);
		const next: StoredConnection = { ...stored, client: client ? normalizeClient(client) : undefined };
		// 只换了密钥时账号仍然有效；换了应用就要重新授权。
		this.write(pluginId, providerId, usableTokens(provider, next) ? next : { client: next.client });
	}

	async authorize(
		pluginId: string,
		providerId: string,
		requestedScopes?: readonly string[],
	): Promise<PluginConnectionStatus> {
		const { resolveProvider, openCallbackServer, openBrowser, fetch } = this.dependencies;
		const provider = resolveProvider(pluginId, providerId);
		const client = effectiveClient(provider, this.read(pluginId, providerId));
		if (!client) throw new Error(`Connection ${providerId} has no client id. Call setClient() first.`);
		const scopes = requestedScopes ?? provider.scopes ?? [];

		const key = connectionKey(pluginId, providerId);
		this.authorizing.get(key)?.abort(new Error("Replaced by a newer authorization"));
		const controller = new AbortController();
		this.authorizing.set(key, controller);
		const timeout = setTimeout(() => controller.abort(new Error("Authorization timed out")), AUTHORIZE_TIMEOUT_MS);
		let server: OAuthCallbackServer | undefined;
		try {
			server = await openCallbackServer({ port: provider.redirectPort, host: provider.redirectHost });
			const { redirectUri } = server;
			const request = createAuthorizationRequest(provider, client, redirectUri, scopes);
			const waiting = server.waitForCode(request.state, controller.signal);
			// 打开浏览器失败时先抛那个错误，这里的等待随后被中止，不能变成未处理的拒绝。
			waiting.catch(() => undefined);
			await openBrowser(request.url);
			const code = await waiting;
			const tokens = await exchangeAuthorizationCode(fetch, provider, client, {
				code,
				verifier: request.verifier,
				redirectUri,
				scopes,
			});
			controller.signal.throwIfAborted();
			const { client: ownClient } = this.read(pluginId, providerId);
			this.write(pluginId, providerId, { client: ownClient, tokens, tokenClientId: client.clientId });
			return this.status(pluginId, providerId);
		} finally {
			clearTimeout(timeout);
			controller.abort(new Error("Authorization ended"));
			server?.close();
			if (this.authorizing.get(key) === controller) this.authorizing.delete(key);
		}
	}

	async getAccessToken(pluginId: string, providerId: string, forceRefresh = false): Promise<string | null> {
		const provider = this.dependencies.resolveProvider(pluginId, providerId);
		const stored = this.read(pluginId, providerId);
		const tokens = usableTokens(provider, stored);
		if (!tokens || stored.needsReauth) return null;
		const fresh = tokens.expiresAt === null || tokens.expiresAt - Date.now() > REFRESH_AHEAD_MS;
		if (fresh && !forceRefresh) return tokens.accessToken;

		// 刷新令牌往往只能用一次，同时来的请求共用同一次刷新。
		const key = connectionKey(pluginId, providerId);
		const current = this.refreshing.get(key);
		if (current) return current;
		const operation = this.refresh(pluginId, providerId, provider, stored, tokens).finally(() =>
			this.refreshing.delete(key),
		);
		this.refreshing.set(key, operation);
		return operation;
	}

	async disconnect(pluginId: string, providerId: string): Promise<void> {
		const provider = this.dependencies.resolveProvider(pluginId, providerId);
		const stored = this.read(pluginId, providerId);
		const client = effectiveClient(provider, stored);
		const tokens = usableTokens(provider, stored);
		this.authorizing.get(connectionKey(pluginId, providerId))?.abort(new Error("Disconnected"));
		this.write(pluginId, providerId, { client: stored.client });
		if (!client || !tokens) return;
		// 本机已经忘掉账号；通知服务端撤销只是尽力而为。
		await revokeToken(this.dependencies.fetch, provider, client, tokens.refreshToken ?? tokens.accessToken).catch(
			() => undefined,
		);
	}

	clear(pluginId: string): void {
		for (const [key, controller] of this.authorizing) {
			if (key.startsWith(`${pluginId}\n`)) controller.abort(new Error("Plugin removed"));
		}
		for (const ref of this.dependencies.vault.listRefs(CREDENTIAL_NAMESPACE)) {
			if (ref.ownerId === pluginId) this.dependencies.vault.remove(ref);
		}
	}

	private async refresh(
		pluginId: string,
		providerId: string,
		provider: PluginOAuthProviderManifest,
		stored: StoredConnection,
		tokens: OAuthTokens,
	): Promise<string | null> {
		const client = effectiveClient(provider, stored);
		const { refreshToken } = tokens;
		if (!client || !refreshToken) {
			this.write(pluginId, providerId, { ...stored, needsReauth: true });
			return null;
		}
		let next: OAuthTokens;
		try {
			next = await refreshTokens(this.dependencies.fetch, provider, client, { ...tokens, refreshToken });
		} catch (error) {
			// 只有服务端明确说授权失效才要求重新登录；断网和服务故障照常抛出，稍后可以重试。
			if (!(error instanceof OAuthServerError && error.code === "invalid_grant")) throw error;
			if (this.isCurrent(pluginId, providerId, tokens)) {
				this.write(pluginId, providerId, { ...stored, needsReauth: true });
			}
			return null;
		}
		// 刷新期间用户可能已经断开或换了账号，不能把旧账号写回去。
		if (!this.isCurrent(pluginId, providerId, tokens)) return null;
		this.write(pluginId, providerId, { ...stored, tokens: next, needsReauth: false });
		return next.accessToken;
	}

	private isCurrent(pluginId: string, providerId: string, tokens: OAuthTokens): boolean {
		return this.read(pluginId, providerId).tokens?.accessToken === tokens.accessToken;
	}

	private read(pluginId: string, providerId: string): StoredConnection {
		const raw = this.dependencies.vault.get(credentialRef(pluginId, providerId));
		if (!raw) return {};
		try {
			return asRecord(JSON.parse(raw)) as StoredConnection;
		} catch {
			return {};
		}
	}

	private write(pluginId: string, providerId: string, value: StoredConnection): void {
		const ref = credentialRef(pluginId, providerId);
		if (!value.client && !value.tokens) this.dependencies.vault.remove(ref);
		else this.dependencies.vault.put(ref, JSON.stringify(value), { kind: "oauth", consumer: pluginId });
		this.dependencies.onChanged(pluginId, providerId);
	}
}

function effectiveClient(provider: PluginOAuthProviderManifest, stored: StoredConnection): OAuthClient | undefined {
	return stored.client ?? (provider.clientId ? { clientId: provider.clientId } : undefined);
}

function usableTokens(provider: PluginOAuthProviderManifest, stored: StoredConnection): OAuthTokens | undefined {
	return stored.tokens && stored.tokenClientId === effectiveClient(provider, stored)?.clientId
		? stored.tokens
		: undefined;
}

function normalizeClient(client: PluginConnectionClient): OAuthClient {
	const clientId = typeof client.clientId === "string" ? client.clientId.trim() : "";
	if (!clientId) throw new Error("OAuth client id must be non-empty");
	const clientSecret = typeof client.clientSecret === "string" ? client.clientSecret.trim() : "";
	return clientSecret ? { clientId, clientSecret } : { clientId };
}

function credentialRef(pluginId: string, providerId: string): CredentialRef {
	return { namespace: CREDENTIAL_NAMESPACE, ownerId: pluginId, name: providerId };
}

function connectionKey(pluginId: string, providerId: string): string {
	return `${pluginId}\n${providerId}`;
}
