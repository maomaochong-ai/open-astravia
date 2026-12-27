import type { ConversationWakeReason } from "@shared/conversation";
import type { ChatAgentMessageViewModel } from "@shared/store/chat-atoms";
import { AssistantMessage as AssistantMessagePrimitive } from "@astravia-org/theme-ui/chat/AssistantMessageView";
import { Message } from "@astravia-org/theme-ui/chat/MessageView";
import { MessageLayout } from "@astravia-org/theme-ui/chat/MessageLayoutView";
import { cn } from "@astravia-org/ui/utils";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { formatTurnDuration } from "../components/message-list/turnDuration";

interface WakeDescription {
	readonly icon: string;
	readonly warning: boolean;
	readonly label: string;
	readonly command?: string;
	readonly detail?: string;
}

/** Why the agent woke up, in the user's words. */
export function describeWake(reasons: readonly ConversationWakeReason[], t: TFunction<"chat">): WakeDescription {
	const tasks = reasons.filter((reason) => reason.kind === "background-task");
	if (tasks.length > 1) {
		return {
			icon: "icon-[solar--bell-bing-linear]",
			warning: tasks.some((task) => task.outcome === "failed" || task.outcome === "killed"),
			label: t("messageList.wake.tasksEnded", { count: tasks.length }),
		};
	}
	const task = tasks[0];
	if (!task) return { icon: "icon-[solar--alarm-linear]", warning: false, label: t("messageList.wake.generic") };
	const detail =
		task.exitCode !== undefined && task.exitCode !== 0
			? t("messageList.wake.exitCode", { code: task.exitCode })
			: undefined;
	const command = task.command;
	switch (task.outcome) {
		case "completed":
			return { icon: "icon-[solar--bell-bing-linear]", warning: false, label: t("messageList.wake.taskCompleted"), command, ...(detail ? { detail } : {}) };
		case "failed":
			return { icon: "icon-[solar--danger-triangle-linear]", warning: true, label: t("messageList.wake.taskFailed"), command, ...(detail ? { detail } : {}) };
		case "stopped":
			return { icon: "icon-[solar--stop-circle-linear]", warning: false, label: t("messageList.wake.taskStopped"), command };
		case "killed":
			return { icon: "icon-[solar--danger-triangle-linear]", warning: true, label: t("messageList.wake.taskKilled"), command };
	}
}

/**
 * Header of a message that continues a reply: what woke the agent and how long it had
 * been idle.
 */
export function AgentMessageWakeHeader({
	message,
	previousEndedAt,
	durationAvailable,
	status,
}: {
	readonly message: ChatAgentMessageViewModel;
	readonly previousEndedAt: number | undefined;
	readonly durationAvailable: boolean;
	/** Running status of the message; absent once it has finished. */
	readonly status: string | undefined;
}) {
	const { t } = useTranslation("chat");
	const wake = describeWake(message.wakeReasons ?? [], t);
	const startedAt = message.startedAt ?? message.timestamp;
	const idleSeconds =
		previousEndedAt !== undefined && startedAt !== undefined ? (startedAt - previousEndedAt) / 1000 : undefined;
	return (
		<MessageLayout.Header className="min-w-0" data-wake-header="">
			<span
				className={cn(
					wake.icon,
					"size-3.5 shrink-0",
					wake.warning ? "text-amber-500/90" : "text-muted-foreground/70",
				)}
				aria-hidden="true"
			/>
			<Message.Meta className="shrink-0 whitespace-nowrap">{wake.label}</Message.Meta>
			{wake.command ? (
				<code className="min-w-0 truncate font-mono text-[11px] text-muted-foreground/80" title={wake.command}>
					{wake.command}
				</code>
			) : null}
			{wake.detail ? <WakeMeta>{wake.detail}</WakeMeta> : null}
			{idleSeconds !== undefined && idleSeconds >= 1 ? (
				<WakeMeta>{t("messageList.wake.after", { duration: formatTurnDuration(idleSeconds, t) })}</WakeMeta>
			) : null}
			{durationAvailable ? <WakeMeta>{formatTurnDuration(message.durationSeconds ?? 0, t)}</WakeMeta> : null}
			{status ? (
				<Message.Status className="flex shrink-0 whitespace-nowrap" data-wake-status="">
					<AssistantMessagePrimitive.StreamingStatus label={status} />
				</Message.Status>
			) : null}
		</MessageLayout.Header>
	);
}

function WakeMeta({ children }: { readonly children: string }) {
	return (
		<>
			<span className="shrink-0 text-[11px] text-muted-foreground/20">·</span>
			<Message.Meta className="shrink-0 whitespace-nowrap">{children}</Message.Meta>
		</>
	);
}
