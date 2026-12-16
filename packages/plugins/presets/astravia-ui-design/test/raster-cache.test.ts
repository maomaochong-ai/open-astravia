/**
 * 位图库的打开：库被别的窗口挡住升级时，画布照样能用（这一回不用缓存），而不是一直等。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

interface FakeRequest {
	result: { close(): void; onversionchange: (() => void) | null };
	transaction: null;
	onupgradeneeded: (() => void) | null;
	onsuccess: (() => void) | null;
	onerror: (() => void) | null;
	onblocked: (() => void) | null;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

describe("raster cache", () => {
	it("runs without the cache instead of waiting when another window blocks the upgrade", async () => {
		const requests: FakeRequest[] = [];
		const connection = {
			closed: false,
			close() {
				connection.closed = true;
			},
			onversionchange: null,
		};
		vi.stubGlobal("indexedDB", {
			open: () => {
				const request: FakeRequest = {
					result: connection,
					transaction: null,
					onupgradeneeded: null,
					onsuccess: null,
					onerror: null,
					onblocked: null,
				};
				requests.push(request);
				// 旧渲染进程开着旧版本的库：升级被挡，onsuccess 迟迟不来。
				queueMicrotask(() => request.onblocked?.());
				return request;
			},
		});
		const { loadTiles } = await import("../src/canvas/raster-cache");
		await expect(loadTiles("/design.astd")).resolves.toEqual([]);
		// 旧窗口终于让路：迟到的连接用不上，要关掉。
		requests[0].onsuccess?.();
		expect(connection.closed).toBe(true);
	});
});
