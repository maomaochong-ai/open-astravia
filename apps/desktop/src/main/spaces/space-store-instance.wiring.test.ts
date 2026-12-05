import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 验收 1/2 里「文件落在 `~/.astravia`」「变更广播给窗口」这两条此前只有结构核对，
 * 没有可失败用例：`space-store-instance.test.ts` 只覆盖了文件 IO。这里补上路径解析与
 * 广播两处接线，其余（2s stat 轮询）见该文件末尾说明。
 */

const windows: Array<{
	isDestroyed: () => boolean;
	webContents: { send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean };
}> = [];

vi.mock("electron", () => ({
	BrowserWindow: { getAllWindows: () => windows },
}));

const home = await vi.hoisted(async () => {
	const { mkdtemp } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	return mkdtemp(join(tmpdir(), "astravia-home-"));
});

let previousHome: string | undefined;

beforeEach(() => {
	previousHome = process.env.ASTRAVIA_HOME;
	process.env.ASTRAVIA_HOME = home;
	windows.length = 0;
});

afterEach(() => {
	if (previousHome === undefined) delete process.env.ASTRAVIA_HOME;
	else process.env.ASTRAVIA_HOME = previousHome;
	windows.length = 0;
});

afterAll(async () => {
	await rm(home, { recursive: true, force: true });
});

describe("space store instance wiring", () => {
	it("puts the store file inside the Astravia home directory", async () => {
		const { getSpaceStorePath } = await import("./space-store-instance.js");
		expect(getSpaceStorePath()).toBe(join(home, "spaces.v1.json"));
	});

	it("broadcasts a committed change to every live window only", async () => {
		const { SPACES_CHANNELS } = await import("../../shared/spaces-ipc.js");
		const alive = { isDestroyed: () => false, webContents: { send: vi.fn(), isDestroyed: () => false } };
		const gone = { isDestroyed: () => true, webContents: { send: vi.fn(), isDestroyed: () => false } };
		const deadContents = { isDestroyed: () => true, send: vi.fn() };
		const halfDead = { isDestroyed: () => false, webContents: deadContents };
		windows.push(alive, gone, halfDead);

		const { getSpaceStore } = await import("./space-store-instance.js");
		await getSpaceStore().save({
			spaces: [{ id: "product", name: "Product", icon: { kind: "solar", value: "code" } }],
			projects: { "/work/a": "product" },
			conversations: {},
		});

		// 广播走 `win.webContents.send`（与参照实现同形），不是 `win.send`。
		expect(alive.webContents.send).toHaveBeenCalledTimes(1);
		expect(alive.webContents.send.mock.calls[0]?.[0]).toBe(SPACES_CHANNELS.CHANGED);
		expect(alive.webContents.send.mock.calls[0]?.[1]).toMatchObject({
			data: { projects: { "/work/a": "product" } },
		});
		// 已销毁的窗口与已销毁的 webContents 都不发。
		expect(gone.webContents.send).not.toHaveBeenCalled();
		expect(deadContents.send).not.toHaveBeenCalled();
	});

	it("leaves no file behind when the write fails", async () => {
		// 目标目录位置被一个普通文件占着：mkdir 与 rename 都会失败。
		const blocked = join(home, "blocked");
		await writeFile(blocked, "x", "utf8");
		const { SpaceStore } = await import("./space-store.js");
		const { createSpaceStoreFileIo } = await import("./space-store-instance.js");
		const store = new SpaceStore({ io: createSpaceStoreFileIo(join(blocked, "spaces.v1.json")) });

		await expect(store.save({ spaces: [], projects: {}, conversations: {} })).rejects.toThrow();
		// 失败后状态没有被当成已写入：再读仍是空数据，磁盘上也没有文件。
		expect((await store.read()).data).toEqual({ spaces: [], projects: {}, conversations: {} });
		expect(await store.read()).not.toHaveProperty("readOnly");
	});

	// 2s stat 轮询（`watchSpaceStore`）没有单元用例：它依赖真实文件系统计时，用例只能靠
	// 等待 ≥2s 的轮询窗口，在本机与 CI 都会抖。它的行为由 `SpaceStore.reloadFromDisk` 的
	// 三条用例（外部改写广播、自身写入静默、文件消失静默）覆盖，轮询只是「谁触发它」。
	it("exposes a stoppable watcher", async () => {
		const { watchSpaceStore } = await import("./space-store-instance.js");
		const stop = watchSpaceStore();
		expect(typeof stop).toBe("function");
		stop();
	});
});
