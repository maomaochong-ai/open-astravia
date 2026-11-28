import type { SessionExecutionMode, SidebarFilter } from "@shared/store/atoms";
import { sidebarProjectsOpenAtom } from "@shared/store/sidebar-disclosure-atoms";
import {
	SIDEBAR_SECTION_TRIGGER_CLASS,
	SidebarSectionTriggerLabel,
} from "@astravia-org/theme-ui/sidebar/SidebarSectionTriggerLabel";
import { SidebarProjectsSectionView } from "@astravia-org/theme-ui/project/SidebarProjectsSectionView";
import { useAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { AddProjectMenu } from "./add-project/AddProjectMenu";
import { SidebarSessionViewMenuButton } from "./SidebarSessionViewMenuButton";
import { ProjectsPanel } from "./projects/panel/ProjectsPanel";
import { useSidebarProjectsSectionModel } from "../../hooks/useSidebarProjectsSectionModel";

interface SidebarProjectsSectionProps {
	className?: string;
	classNames?: {
		list?: string;
		toolbar?: string;
	};
	filter: SidebarFilter;
	onOpenSession: (
		cwd: string,
		sessionPath?: string,
		executionMode?: SessionExecutionMode,
	) => Promise<void>;
}

/**
 * 项目区标题行。
 *
 * 左侧是「项目」折叠标题（带箭头），不是过滤器：项目区里就是全部项目，没有可筛的档位；
 * 会话的类型筛选（对话 / Claw）只属于默认对话区。右侧是视图菜单 + 加号，加号在已有项目时
 * 悬停才出现，把标题行的视觉重量留给项目名。
 */
export function SidebarProjectsSection(props: SidebarProjectsSectionProps): JSX.Element {
	const model = useSidebarProjectsSectionModel(props);
	const { t } = useTranslation("project");
	const [open, setOpen] = useAtom(sidebarProjectsOpenAtom);

	return (
		<SidebarProjectsSectionView
			className={props.className}
			classNames={props.classNames}
			filterSelect={
				<button
					type="button"
					className={`no-drag ${SIDEBAR_SECTION_TRIGGER_CLASS}`}
					aria-expanded={open}
					onClick={() => setOpen((current) => !current)}
					aria-controls="sidebar-projects-content"
				>
					<SidebarSectionTriggerLabel label={t("sidebar.projects.title")} open={open} />
				</button>
			}
			viewMenu={<SidebarSessionViewMenuButton />}
			addProjectMenu={<AddProjectMenu reveal="hover" />}
			panel={
				<ProjectsPanel
					projectsOpen={open}
					defaultSessionListClassName={props.classNames?.list}
					filter={props.filter}
					onOpenSession={props.onOpenSession}
				/>
			}
			{...model}
		/>
	);
}
