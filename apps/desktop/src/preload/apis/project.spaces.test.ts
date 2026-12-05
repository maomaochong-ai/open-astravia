import { describe, expect, it, vi } from "vitest";

/**
 * preload 的三个新方法与通道名此前只有「结构核对」，没有可失败断言：把 `SPACES_CHANNELS.SAVE`
 * 接到 SYNC 通道上、或 `onSpacesChanged` 忘记 removeListener，都不会被任何用例拦住。
 */

const ipc = vi.hoisted(() => ({
	invoked: [] as Array<{ channel: string; args: unknown[] }>,
	listeners: new Map<string, (event: unknown, data: unknown) => void>(),
	removed: [] as Array<{ channel: string; listener: unknown }>,
}));

vi.mock("electron", () => ({
	ipcRenderer: {
		invoke: async (channel: string, ...args: unknown[]) => {
			ipc.invoked.push({ channel, args });
			return { revision: 1, data: { spaces: [], projects: {}, conversations: {} } };
		},
		on: (channel: string, listener: (event: unknown, data: unknown) => void) => {
			ipc.listeners.set(channel, listener);
		},
		removeListener: (channel: string, listener: unknown) => {
			ipc.removed.push({ channel, listener });
		},
	},
}));

const { SPACES_CHANNELS } = await import("../../shared/spaces-ipc.js");
const { createProjectApi } = await import("./project.js");

type IpcRendererLike = Parameters<typeof createProjectApi>[0];
const renderer = (await import("electron")).ipcRenderer as unknown as IpcRendererLike;

describe("preload project spaces API", () => {
	it("routes sync and save to their own channels", async () => {
		const api = createProjectApi(renderer).project;
		const request = { sourceId: "s", local: { spaces: [], projects: {}, conversations: {} }, localDirty: false };
		await api.syncSpaces(request);
		await api.saveSpaces(request.local);

		expect(ipc.invoked.map((call) => call.channel)).toEqual([SPACES_CHANNELS.SYNC, SPACES_CHANNELS.SAVE]);
		expect(ipc.invoked[0]?.args).toEqual([request]);
		expect(ipc.invoked[1]?.args).toEqual([request.local]);
	});

	it("subscribes to the changed channel and removes the same listener", () => {
		const api = createProjectApi(renderer).project;
		const seen: unknown[] = [];
		const dispose = api.onSpacesChanged((snapshot) => seen.push(snapshot));

		const listener = ipc.listeners.get(SPACES_CHANNELS.CHANGED);
		expect(listener).toBeTypeOf("function");
		listener?.({}, { revision: 3, data: { spaces: [], projects: {}, conversations: {} } });
		expect(seen).toEqual([{ revision: 3, data: { spaces: [], projects: {}, conversations: {} } }]);

		dispose();
		expect(ipc.removed).toEqual([{ channel: SPACES_CHANNELS.CHANGED, listener }]);
	});
});
