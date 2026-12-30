import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { ipcMain, Notification, shell, systemPreferences } from "electron";
import {
	checkHelperPermissions,
	hasRequestedHelperPermissions,
	requestHelperPermissions,
} from "../appshot/appshot-service.js";
import { HELPER_REGISTERED_PANES, PANE_URLS, type PermissionKind } from "./permission-panes.js";

export type PermissionStatus = "granted" | "denied" | "unknown";

interface PermissionsSnapshot {
	fullDiskAccess: PermissionStatus;
	accessibility: PermissionStatus;
	notifications: PermissionStatus;
	screenRecording: PermissionStatus;
	microphone: PermissionStatus;
}

const WINDOWS_MICROPHONE_PRIVACY_URI = "ms-settings:privacy-microphone";

function checkMicrophonePermission(): PermissionStatus {
	if (process.platform !== "darwin" && process.platform !== "win32") return "unknown";
	try {
		const status = systemPreferences.getMediaAccessStatus("microphone");
		if (status === "granted") return "granted";
		if (status === "denied" || status === "restricted") return "denied";
		return "unknown";
	} catch {
		return "unknown";
	}
}

const CHANNELS = {
	CHECK_ALL: "astravia:permissions:check-all",
	OPEN_PANE: "astravia:permissions:open-pane",
} as const;

// 受 TCC 保护的探测目标。优先选机器上一定存在的路径；
// 任一存在且能读 → 已授权；任一遇到 EACCES/EPERM → 未授权；全部 ENOENT → 未知。
const FDA_PROBE_PATHS = [
	// TCC 数据库本身一定存在、受 FDA 保护，最稳的探针
	join(homedir(), "Library", "Application Support", "com.apple.TCC", "TCC.db"),
	// 退路：Safari 书签（用过 Safari 的机器一定有）
	join(homedir(), "Library", "Safari", "Bookmarks.plist"),
	// 再退路：Mail 容器
	join(homedir(), "Library", "Mail"),
];

async function checkFullDiskAccess(): Promise<PermissionStatus> {
	let sawDenied = false;
	for (const probe of FDA_PROBE_PATHS) {
		try {
			await access(probe);
			return "granted";
		} catch (err) {
			const code = (err as NodeJS.ErrnoException).code;
			if (code === "EACCES" || code === "EPERM") {
				sawDenied = true;
			}
			// ENOENT 等：换下一个探针
		}
	}
	return sawDenied ? "denied" : "unknown";
}

// accessibility / screenRecording 现在查的是独立 TCC 主体「Astravia Computer Use」helper 的权限
// （非本 Electron 进程），单一来源为 appshot-service.ts 的 checkHelperPermissions。
async function checkHelperTccPermissions(): Promise<Pick<PermissionsSnapshot, "accessibility" | "screenRecording">> {
	const { accessibility, screenRecording } = await checkHelperPermissions();
	return {
		accessibility: accessibility ? "granted" : "denied",
		screenRecording: screenRecording ? "granted" : "denied",
	};
}

function checkNotifications(): PermissionStatus {
	// macOS 上 Electron 没有公开 API 查询通知授权状态（UNUserNotificationCenter 未暴露），
	// 只能判断「通知后端是否可用」。返回 unknown，由 UI 文案显式告知用户需手动确认。
	if (!Notification.isSupported()) return "denied";
	return "unknown";
}

async function snapshot(): Promise<PermissionsSnapshot> {
	if (process.platform !== "darwin") {
		return {
			fullDiskAccess: "unknown",
			accessibility: "unknown",
			notifications: "unknown",
			screenRecording: "unknown",
			microphone: checkMicrophonePermission(),
		};
	}
	const [fullDiskAccess, helperPermissions, notifications] = await Promise.all([
		checkFullDiskAccess(),
		checkHelperTccPermissions(),
		Promise.resolve(checkNotifications()),
	]);
	return { fullDiskAccess, notifications, microphone: checkMicrophonePermission(), ...helperPermissions };
}

export function registerPermissionsIpc(): () => void {
	ipcMain.handle(CHANNELS.CHECK_ALL, async () => snapshot());

	ipcMain.handle(CHANNELS.OPEN_PANE, async (_event, kind: unknown) => {
		if (typeof kind !== "string" || !(kind in PANE_URLS)) {
			throw new Error(`Invalid permission kind: ${String(kind)}`);
		}
		const permissionKind = kind as PermissionKind;
		if (permissionKind === "microphone") {
			if (process.platform === "darwin") {
				try {
					if (systemPreferences.getMediaAccessStatus("microphone") === "not-determined") {
						await systemPreferences.askForMediaAccess("microphone");
					}
				} catch {
					// 查询/请求失败时仍打开系统设置，让用户手动勾选。
				}
				await shell.openExternal(PANE_URLS.microphone);
				return;
			}
			if (process.platform === "win32") {
				await shell.openExternal(WINDOWS_MICROPHONE_PRIVACY_URI);
				return;
			}
			return;
		}
		if (process.platform !== "darwin") return;
		// helper 从没请求过时，系统设置对应列表里不会有 Astravia Computer Use 这一条，
		// 用户就找不到可以勾选的地方。但每项服务只请求一次：重复请求只会再叠一个系统框，
		// 而不会多出可勾选项 —— 真正生效的是面板里的勾选。
		if (HELPER_REGISTERED_PANES.has(permissionKind)) {
			const service = permissionKind === "accessibility" ? "accessibility" : "screen-recording";
			if (!hasRequestedHelperPermissions(service)) {
				await requestHelperPermissions(service);
			}
		}
		await shell.openExternal(PANE_URLS[permissionKind]);
	});

	return () => {
		ipcMain.removeHandler(CHANNELS.CHECK_ALL);
		ipcMain.removeHandler(CHANNELS.OPEN_PANE);
	};
}
