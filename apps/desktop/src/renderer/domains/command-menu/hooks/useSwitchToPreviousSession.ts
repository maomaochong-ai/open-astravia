import {
	defaultConversationCwdAtom,
	defaultImConversationCwdAtom,
	projectsAtom,
	type SessionExecutionMode,
	sessionsMapAtom,
} from "@shared/store/atoms";
import { recentSessionVisitsAtom } from "@shared/store/recent-sessions-atoms";
import { useNavigate } from "@tanstack/react-router";
import { useStore } from "jotai";
import { useCallback } from "react";
import { openSessionResult } from "../lib/open-session-result";
import { pickPreviousSession } from "../lib/previous-session";
import { findSidebarSessions } from "../lib/sidebar-sessions";

export interface UseSwitchToPreviousSessionArgs {
	readonly onOpenSession: (cwd: string, sessionPath?: string, executionMode?: SessionExecutionMode) => Promise<void>;
}

/**
 * 返回「回到上一个会话」的动作。调用时同步读 store 并立刻打开，不经过任何界面或异步检索，
 * 按下快捷键的这一帧就开始切换。currentPath 是聊天页上正开着的会话（不在聊天页时为 null，
 * 此时回到最近打开的那个）。打开方式与启动器、侧栏一致。返回是否真的切换了。
 */
export function useSwitchToPreviousSession({
	onOpenSession,
}: UseSwitchToPreviousSessionArgs): (currentPath: string | null) => boolean {
	const store = useStore();
	const navigate = useNavigate();
	return useCallback(
		(currentPath: string | null) => {
			const recentPaths = store.get(recentSessionVisitsAtom).map((visit) => visit.path);
			const sidebar = findSidebarSessions(recentPaths, {
				sessionsByBucket: store.get(sessionsMapAtom),
				projects: store.get(projectsAtom),
				defaultConversationCwd: store.get(defaultConversationCwdAtom),
				imConversationCwd: store.get(defaultImConversationCwdAtom),
			});
			const target = pickPreviousSession(recentPaths, currentPath, (path) => sidebar.get(path));
			return target ? openSessionResult(target, { navigate, store, onOpenSession }) : false;
		},
		[store, navigate, onOpenSession],
	);
}
