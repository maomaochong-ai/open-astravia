import { createHash, randomBytes } from "node:crypto";
import type { PluginOAuthProviderManifest } from "@astravia-org/plugin-sdk";

const REQUEST_TIMEOUT_MS = 30_000;
const ACCOUNT_FIELDS = ["email", "preferred_username", "login", "username", "name"];

export type OAuthFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface OAuthClient {
	readonly clientId: string;
	readonly clientSecret?: string;
}

export interface OAuthTokens {
	readonly accessToken: string;
	readonly refreshToken?: string;
	readonly expiresAt: number | null;
	readonly scopes: readonly string[];
	readonly account: string | null;
}

/** 授权服务器明确拒绝。`code` 是协议里的错误码，如 `invalid_grant`。 */
export class OAuthServerError extends Error {
	constructor(
		readonly code: string,
		description?: string,
	) {
		super(description ? `${code}: ${description}` : code);
		this.name = "OAuthServerError";
	}
}

export interface AuthorizationRequest {
	readonly url: string;
	readonly state: string;
	readonly verifier: string;
}

export function createAuthorizationRequest(
	provider: PluginOAuthProviderManifest,
	client: OAuthClient,
	redirectUri: string,
	scopes: readonly string[],
): AuthorizationRequest {
	const state = randomBytes(24).toString("base64url");
	const verifier = randomBytes(48).toString("base64url");
	const url = new URL(provider.authorizationUrl);
	// 附加参数先写：清单不能用它改掉回调地址或校验参数。
	for (const [name, value] of Object.entries(provider.extraParams ?? {})) url.searchParams.set(name, value);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", client.clientId);
	url.searchParams.set("redirect_uri", redirectUri);
	url.searchParams.set("state", state);
	url.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
	url.searchParams.set("code_challenge_method", "S256");
	if (scopes.length > 0) url.searchParams.set("scope", scopes.join(" "));
	return { url: url.toString(), state, verifier };
}

export async function exchangeAuthorizationCode(
	fetcher: OAuthFetch,
	provider: PluginOAuthProviderManifest,
	client: OAuthClient,
	input: { code: string; verifier: string; redirectUri: string; scopes: readonly string[] },
): Promise<OAuthTokens> {
	const response = await requestToken(fetcher, provider, client, {
		grant_type: "authorization_code",
		code: input.code,
		code_verifier: input.verifier,
		redirect_uri: input.redirectUri,
	});
	const accessToken = readString(response, "access_token");
	if (!accessToken) throw new Error("The authorization server returned no access token");
	return {
		accessToken,
		refreshToken: readString(response, "refresh_token"),
		expiresAt: readExpiry(response),
		scopes: readScopes(response) ?? input.scopes,
		account: await readAccount(fetcher, provider, accessToken, readString(response, "id_token")),
	};
}

export async function refreshTokens(
	fetcher: OAuthFetch,
	provider: PluginOAuthProviderManifest,
	client: OAuthClient,
	current: OAuthTokens & { readonly refreshToken: string },
): Promise<OAuthTokens> {
	const response = await requestToken(fetcher, provider, client, {
		grant_type: "refresh_token",
		refresh_token: current.refreshToken,
	});
	const accessToken = readString(response, "access_token");
	if (!accessToken) throw new Error("The authorization server returned no access token");
	return {
		accessToken,
		// 有的服务每次换新的刷新令牌，有的一直用同一个。
		refreshToken: readString(response, "refresh_token") ?? current.refreshToken,
		expiresAt: readExpiry(response),
		scopes: readScopes(response) ?? current.scopes,
		account: current.account,
	};
}

export async function revokeToken(
	fetcher: OAuthFetch,
	provider: PluginOAuthProviderManifest,
	client: OAuthClient,
	token: string,
): Promise<void> {
	if (!provider.revocationUrl) return;
	const { headers, body } = authenticate(provider, client, { token });
	await fetcher(provider.revocationUrl, request("POST", headers, body));
}

async function requestToken(
	fetcher: OAuthFetch,
	provider: PluginOAuthProviderManifest,
	client: OAuthClient,
	params: Record<string, string>,
): Promise<Record<string, unknown>> {
	const { headers, body } = authenticate(provider, client, params);
	const response = await fetcher(provider.tokenUrl, request("POST", headers, body));
	const payload = parseObject(await response.text());
	const code = readString(payload, "error");
	// GitHub 等服务出错时也返回 200。
	if (code) throw new OAuthServerError(code, readString(payload, "error_description"));
	if (!response.ok) throw new Error(`The authorization server answered HTTP ${response.status}`);
	return payload;
}

function authenticate(
	provider: PluginOAuthProviderManifest,
	client: OAuthClient,
	params: Record<string, string>,
): { headers: Record<string, string>; body: URLSearchParams } {
	const body = new URLSearchParams(params);
	const headers: Record<string, string> = {};
	const method = provider.clientAuth ?? (client.clientSecret ? "post" : "none");
	if (method === "basic") {
		// RFC 6749 §2.3.1：Basic 凭据的两个部分按 application/x-www-form-urlencoded 编码（空格为 `+`）。
		const encoded = `${formEncode(client.clientId)}:${formEncode(client.clientSecret ?? "")}`;
		headers.Authorization = `Basic ${Buffer.from(encoded).toString("base64")}`;
	} else {
		body.set("client_id", client.clientId);
		if (method === "post" && client.clientSecret) body.set("client_secret", client.clientSecret);
	}
	return { headers, body };
}

function formEncode(value: string): string {
	return new URLSearchParams({ value }).toString().slice("value=".length);
}

/** 不跟随重定向：令牌与密钥只发给清单里写明的地址。 */
function request(method: "GET" | "POST", headers: Record<string, string>, body?: URLSearchParams): RequestInit {
	return {
		method,
		headers: {
			Accept: "application/json",
			...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
			...headers,
		},
		...(body ? { body: body.toString() } : {}),
		redirect: "error",
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	};
}

/** 账号名只用于显示，取不到不影响授权。 */
async function readAccount(
	fetcher: OAuthFetch,
	provider: PluginOAuthProviderManifest,
	accessToken: string,
	idToken: string | undefined,
): Promise<string | null> {
	const fields = provider.accountField ? [provider.accountField] : ACCOUNT_FIELDS;
	const pick = (source: Record<string, unknown>): string | null => {
		for (const field of fields) {
			const value = readString(source, field);
			if (value) return value;
		}
		return null;
	};
	const claims = idToken?.split(".")[1];
	const fromToken = claims ? pick(parseObject(Buffer.from(claims, "base64url").toString("utf8"))) : null;
	if (fromToken || !provider.userInfoUrl) return fromToken;
	try {
		const response = await fetcher(provider.userInfoUrl, request("GET", { Authorization: `Bearer ${accessToken}` }));
		return response.ok ? pick(parseObject(await response.text())) : null;
	} catch {
		return null;
	}
}

function parseObject(text: string): Record<string, unknown> {
	try {
		const value = JSON.parse(text) as unknown;
		return typeof value === "object" && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

function readString(source: Record<string, unknown>, field: string): string | undefined {
	const value = source[field];
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readExpiry(response: Record<string, unknown>): number | null {
	const seconds = Number(response.expires_in);
	return Number.isFinite(seconds) && seconds > 0 ? Date.now() + seconds * 1_000 : null;
}

function readScopes(response: Record<string, unknown>): string[] | undefined {
	return readString(response, "scope")
		?.split(/[\s,]+/)
		.filter(Boolean);
}
