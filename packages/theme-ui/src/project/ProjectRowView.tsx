import { cn } from "@astravia-org/ui/utils";
import { useId, type JSX, type Ref } from "react";
import { RunningPulseDot } from "../sidebar/RunningPulseDot";
import { WaitingPulseBadge } from "../sidebar/WaitingPulseBadge";
import { PROJECT_TYPE_ICONS, type ProjectTypeIconKey, REMOTE_PROJECT_ICON } from "./types";

export interface ProjectRowViewProps {
	badge?: string;
	displayName: string;
	expanded: boolean;
	hasRunning: boolean;
	/** 组内有会话正等着用户处理；优先于运行灯。 */
	hasWaiting?: boolean;
	/** 展开后仍在取会话：无障碍上标 busy。 */
	loading?: boolean;
	isActive: boolean;
	newSessionTitle: string;
	onCollapse: () => void;
	onExpand: () => void;
	onInteract?: () => void;
	onNavigateProject: () => void;
	onNewSession: () => void;
	onOpenContextMenu: (event: React.MouseEvent) => void;
	projectCwd: string;
	projectType: ProjectTypeIconKey;
	/** 远程（SSH）项目：折叠态用服务器图标替代项目类型图标，展开态靠行尾标识点区分。 */
	remote?: boolean;
	/** 标识点的可读文案（供 aria-label 与悬停提示），由宿主传入已本地化的文本。 */
	remoteTitle?: string;
	rowRef?: Ref<HTMLDivElement>;
}

export function ProjectRowView({
	badge,
	displayName,
	expanded,
	hasRunning,
	hasWaiting = false,
	isActive,
	loading = false,
	newSessionTitle,
	onCollapse,
	onExpand,
	onInteract,
	onNavigateProject,
	onNewSession,
	onOpenContextMenu,
	projectCwd,
	projectType,
	remote = false,
	remoteTitle,
	rowRef,
}: ProjectRowViewProps): JSX.Element {
	const labelId = useId();
	return (
		<div
			ref={rowRef}
			className={cn(
				"group flex w-full items-center gap-2 rounded-lg px-2.5 py-[6px] text-left transition-colors duration-100",
				isActive ? "bg-accent text-foreground" : "hover:bg-accent/50",
			)}
			title={projectCwd}
			onContextMenu={onOpenContextMenu}
		>
			<button
				type="button"
				onClick={() => {
					onInteract?.();
					if (expanded) {
						onCollapse();
						return;
					}
					onExpand();
					onNavigateProject();
				}}
				className="relative flex shrink-0 items-center justify-center rounded-md outline-none focus-visible:bg-accent/60"
				aria-labelledby={labelId}
				aria-expanded={expanded}
				aria-busy={expanded && loading}
			>
				{/* 同一个 4×4 槽位三态切换：加载→转圈、展开→下方箭头、折叠→项目（或服务器）图标。
				   名称是纯文本，不把箭头塞进名字里——那会让每行文字起点跟着状态跑。 */}
				<span
					aria-hidden="true"
					className={cn(
						expanded && loading
							? "icon-[mdi--loading] motion-safe:animate-spin"
							: expanded
								? "icon-[solar--alt-arrow-down-linear]"
								: remote
									? REMOTE_PROJECT_ICON
									: PROJECT_TYPE_ICONS[projectType],
						"h-4 w-4 text-foreground",
					)}
				/>
				{hasWaiting ? <WaitingPulseBadge /> : hasRunning ? <RunningPulseDot /> : null}
			</button>
			<button
				type="button"
				onClick={() => {
					onInteract?.();
					if (!expanded) {
						onExpand();
					}
					onNavigateProject();
				}}
				className={cn(
					"min-w-0 flex-1 truncate rounded-md text-left text-[13px] font-medium outline-none focus-visible:bg-accent/60",
					isActive ? "font-semibold text-foreground" : "text-foreground",
				)}
			>
				<span id={labelId}>{displayName}</span>
			</button>
			<div className="relative flex shrink-0 items-center">
				{remote && (
					// 远程标识只做区分：不能选、不能点。
					<span
						role="img"
						aria-label={remoteTitle}
						title={remoteTitle}
						className="mr-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70"
						data-remote-project-marker
					/>
				)}
				{badge && (
					<span className="rounded-sm bg-accent px-1 py-px text-[10px] text-muted-foreground group-hover:hidden">
						{badge}
					</span>
				)}
				<button
					type="button"
					title={newSessionTitle}
					onClick={(event) => {
						event.stopPropagation();
						onNewSession();
					}}
					className={cn(
						"flex h-[18px] w-[18px] items-center justify-center rounded-[4px] text-foreground outline-none hover:bg-accent focus-visible:bg-accent",
						badge ? "hidden group-hover:flex" : "opacity-0 group-hover:opacity-100",
					)}
				>
					<span className="icon-[solar--add-linear] h-3 w-3" />
				</button>
			</div>
		</div>
	);
}
