import {
	CAPABILITY_ERROR_CODES,
	CapabilityError,
	type DesktopActionResult,
	type DesktopCloseAppResult,
	type DesktopElementSnapshot,
	type DesktopLaunchAppResult,
	type DesktopPermissionRequestResult,
	type DesktopPermissionStatus,
	type DesktopScreenSnapshot,
	FOUNDATION_DESKTOP_CONTROL_CAPABILITIES,
} from "@astravia-org/capability-sdk";
import { PLUGIN_CAPABILITY_PERMISSIONS, type PluginCapabilitySessionAccess } from "../types.js";

function objectInput(value: unknown): Record<string, unknown> {
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		throw new CapabilityError(CAPABILITY_ERROR_CODES.INVALID_INPUT, "Desktop control input must be an object");
	}
	return { ...(value as Record<string, unknown>) };
}

function requireTarget(raw: Record<string, unknown>): "own-window" | "frontmost" {
	const target = raw.target;
	if (target !== "own-window" && target !== "frontmost") {
		throw new CapabilityError(CAPABILITY_ERROR_CODES.INVALID_INPUT, "Desktop target must be own-window or frontmost");
	}
	return target;
}

export const pluginDesktopControlMethods = {
	desktopElementSnapshot(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		input: unknown,
	): Promise<DesktopElementSnapshot> {
		const raw = objectInput(input);
		const target = requireTarget(raw);
		const session =
			target === "frontmost"
				? this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST })
				: this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_OBSERVE });
		const parsed = FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ELEMENT_SNAPSHOT.parseInput({ ...raw, target });
		return session.access.client.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ELEMENT_SNAPSHOT, parsed);
	},

	desktopScreenSnapshot(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		input: unknown,
	): Promise<DesktopScreenSnapshot> {
		const raw = objectInput(input);
		const target = requireTarget(raw);
		const session =
			target === "frontmost"
				? this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST })
				: this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_OBSERVE });
		const parsed = FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.SCREEN_SNAPSHOT.parseInput({ target });
		return session.access.client.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.SCREEN_SNAPSHOT, parsed);
	},

	desktopAct(this: PluginCapabilitySessionAccess, sessionId: string, input: unknown): Promise<DesktopActionResult> {
		const raw = objectInput(input);
		const target = requireTarget(raw);
		const session =
			target === "frontmost"
				? this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST })
				: this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_INTERACT });
		const parsed = FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ACT.parseInput({ ...raw, target });
		return session.access.client.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ACT, parsed);
	},

	desktopLaunchApp(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		input: unknown,
	): Promise<DesktopLaunchAppResult> {
		const session = this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST });
		const parsed = FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.LAUNCH_APP.parseInput(objectInput(input));
		return session.access.client.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.LAUNCH_APP, parsed);
	},

	desktopCloseApp(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		input: unknown,
	): Promise<DesktopCloseAppResult> {
		const session = this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST });
		const parsed = FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.CLOSE_APP.parseInput(objectInput(input));
		return session.access.client.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.CLOSE_APP, parsed);
	},

	desktopOverlay(this: PluginCapabilitySessionAccess, sessionId: string, input: unknown): Promise<void> {
		const raw = objectInput(input);
		const target = requireTarget(raw);
		const session =
			target === "frontmost"
				? this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST })
				: this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_OBSERVE });
		const parsed = FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.OVERLAY.parseInput({ ...raw, target });
		return session.access.client.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.OVERLAY, parsed);
	},

	desktopPermissionStatus(this: PluginCapabilitySessionAccess, sessionId: string): Promise<DesktopPermissionStatus> {
		const session = this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_OBSERVE });
		return session.access.client.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.PERMISSION_STATUS, undefined);
	},

	desktopPermissionRequest(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		input: unknown,
	): Promise<DesktopPermissionRequestResult> {
		const session = this.session(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.DESKTOP_CONTROL_FRONTMOST });
		const parsed = FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.PERMISSION_REQUEST.parseInput(objectInput(input));
		return session.access.client.invoke(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.PERMISSION_REQUEST, parsed);
	},
};

export type PluginDesktopControlMethods = typeof pluginDesktopControlMethods;
