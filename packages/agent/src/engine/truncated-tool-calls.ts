import type { AssistantMessage, ToolCall } from "@astravia/ai";

export const TRUNCATED_TOOL_CALL_ERROR_CODE = "AGENT_TOOL_INPUT_INCOMPLETE";
export const OUTPUT_LIMIT_EXHAUSTED_ERROR_CODE = "AGENT_OUTPUT_LIMIT_EXHAUSTED";
/** 连续截断时允许的续跑次数；第 3 次连续截断即失败（与 opencode 一致）。 */
export const MAX_TRUNCATED_TOOL_CALL_CONTINUATIONS = 2;

/** `length` 停止时，仍在生成中的只能是最后一个内容块；只有它是 toolCall 时才判为未完成。 */
export function findTruncatedToolCall(message: AssistantMessage): ToolCall | undefined {
	if (message.stopReason !== "length") return undefined;
	const last = message.content.at(-1);
	return last?.type === "toolCall" ? last : undefined;
}

export function truncatedToolCallMessage(call: ToolCall): string {
	return (
		`The ${call.name} tool call was not executed because the output token limit (stop reason: length) ` +
		"was reached before its arguments were complete. Do not apologize, recap, or repeat earlier content. " +
		"Break large payloads into smaller pieces (for example, write a large file with several smaller write/edit calls) " +
		"and reissue the call with complete arguments."
	);
}

export class AgentOutputLimitExhaustedError extends Error {
	readonly code = OUTPUT_LIMIT_EXHAUSTED_ERROR_CODE;
	constructor(readonly continuations: number) {
		super(`Tool call arguments remained truncated by the output token limit after ${continuations} continuations`);
		this.name = "AgentOutputLimitExhaustedError";
	}
}
