import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	settings: {} as Record<string, unknown>,
	log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
	broadcastUnauthorized: vi.fn(),
	tryRefreshAccessToken: vi.fn(),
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
vi.mock("../constants.js", () => ({ DEFAULT_SERVER_URL: "https://api.example.test/api/v1" }));
vi.mock("../ipc/settings.js", () => ({ readSettings: () => mocks.settings }));
vi.mock("../logger.js", () => ({ getAppLogger: () => mocks.log }));
vi.mock("./auth-session.js", () => ({
	broadcastUnauthorized: mocks.broadcastUnauthorized,
	readUsableServerToken: () => {
		if (mocks.settings.serverPasswordChangePending === true) return undefined;
		const token = mocks.settings.serverToken;
		return typeof token === "string" && token !== "" ? token : undefined;
	},
	tryRefreshAccessToken: mocks.tryRefreshAccessToken,
}));

const { registerCloudProxyIpc, requestAstraviaBinary, requestAstraviaGateway, requestAstraviaProxy } = await import(
	"./gateway.js"
);

function jsonResponse(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

describe("Astravia 云请求代理", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.handlers.clear();
		for (const key of Object.keys(mocks.settings)) delete mocks.settings[key];
		mocks.settings.serverToken = "access-1";
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("拒绝绝对地址、目录穿越、反斜杠、fragment 与空路径", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		for (const path of [
			"",
			"  ",
			"../admin",
			"a/../b",
			"a/%2e%2e/b",
			"https://evil.test/api/v1/x",
			"//evil.test/x",
			"a\\b",
			"abilities/market#fragment",
		]) {
			const result = await requestAstraviaProxy({ path });
			expect(result).toMatchObject({ ok: false, status: 400, message: "Invalid request path" });
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("代理保留相对路径与查询串，并在登录态下附带令牌", async () => {
		const fetchMock = vi.fn(async () => jsonResponse(200, { code: 0, message: "ok", data: { items: [1] } }));
		vi.stubGlobal("fetch", fetchMock);

		const result = await requestAstraviaProxy({
			path: "/abilities/market?type=plugin&q=my%20skill",
		});

		expect(result).toEqual({
			ok: true,
			status: 200,
			code: 0,
			message: "ok",
			data: { items: [1] },
		});
		expect(fetchMock).toHaveBeenCalledWith(
			"https://api.example.test/api/v1/abilities/market?type=plugin&q=my%20skill",
			expect.objectContaining({
				method: "GET",
				headers: expect.objectContaining({ Authorization: "Bearer access-1" }),
			}),
		);
	});

	it("匿名端点未登录时也能代理请求，且不附带 Authorization", async () => {
		delete mocks.settings.serverToken;
		const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) =>
			jsonResponse(200, { code: 0, data: { ok: true } }),
		);
		vi.stubGlobal("fetch", fetchMock);

		const result = await requestAstraviaProxy({ path: "info" });

		expect(result.ok).toBe(true);
		const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
		expect(headers.Authorization).toBeUndefined();
	});

	it("代理 401 且 refresh 为暂时性失败时保留会话，返回可重试状态", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => jsonResponse(401, { code: 40105 })),
		);
		mocks.tryRefreshAccessToken.mockResolvedValue({ status: "transient" });

		const result = await requestAstraviaProxy({ path: "me" });

		expect(result).toMatchObject({ ok: false, status: 0, message: "网络异常，请稍后重试" });
		expect(mocks.broadcastUnauthorized).not.toHaveBeenCalled();
	});

	it("代理 401 且 refresh 被拒绝时广播未授权", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => jsonResponse(401, { code: 40105 })),
		);
		mocks.tryRefreshAccessToken.mockResolvedValue({ status: "unauthorized" });

		const result = await requestAstraviaProxy({ path: "me" });

		expect(result).toMatchObject({ ok: false, status: 401, message: "Unauthorized" });
		expect(mocks.broadcastUnauthorized).toHaveBeenCalledOnce();
	});

	it("代理 401 刷新成功时用新令牌重试，重试仍 401 才广播未授权", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(jsonResponse(401, { code: 40105 }))
			.mockResolvedValueOnce(jsonResponse(401, { code: 40105 }));
		vi.stubGlobal("fetch", fetchMock);
		mocks.tryRefreshAccessToken.mockResolvedValue({ status: "ok", accessToken: "access-2" });

		const result = await requestAstraviaProxy({ path: "me" });

		expect(result).toMatchObject({ ok: false, status: 401 });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		const retryHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
		expect(retryHeaders.Authorization).toBe("Bearer access-2");
		expect(mocks.broadcastUnauthorized).toHaveBeenCalledOnce();
	});

	it("网关请求未登录时直接返回未登录且不发请求", async () => {
		delete mocks.settings.serverToken;
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const result = await requestAstraviaGateway({ path: "me" });

		expect(result).toMatchObject({ ok: false, status: 401, message: "Not signed in" });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("二进制下载返回字节与内容类型，401 刷新后重试成功", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response(null, { status: 401 }))
			.mockResolvedValueOnce(
				new Response(Uint8Array.from([1, 2, 3]), {
					status: 200,
					headers: { "content-type": "application/zip" },
				}),
			);
		vi.stubGlobal("fetch", fetchMock);
		mocks.tryRefreshAccessToken.mockResolvedValue({ status: "ok", accessToken: "access-2" });

		const result = await requestAstraviaBinary("abilities/plugin/demo/download");

		expect(result.ok).toBe(true);
		expect(result.status).toBe(200);
		expect(result.contentType).toBe("application/zip");
		expect(Array.from(result.bytes ?? [])).toEqual([1, 2, 3]);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("二进制下载遇到暂时性 refresh 失败返回可重试状态而不广播登出", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(null, { status: 401 })),
		);
		mocks.tryRefreshAccessToken.mockResolvedValue({ status: "transient" });

		const result = await requestAstraviaBinary("abilities/plugin/demo/download");

		expect(result).toEqual({ ok: false, status: 0, message: "网络异常，请稍后重试" });
		expect(mocks.broadcastUnauthorized).not.toHaveBeenCalled();
	});

	it("待改密期间代理、网关与下载都不附带待改密令牌", async () => {
		mocks.settings.serverPasswordChangePending = true;
		const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
			if (url.includes("/download")) {
				return new Response(Uint8Array.from([1, 2]), { status: 200 });
			}
			return jsonResponse(200, { code: 0, data: { ok: true } });
		});
		vi.stubGlobal("fetch", fetchMock);

		const proxy = await requestAstraviaProxy({ path: "info" });
		expect(proxy.ok).toBe(true);
		const proxyHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
		expect(proxyHeaders.Authorization).toBeUndefined();

		const gateway = await requestAstraviaGateway({ path: "me" });
		expect(gateway).toMatchObject({ ok: false, status: 401, message: "Not signed in" });

		const binary = await requestAstraviaBinary("abilities/plugin/demo/download");
		expect(binary.ok).toBe(true);
		const binaryHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
		expect(binaryHeaders.Authorization).toBeUndefined();
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(mocks.tryRefreshAccessToken).not.toHaveBeenCalled();
	});

	it("注册的代理 IPC 入口再次收窄渲染层参数", async () => {
		const teardown = registerCloudProxyIpc();
		expect([...mocks.handlers.keys()].sort()).toEqual(["astravia:cloud:request", "astravia:cloud:request-binary"]);
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const requestHandler = mocks.handlers.get("astravia:cloud:request");
		await expect(requestHandler?.(null, { path: "../escape" })).resolves.toMatchObject({ status: 400 });
		expect(fetchMock).not.toHaveBeenCalled();

		teardown();
		expect(mocks.handlers.size).toBe(0);
	});
});
