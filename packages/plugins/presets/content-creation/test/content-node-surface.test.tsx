// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentNodeSurface, GENERATION_ERROR_KEYS } from "../src/node/ContentNodeSurface";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ locale: "en", t: (key: string) => key }),
}));

vi.mock("@astravia-org/ui", () => ({
	Spin: ({ label }: { label?: string }) => <span data-testid="spin">{label}</span>,
	Slider: ({ "aria-label": ariaLabel, className }: { "aria-label"?: string; className?: string }) => (
		<span data-slider aria-label={ariaLabel} className={className} />
	),
}));

describe("ContentNodeSurface", () => {
	it("renders an aspect-ratio placeholder before generation", () => {
		const markup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="image-generator"
				status="idle"
				data={{ aspectRatio: "1:1" }}
				descriptionKey="node.description.image-generator"
			/>,
		);

		expect(markup).toContain("cc-media-empty cc-media-empty-rich");
		expect(markup).toContain("cc-empty-stage-center");
		expect(markup).toContain("cc-empty-stage-glyph");
		expect(markup).toContain("cc-empty-try-section");
		expect(markup).toContain("node.empty.try.kicker");
		expect(markup).toContain("node.image.mode.imageToImage");
		expect(markup).toContain('data-active="false"');
		expect(markup).not.toContain("node.image.mode.upscale");
		expect(markup).not.toContain("cc-empty-stage-desc");
		expect(markup).not.toContain("node.description.image-generator");
		expect(markup).not.toContain("border-dashed");
	});

	it("renders generated media as the primary canvas content", () => {
		const markup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="image-generator"
				status="succeeded"
				data={{ assetId: "asset" }}
				descriptionKey="node.description.image-generator"
				assetUrl="data:image/png;base64,AA=="
				assetKind="image"
			/>,
		);

		expect(markup).toContain("<img");
		expect(markup).toContain("data:image/png;base64,AA==");
		expect(markup).not.toContain("border-dashed");
	});

	it("uses custom video controls while keeping the video surface draggable", () => {
		const markup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="video-generator"
				status="succeeded"
				data={{ assetId: "video" }}
				descriptionKey="node.description.video-generator"
				assetUrl="data:video/mp4;base64,AAAA"
				assetKind="video"
			/>,
		);

		expect(markup).toContain("<video");
		expect(markup).toContain('preload="metadata"');
		expect(markup).not.toContain(" controls=");
		expect(markup).toContain("cc-video-stage");
		expect(markup).not.toContain('pointer-events-none"');
		expect(markup).toContain("data-content-video-controls");
		expect(markup).toContain("cc-video-hud-time");
		expect(markup).toContain("cc-video-hud-scrubber");
	});

	it("renders the prompt optimization as an upstream output-note block", () => {
		const { container } = render(
			<ContentNodeSurface
				kind="prompt"
				status="succeeded"
				data={{
					prompt: "rainy rooftop",
					promptOptimization: { text: "optimized wording", modelKey: "m", createdAt: "2026-01-01T00:00:00.000Z" },
				}}
				descriptionKey="node.description.prompt"
			/>,
		);
		const note = container.querySelector(".cc-node-output-note") as HTMLElement;
		expect(note).toBeTruthy();
		expect(note.textContent).toContain("optimized wording");
		// The textarea stays the primary editable body (upstream TextNode) and shows the original prompt.
		const textarea = container.querySelector("textarea.cc-node-clean-textarea") as HTMLTextAreaElement;
		expect(textarea).toBeTruthy();
		expect(textarea.value).toBe("rainy rooftop");
	});

	it("hides the optimization note when it matches the prompt", () => {
		const { container } = render(
			<ContentNodeSurface
				kind="prompt"
				status="succeeded"
				data={{
					prompt: "optimized wording",
					promptOptimization: { text: "optimized wording", modelKey: "m", createdAt: "2026-01-01T00:00:00.000Z" },
				}}
				descriptionKey="node.description.prompt"
			/>,
		);
		expect(container.querySelector(".cc-node-output-note")).toBeNull();
	});

	it("shows a themed busy overlay while generating", () => {
		const markup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="image-generator"
				status="running"
				data={{ aspectRatio: "1:1" }}
				descriptionKey="node.description.image-generator"
				job={{
					id: "j1",
					nodeId: "n1",
					provider: "openai",
					model: "m",
					status: "running",
					progress: 0.4,
					createdAt: "",
					updatedAt: "",
				}}
			/>,
		);

		expect(markup).toContain("action.generating");
		expect(markup).toContain("job.progress");
		expect(markup).toContain("cc-node-generation-overlay");
		expect(markup).not.toContain("bg-background/45");
	});

	it("leaves the node error strip to the card shell and keeps the error key mapping", () => {
		const markup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="image-generator"
				status="failed"
				data={{ assetId: "asset" }}
				descriptionKey="node.description.image-generator"
				job={{
					id: "j2",
					nodeId: "n1",
					provider: "openai",
					model: "m",
					status: "failed",
					progress: 0,
					error: "provider failed",
					createdAt: "",
					updatedAt: "",
				}}
			/>,
		);

		expect(markup).not.toContain("cc-node-error-strip");
		expect(GENERATION_ERROR_KEYS["quota-exhausted"]).toBe("job.error.quotaExhausted");
	});

	it("shows image upscale row only when the model exposes it and marks the active mode", () => {
		const markup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="image-generator"
				status="idle"
				data={{ modeId: "image-to-image" }}
				descriptionKey="node.description.image-generator"
				imageUpscaleAvailable
			/>,
		);
		expect(markup).toContain("node.image.mode.imageToImage");
		expect(markup).toContain("node.image.mode.upscale");
		expect(markup).toContain('data-active="true"');
	});

	it("ships model-agnostic billing and auth error copy in both locales", async () => {
		const { readFileSync } = await import("node:fs");
		const read = (locale: "zh" | "en") =>
			JSON.parse(readFileSync(`locales/${locale}.json`, "utf8")) as Record<string, string>;
		const zh = read("zh");
		const en = read("en");

		expect(zh["job.error.quotaExhausted"]).toContain("欠费");
		expect(zh["job.error.quotaExhausted"]).toContain("模型");
		expect(zh["job.error.unauthenticated"]).not.toContain("请先登录");
		expect(en["job.error.quotaExhausted"]).toContain("overdue balance");
		expect(en["job.error.unauthenticated"]).not.toContain("Sign in");
	});

	it("renders prompt reference assets as upstream input chips", () => {
		const markup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="prompt"
				status="idle"
				data={{ prompt: "A rainy street" }}
				descriptionKey="node.description.prompt"
				referenceAssets={[
					{
						id: "a1",
						blobId: "b1",
						kind: "image",
						name: "Cover",
						mimeType: "image/png",
						createdAt: "2026-01-01T00:00:00.000Z",
					},
				]}
			/>,
		);

		expect(markup).toContain("cc-node-inputs-strip");
		expect(markup).toContain("cc-node-input-chip");
		expect(markup).toContain("Cover");
	});

	it("keeps large asset collections compact on the canvas", () => {
		const assets = Array.from({ length: 8 }, (_, index) => ({
			id: `asset-${index}`,
			blobId: `asset-${index}`,
			kind: "image" as const,
			name: `Asset ${index}`,
			mimeType: "image/png",
			previewUrl: `data:image/png;base64,${index}`,
			createdAt: "2026-01-01T00:00:00.000Z",
		}));
		const markup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="asset"
				status="idle"
				data={{ assetIds: assets.map((asset) => asset.id) }}
				descriptionKey="node.description.asset"
				assets={assets}
			/>,
		);

		expect(markup.match(/<img/g)).toHaveLength(3);
		expect(markup).toContain("assetNode.more");
	});

	afterEach(cleanup);

	it("shows a retry overlay when an image fails to load and reloads with a retry param", () => {
		const { container } = render(
			<ContentNodeSurface
				kind="image-generator"
				status="succeeded"
				data={{ assetId: "asset" }}
				descriptionKey="node.description.image-generator"
				assetUrl="/assets/result.png"
				assetKind="image"
			/>,
		);
		const image = container.querySelector("img") as HTMLImageElement;
		expect(image.getAttribute("src")).toBe("/assets/result.png");
		fireEvent.error(image);
		const overlay = container.querySelector(".cc-recoverable-media");
		expect(overlay).toBeTruthy();
		expect(overlay?.textContent).toContain("node.media.loadFailed");
		const retry = screen.getByRole("button", { name: "node.media.retry" });
		fireEvent.click(retry);
		expect(container.querySelector(".cc-recoverable-media")).toBeNull();
		const reloaded = container.querySelector("img") as HTMLImageElement;
		expect(reloaded.getAttribute("src")).toBe("/assets/result.png?retry=1");
	});

	it("opens the media lightbox callback on double click of image and video stages", () => {
		const onOpen = vi.fn();
		const image = render(
			<ContentNodeSurface
				kind="image-generator"
				status="succeeded"
				data={{ assetId: "asset" }}
				descriptionKey="node.description.image-generator"
				assetUrl="/assets/result.png"
				assetKind="image"
				onOpenMediaPreview={onOpen}
			/>,
		);
		fireEvent.doubleClick(image.container.querySelector(".cc-media-stage")!);
		expect(onOpen).toHaveBeenCalledTimes(1);
		cleanup();
		const onOpenVideo = vi.fn();
		const video = render(
			<ContentNodeSurface
				kind="video-generator"
				status="succeeded"
				data={{ assetId: "video" }}
				descriptionKey="node.description.video-generator"
				assetUrl="/assets/clip.mp4"
				assetKind="video"
				onOpenMediaPreview={onOpenVideo}
			/>,
		);
		fireEvent.doubleClick(video.container.querySelector(".cc-media-stage")!);
		expect(onOpenVideo).toHaveBeenCalledTimes(1);
	});

	it("renders the upstream waveform audio player instead of native audio controls", () => {
		const { container } = render(
			<ContentNodeSurface
				kind="audio-generator"
				status="succeeded"
				data={{ assetId: "audio" }}
				descriptionKey="node.description.audio-generator"
				assetUrl="/assets/voice.mp3"
				assetKind="audio"
			/>,
		);
		const audio = container.querySelector("audio") as HTMLAudioElement;
		expect(audio).toBeTruthy();
		expect(audio.hasAttribute("controls")).toBe(false);
		expect(container.querySelector(".cc-audio-player")).toBeTruthy();
		expect(container.querySelector(".cc-audio-play-btn")).toBeTruthy();
		expect(container.querySelector(".cc-audio-wave-wrap")).toBeTruthy();
		expect(container.querySelector(".cc-audio-wave-bars")).toBeTruthy();
		expect(container.querySelectorAll(".cc-audio-bar")).toHaveLength(16);
		expect(container.querySelector(".cc-audio-scrubber")).toBeTruthy();
		expect(container.querySelector(".cc-audio-time")).toBeTruthy();
		// Upstream shows the mute control only once metadata has loaded.
		expect(container.querySelector(".cc-audio-mute-btn")).toBeNull();
		fireEvent.loadedMetadata(audio);
		expect(container.querySelector(".cc-audio-mute-btn")).toBeTruthy();
	});

	it("shows a retry overlay when audio fails and reloads with a retry param", () => {
		const { container } = render(
			<ContentNodeSurface
				kind="audio-generator"
				status="succeeded"
				data={{ assetId: "audio" }}
				descriptionKey="node.description.audio-generator"
				assetUrl="/assets/voice.mp3"
				assetKind="audio"
			/>,
		);
		const audio = container.querySelector("audio") as HTMLAudioElement;
		expect(audio.getAttribute("src")).toBe("/assets/voice.mp3");
		fireEvent.error(audio);
		const overlay = container.querySelector(".cc-recoverable-media");
		expect(overlay).toBeTruthy();
		expect(overlay?.textContent).toContain("node.media.loadFailed");
		fireEvent.click(screen.getByRole("button", { name: "node.media.retry" }));
		expect(container.querySelector(".cc-recoverable-media")).toBeNull();
		const reloaded = container.querySelector("audio") as HTMLAudioElement;
		expect(reloaded.getAttribute("src")).toBe("/assets/voice.mp3?retry=1");
	});

	it("renders the prompt text empty state with four executable tries", () => {
		const onApply = vi.fn();
		const { container } = render(
			<ContentNodeSurface
				kind="prompt"
				status="idle"
				data={{}}
				descriptionKey="node.description.prompt"
				onApplyPromptSuggestion={onApply}
			/>,
		);
		expect(container.querySelector(".cc-media-empty-rich.cc-text-empty-rich")).toBeTruthy();
		const rows = container.querySelectorAll(".cc-empty-try-row");
		expect(rows).toHaveLength(4);
		fireEvent.click(rows[1]!);
		expect(onApply).toHaveBeenCalledWith("node.empty.starter.video");
		expect(container.querySelector("textarea.cc-node-clean-textarea")).toBeTruthy();
	});

	it("returns to the prompt empty state when leaving an empty inline editor", () => {
		const { container } = render(
			<ContentNodeSurface
				kind="prompt"
				status="idle"
				data={{}}
				descriptionKey="node.description.prompt"
			/>,
		);
		fireEvent.click(container.querySelectorAll(".cc-empty-try-row")[0]!);
		const textarea = container.querySelector("textarea.cc-node-clean-textarea") as HTMLTextAreaElement;
		expect(textarea).toBeTruthy();
		fireEvent.blur(textarea);
		expect(container.querySelector("textarea.cc-node-clean-textarea")).toBeNull();
		expect(container.querySelectorAll(".cc-empty-try-row")).toHaveLength(4);
	});

	it("renders prompt content as an inline editable textarea", () => {
		const onApply = vi.fn();
		const { container } = render(
			<ContentNodeSurface
				kind="prompt"
				status="idle"
				data={{ prompt: "A rainy street" }}
				descriptionKey="node.description.prompt"
				onApplyPromptSuggestion={onApply}
			/>,
		);
		const textarea = container.querySelector("textarea.cc-node-clean-textarea") as HTMLTextAreaElement;
		expect(textarea).toBeTruthy();
		expect(textarea.value).toBe("A rainy street");
		expect(textarea.rows).toBe(5);
		fireEvent.change(textarea, { target: { value: "Updated prompt" } });
		fireEvent.blur(textarea);
		expect(onApply).toHaveBeenCalledWith("Updated prompt");
	});

	it("waits for the node to approach the viewport before mounting remote media", async () => {
		const callbacks: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
		class FakeIntersectionObserver {
			constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
				callbacks.push(cb);
			}
			observe() {}
			disconnect() {}
		}
		vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
		try {
			const { container } = render(
				<ContentNodeSurface
					kind="video-generator"
					status="succeeded"
					data={{ assetId: "video" }}
					descriptionKey="node.description.video-generator"
					assetUrl="https://cdn.example/clip.mp4"
					assetKind="video"
				/>,
			);
			expect(container.querySelector("video")).toBeNull();
			expect(callbacks).toHaveLength(1);
			callbacks[0]!([{ isIntersecting: true }]);
			await waitFor(() => expect(callbacks.length).toBeGreaterThan(1));
			callbacks[1]!([{ isIntersecting: true }]);
			await waitFor(() => expect(container.querySelector("video")).toBeTruthy());
			expect(container.querySelector("video")?.getAttribute("src")).toBe("https://cdn.example/clip.mp4");
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("renders rich empty states for video and audio generators", () => {
		const videoMarkup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="video-generator"
				status="idle"
				data={{}}
				descriptionKey="node.description.video-generator"
			/>,
		);
		expect(videoMarkup).toContain("cc-media-empty cc-media-empty-rich");
		expect(videoMarkup).toContain("node.video.mode.firstLast");
		expect(videoMarkup).not.toContain("cc-empty-stage-desc");
		const audioMarkup = renderToStaticMarkup(
			<ContentNodeSurface
				kind="audio-generator"
				status="idle"
				data={{ prompt: "Narrate the scene" }}
				descriptionKey="node.description.audio-generator"
			/>,
		);
		expect(audioMarkup).toContain("cc-audio-empty-rich");
		expect(audioMarkup).toContain("node.audio.mode.tts");
		expect(audioMarkup).not.toContain("cc-empty-stage-desc");
		expect(audioMarkup).toContain("cc-media-empty-prompt");
		expect(audioMarkup).toContain("Narrate the scene");
	});
});
