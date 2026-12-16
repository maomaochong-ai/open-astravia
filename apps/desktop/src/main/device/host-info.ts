import { cpus, hostname, platform, release, totalmem } from "node:os";

/**
 * 主机身份的三个纯函数。放在 `main/device/` 而不是某条业务链路里：
 * 云登录（授权 URL 带设备信息）与远程控制（配对设备列表）都要用，两边各自实现会漂移。
 */

/** 面向人的设备名：主机名去掉 `.local` 后缀。 */
export function deviceDisplayName(): string {
	return hostname().replace(/\.local$/i, "") || "Astravia Desktop";
}

/** 面向人的系统标识，例如 `Windows (10.0.26100)`。 */
export function platformLabel(): string {
	const version = release();
	switch (platform()) {
		case "win32":
			return `Windows (${version})`;
		case "darwin":
			return `macOS (${version})`;
		case "linux":
			return `Linux (${version})`;
		default:
			return `${platform()} (${version})`;
	}
}

/** 远程控制用的设备标识。注意它由主机名派生，会重名、会被用户改——只适合展示与匹配，
 *  不适合当审计主键（审计主键见 `installation.ts` 的 installationId）。 */
export function hostnameDerivedDeviceId(): string {
	return `desktop-${hostname()
		.replace(/[^A-Za-z0-9_-]/g, "-")
		.slice(0, 64)}`;
}

export function hardwareSummary(): { cpu?: string; ram?: string } {
	return { cpu: cpus()[0]?.model, ram: formatMemory(totalmem()) };
}

function formatMemory(bytes: number): string {
	const gigabytes = bytes / 1024 ** 3;
	if (gigabytes >= 1) return `${gigabytes.toFixed(1)} GB`;
	return `${Math.round(bytes / 1024 ** 2)} MB`;
}
