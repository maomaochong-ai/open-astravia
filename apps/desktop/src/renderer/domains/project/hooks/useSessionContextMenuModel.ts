import { isSshProjectUri } from "@astravia/ssh-transport/project-uri";
import type { SessionContextMenuViewProps } from "@astravia-org/theme-ui/project";
import type { ContextMenuNode } from "@astravia-org/theme-ui/shared";
import { useSessionHandoff } from "@domains/conversation/components/worktree-handoff";
import type { SessionContextMenuSession } from "@shared/store/atoms";
import {
	archivedSessionPathsAtom,
	automationCreateRequestAtom,
	conversationBucketCwd,
	conversationTagEditorAtom,
	conversationTagsAtom,
	defaultConversationCwdAtom,
	pinnedSessionPathsAtom,
	renamingSessionPathAtom,
	sessionDisplayLabel,
	setSessionArchivedAtom,
	setSessionPinnedAtom,
} from "@shared/store/atoms";
import { projectsAtom, sessionsMapAtom } from "@shared/store/project-atoms";
import { useNavigate } from "@tanstack/react-router";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { conversationTagIds } from "../../../../shared/conversation-tags";

const isMac = navigator.platform.toUpperCase().includes("MAC");

export function useSessionContextMenuModel(
	session: SessionContextMenuSession,
	allowMutations: boolean,
	canTag: boolean,
	onClose: () => void,
	onDelete: (session: SessionContextMenuSession) => void,
): Omit<SessionContextMenuViewProps, "x" | "y"> {
	const { t } = useTranslation("project");
	const setRenamingSessionPath = useSetAtom(renamingSessionPathAtom);
	const archivedSessionPaths = useAtomValue(archivedSessionPathsAtom);
	const setSessionArchived = useSetAtom(setSessionArchivedAtom);
	const pinnedSessionPaths = useAtomValue(pinnedSessionPathsAtom);
	const setSessionPinned = useSetAtom(setSessionPinnedAtom);
	const tags = useAtomValue(conversationTagsAtom);
	const openTagEditor = useSetAtom(conversationTagEditorAtom);
	const requestAutomation = useSetAtom(automationCreateRequestAtom);
	const defaultCwd = useAtomValue(defaultConversationCwdAtom);
	const navigate = useNavigate();
	const sessionsMap = useAtomValue(sessionsMapAtom);
	const projects = useAtomValue(projectsAtom);
	const handoff = useSessionHandoff();
	const archived = archivedSessionPaths.has(session.path);
	const pinned = pinnedSessionPaths.has(session.path);
	// 只有能续写的普通会话才能作为自动化的绑定会话；团队会话由团队编排，不接受外部投递。
	const canCreateAutomation = allowMutations && session.access?.resume !== false;

	const handleRename = useCallback(() => {
		setRenamingSessionPath(session.path);
		onClose();
	}, [onClose, session.path, setRenamingSessionPath]);

	const handleOpenInFolder = useCallback(() => {
		void window.astravia.shell.showInFolder(session.cwd);
		onClose();
	}, [onClose, session.cwd]);

	const handleDelete = useCallback(() => {
		onDelete(session);
	}, [onDelete, session]);
	const handleTogglePin = useCallback(() => {
		setSessionPinned({ path: session.path, pinned: !pinned });
		onClose();
	}, [onClose, pinned, session.path, setSessionPinned]);
	const handleToggleArchive = useCallback(() => {
		const title =
			"kind" in session && session.kind === "agent-team" ? session.sessionTitle : sessionDisplayLabel(session);
		setSessionArchived({ path: session.path, archived: !archived, title });
		onClose();
	}, [archived, onClose, session, setSessionArchived]);

	const automationItem = useMemo<ContextMenuNode | undefined>(() => {
		if (!canCreateAutomation || ("kind" in session && session.kind === "agent-team")) return undefined;
		return {
			kind: "item",
			id: "create-automation",
			label: t("contextMenu.createAutomation"),
			iconClassName: "icon-[solar--clock-circle-linear]",
			onSelect: () => {
				requestAutomation({
					name: sessionDisplayLabel(session),
					runMode: "same-session",
					projectCwd: conversationBucketCwd(session.cwd, defaultCwd),
					sessionPath: session.path,
				});
				void navigate({ to: "/automation" });
				onClose();
			},
		};
	}, [canCreateAutomation, defaultCwd, navigate, onClose, requestAutomation, session, t]);

	const tagItems = useMemo<readonly ContextMenuNode[] | undefined>(() => {
		if (!canTag) return undefined;
		const assigned = new Set(conversationTagIds(tags, session.path));
		const items: ContextMenuNode[] = [
			{
				kind: "item",
				id: "tag-new",
				label: t("contextMenu.tags.new"),
				iconClassName: "icon-[solar--add-circle-linear]",
				onSelect: () => {
					openTagEditor({ mode: "create", sessionPath: session.path });
					onClose();
				},
			},
		];
		// 一个标签都没有时不画分割线与「管理标签…」——没东西可管。
		if (tags.tags.length > 0) {
			items.push({ kind: "separator", id: "tag-sep" });
			for (const tag of tags.tags) {
				const checked = assigned.has(tag.id);
				items.push({
					kind: "item",
					id: `tag-${tag.id}`,
					label: tag.name,
					dotColor: tag.color,
					checked,
					onSelect: () => {
						void window.astravia.conversationTags.assign({
							sessionPath: session.path,
							tagId: tag.id,
							assigned: !checked,
						});
						onClose();
					},
				});
			}
			items.push({ kind: "separator", id: "tag-manage-sep" });
			items.push({
				kind: "item",
				id: "tag-manage",
				label: t("contextMenu.tags.manage"),
				iconClassName: "icon-[solar--settings-linear]",
				onSelect: () => {
					openTagEditor({ mode: "manage" });
					onClose();
				},
			});
		}
		return [
			{
				kind: "submenu",
				id: "tags",
				label: t("contextMenu.tags.label"),
				iconClassName: "icon-[solar--tag-linear]",
				items,
			},
		];
	}, [canTag, onClose, openTagEditor, session.path, t, tags]);

	const handoffItem = useMemo<ContextMenuNode | undefined>(() => {
		if (!allowMutations || ("kind" in session && session.kind === "agent-team")) return undefined;
		const projectCwd = [...sessionsMap].find(([, sessions]) =>
			sessions.some((item) => item.path === session.path),
		)?.[0];
		const project = projects.find((item) => item.cwd === projectCwd);
		if (!projectCwd || !project || project.isDefault || isSshProjectUri(projectCwd)) return undefined;
		const target = { path: session.path, cwd: session.cwd };
		return session.cwd === projectCwd
			? {
					kind: "item",
					id: "handoff-worktree",
					label: t("contextMenu.moveToWorktree"),
					iconClassName: "icon-[mdi--source-branch-plus]",
					onSelect: () => {
						onClose();
						void handoff.toNewWorktree(target, projectCwd);
					},
				}
			: {
					kind: "item",
					id: "handoff-project",
					label: t("contextMenu.moveToProject"),
					iconClassName: "icon-[solar--folder-with-files-linear]",
					onSelect: () => {
						onClose();
						void handoff.toProject(target, projectCwd);
					},
				};
	}, [allowMutations, handoff, onClose, projects, session, sessionsMap, t]);

	const extraItems = useMemo<readonly ContextMenuNode[] | undefined>(() => {
		const items = [
			...(tagItems ?? []),
			...(automationItem ? [automationItem] : []),
			...(handoffItem ? [handoffItem] : []),
		];
		return items.length > 0 ? items : undefined;
	}, [automationItem, handoffItem, tagItems]);

	return {
		archived,
		canDelete: allowMutations && session.access?.delete !== false,
		// 远程项目下的会话，工作目录在远端，系统文件管理器无从显示。
		canOpenInFolder: !isSshProjectUri(session.cwd),
		canRename: allowMutations && session.access?.rename !== false,
		extraItems,
		labels: {
			pin: pinned ? t("contextMenu.unpin") : t("contextMenu.pin"),
			rename: t("contextMenu.rename"),
			openInFolder: isMac ? t("contextMenu.openInFinder") : t("contextMenu.openInExplorer"),
			archive: archived ? t("contextMenu.unarchive") : t("contextMenu.archive"),
			delete: t("contextMenu.delete"),
		},
		onClose,
		onDelete: handleDelete,
		onOpenInFolder: handleOpenInFolder,
		onRename: handleRename,
		onToggleArchive: handleToggleArchive,
		onTogglePin: handleTogglePin,
	};
}
