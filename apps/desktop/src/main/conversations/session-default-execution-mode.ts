import type { SessionExecutionMode } from "@astravia/runtime-core";
import type { DesktopConfig } from "../config/desktop-config-store.js";
import { readDesktopSessionHeader } from "./session-paths.js";

/**
 * 没有显式指定模式的会话该用什么模式打开。
 * 默认值迁到沙盒只影响新会话：迁移前创建的会话重新打开时仍是完全访问。
 */
export async function resolveSessionDefaultExecutionMode(
	config: Pick<DesktopConfig, "defaultExecutionMode" | "fullAccessForSessionsBefore">,
	sessionPath: string | undefined,
): Promise<SessionExecutionMode> {
	const cutoff = config.fullAccessForSessionsBefore;
	if (cutoff === undefined || !sessionPath) return config.defaultExecutionMode;
	const createdAt = (await readDesktopSessionHeader(sessionPath))?.createdAt;
	return createdAt !== undefined && createdAt < cutoff ? "full-access" : config.defaultExecutionMode;
}
