import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const send = vi.fn();
	const settings: Record<string, unknown> = {};
	const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() };
	return {
		send,
		settings,
		log,
		syncCredentialFile: vi.fn(),
		reloadServerAuth: vi.fn(async (_token: string | undefined) => undefined),
		handlers: new Map<string, (...args: unknown[]) => unknown>(),
	};
});

vi.mock("electron", () => ({
	app: { on: vi.fn(), off: vi.fn() },
	BrowserWindow: {
		getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: mocks.send } }],
	},
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
			mocks.handlers.set(channel, handler);
		},
		removeHandler: (channel: string) => {
			mocks.handlers.delete(channel);
		},
	},
	powerMonitor: { on: vi.fn(), off: vi.fn() },
}));
vi.mock("../constants.js", () => ({ DEFAULT_SERVER_URL: "https://api.example.test/api/v1" }));
vi.mock("../ipc/settings.js", () => ({
	readSettings: () => mocks.settings,
	updateSettings: (fn: (settings: Record<string, unknown>) => void) => fn(mocks.settings),
}));
vi.mock("../logger.js", () => ({ getAppLogger: () => mocks.log }));
vi.mock("../runtime.js", () => ({
	peekSharedRuntime: () => ({ reloadServerAuth: mocks.reloadServerAuth }),
}));
vi.mock("./auth/credential-store.js", () => ({
	syncCredentialFile: mocks.syncCredentialFile,
}));

const {
	clearStoredSession,
	fetchRemoteProviders,
	forgetRefreshToken,
	readUsableServerToken,
	registerCloudAuthIpc,
	scheduleProactiveRefresh,
	tryRefreshAccessToken,
} = await import("./auth-session.js");

function accessToken(expSeconds: number): string {
	const payload = Buffer.from(JSON.stringify({ exp: expSeconds }), "utf8").toString("base64url");
	return `header.${payload}.signature`;
}

const NOW = new Date("2026-01-01T00:00:00Z");

describe("云会话令牌刷新", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
		vi.clearAllMocks();
		mocks.handlers.clear();
		for (const key of Object.keys(mocks.settings)) delete mocks.settings[key];
		mocks.settings.serverRefreshToken = "old-refresh";
		mocks.reloadServerAuth.mockResolvedValue(undefined);
	});

	afterEach(() => {
		forgetRefreshToken();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("刷新成功后只落盘并同步运行时，不向渲染层广播令牌", async () => {
		const fresh = accessToken(Math.floor(NOW.getTime() / 1000) + 3600);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({
				status: 200,
				ok: true,
				json: async () => ({
					code: 0,
					data: { access_token: fresh, refresh_token: "new-refresh" },
				}),
			})),
		);

		const outcome = await tryRefreshAccessToken();

		expect(outcome).toEqual({ status: "ok", accessToken: fresh });
		expect(mocks.settings).toMatchObject({
			serverToken: fresh,
			serverRefreshToken: "new-refresh",
		});
		expect(mocks.syncCredentialFile).toHaveBeenCalledWith(fresh);
		expect(mocks.reloadServerAuth).toHaveBeenCalledWith(fresh);
		expect(mocks.send).not.toHaveBeenCalled();
	});

	it("按 access token 到期时间排程主动刷新，不广播新令牌", async () => {
		const expSeconds = Math.floor(NOW.getTime() / 1000) + 3600;
		mocks.settings.serverToken = accessToken(expSeconds);
		const fetchMock = vi.fn(async () => ({
			status: 200,
			ok: true,
			json: async () => ({
				code: 0,
				data: { access_token: accessToken(expSeconds), refresh_token: "rotated" },
			}),
		}));
		vi.stubGlobal("fetch", fetchMock);

		scheduleProactiveRefresh();
		expect(fetchMock).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(3600_000 - 5 * 60_000);

		expect(fetchMock).toHaveBeenCalledOnce();
		expect(mocks.send).not.toHaveBeenCalled();
	});

	it("忘记 refresh token 会删除它并取消已排程的主动刷新", async () => {
		const expSeconds = Math.floor(NOW.getTime() / 1000) + 3600;
		mocks.settings.serverToken = accessToken(expSeconds);
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		scheduleProactiveRefresh();
		forgetRefreshToken();

		expect(mocks.settings.serverRefreshToken).toBeUndefined();
		await vi.advanceTimersByTimeAsync(3600_000);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("等待强制改密时刷新令牌只落盘，不下沉给运行时也不写凭据文件", async () => {
		mocks.settings.serverPasswordChangePending = true;
		const fresh = accessToken(Math.floor(NOW.getTime() / 1000) + 3600);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({
				status: 200,
				ok: true,
				json: async () => ({
					code: 0,
					data: { access_token: fresh, refresh_token: "new-refresh" },
				}),
			})),
		);

		const outcome = await tryRefreshAccessToken();

		expect(outcome).toEqual({ status: "ok", accessToken: fresh });
		expect(mocks.settings).toMatchObject({
			serverToken: fresh,
			serverRefreshToken: "new-refresh",
			serverPasswordChangePending: true,
		});
		expect(mocks.syncCredentialFile).not.toHaveBeenCalled();
		expect(mocks.reloadServerAuth).not.toHaveBeenCalled();
	});

	it("待改密期间不向常规鉴权请求提供令牌", async () => {
		mocks.settings.serverToken = "pending-access";
		mocks.settings.serverPasswordChangePending = true;
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		expect(readUsableServerToken()).toBeUndefined();
		await expect(fetchRemoteProviders()).resolves.toEqual({ providers: {}, error: "未登录" });

		const teardown = registerCloudAuthIpc();
		try {
			const subscriptionHandler = mocks.handlers.get("astravia:subscription:status");
			await expect(subscriptionHandler?.()).resolves.toEqual({ status: null, error: "未登录" });
		} finally {
			teardown();
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("正常登录态可用令牌返回 access token，空令牌按未登录处理", () => {
		mocks.settings.serverToken = "access-1";
		expect(readUsableServerToken()).toBe("access-1");
		mocks.settings.serverToken = "";
		expect(readUsableServerToken()).toBeUndefined();
	});

	it("清空会话会删除两个令牌并同步清空凭据文件与运行时", () => {
		mocks.settings.serverToken = accessToken(Math.floor(NOW.getTime() / 1000) + 3600);
		mocks.settings.serverRefreshToken = "stored-refresh";
		mocks.settings.serverPasswordChangePending = true;

		clearStoredSession();

		expect(mocks.settings.serverToken).toBeUndefined();
		expect(mocks.settings.serverRefreshToken).toBeUndefined();
		expect(mocks.settings.serverPasswordChangePending).toBeUndefined();
		expect(mocks.syncCredentialFile).toHaveBeenCalledWith(undefined);
		expect(mocks.reloadServerAuth).toHaveBeenCalledWith(undefined);
	});
});
