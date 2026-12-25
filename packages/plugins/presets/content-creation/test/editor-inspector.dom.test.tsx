// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorInspector, type EditorInspectorProps } from "../src/studio/EditorInspector";
import { createContentProject } from "../src/project/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key), locale: "zh" }),
}));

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
		{
			id: "asset-audio",
			kind: "audio",
			name: "voice.wav",
			mimeType: "audio/wav",
			createdAt: "2026-01-01T00:00:00.000Z",
		},
	];
	project.timeline.tracks[0]!.clips = [
		{
			id: "clip-v1",
			trackId: "video-1",
			assetId: "asset-video",
			start: 1,
			duration: 5,
			sourceIn: 2,
			speed: 1,
			volume: 1,
			muted: false,
			brightness: 0,
			contrast: 1,
			saturation: 1,
			transition: "none",
			transitionDuration: 0.5,
		},
	];
	project.timeline.tracks[1]!.clips = [
		{
			id: "clip-a1",
			trackId: "audio-1",
			assetId: "asset-audio",
			start: 1,
			duration: 4,
			sourceIn: 0,
			speed: 1,
			volume: 1,
			muted: false,
		},
	];
	return project;
}

function baseProps(overrides: Partial<EditorInspectorProps> = {}): EditorInspectorProps {
	return {
		project: createProject(),
		selection: null,
		cues: [
			{ startMs: 1000, endMs: 3000, text: "Hello" },
			{ startMs: 4000, endMs: 5000, text: "World" },
		],
		onCuesChange: vi.fn(),
		onClearSelection: vi.fn(),
		subtitlePreset: "classic",
		onSubtitlePresetChange: vi.fn(),
		onClipUpdate: vi.fn(),
		onSplitClip: vi.fn(),
		onDuplicateClip: vi.fn(),
		onDeleteClip: vi.fn(),
		keepOriginalAudio: true,
		exportSubtitles: true,
		fps: 30,
		resolution: "720p",
		aspect: "16:9",
		onExportSettingsChange: vi.fn(),
		subtitleStyle: { fontSize: 48, color: "#ffffff", outlineColor: "#000000", alignment: "bottom" },
		onSubtitleStyleChange: vi.fn(),
		...overrides,
	};
}

describe("EditorInspector (four branches)", () => {
	afterEach(cleanup);

	it("renders the subtitle inspector and edits text, preset, timing and deletion", () => {
		const props = baseProps({ selection: { kind: "subtitle", id: "0" } });
		render(<EditorInspector {...props} />);
		expect(screen.getByTestId("inspector-subtitle")).toBeTruthy();

		fireEvent.change(screen.getByTestId("inspector-subtitle-text"), { target: { value: "Updated line" } });
		expect(props.onCuesChange).toHaveBeenLastCalledWith([
			{ startMs: 1000, endMs: 3000, text: "Updated line" },
			{ startMs: 4000, endMs: 5000, text: "World" },
		]);

		fireEvent.click(screen.getByTestId("subtitle-preset-cinema"));
		expect(props.onSubtitlePresetChange).toHaveBeenCalledWith("cinema");
		fireEvent.click(screen.getByTestId("subtitle-apply-all"));
		expect(props.onSubtitlePresetChange).toHaveBeenCalledTimes(2);

		expect(screen.getByTestId("disclosure-subtitle-timing")).toBeTruthy();
		fireEvent.change(screen.getByTestId("inspector-subtitle-start"), { target: { value: "1.5" } });
		expect(props.onCuesChange).toHaveBeenLastCalledWith([
			{ startMs: 1500, endMs: 3000, text: "Hello" },
			{ startMs: 4000, endMs: 5000, text: "World" },
		]);

		fireEvent.click(screen.getByTestId("inspector-subtitle-delete"));
		expect(props.onCuesChange).toHaveBeenLastCalledWith([{ startMs: 4000, endMs: 5000, text: "World" }]);
		expect(props.onClearSelection).toHaveBeenCalledOnce();
	});

	it("renders the audio inspector and routes role, volume, mute and clip actions", () => {
		const props = baseProps({ selection: { kind: "clip", id: "clip-a1" } });
		render(<EditorInspector {...props} />);
		expect(screen.getByTestId("inspector-audio")).toBeTruthy();

		fireEvent.click(screen.getByTestId("inspector-track-role-bgm"));
		expect(props.onClipUpdate).toHaveBeenCalledWith("clip-a1", { trackId: "audio-2" });
		fireEvent.change(screen.getByTestId("inspector-clip-volume"), { target: { value: "150" } });
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-a1", { volume: 1.5 });
		fireEvent.click(screen.getByTestId("inspector-clip-muted"));
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-a1", { muted: true });
		fireEvent.click(screen.getByTestId("inspector-speed-1.5"));
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-a1", { speed: 1.5 });

		fireEvent.click(screen.getByTestId("inspector-clip-split"));
		expect(props.onSplitClip).toHaveBeenCalledWith("clip-a1", 1);
		fireEvent.click(screen.getByTestId("inspector-clip-duplicate"));
		expect(props.onDuplicateClip).toHaveBeenCalledWith("clip-a1");
		fireEvent.click(screen.getByTestId("inspector-clip-delete"));
		expect(props.onDeleteClip).toHaveBeenCalledWith("clip-a1");
		expect(props.onClearSelection).toHaveBeenCalledOnce();
	});

	it("renders the video inspector with transition, filters, color sliders and clip actions", () => {
		const props = baseProps({ selection: { kind: "clip", id: "clip-v1" } });
		render(<EditorInspector {...props} />);
		expect(screen.getByTestId("inspector-video")).toBeTruthy();
		expect((screen.getByTestId("inspector-clip-label") as HTMLInputElement).value).toBe("clip.mp4");
		expect((screen.getByTestId("inspector-clip-source-out") as HTMLInputElement).value).toBe("7");

		fireEvent.click(screen.getByTestId("inspector-speed-2"));
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-v1", { speed: 2 });
		fireEvent.change(screen.getByTestId("inspector-clip-transition"), { target: { value: "fade" } });
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-v1", { transition: "fade" });
		fireEvent.change(screen.getByTestId("inspector-clip-transition-duration"), { target: { value: "1.2" } });
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-v1", { transitionDuration: 1.2 });

		fireEvent.click(screen.getByTestId("inspector-filter-warm"));
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-v1", {
			brightness: 0.06,
			contrast: 1.05,
			saturation: 1.25,
		});
		expect(screen.getByTestId("disclosure-color-grade")).toBeTruthy();
		fireEvent.change(screen.getByTestId("inspector-brightness"), { target: { value: "25" } });
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-v1", { brightness: 0.25 });
		fireEvent.change(screen.getByTestId("inspector-contrast"), { target: { value: "150" } });
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-v1", { contrast: 1.5 });
		fireEvent.change(screen.getByTestId("inspector-saturation"), { target: { value: "80" } });
		expect(props.onClipUpdate).toHaveBeenLastCalledWith("clip-v1", { saturation: 0.8 });

		expect(screen.getByTestId("disclosure-clip-advanced")).toBeTruthy();
		fireEvent.change(screen.getByTestId("inspector-split-at"), { target: { value: "2.5" } });
		fireEvent.click(screen.getByTestId("inspector-clip-split"));
		expect(props.onSplitClip).toHaveBeenLastCalledWith("clip-v1", 2.5);
		fireEvent.click(screen.getByTestId("inspector-clip-duplicate"));
		expect(props.onDuplicateClip).toHaveBeenCalledWith("clip-v1");
		fireEvent.click(screen.getByTestId("inspector-clip-delete"));
		expect(props.onDeleteClip).toHaveBeenCalledWith("clip-v1");
	});

	it("renders the project inspector with summary, settings pill grids and disclosure", () => {
		const props = baseProps({ selection: null });
		render(<EditorInspector {...props} />);
		expect(screen.getByTestId("inspector-project")).toBeTruthy();
		expect(screen.getByTestId("inspector-project-summary").textContent).toContain("studio.editor.projectCounts");
		expect(screen.getByTestId("inspector-project-summary").textContent).toContain('"visuals":1');

		fireEvent.click(screen.getByTestId("inspector-keep-audio"));
		expect(props.onExportSettingsChange).toHaveBeenLastCalledWith({ keepOriginalAudio: false });
		fireEvent.click(screen.getByTestId("inspector-export-subtitles"));
		expect(props.onExportSettingsChange).toHaveBeenLastCalledWith({ exportSubtitles: false });
		fireEvent.click(screen.getByTestId("inspector-aspect-9:16"));
		expect(props.onExportSettingsChange).toHaveBeenLastCalledWith({ aspect: "9:16" });
		fireEvent.click(screen.getByTestId("inspector-resolution-1080p"));
		expect(props.onExportSettingsChange).toHaveBeenLastCalledWith({ resolution: "1080p" });
		fireEvent.click(screen.getByTestId("inspector-fps-60"));
		expect(props.onExportSettingsChange).toHaveBeenLastCalledWith({ fps: 60 });

		expect(screen.getByTestId("disclosure-export-params")).toBeTruthy();
		fireEvent.change(screen.getByTestId("inspector-subtitle-fontSize"), { target: { value: "60" } });
		expect(props.onSubtitleStyleChange).toHaveBeenLastCalledWith({
			fontSize: 60,
			color: "#ffffff",
			outlineColor: "#000000",
			alignment: "bottom",
		});
	});
});
