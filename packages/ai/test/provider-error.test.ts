import { describe, expect, it } from "vitest";
import { AIError, getAIErrorDetails } from "../src/protocol/index.js";
import { normalizeProviderError, requireProviderCredential } from "../src/provider-kit/index.js";
import { normalizeAssistantMessageError } from "../src/runtime/index.js";
import type { Model } from "../src/types.js";

const model: Model<"openai-completions"> = {
	id: "test-model",
	name: "Test Model",
	api: "openai-completions",
	provider: "test-provider",
	baseUrl: "https://provider.test/v1",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 1_000,
	maxTokens: 100,
};

describe("normalizeProviderError", () => {
	it("restores a structured terminal assistant failure without text classification", () => {
		const details = getAIErrorDetails(
			new AIError("AI_BILLING_REQUIRED", "quota exhausted", {
				retryable: false,
				statusCode: 402,
				provider: "test-provider",
				modelId: "test-model",
				providerCode: "insufficient_quota",
			}),
		);
		const restored = normalizeAssistantMessageError(
			{
				role: "assistant",
				content: [],
				api: model.api,
				provider: model.provider,
				model: model.id,
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason: "error",
				errorMessage: "503 temporary text that must not override the contract",
				failure: details,
				timestamp: 1,
			},
			model,
		);

		expect(restored).toMatchObject({
			code: "AI_BILLING_REQUIRED",
			message: "quota exhausted",
			retryable: false,
			statusCode: 402,
			providerCode: "insufficient_quota",
		});
	});

	it("classifies missing credentials as non-retryable authentication failures", () => {
		expect(() => requireProviderCredential(model, undefined)).toThrowError(
			expect.objectContaining({
				code: "AI_AUTHENTICATION_FAILED",
				retryable: false,
				provider: "test-provider",
				modelId: "test-model",
				phase: "resolve",
			}),
		);
	});
	it.each([
		[401, "AI_AUTHENTICATION_FAILED", false],
		[403, "AI_PERMISSION_DENIED", false],
		[404, "AI_INVALID_REQUEST", false],
		[429, "AI_RATE_LIMITED", true],
		[503, "AI_TRANSPORT_FAILED", true],
	] as const)("maps HTTP %i to %s", (status, code, retryable) => {
		const source = Object.assign(new Error("provider failed"), { status });
		const result = normalizeProviderError(source, model);

		expect(result).toMatchObject({
			code,
			retryable,
			statusCode: status,
			provider: "test-provider",
			modelId: "test-model",
		});
		expect(result.cause).toBe(source);
	});

	it("recognizes context overflow before generic invalid requests", () => {
		const source = Object.assign(new Error("context_length_exceeded"), { status: 400 });

		expect(normalizeProviderError(source, model)).toMatchObject({
			code: "AI_CONTEXT_OVERFLOW",
			statusCode: 400,
		});
	});

	it("preserves an existing structured AI error", () => {
		const source = new AIError("AI_STREAM_PROTOCOL_FAILED", "malformed event");

		expect(normalizeProviderError(source, model)).toBe(source);
	});

	it("maps statusless failures to non-retryable transport errors", () => {
		expect(normalizeProviderError(new Error("socket closed"), model)).toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			retryable: false,
			message: "socket closed",
		});
	});

	it("preserves a statusless SDK retryable HTTP failure for recovery", () => {
		expect(normalizeProviderError(new Error("Retryable HTTP Error: Internal Server Error"), model)).toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			retryable: true,
			message: "Retryable HTTP Error: Internal Server Error",
		});
	});

	it("extracts Google provider diagnostics from a JSON error message", () => {
		const payload = {
			error: {
				code: 503,
				message: "No capacity available for model gpt-oss-120b-medium",
				status: "UNAVAILABLE",
				details: [{ reason: "MODEL_CAPACITY_EXHAUSTED" }],
			},
		};
		const source = Object.assign(new Error(JSON.stringify(payload)), { name: "ApiError", status: 503 });

		expect(normalizeProviderError(source, model)).toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			message: "No capacity available for model gpt-oss-120b-medium",
			statusCode: 503,
			providerCode: "MODEL_CAPACITY_EXHAUSTED",
			responseBodyPreview: JSON.stringify(payload),
			retryable: true,
		});
	});

	it("extracts Anthropic-style nested SDK error diagnostics", () => {
		const source = Object.assign(new Error("503 upstream request failed"), {
			status: 503,
			error: {
				error: {
					message: "Provider is overloaded",
					type: "overloaded_error",
				},
			},
		});

		expect(normalizeProviderError(source, model)).toMatchObject({
			message: "Provider is overloaded",
			statusCode: 503,
			providerCode: "overloaded_error",
			responseBodyPreview: '{"error":{"message":"Provider is overloaded","type":"overloaded_error"}}',
			retryable: true,
		});
	});

	it.each([
		[Object.assign(new Error("connection failed"), { name: "APIConnectionError" })],
		[new TypeError("fetch failed")],
		[
			Object.assign(new Error("request failed"), {
				cause: Object.assign(new Error("reset"), { code: "ECONNRESET" }),
			}),
		],
	])("marks known statusless network failures as retryable", (source) => {
		expect(normalizeProviderError(source, model)).toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			retryable: true,
		});
	});

	// Electron's net.fetch (the desktop main-process fetch) rejects and errors response bodies with a
	// plain Error whose message is the Chromium net error name; there is no `code` to match.
	it.each([
		"net::ERR_CONNECTION_CLOSED",
		"net::ERR_CONNECTION_RESET",
		"net::ERR_CONNECTION_REFUSED",
		"net::ERR_EMPTY_RESPONSE",
		"net::ERR_INCOMPLETE_CHUNKED_ENCODING",
		"net::ERR_HTTP2_PING_FAILED",
		"net::ERR_HTTP2_PROTOCOL_ERROR",
		"net::ERR_NETWORK_CHANGED",
		"net::ERR_TIMED_OUT",
	])("marks the Chromium transport failure %s as retryable", (message) => {
		expect(normalizeProviderError(new Error(message), model)).toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			message,
			retryable: true,
		});
	});

	it.each(["net::ERR_CERT_AUTHORITY_INVALID", "net::ERR_ABORTED", "net::ERR_UNSAFE_PORT"])(
		"keeps the Chromium failure %s non-retryable",
		(message) => {
			expect(normalizeProviderError(new Error(message), model)).toMatchObject({ retryable: false });
		},
	);

	it("marks an undici socket closed mid-body as retryable", () => {
		const source = Object.assign(new TypeError("terminated"), {
			cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
		});

		expect(normalizeProviderError(source, model)).toMatchObject({ code: "AI_TRANSPORT_FAILED", retryable: true });
	});

	it.each([
		"Upstream HTTP/2 stream failed",
		"Concurrency limit exceeded for user, please retry later",
		"upstream connect error or disconnect/reset before headers. reset reason: connection termination",
		"The server is temporarily unavailable",
	])("marks the statusless transient failure %j as retryable", (message) => {
		expect(normalizeProviderError(new Error(message), model)).toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			retryable: true,
		});
	});

	it.each(["Invalid tool schema", "Unsupported parameter: reasoning.effort"])(
		"keeps the statusless failure %j non-retryable",
		(message) => {
			expect(normalizeProviderError(new Error(message), model)).toMatchObject({ retryable: false });
		},
	);

	it("does not retry quota exhaustion reported as HTTP 429", () => {
		const source = Object.assign(new Error("insufficient_quota: account has no remaining credits"), { status: 429 });

		expect(normalizeProviderError(source, model)).toMatchObject({
			code: "AI_BILLING_REQUIRED",
			retryable: false,
			statusCode: 429,
		});
	});

	it.each([
		[401, "余额不足。请前往计费页面充值"],
		[402, "payment required"],
		[429, "quota exhausted"],
	] as const)("prioritizes explicit billing signals over HTTP %i", (status, message) => {
		const source = Object.assign(new Error(message), { status });

		expect(normalizeProviderError(source, model)).toMatchObject({
			code: "AI_BILLING_REQUIRED",
			retryable: false,
			statusCode: status,
		});
	});

	it("preserves Vercel-style safe response diagnostics", () => {
		const source = Object.assign(new Error("gateway overloaded"), {
			statusCode: 503,
			code: "overloaded_error",
			url: "https://provider.test/v1/chat?api_key=should-not-leak",
			responseHeaders: {
				"x-request-id": "req-123",
				"retry-after": "2",
				authorization: "should-not-leak",
			},
			responseBody: JSON.stringify({ error: { type: "overloaded_error" } }),
		});

		const result = normalizeProviderError(source, model);

		expect(result).toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			statusCode: 503,
			providerCode: "overloaded_error",
			requestId: "req-123",
			retryAfterMs: 2_000,
			url: "https://provider.test/v1/chat",
			responseHeaders: { "x-request-id": "req-123", "retry-after": "2" },
			responseBodyPreview: '{"error":{"type":"overloaded_error"}}',
		});
		expect(result.responseHeaders).not.toHaveProperty("authorization");
	});

	it("reads nested SDK response status and request id", () => {
		const source = {
			message: "upstream rejected request",
			response: { status: 429, headers: { "x-request-id": "req-nested", "retry-after": "1" } },
		};

		expect(normalizeProviderError(source, model)).toMatchObject({
			code: "AI_RATE_LIMITED",
			statusCode: 429,
			responseHeaders: { "x-request-id": "req-nested", "retry-after": "1" },
			retryAfterMs: 1_000,
		});
	});
});
