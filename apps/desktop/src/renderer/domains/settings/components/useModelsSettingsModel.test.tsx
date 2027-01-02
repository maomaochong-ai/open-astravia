// @vitest-environment jsdom
import { SELECTED_MODEL_STORAGE_KEY } from "@shared/store/chat-atoms";
import { localModelsConfigAtom } from "@shared/store/model-catalog";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useModelsSettingsModel } from "./useModelsSettingsModel";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: vi.fn() }));
vi.mock("@shared/store/toast-atoms", () => ({ showToast: vi.fn() }));
vi.mock("@shared/store/model-catalog", async () => {
	const { atom } = await import("jotai");
	return {
		localModelsConfigAtom: atom({
			providers: { local: { baseUrl: "http://localhost:11434/v1", models: [{ id: "qwen3" }] } },
		}),
		modelCatalog: { revalidate: vi.fn(async () => undefined) },
	};
});

const FETCHED = [
	{ id: "qwen3", contextWindow: 32768 },
	{ id: "llama3", reasoning: true, reasoningLevels: ["low", "high", "max"] },
	{ id: "gemma3", vision: true, contextWindow: 65536, maxTokens: 4096 },
];

function mockModelsApi(overrides: { fetchProviderModels?: unknown; probe?: unknown } = {}): { set: ReturnType<typeof vi.fn> } {
	const set = vi.fn(async () => undefined);
	(window as unknown as { astravia: unknown }).astravia = {
		models: {
			set,
			fetchProviderModels: overrides.fetchProviderModels ?? vi.fn(async () => ({ models: FETCHED })),
			probe: overrides.probe ?? vi.fn(async () => ({ ok: true, message: "provider 可达（本地）" })),
		},
	};
	return { set };
}

describe("useModelsSettingsModel fetched models", () => {
	it("opens the drawer while loading, then fills the candidates", async () => {
		let resolveFetch: ((value: { models: typeof FETCHED }) => void) | undefined;
		const fetchProviderModels = vi.fn(
			() =>
				new Promise<{ models: typeof FETCHED }>((resolve) => {
					resolveFetch = resolve;
				}),
		);
		mockModelsApi({ fetchProviderModels });

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onStartFetchProviderModels("local"));

		// 先出现抽屉与加载态，接口返回后才填候选。
		expect(result.current.fetchedModels).toMatchObject({ provider: "local", status: "loading", models: [] });
		expect(result.current.fetchingModelsFor).toBe("local");

		// 抽屉挂上加载态后，请求要等一次绘制屏障才真正发出。
		await waitFor(() => expect(fetchProviderModels).toHaveBeenCalledTimes(1));
		await act(async () => resolveFetch?.({ models: FETCHED }));

		expect(result.current.fetchedModels?.status).toBe("ready");
		expect(result.current.fetchedModels?.models.map((model) => model.id)).toEqual(["qwen3", "llama3", "gemma3"]);
		expect(result.current.fetchingModelsFor).toBeNull();
	});

	it("surfaces a fetch failure and can retry", async () => {
		const fetchProviderModels = vi
			.fn()
			.mockResolvedValueOnce({ models: [], error: "接口返回 500" })
			.mockResolvedValueOnce({ models: FETCHED });
		mockModelsApi({ fetchProviderModels });

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onStartFetchProviderModels("local"));
		await waitFor(() => expect(result.current.fetchedModels?.status).toBe("error"));
		expect(result.current.fetchedModels?.error).toBe("接口返回 500");

		act(() => result.current.onRetryFetchProviderModels());
		expect(result.current.fetchedModels?.status).toBe("loading");
		await waitFor(() => expect(result.current.fetchedModels?.status).toBe("ready"));
		expect(result.current.fetchedModels?.error).toBeUndefined();
	});

	it("starts with nothing selected, and scopes select all / deselect all to the search results", async () => {
		mockModelsApi();

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onStartFetchProviderModels("local"));
		await waitFor(() => expect(result.current.fetchedModels?.status).toBe("ready"));
		expect(result.current.fetchedModels?.selected).toEqual([]);

		act(() => result.current.onFetchedModelsSearchChange("llama"));
		act(() => result.current.onSelectAllFetchedModels());
		// 已添加的 qwen3 不计入，全选只作用于当前筛选可见的模型。
		expect(result.current.fetchedModels?.selected).toEqual(["llama3"]);

		// 清空搜索后被筛掉的勾选保留下来。
		act(() => result.current.onToggleFetchedModel("gemma3"));
		act(() => result.current.onFetchedModelsSearchChange("llama"));
		act(() => result.current.onDeselectAllFetchedModels());
		expect(result.current.fetchedModels?.selected).toEqual(["gemma3"]);

		act(() => result.current.onSelectAllFetchedModels());
		expect(result.current.fetchedModels?.selected).toEqual(["gemma3", "llama3"]);
	});

	it("tests one candidate's connectivity", async () => {
		const probe = vi.fn(async () => ({ ok: false, error: "provider 不可达：目标地址" }));
		mockModelsApi({ probe });

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onStartFetchProviderModels("local"));
		await waitFor(() => expect(result.current.fetchedModels?.status).toBe("ready"));

		act(() => result.current.onTestFetchedModel("llama3"));
		await waitFor(() => expect(result.current.fetchedModels?.tests.llama3?.status).toBe("fail"));
		expect(probe).toHaveBeenCalledWith({ provider: "local", model: "llama3" });
		expect(result.current.fetchedModels?.tests.gemma3).toBeUndefined();
	});

	it("adds the selected candidates to the provider", async () => {
		const { set } = mockModelsApi();

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onStartFetchProviderModels("local"));
		await waitFor(() => expect(result.current.fetchedModels?.status).toBe("ready"));

		act(() => result.current.onToggleFetchedModel("llama3"));
		act(() => result.current.onToggleFetchedModel("gemma3"));
		await act(() => result.current.onApplyFetchedModels("local"));

		// 接口给的参数随模型一起落盘；已添加的 qwen3 不被重写。
		expect(set).toHaveBeenCalledWith({
			providers: {
				local: {
					baseUrl: "http://localhost:11434/v1",
					models: [
						{ id: "qwen3" },
						{ id: "llama3", reasoning: true, reasoningLevels: ["low", "high", "max"], input: ["text"] },
						{ id: "gemma3", input: ["text", "image"], contextWindow: 65536, maxTokens: 4096 },
					],
				},
			},
		});
		expect(result.current.fetchedModels).toBeNull();
	});
});

describe("useModelsSettingsModel clear provider models", () => {
	it("clears the provider's models and drops its default model", async () => {
		const { set } = mockModelsApi();

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onClearProviderModels("local"));

		await waitFor(() => expect(set).toHaveBeenCalledTimes(1));
		expect(set).toHaveBeenCalledWith({
			providers: { local: { baseUrl: "http://localhost:11434/v1", models: [] } },
		});
	});

	it("does nothing when the provider has no models", () => {
		mockModelsApi();

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onClearProviderModels("empty"));

		// 没有模型可清时不应发起保存。
		expect(window.astravia.models.set).not.toHaveBeenCalled();
	});
});

/**
 * 「默认模型」与「上次选择的模型」是两个事实源：设置页读前者，新会话读后者。
 * 切回跟随模式只清默认模型，不改写最近使用的模型。
 */
describe("useModelsSettingsModel 切回跟随模式", () => {
	const DEFAULTS = {
		providers: {
			local: { baseUrl: "http://localhost:11434/v1", models: [{ id: "qwen3" }] },
		},
	};
	const TWO_MODELS = {
		providers: {
			local: { baseUrl: "http://localhost:11434/v1", models: [{ id: "qwen3" }, { id: "second" }] },
		},
	};

	afterEach(() => {
		getDefaultStore().set(localModelsConfigAtom, DEFAULTS);
		localStorage.removeItem(SELECTED_MODEL_STORAGE_KEY);
	});

	it("returns to follow-session without overwriting the recently used model", async () => {
		const store = getDefaultStore();
		store.set(localModelsConfigAtom, TWO_MODELS);
		localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, "local/second");
		(window as unknown as { astravia: unknown }).astravia = {
			models: {
				set: vi.fn(async (next: typeof DEFAULTS) => {
					store.set(localModelsConfigAtom, next);
				}),
				fetchProviderModels: vi.fn(async () => ({ models: FETCHED })),
				probe: vi.fn(async () => ({ ok: true })),
			},
		};

		const { result } = renderHook(() => useModelsSettingsModel());
		await act(async () => {
			await result.current.onChangeDefaultModel("local/qwen3");
		});
		expect(localStorage.getItem(SELECTED_MODEL_STORAGE_KEY)).toBe("local/second");
		await waitFor(() => expect(result.current.config?.defaultModel).toBe("local/qwen3"));
		await act(async () => {
			await result.current.onChangeDefaultModel(null);
		});
		expect(result.current.config?.defaultModel).toBeUndefined();
		expect(localStorage.getItem(SELECTED_MODEL_STORAGE_KEY)).toBe("local/second");
	});
});

describe("useModelsSettingsModel form sanitization and diagnostics", () => {
	it("strips empty reasoning levels and drops stale defaultReasoningLevel when saving a model", async () => {
		let persisted: unknown;
		(window as unknown as { astravia: unknown }).astravia = {
			models: {
				set: async (next: unknown) => {
					persisted = next;
				},
				fetchProviderModels: vi.fn(async () => ({ models: FETCHED })),
				probe: vi.fn(async () => ({ ok: true })),
			},
		};

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onStartAddModel("local"));
		act(() =>
			result.current.setModelForm({
				id: "deepseek-v4.1-flash-1017",
				name: "",
				api: "",
				reasoning: true,
				reasoningLevels: [" max ", "", "   ", "max"],
				defaultReasoningLevel: "nonexistent",
				input: ["text", "image"],
				contextWindow: "1048576",
				maxTokens: "",
			}),
		);
		await act(() => result.current.onAddModel("local"));

		expect(persisted).toEqual({
			providers: {
				local: {
					baseUrl: "http://localhost:11434/v1",
					models: [
						{ id: "qwen3" },
						{
							id: "deepseek-v4.1-flash-1017",
							reasoning: true,
							reasoningLevels: ["max"],
							input: ["text", "image"],
							contextWindow: 1048576,
						},
					],
				},
			},
		});
	});

	it("omits reasoningLevels when all entries are blank", async () => {
		let persisted: unknown;
		(window as unknown as { astravia: unknown }).astravia = {
			models: {
				set: async (next: unknown) => {
					persisted = next;
				},
				fetchProviderModels: vi.fn(async () => ({ models: FETCHED })),
				probe: vi.fn(async () => ({ ok: true })),
			},
		};

		const { result } = renderHook(() => useModelsSettingsModel());
		act(() => result.current.onStartAddModel("local"));
		act(() =>
			result.current.setModelForm({
				id: "reasoner",
				name: "",
				api: "",
				reasoning: true,
				reasoningLevels: ["", "   "],
				defaultReasoningLevel: "",
				input: ["text"],
				contextWindow: "",
				maxTokens: "",
			}),
		);
		await act(() => result.current.onAddModel("local"));

		expect(persisted).toEqual({
			providers: {
				local: {
					baseUrl: "http://localhost:11434/v1",
					models: [{ id: "qwen3" }, { id: "reasoner", reasoning: true, input: ["text"] }],
				},
			},
		});
	});

	it("loads provider and file diagnostics from main and refreshes them after save", async () => {
		let snapshot = {
			availableModelCount: 0,
			configuredProviderCount: 1,
			enabledProviderCount: 1,
			issues: [{ scope: "provider" as const, provider: "local", message: "models/0/contextWindow: Expected number" }],
		};
		(window as unknown as { astravia: unknown }).astravia = {
			models: {
				set: async () => {
					snapshot = {
						availableModelCount: 1,
						configuredProviderCount: 1,
						enabledProviderCount: 1,
						issues: [],
					};
				},
				getDiagnostics: async () => snapshot,
				onChanged: () => () => undefined,
				fetchProviderModels: vi.fn(async () => ({ models: [] })),
				probe: vi.fn(async () => ({ ok: true })),
			},
		};

		const { result } = renderHook(() => useModelsSettingsModel());
		await waitFor(() =>
			expect(result.current.providerErrors).toEqual({
				local: "models/0/contextWindow: Expected number",
			}),
		);

		await act(() =>
			result.current.saveConfig({
				providers: {
					local: { baseUrl: "http://localhost:11434/v1", api: "openai-completions", models: [{ id: "qwen3" }] },
				},
			}),
		);
		await waitFor(() => expect(result.current.providerErrors).toEqual({}));
	});
});

describe("useModelsSettingsModel provider name conflicts", () => {
	async function setup() {
		const { showToast } = await import("@shared/store/toast-atoms");
		vi.mocked(showToast).mockClear();
		getDefaultStore().set(localModelsConfigAtom, {
			providers: {
				local: { baseUrl: "http://localhost:11434/v1", models: [{ id: "qwen3" }] },
				kimi: { source: "template", models: [{ id: "k2" }] },
			},
		});
		const { set } = mockModelsApi();
		return { set, showToast, ...renderHook(() => useModelsSettingsModel()) };
	}

	it.each(["local", " kimi "])("refuses to add a provider over the existing %j and keeps the form open", async (name) => {
		const { result, set, showToast } = await setup();
		act(() => result.current.onStartAddProvider());
		act(() => result.current.setProviderForm((previous) => ({ ...previous, name })));
		await act(() => result.current.onAddProvider());

		expect(set).not.toHaveBeenCalled();
		expect(showToast).toHaveBeenCalledWith({ variant: "error", message: "providerNameExists" });
		expect(result.current.addingProvider).toBe(true);
		expect(result.current.providerForm.name).toBe(name);
	});

	it("refuses to rename a provider onto another one, but still saves under its own name", async () => {
		const { result, set } = await setup();
		act(() => result.current.onStartEditProvider("local"));
		act(() => result.current.setProviderForm((previous) => ({ ...previous, name: "kimi" })));
		await act(() => result.current.onUpdateProvider("local"));
		expect(set).not.toHaveBeenCalled();
		expect(result.current.editingProvider).toBe("local");

		act(() => result.current.setProviderForm((previous) => ({ ...previous, name: "local" })));
		await act(() => result.current.onUpdateProvider("local"));
		expect(set).toHaveBeenCalledTimes(1);
		expect(result.current.editingProvider).toBeNull();
	});
});
