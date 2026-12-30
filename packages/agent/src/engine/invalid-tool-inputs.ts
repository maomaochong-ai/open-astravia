import type { ToolResultMessage } from "@astravia/ai";

export const INVALID_TOOL_INPUT_ERROR_CODE = "AGENT_TOOL_INPUT_INVALID";
export const INVALID_TOOL_INPUT_EXHAUSTED_ERROR_CODE = "AGENT_TOOL_INPUT_INVALID_EXHAUSTED";
/** 模型通常看到校验错误后一两次就能改对；连续第 5 次仍不合格即失败，不再无限重试。 */
export const MAX_INVALID_TOOL_INPUT_CONTINUATIONS = 4;

/** 这一批调用全部因参数不合格被拒绝，即本次模型调用没有任何进展。 */
export function isInvalidToolInputBatch(results: readonly ToolResultMessage[]): boolean {
	return results.length > 0 && results.every(({ details }) => hasInvalidInputCode(details));
}

function hasInvalidInputCode(details: unknown): boolean {
	return (
		typeof details === "object" &&
		details !== null &&
		"code" in details &&
		details.code === INVALID_TOOL_INPUT_ERROR_CODE
	);
}

export class AgentInvalidToolInputExhaustedError extends Error {
	readonly code = INVALID_TOOL_INPUT_EXHAUSTED_ERROR_CODE;
	constructor(toolName: string, attempts: number) {
		super(
			`Stopped: the model called ${toolName} with invalid arguments ${attempts} times in a row. ` +
				"Send a message to continue, or switch to another model.",
		);
		this.name = "AgentInvalidToolInputExhaustedError";
	}
}
