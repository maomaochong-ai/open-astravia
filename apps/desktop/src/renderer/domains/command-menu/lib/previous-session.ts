import { resolveDesktopSessionOpenTarget } from "@/shared/session-access";
import type { DesktopSessionSearchResult } from "@/shared/session-search";

/**
 * 「回到上一个会话」（默认 Ctrl+Tab）的落点：最近打开记录里除当前会话外最近的那个。
 * 当前会话在聊天页打开时就被记为最近一次，所以连按两下会在两个会话之间来回。
 *
 * 只取能同步拿到元数据、且打得开的会话：快捷键要在按下的这一刻就切过去，不为它等一次检索；
 * 已删除或无权限的跳过，免得按了没反应。
 */
export function pickPreviousSession(
	recentPaths: readonly string[],
	currentPath: string | null,
	resolve: (path: string) => DesktopSessionSearchResult | undefined,
): DesktopSessionSearchResult | null {
	for (const path of recentPaths) {
		if (path === currentPath) continue;
		const result = resolve(path);
		if (result && resolveDesktopSessionOpenTarget(result.session.access) !== "unavailable") return result;
	}
	return null;
}
