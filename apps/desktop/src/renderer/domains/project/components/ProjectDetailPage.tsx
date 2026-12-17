import { CurrentScenarioActivityPanel } from "@domains/activity-panel/components/ActivityPanel";
import { ProjectDetailPageView } from "@astravia-org/theme-ui/project";
import { motion } from "motion/react";
import { BatchQueueStatus } from "./BatchQueueStatus";
import { useProjectDetailPageModel } from "../hooks/useProjectDetailPageModel";
import { useActiveSessionRuntimeIds } from "@shared/workspace/active-session-runtime";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { useParams } from "@tanstack/react-router";
import { useOpenProjectSession } from "@shared/app-shell/session-open-context";
import { OrphanRemoteProjectGuard } from "./orphan-remote/OrphanRemoteProjectGuard";
import { ProjectWorktreesSection } from "./ProjectWorktreesSection";
import { isSshProjectUri } from "@astravia/ssh-transport/project-uri";

const easeOut = [0.22, 1, 0.36, 1] as const;

export function ProjectDetailPage(): JSX.Element {
	const { cwd } = useParams({ strict: false }) as { cwd?: string };
	return (
		<OrphanRemoteProjectGuard cwd={cwd ? decodeURIComponent(cwd) : null}>
			<ProjectDetailPageContent />
		</OrphanRemoteProjectGuard>
	);
}

function ProjectDetailPageContent(): JSX.Element {
	const onOpenSession = useOpenProjectSession();
	const model = useProjectDetailPageModel(onOpenSession);
	const activeRuntimeIds = useActiveSessionRuntimeIds();

	const batchSection =
		model.isBatch && model.batchProject ? (
			<motion.div
				className="px-4 pb-4 @md:px-8"
				initial={{ opacity: 0, y: 10 }}
				animate={{ opacity: 1, y: 0 }}
				transition={{ duration: 0.5, delay: 0.2, ease: easeOut }}
			>
				<BatchQueueStatus project={model.batchProject} />
			</motion.div>
		) : null;

	return (
		<ProjectDetailPageView
			activityOpen={model.activityOpen}
			activityPanel={
				<CurrentScenarioActivityPanel
					workspace={createActivityWorkspace(model.decodedCwd, model.decodedCwd, activeRuntimeIds)}
				/>
			}
			batchSection={batchSection}
			worktreeSection={
				model.isBatch || isSshProjectUri(model.decodedCwd) ? null : (
					<ProjectWorktreesSection key={model.decodedCwd} projectCwd={model.decodedCwd} />
				)
			}
			content={model.content}
			createdAtLabel={model.createdAtLabel}
			cwd={model.cwd}
			displayName={model.displayName}
			editorFocused={model.editorFocused}
			exportable={model.exportable}
			isDirty={model.isDirty}
			labels={model.labels}
			loading={model.loading}
			onContentChange={model.onContentChange}
			onEditorBlur={model.onEditorBlur}
			onEditorFocus={model.onEditorFocus}
			onExport={model.onExport}
			onNewSession={model.onNewSession}
			onSave={model.onSave}
			onShowInFolder={model.onShowInFolder}
			onOpenExternal={model.onOpenExternal}
			onToggleActivity={model.onToggleActivity}
			projectTypeLabel={model.projectTypeLabel}
			saveStatus={model.saveStatus}
			sessionCountLabel={model.sessionCountLabel}
			recentSessions={model.recentSessions}
			automations={model.automations}
			runningSessionCount={model.runningSessionCount}
			runningTaskCount={model.runningTaskCount}
			activeDocument={model.activeDocument}
			mode={model.mode}
			onModeChange={model.onModeChange}
			theme={model.theme}
			onDocumentChange={model.onDocumentChange}
			onOpenRecentSession={model.onOpenRecentSession}
			onOpenAutomation={model.onOpenAutomation}
			onOpenAllAutomations={model.onOpenAllAutomations}
			taskCountLabel={model.taskCountLabel}
			textareaRef={model.textareaRef}
		/>
	);
}
