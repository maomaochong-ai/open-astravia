import { CapabilityHub } from "@astravia/capability-runtime";
import { CAPABILITY_ERROR_CODES, FOUNDATION_DESKTOP_CONTROL_CAPABILITIES } from "@astravia-org/capability-sdk";
import { describe, expect, it, vi } from "vitest";
import { DesktopControlError } from "../desktop-control/contracts.js";
import {
	type DesktopControlCapabilityService,
	registerDesktopDesktopControlProvider,
} from "./desktop-control-provider.js";

function service(overrides: Partial<DesktopControlCapabilityService> = {}): DesktopControlCapabilityService {
	return {
		elementSnapshot: vi.fn(async (input) => ({ target: input.target, revision: 1, elements: [] })),
		screenSnapshot: vi.fn(async (input) => ({
			target: input.target,
			revision: 2,
			dataUrl: "data:image/png;base64,AA==",
		})),
		act: vi.fn(async (input) => ({ target: input.target, revision: 3 })),
		launchApp: vi.fn(async () => ({ launched: true })),
		closeApp: vi.fn(async () => ({ closed: true })),
		overlay: vi.fn(async () => undefined),
		permissionStatus: vi.fn(async () => ({
			supported: true,
			microphone: true,
			accessibility: false,
			screenRecording: false,
		})),
		permissionRequest: vi.fn(async () => ({ granted: true })),
		...overrides,
	};
}

describe("desktop control capability provider", () => {
	it("forwards own-window snapshots and actions to the service", async () => {
		const hub = new CapabilityHub();
		const control = service();
		const registration = registerDesktopDesktopControlProvider(hub.foundation, () => control);
		try {
			await expect(
				hub.invoke(
					FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ELEMENT_SNAPSHOT,
					{ target: "own-window" },
					{ signal: new AbortController().signal, traceId: "dc-elements" },
				),
			).resolves.toMatchObject({ target: "own-window", revision: 1 });
			await expect(
				hub.invoke(
					FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ACT,
					{ target: "own-window", action: { type: "click", element: 0 } },
					{ signal: new AbortController().signal, traceId: "dc-act" },
				),
			).resolves.toMatchObject({ revision: 3 });
			await expect(
				hub.invoke(
					FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.CLOSE_APP,
					{ name: "Notepad" },
					{ signal: new AbortController().signal, traceId: "dc-close" },
				),
			).resolves.toEqual({ closed: true });
			expect(control.closeApp).toHaveBeenCalledWith({ name: "Notepad" }, expect.anything());
			expect(control.act).toHaveBeenCalledOnce();
		} finally {
			registration.dispose();
		}
	});

	it("maps permission and stale revision errors to capability errors", async () => {
		const hub = new CapabilityHub();
		const control = service({
			screenSnapshot: vi.fn(async () => {
				throw new DesktopControlError("permission_denied", "需要 screen-recording 权限");
			}),
			act: vi.fn(async () => {
				throw new DesktopControlError("stale_snapshot", "快照已过期");
			}),
		});
		const registration = registerDesktopDesktopControlProvider(hub.foundation, () => control);
		try {
			await expect(
				hub.invoke(
					FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.SCREEN_SNAPSHOT,
					{ target: "frontmost" },
					{ signal: new AbortController().signal, traceId: "dc-perm" },
				),
			).rejects.toMatchObject({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED });
			await expect(
				hub.invoke(
					FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ACT,
					{ target: "own-window", action: { type: "wait" }, snapshotRevision: 0 },
					{ signal: new AbortController().signal, traceId: "dc-stale" },
				),
			).rejects.toMatchObject({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT });
		} finally {
			registration.dispose();
		}
	});

	it("forwards overlay annotations to the service", async () => {
		const hub = new CapabilityHub();
		const control = service();
		const registration = registerDesktopDesktopControlProvider(hub.foundation, () => control);
		try {
			await expect(
				hub.invoke(
					FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.OVERLAY,
					{
						target: "frontmost",
						annotations: [{ kind: "point", point: { x: 500, y: 500 }, label: "发送" }],
						answer: "请点击发送",
					},
					{ signal: new AbortController().signal, traceId: "dc-overlay" },
				),
			).resolves.toBeUndefined();
			expect(control.overlay).toHaveBeenCalledWith(
				{
					target: "frontmost",
					annotations: [{ kind: "point", point: { x: 500, y: 500 }, label: "发送" }],
					answer: "请点击发送",
				},
				expect.any(AbortSignal),
			);
		} finally {
			registration.dispose();
		}
	});

	it("rejects pre-aborted invocations", async () => {
		const hub = new CapabilityHub();
		const registration = registerDesktopDesktopControlProvider(hub.foundation, () => service());
		const controller = new AbortController();
		controller.abort();
		try {
			await expect(
				hub.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.PERMISSION_STATUS, undefined, {
					signal: controller.signal,
					traceId: "dc-aborted",
				}),
			).rejects.toMatchObject({ code: CAPABILITY_ERROR_CODES.ABORTED });
		} finally {
			registration.dispose();
		}
	});
});
