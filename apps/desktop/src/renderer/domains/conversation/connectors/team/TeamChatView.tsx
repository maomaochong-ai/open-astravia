import { DefaultChatView, ChatComposer } from "../../components/chat-view/DefaultChatView";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import type { ActivityWorkspace } from "@shared/workspace/activity-workspace";
import type { WorkSurfaceScope } from "@shared/workspace/work-surface";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConversationWinterComposerDecor } from "../../components/new-session/ornament/WinterComposerDecor";
import { TeamComposerConnector } from "./TeamComposerConnector";
import { TeamConversation } from "./TeamConversation";
import type { AnnotationSessionRef } from "../../components/annotations/useAnnotationModel";
import { TeamMemberRoster } from "./TeamMemberRoster";
import {
	createTeamUserMessageCommands,
	type TeamMessageCommandHost,
} from "./team-user-message-commands";
import {
	isTeamChatStreaming,
	type TeamChatActions,
	type TeamChatViewModel,
	type TeamComposerViewModel,
} from "./teamChatModel";
import type { ConversationCapabilities } from "../../conversation-view";

export interface TeamChatViewProps {
	readonly model: TeamChatViewModel;
	readonly actions: TeamChatActions;
	readonly onOpenMember: (memberId: string) => void;
	readonly onBackToTeam: () => void;
	readonly onOpenSettings: () => void;
	readonly workSurface: WorkSurfaceScope | null;
	readonly exportState?: {
		readonly title: string;
		readonly onFinished: () => void;
	};
}

const TeamTimelinePane = memo(function TeamTimelinePane({
	messages,
	workspace,
	isStreaming,
	feedKey,
	members,
	pendingLabel,
	onOpenMember,
	onInsertText,
	capabilities,
	annotationSession,
}: {
	readonly messages: TeamChatViewModel["feedItems"];
	readonly workspace: ActivityWorkspace;
	readonly isStreaming: boolean;
	readonly feedKey: string;
	readonly members: TeamChatViewModel["members"];
	readonly pendingLabel?: string;
	readonly onOpenMember: (memberId: string) => void;
	readonly onInsertText: (text: string) => void;
	readonly capabilities: ConversationCapabilities;
	readonly annotationSession?: AnnotationSessionRef;
}): JSX.Element {
	return (
		<TeamConversation
			feedKey={feedKey}
			messages={messages}
			workspace={workspace}
			isStreaming={isStreaming}
			participants={members}
			{...(pendingLabel ? { pendingLabel } : {})}
			onOpenMember={onOpenMember}
			onInsertText={onInsertText}
			capabilities={capabilities}
			{...(annotationSession ? { annotationSession } : {})}
		/>
	);
});

const TeamRoster = memo(function TeamRoster({
	model,
	onOpenMember,
	onBackToTeam,
	onOpenSettings,
}: Pick<TeamChatViewProps, "model" | "onOpenMember" | "onBackToTeam" | "onOpenSettings">): JSX.Element {
	return (
		<TeamMemberRoster
			members={model.members}
			leaderMemberId={model.leaderMemberId}
			leaderLabel={model.labels.leaderRoute}
			memberRuntimeIds={model.memberRuntimeIds}
			activeMemberId={model.memberViewId}
			onOpenMember={onOpenMember}
			onBackToTeam={onBackToTeam}
			onOpenSettings={onOpenSettings}
		/>
	);
}, (previous, next) =>
	previous.model.members === next.model.members &&
	previous.model.leaderMemberId === next.model.leaderMemberId &&
	previous.model.labels.leaderRoute === next.model.labels.leaderRoute &&
	previous.model.memberRuntimeIds === next.model.memberRuntimeIds &&
	previous.model.memberViewId === next.model.memberViewId &&
	previous.onOpenMember === next.onOpenMember &&
	previous.onBackToTeam === next.onBackToTeam &&
	previous.onOpenSettings === next.onOpenSettings,
);

const TeamComposer = memo(function TeamComposer({
	model,
	actions,
	workSurface,
	focusRequest,
}: {
	readonly model: TeamComposerViewModel;
	readonly actions: TeamChatActions;
	readonly workSurface: WorkSurfaceScope | null;
	readonly focusRequest: number;
}): JSX.Element {
	return (
		<TeamComposerConnector
			model={model}
			actions={actions}
			workSurface={workSurface}
			contentWidth="message"
			focusRequest={focusRequest}
			cardDecor={ConversationWinterComposerDecor}
		/>
	);
});

export function TeamChatView({
	model,
	actions,
	onOpenMember,
	onBackToTeam,
	onOpenSettings,
	workSurface,
	exportState,
}: TeamChatViewProps): JSX.Element {
	const workspace = useMemo(
		() => model.workspace ?? createActivityWorkspace(`agent-team:${model.feedKey}`, null),
		[model.feedKey, model.workspace],
	);
	// 与单会话一样，消息文字右键菜单需要批注能力（「问问 AI」）。团队的时间线住在
	// 协调会话里，按它的 Runtime / 路径归属。
	const annotationSession = useMemo<AnnotationSessionRef | undefined>(
		() =>
			model.coordinationRuntimeId && model.coordinationSessionPath
				? { runtimeId: model.coordinationRuntimeId, sessionPath: model.coordinationSessionPath }
				: undefined,
		[model.coordinationRuntimeId, model.coordinationSessionPath],
	);
	const activity = useMemo(() => ({ pluginScenario: model.pluginScenario }), [model.pluginScenario]);
	// 输入框的聚焦请求：文本选择菜单把内容送进草稿后，光标要落在输入框里。
	const [focusRequest, setFocusRequest] = useState(0);
	const insertIntoDraft = useCallback(
		(text: string) => {
			actions.setDraft(text);
			setFocusRequest((current) => current + 1);
		},
		[actions],
	);
	// 命令对象保持稳定身份：能力一变，消息行就会整列重渲染。
	// 写入放在 effect 里而不是渲染期间：并发渲染下渲染可能被丢弃，ref 不能指向未提交的 actions。
	const commandHost = useMemo<TeamMessageCommandHost>(
		() => ({
			beginEdit: actions.beginEdit,
			deleteMessage: actions.deleteTeamMessage,
			forkAtMessage: actions.forkTeamMessage,
		}),
		[actions.beginEdit, actions.deleteTeamMessage, actions.forkTeamMessage],
	);
	const commandHostRef = useRef<TeamMessageCommandHost>(commandHost);
	useEffect(() => {
		commandHostRef.current = commandHost;
	}, [commandHost]);
	const commands = useMemo(() => createTeamUserMessageCommands(commandHostRef), []);
	const capabilities = useMemo<ConversationCapabilities>(
		() => ({ userMessageCommands: commands }),
		[commands],
	);
	const composerModel = useMemo<TeamComposerViewModel>(
		() => ({
			teamId: model.teamId,
			activeSessionId: model.activeSessionId,
			attachments: model.attachments,
			canSend: model.canSend,
			compactingByRuntime: model.compactingByRuntime,
			contextUsage: model.contextUsage,
			contextUsagesByRuntime: model.contextUsagesByRuntime,
			draft: model.draft,
			draftMemberMentions: model.draftMemberMentions,
			editorEnabled: model.editorEnabled,
			executionMode: model.executionMode,
			history: model.history,
			isCompacting: model.isCompacting,
			labels: model.labels,
			leaderMemberId: model.leaderMemberId,
			memberRuntimeIds: model.memberRuntimeIds,
			members: model.members,
			modelKey: model.modelKey,
			projectCwd: model.projectCwd,
			reasoning: model.reasoning,
			runtimeSessionIds: model.runtimeSessionIds,
			status: model.status,
			workspace,
			...(model.queuedSends ? { queuedSends: model.queuedSends } : {}),
			...(model.pendingEdit ? { pendingEdit: model.pendingEdit } : {}),
			...(model.coordinationRuntimeId ? { coordinationRuntimeId: model.coordinationRuntimeId } : {}),
			...(model.coordinationSessionPath ? { coordinationSessionPath: model.coordinationSessionPath } : {}),
		}),
		[
			model.teamId,
			model.activeSessionId,
			model.attachments,
			model.canSend,
			model.compactingByRuntime,
			model.contextUsage,
			model.contextUsagesByRuntime,
			model.draft,
			model.draftMemberMentions,
			model.editorEnabled,
			model.executionMode,
			model.history,
			model.isCompacting,
			model.labels,
			model.leaderMemberId,
			model.memberRuntimeIds,
			model.members,
			model.modelKey,
			model.queuedSends,
			model.pendingEdit,
			model.coordinationRuntimeId,
			model.coordinationSessionPath,
			model.projectCwd,
			model.reasoning,
			model.runtimeSessionIds,
			model.status,
			workspace,
		],
	);
	const isStreaming = isTeamChatStreaming(model);

	return (
		<DefaultChatView
			messages={model.feedItems}
			workspace={workspace}
			workSurface={workSurface}
			activity={activity}
			exportState={exportState ? { ...exportState, participants: model.members } : undefined}
			subHeader={
				<TeamRoster
					model={model}
					onOpenMember={onOpenMember}
					onBackToTeam={onBackToTeam}
					onOpenSettings={onOpenSettings}
				/>
			}
		>
			<TeamTimelinePane
				messages={model.feedItems}
				workspace={workspace}
				isStreaming={isStreaming}
				feedKey={model.feedKey}
				members={model.members}
				pendingLabel={model.pendingLabel}
				onOpenMember={onOpenMember}
				onInsertText={insertIntoDraft}
				capabilities={capabilities}
				annotationSession={annotationSession}
			/>
			{model.memberViewId ? null : (
				<ChatComposer>
					<TeamComposer
						model={composerModel}
						actions={actions}
						workSurface={workSurface}
						focusRequest={focusRequest}
					/>
				</ChatComposer>
			)}
		</DefaultChatView>
	);
}
