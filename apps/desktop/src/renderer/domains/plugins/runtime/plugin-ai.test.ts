// @vitest-environment jsdom

import { PluginAiError, type PluginPermissionApi } from "@astravia-org/plugin-sdk";
import type { ModelsConfigData } from "@preload/api";
import { activeSessionAtom, selectedModelAtom } from "@shared/store/atoms";
import { modelCatalog } from "@shared/store/model-catalog";
import { localModelsConfigAtom } from "@shared/store/model-catalog-atoms";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginAiModelFailure } from "../../../../shared/plugin-ai-outcome";

vi.mock("../../../router", () => ({ router: { navigate: vi.fn() } }));

import { createPluginAiApi } from "./plugin-ai";

describe("createPluginAiApi streaming", () => {
	const requirePermission = vi.fn();
	const listeners = new Set<
		(payload: {
			readonly sessionId: string;
			readonly requestId: string;
			readonly event: { readonly type: "text_delta"; readonly delta: string };
		}) => void
	>();
	const bridge = {
		listModels: vi.fn(),
		complete: vi.fn(),
		chat: vi.fn(),
		cancelStream: vi.fn(async () => undefined),
		onStreamEvent: vi.fn((listener: typeof listeners extends Set<infer Listener> ? Listener : never) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		}),
		stream: vi.fn(async (sessionId: string, requestId: string) => {
			for (const delta of ["Hello", " **world**"]) {
				for (const listener of listeners) {
					listener({ sessionId, requestId, event: { type: "text_delta", delta } });
				}
			}
			return {
				ok: true as const,
				value: {
					modelKey: "openai/gpt-5",
					text: "Hello **world**",
					stopReason: "stop" as const,
					usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
				},
			};
		}),
	};

	beforeEach(() => {
		listeners.clear();
		requirePermission.mockClear();
		bridge.stream.mockClear();
		bridge.cancelStream.mockClear();
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				plugins: { internalCapabilities: { ai: bridge } },
				models: { get: async () => ({ providers: {} }) },
			},
		});
	});

	it("delivers ordered deltas with accumulated text and resolves the final result", async () => {
		const api = createPluginAiApi({ require: requirePermission } as unknown as PluginPermissionApi, "session");
		const updates: Array<{ delta: string; text: string }> = [];

		const result = await api.stream(
			{ modelKey: "openai/gpt-5", prompt: "question" },
			{ onTextDelta: (event) => updates.push(event) },
		);

		expect(requirePermission).toHaveBeenCalledWith("ai.complete");
		expect(updates).toEqual([
			{ delta: "Hello", text: "Hello" },
			{ delta: " **world**", text: "Hello **world**" },
		]);
		expect(result.text).toBe("Hello **world**");
		expect(listeners.size).toBe(0);
	});

	it("cancels through the bridge when the caller aborts", async () => {
		let resolveStream: (() => void) | undefined;
		bridge.stream.mockImplementationOnce(
			async () =>
				await new Promise((resolve) => {
					resolveStream = () =>
						resolve({
							ok: true as const,
							value: {
								modelKey: "openai/gpt-5",
								text: "",
								stopReason: "stop" as const,
								usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
							},
						});
				}),
		);
		const api = createPluginAiApi({ require: requirePermission } as unknown as PluginPermissionApi, "session");
		const controller = new AbortController();
		const result = api.stream({ modelKey: "openai/gpt-5", prompt: "question" }, { signal: controller.signal });

		controller.abort();
		expect(bridge.cancelStream).toHaveBeenCalledOnce();
		resolveStream?.();
		await result;
	});
});

describe("createPluginAiApi default model", () => {
	const store = getDefaultStore();
	const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
	const providers = {
		acme: { models: [{ id: "first" }, { id: "session" }, { id: "fixed" }] },
	};
	const modelOf = (key: string) => ({ modelKey: key, provider: "acme", id: key.slice(5), name: key });
	let config: ModelsConfigData;
	/** 主进程是外部边界：记下每次请求实际带过去的模型。 */
	let requested: Array<string | undefined>;
	let failure: PluginAiModelFailure | undefined;
	let listed: { defaultModel: string | null; models: Array<ReturnType<typeof modelOf>> };
	const answer = async (input: { modelKey?: string }) => {
		requested.push(input.modelKey);
		if (failure) return { ok: false as const, failure };
		return {
			ok: true as const,
			value: { modelKey: input.modelKey, text: "ok", stopReason: "stop", toolCalls: [], usage },
		};
	};
	const bridge = {
		listModels: async () => listed,
		complete: (_session: string, input: { modelKey?: string }) => answer(input),
		chat: (_session: string, input: { modelKey?: string }) => answer(input),
		stream: (_session: string, _request: string, input: { modelKey?: string }) => answer(input),
		cancelStream: async () => undefined,
		onStreamEvent: () => () => undefined,
	};
	const api = () => createPluginAiApi({ require: () => undefined } as unknown as PluginPermissionApi, "session");

	function openSession(model: string): void {
		store.set(activeSessionAtom, { runtimeId: "s1", cwd: "/tmp", sessionPath: "/tmp/s1" } as never);
		store.set(selectedModelAtom, model);
	}

	beforeEach(() => {
		requested = [];
		failure = undefined;
		config = { providers };
		listed = { defaultModel: null, models: [modelOf("acme/first"), modelOf("acme/session")] };
		localStorage.clear();
		modelCatalog.reset();
		store.set(localModelsConfigAtom, null);
		store.set(activeSessionAtom, null);
		store.set(selectedModelAtom, null);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { plugins: { internalCapabilities: { ai: bridge } }, models: { get: async () => config } },
		});
	});

	it("runs complete, stream and chat on the open session's model when no default is set", async () => {
		openSession("acme/session");

		await api().complete({ prompt: "q" });
		await api().stream({ prompt: "q" });
		await api().chat({ messages: [{ role: "user", content: "q" }] });

		expect(requested).toEqual(["acme/session", "acme/session", "acme/session"]);
	});

	it("uses the last-used model without an open session, then the first usable one", async () => {
		await api().complete({ prompt: "q" });
		localStorage.setItem("astravia-selected-model", "acme/session");
		await api().complete({ prompt: "q" });

		expect(requested).toEqual(["acme/first", "acme/session"]);
	});

	it("uses the model picked in the composer on a new session over the global default", async () => {
		config = { defaultModel: "acme/fixed", providers };
		store.set(selectedModelAtom, "acme/session");
		await api().complete({ prompt: "q" });

		expect(requested).toEqual(["acme/session"]);
	});

	it("prefers the configured default and falls back to the session once it is gone", async () => {
		openSession("acme/session");
		config = { defaultModel: "acme/fixed", providers };
		await api().complete({ prompt: "q" });
		config = { defaultModel: "acme/removed", providers };
		modelCatalog.invalidate();
		await api().complete({ prompt: "q" });

		expect(requested).toEqual(["acme/fixed", "acme/session"]);
	});

	it("never swaps out a model the plugin asked for, even an unavailable one", async () => {
		openSession("acme/session");

		await api().complete({ modelKey: "acme/removed", prompt: "q" });

		expect(requested).toEqual(["acme/removed"]);
	});

	it("leaves the model empty when nothing is configured so the host reports it", async () => {
		config = { providers: {} };

		await api().complete({ prompt: "q" });

		expect(requested).toEqual([undefined]);
	});

	it("does not start a stream that was cancelled while the model was being resolved", async () => {
		const controller = new AbortController();
		const result = api().stream({ prompt: "q" }, { signal: controller.signal });
		controller.abort();

		await expect(result).rejects.toMatchObject({ name: "AbortError" });
		expect(requested).toEqual([]);
	});

	it("lists the model an unspecified request would use as the default", async () => {
		openSession("acme/session");
		expect((await api().listModels()).defaultModel).toBe("acme/session");

		listed = { ...listed, defaultModel: "acme/first" };
		expect((await api().listModels()).defaultModel).toBe("acme/first");

		listed = { defaultModel: null, models: [] };
		expect((await api().listModels()).defaultModel).toBeNull();
	});

	it("turns a model setup failure into a PluginAiError the plugin can tell apart", async () => {
		openSession("acme/session");
		failure = { code: "model-unavailable", modelKey: "acme/removed" };
		const thrown = await api()
			.complete({ modelKey: "acme/removed", prompt: "q" })
			.catch((error: unknown) => error);
		expect(thrown).toBeInstanceOf(PluginAiError);
		expect(thrown).toMatchObject({ code: "model-unavailable", modelKey: "acme/removed", modelSource: "request" });

		for (const call of [api().stream({ prompt: "q" }), api().chat({ messages: [{ role: "user", content: "q" }] })]) {
			await expect(call).rejects.toMatchObject({ code: "model-unavailable", modelSource: "default" });
		}
	});
});
