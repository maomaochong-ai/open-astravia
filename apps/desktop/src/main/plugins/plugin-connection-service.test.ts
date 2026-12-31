import { createHash } from "node:crypto";
import type { PluginOAuthProviderManifest } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CredentialRef } from "../credentials/credential-vault.js";

vi.mock("../i18n/index.js", () => ({ mainT: (key: string) => key }));

const { PluginConnectionService } = await import("./plugin-connection-service.js");
const { openOAuthCallbackServer } = await import("./plugin-oauth-callback.js");

const HOUR = 60 * 60_000;
let provider: PluginOAuthProviderManifest;
let vault: Map<string, string>;
let tokenRequests: URLSearchParams[];
let tokenHeaders: Headers[];
let answerToken: (params: URLSearchParams) => unknown;
let authorizationPage: URL;
/** 浏览器里的用户：看到授权页后做什么。 */
let user: (page: URL) => Promise<unknown>;
let service: InstanceType<typeof PluginConnectionService>;

const callback = (page: URL, params: Record<string, string>) =>
	fetch(`${page.searchParams.get("redirect_uri")}?${new URLSearchParams(params)}`);
const approve = (page: URL) => callback(page, { code: "code-1", state: page.searchParams.get("state") ?? "" });
const refKey = (ref: CredentialRef) => `${ref.namespace}/${ref.ownerId}/${ref.name}`;

function createService() {
	return new PluginConnectionService({
		vault: {
			get: (ref) => vault.get(refKey(ref)),
			put: (ref, value) => void vault.set(refKey(ref), value),
			remove: (ref) => void vault.delete(refKey(ref)),
			listRefs: () =>
				[...vault.keys()].map((key) => {
					const [namespace = "", ownerId = "", name = ""] = key.split("/");
					return { namespace, ownerId, name };
				}),
		},
		resolveProvider: () => provider,
		resolveLabel: () => "Search Console",
		fetch: async (url, init) => {
			if (url === provider.userInfoUrl) return Response.json({ email: "me@example.com" });
			const params = new URLSearchParams(String(init.body));
			tokenHeaders.push(new Headers(init.headers));
			tokenRequests.push(params);
			const answer = answerToken(params);
			return answer instanceof Response ? answer : Response.json(answer);
		},
		openBrowser: async (url) => {
			authorizationPage = new URL(url);
			await user(authorizationPage);
		},
		openCallbackServer: openOAuthCallbackServer,
		onChanged: () => undefined,
	});
}

beforeEach(() => {
	provider = {
		id: "gsc",
		label: "Search Console",
		authorizationUrl: "https://accounts.example.com/auth",
		tokenUrl: "https://accounts.example.com/token",
		userInfoUrl: "https://accounts.example.com/me",
		scopes: ["webmasters.readonly"],
		clientId: "public-client",
		extraParams: { access_type: "offline", redirect_uri: "https://evil.example.com", state: "fixed" },
	};
	vault = new Map();
	tokenRequests = [];
	tokenHeaders = [];
	answerToken = () => ({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 });
	user = approve;
	service = createService();
});

afterEach(() => vi.useRealTimers());

describe("PluginConnectionService", () => {
	it("authorizes in the browser with PKCE and remembers the account across restarts", async () => {
		await expect(service.authorize("seo", "gsc")).resolves.toMatchObject({
			connected: true,
			account: "me@example.com",
			scopes: ["webmasters.readonly"],
		});

		const page = authorizationPage.searchParams;
		expect(page.get("access_type")).toBe("offline");
		expect(page.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
		expect(page.get("state")).not.toBe("fixed");
		const verifier = tokenRequests[0]?.get("code_verifier") ?? "";
		expect(page.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));

		const restarted = createService();
		await expect(restarted.getAccessToken("seo", "gsc")).resolves.toBe("access-1");
		expect(restarted.status("other", "gsc").connected).toBe(false);
	});

	it("ignores callbacks with a wrong state and still accepts the real one", async () => {
		user = async (page) => {
			const forged = await callback(page, { code: "stolen", state: "guess" });
			expect(forged.status).toBe(404);
			await approve(page);
		};
		await service.authorize("seo", "gsc");
		expect(tokenRequests.map((params) => params.get("code"))).toEqual(["code-1"]);
	});

	it("reports a declined authorization and keeps the previous account", async () => {
		await service.authorize("seo", "gsc");
		user = (page) => callback(page, { error: "access_denied", state: page.searchParams.get("state") ?? "" });
		await expect(service.authorize("seo", "gsc")).rejects.toThrow("access_denied");
		expect(service.status("seo", "gsc").connected).toBe(true);
	});

	it("lets a newer authorization replace one the user abandoned", async () => {
		let opened: () => void = () => undefined;
		const waiting = new Promise<void>((resolve) => {
			opened = resolve;
		});
		user = async () => opened();
		const abandoned = service.authorize("seo", "gsc");
		const rejection = expect(abandoned).rejects.toThrow("Replaced");
		await waiting;
		user = approve;
		await expect(service.authorize("seo", "gsc")).resolves.toMatchObject({ connected: true });
		await rejection;
	});

	it("renews an expiring token once for simultaneous requests and keeps the rotated refresh token", async () => {
		await service.authorize("seo", "gsc");
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + HOUR });
		answerToken = () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 });
		await expect(
			Promise.all([service.getAccessToken("seo", "gsc"), service.getAccessToken("seo", "gsc")]),
		).resolves.toEqual(["access-2", "access-2"]);
		expect(tokenRequests).toHaveLength(2);

		await service.getAccessToken("seo", "gsc", true);
		expect(tokenRequests.at(-1)?.get("refresh_token")).toBe("refresh-2");
	});

	it("asks for a new sign-in only when the service rejects the grant, not when it is down", async () => {
		await service.authorize("seo", "gsc");
		answerToken = () => new Response("busy", { status: 503 });
		await expect(service.getAccessToken("seo", "gsc", true)).rejects.toThrow("503");
		expect(service.status("seo", "gsc").connected).toBe(true);

		answerToken = () => Response.json({ error: "invalid_grant" }, { status: 400 });
		await expect(service.getAccessToken("seo", "gsc", true)).resolves.toBeNull();
		expect(service.status("seo", "gsc")).toMatchObject({ connected: false, needsReauth: true });
	});

	it("does not bring an account back when the user disconnects during a renewal", async () => {
		await service.authorize("seo", "gsc");
		answerToken = () => {
			void service.disconnect("seo", "gsc");
			return { access_token: "access-2" };
		};
		await expect(service.getAccessToken("seo", "gsc", true)).resolves.toBeNull();
		expect(service.status("seo", "gsc").connected).toBe(false);
	});

	it("uses the user's own client and drops the account when the client changes", async () => {
		provider = { ...provider, clientId: undefined, clientAuth: "basic" };
		await expect(service.authorize("seo", "gsc")).rejects.toThrow("no client id");
		service.setClient("seo", "gsc", { clientId: "mine", clientSecret: "s3cret" });
		await service.authorize("seo", "gsc");
		expect(tokenHeaders[0]?.get("authorization")).toBe(`Basic ${Buffer.from("mine:s3cret").toString("base64")}`);
		expect(tokenRequests[0]?.has("client_secret")).toBe(false);

		service.setClient("seo", "gsc", { clientId: "mine", clientSecret: "rotated" });
		expect(service.status("seo", "gsc").connected).toBe(true);
		service.setClient("seo", "gsc", { clientId: "another" });
		expect(service.status("seo", "gsc")).toMatchObject({ configured: true, connected: false });
	});

	it("encodes Basic credentials with application/x-www-form-urlencoded rules", async () => {
		provider = { ...provider, clientId: undefined, clientAuth: "basic" };
		service.setClient("seo", "gsc", { clientId: "my client", clientSecret: "p@ss w+rd=" });
		await service.authorize("seo", "gsc");
		// 空格必须是 `+`（不是 `%20`），其余特殊字符按表单编码。
		const encoded = "my+client:p%40ss+w%2Brd%3D";
		expect(tokenHeaders[0]?.get("authorization")).toBe(`Basic ${Buffer.from(encoded).toString("base64")}`);
	});

	it("revokes on disconnect, keeps the client, and leaves nothing after uninstall", async () => {
		provider = { ...provider, revocationUrl: "https://accounts.example.com/revoke" };
		service.setClient("seo", "gsc", { clientId: "mine" });
		await service.authorize("seo", "gsc");
		await service.disconnect("seo", "gsc");
		expect(tokenRequests.at(-1)?.get("token")).toBe("refresh-1");
		expect(service.status("seo", "gsc")).toMatchObject({ configured: true, connected: false, account: null });

		service.clear("seo");
		expect(vault.size).toBe(0);
	});
});
