// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { createContentProject } from "../src/project/types";
import { TimelineWorkspace } from "../src/timeline/TimelineWorkspace";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

beforeAll(() => {
	HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
	HTMLMediaElement.prototype.pause = vi.fn();
});

function createProject() {
	const project = createContentProject("C:/project");
	project.workflow.title = "雨夜短剧";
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
		{ id: "clip-v1", trackId: "video-1", assetId: "asset-video", start: 0, duration: 6, sourceIn: 0, speed: 1 },
		{ id: "clip-v2", trackId: "video-1", assetId: "asset-video", start: 8, duration: 3, sourceIn: 0, speed: 1 },
	];
	project.timeline.tracks[1]!.clips = [
		{ id: "clip-a1", trackId: "audio-1", assetId: "asset-audio", start: 1, duration: 4, sourceIn: 0, speed: 1, volume: 1.2 },
	];
	return project;
}

function createRuntime() {
	const dispatch = vi.fn(async () => undefined);
	const undo = vi.fn(async () => undefined);
	const redo = vi.fn(async () => undefined);
	const notifyError = vi.fn();
	const runtime = {
		workspace: { dispatch, undo, redo },
		assetPreviewResolver: { resolveAll: vi.fn(async () => new Map()) },
		notifyError,
	} as unknown as ContentCreationPluginRuntime;
	return { runtime, dispatch, undo, redo, notifyError };
}

function renderTimeline(overrides: Partial<Parameters<typeof TimelineWorkspace>[0]> = {}) {
	const { runtime, dispatch, undo, redo, notifyError } = createRuntime();
	const project = createProject();
	const cues = [
		{ startMs: 1000, endMs: 2500, text: "第一句字幕" },
		{ startMs: 3000, endMs: 4200, text: "第二句字幕" },
	];
	const onSelectionChange = vi.fn();
	const onSubtitleCuesChange = vi.fn();
	const result = render(
		<TimelineWorkspace
			project={project}
			runtime={runtime}
			cwd="C:/project"
			{...{ subtitleCues: cues, onSubtitleCuesChange }}
			onSelectionChange={onSelectionChange}
			{...overrides}
		/>,
	);
	return { ...result, project, cues, onSelectionChange, onSubtitleCuesChange, dispatch, undo, redo, notifyError };
}

describe("TimelineWorkspace (upstream timeline)", () => {
	afterEach(() => {
		cleanup();
		localStorage.clear();
	});

	it("renders the upstream toolbar, ruler, playhead, track rows and clip classes", () => {
		const { container } = renderTimeline();
		for (const testId of [
			"tl-split",
			"tl-duplicate",
			"tl-delete",
			"tl-close-gaps",
			"tl-add-subtitle",
			"tl-undo",
			"tl-redo",
			"tl-snap",
			"tl-zoom-out",
			"tl-zoom-slider",
			"tl-zoom-in",
			"tl-fit",
		]) {
			expect(screen.getByTestId(testId)).toBeTruthy();
		}
		expect(container.querySelector(".otv-ve-tl-toolbar")).toBeTruthy();
		expect(container.querySelector(".otv-ve-tl-scroll .otv-ve-tl-grid")).toBeTruthy();
		expect(container.querySelector(".otv-ve-tl-row.is-ruler .otv-ve-ruler-lane")).toBeTruthy();
		expect(container.querySelector(".otv-ve-ruler-tick")).toBeTruthy();
		expect(screen.getByTestId("tl-playhead-head")).toBeTruthy();
		expect(screen.getByTestId("tl-playhead-line")).toBeTruthy();
		expect(container.querySelectorAll(".otv-ve-tl-row.is-video")).toHaveLength(1);
		expect(container.querySelectorAll(".otv-ve-tl-row.is-subtitle")).toHaveLength(1);
		expect(container.querySelectorAll(".otv-ve-tl-row.is-audio")).toHaveLength(2);
		expect(container.querySelector(".otv-ve-track-header")).toBeTruthy();
		const videoClip = screen.getByTestId("timeline-clip-clip-v1");
		expect(videoClip.className).toContain("otv-ve-clip-video");
		expect(videoClip.querySelectorAll(".otv-ve-trim-handle")).toHaveLength(2);
		expect(videoClip.querySelector(".otv-ve-clip-body")).toBeTruthy();
		const audioClip = screen.getByTestId("timeline-clip-clip-a1");
		expect(audioClip.className).toContain("otv-ve-clip-audio");
		expect(audioClip.querySelector(".otv-ve-audio-head")).toBeTruthy();
		expect(audioClip.querySelector(".otv-ve-waveform-svg")).toBeTruthy();
		const subtitleClip = screen.getByTestId("timeline-subtitle-0");
		expect(subtitleClip.className).toContain("otv-ve-clip-subtitle");
	});

	it("sets the playhead from ruler clicks and selection from clip/subtitle clicks", async () => {
		const { container, onSelectionChange } = renderTimeline();
		const ruler = screen.getByTestId("tl-ruler");
		ruler.getBoundingClientRect = () =>
			({ left: 0, top: 0, width: 1600, height: 32, right: 1600, bottom: 32, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
		act(() => {
			ruler.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 160 }));
		});
		// zoom=80px/s -> 160px = 2s
		await waitFor(() =>
			expect(screen.getByTestId("preview-timecode-now").textContent).toBe("00:02:00"),
		);

		fireEvent.click(screen.getByTestId("timeline-clip-clip-v1"));
		expect(onSelectionChange).toHaveBeenLastCalledWith({ kind: "clip", id: "clip-v1" });
		expect(screen.getByTestId("timeline-clip-clip-v1").getAttribute("data-selected")).toBe("true");

		fireEvent.click(screen.getByTestId("timeline-subtitle-0"));
		expect(onSelectionChange).toHaveBeenLastCalledWith({ kind: "subtitle", id: "0" });
		expect(container.querySelector("[data-testid='timeline-subtitle-0'][data-selected]")).toBeTruthy();
	});

	it("splits the selected clip at the playhead with the S shortcut (ignored in inputs)", async () => {
		const { dispatch } = renderTimeline();
		const ruler = screen.getByTestId("tl-ruler");
		ruler.getBoundingClientRect = () =>
			({ left: 0, top: 0, width: 1600, height: 32, right: 1600, bottom: 32, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
		act(() => {
			ruler.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 160 }));
		});
		fireEvent.click(screen.getByTestId("timeline-clip-clip-v1"));

		const input = document.createElement("input");
		document.body.appendChild(input);
		fireEvent.keyDown(input, { key: "s" });
		expect(dispatch).not.toHaveBeenCalled();
		input.remove();

		fireEvent.keyDown(window, { key: "s" });
		expect(dispatch).toHaveBeenCalledOnce();
		const commands = (dispatch.mock.calls[0] as unknown as [string, Array<{ type: string }>])[1];
		expect(commands.map((command) => command.type)).toEqual(["timeline.clip.trim", "timeline.clip.add"]);
	});

	it("runs toolbar duplicate/delete/close-gaps/undo/redo actions", async () => {
		const { dispatch, undo, redo } = renderTimeline();
		fireEvent.click(screen.getByTestId("timeline-clip-clip-v1"));
		fireEvent.click(screen.getByTestId("tl-duplicate"));
		expect(dispatch).toHaveBeenCalledWith("C:/project", [expect.objectContaining({ type: "timeline.clip.add" })]);
		const addCall = (dispatch.mock.calls[0] as unknown as [string, Array<{ type: string; clip: { start: number } }>])[1][0];
		expect(addCall?.clip.start).toBe(6);

		fireEvent.click(screen.getByTestId("tl-close-gaps"));
		expect(dispatch).toHaveBeenLastCalledWith("C:/project", [
			expect.objectContaining({ type: "timeline.clip.move", clipId: "clip-v2", start: 6 }),
		]);

		const dispatchCalls = dispatch.mock.calls.length;
		fireEvent.click(screen.getByTestId("tl-delete"));
		expect(dispatch).toHaveBeenCalledTimes(dispatchCalls + 1);
		expect((dispatch.mock.calls[dispatchCalls] as unknown as [string, Array<{ type: string }>])[1][0]).toMatchObject({
			type: "timeline.clip.delete",
			clipId: "clip-v1",
		});

		fireEvent.click(screen.getByTestId("tl-undo"));
		fireEvent.click(screen.getByTestId("tl-redo"));
		expect(undo).toHaveBeenCalledWith("C:/project");
		expect(redo).toHaveBeenCalledWith("C:/project");
	});

	it("toggles snap, track header states, adds subtitles and zooms the timeline", () => {
		const { container, onSubtitleCuesChange, dispatch } = renderTimeline();

		const snap = screen.getByTestId("tl-snap");
		expect(snap.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(snap);
		expect(snap.getAttribute("aria-pressed")).toBe("false");

		const visibleBtn = screen.getByTestId("track-visible-video-1");
		expect(visibleBtn.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(visibleBtn);
		expect(dispatch).toHaveBeenCalledWith("C:/project", [
			{ type: "timeline.track.update", trackId: "video-1", hidden: true },
		]);

		const muteBtn = screen.getByTestId("track-mute-video-1");
		fireEvent.click(muteBtn);
		expect(dispatch).toHaveBeenLastCalledWith("C:/project", [
			{ type: "timeline.track.update", trackId: "video-1", muted: true },
		]);

		fireEvent.click(screen.getByTestId("track-add-subtitle"));
		expect(onSubtitleCuesChange).toHaveBeenCalledOnce();
		const nextCues = onSubtitleCuesChange.mock.calls[0]?.[0] as Array<{ text: string }>;
		expect(nextCues).toHaveLength(3);
		expect(nextCues[2]?.text).toBe("studio.editor.tl.addSubtitleText");

		const lane = container.querySelector(".otv-ve-track-lane.is-video") as HTMLElement;
		expect(screen.getByTestId("tl-zoom-label").textContent).toBe("100%");
		const initialWidth = lane.style.width;
		fireEvent.click(screen.getByTestId("tl-zoom-in"));
		expect(screen.getByTestId("tl-zoom-label").textContent).toBe("125%");
		expect(lane.style.width).not.toBe(initialWidth);
		expect(parseFloat(lane.style.width)).toBeGreaterThan(parseFloat(initialWidth));
		fireEvent.click(screen.getByTestId("tl-fit"));
		expect(screen.getByTestId("tl-zoom-label").textContent).not.toBe("125%");
	});

	it("syncs external selectedClipId prop changes into the internal selection", () => {
		const { runtime } = createRuntime();
		const project = createProject();
		const cues = [{ startMs: 0, endMs: 1000, text: "cue" }];
		const baseProps = {
			project,
			runtime,
			cwd: "C:/project",
			subtitleCues: cues,
			onSubtitleCuesChange: vi.fn(),
		};
		const { rerender } = render(<TimelineWorkspace {...baseProps} selectedClipId="clip-v1" />);
		expect(screen.getByTestId("timeline-clip-clip-v1").getAttribute("data-selected")).toBe("true");
		expect(screen.getByTestId("timeline-clip-clip-v2").getAttribute("data-selected")).toBeNull();

		rerender(<TimelineWorkspace {...baseProps} selectedClipId="clip-v2" />);
		expect(screen.getByTestId("timeline-clip-clip-v2").getAttribute("data-selected")).toBe("true");
		expect(screen.getByTestId("timeline-clip-clip-v1").getAttribute("data-selected")).toBeNull();

		rerender(<TimelineWorkspace {...baseProps} selectedClipId={null} />);
		expect(screen.getByTestId("timeline-clip-clip-v1").getAttribute("data-selected")).toBeNull();
		expect(screen.getByTestId("timeline-clip-clip-v2").getAttribute("data-selected")).toBeNull();
	});

	it("updates track mute/visibility through timeline.track.update and reflects project flags", async () => {
		const { runtime, dispatch } = createRuntime();
		const projectA = createProject();
		projectA.projectId = "project-a";
		const cues = [{ startMs: 0, endMs: 1000, text: "cue" }];
		const propsA = {
			project: projectA,
			runtime,
			cwd: "C:/project",
			subtitleCues: cues,
			onSubtitleCuesChange: vi.fn(),
		};
		const view = render(<TimelineWorkspace {...propsA} />);
		fireEvent.click(screen.getByTestId("track-mute-video-1"));
		expect(dispatch).toHaveBeenCalledWith("C:/project", [
			{ type: "timeline.track.update", trackId: "video-1", muted: true },
		]);
		fireEvent.click(screen.getByTestId("track-visible-video-1"));
		expect(dispatch).toHaveBeenLastCalledWith("C:/project", [
			{ type: "timeline.track.update", trackId: "video-1", hidden: true },
		]);
		expect(localStorage.getItem("astravia.content.editorTracks.project-a")).toBeNull();

		const updatedProject = {
			...projectA,
			timeline: {
				...projectA.timeline,
				tracks: projectA.timeline.tracks.map((track, index) =>
					index === 0 ? { ...track, muted: true, hidden: true } : { ...track },
				),
			},
		};
		view.rerender(<TimelineWorkspace {...propsA} project={updatedProject} />);
		expect(screen.getByTestId("track-mute-video-1").getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByTestId("track-visible-video-1").getAttribute("aria-pressed")).toBe("false");
	});

	it("merges legacy localStorage track flags into the project once and removes the old key", async () => {
		const { runtime, dispatch } = createRuntime();
		const project = createProject();
		project.projectId = "project-legacy";
		localStorage.setItem(
			"astravia.content.editorTracks.project-legacy",
			JSON.stringify({ "video-1": { muted: true, hidden: true }, "audio-1": { muted: true } }),
		);
		render(
			<TimelineWorkspace
				project={project}
				runtime={runtime}
				cwd="C:/project"
				subtitleCues={[]}
				onSubtitleCuesChange={vi.fn()}
			/>,
		);
		await waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
		const commands = (dispatch.mock.calls[0] as unknown as [string, Array<Record<string, unknown>>])[1];
		expect(commands).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ type: "timeline.track.update", trackId: "video-1", muted: true, hidden: true }),
				expect.objectContaining({ type: "timeline.track.update", trackId: "audio-1", muted: true }),
			]),
		);
		expect(localStorage.getItem("astravia.content.editorTracks.project-legacy")).toBeNull();
	});

	it("drags the playhead from the ruler after pointerdown via window pointermove", async () => {
		const { container } = renderTimeline();
		const ruler = screen.getByTestId("tl-ruler");
		ruler.getBoundingClientRect = () =>
			({ left: 0, top: 0, width: 1600, height: 32, right: 1600, bottom: 32, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
		fireEvent(ruler, new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 160, button: 0 }));
		await waitFor(() => expect(screen.getByTestId("preview-timecode-now").textContent).toBe("00:02:00"));
		act(() => {
			window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 320 }));
		});
		await waitFor(() => expect(screen.getByTestId("preview-timecode-now").textContent).toBe("00:04:00"));
		act(() => {
			window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 320 }));
		});
		expect(container.querySelector(".otv-ve-playhead-line")).toBeTruthy();
	});

	it("duplicates and deletes the selected subtitle from the toolbar", async () => {
		const { onSubtitleCuesChange, onSelectionChange } = renderTimeline();
		fireEvent.click(screen.getByTestId("timeline-subtitle-0"));
		expect(onSelectionChange).toHaveBeenLastCalledWith({ kind: "subtitle", id: "0" });

		fireEvent.click(screen.getByTestId("tl-duplicate"));
		const duplicated = onSubtitleCuesChange.mock.calls.at(-1)?.[0] as Array<{ startMs: number; endMs: number }>;
		expect(duplicated).toHaveLength(3);
		expect(duplicated[2]).toMatchObject({ startMs: 2500, endMs: 4000 });
		expect(onSelectionChange).toHaveBeenLastCalledWith({ kind: "subtitle", id: "2" });

		fireEvent.click(screen.getByTestId("timeline-subtitle-0"));
		fireEvent.click(screen.getByTestId("tl-delete"));
		const deleted = onSubtitleCuesChange.mock.calls.at(-1)?.[0] as Array<{ text: string }>;
		expect(deleted).toHaveLength(1);
		expect(deleted[0]?.text).toBe("第二句字幕");
	});

	it("persists subtitle track visibility through timeline.subtitle-track.set and falls back locally without runtime", () => {
		const { runtime, dispatch } = createRuntime();
		const project = createProject();
		const cues = [{ startMs: 0, endMs: 1000, text: "cue" }];
		const baseProps = {
			project,
			runtime,
			cwd: "C:/project",
			subtitleCues: cues,
			onSubtitleCuesChange: vi.fn(),
		};
		const view = render(<TimelineWorkspace {...baseProps} />);
		const subtitleVisible = screen.getByTestId("track-visible-subtitle-track");
		expect(subtitleVisible.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(subtitleVisible);
		expect(dispatch).toHaveBeenCalledWith("C:/project", [
			{ type: "timeline.subtitle-track.set", hidden: true },
		]);

		const hiddenProject = {
			...project,
			timeline: { ...project.timeline, subtitleTrackHidden: true },
		};
		view.rerender(<TimelineWorkspace {...baseProps} project={hiddenProject} />);
		expect(screen.getByTestId("track-visible-subtitle-track").getAttribute("aria-pressed")).toBe("false");

		cleanup();
		render(
			<TimelineWorkspace
				project={project}
				subtitleCues={cues}
				onSubtitleCuesChange={vi.fn()}
			/>,
		);
		const localButton = screen.getByTestId("track-visible-subtitle-track");
		expect(localButton.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(localButton);
		expect(localButton.getAttribute("aria-pressed")).toBe("false");
	});

	it("ignores malformed persisted track state and falls back to defaults", () => {
		const { runtime } = createRuntime();
		const project = createProject();
		project.projectId = "project-bad";
		localStorage.setItem("astravia.content.editorTracks.project-bad", "{not-json");
		render(
			<TimelineWorkspace
				project={project}
				runtime={runtime}
				cwd="C:/project"
				subtitleCues={[]}
				onSubtitleCuesChange={vi.fn()}
			/>,
		);
		expect(screen.getByTestId("track-mute-video-1").getAttribute("aria-pressed")).toBe("false");
		expect(screen.getByTestId("track-visible-video-1").getAttribute("aria-pressed")).toBe("true");
		expect(localStorage.getItem("astravia.content.editorTracks.project-bad")).toBeNull();
	});
});
