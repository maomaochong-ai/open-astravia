import { isSshProjectUri } from "@astravia/ssh-transport/project-uri";
import type { ProjectContextMenuViewProps } from "@astravia-org/theme-ui/project";
import type { Project } from "@shared/store/atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

const isMac = navigator.platform.toUpperCase().includes("MAC");

interface UseProjectContextMenuModelArgs {
	clearClawDisabled?: boolean;
	clearConversationDisabled?: boolean;
	defaultScope?: "conversation" | "claw";
	onArchive: (cwd: string) => void;
	onClearClaw?: (cwd: string) => void;
	onClearConversation?: (cwd: string) => void;
	onClose: () => void;
	/** 打开「管理会话」面板；未提供时不显示入口。 */
	onManageSessions?: (project: Project) => void;
	onRemove: (cwd: string) => void;
	onOpenClawSettings?: () => void;
	project: Project;
}

export function useProjectContextMenuModel({
	clearClawDisabled,
	clearConversationDisabled,
	defaultScope,
	onArchive,
	onClearClaw,
	onClearConversation,
	onClose,
	onManageSessions,
	onRemove,
	onOpenClawSettings,
	project,
}: UseProjectContextMenuModelArgs): Omit<ProjectContextMenuViewProps, "x" | "y"> {
	const { t } = useTranslation("project");
	const cwd = project.cwd;

	const handleArchive = useCallback(() => {
		onArchive(cwd);
		onClose();
	}, [cwd, onArchive, onClose]);

	const handleClearClaw = useCallback(() => {
		onClearClaw?.(cwd);
		onClose();
	}, [cwd, onClearClaw, onClose]);

	const handleClearConversation = useCallback(() => {
		onClearConversation?.(cwd);
		onClose();
	}, [cwd, onClearConversation, onClose]);

	const handleManageSessions = useCallback(() => {
		onManageSessions?.(project);
		onClose();
	}, [onClose, onManageSessions, project]);

	const handleRemove = useCallback(() => {
		onRemove(cwd);
		onClose();
	}, [cwd, onClose, onRemove]);

	const handleOpenClawSettings = useCallback(() => {
		onOpenClawSettings?.();
		onClose();
	}, [onClose, onOpenClawSettings]);

	const handleOpenInFolder = useCallback(() => {
		void window.astravia.shell.showInFolder(cwd);
		onClose();
	}, [cwd, onClose]);

	const handleCopyPath = useCallback(() => {
		onClose();
		void navigator.clipboard.writeText(cwd).then(
			() => showToast({ variant: "success", message: t("contextMenu.projectPathCopied") }),
			() => showToast({ variant: "error", message: t("contextMenu.copyProjectPathFailed") }),
		);
	}, [cwd, onClose, t]);

	return {
		// 远程项目在这台电脑上没有对应的位置，系统文件管理器无从显示。
		canOpenInFolder: !isSshProjectUri(cwd),
		clearClawDisabled,
		clearConversationDisabled,
		defaultScope,
		isDefault: project.isDefault === true,
		labels: {
			manageSessions: t("contextMenu.manageSessions"),
			openInFolder: isMac ? t("contextMenu.openInFinder") : t("contextMenu.openInExplorer"),
			copyProjectPath: t("contextMenu.copyProjectPath"),
			archiveProject: t("contextMenu.archiveProject"),
			removeFromList: t("contextMenu.removeFromList"),
			clearConversation: t("contextMenu.clearConversation"),
			clearConversationDisabled: t("contextMenu.clearConversationDisabled"),
			clearClaw: t("contextMenu.clearClaw"),
			clearClawDisabled: t("contextMenu.clearClawDisabled"),
			clawSettings: t("contextMenu.clawSettings"),
		},
		onArchive: handleArchive,
		onClearClaw: onClearClaw ? handleClearClaw : undefined,
		onClearConversation: onClearConversation ? handleClearConversation : undefined,
		onClose,
		onCopyPath: handleCopyPath,
		onManageSessions: onManageSessions ? handleManageSessions : undefined,
		onOpenClawSettings: onOpenClawSettings ? handleOpenClawSettings : undefined,
		onOpenInFolder: handleOpenInFolder,
		onRemove: handleRemove,
	};
}
