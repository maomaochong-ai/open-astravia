import { ProjectsPanelMenusView } from "@astravia-org/theme-ui/project/ProjectsPanelMenusView";
import { ConversationTagEditorDialog } from "../../../ConversationTagEditorDialog";
import { ManageSessionsSplash } from "../../../ManageSessionsSplash";
import { useProjectsPanelMenusModel } from "../../../../hooks/useProjectsPanelMenusModel";
import { ProjectContextMenu } from "../../../ProjectContextMenu";
import { SessionContextMenu } from "../../../SessionContextMenu";
import type { ProjectsPanelModel } from "./types";

interface ProjectsPanelMenusProps {
	model: ProjectsPanelModel;
}

export function ProjectsPanelMenus({ model }: ProjectsPanelMenusProps): JSX.Element {
	const menus = useProjectsPanelMenusModel(model);

	return (
		<ProjectsPanelMenusView
			dialogs={
				<>
					<ConversationTagEditorDialog />
					<ManageSessionsSplash model={model} />
				</>
			}
			sessionMenu={
				menus.contextMenu ? (
					<SessionContextMenu
						allowMutations={menus.contextMenu.allowMutations}
						canTag={menus.contextMenu.canTag}
						independent={menus.contextMenu.independent}
						x={menus.contextMenu.x}
						y={menus.contextMenu.y}
						session={menus.contextMenu.session}
						onClose={menus.actions.closeSessionMenu}
						onDelete={menus.actions.deleteSession}
					/>
				) : null
			}
			projectMenu={
				menus.projectMenu ? (
					<ProjectContextMenu
						x={menus.projectMenu.x}
						y={menus.projectMenu.y}
						project={menus.projectMenu.project}
						onClose={menus.actions.closeProjectMenu}
						onArchive={menus.actions.archiveProject}
						onManageSessions={menus.actions.manageSessions}
						onRemove={menus.actions.removeProject}
						defaultScope={menus.defaultScope}
						onClearConversation={menus.actions.clearConversation}
						onClearClaw={menus.actions.clearClaw}
						onOpenClawSettings={menus.actions.openClawSettings}
						clearConversationDisabled={menus.clearConversationDisabled}
						clearClawDisabled={menus.clearClawDisabled}
					/>
				) : null
			}
		/>
	);
}
