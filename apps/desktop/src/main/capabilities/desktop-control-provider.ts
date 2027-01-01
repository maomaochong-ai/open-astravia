import { bindCapability, type CapabilityRegistry } from "@astravia/capability-runtime";
import {
	CAPABILITY_ERROR_CODES,
	CapabilityError,
	type Disposable,
	FOUNDATION_DESKTOP_CONTROL_CAPABILITIES,
} from "@astravia-org/capability-sdk";
import { DesktopControlError } from "../desktop-control/contracts.js";
import type { DesktopControlService } from "../desktop-control/desktop-control-service.js";

const DESKTOP_CONTROL_PROVIDER_OWNER = "astravia.foundation.desktop-control";

export type DesktopControlCapabilityService = Pick<
	DesktopControlService,
	| "elementSnapshot"
	| "screenSnapshot"
	| "act"
	| "launchApp"
	| "closeApp"
	| "overlay"
	| "permissionStatus"
	| "permissionRequest"
>;

function assertNotAborted(signal: AbortSignal): void {
	if (signal.aborted) {
		throw new CapabilityError(CAPABILITY_ERROR_CODES.ABORTED, "Desktop control invocation was aborted");
	}
}

function mapDesktopControlError(error: unknown): never {
	if (!(error instanceof DesktopControlError)) throw error;
	const code =
		error.code === "permission_denied"
			? CAPABILITY_ERROR_CODES.ACCESS_DENIED
			: error.code === "invalid_request" || error.code === "stale_snapshot"
				? CAPABILITY_ERROR_CODES.INVALID_INPUT
				: CAPABILITY_ERROR_CODES.PROVIDER_FAILED;
	throw new CapabilityError(code, error.message, { cause: error });
}

async function executeDesktop<Output>(operation: () => Promise<Output>, signal: AbortSignal): Promise<Output> {
	assertNotAborted(signal);
	try {
		const output = await operation();
		assertNotAborted(signal);
		return output;
	} catch (error) {
		if (signal.aborted) {
			throw new CapabilityError(CAPABILITY_ERROR_CODES.ABORTED, "Desktop control invocation was aborted", {
				cause: error,
			});
		}
		mapDesktopControlError(error);
	}
}

/**
 * 桌面操控基础能力提供方：把 `cap.foundation.astravia.desktop-control.*` 绑定到当前窗口的
 * DesktopControlService。服务在窗口装配后才存在，因此以 getter 延迟取用。
 */
export function registerDesktopDesktopControlProvider(
	registry: CapabilityRegistry,
	resolveService: () => DesktopControlCapabilityService,
): Disposable {
	return registry.registerOwner(DESKTOP_CONTROL_PROVIDER_OWNER, [
		bindCapability(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ELEMENT_SNAPSHOT, {
			execute: async (input, context) =>
				executeDesktop(() => resolveService().elementSnapshot(input, context.signal), context.signal),
		}),
		bindCapability(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.SCREEN_SNAPSHOT, {
			execute: async (input, context) =>
				executeDesktop(() => resolveService().screenSnapshot(input, context.signal), context.signal),
		}),
		bindCapability(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.ACT, {
			execute: async (input, context) =>
				executeDesktop(() => resolveService().act(input, context.signal), context.signal),
		}),
		bindCapability(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.LAUNCH_APP, {
			execute: async (input, context) =>
				executeDesktop(() => resolveService().launchApp(input, context.signal), context.signal),
		}),
		bindCapability(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.CLOSE_APP, {
			execute: async (input, context) =>
				executeDesktop(() => resolveService().closeApp(input, context.signal), context.signal),
		}),
		bindCapability(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.OVERLAY, {
			execute: async (input, context) =>
				executeDesktop(async () => {
					await resolveService().overlay(input, context.signal);
					return undefined;
				}, context.signal),
		}),
		bindCapability(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.PERMISSION_STATUS, {
			execute: async (_input, context) =>
				executeDesktop(() => resolveService().permissionStatus(context.signal), context.signal),
		}),
		bindCapability(FOUNDATION_DESKTOP_CONTROL_CAPABILITIES.PERMISSION_REQUEST, {
			execute: async (input, context) =>
				executeDesktop(() => resolveService().permissionRequest(input, context.signal), context.signal),
		}),
	]);
}
