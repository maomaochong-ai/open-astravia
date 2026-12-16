import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	settings: {} as Record<string, unknown>,
	send: vi.fn(),
	syncCredentialFile: vi.fn(),
	reloadServerAuth: vi.fn(async (_token: string | undefined) => undefined),
	setCloudBridge: vi.fn(),
	setLoopbackCallbackHandler: vi.fn(),
	startOAuthLogin: vi.fn(async () => undefined),
	reopenOAuthLogin: vi.fn(async () => undefined),
	consumeOAuthCallback: vi.fn(),
	passwordAuth: vi.fn(),
	changePassword: vi.fn(),
	confirmPasswordReset: vi.fn(),
	fetchSignupStatus: vi.fn(),
	requestPasswordReset: vi.fn(),
	sendSmsCode: vi.fn(),
	smsLogin: vi.fn(),
	sendEmailCode: vi.fn(),
	emailLogin: vi.fn(),
	twoFactorLogin: vi.fn(),
	fetchRemoteProviders: vi.fn(),
	registerCloudAuthIpc: vi.fn(() => vi.fn()),
	tryRefreshAccessToken: vi.fn(),
	clearStoredSession: vi.fn(),
	forgetRefreshToken: vi.fn(),
	scheduleProactiveRefresh: vi.fn(),
	registerCloudProxyIpc: vi.fn(() => vi.fn()),
	registerCloudEventIpc: vi.fn(() => vi.fn()),
	stopEventStream: vi.fn(),
	requestAstraviaGateway: vi.fn(),
	readUsableServerToken: vi.fn(() => "token"),
	notifyMediaProvidersChanged: vi.fn(),
}));

vi.mock("electron", () => ({
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
			mocks.handlers.set(channel, handler);
		},
		removeHandler: (channel: string) => {
			mocks.handlers.delete(channel);
		},
	},
}));
vi.mock("../cloud-bridge.js", () => ({ setCloudBridge: mocks.setCloudBridge }));
vi.mock("../constants.js", () => ({ DEFAULT_SERVER_URL: "https://api.example.test/api/v1" }));
vi.mock("../ipc/settings.js", () => ({
	readSettings: () => mocks.settings,
	updateSettings: (fn: (settings: Record<string, unknown>) => void) => fn(mocks.settings),
}));
vi.mock("../runtime.js", () => ({
	peekSharedRuntime: () => ({ reloadServerAuth: mocks.reloadServerAuth }),
}));
vi.mock("../media-generation/media-provider-events.js", () => ({
	notifyMediaProvidersChanged: mocks.notifyMediaProvidersChanged,
}));
vi.mock("../window-manager.js", () => ({
	getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: mocks.send } }),
}));
vi.mock("./auth/credential-store.js", () => ({ syncCredentialFile: mocks.syncCredentialFile }));
vi.mock("./auth/oauth-login.js", () => ({
	consumeOAuthCallback: mocks.consumeOAuthCallback,
	reopenOAuthLogin: mocks.reopenOAuthLogin,
	startOAuthLogin: mocks.startOAuthLogin,
}));
vi.mock("./auth/oauth-loopback.js", () => ({
	setLoopbackCallbackHandler: mocks.setLoopbackCallbackHandler,
}));
vi.mock("./auth/password-auth.js", () => ({
	changePassword: mocks.changePassword,
	confirmPasswordReset: mocks.confirmPasswordReset,
	emailLogin: mocks.emailLogin,
	fetchSignupStatus: mocks.fetchSignupStatus,
	passwordAuth: mocks.passwordAuth,
	requestPasswordReset: mocks.requestPasswordReset,
	sendEmailCode: mocks.sendEmailCode,
	sendSmsCode: mocks.sendSmsCode,
	smsLogin: mocks.smsLogin,
	twoFactorLogin: mocks.twoFactorLogin,
}));
vi.mock("./auth-session.js", () => ({
	clearStoredSession: mocks.clearStoredSession,
	fetchRemoteProviders: mocks.fetchRemoteProviders,
	forgetRefreshToken: mocks.forgetRefreshToken,
	readUsableServerToken: mocks.readUsableServerToken,
	registerCloudAuthIpc: mocks.registerCloudAuthIpc,
	scheduleProactiveRefresh: mocks.scheduleProactiveRefresh,
	tryRefreshAccessToken: mocks.tryRefreshAccessToken,
}));
vi.mock("./event-stream.js", () => ({
	registerCloudEventIpc: mocks.registerCloudEventIpc,
	stopEventStream: mocks.stopEventStream,
}));
vi.mock("./gateway.js", () => ({
	registerCloudProxyIpc: mocks.registerCloudProxyIpc,
	requestAstraviaGateway: mocks.requestAstraviaGateway,
}));

const { startCloudMain } = await import("./index.js");

interface AuthDeps {
	acceptSession: (tokens: {
		accessToken: string;
		refreshToken: string;
		mustChangePassword?: boolean;
	}) => Promise<void>;
}

function startHandle() {
	return startCloudMain({ receiveProtocolUrl: vi.fn() });
}

describe("云服务主进程登录回调", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	beforeEach(() => {
		vi.clearAllMocks();
		mocks.handlers.clear();
		for (const key of Object.keys(mocks.settings)) delete mocks.settings[key];
		mocks.registerCloudAuthIpc.mockReturnValue(vi.fn());
		mocks.registerCloudProxyIpc.mockReturnValue(vi.fn());
		mocks.registerCloudEventIpc.mockReturnValue(vi.fn());
		mocks.reloadServerAuth.mockResolvedValue(undefined);
	});

	it("授权回调成功后落盘、排程主动刷新，并通过无令牌事件通知渲染层", async () => {
		mocks.consumeOAuthCallback.mockResolvedValue({
			status: "accepted",
			tokens: { token: "a.b.c", refreshToken: "r.1" },
		});
		const handle = startHandle();

		expect(handle.handleProtocolUrl(new URL("astravia://oauth/callback?code=c1&state=s"))).toBe(true);

		await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith("astravia:auth:oauth-callback"));
		expect(mocks.send.mock.calls).toEqual([["astravia:auth:oauth-callback"]]);
		expect(mocks.settings).toMatchObject({ serverToken: "a.b.c", serverRefreshToken: "r.1" });
		expect(mocks.syncCredentialFile).toHaveBeenCalledWith("a.b.c");
		expect(mocks.reloadServerAuth).toHaveBeenCalledWith("a.b.c");
		expect(mocks.scheduleProactiveRefresh).toHaveBeenCalled();
	});

	it("非授权回调的深链不命中本模块", () => {
		const handle = startHandle();
		expect(handle.handleProtocolUrl(new URL("astravia://other/callback?code=c1"))).toBe(false);
		expect(handle.handleProtocolUrl(new URL("astravia://oauth/other"))).toBe(false);
		expect(mocks.consumeOAuthCallback).not.toHaveBeenCalled();
	});

	it("无效回调只通知拒绝原因，不落盘也不广播会话", async () => {
		mocks.consumeOAuthCallback.mockResolvedValue({ status: "rejected", reason: "invalid" });
		const handle = startHandle();

		handle.handleProtocolUrl(new URL("astravia://oauth/callback?state=s&code=c1"));

		await vi.waitFor(() =>
			expect(mocks.send).toHaveBeenCalledWith("astravia:auth:oauth-rejected", { reason: "invalid" }),
		);
		expect(mocks.send).toHaveBeenCalledTimes(1);
		expect(mocks.settings.serverToken).toBeUndefined();
		expect(mocks.syncCredentialFile).not.toHaveBeenCalled();
		expect(mocks.reloadServerAuth).not.toHaveBeenCalled();
		expect(mocks.scheduleProactiveRefresh).not.toHaveBeenCalled();
	});

	it("授权回调把强制改密原因原样通知渲染层，且不落盘", async () => {
		mocks.consumeOAuthCallback.mockResolvedValue({ status: "rejected", reason: "must_change_password" });
		const handle = startHandle();

		handle.handleProtocolUrl(new URL("astravia://oauth/callback?state=s&error=must_change_password"));

		await vi.waitFor(() =>
			expect(mocks.send).toHaveBeenCalledWith("astravia:auth:oauth-rejected", {
				reason: "must_change_password",
			}),
		);
		expect(mocks.send).toHaveBeenCalledTimes(1);
		expect(mocks.settings.serverToken).toBeUndefined();
		expect(mocks.syncCredentialFile).not.toHaveBeenCalled();
		expect(mocks.reloadServerAuth).not.toHaveBeenCalled();
	});

	it("密码登录先改密仍可落盘，改密完成后才广播正式会话", async () => {
		mocks.passwordAuth.mockImplementation(async (deps: AuthDeps) => {
			await deps.acceptSession({ accessToken: "pw-access", refreshToken: "pw-refresh", mustChangePassword: true });
			return { ok: true, mustChangePassword: true };
		});
		mocks.changePassword.mockResolvedValue({ ok: true });
		startHandle();

		const loginHandler = mocks.handlers.get("astravia:auth:password-login");
		expect(loginHandler).toBeDefined();
		const loginResult = await loginHandler?.(null, "login", { username: "u", password: "p" });

		expect(loginResult).toEqual({ ok: true, mustChangePassword: true });
		expect(mocks.settings).toMatchObject({
			serverToken: "pw-access",
			serverRefreshToken: "pw-refresh",
			serverPasswordChangePending: true,
		});
		expect(mocks.syncCredentialFile).not.toHaveBeenCalled();
		expect(mocks.reloadServerAuth).not.toHaveBeenCalled();
		expect(mocks.send).not.toHaveBeenCalled();
		expect(mocks.stopEventStream).toHaveBeenCalled();

		const changeHandler = mocks.handlers.get("astravia:auth:change-password");
		const changed = await changeHandler?.(null, { oldPassword: "old", newPassword: "new" });

		expect(changed).toEqual({ ok: true });
		await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith("astravia:auth:oauth-callback"));
		expect(mocks.send.mock.calls).toEqual([["astravia:auth:oauth-callback"]]);
		expect(mocks.settings.serverPasswordChangePending).toBeUndefined();
		expect(mocks.syncCredentialFile).toHaveBeenCalledWith("pw-access");
		expect(mocks.reloadServerAuth).toHaveBeenCalledWith("pw-access");
		expect(mocks.scheduleProactiveRefresh).toHaveBeenCalled();
	});

	it("改密期间令牌被刷新轮换时，改密完成后保留最新令牌而不是写回旧快照", async () => {
		mocks.passwordAuth.mockImplementation(async (deps: AuthDeps) => {
			await deps.acceptSession({ accessToken: "pw-access", refreshToken: "pw-refresh", mustChangePassword: true });
			return { ok: true, mustChangePassword: true };
		});
		mocks.changePassword.mockImplementation(async () => {
			mocks.settings.serverToken = "rotated-access";
			mocks.settings.serverRefreshToken = "rotated-refresh";
			return { ok: true };
		});
		startHandle();
		await mocks.handlers.get("astravia:auth:password-login")?.(null, "login", { username: "u", password: "p" });

		const changed = await mocks.handlers.get("astravia:auth:change-password")?.(null, {
			oldPassword: "old",
			newPassword: "new",
		});

		expect(changed).toEqual({ ok: true });
		await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith("astravia:auth:oauth-callback"));
		expect(mocks.settings).toMatchObject({
			serverToken: "rotated-access",
			serverRefreshToken: "rotated-refresh",
		});
		expect(mocks.settings.serverPasswordChangePending).toBeUndefined();
		expect(mocks.syncCredentialFile).toHaveBeenCalledWith("rotated-access");
		expect(mocks.reloadServerAuth).toHaveBeenCalledWith("rotated-access");
	});

	it("会话状态查询只返回是否已登录，不交出令牌", () => {
		mocks.settings.serverToken = "a.b.c";
		mocks.settings.serverRefreshToken = "r.1";
		startHandle();

		const stateHandler = mocks.handlers.get("astravia:auth:get-session-state");
		expect(stateHandler?.()).toEqual({ signedIn: true });

		mocks.settings.serverPasswordChangePending = true;
		expect(stateHandler?.()).toEqual({ signedIn: false });
		expect(mocks.clearStoredSession).toHaveBeenCalledOnce();

		delete mocks.settings.serverToken;
		expect(stateHandler?.()).toEqual({ signedIn: false });
	});

	it("登出会停事件流、清本地凭据并尽力吊销服务端 refresh token", async () => {
		mocks.settings.serverToken = "a.b.c";
		mocks.settings.serverRefreshToken = "r.1";
		const fetchMock = vi.fn(async () => ({ ok: true }));
		vi.stubGlobal("fetch", fetchMock);
		startHandle();

		const logoutHandler = mocks.handlers.get("astravia:auth:logout");
		await logoutHandler?.();

		expect(mocks.stopEventStream).toHaveBeenCalledOnce();
		expect(mocks.clearStoredSession).toHaveBeenCalledOnce();
		expect(fetchMock).toHaveBeenCalledWith(
			"https://api.example.test/api/v1/auth/logout",
			expect.objectContaining({
				method: "POST",
				body: JSON.stringify({ refresh_token: "r.1" }),
			}),
		);
	});

	it("忘记刷新令牌与销毁时清理 IPC 和资源", () => {
		const handle = startHandle();
		const teardownAuth = mocks.registerCloudAuthIpc.mock.results[0]?.value as ReturnType<typeof vi.fn>;
		const teardownProxy = mocks.registerCloudProxyIpc.mock.results[0]?.value as ReturnType<typeof vi.fn>;
		const teardownEvent = mocks.registerCloudEventIpc.mock.results[0]?.value as ReturnType<typeof vi.fn>;

		const forgetHandler = mocks.handlers.get("astravia:auth:forget-refresh-token");
		forgetHandler?.();
		expect(mocks.forgetRefreshToken).toHaveBeenCalledOnce();

		expect(mocks.handlers.has("astravia:auth:get-session-state")).toBe(true);
		expect(mocks.handlers.has("astravia:cloud:events-start")).toBe(false);
		handle.teardown();

		expect(mocks.setCloudBridge).toHaveBeenLastCalledWith(null);
		expect(teardownAuth).toHaveBeenCalledOnce();
		expect(teardownProxy).toHaveBeenCalledOnce();
		expect(teardownEvent).toHaveBeenCalledOnce();
		expect(mocks.handlers.has("astravia:auth:get-session-state")).toBe(false);
		expect(mocks.handlers.has("astravia:auth:logout")).toBe(false);
		expect(mocks.handlers.has("astravia:auth:forget-refresh-token")).toBe(false);
	});
});
