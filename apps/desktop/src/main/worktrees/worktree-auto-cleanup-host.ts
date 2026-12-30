import { normalizeWorktreeCleanup } from "../../shared/worktrees-ipc.js";
import { readDesktopConfig } from "../config/desktop-config-store.js";
import { getDesktopBusySessionPaths } from "../conversations/desktop-busy-session-paths.js";
import { getDesktopConversationService } from "../conversations/desktop-conversation-service.js";
import { listSessionPins } from "../conversations/session-pins-store.js";
import { getSharedRuntime } from "../runtime.js";
import { startWorktreeAutoCleanup } from "./worktree-auto-cleanup.js";

/** 把自动清理接到桌面端的配置、会话列表、运行态与置顶上（#165）。返回停止函数。 */
export function startDesktopWorktreeAutoCleanup(): () => void {
	return startWorktreeAutoCleanup({
		policy: async () => normalizeWorktreeCleanup((await readDesktopConfig()).worktreeCleanup),
		sessionsOf: (projectCwd) => getDesktopConversationService().listSessions(projectCwd),
		runningSessionPaths: () => getDesktopBusySessionPaths(getSharedRuntime()),
		pinnedSessionPaths: () => new Set(listSessionPins().keys()),
	});
}
