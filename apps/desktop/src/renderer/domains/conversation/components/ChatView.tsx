import { useAtomValue, useSetAtom } from "jotai";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { usePageHeaderImmersive } from "@shared/app-shell/page-header";
import {
	pageHeaderLeftActionsAtom,
	pageHeaderLeftSlotAtom,
	pageHeaderRightSlotAtom,
	pageHeaderTitleHiddenAtom,
} from "@shared/store/atoms";
import {
	selectStandaloneActivityTabAtom,
	standaloneActivityActiveAtom,
	standaloneModeAtom,
} from "@shared/store/standalone-activity-atoms";
import { StandaloneMenu } from "@domains/activity-panel/components/StandaloneMenu";
import { StandaloneTabs } from "@domains/activity-panel/components/StandaloneTabs";
import { SessionHeaderCrumb } from "./SessionHeaderCrumb";
import { useActiveSessionRuntimeIds } from "@shared/workspace/active-session-runtime";
import { createConversationActivityWorkspace } from "@shared/workspace/activity-workspace";
import type { WorkSurfaceScope } from "@shared/workspace/work-surface";
import { useBoundAgentParticipants } from "../hooks/useBoundAgentParticipants";
import { useChatViewModel } from "../hooks/useChatViewModel";
import { useWindowPinAction } from "../hooks/useWindowPinAction";
import { useNotificationHeaderAction } from "@domains/message/hooks/useNotificationHeaderAction";
import { useBottomPanelToggle } from "@domains/bottom-panel/hooks/useBottomPanelToggle";
import { useOpenTerminal } from "@domains/bottom-panel/hooks/useOpenTerminal";
import { ChatHeaderActions } from "@astravia-org/theme-ui/chat";
import type { HeaderActionBarItem } from "@astravia-org/theme-ui/chat";
import { ConversationHeaderActions } from "@domains/header-actions/ConversationHeaderActions";
import { BackgroundTasksBadge } from "./BackgroundTasksBadge";
import { runningShellCommandsAtom } from "../services/running-shell-commands-atom";
import { SandboxGrantsBadge } from "./SandboxGrantsBadge";
import { ChatHeaderNewSessionButton } from "./chat-view/ChatHeaderNewSessionButton";
import { ChatDock } from "./chat-view/ChatDock";
import { DefaultChatView, ChatComposer } from "./chat-view/DefaultChatView";
import { SessionConversation } from "../session-conversation/SessionConversation";
import { DefaultInputBarConnector } from "./input-bar/DefaultInputBarConnector";
import { ConversationWinterComposerDecor } from "./new-session/ornament/WinterComposerDecor";
import type { ChatViewProps } from "./chat-view/types";

const SessionFeed = memo(SessionConversation);

export const DefaultChatComposer = memo(function DefaultChatComposer({
	onSend,
	onAbort,
	onSendQueued,
	cwdOverride,
	workSurface,
}: ChatViewProps & { readonly workSurface?: WorkSurfaceScope | null }): JSX.Element {
	return (
		<ChatComposer>
			<DefaultInputBarConnector
				contentWidth="message"
				onSend={onSend}
				onAbort={onAbort}
				onSendQueued={onSendQueued}
				cwdOverride={cwdOverride}
				workSurface={workSurface}
				cardDecor={ConversationWinterComposerDecor}
			/>
		</ChatComposer>
	);
});

export function ChatView(props: ChatViewProps): JSX.Element {
	const { t } = useTranslation("chat");
	const { actions, model } = useChatViewModel();
	const participants = useBoundAgentParticipants();
	const runtimeIds = useActiveSessionRuntimeIds();
	const runningCommands = useAtomValue(runningShellCommandsAtom);
	const pin = useWindowPinAction();
	const notifications = useNotificationHeaderAction();
	const terminal = useOpenTerminal(model.workSurface);
	const bottomPanel = useBottomPanelToggle(model.workSurface);
	const standaloneMode = useAtomValue(standaloneModeAtom);
	const sessionCovered = useAtomValue(standaloneActivityActiveAtom) !== null;
	const selectStandaloneTab = useSetAtom(selectStandaloneActivityTabAtom);
	const openTerminal = useCallback(() => {
		selectStandaloneTab(null);
		terminal.open();
	}, [selectStandaloneTab, terminal.open]);
	const toggleBottomPanel = useCallback(() => {
		selectStandaloneTab(null);
		if (!sessionCovered || !bottomPanel.open) bottomPanel.toggle();
	}, [bottomPanel, selectStandaloneTab, sessionCovered]);
	const setHeaderRightSlot = useSetAtom(pageHeaderRightSlotAtom);
	const setHeaderTitleHidden = useSetAtom(pageHeaderTitleHiddenAtom);
	const setHeaderLeftActions = useSetAtom(pageHeaderLeftActionsAtom);
	const setHeaderLeftSlot = useSetAtom(pageHeaderLeftSlotAtom);
	const workspace = useMemo(
		() => createConversationActivityWorkspace(model.cwd, model.sessionId, runtimeIds),
		[model.cwd, model.sessionId, runtimeIds],
	);
	// 内置动作与插件动作同属一个按钮组（顶栏最多 7 格，可收纳、可拖动）；这里只给数据，渲染与布局在宿主按钮组里。
	const builtinHeaderActions = useMemo<HeaderActionBarItem[]>(
		() => [
			{
				key: "builtin:export",
				title: model.header.exportTitle,
				disabled: model.header.exportDisabled,
				icon: (
					<span
						className={
							model.exporting ? "icon-[mdi--loading] animate-spin" : "icon-[solar--square-share-line-linear]"
						}
					/>
				),
				behavior: { type: "click", onClick: actions.openExport },
			},
			{
				key: "builtin:pin",
				title: pin.pinned ? t("chatView.pinButton.pinned") : t("chatView.pinButton.unpinned"),
				active: pin.pinned,
				// 窗口置顶开着时，即使被收纳也要在面板开关旁露出来，否则用户找不到取消的入口。
				promoteWhenActive: true,
				// 顶栏被挤窄、其余按钮收进「更多」时，置顶仍留在活动面板开关旁边。
				retainWhenNarrow: true,
				icon: <span className={pin.pinned ? "icon-[solar--pin-bold]" : "icon-[solar--pin-linear]"} />,
				behavior: { type: "click", onClick: pin.toggle },
			},
			{
				key: "builtin:terminal",
				title: !terminal.available
					? t("chatView.terminalButton.unavailable")
					: terminal.focused
						? t("chatView.terminalButton.focused")
						: t("chatView.terminalButton.open"),
				active: terminal.focused && !sessionCovered,
				disabled: !terminal.available,
				icon: <span className="icon-[solar--programming-linear]" />,
				behavior: { type: "click", onClick: openTerminal },
			},
			{
				key: "builtin:bottom-panel",
				title:
					bottomPanel.open && !sessionCovered
						? t("chatView.bottomPanelButton.open")
						: t("chatView.bottomPanelButton.closed"),
				active: bottomPanel.open && !sessionCovered,
				icon: <span className="icon-[solar--window-frame-linear]" />,
				behavior: { type: "click", onClick: toggleBottomPanel },
			},
			notifications,
		],
		[
			actions.openExport,
			bottomPanel,
			model.exporting,
			model.header,
			notifications,
			openTerminal,
			pin,
			sessionCovered,
			t,
			terminal,
			toggleBottomPanel,
		],
	);
	const headerActions = useMemo(
		() => (
			<>
				<BackgroundTasksBadge
					runtimeIds={runtimeIds}
					activityWorkspaceId={workspace.id}
					runningCommands={runningCommands}
				/>
				<SandboxGrantsBadge runtimeIds={runtimeIds} />
				<ConversationHeaderActions
					builtins={builtinHeaderActions}
					cwd={model.cwd ?? null}
					pinned={
						// 独立模式没有右侧面板，它的开关换成独立模式菜单。
						standaloneMode ? (
							<StandaloneMenu />
						) : (
							<ChatHeaderActions.Panel
								title={model.header.panelTitle}
								open={model.header.panelOpen}
								onClick={actions.togglePanel}
							/>
						)
					}
				/>
			</>
		),
		[
			actions.togglePanel,
			builtinHeaderActions,
			model.cwd,
			model.header.panelOpen,
			model.header.panelTitle,
			runtimeIds,
			runningCommands,
			standaloneMode,
			workspace.id,
		],
	);
	const onAbort = useCallback(() => {
		void props.onAbort();
	}, [props.onAbort]);

	// 页头槽位也走 layout effect：进入/离开聊天页时顶栏按钮与沉浸式布局要和首帧同步，
	// 否则会先按普通页头画一帧再跳到浮层布局。
	useLayoutEffect(() => {
		setHeaderRightSlot(headerActions);
		return () => setHeaderRightSlot(null);
	}, [headerActions, setHeaderRightSlot]);

	// 沉浸式顶栏：消息流滚到顶栏下面，顶部留白与滚动渐隐由 MessageFeedLayoutVirtualizer 负责。
	usePageHeaderImmersive();

	// 标题前挂「项目 / 分支 /」：会话在哪个项目、哪个 worktree 跟标题放一起读。
	const crumbCwd = model.cwd ?? null;
	const sessionTitle = model.exportTitle;
	useEffect(() => {
		setHeaderLeftSlot(
			<>
				{standaloneMode ? null : <SessionHeaderCrumb cwd={crumbCwd} />}
				<StandaloneTabs sessionTitle={sessionTitle} sessionCrumb={<SessionHeaderCrumb cwd={crumbCwd} inTab />} />
			</>,
		);
		return () => setHeaderLeftSlot(null);
	}, [crumbCwd, sessionTitle, setHeaderLeftSlot, standaloneMode]);

	// 独立模式下，顶栏第一个标签写「项目 / 分支 / 对话」，不再单独画标题。
	useEffect(() => {
		setHeaderTitleHidden(standaloneMode);
		return () => setHeaderTitleHidden(false);
	}, [standaloneMode, setHeaderTitleHidden]);

	// 新会话与「展开侧边栏」并进同一颗胶囊：侧边栏不可见时两者总是同时出现。
	useLayoutEffect(() => {
		setHeaderLeftActions(<ChatHeaderNewSessionButton />);
		return () => setHeaderLeftActions(null);
	}, [setHeaderLeftActions]);

	return (
		<DefaultChatView
			workspace={workspace}
			workSurface={model.workSurface}
			standaloneScope={model.standaloneScope}
			rootClassName={model.rootClassName}
			exportState={
				model.exporting
					? { title: model.exportTitle, participants, onFinished: actions.finishExport }
					: undefined
			}
		>
			<ChatDock
				feed={
					<SessionFeed
						workspace={workspace}
						pendingLabel={model.pendingLabel}
						sessionId={model.sessionId}
						participants={participants}
						onSend={props.onSend}
						onAbort={onAbort}
					/>
				}
				composer={<DefaultChatComposer {...props} workSurface={model.workSurface} />}
			/>
		</DefaultChatView>
	);
}
