import { describe, expect, it } from "vitest";
import { MediaArtifactStore } from "./media-artifact-store.js";
import type { MediaProviderCallContext } from "./media-provider-registry.js";
import { classifyMediaHttpFailure } from "./media-service-support.js";
import { createOpenAiCompatibleImageProvider } from "./openai-compatible-image-provider.js";
import { createCustomVideoProvider } from "./video-protocols.js";
import { VIDEO_SERVICE_TEMPLATES } from "./video-service-templates.js";

const signal = new AbortController().signal;
const context: MediaProviderCallContext = { ownerId: "test-owner", signal };

function jsonResponse(body: unknown, status: number): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

const OVERDUE_BODY = {
	error: {
		message:
			"The request failed because your account has an overdue balance. Request id: 0217977550412512ea45376b696365ea6d0529cc2566cf75af408",
	},
};

describe("media HTTP failure classification", () => {
	it("classifies 402 and billing-flavoured 403 as quota-exhausted and keeps real auth failures unauthenticated", () => {
		expect(classifyMediaHttpFailure(402, "HTTP 402: Payment required")).toEqual({
			code: "quota-exhausted",
			message: "HTTP 402: Payment required",
			retryable: false,
		});
		expect(classifyMediaHttpFailure(403, "HTTP 403: overdue balance")).toMatchObject({
			code: "quota-exhausted",
			retryable: false,
		});
		expect(classifyMediaHttpFailure(403, "HTTP 403: insufficient balance")).toMatchObject({
			code: "quota-exhausted",
			retryable: false,
		});
		expect(classifyMediaHttpFailure(403, "HTTP 403: Invalid API key")).toEqual({
			code: "unauthenticated",
			message: "HTTP 403: Invalid API key",
			retryable: false,
		});
		expect(classifyMediaHttpFailure(401, "HTTP 401: Unauthorized")).toMatchObject({
			code: "unauthenticated",
			retryable: false,
		});
		expect(classifyMediaHttpFailure(500, "HTTP 500: boom")).toBeUndefined();
	});

	it("maps image provider billing 403/402 failures to quota-exhausted and preserves the upstream message", async () => {
		const artifacts = new MediaArtifactStore();
		const config = {
			id: "svc",
			name: "Svc",
			baseUrl: "https://api.example.com/v1",
			models: [{ id: "img-1", supportsTextToImage: true, supportsImageToImage: false }],
		};
		const input = {
			operation: "generate" as const,
			kind: "image" as const,
			mode: "text-to-image" as const,
			prompt: "draw a fox",
			inputs: [],
		};
		try {
			const overdue = createOpenAiCompatibleImageProvider(
				artifacts,
				config,
				() => "sk-test-image",
				async () => jsonResponse(OVERDUE_BODY, 403),
			);
			const overdueJob = await overdue.submit(input, context);
			expect(overdueJob.status).toBe("failed");
			expect(overdueJob.error).toMatchObject({ code: "quota-exhausted", retryable: false });
			expect(overdueJob.error?.message).toContain("overdue balance");

			const paymentRequired = createOpenAiCompatibleImageProvider(
				artifacts,
				config,
				() => "sk-test-image",
				async () => jsonResponse({ error: { message: "Payment required" } }, 402),
			);
			const paymentJob = await paymentRequired.submit(input, context);
			expect(paymentJob.error).toMatchObject({ code: "quota-exhausted", retryable: false });

			const auth = createOpenAiCompatibleImageProvider(
				artifacts,
				config,
				() => "sk-test-image",
				async () => jsonResponse({ error: { message: "Invalid API key" } }, 403),
			);
			const authJob = await auth.submit(input, context);
			expect(authJob.error).toMatchObject({ code: "unauthenticated", retryable: false });
		} finally {
			artifacts.dispose();
		}
	});

	it("maps video provider billing 403 failures to quota-exhausted and keeps invalid-key 403 unauthenticated", async () => {
		const artifacts = new MediaArtifactStore();
		const model = VIDEO_SERVICE_TEMPLATES[0]!.models[0]!;
		const service = {
			id: "video-svc",
			name: "Video Svc",
			baseUrl: "https://video.example.com/",
			models: [model],
		};
		const input = {
			operation: "generate" as const,
			kind: "video" as const,
			modelId: model.modelId,
			mode: model.modes[0]!,
			prompt: "a shot",
			inputs: [],
		};
		try {
			const overdue = createCustomVideoProvider(
				artifacts,
				service,
				() => "sk-test-video",
				async () => jsonResponse(OVERDUE_BODY, 403),
			);
			const overdueJob = await overdue.submit(input as never, context);
			expect(overdueJob.status).toBe("failed");
			expect(overdueJob.error).toMatchObject({ code: "quota-exhausted", retryable: false });

			const auth = createCustomVideoProvider(
				artifacts,
				service,
				() => "sk-test-video",
				async () => jsonResponse({ error: { message: "Invalid API key" } }, 403),
			);
			const authJob = await auth.submit(input as never, context);
			expect(authJob.error).toMatchObject({ code: "unauthenticated", retryable: false });
		} finally {
			artifacts.dispose();
		}
	});
});
