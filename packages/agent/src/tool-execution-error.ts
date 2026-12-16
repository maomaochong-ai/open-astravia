export interface AgentToolExecutionErrorDetails {
	readonly code: string;
	readonly retryable: boolean;
	readonly metadata?: Readonly<Record<string, unknown>>;
}

/**
 * 工具尚未动手就被用户的新要求取代。它不是工具故障：Engine 把它映射成与「同批剩余工具被跳过」
 * 相同的结果，中间的包装层必须原样透传，不得改写成普通错误。
 */
export class ToolCallSupersededError extends Error {
	constructor() {
		super("Skipped due to queued user message.");
		this.name = "ToolCallSupersededError";
	}
}

export class AgentToolExecutionError extends Error {
	readonly details: AgentToolExecutionErrorDetails;

	constructor(message: string, details: AgentToolExecutionErrorDetails, options?: ErrorOptions) {
		super(message, options);
		this.name = "AgentToolExecutionError";
		this.details = Object.freeze({
			...details,
			metadata: details.metadata ? Object.freeze({ ...details.metadata }) : undefined,
		});
	}
}
