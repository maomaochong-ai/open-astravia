import { probeShellPaths, type ShellCandidate } from "@astravia/runtime-node/coding";
import { ipcMain } from "electron";
import { readAgentSettingsDocument, updateAgentSettingsDocument } from "../agent-settings/settings-document-store.js";
import { getRuntimeManager } from "../runtimes/manager.js";
import { detectShellCandidatePathsAsync } from "../runtimes/shell-candidates.js";
import type { RuntimeType } from "../runtimes/types.js";

export const RUNTIMES_CHANNELS = {
	GET_STATUS: "astravia:runtimes:get-status",
	REINSTALL: "astravia:runtimes:reinstall",
	REDETECT: "astravia:runtimes:redetect",
	INSTALL_GIT: "astravia:runtimes:install-git",
	LIST_SHELL_CANDIDATES: "astravia:runtimes:list-shell-candidates",
	PROBE_SHELL_VERSIONS: "astravia:runtimes:probe-shell-versions",
	GET_SHELL_PATH: "astravia:runtimes:get-shell-path",
	SET_SHELL_PATH: "astravia:runtimes:set-shell-path",
} as const;

/**
 * 读当前 `shellPath`。
 *
 * 只认全局设置：终端只读全局（见 `readTerminalShellPath`），命令工具虽然也读项目级覆盖，
 * 但设置页这一行说的是「这台机器的 shell」，展示项目级值会让用户改完发现没变。
 */
function readShellPath(): string | null {
	const value = readAgentSettingsDocument().shellPath;
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** 写入或清除 `shellPath`。走与 Coding Agent 共用的锁内读改写，避免覆盖并发写入的其它字段。 */
function writeShellPath(path: string | null): void {
	const next = path?.trim();
	updateAgentSettingsDocument((settings) => {
		if (next) settings.shellPath = next;
		else delete settings.shellPath;
	});
}

export function registerRuntimesIpc(): () => void {
	ipcMain.handle(RUNTIMES_CHANNELS.GET_STATUS, async () => {
		return getRuntimeManager().getStatus();
	});

	ipcMain.handle(RUNTIMES_CHANNELS.REINSTALL, async (_event, type: unknown) => {
		if (type !== "node" && type !== "python") {
			throw new Error(`invalid runtime type: ${String(type)}`);
		}
		return getRuntimeManager().reinstall(type as RuntimeType);
	});

	ipcMain.handle(RUNTIMES_CHANNELS.REDETECT, async () => {
		return getRuntimeManager().redetect();
	});

	ipcMain.handle(RUNTIMES_CHANNELS.INSTALL_GIT, async () => {
		return getRuntimeManager().installGit();
	});

	// 两段式：这里异步并发返回候选（并发异步 `where`/`which`，不阻塞主进程），
	// 版本号走 PROBE_SHELL_VERSIONS 异步补。
	ipcMain.handle(RUNTIMES_CHANNELS.LIST_SHELL_CANDIDATES, async (): Promise<ShellCandidate[]> => {
		return detectShellCandidatePathsAsync();
	});

	ipcMain.handle(RUNTIMES_CHANNELS.PROBE_SHELL_VERSIONS, async (_event, paths: unknown) => {
		if (!Array.isArray(paths) || paths.some((path) => typeof path !== "string")) {
			throw new Error("invalid shell paths");
		}
		return probeShellPaths(paths as string[]);
	});

	ipcMain.handle(RUNTIMES_CHANNELS.GET_SHELL_PATH, () => readShellPath());

	ipcMain.handle(RUNTIMES_CHANNELS.SET_SHELL_PATH, (_event, path: unknown) => {
		if (path !== null && typeof path !== "string") {
			throw new Error(`invalid shell path: ${String(path)}`);
		}
		writeShellPath(path);
	});

	return () => {
		for (const channel of Object.values(RUNTIMES_CHANNELS)) ipcMain.removeHandler(channel);
	};
}
