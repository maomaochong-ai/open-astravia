import type { AIErrorDetails } from "./errors.js";
import type { StopReason } from "./finish-reason.js";
import type { Api, Provider } from "./identity.js";
import type { AssistantMessage } from "./message.js";

export interface AssistantMessageIdentity {
	readonly api: Api;
	readonly provider: Provider;
	readonly model: string;
}

export interface AssistantMessageFactoryOptions {
	readonly stopReason?: StopReason;
	readonly errorMessage?: string;
	readonly failure?: AIErrorDetails;
	readonly timestamp?: number;
}

/** Creates the shared zero-value assistant envelope used before provider output arrives. */
export function createAssistantMessage(
	identity: AssistantMessageIdentity,
	options: AssistantMessageFactoryOptions = {},
): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: identity.api,
		provider: identity.provider,
		model: identity.model,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: options.stopReason ?? "stop",
		...(options.errorMessage === undefined ? {} : { errorMessage: options.errorMessage }),
		...(options.failure === undefined ? {} : { failure: options.failure }),
		timestamp: options.timestamp ?? Date.now(),
	};
}

/**
 * Copies a provider's live partial message down to protocol fields.
 *
 * Adapters hang streaming scratch state (`partialArgs`, `partialJson`, `index`) on content
 * blocks and only remove it when a block ends normally. A stream that breaks or is aborted
 * mid-block would otherwise carry that state into the terminal message, which hosts persist
 * against a closed schema.
 */
export function toProtocolAssistantMessage(message: AssistantMessage): AssistantMessage {
	return { ...message, content: message.content.map(protocolContentBlock) };
}

function protocolContentBlock(block: AssistantMessage["content"][number]): AssistantMessage["content"][number] {
	switch (block.type) {
		case "text":
			return {
				type: "text",
				text: block.text,
				...(block.textSignature === undefined ? {} : { textSignature: block.textSignature }),
			};
		case "thinking":
			return {
				type: "thinking",
				thinking: block.thinking,
				...(block.thinkingSignature === undefined ? {} : { thinkingSignature: block.thinkingSignature }),
			};
		case "toolCall":
			return {
				type: "toolCall",
				id: block.id,
				name: block.name,
				// Partial JSON can parse to a bare string or array before the object opens.
				arguments: isPlainObject(block.arguments) ? block.arguments : {},
				...(block.thoughtSignature === undefined ? {} : { thoughtSignature: block.thoughtSignature }),
			};
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
