import { perfSendBegin, perfSendMark } from "@shared/lib/perf-send";
import type { OpenSessionOptions, SendMessageOptions, SessionExecutionMode } from "@shared/store/atoms";
import { pendingSessionSendAtom, selectedModelAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { useCallback, useRef } from "react";
import { dispatchConversationFeed } from "../../services/conversation-feed-store";
import type { StartNewSessionGoal } from "../../services/goal-mode-entry";
import { restoreStagedNewSessionSend, stageNewSessionSend } from "../../services/staged-new-session-send";
import type { SendInteractionContext } from "../input-bar/types";

interface NewSessionSendOptions {
	readonly cwd: string;
	readonly executionMode: SessionExecutionMode;
	/** 新会话页的独立模式布局标识。 */
	readonly newSessionDraftKey?: string;
	/**
	 * 发送前必须先跑完的一步，返回真正的目标 cwd（新会话页用它把待创建的项目落盘）。
	 * 返回 null 表示放弃本次发送——重复发送闸门会随之释放，输入内容留在原地。
	 * 不传则直接用 {@link NewSessionSendOptions.cwd}。
	 */
	readonly prepareCwd?: () => Promise<string | null>;
	readonly prepareWorktree?: (
		cwd: string,
		onProgress?: (label: string | null) => void,
	) => Promise<string | null | undefined>;
	readonly openSession: (
		cwd: string,
		sessionPath?: string,
		executionMode?: SessionExecutionMode,
		options?: OpenSessionOptions,
	) => Promise<void>;
	readonly sendMessage: (overrideText?: string, options?: SendMessageOptions) => Promise<unknown>;
	/**
	 * 选中单个专家时带上它的身份。只传身份不传能力：主进程按身份查表裁剪
	 * 技能 / MCP / 插件白名单，渲染层不经手任何能力字段。
	 */
	readonly agentProfileId?: string;
	/** 这次新建的会话不带蜂巢工具（用户选了「不用」）。 */
	readonly withoutSwarm?: boolean;
}

export function useNewSessionSend(options: NewSessionSendOptions): {
	readonly send: (overrideText?: string, context?: SendInteractionContext) => Promise<void>;
	readonly startGoal: StartNewSessionGoal;
} {
	const sendingRef = useRef(false);
	const {
		cwd,
		executionMode,
		newSessionDraftKey,
		prepareCwd,
		prepareWorktree,
		openSession,
		sendMessage,
		agentProfileId,
		withoutSwarm,
	} = options;

	const send = useCallback(
		async (overrideText?: string, context?: SendInteractionContext): Promise<void> => {
			if (sendingRef.current) return;
			sendingRef.current = true;
			const interactionId = context?.interactionId ?? perfSendBegin("new-session-programmatic");
			perfSendMark("new-session-submit", interactionId);
			try {
				// 准备阶段也在闸门内：连点两下发送不会创建出两个项目。
				const targetCwd = prepareCwd ? await prepareCwd() : cwd;
				if (!targetCwd) return;
				const stagedInput = stageNewSessionSend(overrideText, interactionId);
				if (!stagedInput) return;
				getDefaultStore().set(pendingSessionSendAtom, {
					messageId: stagedInput.optimisticMessage.id,
					interactionId,
				});
				// 发送意图确认后立即建立 assistant 草稿，头像/名称与暂停按钮同帧出现；
				// 后续 worktree 准备、session.create、订阅和 prompt 只负责让该草稿进入正式流式生命周期。
				dispatchConversationFeed({ type: "turn.pending", startedAt: Date.now() });
				await openSession(targetCwd, undefined, executionMode, {
					interactionId,
					...(newSessionDraftKey ? { newSessionDraftKey } : {}),
					...(agentProfileId ? { agentProfileId } : {}),
					...(withoutSwarm ? { withoutSwarm } : {}),
					...(prepareWorktree ? { prepareWorktree: (onProgress) => prepareWorktree(targetCwd, onProgress) } : {}),
					navigateBeforeCreate: true,
					preserveMessagesBeforeCreate: true,
					onCreateError: () => {
						getDefaultStore().set(pendingSessionSendAtom, null);
						restoreStagedNewSessionSend(stagedInput);
					},
					onPromptReady: async () => {
						await sendMessage(undefined, { interactionId, stagedInput }).catch((error: unknown) => {
							console.error("[useNewSessionSend] prompt-ready send failed", error);
						});
					},
				});
			} finally {
				sendingRef.current = false;
			}
		},
		[
			agentProfileId,
			cwd,
			executionMode,
			newSessionDraftKey,
			prepareCwd,
			prepareWorktree,
			openSession,
			sendMessage,
			withoutSwarm,
		],
	);

	const startGoal = useCallback<StartNewSessionGoal>(
		async (objective) => {
			if (sendingRef.current) return null;
			sendingRef.current = true;
			const modelKey = getDefaultStore().get(selectedModelAtom);
			const interactionId = perfSendBegin("new-session-goal");
			perfSendMark("new-session-goal-submit", interactionId);
			try {
				const targetCwd = prepareCwd ? await prepareCwd() : cwd;
				if (!targetCwd) return null;
				let startPromise: ReturnType<StartNewSessionGoal> | undefined;
				await openSession(targetCwd, undefined, executionMode, {
					interactionId,
					...(newSessionDraftKey ? { newSessionDraftKey } : {}),
					...(modelKey ? { initialGoalModelKey: modelKey } : {}),
					...(agentProfileId ? { agentProfileId } : {}),
					...(withoutSwarm ? { withoutSwarm } : {}),
					...(prepareWorktree ? { prepareWorktree: (onProgress) => prepareWorktree(targetCwd, onProgress) } : {}),
					navigateBeforeCreate: true,
					onPromptReady: (sessionId) => {
						startPromise = (async () => {
							if (modelKey) await window.astravia.session.updateSettings(sessionId, { modelKey });
							const state = await window.astravia.session.startGoal(sessionId, objective);
							return { sessionId, state };
						})();
						return startPromise;
					},
				});
				return startPromise ? await startPromise : null;
			} finally {
				sendingRef.current = false;
			}
		},
		[agentProfileId, cwd, executionMode, newSessionDraftKey, openSession, prepareCwd, prepareWorktree, withoutSwarm],
	);

	return { send, startGoal };
}
