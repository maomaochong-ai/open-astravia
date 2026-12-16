import type { BrowserWindow } from "electron";
import { describe, expect, it } from "vitest";
import type { UpdaterState } from "../preload/api-types/updater.js";
import { createLazyUpdaterService } from "./updater.js";
import type { UpdateEngine } from "./updater-engine.js";
import { UpdaterService } from "./updater-service.js";

describe("createLazyUpdaterService", () => {
	it("returns idle state before initialization without loading electron-updater", () => {
		let loaded = false;
		const service = createLazyUpdaterService(
			async () => {
				loaded = true;
				throw new Error("should not be called");
			},
			() => "0.6.50",
		);

		expect(service.getState()).toEqual({ phase: "idle", currentVersion: "0.6.50" });
		expect(loaded).toBe(false);
	});

	it("initializes once on demand and forwards pending mainWindow state updates", async () => {
		let readyCalls = 0;
		let loadCalls = 0;
		const emittedStates: UpdaterState[] = [];
		const win = {
			isDestroyed: () => false,
			webContents: {
				send: (_channel: string, state: UpdaterState) => {
					emittedStates.push(state);
				},
			},
		} as unknown as BrowserWindow;

		const engine: UpdateEngine = {
			onAppReady: async () => {
				readyCalls += 1;
			},
			checkForUpdates: async () => ({ hasUpdate: false, info: { version: "0.6.50" } }),
			downloadUpdate: () => ({ promise: Promise.resolve([]), cancel: () => {} }),
			quitAndInstall: async () => {},
		};
		const realService = new UpdaterService(engine, "0.6.50", "in-app", (key) => key, {
			periodicCheckIntervalMs: 0,
		});
		const lazy = createLazyUpdaterService(
			async () => {
				loadCalls += 1;
				return realService;
			},
			() => "0.6.50",
		);

		lazy.setMainWindow(win);
		expect(loadCalls).toBe(0);

		const [, checked] = await Promise.all([lazy.onAppReady(), lazy.check()]);
		expect(loadCalls).toBe(1);
		expect(readyCalls).toBe(1);
		expect(checked).toMatchObject({ phase: "idle", currentVersion: "0.6.50", latestVersion: "0.6.50" });
		expect(emittedStates.at(-1)).toMatchObject({ phase: "idle", latestVersion: "0.6.50" });
		lazy.dispose();
	});
});
