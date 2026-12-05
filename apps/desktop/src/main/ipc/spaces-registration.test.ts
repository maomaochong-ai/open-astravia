import { describe, expect, it, vi } from "vitest";

/**
 * IPC 注册与清理此前只有 `parseSpaceSyncRequest` 的用例：handler 是否真的挂上、
 * teardown 是否把 handler 与轮询都撤掉，都没有可失败断言。这里补上，否则
 * 「注册表漏一行」这类缺陷要等到实机点开侧栏才暴露。
 */

const bridge = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	removed: [] as string[],
	stopWatching: vi.fn(),
}));

vi.mock("electron", () => ({
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) => bridge.handlers.set(channel, handler),
		removeHandler: (channel: string) => {
			bridge.removed.push(channel);
			bridge.handlers.delete(channel);
		},
	},
}));

vi.mock("../spaces/space-store-instance.js", () => ({
	watchSpaceStore: () => bridge.stopWatching,
	getSpaceStore: () => ({
		sync: async (request: unknown) => ({ revision: 1, data: (request as { local: unknown }).local }),
		save: async (data: unknown) => ({ revision: 2, data }),
	}),
}));

const { SPACES_CHANNELS } = await import("../../shared/spaces-ipc.js");
const { registerSpacesIpc } = await import("./spaces.js");

describe("registerSpacesIpc", () => {
	it("registers both handlers, starts the watcher and cleans all of it up", async () => {
		const teardown = registerSpacesIpc();
		expect([...bridge.handlers.keys()].sort()).toEqual([SPACES_CHANNELS.SAVE, SPACES_CHANNELS.SYNC].sort());

		const sync = bridge.handlers.get(SPACES_CHANNELS.SYNC);
		await expect(sync?.({}, { sourceId: "s", local: { spaces: [] } })).resolves.toMatchObject({
			revision: 1,
			data: { spaces: [] },
		});
		const save = bridge.handlers.get(SPACES_CHANNELS.SAVE);
		await expect(save?.({}, { spaces: [] })).resolves.toMatchObject({ revision: 2 });

		teardown();
		expect(bridge.stopWatching).toHaveBeenCalledTimes(1);
		expect(bridge.removed.sort()).toEqual([SPACES_CHANNELS.SAVE, SPACES_CHANNELS.SYNC].sort());
		expect(bridge.handlers.size).toBe(0);
	});

	it("rejects a sync request without a source id at the boundary", async () => {
		const teardown = registerSpacesIpc();
		const sync = bridge.handlers.get(SPACES_CHANNELS.SYNC);
		// handler 同步抛：Electron 会把它转成 renderer 侧的 rejected promise，这里直接断言抛点。
		expect(() => sync?.({}, { local: {} })).toThrow("sourceId is required");
		teardown();
	});
});
