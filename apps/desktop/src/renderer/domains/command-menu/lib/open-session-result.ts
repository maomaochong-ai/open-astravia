import { rememberSpaceLocation, revealSpaceItem } from "@domains/project/hooks/useSpaceNavigation";
import type { SessionExecutionMode } from "@shared/store/atoms";
import type { useNavigate } from "@tanstack/react-router";
import type { useStore } from "jotai";
import { resolveDesktopSessionOpenTarget } from "@/shared/session-access";
import type { DesktopSessionSearchResult } from "@/shared/session-search";

export interface OpenSessionResultDeps {
	readonly navigate: ReturnType<typeof useNavigate>;
	readonly store: ReturnType<typeof useStore>;
	readonly onOpenSession: (cwd: string, sessionPath?: string, executionMode?: SessionExecutionMode) => Promise<void>;
}

/**
 * 打开一条检索 / 侧栏形状的会话：先切到它所在的工作空间，再按访问能力落到聊天页或只读查看页。
 * 启动器和会话切换器共用这一份落点，两处打开同一会话的结果必须一致。
 *
 * 打不开（无权限）的会话不切工作空间、不导航，返回 false。
 */
export function openSessionResult(result: DesktopSessionSearchResult, deps: OpenSessionResultDeps): boolean {
	const target = resolveDesktopSessionOpenTarget(result.session.access);
	if (target === "unavailable") return false;
	revealSpaceItem(
		deps.store,
		result.sourceKind === "conversation"
			? { kind: "conversation", key: result.session.path }
			: { kind: "project", key: result.sourceCwd },
	);
	if (target === "viewer") {
		if (result.sourceKind === "conversation" || result.sourceKind === "project")
			rememberSpaceLocation(deps.store, {
				kind: "conversation",
				cwd: result.sourceCwd,
				path: result.session.path,
				viewer: true,
			});
		void deps.navigate({
			to: "/viewer/$path",
			params: { path: encodeURIComponent(result.session.path) },
		});
		return true;
	}
	// batch 会话的落点是它自己的 cwd，其余取侧栏分桶的 sourceCwd。
	const cwd = result.sourceKind === "batch" ? result.session.cwd : result.sourceCwd;
	void deps.onOpenSession(cwd, result.session.path, result.executionMode);
	return true;
}
