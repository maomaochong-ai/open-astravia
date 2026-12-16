/**
 * 远程控制侧的设备信息。主机名与系统标识的实现在 `../device/host-info.js`——云登录的
 * 授权 URL 也要用同一份，两边各写一遍会漂移（例如一边去 `.local` 另一边不去）。
 */
import { deviceDisplayName, hardwareSummary, hostnameDerivedDeviceId, platformLabel } from "../device/host-info.js";

export { deviceDisplayName as desktopDisplayName, platformLabel as formatOsLabel };

/** 远程配对的设备标识：主机名派生。重名/改名都会影响它，只用于配对匹配，不做审计主键。 */
export function desktopDeviceId(): string {
	return hostnameDerivedDeviceId();
}

export function desktopHardware(): { cpu?: string; ram?: string } {
	return hardwareSummary();
}
