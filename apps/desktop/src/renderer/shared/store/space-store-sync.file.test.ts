// @vitest-environment jsdom

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpaceStore } from "../../../main/spaces/space-store.js";
import { createSpaceStoreFileIo } from "../../../main/spaces/space-store-instance.js";
import type { SharedSpaceData, SpaceStoreSnapshot } from "../../../shared/spaces-ipc";
import { type SpaceStorePort, sharedSpacePart, startSpaceStoreSync } from "./space-store-sync";
import { INITIAL_SPACES, type SpaceState, spacesAtom } from "./spaces";

/**
 * 验收 1/2/3 的端到端最低层验证：Renderer 的启动握手与运行期同步接到**真实的**主进程存储与
 * 真实文件上，不用 mock 的 port。单元用例分别覆盖两侧，但「localStorage 里的空间真的落到
 * `spaces.v1.json`」「改空间真的写回该文件」「别的进程改写文件后界面跟着变」这三条只有把
 * 两边接起来才证得了。
 */

const icon = { kind: "solar" as const, value: "code" as const };

const LOCAL: SpaceState = {
	...INITIAL_SPACES,
	spaces: [{ id: "product", name: "Product", icon }],
	selected: "product",
	projects: { "/work/openastravia": "product" },
	conversations: {},
	locations: { product: { kind: "project", cwd: "/work/openastravia" } },
};

function memoryStorage() {
	const values = new Map<string, string>();
	return {
		values,
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => {
			values.set(key, value);
		},
	};
}

let dir: string;
let path: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "astravia-space-sync-"));
	path = join(dir, "spaces.v1.json");
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

/** 把真实的 SpaceStore 包成 Renderer 看到的 port：broadcast 落成订阅者回调。 */
function realPort() {
	const listeners = new Set<(snapshot: SpaceStoreSnapshot) => void>();
	const store = new SpaceStore({
		io: createSpaceStoreFileIo(path),
		onChanged: (snapshot) => {
			for (const listener of listeners) listener(snapshot);
		},
	});
	const port: SpaceStorePort = {
		sync: (request) => store.sync(request),
		save: (data) => store.save(data),
		onChanged: (handler) => {
			listeners.add(handler);
			return () => listeners.delete(handler);
		},
	};
	return { port, store, listeners };
}

async function readDocument(): Promise<Record<string, unknown>> {
	return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
}

async function settled(run: () => void): Promise<void> {
	run();
	// 握手/保存各是一次 IPC 往返：等宏任务与微任务都走完再断言。
	await vi.waitFor(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

describe("renderer sync over the real space store", () => {
	it("imports the renderer's cached spaces into a new file on first start", async () => {
		const jotai = createStore();
		jotai.set(spacesAtom, LOCAL);
		const { port } = realPort();
		const stop = startSpaceStoreSync(jotai, port, { storage: memoryStorage(), createId: () => "source-1" });

		await vi.waitFor(async () => {
			expect(await readDocument()).toMatchObject({
				schemaVersion: 1,
				importedSources: ["source-1"],
				data: sharedSpacePart(LOCAL),
			});
		});
		// 首帧读的还是本地缓存，不会先空一下再跳。
		expect(jotai.get(spacesAtom)).toEqual(LOCAL);
		stop();
	});

	it("writes a renderer edit back to the same file", async () => {
		const jotai = createStore();
		jotai.set(spacesAtom, LOCAL);
		const { port } = realPort();
		const storage = memoryStorage();
		const stop = startSpaceStoreSync(jotai, port, { storage, createId: () => "source-1" });
		await vi.waitFor(async () => {
			expect(await readDocument()).toMatchObject({ importedSources: ["source-1"] });
		});

		const renamed: SpaceState = {
			...jotai.get(spacesAtom),
			spaces: [{ ...LOCAL.spaces[0]!, name: "Renamed", siblingProjects: false }],
		};
		await settled(() => jotai.set(spacesAtom, renamed));
		await vi.waitFor(async () => {
			expect((await readDocument()).data).toMatchObject({
				spaces: [{ id: "product", name: "Renamed", icon, siblingProjects: false }],
			});
		});
		stop();
	});

	it("picks up a file rewritten by another process", async () => {
		const jotai = createStore();
		jotai.set(spacesAtom, LOCAL);
		const { port, store } = realPort();
		const stop = startSpaceStoreSync(jotai, port, { storage: memoryStorage(), createId: () => "source-1" });
		await vi.waitFor(async () => {
			expect(await readDocument()).toMatchObject({ importedSources: ["source-1"] });
		});

		// 另一个安装（共用 ~/.astravia）写入了它的空间；轮询发现后由 reloadFromDisk 广播。
		const other: SharedSpaceData = {
			spaces: [{ id: "client", name: "Client", icon }],
			projects: { "/work/client": "client" },
			conversations: {},
		};
		const document = await readDocument();
		await writeFile(path, JSON.stringify({ ...document, data: other }), "utf8");
		await store.reloadFromDisk();

		await vi.waitFor(() => {
			expect(sharedSpacePart(jotai.get(spacesAtom))).toEqual(other);
		});
		// 选中空间与上次位置只属于本应用：被删掉的空间回落到主空间，其余原样保留。
		expect(jotai.get(spacesAtom).selected).toBe("main");
		stop();
	});

	it("keeps this app's selection and last location when the shared spaces survive", async () => {
		const jotai = createStore();
		jotai.set(spacesAtom, LOCAL);
		const { port, store } = realPort();
		const stop = startSpaceStoreSync(jotai, port, { storage: memoryStorage(), createId: () => "source-1" });
		await vi.waitFor(async () => {
			expect(await readDocument()).toMatchObject({ importedSources: ["source-1"] });
		});

		// 另一个安装只是改了归属，空间本身还在。
		const other: SharedSpaceData = {
			spaces: [{ id: "product", name: "Product", icon }],
			projects: { "/work/other": "product" },
			conversations: {},
		};
		const document = await readDocument();
		await writeFile(path, JSON.stringify({ ...document, data: other }), "utf8");
		await store.reloadFromDisk();

		await vi.waitFor(() => {
			expect(sharedSpacePart(jotai.get(spacesAtom))).toEqual(other);
		});
		expect(jotai.get(spacesAtom).selected).toBe("product");
		expect(jotai.get(spacesAtom).locations).toEqual(LOCAL.locations);
		stop();
	});

	it("stays read-only when the file comes from a newer version", async () => {
		const future = JSON.stringify({ schemaVersion: 2, revision: 9, data: {} });
		await writeFile(path, future, "utf8");
		const jotai = createStore();
		jotai.set(spacesAtom, LOCAL);
		const { port } = realPort();
		const stop = startSpaceStoreSync(jotai, port, { storage: memoryStorage(), createId: () => "source-1" });

		await settled(() => undefined);
		await settled(() => jotai.set(spacesAtom, { ...LOCAL, projects: {} }));
		// 文件原样保留，界面继续只用本地缓存。
		expect(await readFile(path, "utf8")).toBe(future);
		expect(jotai.get(spacesAtom).projects).toEqual({});
		stop();
	});
});
