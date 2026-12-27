import type { IpcRenderer } from "electron";
import { expect, it } from "vitest";
import { createAppLifecycleApi } from "./app-lifecycle.js";

it("exposes the launch id passed by the main process", () => {
	const ipc = {} as IpcRenderer;
	expect(createAppLifecycleApi(ipc, ["electron", "--astravia-launch-id=abc"]).appLifecycle.launchId).toBe("abc");
	expect(createAppLifecycleApi(ipc, ["electron"]).appLifecycle.launchId).toBeNull();
});
