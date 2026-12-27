// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
	AUTO_IMAGE_PROVIDER_ID,
	MODEL_CHOICE_IMAGE_PROVIDER_ID,
	useImageGenerationSettingsModel,
} from "./useImageGenerationSettingsModel";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: vi.fn() }));

describe("useImageGenerationSettingsModel", () => {
	it("lists providers by supported mode and persists user selections", async () => {
		const set = vi.fn(async () => undefined);
		const onMediaProvidersChanged = vi.fn(() => () => undefined);
		(window as unknown as { astravia: unknown }).astravia = {
			config: {
				get: vi.fn(async () => ({
					imageGeneration: { textToImageProviderId: "remote:all" },
				})),
				set,
			},
			media: {
				listProviders: vi.fn(async () => [
					{
						id: "remote:all",
						displayName: "Remote Images",
						ownerId: "remote",
						protocolVersion: 5,
						capabilities: [
							{
								operation: "generate",
								kind: "image",
								modes: ["text-to-image", "image-to-image"],
								models: [
									{ id: "openai/gpt-image-2", displayName: "GPT Image 2", sourceDisplayName: "OpenAI", modes: ["text-to-image", "image-to-image"] },
								],
								defaultModelId: "openai/gpt-image-2",
							},
						],
					},
					{
						id: "remote:text-only",
						ownerId: "remote",
						protocolVersion: 5,
						capabilities: [
							{ operation: "generate", kind: "image", modes: ["text-to-image"] },
						],
					},
				]),
			},
			plugins: { onMediaProvidersChanged },
		};

		const { result } = renderHook(() => useImageGenerationSettingsModel());
		await waitFor(() => expect(result.current.loading).toBe(false));

		expect(result.current.textToImageRouteId).toBe("remote%3Aall::openai%2Fgpt-image-2");
		expect(result.current.textToImageOptions.map((option) => option.value)).toEqual([
			AUTO_IMAGE_PROVIDER_ID,
			MODEL_CHOICE_IMAGE_PROVIDER_ID,
			"remote%3Atext-only",
			"remote%3Aall::openai%2Fgpt-image-2",
		]);
		expect(result.current.textToImageOptions[1]?.label).toBe("agentSettings.imageGeneration.modelChoice");
		expect(result.current.textToImageOptions.at(-1)).toMatchObject({ group: "OpenAI", label: "GPT Image 2" });
		expect(result.current.imageToImageOptions.map((option) => option.value)).toEqual([
			AUTO_IMAGE_PROVIDER_ID,
			MODEL_CHOICE_IMAGE_PROVIDER_ID,
			"remote%3Aall::openai%2Fgpt-image-2",
		]);

		await act(async () => {
			await result.current.actions.setImageToImageRoute("remote%3Aall::openai%2Fgpt-image-2");
		});
		expect(set).toHaveBeenCalledWith({
			imageGeneration: {
				imageToImageProviderId: "remote:all",
				imageToImageModelId: "openai/gpt-image-2",
				imageToImageModelChoice: false,
			},
		});

		await act(async () => {
			await result.current.actions.setTextToImageRoute(AUTO_IMAGE_PROVIDER_ID);
		});
		expect(set).toHaveBeenLastCalledWith({
			imageGeneration: { textToImageProviderId: null, textToImageModelId: null, textToImageModelChoice: false },
		});
		expect(onMediaProvidersChanged).toHaveBeenCalledOnce();
	});

	it("keeps a missing saved provider visible as unavailable", async () => {
		(window as unknown as { astravia: unknown }).astravia = {
			config: {
				get: vi.fn(async () => ({ imageGeneration: { textToImageProviderId: "missing:images" } })),
				set: vi.fn(async () => undefined),
			},
			media: { listProviders: vi.fn(async () => []) },
			plugins: { onMediaProvidersChanged: vi.fn(() => () => undefined) },
		};
		const { result } = renderHook(() => useImageGenerationSettingsModel());
		await waitFor(() => expect(result.current.loading).toBe(false));

		expect(result.current.textToImageOptions).toContainEqual({
			value: "missing%3Aimages",
			label: "missing:images (agentSettings.imageGeneration.unavailable)",
		});
	});

	it("saves a custom service, sends the key one-way, then reloads so it shows up in the dropdowns", async () => {
		const custom = [] as Array<Record<string, unknown>>;
		const providers = [] as Array<Record<string, unknown>>;
		const save = vi.fn(async (input: Record<string, unknown>) => {
			custom.push({ ...input, id: "c1", apiKey: undefined, hasApiKey: true });
			providers.push({
				id: "custom-openai:c1",
				displayName: input.name,
				ownerId: "desktop-app",
				protocolVersion: 5,
				capabilities: [
					{
						operation: "generate",
						kind: "image",
						modes: ["text-to-image"],
						models: [{ id: "m-1", sourceDisplayName: input.name, modes: ["text-to-image"] }],
						defaultModelId: "m-1",
					},
				],
			});
			return custom[0];
		});
		(window as unknown as { astravia: unknown }).astravia = {
			config: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) },
			media: {
				customImageProviders: { list: vi.fn(async () => custom), save, remove: vi.fn(async () => undefined) },
				listProviders: vi.fn(async () => providers),
			},
			plugins: { onMediaProvidersChanged: vi.fn(() => () => undefined) },
		};
		const { result } = renderHook(() => useImageGenerationSettingsModel());
		await waitFor(() => expect(result.current.loading).toBe(false));

		act(() => result.current.custom.startAdd());
		act(() => result.current.custom.updateDraft({ name: "Mine", baseUrl: "https://x.example/v1" }));
		const blankRow = result.current.custom.draft?.models[0]?.key ?? "";
		act(() => result.current.custom.updateModel(blankRow, { id: " m-1 " }));
		await act(async () => result.current.custom.save());
		expect(save).not.toHaveBeenCalled(); // 缺 key，前端先拦
		expect(result.current.custom.error).toBe("agentSettings.imageGeneration.custom.errors.apiKey");

		act(() => result.current.custom.updateDraft({ apiKey: " sk-secret " }));
		await act(async () => result.current.custom.save());

		expect(save).toHaveBeenCalledWith({
			name: "Mine",
			baseUrl: "https://x.example/v1",
			models: [{ id: "m-1", supportsTextToImage: true, supportsImageToImage: false }],
			apiKey: "sk-secret",
		});
		expect(result.current.custom.draft).toBeNull();
		expect(result.current.custom.providers).toHaveLength(1);
		expect(JSON.stringify(result.current.custom.providers)).not.toContain("sk-secret");
		expect(result.current.textToImageOptions).toContainEqual({
			value: "custom-openai%3Ac1::m-1",
			label: "m-1",
			group: "Mine",
		});
		expect(result.current.imageToImageOptions).toHaveLength(2); // 「自动」+「模型选择」
	});

	it("supports the model-choice mode and clears pinned preferences when switching", async () => {
		const set = vi.fn(async () => undefined);
		(window as unknown as { astravia: unknown }).astravia = {
			config: {
				get: vi.fn(async () => ({ imageGeneration: { textToImageModelChoice: true } })),
				set,
			},
			media: {
				customImageProviders: { list: vi.fn(async () => []) },
				listProviders: vi.fn(async () => [
					{
						id: "remote:all",
						ownerId: "remote",
						protocolVersion: 5,
						capabilities: [
							{
								operation: "generate",
								kind: "image",
								modes: ["text-to-image", "image-to-image"],
								models: [
									{
										id: "openai/gpt-image-2",
										displayName: "GPT Image 2",
										sourceDisplayName: "OpenAI",
										modes: ["text-to-image", "image-to-image"],
									},
								],
								defaultModelId: "openai/gpt-image-2",
							},
						],
					},
				]),
			},
			plugins: { onMediaProvidersChanged: vi.fn(() => () => undefined) },
		};
		const { result } = renderHook(() => useImageGenerationSettingsModel());
		await waitFor(() => expect(result.current.loading).toBe(false));

		expect(result.current.textToImageRouteId).toBe(MODEL_CHOICE_IMAGE_PROVIDER_ID);
		// 另一侧没有设置模型选择，仍按自动选择回显。
		expect(result.current.imageToImageRouteId).toBe(AUTO_IMAGE_PROVIDER_ID);
		// 模型选择模式仍保留可选服务列表，用户可以切回固定模型。
		expect(result.current.textToImageOptions.map((option) => option.value)).toEqual([
			AUTO_IMAGE_PROVIDER_ID,
			MODEL_CHOICE_IMAGE_PROVIDER_ID,
			"remote%3Aall::openai%2Fgpt-image-2",
		]);

		await act(async () => {
			await result.current.actions.setTextToImageRoute(MODEL_CHOICE_IMAGE_PROVIDER_ID);
		});
		expect(set).toHaveBeenLastCalledWith({
			imageGeneration: { textToImageProviderId: null, textToImageModelId: null, textToImageModelChoice: true },
		});

		await act(async () => {
			await result.current.actions.setTextToImageRoute("remote%3Aall::openai%2Fgpt-image-2");
		});
		expect(set).toHaveBeenLastCalledWith({
			imageGeneration: {
				textToImageProviderId: "remote:all",
				textToImageModelId: "openai/gpt-image-2",
				textToImageModelChoice: false,
			},
		});
	});
});
