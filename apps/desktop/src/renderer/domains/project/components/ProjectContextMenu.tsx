import type { Project } from "@shared/store/atoms";
import type { ContextMenuNode } from "@astravia-org/theme-ui/shared";
import { ProjectContextMenuView } from "@astravia-org/theme-ui/project/ProjectContextMenuView";
import { createPortal } from "react-dom";
import { useMoveSpaceMenu } from "../hooks/useMoveSpaceMenu";
import { useProjectContextMenuModel } from "../hooks/useProjectContextMenuModel";

interface ProjectContextMenuProps {
	x: number;
	y: number;
	project: Project;
	onClose: () => void;
	onArchive: (cwd: string) => void;
	onManageSessions?: (project: Project) => void;
	onRemove: (cwd: string) => void;
	/** 由所在面板追加的菜单项，例如默认「对话」区的视图设置。 */
	extraItems?: readonly ContextMenuNode[];
	defaultScope?: "conversation" | "claw";
	onClearConversation?: (cwd: string) => void;
	onClearClaw?: (cwd: string) => void;
	onOpenClawSettings?: () => void;
	clearConversationDisabled?: boolean;
	clearClawDisabled?: boolean;
}

export function ProjectContextMenu({
	x,
	y,
	project,
	onClose,
	onArchive,
	onManageSessions,
	extraItems = [],
	onRemove,
	defaultScope,
	onClearConversation,
	onClearClaw,
	onOpenClawSettings,
	clearConversationDisabled,
	clearClawDisabled,
}: ProjectContextMenuProps): JSX.Element {
	const model = useProjectContextMenuModel({
		project,
		onClose,
		onArchive,
		onManageSessions,
		onRemove,
		defaultScope,
		onClearConversation,
		onClearClaw,
		onOpenClawSettings,
		clearConversationDisabled,
		clearClawDisabled,
	});
	// 默认对话区与批量任务不参与工作空间归属，「移动到工作空间」只对真实项目出现。
	const move = useMoveSpaceMenu(
		!project.isDefault && project.type !== "batch" ? { kind: "project", key: project.cwd } : undefined,
		onClose,
	);
	const items = move ? [...(extraItems ?? []), move] : (extraItems ?? []);
	return createPortal(<ProjectContextMenuView {...model} extraItems={items} x={x} y={y} />, document.body);
}
