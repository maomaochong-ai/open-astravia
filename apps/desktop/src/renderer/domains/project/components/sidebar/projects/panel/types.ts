import type {
	DefaultConversationFilter,
	Project,
	SessionContextMenuSession,
	SessionExecutionMode,
	SidebarFilter,
} from "@shared/store/atoms";
import type { SidebarSessionGrouping } from "@shared/store/sidebar-session-view-atoms";
import type { SidebarConversationInfo } from "../../../../services/sidebar-conversation-projection";
import type { SidebarConversationOrigin } from "../../../../services/sidebar-flat-conversations";

export interface ProjectsPanelProps {
	defaultSessionListClassName?: string;
	/** 宿主给项目区标题行追加的类名（主题自定义用）。 */
	projectsToolbarClassName?: string;
	filter: SidebarFilter;
	onOpenSession: (cwd: string, sessionPath?: string, executionMode?: SessionExecutionMode) => Promise<void>;
}
export interface BatchProjectEntry {
	project: Project;
	sessions: SidebarConversationInfo[];
}
export interface ArchivedSidebarSessionEntry {
	archivedAt: number;
	allowMutations: boolean;
	cwd: string;
	projectLabel?: string;
	session: SidebarConversationInfo;
}

export interface ProjectsPanelModel {
	activeSessionPath: string;
	activeTeamSessionId: string;
	archivedSessions: ArchivedSidebarSessionEntry[];
	batchProjects: BatchProjectEntry[];
	defaultConversationFilter: DefaultConversationFilter;
	defaultProject: Project | undefined;
	/**
	 * 平铺视图里每行会话真正所属的项目；键为 `sidebarConversationKey`。
	 * 不在表里的行属于默认「对话」区。按项目分组时为 undefined。
	 */
	defaultProjectOrigins: ReadonlyMap<string, SidebarConversationOrigin> | undefined;
	defaultSessions: SidebarConversationInfo[];
	/** 默认区会话真正所属的 cwd：claw 过滤下是 im-gateway 的 cwd，而非 defaultProject.cwd。 */
	defaultSessionsCwd: string;
	expandedBatchProjects: Set<string>;
	expandedProjects: Set<string>;
	filteredProjects: Project[];
	/** 当前分组方式；平铺时项目区不渲染，默认对话区已含全部会话。 */
	grouping: SidebarSessionGrouping;
	imCwd: string;
	noOtherProjects: boolean;
	projectSessions: (cwd: string) => SidebarConversationInfo[];
	projectSessionsLoading: (cwd: string) => boolean;
	projectsLoading: boolean;
	defaultSessionsLoading: boolean;
	showBatchGroup: boolean;
	actions: {
		archiveProject(cwd: string): void;
		batchNewSession(cwd: string): void;
		clearClaw(cwd: string): void;
		clearConversation(cwd: string): void;
		collapseBatchProject(cwd: string): void;
		collapseProject(cwd: string): void;
		deleteSession(session: SessionContextMenuSession): void;
		defaultNewSession(cwd: string): void;
		defaultSelectSession(cwd: string, session: SidebarConversationInfo): void;
		expandBatchProject(cwd: string): void;
		expandProject(cwd: string): void;
		isProjectActive(cwd: string): boolean;
		/** 按需加载某个项目的会话：管理会话面板在项目未展开时直接打开也要看到内容。 */
		loadSessions(cwd: string): void;
		navigateProject(cwd: string): void;
		openClawSettings(): void;
		removeProject(cwd: string): void;
		renameSession(cwd: string, sessionPath: string, name: string): void;
		selectBatchSession(cwd: string, session: SidebarConversationInfo): void;
		selectSession(cwd: string, session: SidebarConversationInfo): void;
	};
}
