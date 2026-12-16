import { type AIErrorOptions, AIStreamProtocolError } from "../protocol/index.js";

export class EmptyProviderStreamError extends AIStreamProtocolError {
	constructor(cause?: unknown) {
		super("Stream ended without provider events", {
			cause,
			retryable: true,
			metadata: { reason: "empty_provider_stream" },
		});
		this.name = "EmptyProviderStreamError";
	}
}

/**
 * The provider started answering but the stream closed before its terminal event. That is a
 * connection cut short (a relay or proxy closing it cleanly), not a malformed reply, so it is
 * retryable like any other dropped connection.
 */
export class TruncatedProviderStreamError extends AIStreamProtocolError {
	constructor(message: string, options: Pick<AIErrorOptions, "provider" | "modelId"> = {}) {
		super(message, {
			...options,
			retryable: true,
			metadata: { reason: "truncated_provider_stream" },
		});
		this.name = "TruncatedProviderStreamError";
	}
}

export function isSdkEmptyStreamError(error: unknown): boolean {
	return error instanceof Error && /without sending any chunks/i.test(error.message);
}
