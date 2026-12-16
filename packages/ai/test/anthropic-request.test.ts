import { describe, expect, it } from "vitest";
import { buildAnthropicParams } from "../src/providers/anthropic/request.js";
import type { Context, Model } from "../src/types.js";

const context: Context = {
	systemPrompt: "System prompt",
	messages: [{ role: "user", content: "Hello", timestamp: 1 }],
};

const model: Model<"anthropic-messages"> = {
	id: "claude-sonnet-4-6",
	name: "Claude Sonnet 4.6",
	api: "anthropic-messages",
	provider: "anthropic",
	baseUrl: "https://api.anthropic.com",
	reasoning: true,
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 64_000,
};

describe("Anthropic request parameters", () => {
	it("uses the configured model output limit instead of dividing it", () => {
		const params = buildAnthropicParams(model, context, false);

		expect(params.max_tokens).toBe(64_000);
	});

	it("uses a conservative protocol fallback for an unknown model", () => {
		const params = buildAnthropicParams({ ...model, id: "future-model", maxTokens: undefined }, context, false);

		expect(params.max_tokens).toBe(4_096);
	});

	it("applies long cache retention only to the official endpoint", () => {
		const official = buildAnthropicParams(model, context, false, { cacheRetention: "long" });
		const proxied = buildAnthropicParams({ ...model, baseUrl: "https://proxy.example.com/v1" }, context, false, {
			cacheRetention: "long",
		});
		const officialSystem = official.system?.[0];
		const proxiedSystem = proxied.system?.[0];

		expect(typeof officialSystem === "string" ? undefined : officialSystem?.cache_control).toEqual({
			type: "ephemeral",
			ttl: "1h",
		});
		expect(typeof proxiedSystem === "string" ? undefined : proxiedSystem?.cache_control).toEqual({
			type: "ephemeral",
		});
	});

	it("omits cache control when retention is disabled", () => {
		const params = buildAnthropicParams(model, context, false, { cacheRetention: "none" });
		const system = params.system?.[0];

		expect(typeof system === "string" ? undefined : system?.cache_control).toBeUndefined();
		expect(params.messages[0]?.content).toBe("Hello");
	});

	it("uses adaptive thinking and effort for supported models", () => {
		const params = buildAnthropicParams(model, context, false, {
			thinkingEnabled: true,
			effort: "medium",
		});

		expect(params.thinking).toEqual({ type: "adaptive" });
		expect(params.output_config).toEqual({ effort: "medium" });
	});

	it("uses adaptive thinking for Claude models newer than 4.6", () => {
		const params = buildAnthropicParams({ ...model, id: "claude-fable-5-1" }, context, false, {
			thinkingEnabled: true,
			effort: "high",
		});

		expect(params.thinking).toEqual({ type: "adaptive" });
		expect(params.output_config).toEqual({ effort: "high" });
	});

	it("uses adaptive thinking for a proxied Claude 4.6+ model not marked as reasoning", () => {
		const params = buildAnthropicParams(
			{ ...model, id: "claude-opus-5-5", reasoning: false, baseUrl: "https://proxy.example.com/v1" },
			context,
			false,
			{ thinkingEnabled: true, effort: "high" },
		);

		expect(params.thinking).toEqual({ type: "adaptive" });
		expect(params.output_config).toEqual({ effort: "high" });
	});

	it("keeps a token budget for a proxied older model not marked as reasoning", () => {
		const params = buildAnthropicParams(
			{ ...model, id: "claude-sonnet-4-5", reasoning: false, baseUrl: "https://proxy.example.com/v1" },
			context,
			false,
			{ thinkingEnabled: true, thinkingBudgetTokens: 2048 },
		);

		expect(params.thinking).toEqual({ type: "enabled", budget_tokens: 2048 });
	});

	it("uses a token budget for older reasoning models", () => {
		const params = buildAnthropicParams({ ...model, id: "claude-sonnet-4-5" }, context, false, {
			thinkingEnabled: true,
			thinkingBudgetTokens: 2048,
		});

		expect(params.thinking).toEqual({ type: "enabled", budget_tokens: 2048 });
		expect(params.output_config).toBeUndefined();
	});
});

describe("Anthropic system prompt cache breakpoint", () => {
	const splitContext: Context = {
		systemPrompt: "STABLE PREFIX\n\nVOLATILE TAIL",
		systemPromptStableLength: "STABLE PREFIX".length,
		messages: [{ role: "user", content: "Hello", timestamp: 1 }],
	};

	function systemBlocks(params: ReturnType<typeof buildAnthropicParams>) {
		const system = params.system;
		if (!Array.isArray(system)) return [];
		return system.map((block) => ({ text: block.text, cacheControl: block.cache_control }));
	}

	it("keeps a single cached system block when no stable length is declared", () => {
		const params = buildAnthropicParams(model, context, false);

		expect(systemBlocks(params)).toEqual([{ text: "System prompt", cacheControl: { type: "ephemeral" } }]);
	});

	it("splits into a cached prefix and an uncached tail that reconstruct the prompt exactly", () => {
		const params = buildAnthropicParams(model, splitContext, false);
		const blocks = systemBlocks(params);

		expect(blocks).toEqual([
			{ text: "STABLE PREFIX", cacheControl: { type: "ephemeral" } },
			{ text: "\n\nVOLATILE TAIL", cacheControl: undefined },
		]);
		expect(blocks.map(({ text }) => text).join("")).toBe(splitContext.systemPrompt);
	});

	it("does not split when caching is disabled — an extra block would buy nothing", () => {
		const params = buildAnthropicParams(model, splitContext, false, { cacheRetention: "none" });

		expect(systemBlocks(params)).toEqual([{ text: "STABLE PREFIX\n\nVOLATILE TAIL", cacheControl: undefined }]);
	});

	it("keeps zero-length stable prompts uncached and caches a full-length stable prompt", () => {
		const uncached = buildAnthropicParams(model, { ...splitContext, systemPromptStableLength: 0 }, false);
		const fullyCached = buildAnthropicParams(
			model,
			{ ...splitContext, systemPromptStableLength: splitContext.systemPrompt?.length },
			false,
		);

		expect(systemBlocks(uncached)).toEqual([{ text: "STABLE PREFIX\n\nVOLATILE TAIL", cacheControl: undefined }]);
		expect(systemBlocks(fullyCached)).toEqual([
			{ text: "STABLE PREFIX\n\nVOLATILE TAIL", cacheControl: { type: "ephemeral" } },
		]);
	});

	it("splits after the Claude Code preamble on the OAuth path", () => {
		const params = buildAnthropicParams(model, splitContext, true);

		expect(systemBlocks(params)).toEqual([
			{
				text: "You are Claude Code, Anthropic's official CLI for Claude.",
				cacheControl: { type: "ephemeral" },
			},
			{ text: "STABLE PREFIX", cacheControl: { type: "ephemeral" } },
			{ text: "\n\nVOLATILE TAIL", cacheControl: undefined },
		]);
	});

	it("emits only the preamble on the OAuth path when there is no system prompt", () => {
		const params = buildAnthropicParams(model, { messages: [] }, true);

		expect(systemBlocks(params)).toHaveLength(1);
	});

	it("omits the system field entirely when there is no system prompt", () => {
		const params = buildAnthropicParams(model, { messages: [] }, false);

		expect(params.system).toBeUndefined();
	});

	describe("session routing metadata", () => {
		// The pattern pooled relays (sub2api, claude-relay-service) use to pin a session to one account.
		const RELAY_SESSION_USER_ID = /^user_[a-f0-9]{64}_account_[a-f0-9-]*_session_([a-f0-9-]{36})$/;
		const relayProxy = { ...model, baseUrl: "https://relay.example.com" };
		const turn = (text: string, timestamp: number): Context => ({
			...context,
			messages: [...context.messages, { role: "user", content: text, timestamp }],
		});

		it("keeps one relay session across turns of the same conversation", () => {
			const first = buildAnthropicParams(relayProxy, turn("Fix the build", 2), false, { sessionId: "session-a" });
			const second = buildAnthropicParams(relayProxy, turn("Now add a test", 3), false, { sessionId: "session-a" });

			expect(first.metadata?.user_id).toMatch(RELAY_SESSION_USER_ID);
			expect(second.metadata?.user_id).toBe(first.metadata?.user_id);
		});

		it("gives different conversations different relay sessions", () => {
			const a = buildAnthropicParams(relayProxy, context, false, { sessionId: "session-a" });
			const b = buildAnthropicParams(relayProxy, context, false, { sessionId: "session-b" });

			const sessionOf = (userId: string | null | undefined) => userId?.match(RELAY_SESSION_USER_ID)?.[1];
			expect(sessionOf(a.metadata?.user_id)).toBeDefined();
			expect(sessionOf(a.metadata?.user_id)).not.toBe(sessionOf(b.metadata?.user_id));
		});

		it("leaves the cached prompt prefix byte-identical", () => {
			const options = { cacheRetention: "short" as const, thinkingEnabled: true, effort: "high" as const };
			const without = buildAnthropicParams(relayProxy, context, false, options);
			const { metadata, ...withSession } = buildAnthropicParams(relayProxy, context, false, {
				...options,
				sessionId: "session-a",
			});

			expect(metadata?.user_id).toMatch(RELAY_SESSION_USER_ID);
			expect(JSON.stringify(withSession)).toBe(JSON.stringify(without));
		});

		it("keeps a caller-supplied user_id", () => {
			const params = buildAnthropicParams(relayProxy, context, false, {
				sessionId: "session-a",
				metadata: { user_id: "caller-id" },
			});

			expect(params.metadata).toEqual({ user_id: "caller-id" });
		});

		it("sends no metadata without a session or to GitHub Copilot", () => {
			const noSession = buildAnthropicParams(relayProxy, context, false, { sessionId: "  " });
			const copilot = buildAnthropicParams({ ...model, provider: "github-copilot" }, context, false, {
				sessionId: "session-a",
			});

			expect(noSession.metadata).toBeUndefined();
			expect(copilot.metadata).toBeUndefined();
		});
	});
});
