import type { DesktopApi } from "@preload/api";
import type { DesktopConfigData } from "@preload/api-types/config";
import { describe, expect, it } from "vitest";
import { wrapHostApiConfigCache } from "./config-cache";

function makeConfig(workspacePath: string): DesktopConfigData {
	return {
		schemaVersion: 1,
		projects: [],
		archivedProjects: [],
		workspacePath,
		notificationPreferences: {
			turnComplete: { banner: true, sound: "none", scope: "background" },
			questionPending: { banner: true, sound: "none", scope: "background" },
		},
	} as unknown as DesktopConfigData;
}

describe("wrapHostApiConfigCache", () => {
	it("coalesces concurrent in-flight config.get() calls and serves within TTL", async () => {
		let now = 1_000;
		let getCalls = 0;
		let resolveFirst!: (value: DesktopConfigData) => void;
		const secondConfig = makeConfig("/second");
		const api = wrapHostApiConfigCache(
			{
				config: {
					get: () => {
						getCalls += 1;
						if (getCalls === 1) {
							return new Promise<DesktopConfigData>((resolve) => {
								resolveFirst = resolve;
							});
						}
						return Promise.resolve(secondConfig);
					},
					checkSandboxDirectory: async () => null,
					set: async () => {},
					recheckSandbox: async () => undefined,
					onProjectsChanged: () => () => {},
					onShortcutsChanged: () => () => {},
				},
			} as Partial<DesktopApi>,
			{ ttlMs: 2_000, now: () => now },
		);

		const p1 = api.config!.get();
		const p2 = api.config!.get();
		expect(getCalls).toBe(1);

		const firstConfig = makeConfig("/first");
		resolveFirst(firstConfig);
		expect(await Promise.all([p1, p2])).toEqual([firstConfig, firstConfig]);

		// Within TTL -> returns cached value without another IPC.
		now = 2_500;
		expect(await api.config!.get()).toBe(firstConfig);
		expect(getCalls).toBe(1);

		// Past TTL -> fetches fresh value.
		now = 3_500;
		expect(await api.config!.get()).toBe(secondConfig);
		expect(getCalls).toBe(2);
	});

	it("invalidates cached and in-flight config on config.set, project mutations, and change events", async () => {
		const now = 1_000;
		let onProjectsChangedHandler: (() => void) | undefined;
		const snapshots = [makeConfig("/v1"), makeConfig("/v2"), makeConfig("/v3"), makeConfig("/v4")];
		let getCalls = 0;

		const api = wrapHostApiConfigCache(
			{
				config: {
					get: async () => snapshots[getCalls++]!,
					set: async () => {},
					onProjectsChanged: (handler: () => void) => {
						onProjectsChangedHandler = handler;
						return () => {};
					},
					onShortcutsChanged: () => () => {},
				},
				project: {
					create: async () => ({ path: "/new", name: "new" }),
					open: async () => ({ path: "/open", name: "open" }),
					remove: async () => {},
					archive: async () => {},
					unarchive: async () => {},
					readMeta: async () => null,
				},
			} as unknown as Partial<DesktopApi>,
			{ ttlMs: 2_000, now: () => now },
		);

		api.config!.onProjectsChanged(() => {});

		expect(await api.config!.get()).toBe(snapshots[0]);
		await api.config!.set({ workspacePath: "/v2" });
		expect(await api.config!.get()).toBe(snapshots[1]);

		await api.project!.create({ name: "demo" });
		expect(await api.config!.get()).toBe(snapshots[2]);

		onProjectsChangedHandler?.();
		expect(await api.config!.get()).toBe(snapshots[3]);
		expect(getCalls).toBe(4);
	});

	it("does not cache rejected config.get() calls and isolates separate API instances", async () => {
		const recovered = makeConfig("/ok");
		let callsA = 0;
		let callsB = 0;

		const apiA = wrapHostApiConfigCache({
			config: {
				get: async () => {
					callsA += 1;
					if (callsA === 1) throw new Error("boom");
					return recovered;
				},
			},
		} as unknown as Partial<DesktopApi>);
		const apiB = wrapHostApiConfigCache({
			config: {
				get: async () => {
					callsB += 1;
					return makeConfig("/b");
				},
			},
		} as unknown as Partial<DesktopApi>);

		await expect(apiA.config!.get()).rejects.toThrow("boom");
		expect(await apiA.config!.get()).toBe(recovered);
		expect(await apiB.config!.get()).toEqual(makeConfig("/b"));
		expect(callsA).toBe(2);
		expect(callsB).toBe(1);
	});
});
