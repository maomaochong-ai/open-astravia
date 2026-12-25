// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { EditorPreviewMonitor } from "../src/timeline/EditorPreviewMonitor";
import { createContentProject } from "../src/project/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

beforeAll(() => {
	HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
	HTMLMediaElement.prototype.pause = vi.fn();
});

function createProject() {
	const project = createContentProject("C:/project");
	project.assets = [
		{
			id: "asset-video",
			kind: "video",
			name: "clip.mp4",
			mimeType: "video/mp4",
			createdAt: "2026-01-01T00:00:00.000Z",
		},
	];
	project.timeline.tracks[0]!.clips = [
		{
			id: "clip-1",
			trackId: "video-1",
			assetId: "asset-video",
			start: 0,
			duration: 5,
			sourceIn: 0,
			speed: 1,
			brightness: 0.1,
			contrast: 1.2,
			saturation: 1.3,
		},
	];
	return project;
}

function renderMonitor(overrides: Partial<Parameters<typeof EditorPreviewMonitor>[0]> = {}) {
	const props = {
		project: createProject(),
		previewUrls: new Map([["asset-video", "/media/clip.mp4"]]),
		playhead: 1.5,
		duration: 5,
		playing: false,
		onTogglePlay: vi.fn(),
		onSeek: vi.fn(),
		fps: 30,
		stageLabel: "16:9",
		resolutionLabel: "1080P",
		subtitleCues: [{ startMs: 1000, endMs: 2000, text: "Hello world" }],
		subtitlePreset: "cinema" as const,
		subtitleStyle: { fontSize: 52, color: "#f8fafc", outlineColor: "#111827", alignment: "bottom" as const },
		previewFilter: "brightness(1.1) contrast(1.2) saturate(1.3)",
		...overrides,
	};
	return { ...render(<EditorPreviewMonitor {...props} />), props };
}

describe("EditorPreviewMonitor", () => {
	afterEach(cleanup);

	it("renders the upstream monitor stage structure, badge, timecode and subtitle overlay", () => {
		const { container } = renderMonitor();
		expect(container.querySelector(".otv-ve-monitor")).toBeTruthy();
		expect(container.querySelector(".otv-ve-stage-viewport")).toBeTruthy();
		expect(container.querySelector(".otv-ve-stage-bounds")).toBeTruthy();
		const frame = container.querySelector(".otv-ve-stage-frame") as HTMLElement;
		expect(frame).toBeTruthy();
		expect(frame.getAttribute("data-preview-frame")).toBe("16:9");
		expect(container.querySelector(".otv-ve-stage-badge")?.textContent).toBe("16:9 · 1080P");
		expect(container.querySelector("video")?.getAttribute("style")).toContain("brightness(1.1)");
		expect(screen.getByTestId("preview-timecode-now").textContent).toBe("00:01:15");
		expect(screen.getByTestId("preview-timecode-total").textContent).toBe("00:05:00");
		const cue = container.querySelector(".otv-ve-subtitle-overlay .otv-ve-subtitle-cue.style-cinema");
		expect(cue?.textContent).toBe("Hello world");
	});

	it("toggles playback from the stage click and routes transport controls", () => {
		const { container, props } = renderMonitor();
		fireEvent.click(container.querySelector(".otv-ve-stage-viewport")!);
		expect(props.onTogglePlay).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTestId("preview-play-toggle"));
		expect(props.onTogglePlay).toHaveBeenCalledTimes(2);

		fireEvent.click(screen.getByTestId("preview-jump-start"));
		expect(props.onSeek).toHaveBeenLastCalledWith(0);
		fireEvent.click(screen.getByTestId("preview-step-forward"));
		expect(props.onSeek).toHaveBeenLastCalledWith(1.5 + 1 / 30);
		fireEvent.click(screen.getByTestId("preview-step-back"));
		expect(props.onSeek).toHaveBeenLastCalledWith(1.5 - 1 / 30);
		fireEvent.click(screen.getByTestId("preview-jump-end"));
		expect(props.onSeek).toHaveBeenLastCalledWith(5);
	});

	it("toggles unified mute state on the preview media", () => {
		const { container } = renderMonitor();
		const video = container.querySelector("video") as HTMLVideoElement;
		expect(video.muted).toBe(false);
		fireEvent.click(screen.getByTestId("preview-mute"));
		expect(screen.getByTestId("preview-mute").getAttribute("aria-pressed")).toBe("true");
		expect((container.querySelector("video") as HTMLVideoElement).muted).toBe(true);
	});

	it("shows a retry overlay on media error and reloads with a retry param", () => {
		const { container } = renderMonitor();
		fireEvent.error(container.querySelector("video")!);
		expect(screen.getByTestId("preview-error").textContent).toContain("node.media.loadFailed");
		fireEvent.click(screen.getByTestId("preview-retry"));
		expect(screen.queryByTestId("preview-error")).toBeNull();
		expect(container.querySelector("video")?.getAttribute("src")).toBe("/media/clip.mp4?retry=1");
	});

	it("renders the empty state when no clips or preview urls exist", () => {
		const project = createContentProject("C:/project");
		const { container } = renderMonitor({ project, previewUrls: new Map() });
		expect(container.querySelector(".otv-ve-stage-empty")?.textContent).toContain("preview.placeholder");
		expect(screen.getByTestId("preview-timecode-now").textContent).toBe("00:01:15");
	});
});
