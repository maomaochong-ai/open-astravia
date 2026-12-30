import {
	SidebarProjectDisclosureContent,
	SidebarProjectDisclosureTrigger,
} from "@astravia-org/theme-ui/project/SidebarProjectDisclosure";
import { ProjectsLoadingView } from "@astravia-org/theme-ui/project/ProjectsLoadingView";
import { ProjectsPanelView } from "@astravia-org/theme-ui/project/ProjectsPanelView";
import { cn } from "@astravia-org/ui/utils";
import { sidebarProjectsOpenAtom } from "@shared/store/sidebar-disclosure-atoms";
import { useAtom } from "jotai";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AddProjectMenu } from "../../add-project/AddProjectMenu";
import { SIDEBAR_BOTTOM_INSET } from "../../bottom-bar-layout";
import { SidebarSessionViewMenuButton } from "../../SidebarSessionViewMenuButton";
import { useConversationTagsSync } from "../../../../hooks/useConversationTagsSync";
import { ArchivedSessionsSection } from "./ArchivedSessionsSection";
import { DefaultConversationSection } from "./DefaultConversationSection";
import { ProjectGroupsSection } from "./ProjectGroupsSection";
import { ProjectsPanelEmptyState } from "./ProjectsPanelEmptyState";
import { ProjectsPanelMenus } from "./ProjectsPanelMenus";
import { useProjectsPanelModel } from "./useProjectsPanelModel";
import type { ProjectsPanelProps } from "./types";

export function ProjectsPanel(props: ProjectsPanelProps): JSX.Element {
	const { t } = useTranslation("project");
	const model = useProjectsPanelModel(props);
	const [projectsOpen, setProjectsOpen] = useAtom(sidebarProjectsOpenAtom);
	const projectsContentId = useId();
	useConversationTagsSync();
	const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);

	// User-added projects (and batch group under current filter). Default "对话" is separate.
	const hasUserProjects =
		model.filteredProjects.length > 0 || (model.showBatchGroup && model.batchProjects.length > 0);
	const showDefaultRegion = Boolean(model.defaultProject);
	// Full-panel empty only when neither region has content (rare: no default project either).
	const showEmpty = !hasUserProjects && !showDefaultRegion;
	// 平铺时所有会话都已经在对话区里，项目区不再列一遍；标题行仍保留，加号是唯一的「添加项目」入口。
	const showProjectsContent = hasUserProjects && model.grouping !== "flat";

	const defaultCwd = model.defaultProject?.cwd;
	const newConversation = (): void => {
		if (defaultCwd) model.actions.defaultNewSession(defaultCwd);
	};

	// 全新用户（没有任何项目、对话区也空着）才展示起步卡片。
	const showStartCard =
		!hasUserProjects &&
		!model.defaultSessionsLoading &&
		model.defaultSessions.length === 0 &&
		model.defaultConversationFilter === "conversation";

	const defaultSection =
		showDefaultRegion && model.defaultProject ? (
			<>
				<DefaultConversationSection
					activeSessionPath={model.activeSessionPath}
					activeTeamSessionId={model.activeTeamSessionId}
					defaultConversationFilter={model.defaultConversationFilter}
					listClassName={props.defaultSessionListClassName}
					projectOrigins={model.defaultProjectOrigins}
					project={model.defaultProject}
					scrollParent={scrollEl}
					sessionsCwd={model.defaultSessionsCwd}
					sessions={model.defaultSessions}
					sessionsLoading={model.defaultSessionsLoading}
					onNewSession={model.actions.defaultNewSession}
					onRenameSession={model.actions.renameSession}
					onSelectSession={model.actions.defaultSelectSession}
				/>
				{showStartCard && <ProjectsPanelEmptyState onNewConversation={newConversation} />}
			</>
		) : null;
	const archivedSection =
		model.archivedSessions.length > 0 ? (
			<ArchivedSessionsSection
				activeSessionPath={model.activeSessionPath}
				activeTeamSessionId={model.activeTeamSessionId}
				entries={model.archivedSessions}
				onSelectSession={model.actions.selectSession}
			/>
		) : null;
	if (model.projectsLoading) return <ProjectsLoadingView />;

	return (
		<ProjectsPanelView
			archivedSection={archivedSection}
			bottomInset={SIDEBAR_BOTTOM_INSET}
			defaultSection={defaultSection}
			emptyState={<ProjectsPanelEmptyState onNewConversation={newConversation} />}
			menus={<ProjectsPanelMenus model={model} />}
			onScrollRef={setScrollEl}
			scrollElement={scrollEl}
			projectsSection={
				<>
					{/*
					 * 标题行与下方列表都在这层容器里，水平内缩只由容器（ProjectsPanelView 的 px-1.5）
					 * 提供：左端与对话区标题行同源，右端 pr-1 让图标行与对话区「更多」按钮落同一列
					 * （对话区标题行是 -mx-1.5 + pr-2.5，净距同为本行 pr-1 的值）。这里不再写
					 * pl-* / px-*，否则就又回到「靠常量凑齐两段标题行」。
					 */}
					<div className={cn("group relative z-20 flex items-center gap-1 pb-1 pr-1", props.projectsToolbarClassName)}>
						<SidebarProjectDisclosureTrigger
							contentId={projectsContentId}
							label={t("sidebar.projects.title")}
							open={projectsOpen}
							onOpenChange={setProjectsOpen}
						/>
						<div className="ml-auto flex shrink-0 items-center">
							<SidebarSessionViewMenuButton />
							<AddProjectMenu className="shrink-0" reveal={hasUserProjects ? "hover" : "always"} />
						</div>
					</div>
					{showProjectsContent ? (
						<SidebarProjectDisclosureContent id={projectsContentId} open={projectsOpen}>
							<ProjectGroupsSection model={model} scrollParent={scrollEl} />
						</SidebarProjectDisclosureContent>
					) : null}
				</>
			}
			quickScrollLabels={{
				bottom: t("sidebar.projects.scrollToBottom"),
				top: t("sidebar.projects.scrollToTop"),
			}}
			showDefaultRegion={showDefaultRegion}
			showEmpty={showEmpty}
			showProjectsRegion
		/>
	);
}
