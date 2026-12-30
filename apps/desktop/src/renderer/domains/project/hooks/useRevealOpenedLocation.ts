import {
	activeSessionAtom,
	batchProjectsAtom,
	conversationFilterTagId,
	conversationTagsAtom,
	type DefaultConversationFilter,
	defaultConversationCwdAtom,
	defaultConversationFilterAtom,
	defaultImConversationCwdAtom,
	expandedBatchProjectsAtom,
	pendingSessionOpenAtom,
	sidebarFilterAtom,
} from "@shared/store/atoms";
import { sidebarProjectsOpenAtom } from "@shared/store/sidebar-disclosure-atoms";
import type { SpaceItem } from "@shared/store/spaces";
import { type getDefaultStore, useAtomValue, useStore } from "jotai";
import { useEffect, useRef } from "react";
import { conversationTagIds } from "../../../../shared/conversation-tags";
import { useProjectActions } from "./useProjects";
import { locationItem, revealSpaceItem } from "./useSpaceNavigation";

type Store = ReturnType<typeof getDefaultStore>;

/** 把项目从「过滤」里放出来。 */
function showProject(store: Store): void {
	store.set(sidebarFilterAtom, "all");
	store.set(sidebarProjectsOpenAtom, true);
}

/** 会话没有正在筛选的标签时退出标签筛选；Claw 档下打开普通会话时切回「对话」。 */
function revealConversationFilter(store: Store, sessionCwd: string, sessionPath: string, defaultCwd: string): void {
	const filter = store.get(defaultConversationFilterAtom) as DefaultConversationFilter;
	const tagId = conversationFilterTagId(filter);
	if (tagId !== null) {
		if (!conversationTagIds(store.get(conversationTagsAtom), sessionPath).includes(tagId)) {
			store.set(defaultConversationFilterAtom, "conversation");
		}
		return;
	}
	if (filter === "claw") {
		const imCwd = store.get(defaultImConversationCwdAtom);
		if (imCwd && imCwd !== sessionCwd && sessionCwd !== defaultCwd) {
			store.set(defaultConversationFilterAtom, "conversation");
		}
	}
}

interface RevealOpenedLocationOptions {
	currentPath: string;
	/** 项目页与新会话页的项目目录（已解码），其他页面为空串。 */
	routeCwd: string;
	/** 正在恢复上次会话：恢复不是用户的打开动作，不改侧边栏的过滤与折叠。 */
	restoring: boolean;
}

/**
 * 主区域打开了哪个会话或项目，侧边栏就跟到哪里：切到它所在的工作空间，
 * 从过滤和标签筛选里放出来，并展开它所在的项目。
 *
 * 打开会话的入口很多（插件、系统通知、自动化、批量任务……），所以按「正在看什么」统一处理，
 * 不要求每个入口各自切空间。只在看的对象变化时动一次：之后用户手动切空间、收起项目都不会被改回来。
 */
export function useRevealOpenedLocation({ currentPath, routeCwd, restoring }: RevealOpenedLocationOptions): void {
	const store = useStore();
	const { expandProject } = useProjectActions();
	const activeSession = useAtomValue(activeSessionAtom);
	const pendingOpen = useAtomValue(pendingSessionOpenAtom);
	const defaultCwd = useAtomValue(defaultConversationCwdAtom);
	const session = pendingOpen ?? (currentPath === "/" ? activeSession : null);
	const opening = pendingOpen !== null;
	const sessionPath = session?.sessionPath ?? "";
	const sessionCwd = session?.cwd ?? "";
	const shownRef = useRef("");
	const expandedForRef = useRef("");

	useEffect(() => {
		if (!defaultCwd) return;
		// 「对话」的新会话页属于当前工作空间，不指向任何项目。
		const projectCwd = !sessionPath && routeCwd !== defaultCwd ? routeCwd : "";
		const shown = sessionPath ? `session:${sessionPath}` : projectCwd ? `project:${projectCwd}` : "";
		// 同一会话从「正在打开」到「已打开」cwd 可能变成运行目录，仍以第一次的归属为准。
		if (shownRef.current === shown) return;
		shownRef.current = shown;
		if (!shown) return;

		const batchId = sessionPath
			? store
					.get(batchProjectsAtom)
					.find((project) => project.tasks.some((task) => task.sessionPath === sessionPath))?.id
			: undefined;
		const item: SpaceItem = batchId
			? { kind: "project", key: batchId }
			: sessionPath
				? locationItem({ kind: "conversation", cwd: sessionCwd, path: sessionPath }, defaultCwd)
				: { kind: "project", key: projectCwd };
		revealSpaceItem(store, item);

		if (!sessionPath) {
			showProject(store);
			return;
		}
		if (expandedForRef.current === sessionPath) return;
		expandedForRef.current = sessionPath;
		if (restoring) return;
		// 新建的会话稍后才继承正在筛选的标签，这时按「没有标签」处理会误退出筛选。
		if (opening) revealConversationFilter(store, sessionCwd, sessionPath, defaultCwd);
		if (item.kind === "conversation") return;
		showProject(store);
		if (batchId) store.set(expandedBatchProjectsAtom, (current) => new Set(current).add(batchId));
		else expandProject(item.key);
	}, [defaultCwd, expandProject, opening, restoring, routeCwd, sessionCwd, sessionPath, store]);
}
