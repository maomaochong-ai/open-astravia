import {
	CODING_AGENT_BACKGROUND_TASK_NOTIFICATION,
	type CodingAgentBackgroundTaskNotification,
	readCodingAgentBackgroundTaskNotification,
} from "@astravia/coding-agent/session-extensions";

/**
 * Why the agent resumed without a user message, read from the context shown to the
 * user that started its Turn. `context` is any other such record.
 */
export type ConversationWakeReason =
	| ({ readonly kind: "background-task" } & CodingAgentBackgroundTaskNotification)
	| { readonly kind: "context" };

export function readConversationWakeReason(contextType: string, text: string): ConversationWakeReason {
	if (contextType === CODING_AGENT_BACKGROUND_TASK_NOTIFICATION) {
		const task = readCodingAgentBackgroundTaskNotification(text);
		if (task) return { kind: "background-task", ...task };
	}
	return { kind: "context" };
}
