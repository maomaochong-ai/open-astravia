// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StoryboardView } from "../src/canvas/StoryboardView";
import type { ContentNode } from "../src/project/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

function nodes(): ContentNode[] {
	return [
		{
			id: "img1",
			kind: "image-generator",
			name: "Hero image",
			position: { x: 0, y: 0 },
			status: "succeeded",
			data: { assetId: "asset-1" },
		},
		{
			id: "vid1",
			kind: "video-generator",
			name: "Clip",
			position: { x: 200, y: 0 },
			status: "running",
			data: { assetId: "asset-2" },
		},
		{
			id: "prompt1",
			kind: "prompt",
			name: "Prompt only",
			position: { x: 400, y: 0 },
			status: "idle",
			data: { prompt: "hello" },
		},
	];
}

describe("StoryboardView", () => {
	afterEach(cleanup);

	it("renders a card for every media node with a preview", () => {
		const previews = new Map([
			["asset-1", "data:image/png;base64,AA=="],
			["asset-2", "data:image/png;base64,BB=="],
		]);
		render(<StoryboardView nodes={nodes()} assetPreviewUrls={previews} onFocusNode={vi.fn()} />);

		expect(screen.getByTestId("storyboard-card-img1")).toBeTruthy();
		expect(screen.getByTestId("storyboard-card-vid1")).toBeTruthy();
		expect(screen.queryByText("Prompt only")).toBeNull();
		expect(screen.getByText("Hero image")).toBeTruthy();
		expect(screen.getByText("node.kind.video-generator")).toBeTruthy();
		const img = screen.getByTestId("storyboard-card-img1").querySelector("img");
		expect(img?.getAttribute("src")).toBe("data:image/png;base64,AA==");
	});

	it("detects video assets by asset kind and includes editor/stage3d previews", () => {
		const list: ContentNode[] = [
			{
				id: "asset1",
				kind: "asset",
				name: "Imported clip",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetIds: ["asset-v"] },
			},
			{
				id: "ed1",
				kind: "editor",
				name: "Editor cut",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-i" },
			},
		];
		const previews = new Map([
			["asset-v", "data:image/png;base64,VV=="],
			["asset-i", "data:image/png;base64,II=="],
		]);
		const kinds = new Map<string, "image" | "video" | "audio">([
			["asset-v", "video"],
			["asset-i", "image"],
		]);
		render(<StoryboardView nodes={list} assetPreviewUrls={previews} assetKinds={kinds} />);

		expect(screen.getByTestId("storyboard-card-asset1")).toBeTruthy();
		expect(screen.getByTestId("storyboard-card-asset1").textContent).toContain("node.kind.video-generator");
		expect(screen.getByTestId("storyboard-card-ed1")).toBeTruthy();
		expect(screen.getByTestId("storyboard-card-ed1").textContent).not.toContain("node.kind.video-generator");
	});

	it("opens the media detail and calls onFocusNode from the locate action", () => {
		const onFocusNode = vi.fn();
		const previews = new Map([["asset-1", "data:image/png;base64,AA=="]]);
		render(<StoryboardView nodes={nodes()} assetPreviewUrls={previews} onFocusNode={onFocusNode} />);

		fireEvent.click(screen.getByTestId("storyboard-card-img1"));
		expect(screen.getByTitle("canvas.storyboard.closePreview")).toBeTruthy();
		fireEvent.click(screen.getByTitle("canvas.storyboard.locate"));
		expect(onFocusNode).toHaveBeenCalledWith("img1");
	});

	it("shows upstream overview empty states with counts, footer actions and no cards", () => {
		const { container } = render(
			<StoryboardView
				nodes={nodes()}
				assetPreviewUrls={new Map()}
				onBackToCanvas={vi.fn()}
				onOpenInteractive={vi.fn()}
			/>,
		);
		expect(container.querySelector(".otv-sb-overview .otv-sb-overview-audio")).toBeTruthy();
		expect(container.querySelector(".otv-sb-overview .otv-sb-overview-media")).toBeTruthy();
		expect(container.querySelector(".otv-sb-overview .otv-sb-overview-footer")).toBeTruthy();
		expect(screen.getByText("canvas.storyboard.noImages")).toBeTruthy();
		expect(screen.getByText("canvas.storyboard.noAudio")).toBeTruthy();
		expect(screen.queryByTestId("storyboard-card-img1")).toBeNull();
		expect(screen.queryByTestId("storyboard-inspect-panel")).toBeNull();

		cleanup();
		const onBackToCanvas = vi.fn();
		const onOpenInteractive = vi.fn();
		const second = render(
			<StoryboardView
				nodes={[]}
				assetPreviewUrls={new Map()}
				onBackToCanvas={onBackToCanvas}
				onOpenInteractive={onOpenInteractive}
			/>,
		);
		expect(screen.getByText("canvas.storyboard.noAudio")).toBeTruthy();
		expect(screen.getByText("canvas.storyboard.noImages")).toBeTruthy();
		expect(screen.getByText("canvas.storyboard.noVideos")).toBeTruthy();
		expect(screen.getAllByText(/^0$/).length).toBeGreaterThanOrEqual(3);
		fireEvent.click(screen.getByTestId("storyboard-back-to-canvas"));
		expect(onBackToCanvas).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTestId("storyboard-open-interactive-btn"));
		expect(onOpenInteractive).toHaveBeenCalledOnce();
		expect(second.container.querySelector(".otv-sb-inspect")).toBeNull();
	});

	it("renders the upstream overview sections, image categories, collapse and inspect drawer", () => {
		const boardNodes: ContentNode[] = [
			{
				id: "img1",
				kind: "image-generator",
				name: "角色立绘",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-img", modelId: "img-model", aspectRatio: "9:16" },
			},
			{
				id: "vid1",
				kind: "video-generator",
				name: "Shot video",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-vid", modelId: "vid-model" },
			},
			{
				id: "editor1",
				kind: "editor",
				name: "Final cut",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-final" },
			},
			{
				id: "audio1",
				kind: "audio-generator",
				name: "Voice",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-audio" },
			},
		];
		const assets = [
			{ id: "asset-img", kind: "image" as const, name: "shot.png", mimeType: "image/png", width: 1080, height: 1920, createdAt: "2026-01-01T00:00:00.000Z" },
			{ id: "asset-vid", kind: "video" as const, name: "vid.mp4", mimeType: "video/mp4", duration: 5, createdAt: "2026-01-02T00:00:00.000Z" },
			{ id: "asset-final", kind: "video" as const, name: "final.mp4", mimeType: "video/mp4", duration: 10, createdAt: "2026-01-04T00:00:00.000Z" },
			{ id: "asset-audio", kind: "audio" as const, name: "aud.mp3", mimeType: "audio/mpeg", duration: 5, createdAt: "2026-01-03T00:00:00.000Z" },
		];
		const previews = new Map([
			["asset-img", "blob:img"],
			["asset-vid", "blob:vid"],
			["asset-final", "blob:final"],
			["asset-audio", "blob:aud"],
		]);
		const timeline = {
			tracks: [
				{
					id: "video-1",
					kind: "video" as const,
					clips: [{ id: "clip-v", trackId: "video-1", assetId: "asset-vid", start: 0, duration: 5, sourceIn: 0, speed: 1 }],
				},
				{
					id: "audio-1",
					kind: "audio" as const,
					clips: [{ id: "clip-a", trackId: "audio-1", assetId: "asset-audio", start: 0, duration: 5, sourceIn: 0, speed: 1 }],
				},
				{ id: "audio-2", kind: "audio" as const, clips: [] },
			],
			subtitles: [{ id: "cue-1", startMs: 0, endMs: 3000, text: "第一句字幕" }],
		};
		const { container } = render(
			<StoryboardView
				nodes={boardNodes}
				assets={assets}
				assetPreviewUrls={previews}
				timeline={timeline}
				subtitleCues={timeline.subtitles}
				projectTitle="虹雨夜"
				aspectRatio="9:16"
				onBackToCanvas={vi.fn()}
				onOpenInteractive={vi.fn()}
			/>,
		);

		expect(container.querySelector(".otv-sb-overview > .otv-sb-overview-audio")).toBeTruthy();
		expect(container.querySelector(".otv-sb-overview > .otv-sb-overview-media")).toBeTruthy();
		expect(container.querySelector(".otv-sb-overview > .otv-sb-overview-footer")).toBeTruthy();
		const counts = Array.from(container.querySelectorAll(".otv-sb-section-count")).map((node) => node.textContent);
		expect(counts).toEqual(["1", "1", "2"]);

		const audioRow = container.querySelector(".otv-sb-audio-row");
		expect(audioRow?.textContent).toContain("Voice");
		expect(audioRow?.textContent).toContain("00:05");
		expect(container.querySelector(".otv-sb-image-grid .otv-sb-tile")).toBeTruthy();
		expect(container.querySelectorAll(".otv-sb-video-grid .otv-sb-video-card")).toHaveLength(2);
		const video = container.querySelector(".otv-sb-video-card video") as HTMLVideoElement | null;
		expect(video?.muted).toBe(true);
		expect(video?.hasAttribute("playsinline")).toBe(true);
		expect(video?.getAttribute("preload")).toBe("metadata");
		expect(container.querySelector(".otv-sb-video-card .otv-sb-play-badge")).toBeTruthy();
		expect(container.querySelector(".otv-sb-video-card .otv-sb-media-pill-tr")?.textContent).toBe("5秒");
		expect(container.querySelector(".otv-sb-video-card .otv-sb-media-pill-bl")?.textContent).toContain("node.kind.video-generator");

		const imageFilters = screen.getByRole("group", { name: "canvas.storyboard.imageFilters" });
		for (const label of [
			"canvas.storyboard.filter.all",
			"canvas.storyboard.imageCategory.character",
			"canvas.storyboard.imageCategory.scene",
			"canvas.storyboard.imageCategory.item",
			"canvas.storyboard.imageCategory.other",
		]) {
			expect(imageFilters.textContent).toContain(label);
		}
		fireEvent.click(screen.getByRole("button", { name: "canvas.storyboard.imageCategory.character" }));
		expect(container.querySelectorAll(".otv-sb-image-grid .otv-sb-tile")).toHaveLength(1);
		fireEvent.click(screen.getByRole("button", { name: "canvas.storyboard.imageCategory.scene" }));
		expect(screen.getByText("canvas.storyboard.noMatchingImages")).toBeTruthy();
		expect(container.querySelectorAll(".otv-sb-image-grid .otv-sb-tile")).toHaveLength(0);
		const allImagePill = Array.from(imageFilters.querySelectorAll("button")).find(
			(button) => button.textContent === "canvas.storyboard.filter.all",
		);
		fireEvent.click(allImagePill!);
		expect(container.querySelectorAll(".otv-sb-image-grid .otv-sb-tile")).toHaveLength(1);

		fireEvent.click(screen.getByRole("button", { name: "canvas.storyboard.collapseImages" }));
		expect(screen.getByRole("button", { name: "canvas.storyboard.expandImages" })).toBeTruthy();
		expect(container.querySelector(".otv-sb-image-grid")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "canvas.storyboard.expandImages" }));
		expect(container.querySelector(".otv-sb-image-grid")).toBeTruthy();

		expect(screen.queryByTestId("storyboard-inspect-panel")).toBeNull();
		fireEvent.click(screen.getByTestId("storyboard-inspect-toggle"));
		const inspect = screen.getByTestId("storyboard-inspect-panel");
		expect(inspect.className).toContain("otv-sb-inspect");
		expect(inspect.textContent).toContain("canvas.storyboard.inspectClips 2");
		expect(inspect.textContent).toContain("canvas.storyboard.inspectSubtitles 1");
		const chips = Array.from(inspect.querySelectorAll(".otv-sb-inspect-chip")).map((chip) => chip.textContent);
		expect(chips).toContain("img-model");
		expect(chips).toContain("vid-model");
		expect(chips).toContain("9:16");
		expect(chips).toContain("shot.png");
		expect(chips.length).toBeLessThanOrEqual(6);
		fireEvent.click(screen.getByTestId("storyboard-inspect-toggle"));
		expect(screen.queryByTestId("storyboard-inspect-panel")).toBeNull();

		expect(screen.getByTestId("storyboard-back-to-canvas")).toBeTruthy();
		expect(screen.getByTestId("storyboard-open-interactive-btn")).toBeTruthy();
		fireEvent.click(screen.getByTestId("storyboard-card-img1"));
		expect(container.querySelector(".otv-sb-split")).toBeTruthy();
		expect(container.querySelector(".otv-sb-overview")).toBeNull();
		fireEvent.click(screen.getByTitle("canvas.storyboard.closePreview"));
		expect(container.querySelector(".otv-sb-overview")).toBeTruthy();
	});

	it("switches sort mode and direction from the topbar sort menu", () => {
		const mediaNodes: ContentNode[] = [
			{
				id: "older",
				kind: "image-generator",
				name: "Older image",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-older" },
			},
			{
				id: "newer",
				kind: "image-generator",
				name: "Newer image",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-newer" },
			},
		];
		const assets = [
			{ id: "asset-older", kind: "image" as const, name: "older.png", mimeType: "image/png", createdAt: "2026-01-01T00:00:00.000Z" },
			{ id: "asset-newer", kind: "image" as const, name: "newer.png", mimeType: "image/png", createdAt: "2026-02-01T00:00:00.000Z" },
		];
		const previews = new Map([
			["asset-older", "data:image/png;base64,AA=="],
			["asset-newer", "data:image/png;base64,BB=="],
		]);
		render(<StoryboardView nodes={mediaNodes} assets={assets} assetPreviewUrls={previews} />);

		const cardTitles = () =>
			Array.from(document.querySelectorAll('[data-testid^="storyboard-card-"]')).map((card) => card.textContent);
		expect(cardTitles()[0]).toContain("Older image");

		fireEvent.click(screen.getByTitle("canvas.storyboard.sort"));
		expect(screen.getByTestId("storyboard-sort-menu")).toBeTruthy();
		fireEvent.click(screen.getByTestId("storyboard-sort-newest"));
		expect(cardTitles()[0]).toContain("Newer image");

		fireEvent.click(screen.getByTitle("canvas.storyboard.sort"));
		fireEvent.click(screen.getByTestId("storyboard-sort-direction"));
		expect(cardTitles()[0]).toContain("Older image");
		fireEvent.click(screen.getByTestId("storyboard-sort-name"));
		expect(cardTitles()[0]).toContain("Newer image");
	});

	it("renames a node title on Enter/blur and exposes subtitle meta and video thumbnail markup", () => {
		const onRenameNode = vi.fn();
		const mediaNodes: ContentNode[] = [
			{
				id: "vid-meta",
				kind: "video-generator",
				name: "Rain clip",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-v", modelId: "seedance-2" },
			},
		];
		const assets = [
			{
				id: "asset-v",
				kind: "video" as const,
				name: "rain.mp4",
				mimeType: "video/mp4",
				width: 1920,
				height: 1080,
				duration: 8.5,
				createdAt: "2026-01-01T00:00:00.000Z",
			},
		];
		const previews = new Map([["asset-v", "blob:rain"]]);
		render(
			<StoryboardView
				nodes={mediaNodes}
				assets={assets}
				assetPreviewUrls={previews}
				onRenameNode={onRenameNode}
			/>,
		);

		const card = screen.getByTestId("storyboard-card-vid-meta");
		const video = card.querySelector("video");
		expect(video?.muted).toBe(true);
		expect(video?.hasAttribute("playsinline")).toBe(true);
		expect(video?.getAttribute("preload")).toBe("metadata");
		expect(card.querySelector(".otv-sb-play-badge")).toBeTruthy();
		expect(card.querySelector(".otv-sb-media-pill-tr")?.textContent).toBe("8.5秒");
		expect(card.querySelector(".otv-sb-media-pill-bl")?.textContent).toContain("1920 × 1080");

		fireEvent.click(card);
		const subtitle = screen.getByTestId("storyboard-detail-subtitle");
		expect(subtitle.textContent).toContain("seedance-2");
		expect(subtitle.textContent).toContain("1920 × 1080");
		expect(subtitle.textContent).toContain("8.5秒");

		const titleInput = screen.getByTestId("storyboard-title-input") as HTMLInputElement;
		expect(titleInput.className).toContain("otv-sb-detail-title-input");
		fireEvent.change(titleInput, { target: { value: "Renamed clip" } });
		fireEvent.keyDown(titleInput, { key: "Enter" });
		fireEvent.blur(titleInput);
		expect(onRenameNode).toHaveBeenCalledWith("vid-meta", "Renamed clip");
	});

	it("exposes more-menu actions for locate, download, duplicate and delete", () => {
		const onFocusNode = vi.fn();
		const onDuplicateNode = vi.fn();
		const onDeleteNode = vi.fn();
		const previews = new Map([["asset-1", "data:image/png;base64,AA=="]]);
		render(
			<StoryboardView
				nodes={nodes()}
				assetPreviewUrls={previews}
				onFocusNode={onFocusNode}
				onDuplicateNode={onDuplicateNode}
				onDeleteNode={onDeleteNode}
			/>,
		);
		fireEvent.click(screen.getByTestId("storyboard-card-img1"));
		fireEvent.click(screen.getByTestId("storyboard-more-btn"));
		const menu = screen.getByTestId("storyboard-more-menu");
		expect(menu.className).toContain("otv-sb-popover-menu");
		expect(menu.querySelectorAll(".otv-sb-menu-item").length).toBeGreaterThanOrEqual(4);
		const items = menu.querySelectorAll(".otv-sb-menu-item");
		fireEvent.click(items[0]!);
		expect(onFocusNode).toHaveBeenCalledWith("img1");

		fireEvent.click(screen.getByTestId("storyboard-more-btn"));
		fireEvent.click(screen.getByTestId("storyboard-more-menu").querySelectorAll(".otv-sb-menu-item")[2]!);
		expect(onDuplicateNode).toHaveBeenCalledWith("img1");

		fireEvent.click(screen.getByTestId("storyboard-more-btn"));
		fireEvent.click(screen.getByTestId("storyboard-more-menu").querySelectorAll(".otv-sb-menu-item")[3]!);
		expect(onDeleteNode).toHaveBeenCalledWith("img1");
	});

	it("shows generating overlay, failure banner and audio preview with clock duration", () => {
		const mediaNodes: ContentNode[] = [
			{
				id: "running-img",
				kind: "image-generator",
				name: "Generating image",
				position: { x: 0, y: 0 },
				status: "running",
				data: { assetId: "asset-run" },
			},
			{
				id: "failed-img",
				kind: "image-generator",
				name: "Failed image",
				position: { x: 0, y: 0 },
				status: "failed",
				data: { assetId: "asset-fail" },
			},
			{
				id: "audio-1",
				kind: "audio-generator",
				name: "Voiceover",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-audio" },
			},
		];
		const assets = [
			{ id: "asset-run", kind: "image" as const, name: "run.png", mimeType: "image/png", createdAt: "2026-01-01T00:00:00.000Z" },
			{ id: "asset-fail", kind: "image" as const, name: "fail.png", mimeType: "image/png", createdAt: "2026-01-01T00:00:00.000Z" },
			{
				id: "asset-audio",
				kind: "audio" as const,
				name: "voice.mp3",
				mimeType: "audio/mpeg",
				duration: 65,
				createdAt: "2026-01-01T00:00:00.000Z",
			},
		];
		const previews = new Map([
			["asset-run", "data:image/png;base64,AA=="],
			["asset-fail", "data:image/png;base64,BB=="],
			["asset-audio", "blob:voice"],
		]);
		const { container } = render(<StoryboardView nodes={mediaNodes} assets={assets} assetPreviewUrls={previews} />);
		expect(screen.getByText("01:05")).toBeTruthy();

		fireEvent.click(screen.getByTestId("storyboard-card-running-img"));
		expect(container.querySelector(".otv-sb-generating-overlay")?.getAttribute("role")).toBe("status");
		fireEvent.click(screen.getByTitle("canvas.storyboard.closePreview"));

		fireEvent.click(screen.getByTestId("storyboard-card-failed-img"));
		expect(container.querySelector(".otv-sb-status-banner")?.getAttribute("role")).toBe("alert");

		fireEvent.click(screen.getByText("Voiceover"));
		const audioStage = container.querySelector(".otv-sb-preview-stage .otv-sb-audio-stage");
		expect(audioStage).toBeTruthy();
		expect(audioStage?.querySelectorAll(".otv-sb-waveform-bar")).toHaveLength(48);
		expect(audioStage?.querySelector(".otv-sb-audio-play-btn")).toBeTruthy();
		expect(audioStage?.querySelector('audio[src="blob:voice"]')).toBeTruthy();
	});

	it("renders the final-video button with loading state and subtitle toggle", async () => {
		const boardNodes: ContentNode[] = [
			{
				id: "final-node",
				kind: "editor",
				name: "Final cut",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "asset-final" },
			},
		];
		const assets = [
			{ id: "asset-final", kind: "video" as const, name: "final.mp4", mimeType: "video/mp4", duration: 8, createdAt: "2026-01-01T00:00:00.000Z" },
		];
		const previews = new Map([["asset-final", "blob:final"]]);
		const timeline = {
			tracks: [
				{
					id: "video-1",
					kind: "video" as const,
					clips: [{ id: "clip-1", trackId: "video-1", assetId: "asset-final", start: 0, duration: 8, sourceIn: 0, speed: 1 }],
				},
			],
		};
		let release: (() => void) | undefined;
		const onRenderStoryboard = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					release = resolve;
				}),
		);
		render(
			<StoryboardView
				nodes={boardNodes}
				assets={assets}
				assetPreviewUrls={previews}
				timeline={timeline}
				onRenderStoryboard={onRenderStoryboard}
			/>,
		);
		fireEvent.click(screen.getByTestId("storyboard-inspect-toggle"));
		const toggle = screen.getByTestId("storyboard-include-subtitles");
		expect(toggle.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-pressed")).toBe("false");

		const renderButton = screen.getByTestId("storyboard-render-final") as HTMLButtonElement;
		expect(renderButton.disabled).toBe(false);
		fireEvent.click(renderButton);
		expect(onRenderStoryboard).toHaveBeenCalledWith({ withSubtitles: false });
		expect(renderButton.disabled).toBe(true);
		expect(renderButton.textContent).toContain("canvas.storyboard.rendering");
		release?.();
		await waitFor(() => expect(renderButton.disabled).toBe(false));

		expect(screen.getByTestId("storyboard-inspect-panel")).toBeTruthy();
		expect(screen.getByTestId("storyboard-inspect-ready")).toBeTruthy();
	});

	it("disables one-click render when there are no video clips", () => {
		render(
			<StoryboardView
				nodes={[]}
				assetPreviewUrls={new Map()}
				onRenderStoryboard={vi.fn(async () => undefined)}
			/>,
		);
		fireEvent.click(screen.getByTestId("storyboard-inspect-toggle"));
		expect((screen.getByTestId("storyboard-render-final") as HTMLButtonElement).disabled).toBe(true);
	});

	it("applies consistency aspect ratio and model through onApplyConsistency", async () => {
		const boardNodes: ContentNode[] = [
			{
				id: "img-a",
				kind: "image-generator",
				name: "Image A",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "a", providerId: "p1", modelId: "m1" },
			},
			{
				id: "vid-b",
				kind: "video-generator",
				name: "Video B",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "b", providerId: "p2", modelId: "m2" },
			},
		];
		const assets = [
			{ id: "a", kind: "image" as const, name: "a.png", mimeType: "image/png", createdAt: "2026-01-01T00:00:00.000Z" },
			{ id: "b", kind: "video" as const, name: "b.mp4", mimeType: "video/mp4", createdAt: "2026-01-01T00:00:00.000Z" },
		];
		const previews = new Map([
			["a", "blob:a"],
			["b", "blob:b"],
		]);
		const onApplyConsistency = vi.fn(async () => undefined);
		render(
			<StoryboardView
				nodes={boardNodes}
				assets={assets}
				assetPreviewUrls={previews}
				onApplyConsistency={onApplyConsistency}
			/>,
		);
		fireEvent.click(screen.getByTestId("storyboard-inspect-toggle"));
		const applyButton = screen.getByTestId("storyboard-apply-consistency") as HTMLButtonElement;
		expect(applyButton.disabled).toBe(true);

		fireEvent.click(screen.getByRole("button", { name: "9:16" }));
		const select = screen.getByTestId("storyboard-consistency-model") as HTMLSelectElement;
		const modelOption = Array.from(select.options).find((option) => option.textContent === "m2");
		expect(modelOption).toBeTruthy();
		fireEvent.change(select, { target: { value: modelOption!.value } });
		expect(applyButton.disabled).toBe(false);
		fireEvent.click(applyButton);
		await waitFor(() =>
			expect(onApplyConsistency).toHaveBeenCalledWith({
				aspectRatio: "9:16",
				providerId: "p2",
				modelId: "m2",
			}),
		);
		expect(screen.getByTestId("storyboard-consistency-message").textContent).toBe(
			"canvas.storyboard.consistencyApplied",
		);
		const chips = Array.from(document.querySelectorAll(".otv-sb-inspect-chip")).map((chip) => chip.textContent);
		expect(chips).toContain("m1");
		expect(chips).toContain("m2");
	});

	it("renders the inspection panel stats, pending lists and locate/open actions", () => {
		const boardNodes: ContentNode[] = [
			{
				id: "idle-node",
				kind: "image-generator",
				name: "Idle node",
				position: { x: 0, y: 0 },
				status: "idle",
				data: {},
			},
			{
				id: "failed-node",
				kind: "image-generator",
				name: "Failed node",
				position: { x: 0, y: 0 },
				status: "failed",
				data: { assetId: "failed-asset" },
			},
			{
				id: "video-node",
				kind: "video-generator",
				name: "Loose video",
				position: { x: 0, y: 0 },
				status: "succeeded",
				data: { assetId: "loose-video" },
			},
		];
		const assets = [
			{ id: "failed-asset", kind: "image" as const, name: "fail.png", mimeType: "image/png", createdAt: "2026-01-01T00:00:00.000Z" },
			{ id: "loose-video", kind: "video" as const, name: "loose.mp4", mimeType: "video/mp4", createdAt: "2026-01-01T00:00:00.000Z" },
		];
		const previews = new Map([
			["failed-asset", "blob:fail"],
			["loose-video", "blob:loose"],
		]);
		const onFocusNode = vi.fn();
		const { container } = render(
			<StoryboardView
				nodes={boardNodes}
				assets={assets}
				assetPreviewUrls={previews}
				onFocusNode={onFocusNode}
			/>,
		);
		fireEvent.click(screen.getByTestId("storyboard-inspect-toggle"));
		const panel = screen.getByTestId("storyboard-inspect-panel");
		expect(panel.className).toContain("otv-sb-inspect");
		expect(panel.textContent).toContain("canvas.storyboard.inspectEmptyGenerators");
		expect(panel.textContent).toContain("canvas.storyboard.inspectFailedNodes");
		expect(panel.textContent).toContain("canvas.storyboard.inspectUnusedVideos");
		expect(panel.textContent).toContain("Idle node");
		expect(panel.textContent).toContain("Failed node");
		expect(panel.textContent).toContain("Loose video");
		const locateButtons = screen.getAllByRole("button", { name: "canvas.storyboard.inspectLocate" });
		fireEvent.click(locateButtons[0]!);
		expect(onFocusNode).toHaveBeenCalledWith("idle-node");
		fireEvent.click(screen.getByRole("button", { name: "canvas.storyboard.inspectOpen" }));
		expect(container.querySelector(".otv-sb-split")).toBeTruthy();
	});
});
