// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTO_VIDEO_PROVIDER_ID, useVideoGenerationSettingsModel } from "./useVideoGenerationSettingsModel";
import { VideoGenerationSettingsSection } from "./VideoGenerationSettingsSection";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: vi.fn() }));

afterEach(cleanup);

function installAstravia(overrides: {
	config?: Record<string, unknown>;
	providers?: unknown[];
	save?: ReturnType<typeof vi.fn>;
} = {}) {
	const save = overrides.save ?? vi.fn(async () => undefined);
	(window as unknown as { astravia: unknown }).astravia = {
		config: {
			get: vi.fn(async () => overrides.config ?? {}),
			set: save,
		},
		media: {
			listProviders: vi.fn(async () => overrides.providers ?? []),
			listVideoServiceTemplates: vi.fn(async () => [
				{
					id: "metaso-minimax",
					name: "秘塔 MiniMax",
					summary: "MiniMax H3",
					baseUrl: "https://metaso.cn/api/minimax",
					keyGuide: { steps: [] },
					models: [
						{
							modelId: "MiniMax-H3",
							displayName: "MiniMax H3",
							protocol: "minimax-video",
							modes: ["text-to-video", "image-to-video"],
						},
					],
				},
			]),
			customVideoProviders: {
				list: vi.fn(async () => []),
				save: vi.fn(async (input) => ({ ...input, id: "video-1", hasApiKey: true })),
				remove: vi.fn(async () => undefined),
			},
		},
		plugins: { onMediaProvidersChanged: vi.fn(() => () => undefined) },
	};
	return { save };
}

describe("useVideoGenerationSettingsModel", () => {
	it("lists video providers by mode and persists each video route", async () => {
		const { save } = installAstravia({
			config: { videoGeneration: { textToVideoProviderId: "remote:video" } },
			providers: [
				{
					id: "remote:video",
					displayName: "Remote Video",
					ownerId: "remote",
					protocolVersion: 5,
					capabilities: [
						{
							operation: "generate",
							kind: "video",
							modes: ["text-to-video", "image-to-video"],
							models: [
								{
									id: "seedance",
									displayName: "Seedance",
									sourceDisplayName: "Remote Video",
									modes: ["text-to-video", "image-to-video"],
								},
							],
							defaultModelId: "seedance",
						},
					],
				},
			],
		});
		const { result } = renderHook(() => useVideoGenerationSettingsModel());
		await waitFor(() => expect(result.current.loading).toBe(false));

		expect(result.current.routeValues["text-to-video"]).toBe("remote%3Avideo::seedance");
		expect(result.current.routeOptions["text-to-video"][0]).toEqual({
			value: AUTO_VIDEO_PROVIDER_ID,
			label: "agentSettings.videoGeneration.auto",
		});
		expect(result.current.routeOptions["reference-to-video"]).toHaveLength(1);

		await act(async () => {
			await result.current.actions.setRoute("image-to-video", "remote%3Avideo::seedance");
		});
		expect(save).toHaveBeenCalledWith({
			videoGeneration: {
				imageToVideoProviderId: "remote:video",
				imageToVideoModelId: "seedance",
			},
		});
		await act(async () => {
			await result.current.actions.setRoute("image-to-video", AUTO_VIDEO_PROVIDER_ID);
		});
		expect(save).toHaveBeenLastCalledWith({
			videoGeneration: { imageToVideoProviderId: null, imageToVideoModelId: null },
		});
	});

	it("offers every built-in template model and saves selected template models", async () => {
		installAstravia();
		const { result } = renderHook(() => useVideoGenerationSettingsModel());
		await waitFor(() => expect(result.current.loading).toBe(false));

		act(() => result.current.custom.startAdd("metaso-minimax"));
		expect(result.current.custom.draft).toMatchObject({
			templateId: "metaso-minimax",
			name: "秘塔 MiniMax",
			baseUrl: "https://metaso.cn/api/minimax",
			protocol: "minimax-video",
			model: "MiniMax-H3",
		});
		act(() => result.current.custom.updateDraft({ apiKey: "sk-test" }));
		await act(async () => {
			await result.current.custom.save();
		});
		expect(window.astravia.media.customVideoProviders.save).toHaveBeenCalledWith(
			expect.objectContaining({
				name: "秘塔 MiniMax",
				baseUrl: "https://metaso.cn/api/minimax",
				apiKey: "sk-test",
				models: [expect.objectContaining({ modelId: "MiniMax-H3", protocol: "minimax-video" })],
			}),
		);
	});
});

describe("VideoGenerationSettingsSection", () => {
	it("renders four video route rows and the empty-provider hint", async () => {
		installAstravia();
		const { result } = renderHook(() => useVideoGenerationSettingsModel());
		await waitFor(() => expect(result.current.loading).toBe(false));
		render(<VideoGenerationSettingsSection model={result.current} />);

		expect(screen.getByLabelText("agentSettings.videoGeneration.textToVideo")).toBeTruthy();
		expect(screen.getByLabelText("agentSettings.videoGeneration.imageToVideo")).toBeTruthy();
		expect(screen.getByLabelText("agentSettings.videoGeneration.referenceToVideo")).toBeTruthy();
		expect(screen.getByLabelText("agentSettings.videoGeneration.videoToVideo")).toBeTruthy();
		expect(screen.getAllByText("agentSettings.videoGeneration.noProviders")).toHaveLength(4);
	});
});
