import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	settings: {} as Record<string, unknown>,
	send: vi.fn(),
	log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
	broadcastUnauthorized: vi.fn(),
	tryRefreshAccessToken: vi.fn(),
}));

vi.mock("electron", () => ({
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

const { parseSseBuffer, registerCloudEventIpc, startEventStream, stopEventStream } = await import("./event-stream.js");

function streamResponse(text: string): Response {
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(encoder.encode(text));
			controller.close();
		},
	});
	return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

describe("主进程 SSE 解析与转发", () => {
	it("解析多行 data、注释、CRLF，并保留未完成尾部", () => {
		const { events, rest } = parseSseBuffer(
			": ping\r\nevent: connected\r\ndata: {}\r\n\r\nevent: message\r\ndata: line1\r\ndata: line2\r\n\r\nevent: partial\r\ndata: {",
		);

		expect(events).toEqual([
			{ event: "connected", data: "{}" },
			{ event: "message", data: "line1\nline2" },
		]);
		expect(rest).toBe("event: partial\ndata: {");
	});

	beforeEach(() => {
		vi.clearAllMocks();
		mocks.handlers.clear();
		for (const key of Object.keys(mocks.settings)) delete mocks.settings[key];
		mocks.settings.serverToken = "access-1";
	});

	afterEach(() => {
		stopEventStream();
		vi.unstubAllGlobals();
	});

	it("连接上游事件流后只向渲染层广播状态与事件载荷，不广播令牌", async () => {
		const fetchMock = vi.fn(async () =>
			streamResponse(
				'event: connected\ndata: {"timestamp":"t"}\n\nevent: message\ndata: {"type":"notification","payload":{"id":7}}\n\n',
			),
		);
		vi.stubGlobal("fetch", fetchMock);

		startEventStream();

		await vi.waitFor(() =>
			expect(mocks.send).toHaveBeenCalledWith("astravia:cloud:event", {
				event: "message",
				data: { id: 7 },
			}),
		);
		expect(fetchMock).toHaveBeenCalledWith(
			"https://api.example.test/api/v1/events/stream?token=access-1",
			expect.objectContaining({ headers: expect.objectContaining({ Accept: "text/event-stream" }) }),
		);
		expect(mocks.send).toHaveBeenCalledWith("astravia:cloud:state", "connecting");
		expect(mocks.send).toHaveBeenCalledWith("astravia:cloud:state", "connected");
		const sentToRenderer = JSON.stringify(mocks.send.mock.calls);
		expect(sentToRenderer).not.toContain("access-1");
	});

	it("上游 401 且 refresh 被拒绝时广播未授权并结束事件流", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(null, { status: 401 })),
		);
		mocks.tryRefreshAccessToken.mockResolvedValue({ status: "unauthorized" });

		startEventStream();

		await vi.waitFor(() => expect(mocks.broadcastUnauthorized).toHaveBeenCalledOnce());
		expect(mocks.tryRefreshAccessToken).toHaveBeenCalledOnce();
		expect(mocks.send).toHaveBeenCalledWith("astravia:cloud:state", "disconnected");
	});

	it("上游 401 刷新暂时失败时保留会话并按退避重连", async () => {
		vi.useFakeTimers();
		try {
			const fetchMock = vi.fn(async () => new Response(null, { status: 401 }));
			vi.stubGlobal("fetch", fetchMock);
			mocks.tryRefreshAccessToken.mockResolvedValue({ status: "transient" });

			startEventStream();
			await vi.waitFor(() => expect(mocks.tryRefreshAccessToken).toHaveBeenCalledOnce());
			expect(mocks.broadcastUnauthorized).not.toHaveBeenCalled();

			await vi.advanceTimersByTimeAsync(1500);
			expect(fetchMock).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("待改密期间启动事件流不连接上游并保持断开", async () => {
		mocks.settings.serverPasswordChangePending = true;
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		startEventStream();

		await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith("astravia:cloud:state", "disconnected"));
		expect(fetchMock).not.toHaveBeenCalled();
		expect(mocks.tryRefreshAccessToken).not.toHaveBeenCalled();
	});

	it("停止事件流会中止连接，重复启动幂等；IPC 注册与销毁对称", () => {
		const teardown = registerCloudEventIpc();
		expect([...mocks.handlers.keys()].sort()).toEqual(["astravia:cloud:events-start", "astravia:cloud:events-stop"]);

		const fetchMock = vi.fn(async () => streamResponse(""));
		vi.stubGlobal("fetch", fetchMock);
		startEventStream();
		startEventStream();
		expect(fetchMock).toHaveBeenCalledOnce();

		stopEventStream();
		teardown();
		expect(mocks.handlers.size).toBe(0);
		expect(mocks.send).toHaveBeenLastCalledWith("astravia:cloud:state", "disconnected");
	});
});
