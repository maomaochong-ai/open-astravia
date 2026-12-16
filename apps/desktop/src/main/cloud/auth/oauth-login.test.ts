import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	openExternalUrl: vi.fn(async (_url: string) => undefined),
	ensureLoopbackCallbackUrl: vi.fn(async () => "http://127.0.0.1:51999/oauth/callback"),
	log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
}));

vi.mock("electron", () => ({ app: { isPackaged: true } }));
vi.mock("../../constants.js", () => ({ DEFAULT_SITE_URL: "https://site.example" }));
vi.mock("../../updater.js", () => ({ getAppVersion: () => "0.6.50" }));
vi.mock("../../device/host-info.js", () => ({
	deviceDisplayName: () => "test-host",
	platformLabel: () => "linux",
}));
vi.mock("../../device/installation.js", () => ({ readOrCreateInstallationId: () => "install-1" }));
vi.mock("../../logger.js", () => ({ getAppLogger: () => mocks.log }));
vi.mock("../../open-external.js", () => ({ openExternalUrl: mocks.openExternalUrl }));
vi.mock("./oauth-loopback.js", () => ({ ensureLoopbackCallbackUrl: mocks.ensureLoopbackCallbackUrl }));

const { consumeOAuthCallback, reopenOAuthLogin, startOAuthLogin } = await import("./oauth-login.js");

function openedAuthorizeUrl(): URL {
	const call = mocks.openExternalUrl.mock.calls.at(-1);
	expect(call).toBeDefined();
	return new URL(call?.[0] ?? "");
}

function callbackUrl(state: string, extra = "code=c1"): URL {
	return new URL(`astravia://oauth/callback?state=${encodeURIComponent(state)}&${extra}`);
}

function stubTokenFetch(body: unknown): ReturnType<typeof vi.fn> {
	const mock = vi.fn(async (_url: string, _init?: RequestInit) => ({
		status: 200,
		json: async () => body,
	}));
	vi.stubGlobal("fetch", mock);
	return mock;
}

describe("OAuth 授权登录", () => {
	beforeEach(() => {
		mocks.openExternalUrl.mockClear();
		vi.stubGlobal("fetch", vi.fn());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("发起授权时带上设备信息与 S256 挑战，并用 verifier 换回令牌", async () => {
		const fetchMock = stubTokenFetch({
			code: 0,
			data: { access_token: "a.b.c", refresh_token: "r.1" },
		});

		await startOAuthLogin();
		const authorize = openedAuthorizeUrl();
		expect(authorize.origin + authorize.pathname).toBe("https://site.example/auth/deep-link");
		expect(authorize.searchParams.get("state")).toBeNull();
		const redirect = new URL(authorize.searchParams.get("client_redirect") ?? "");
		const state = redirect.searchParams.get("state") ?? "";
		expect(state).not.toBe("");
		expect(redirect.protocol).toBe("astravia:");
		expect(redirect.hostname).toBe("oauth");
		expect(redirect.pathname).toBe("/callback");
		const challenge = authorize.searchParams.get("code_challenge") ?? "";
		expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
		expect(authorize.searchParams.get("device_id")).toBe("install-1");

		const result = await consumeOAuthCallback(callbackUrl(state));

		expect(result).toEqual({
			status: "accepted",
			tokens: { token: "a.b.c", refreshToken: "r.1" },
		});
		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe("https://site.example/api/v1/auth/token");
		const body = JSON.parse(String(init.body)) as { code: string; code_verifier: string };
		expect(body.code).toBe("c1");
		expect(createHash("sha256").update(body.code_verifier, "utf8").digest("base64url")).toBe(challenge);
	});

	it("拒绝携带明文令牌的回调，且不破坏同一次进行中的授权", async () => {
		const fetchMock = stubTokenFetch({ code: 0, data: { access_token: "a.b.c", refresh_token: "r.1" } });

		await startOAuthLogin();
		const redirect = new URL(openedAuthorizeUrl().searchParams.get("client_redirect") ?? "");
		const state = redirect.searchParams.get("state") ?? "";

		const rejected = await consumeOAuthCallback(callbackUrl(state, "access_token=evil&refresh_token=evil"));
		expect(rejected).toEqual({ status: "rejected", reason: "invalid" });
		expect(fetchMock).not.toHaveBeenCalled();

		const accepted = await consumeOAuthCallback(callbackUrl(state));
		expect(accepted).toEqual({ status: "accepted", tokens: { token: "a.b.c", refreshToken: "r.1" } });
	});

	it("state 不匹配时拒绝，匹配后授权码只能消费一次", async () => {
		const fetchMock = stubTokenFetch({ code: 0, data: { access_token: "a.b.c", refresh_token: "r.1" } });

		await startOAuthLogin();
		const redirect = new URL(openedAuthorizeUrl().searchParams.get("client_redirect") ?? "");
		const state = redirect.searchParams.get("state") ?? "";

		expect(await consumeOAuthCallback(callbackUrl("wrong-state"))).toEqual({ status: "rejected", reason: "invalid" });
		expect(fetchMock).not.toHaveBeenCalled();

		expect(await consumeOAuthCallback(callbackUrl(state))).toEqual({
			status: "accepted",
			tokens: { token: "a.b.c", refreshToken: "r.1" },
		});
		expect(await consumeOAuthCallback(callbackUrl(state))).toEqual({ status: "rejected", reason: "invalid" });
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it("缺少 code 或 state 的回调直接丢弃", async () => {
		const fetchMock = stubTokenFetch({ code: 0, data: { access_token: "a.b.c" } });
		await startOAuthLogin();

		expect(await consumeOAuthCallback(new URL("astravia://oauth/callback?state=s&code="))).toEqual({
			status: "rejected",
			reason: "invalid",
		});
		expect(await consumeOAuthCallback(new URL("astravia://oauth/callback?code=c"))).toEqual({
			status: "rejected",
			reason: "invalid",
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("超过 10 分钟的授权失效，reopen 会重新生成 state", async () => {
		const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
		await startOAuthLogin();
		const firstRedirect = new URL(openedAuthorizeUrl().searchParams.get("client_redirect") ?? "");
		const firstState = firstRedirect.searchParams.get("state") ?? "";
		const firstChallenge = openedAuthorizeUrl().searchParams.get("code_challenge");

		now.mockReturnValue(1_000_000 + 10 * 60_000 + 1);
		await reopenOAuthLogin();
		const secondUrl = openedAuthorizeUrl();
		const secondRedirect = new URL(secondUrl.searchParams.get("client_redirect") ?? "");
		const secondState = secondRedirect.searchParams.get("state") ?? "";
		expect(secondState).not.toBe(firstState);
		expect(secondUrl.searchParams.get("code_challenge")).not.toBe(firstChallenge);

		const fetchMock = stubTokenFetch({ code: 0, data: { access_token: "a.b.c" } });
		expect(await consumeOAuthCallback(callbackUrl(firstState))).toEqual({ status: "rejected", reason: "invalid" });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("reopen 在有效期内复用同一 state 与挑战", async () => {
		const now = vi.spyOn(Date, "now").mockReturnValue(2_000_000);
		await startOAuthLogin();
		const first = openedAuthorizeUrl().toString();

		now.mockReturnValue(2_000_000 + 60_000);
		await reopenOAuthLogin();
		expect(openedAuthorizeUrl().toString()).toBe(first);
	});

	it("换令牌超时返回 null", async () => {
		await startOAuthLogin();
		const redirect = new URL(openedAuthorizeUrl().searchParams.get("client_redirect") ?? "");
		const state = redirect.searchParams.get("state") ?? "";
		vi.stubGlobal(
			"fetch",
			vi.fn(
				(_url: string, init?: RequestInit) =>
					new Promise((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => {
							reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
						});
					}),
			),
		);

		vi.useFakeTimers();
		try {
			const pending = consumeOAuthCallback(callbackUrl(state));
			await vi.advanceTimersByTimeAsync(15_000);
			expect(await pending).toEqual({ status: "rejected", reason: "invalid" });
		} finally {
			vi.useRealTimers();
		}
	});

	it("打开浏览器失败时清掉进行中的授权，不留下可重放的 pending", async () => {
		mocks.openExternalUrl.mockRejectedValueOnce(new Error("shell unavailable"));
		await expect(startOAuthLogin()).rejects.toThrow("shell unavailable");
		const attempted = new URL(mocks.openExternalUrl.mock.calls.at(-1)?.[0] ?? "");
		const state = new URL(attempted.searchParams.get("client_redirect") ?? "").searchParams.get("state") ?? "";
		const fetchMock = stubTokenFetch({ code: 0, data: { access_token: "a.b.c" } });
		expect(await consumeOAuthCallback(callbackUrl(state))).toEqual({ status: "rejected", reason: "invalid" });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("服务端返回失败或非 JSON 时拒绝", async () => {
		await startOAuthLogin();
		let state =
			new URL(openedAuthorizeUrl().searchParams.get("client_redirect") ?? "").searchParams.get("state") ?? "";
		stubTokenFetch({ code: 40105, message: "授权码无效" });
		expect(await consumeOAuthCallback(callbackUrl(state))).toEqual({ status: "rejected", reason: "invalid" });

		await startOAuthLogin();
		state = new URL(openedAuthorizeUrl().searchParams.get("client_redirect") ?? "").searchParams.get("state") ?? "";
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({ status: 502, json: async () => null })),
		);
		expect(await consumeOAuthCallback(callbackUrl(state))).toEqual({ status: "rejected", reason: "invalid" });
	});

	it("授权页因账号需改密而拒绝时，只在 state 匹配后回传对应原因并消费 pending", async () => {
		await startOAuthLogin();
		const state =
			new URL(openedAuthorizeUrl().searchParams.get("client_redirect") ?? "").searchParams.get("state") ?? "";
		const fetchMock = stubTokenFetch({ code: 0, data: { access_token: "a.b.c" } });

		expect(await consumeOAuthCallback(callbackUrl(state, "error=must_change_password"))).toEqual({
			status: "rejected",
			reason: "must_change_password",
		});
		expect(fetchMock).not.toHaveBeenCalled();
		// pending 已被消费，不能重放
		expect(await consumeOAuthCallback(callbackUrl(state))).toEqual({ status: "rejected", reason: "invalid" });
	});

	it("state 不匹配的拒绝回调不被信任为具体原因", async () => {
		await startOAuthLogin();
		expect(await consumeOAuthCallback(callbackUrl("other-state", "error=must_change_password"))).toEqual({
			status: "rejected",
			reason: "invalid",
		});
	});

	it("令牌交换返回必须改密时不交出令牌", async () => {
		await startOAuthLogin();
		const state =
			new URL(openedAuthorizeUrl().searchParams.get("client_redirect") ?? "").searchParams.get("state") ?? "";
		stubTokenFetch({
			code: 0,
			data: { access_token: "a.b.c", refresh_token: "r.1", must_change_password: true },
		});

		expect(await consumeOAuthCallback(callbackUrl(state))).toEqual({
			status: "rejected",
			reason: "must_change_password",
		});
	});
});
