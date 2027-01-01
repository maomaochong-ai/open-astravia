import { CAPABILITY_ERROR_CODES, FOUNDATION_DESKTOP_CONTROL_CAPABILITIES } from "@astravia-org/capability-sdk";
import { describe, expect, it } from "vitest";
import { PLUGIN_CAPABILITY_PERMISSIONS, PluginCapabilityAdapter } from "../index.js";
import { RecordingAccessFactory } from "./helpers/recording-access-factory.js";

function createAdapter(permissions: readonly string[]) {
	const access = new RecordingAccessFactory();
	const adapter = new PluginCapabilityAdapter(access, {
		isOfficialPlugin: () => false,
		resolvePermissions: () => permissions,
	});
	return { access, adapter, sessionId: adapter.openSession("publisher") };
}

describe("PluginCapabilityAdapter desktop-control permissions", () => {
	it("observe permission grants only own-window observation capabilities", async () => {
		const { access, adapter, sessionId } = createAdapter([PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_OBSERVE]);
		await expect(adapter.desktopElementSnapshot(sessionId, { target: "own-window" })).resolves.toMatchObject({
			target: "own-window",
		});
		await expect(adapter.desktopScreenSnapshot(sessionId, { target: "own-window" })).resolves.toMatchObject({
			dataUrl: expect.stringContaining("data:image/png"),
		});
		await expect(adapter.desktopPermissionStatus(sessionId)).resolves.toMatchObject({ supported: true });
		expect(access.invocations.map((entry) => entry.capabilityId)).toEqual([
			FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ELEMENT_SNAPSHOT.id,
			FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.SCREEN_SNAPSHOT.id,
			FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.PERMISSION_STATUS.id,
		]);

		expect(() =>
			adapter.desktopAct(sessionId, { target: "own-window", action: { type: "click", element: 0 } }),
		).toThrowError(expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }));
		expect(() => adapter.desktopElementSnapshot(sessionId, { target: "frontmost" })).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);
		expect(() => adapter.desktopOverlay(sessionId, { target: "frontmost", annotations: [] })).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);
	});

	it("interact grants own-window actions only, and rejects frontmost targets", async () => {
		const { adapter, sessionId } = createAdapter([
			PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_OBSERVE,
			PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_INTERACT,
		]);
		await expect(
			adapter.desktopAct(sessionId, { target: "own-window", action: { type: "click", point: { x: 10, y: 20 } } }),
		).resolves.toMatchObject({ target: "own-window" });
		expect(() => adapter.desktopAct(sessionId, { target: "frontmost", action: { type: "wait" } })).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);
		expect(() => adapter.desktopLaunchApp(sessionId, { name: "Finder" })).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);
		expect(() => adapter.desktopCloseApp(sessionId, { name: "Notepad" })).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);
	});

	it("frontmost grants cross-application observe/act, launch and permission request", async () => {
		const { adapter, sessionId } = createAdapter([PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST]);
		await expect(adapter.desktopElementSnapshot(sessionId, { target: "frontmost" })).resolves.toMatchObject({
			target: "own-window",
		});
		await expect(
			adapter.desktopAct(sessionId, { target: "frontmost", action: { type: "key", combo: "Escape" } }),
		).resolves.toMatchObject({ target: "own-window" });
		await expect(adapter.desktopLaunchApp(sessionId, { name: "Finder" })).resolves.toMatchObject({ launched: true });
		await expect(adapter.desktopCloseApp(sessionId, { name: "Notepad" })).resolves.toMatchObject({ closed: true });
		await expect(adapter.desktopPermissionRequest(sessionId, { permission: "accessibility" })).resolves.toMatchObject(
			{
				granted: true,
			},
		);
		await expect(
			adapter.desktopOverlay(sessionId, {
				target: "frontmost",
				annotations: [{ kind: "point", point: { x: 10, y: 20 } }],
			}),
		).resolves.toBeUndefined();
	});

	it("opens a session when observe, interact and frontmost are all granted", async () => {
		const { adapter, sessionId } = createAdapter([
			PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_OBSERVE,
			PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_INTERACT,
			PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST,
		]);
		await expect(adapter.desktopElementSnapshot(sessionId, { target: "frontmost" })).resolves.toMatchObject({
			target: "own-window",
		});
		await expect(
			adapter.desktopAct(sessionId, { target: "frontmost", action: { type: "key", combo: "Escape" } }),
		).resolves.toMatchObject({ target: "own-window" });
		await expect(adapter.desktopLaunchApp(sessionId, { name: "Finder" })).resolves.toMatchObject({ launched: true });
	});

	it("rejects malformed target and input before invoking", () => {
		const { adapter, sessionId } = createAdapter([PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_OBSERVE]);
		expect(() => adapter.desktopElementSnapshot(sessionId, { target: "desktop" })).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT }),
		);
		expect(() => adapter.desktopElementSnapshot(sessionId, null)).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT }),
		);
	});
});
