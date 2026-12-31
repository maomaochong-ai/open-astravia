import { isSshProjectUri } from "@astravia/ssh-transport/project-uri";
import type { SessionContextMenuViewProps } from "@astravia-org/theme-ui/project";
import type { ContextMenuNode } from "@astravia-org/theme-ui/shared";
import { useSessionHandoff } from "@domains/conversation/components/worktree-handoff";
import { isSubPath } from "@shared/lib/utils";
import type { SessionContextMenuSession } from "@shared/store/atoms";
import {
	archivedSessionPathsAtom,
	automationCreateRequestAtom,
	automationSessionLinksAtom,
	batchProjectsAtom,
	conversationBucketCwd,
	conversationTagEditorAtom,
	conversationTagsAtom,
	defaultConversationCwdAtom,
	defaultImConversationCwdAtom,
	manageSessionsProjectAtom,
	pinnedSessionPathsAtom,
	renamingSessionPathAtom,
	sessionDisplayLabel,
	setSessionArchivedAtom,
	setSessionPinnedAtom,
} from "@shared/store/atoms";
import { projectsAtom, sessionsMapAtom } from "@shared/store/project-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useNavigate } from "@tanstack/react-router";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { conversationTagIds } from "../../../../shared/conversation-tags";
import { classifySession, formatSessionId } from "../services/session-id";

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
	const batchProjects = useAtomValue(batchProjectsAtom);
	const automationLinks = useAtomValue(automationSessionLinksAtom);
	const imCwd = useAtomValue(defaultImConversationCwdAtom);
	const handoff = useSessionHandoff();
	const setManageSessionsProject = useSetAtom(manageSessionsProjectAtom);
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
		onClose();
		onDelete(session);
	}, [onClose, onDelete, session]);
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

	/** 会话列在哪个项目下；不属于项目的对话没有。按列表归属找，在 worktree 里运行的会话也能找到它的项目。 */
	const project = useMemo(() => {
		const projectCwd = [...sessionsMap].find(([, sessions]) =>
			sessions.some((item) => item.path === session.path),
		)?.[0];
		const owner = projects.find((item) => item.cwd === projectCwd);
		return owner?.isDefault ? undefined : owner;
	}, [projects, session.path, sessionsMap]);

	const kind = classifySession({
		inClaw: imCwd !== "" && isSubPath(session.cwd, imCwd),
		// 批量任务的会话不在 sessionsMap 里，要另外认。
		inBatch: batchProjects.some((batch) => batch.tasks.some((task) => task.sessionPath === session.path)),
		createdByAutomation: automationLinks.get(session.path)?.mode === "new-session",
		inProject: project !== undefined,
	});

	const handleCopySessionId = useCallback(() => {
		onClose();
		const id = formatSessionId(kind, session);
		void navigator.clipboard.writeText(id).then(
			() => showToast({ variant: "success", message: t("contextMenu.sessionIdCopied", { id }) }),
			() => showToast({ variant: "error", message: t("contextMenu.copySessionIdFailed") }),
		);
	}, [kind, onClose, session, t]);

	const manageItem = useMemo<ContextMenuNode | undefined>(() => {
		if (!project) return undefined;
		return {
			kind: "item",
			id: "manage-project-sessions",
			label: t("contextMenu.manageProjectSessions"),
			iconClassName: "icon-[solar--checklist-minimalistic-linear]",
			onSelect: () => {
				onClose();
				setManageSessionsProject(project);
			},
		};
	}, [onClose, project, setManageSessionsProject, t]);

	const handoffItem = useMemo<ContextMenuNode | undefined>(() => {
		if (!allowMutations || !project || isSshProjectUri(project.cwd)) return undefined;
		if ("kind" in session && session.kind === "agent-team") return undefined;
		const projectCwd = project.cwd;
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
	}, [allowMutations, handoff, onClose, project, session, t]);

	const extraItems = useMemo<readonly ContextMenuNode[] | undefined>(() => {
		const items = [
			...(tagItems ?? []),
			...(automationItem ? [automationItem] : []),
			...(handoffItem ? [handoffItem] : []),
			...(manageItem ? [manageItem] : []),
		];
		return items.length > 0 ? items : undefined;
	}, [automationItem, handoffItem, manageItem, tagItems]);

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
			copySessionId: t(`contextMenu.copySessionId.${kind}`),
			archive: archived ? t("contextMenu.unarchive") : t("contextMenu.archive"),
			delete: t("contextMenu.delete"),
		},
		onClose,
		onCopySessionId: handleCopySessionId,
		onDelete: handleDelete,
		onOpenInFolder: handleOpenInFolder,
		onRename: handleRename,
		onToggleArchive: handleToggleArchive,
		onTogglePin: handleTogglePin,
	};
}
