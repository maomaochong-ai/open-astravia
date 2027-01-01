import { ActivityPanel } from "@domains/activity-panel/components/ActivityPanel";
import { useActivityPluginScenario } from "@domains/activity-panel/hooks/useActivityPluginScenario";
import { useReadableBoardPosts } from "@domains/agent-swarm/swarm-board-post-display";
import { Button } from "@shared/components/ui/button";
import { cn } from "@shared/lib/utils";
import { pageHeaderLeftSlotAtom, pageHeaderRightSlotAtom, pageHeaderTitleAtom } from "@shared/store/atoms";
import { activeSessionAtom } from "@shared/store/chat-atoms";
import { useActiveSessionRuntimeIds } from "@shared/workspace/active-session-runtime";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { useThemeSurface } from "@astravia-org/theme-sdk/appearance";
import { SessionViewerPageView } from "@astravia-org/theme-ui/chat";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useSessionViewerPageModel } from "../hooks/useSessionViewerPageModel";
import { ChatExportHost } from "./ChatExportHost";
import { TranscriptConversation } from "./TranscriptConversation";

/** Read-only viewer for external and child sessions. */
export function SessionViewerPage(): JSX.Element {
	const { t } = useTranslation("chat");
	const navigate = useNavigate();
	const search = useSearch({ strict: false }) as { origin?: string; title?: string };
	const isSubagent = search.origin === "subagent";
	const childTitle = isSubagent ? search.title : undefined;
	const parentCwd = useAtomValue(activeSessionAtom)?.cwd ?? null;
	const currentPluginScenario = useActivityPluginScenario();
	// 子代理/插件会话记录沿用父会话的活动面板；场景原子在查看器路由下可能尚未回填，
	// 此时按父会话最常见的普通对话场景兜底，避免已记住的千里眼标签被判定为不可用。
	const pluginScenario = currentPluginScenario ?? (isSubagent ? "conversation" : undefined);
	const setHeaderTitle = useSetAtom(pageHeaderTitleAtom);
	const activeRuntimeIds = useActiveSessionRuntimeIds();
	const surface = useThemeSurface("chat.sessionViewerPage");
	const model = useSessionViewerPageModel();
	const messages = useReadableBoardPosts(model.messages);
	const setHeaderLeft = useSetAtom(pageHeaderLeftSlotAtom);
	const setHeaderRight = useSetAtom(pageHeaderRightSlotAtom);
	const workspace = useMemo(() => {
		// 子代理记录沿用父会话的工作区与活动面板，回到当前对话时仍停在原来的标签。
		const cwd = (isSubagent && parentCwd) || model.kbCwd || model.imCwd || null;
		return createActivityWorkspace(
			cwd ?? model.path ?? (model.isKnowledge ? "knowledge:unbound" : "viewer:unbound"),
			cwd,
			activeRuntimeIds,
		);
	}, [activeRuntimeIds, isSubagent, model.imCwd, model.isKnowledge, model.kbCwd, model.path, parentCwd]);
	const header = useMemo(
		() => (
			<div className="flex items-center gap-2 text-[12px] text-muted-foreground">
				<span className="hidden truncate sm:inline">{t(isSubagent ? "subagentCard.viewerSubtitle" : "sessionViewer.header.subtitle")}</span>
				<span
					className={
						model.isIm
							? "rounded bg-primary/15 px-1.5 py-[1px] text-[10px] font-semibold uppercase tracking-wide text-primary"
							: "rounded bg-muted/60 px-1.5 py-[1px] text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
					}
				>
					{model.isIm ? t("sessionViewer.badge.liveUpdate") : t("sessionViewer.badge.readOnly")}
				</span>
				<Button
					size="icon-xs"
					variant="ghost"
					title={t("sessionViewer.exportButton.title")}
					disabled={model.messages.length === 0 || model.exporting}
					onClick={model.onStartExport}
				>
					<span
						className={
							model.exporting
								? "icon-[mdi--loading] animate-spin text-[14px]"
								: "icon-[mdi--language-html5] text-[14px]"
						}
					/>
				</Button>
				<Button
					size="icon-xs"
					variant="ghost"
					title={
						model.panelOpen
							? t("sessionViewer.panelToggleButton.titleClose")
							: t("sessionViewer.panelToggleButton.titleOpen")
					}
					onClick={model.onTogglePanel}
					className={model.panelOpen ? "bg-accent text-foreground" : ""}
				>
					<span className="icon-[solar--sidebar-minimalistic-linear] -scale-x-100 text-[14px]" />
				</Button>
			</div>
		),
		[
			isSubagent,
			model.exporting,
			model.isIm,
			model.messages.length,
			model.onStartExport,
			model.onTogglePanel,
			model.panelOpen,
			t,
		],
	);

	useEffect(() => {
		setHeaderRight(header);
		return () => setHeaderRight(null);
	}, [header, setHeaderRight]);

	useEffect(() => {
		if (!isSubagent) return;
		const back = t("subagentCard.back");
		setHeaderLeft(
			<ButtonGroup blur={false} className="no-drag">
				<ButtonGroupItem
					aria-label={back}
					title={back}
					icon={<span aria-hidden="true" className="icon-[solar--alt-arrow-left-linear] size-4" />}
					onClick={() => void navigate({ to: "/" })}
				/>
			</ButtonGroup>,
		);
		return () => setHeaderLeft(null);
	}, [isSubagent, navigate, setHeaderLeft, t]);

	useEffect(() => {
		if (!childTitle) return;
		setHeaderTitle(childTitle);
		return () => setHeaderTitle(null);
	}, [childTitle, setHeaderTitle]);

	return (
		<SessionViewerPageView
			rootClassName={cn("flex h-full min-w-0 flex-1 flex-col bg-background", surface?.rootClassName)}
			emptyPathLabel={model.emptyPathLabel}
			error={model.error}
			errorPrefix={model.errorPrefix}
			hasPath={Boolean(model.path)}
			exportHost={
				model.exporting ? (
					<ChatExportHost
						messages={model.messages}
						title={model.exportTitle}
						onFinished={model.onExportFinished}
					/>
				) : null
			}
		messageList={
			<TranscriptConversation feedKey={model.path || null} messages={messages} workspace={workspace} />
		}
			activityPanel={
				model.isKnowledge ? (
					<ActivityPanel
						workspace={workspace}
						enablePluginTabs={false}
						knowledgeHistory
					/>
				) : (
					<ActivityPanel workspace={workspace} pluginScenario={pluginScenario} />
				)
			}
		/>
	);
}
