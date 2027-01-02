import { CurrentScenarioActivityPanel } from "@domains/activity-panel/components/ActivityPanel";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslation } from "react-i18next";
import { cn } from "@shared/lib/utils";
import { useThemeComponent } from "@astravia-org/theme-sdk";
import type { NewSessionHeroIdentity } from "@astravia-org/theme-ui";
import { NewSessionPageLayoutView } from "@astravia-org/theme-ui/chat/NewSessionPageLayoutView";
import {
	PANEL_REVEAL_DURATION,
	PANEL_REVEAL_EASE,
	PANEL_REVEAL_TRANSITION,
} from "../command-panel/constants";
import { NewSessionBackground } from "./NewSessionBackground";
import { NewSessionHero } from "./NewSessionHero";
import { NewSessionContextBlock } from "./NewSessionContextBlock";
import { WinterComposerDecor } from "./ornament/WinterComposerDecor";
import type { NewSessionContextBlockModel } from "./useNewSessionContextBlock";
import { NewSessionOptionsRow } from "./NewSessionOptionsRow";
import type { NewSessionSwarmModel } from "./useNewSessionSwarm";
import { NewSessionWorktreeSelector } from "./worktree/NewSessionWorktreeSelector";
import type { NewSessionWorktreeModel } from "./worktree/useNewSessionWorktree";
import { NewSessionProjectSelector } from "./project-selector/NewSessionProjectSelector";
import type { ProjectOption, ProjectSelection } from "./project-selector/project-selection";
import { shouldStackProjectSelector } from "./options-row-layout";
import { useSlotWidth } from "./useSlotWidth";
import { DefaultInputBarConnector } from "../input-bar/DefaultInputBarConnector";
import type { SendInteractionContext } from "../input-bar/types";
import { useActiveSessionRuntimeIds } from "@shared/workspace/active-session-runtime";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { TeamComposerConnector } from "../../connectors/team/TeamComposerConnector";
import type { TeamChatActions, TeamChatViewModel } from "../../connectors/team/teamChatModel";
import { isTeamTarget, type NewSessionTargetKey } from "./target";
import type { StartNewSessionGoal } from "../../services/goal-mode-entry";
import { SponsorWelcomeToast } from "@shared/sponsors/SponsorWelcomeToast";


/** 命令区展开时输入栏下移的距离：面板向上生长，下方留白同步收掉。 */
const PANEL_SHIFT_Y = 120;

interface NewSessionPageViewProps {
	activityPanelCwd: string | null;
	avatarAutoplay: boolean;
	className?: string;
	commandPanelExpanded: boolean;
	commandPanelShift: boolean;
	cwd: string;
	greetingTitle: string;
	/** 选中的专家/团队身份；null 时 hero 展示问候语。 */
	heroIdentity: NewSessionHeroIdentity | null;
	isShort: boolean;
	mounted: boolean;
	onAbort: () => Promise<void>;
	onCommandPanelExpandedChange: (expanded: boolean) => void;
	onSelectPendingProject: (name: string) => void;
	onSelectProject: (cwd: string | null) => void;
	onSend: (overrideText?: string, context?: SendInteractionContext) => Promise<void>;
	onStartGoal: StartNewSessionGoal;
	preparingProject: boolean;
	projectOptions: readonly ProjectOption[];
	projectSelection: ProjectSelection;
	projectTakenNames: readonly string[];
	targetKey: NewSessionTargetKey | null;
	onSelectTarget: (targetKey: NewSessionTargetKey | null) => void;
	swarm?: NewSessionSwarmModel;
	teamComposer: { readonly model: TeamChatViewModel | null; readonly actions: TeamChatActions | null };
	/** 插件上下文区：由选中的目标或输入框里提到的能力唤起。 */
	contextBlock: NewSessionContextBlockModel;
	worktree?: NewSessionWorktreeModel;
	/** 本页在独立模式里的标识，见 standalone-activity-atoms。 */
	standaloneScope?: string | null;
	/** 独立模式前台停在某个面板标签时藏起主列（保持挂载）。 */
	covered?: boolean;
	/** 该标签要求把会话输入框浮在底部时，只保留输入框，其余内容让位。 */
	docked?: boolean;
	/** 宿主可以给输入栏套一层悬浮对话外壳。 */
	wrapInputBar?: (inputBar: ReactNode) => ReactNode;
	subtitle: string;
}

export function NewSessionPageView({
	activityPanelCwd,
	avatarAutoplay,
	className,
	commandPanelExpanded,
	commandPanelShift,
	cwd,
	greetingTitle,
	heroIdentity,
	isShort,
	mounted,
	onAbort,
	onCommandPanelExpandedChange,
	onSelectPendingProject,
	onSelectProject,
	onSend,
	onStartGoal,
	preparingProject,
	projectOptions,
	projectSelection,
	projectTakenNames,
	targetKey,
	onSelectTarget,
	swarm,
	contextBlock,
	worktree,
	teamComposer,
	standaloneScope,
	covered = false,
	docked = false,
	wrapInputBar = (inputBar) => inputBar,
	subtitle,
}: NewSessionPageViewProps): JSX.Element {
	const activeRuntimeIds = useActiveSessionRuntimeIds();
	const ThemedNewSessionBackground = useThemeComponent(
		"chat.newSessionBackground",
		EmptyNewSessionBackground,
	);
	const { t } = useTranslation("chat");
	const preparingLabel = t("newSession.projectSelector.preparing");
	const reduceMotion = useReducedMotion();
	// hero 淡出、输入栏位移、命令区揭幕三条动画同时跑，共用同一条曲线：各跑各的弹簧时
	// 长度不一致，掉帧时能明显看出它们互相在「追」。
	const shiftTransition = reduceMotion ? { duration: 0 } : PANEL_REVEAL_TRANSITION;
	// 选项行放不下三枚 chip 时，把项目选择器挪到输入框下方。测的是 hero 插槽而非窗口宽度：
	// 侧边栏/活动面板展开同样会压窄这一列。未测量（width === null）先按宽版渲染，
	// 与装饰件相反——这一枚是功能入口，宁可多测一帧位置也不能有一帧点不到。
	const optionsSlot = useSlotWidth();
	const stackProjectSelector = shouldStackProjectSelector(optionsSlot.width);
	const worktreeSelector = worktree?.projectCwd ? (
		<NewSessionWorktreeSelector
			projectCwd={worktree.projectCwd}
			choice={worktree.choice}
			onChange={worktree.onChange}
			disabled={worktree.progressLabel !== null}
			placement={stackProjectSelector ? "row" : "toolbar"}
		/>
	) : undefined;
	// hero 仍比位移收得更快：吉祥物层级高于输入栏，淡得慢会在面板前面停留一下。
	const heroTransition = reduceMotion
		? { duration: 0 }
		: { duration: PANEL_REVEAL_DURATION * 0.6, ease: PANEL_REVEAL_EASE };

	return (
		<div className="new-session-layout relative flex h-full min-w-0 flex-1 flex-col bg-background">
			{docked ? null : <NewSessionBackground layer="page" />}
			{/* 沉浸式顶栏（main[data-header-overlay]）浮在内容上：整行先让出顶栏高度，活动面板从顶栏下方开始；
			    主列再用负 margin 抵回去，让背景铺到顶栏下面，内容用同样高的 padding 避开顶栏。 */}
			<div className="relative flex min-h-0 flex-1 [[data-header-overlay=true]_&]:pt-11">
			<NewSessionPageLayoutView
				isShort={isShort}
				docked={docked}
				background={docked ? null : <NewSessionBackground layer="column" />}
				themedBackground={docked ? null : <ThemedNewSessionBackground />}
				dropZone={(children) => (
					// 独立模式切到别的标签时本页只是看不见，仍保持挂载：草稿、附件和已选的项目、分支都不受影响。
					// 标签要了对话时，本页只把输入框浮在标签内容上方，其余内容让位。
					<div
						data-new-session-column=""
						inert={covered && !docked}
						style={docked ? { background: "transparent" } : undefined}
						className={cn(
							"relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [[data-header-overlay=true]_&]:-mt-11 [[data-header-overlay=true]_&]:pt-11",
							!docked && "bg-background",
							covered && (docked ? "pointer-events-none z-20" : "invisible"),
							className,
						)}
					>
						{children}
						{/* 走全局提示，不占页面版面；放在这里是为了只在新会话页出现。 */}
						{docked ? null : <SponsorWelcomeToast />}
						</div>
					)}
					hero={
					docked ? null : (
					// 命令区向上生长会盖到 hero 上，模式切换与吉祥物会浮在面板前面挡住内容，
					// 因此展开期间把 hero 整块淡出并禁用命中。
					<motion.div
						ref={optionsSlot.ref}
						animate={{ opacity: commandPanelExpanded ? 0 : 1 }}
						transition={heroTransition}
						// hero 是渐变标题 + 吉祥物的大块区域，不提层的话这段 opacity 动画每帧都要
						// 重绘整块。will-change 必须在动画开始前就位才有用，因此常驻。
						style={{ willChange: "opacity" }}
						className={cn(
							// 横向 padding 必须与 InputBarView 根节点的 `px-2 sm:px-4` 一致：
							// 两边都是「全宽容器 + 内层 mx-auto max-w-2xl」，窗口宽到放得下 2xl 时
							// 两者自然对齐，窄到内层被压缩时只有这层 padding 决定左缘，缺了就会
							// 出现 hero/选项行比输入框卡片更靠左的错位。
							"relative z-20 flex w-full flex-col items-center px-2 sm:px-4",
							commandPanelExpanded && "pointer-events-none",
						)}
					>
						<NewSessionHero
							avatarAutoplay={avatarAutoplay}
							greetingTitle={greetingTitle}
							identity={heroIdentity}
							mounted={mounted}
							subtitle={subtitle}
						/>
						{/* 会话前置选项（项目 / 工作模式）与 hero 同淡出：命令区向上生长时会盖到这一行。 */}
						<NewSessionOptionsRow
							creatingProject={preparingProject}
							onSelectPendingProject={onSelectPendingProject}
							onSelectProject={onSelectProject}
							options={projectOptions}
							selection={projectSelection}
							takenNames={projectTakenNames}
							targetKey={targetKey}
							onSelectTarget={onSelectTarget}
							swarm={swarm}
							showProjectSelector={!stackProjectSelector}
						/>
					</motion.div>
					)
				}
				inputBar={wrapInputBar(
					<motion.div
						className="relative"
						animate={{ y: commandPanelShift ? PANEL_SHIFT_Y : 0 }}
						transition={shiftTransition}
					>
						{/* Drop target is the input card; cwdOverride enables drop before a session exists. */}
						{isTeamTarget(targetKey) ? (
							teamComposer.model && teamComposer.actions ? (
								<TeamComposerConnector
									model={teamComposer.model}
									actions={teamComposer.actions}
									workSurface={null}
									onExpandedChange={onCommandPanelExpandedChange}
									cardDecor={WinterComposerDecor}
								/>
							) : (
								<div
									role="status"
									aria-busy="true"
									className="mx-auto flex h-[136px] w-full max-w-2xl items-center justify-center rounded-xl border border-border bg-card/80 px-4 text-sm text-muted-foreground shadow-sm"
								>
									{t("newSession.agentSelector.loading")}
								</div>
							)
						) : (
							<DefaultInputBarConnector
								onSend={onSend}
								onAbort={onAbort}
								startNewSessionGoal={onStartGoal}
								toolbarLeading={docked || stackProjectSelector ? undefined : worktreeSelector}
								cwdOverride={cwd}
								onExpandedChange={onCommandPanelExpandedChange}
								sendPending={preparingProject ? { label: preparingLabel } : undefined}
							cardDecor={WinterComposerDecor}
							/>
						)}
						{/* 窄插槽下的项目选择器：跟着输入栏一起位移，横向留白与输入框卡片对齐
						    （`px-2 sm:px-4` + 内层 `max-w-2xl`），保证它的左缘压在卡片左缘上。 */}
						{stackProjectSelector && !docked && (
							<div className="px-2 sm:px-4">
								<div className="mx-auto mt-2 flex w-full min-w-0 max-w-2xl items-center gap-2">
									<NewSessionProjectSelector
										selection={projectSelection}
										options={projectOptions}
										takenNames={projectTakenNames}
										creating={preparingProject}
										onSelectProject={onSelectProject}
										onSelectPendingProject={onSelectPendingProject}
									/>
									{worktreeSelector}
								</div>
							</div>
						)}
					</motion.div>
				)}
				landing={
					/* 没有贡献上屏时连槽位都不给：空着也占一份下边距，输入栏会跟着挪一下。 */
					docked || contextBlock.contexts.length === 0 ? undefined : (
					/* 插件上下文区走布局的落地槽：它跟着内容长高，留在输入栏那一格里会把
					   输入框整体往上顶。窄屏下的项目选择器仍在输入栏那格，所以它天然排在
					   「选项目」之后，不会把这一步挤到内容底下。
					   命令区展开时整块让位：那是打断式交互。 */
					<div className="px-2 sm:px-4">
						{/* 宽度由当前选中的那个贡献决定，交给上下文区自己算：这一层看不到选中态。 */}
						<NewSessionContextBlock
							contexts={contextBlock.contexts}
							renderContext={contextBlock.renderContext}
							hidden={commandPanelExpanded}
						/>
					</div>
					)
				}
			/>
			{/* 会话尚未创建：选中项目时活动面板按项目根取上下文；「对话」与待创建项目没有
			    可浏览目录，传 null 走空态（conversation 根是所有会话工作区的父目录，不展示）。 */}
			<CurrentScenarioActivityPanel
				standaloneScope={standaloneScope}
				workspace={createActivityWorkspace(
					activityPanelCwd ?? "new-session:unbound",
					activityPanelCwd,
					activeRuntimeIds,
				)}
			/>
			</div>
		</div>
	);
}

function EmptyNewSessionBackground(): null {
	return null;
}
