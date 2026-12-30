import type { CustomScheme } from "electron";
import { APP_ASSET_PROTOCOL_SCHEME } from "../shared/app-asset-protocol.js";
import { FILE_PROTOCOL_SCHEME } from "../shared/file-protocol.js";

/**
 * 自定义 scheme 特权声明。主进程入口必须在 app ready 前同步调用
 * `protocol.registerSchemesAsPrivileged`，这里只放纯常量，避免提前加载各协议处理器
 * 及其背后的 IPC / 文件系统依赖图。
 */
export const MEDIA_PROTOCOL_SCHEME = "astravia-media";

export const PLUGIN_PROTOCOL_PRIVILEGES: CustomScheme[] = [
	{
		scheme: "astravia-plugin",
		privileges: {
			standard: true,
			secure: true,
			supportFetchAPI: true,
			corsEnabled: true,
		},
	},
	{
		scheme: "astravia-host",
		privileges: {
			standard: true,
			secure: true,
			supportFetchAPI: true,
			corsEnabled: true,
		},
	},
];

export const THEME_PROTOCOL_PRIVILEGE: CustomScheme = {
	scheme: "astravia-theme",
	privileges: {
		standard: true,
		secure: true,
		supportFetchAPI: true,
		corsEnabled: true,
	},
};

export const MEDIA_PROTOCOL_PRIVILEGE: CustomScheme = {
	scheme: MEDIA_PROTOCOL_SCHEME,
	privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
};

export const FILE_PROTOCOL_PRIVILEGE: CustomScheme = {
	scheme: FILE_PROTOCOL_SCHEME,
	privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
};

export const APP_ASSET_PROTOCOL_PRIVILEGE: CustomScheme = {
	scheme: APP_ASSET_PROTOCOL_SCHEME,
	privileges: {
		standard: true,
		secure: true,
		supportFetchAPI: true,
		corsEnabled: true,
	},
};
