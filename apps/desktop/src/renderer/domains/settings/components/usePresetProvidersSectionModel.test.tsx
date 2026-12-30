// @vitest-environment jsdom
import type { ModelsConfigData, PresetProviderInfo } from "@preload/api.js";
import { confirmDialogAtom } from "@shared/store/atoms";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePresetProvidersSectionModel } from "./usePresetProvidersSectionModel";

vi.mock("react-i18next", () => {
	// 引用要稳定:t 每次渲染都换新,目录加载的 effect 会反复重跑。
	const translation = { t: (key: string) => key, i18n: { language: "zh-CN" } };
	return { useTranslation: () => translation };
});
vi.mock("@shared/store/toast-atoms", () => ({ showToast: vi.fn() }));

const deepseekPreset: PresetProviderInfo = {
	id: "deepseek",
	displayName: "DeepSeek",
	api: "openai-completions-deepseek",
	baseUrl: "https://api.deepseek.com",
	icon: "deepseek",
	catalogModels: [],
};

const magpiePreset: PresetProviderInfo = {
	id: "magpie",
	displayName: "Magpie",
	api: "openai-completions",
	baseUrl: "http://127.0.0.1:3425/v1",
	icon: "magpie",
	managedBy: "magpie",
	catalogModels: [],
};

const listDefaultPresets = async () => ({
	providers: [deepseekPreset, magpiePreset],
	catalogSource: "live" as const,
});
const models = {
	listPresets: vi.fn(listDefaultPresets),
	onPresetsUpdated: vi.fn(() => () => {}),
	refreshPresetModels: vi.fn(async () => ({ models: [{ id: "deepseek-chat" }] })),
};

vi.stubGlobal("window", Object.assign(globalThis.window, { astravia: { models } }));

describe("预设服务商启用", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		models.listPresets.mockImplementation(listDefaultPresets);
	});

	it("改 key 重新启用时保留用户手加的请求头", async () => {
		const saved: ModelsConfigData[] = [];
		const saveConfig = async (next: ModelsConfigData) => {
			saved.push(next);
		};
		const config: ModelsConfigData = {
			providers: {
				deepseek: { source: "template", templateId: "deepseek", apiKey: "old", headers: { "X-Trace": "1" } },
			},
		};
		const { result } = renderHook(() => usePresetProvidersSectionModel({ config, saveConfig }));
		await waitFor(() => expect(result.current.rows.some((row) => row.id === "deepseek")).toBe(true));
		act(() => result.current.onDraftKeyChange("deepseek", "sk-new"));
		const row = result.current.rows.find((item) => item.id === "deepseek");
		if (!row) throw new Error("missing deepseek row");
		await act(async () => {
			await result.current.onAdopt(row);
		});
		expect(saved).toHaveLength(1);
		expect(saved[0]?.providers.deepseek).toMatchObject({
			apiKey: "sk-new",
			headers: { "X-Trace": "1" },
		});
	});

	it("合作结束的赞助服务商，用户移除后立刻从列表消失", async () => {
		// 与主进程一致：到期后只在用户仍保留配置时返回它。
		let stored: ModelsConfigData = { providers: { acme: { source: "template", templateId: "acme", apiKey: "k" } } };
		models.listPresets.mockImplementation(async () => ({
			providers: stored.providers.acme ? [deepseekPreset, { ...deepseekPreset, id: "acme" }] : [deepseekPreset],
			catalogSource: "live" as const,
		}));
		const { result } = renderHook(() => {
			const [config, setConfig] = useState(stored);
			return usePresetProvidersSectionModel({
				config,
				saveConfig: async (next) => {
					stored = next;
					setConfig(next);
				},
			});
		});
		await waitFor(() => expect(result.current.rows.map((row) => row.id)).toContain("acme"));
		const row = result.current.rows.find((item) => item.id === "acme");
		if (!row) throw new Error("missing acme row");
		await act(async () => result.current.onRemove(row));
		await act(async () => getDefaultStore().get(confirmDialogAtom)?.onConfirm(false));
		await waitFor(() => expect(result.current.rows.map((item) => item.id)).toEqual(["deepseek"]));
	});

	it("Magpie 写进来的条目算已接入并展示它的模型,同名的自建条目不算", async () => {
		const saveConfig = vi.fn(async (_next: ModelsConfigData) => {});
		const connected: ModelsConfigData = {
			providers: { magpie: { source: "magpie", apiKey: "***", models: [{ id: "codex/gpt-6.1-sol" }] } },
		};
		const { result, rerender } = renderHook(({ config }) => usePresetProvidersSectionModel({ config, saveConfig }), {
			initialProps: { config: connected },
		});
		await waitFor(() => expect(result.current.rows.some((row) => row.id === "magpie")).toBe(true));
		expect(result.current.rows.find((row) => row.id === "magpie")).toMatchObject({
			managedBy: "magpie",
			adopted: true,
			models: [{ id: "codex/gpt-6.1-sol" }],
		});

		rerender({ config: { providers: { magpie: { baseUrl: "http://127.0.0.1:3425/v1", models: [{ id: "x" }] } } } });
		expect(result.current.rows.find((row) => row.id === "magpie")).toMatchObject({ adopted: false, models: [] });
	});

	it("折叠中的预设服务商跳过模型行映射，展开后才生成 modelRows", async () => {
		const saveConfig = vi.fn(async (_next: ModelsConfigData) => {});
		const config: ModelsConfigData = {
			providers: {
				deepseek: {
					source: "template",
					templateId: "deepseek",
					apiKey: "sk-1",
					models: [
						{ id: "deepseek-chat", name: "DeepSeek Chat" },
						{ id: "deepseek-reasoner", name: "DeepSeek Reasoner", reasoning: true },
					],
				},
			},
		};
		const { result } = renderHook(() => usePresetProvidersSectionModel({ config, saveConfig }));
		await waitFor(() => expect(result.current.rows.some((row) => row.id === "deepseek")).toBe(true));

		const collapsed = result.current.rows.find((row) => row.id === "deepseek");
		expect(collapsed?.models).toHaveLength(2);
		expect(collapsed?.isExpanded).toBe(false);
		expect(collapsed?.modelRows).toEqual([]);

		act(() => {
			if (collapsed) result.current.onToggleExpanded(collapsed);
		});

		const expanded = result.current.rows.find((row) => row.id === "deepseek");
		expect(expanded?.isExpanded).toBe(true);
		expect(expanded?.modelRows).toHaveLength(2);
		expect(expanded?.modelRows[1]).toMatchObject({ id: "deepseek-reasoner", hasReasoning: true });
	});
});
