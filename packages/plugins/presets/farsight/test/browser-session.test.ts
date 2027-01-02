import { describe, expect, it, vi } from "vitest";
import { FarsightBrowserBridge } from "../src/browser-session";
import { translateFarsight } from "../src/i18n";

const t = (key: string) => translateFarsight(key, "zh");

function state(sessionId: string, url: string) {
	return { sessionId, revision: 1, url, title: "Search" };
}

describe("FarsightBrowserBridge", () => {
	it("reopens the managed browser when the previous pinned tab is gone", async () => {
		const sessions = {
			get: vi.fn(async (id: string) => ({ id, status: "ready" })),
			create: vi
				.fn()
				.mockResolvedValueOnce({ id: "browser-old", status: "ready" })
				.mockResolvedValueOnce({ id: "browser-new", status: "ready" }),
			close: vi.fn(async () => undefined),
		};
		const navigate = vi
			.fn()
			.mockRejectedValueOnce(new Error('Browser engine command failed: {"code":"tab_gone"}'))
			.mockResolvedValueOnce(state("browser-new", "https://cn.bing.com/search?q=test"));
		const bridge = new FarsightBrowserBridge(
			{
				runtime: { status: async () => ({ phase: "ready" }), install: vi.fn() },
				sessions,
				navigate,
			} as never,
			t,
		);
		const page = await bridge.navigate("https://www.bing.com/search?q=test");
		expect(sessions.close).toHaveBeenCalledWith("browser-old");
		expect(sessions.create).toHaveBeenCalledTimes(2);
		expect(navigate).toHaveBeenLastCalledWith("browser-new", "https://www.bing.com/search?q=test");
		expect(page.url).toContain("bing.com/search");
	});

	it("retries when navigation reports success but the pinned tab stays about:blank", async () => {
		const sessions = {
			get: vi.fn(async (id: string) => ({ id, status: "ready" })),
			create: vi
				.fn()
				.mockResolvedValueOnce({ id: "browser-blank", status: "ready" })
				.mockResolvedValueOnce({ id: "browser-ok", status: "ready" }),
			close: vi.fn(async () => undefined),
		};
		const navigate = vi
			.fn()
			.mockResolvedValueOnce(state("browser-blank", "about:blank"))
			.mockResolvedValueOnce(state("browser-ok", "https://cn.bing.com/search?q=test"));
		const bridge = new FarsightBrowserBridge(
			{
				runtime: { status: async () => ({ phase: "ready" }), install: vi.fn() },
				sessions,
				navigate,
			} as never,
			t,
		);
		const page = await bridge.navigate("https://www.bing.com/search?q=test");
		expect(sessions.close).toHaveBeenCalledWith("browser-blank");
		expect(sessions.create).toHaveBeenCalledTimes(2);
		expect(page.url).toContain("cn.bing.com");
	});

	it("appends readable page text to managed browser snapshots for summaries", async () => {
		const bridge = new FarsightBrowserBridge(
			{
				runtime: { status: async () => ({ phase: "ready" }), install: vi.fn() },
				sessions: {
					get: vi.fn(async (id: string) => ({ id, status: "ready" })),
					create: vi.fn(async () => ({ id: "browser-1", status: "ready" })),
					close: vi.fn(async () => undefined),
				},
				navigate: vi.fn(async () => state("browser-1", "https://example.com")),
				snapshot: vi.fn(async () => ({
					sessionId: "browser-1",
					revision: 2,
					url: "https://example.com",
					title: "Example",
					content: '@e1 [link] "More"',
				})),
				readText: vi.fn(async () => ({
					sessionId: "browser-1",
					url: "https://example.com",
					text: "这是一段搜索结果正文。",
					truncated: false,
				})),
			} as never,
			t,
		);
		const context = await bridge.snapshot();
		expect(context?.snapshot).toContain('@e1 [link] "More"');
		expect(context?.snapshot).toContain("Page text:");
		expect(context?.snapshot).toContain("这是一段搜索结果正文。");
	});

	it("throws a clear error if the fresh session also stays blank", async () => {
		const sessions = {
			get: vi.fn(async (id: string) => ({ id, status: "ready" })),
			create: vi
				.fn()
				.mockResolvedValueOnce({ id: "browser-1", status: "ready" })
				.mockResolvedValueOnce({ id: "browser-2", status: "ready" }),
			close: vi.fn(async () => undefined),
		};
		const bridge = new FarsightBrowserBridge(
			{
				runtime: { status: async () => ({ phase: "ready" }), install: vi.fn() },
				sessions,
				navigate: vi.fn(async (id: string) => state(id, "about:blank")),
			} as never,
			t,
		);
		await expect(bridge.navigate("https://www.bing.com/search?q=test")).rejects.toThrow("空白页");
	});

	it("keeps the interactive snapshot when reading page text fails", async () => {
		const bridge = new FarsightBrowserBridge(
			{
				runtime: { status: async () => ({ phase: "ready" }), install: vi.fn() },
				sessions: {
					get: vi.fn(async (id: string) => ({ id, status: "ready" })),
					create: vi.fn(async () => ({ id: "browser-1", status: "ready" })),
					close: vi.fn(async () => undefined),
				},
				snapshot: vi.fn(async () => ({
					sessionId: "browser-1",
					revision: 2,
					url: "https://example.com",
					title: "Example",
					content: '@e1 [link] "More"',
				})),
				readText: vi.fn(async () => {
					throw new Error("read blocked");
				}),
			} as never,
			t,
		);
		const context = await bridge.snapshot();
		expect(context).toEqual({
			kind: "managed",
			url: "https://example.com",
			title: "Example",
			snapshot: '@e1 [link] "More"',
		});
	});

	it("drops the stale session when a snapshot reports tab_gone and rebuilds on the next call", async () => {
		const sessions = {
			get: vi.fn(async (id: string) => ({ id, status: "ready" })),
			create: vi
				.fn()
				.mockResolvedValueOnce({ id: "browser-old", status: "ready" })
				.mockResolvedValueOnce({ id: "browser-new", status: "ready" }),
			close: vi.fn(async () => undefined),
		};
		const snapshot = vi
			.fn()
			.mockRejectedValueOnce(new Error('Browser engine command failed: {"code":"tab_gone"}'))
			.mockResolvedValueOnce({
				sessionId: "browser-new",
				revision: 3,
				url: "https://example.com",
				title: "Example",
				content: "@e1 [link]",
			});
		const bridge = new FarsightBrowserBridge(
			{
				runtime: { status: async () => ({ phase: "ready" }), install: vi.fn() },
				sessions,
				snapshot,
			} as never,
			t,
		);
		expect(await bridge.snapshot()).toBeNull();
		expect(sessions.close).toHaveBeenCalledWith("browser-old");
		expect(bridge.hasSession()).toBe(false);
		const context = await bridge.snapshot();
		expect(sessions.create).toHaveBeenCalledTimes(2);
		expect(context?.url).toBe("https://example.com");
	});

	it("recreates a managed session after close", async () => {
		const sessions = {
			get: vi.fn(async (id: string) => ({ id, status: "ready" })),
			create: vi
				.fn()
				.mockResolvedValueOnce({ id: "browser-a", status: "ready" })
				.mockResolvedValueOnce({ id: "browser-b", status: "ready" }),
			close: vi.fn(async () => undefined),
		};
		const navigate = vi.fn(async (id: string) => state(id, "https://example.com"));
		const bridge = new FarsightBrowserBridge(
			{
				runtime: { status: async () => ({ phase: "ready" }), install: vi.fn() },
				sessions,
				navigate,
			} as never,
			t,
		);
		await bridge.navigate("https://example.com");
		expect(bridge.hasSession()).toBe(true);
		expect(bridge.currentUrl).toBe("https://example.com");
		await bridge.close();
		expect(bridge.hasSession()).toBe(false);
		expect(bridge.currentUrl).toBeNull();
		expect(sessions.close).toHaveBeenCalledWith("browser-a");
		await bridge.navigate("https://example.com");
		expect(sessions.create).toHaveBeenCalledTimes(2);
		expect(navigate).toHaveBeenLastCalledWith("browser-b", "https://example.com");
	});

	it("drops a stale session when an action reports tab_gone without retrying the action", async () => {
		const sessions = {
			get: vi.fn(async (id: string) => ({ id, status: "ready" })),
			create: vi
				.fn()
				.mockResolvedValueOnce({ id: "browser-old", status: "ready" })
				.mockResolvedValueOnce({ id: "browser-new", status: "ready" }),
			close: vi.fn(async () => undefined),
		};
		const act = vi.fn().mockRejectedValueOnce(new Error('Browser engine command failed: {"code":"tab_gone"}'));
		const bridge = new FarsightBrowserBridge(
			{
				runtime: { status: async () => ({ phase: "ready" }), install: vi.fn() },
				sessions,
				act,
				snapshot: vi.fn(async () => ({
					sessionId: "browser-new",
					revision: 5,
					url: "https://example.com",
					title: "Example",
					content: "@e1 [link]",
				})),
			} as never,
			t,
		);
		await expect(bridge.act({ type: "back" })).rejects.toThrow("tab_gone");
		expect(act).toHaveBeenCalledTimes(1);
		expect(sessions.close).toHaveBeenCalledWith("browser-old");
		expect(bridge.hasSession()).toBe(false);
		const context = await bridge.snapshot();
		expect(sessions.create).toHaveBeenCalledTimes(2);
		expect(context?.url).toBe("https://example.com");
	});
});
