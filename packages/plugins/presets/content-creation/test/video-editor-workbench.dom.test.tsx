// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { createContentProject } from "../src/project/types";
import { VideoEditorWorkbench } from "../src/studio/VideoEditorWorkbench";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

vi.mock("@astravia-org/ui", () => ({
	Button: ({ children, ...props }: Record<string, unknown>) => (
		<button type="button" {...props}>
			{children as never}
		</button>
	),
	Slider: () => <span data-slider />,
}));

function createProject() {
	const project = createContentProject("C:/project");
	project.workflow.title = "雨夜短剧项目";
	project.assets = [
		{
			id: "asset-1",
			kind: "video",
			name: "rain-clip.mp4",
			mimeType: "video/mp4",
			filePath: "output/rain-clip.mp4",
			duration: 4,
			createdAt: "2026-01-01T00:00:00.000Z",
		},
		{
			id: "asset-2",
			kind: "image",
			name: "cover.png",
			mimeType: "image/png",
			previewUrl: "data:image/png;base64,AA==",
			createdAt: "2026-01-01T00:00:00.000Z",
		},
	];
	project.graph.nodes = [
		{
			id: "asset-node-1",
			kind: "asset",
			name: "Assets",
			position: { x: 0, y: 0 },
			status: "idle",
			data: {},
		} as never,
	];
	return project;
}

function createRuntime(project = createProject()) {
	const dispatch = vi.fn(async (_cwd: string, commands: Array<Record<string, unknown>>) => {
		for (const command of commands) {
			if (command.type === "timeline.subtitle.add") {
				const cue = command.subtitle as { id?: string; startMs: number; endMs: number; text: string };
				project.timeline.subtitles = [...(project.timeline.subtitles ?? []), cue];
			} else if (command.type === "timeline.subtitles.replace") {
				project.timeline.subtitles = command.subtitles as never;
			} else if (command.type === "timeline.subtitle.delete") {
				const subtitleId = String(command.subtitleId);
				project.timeline.subtitles = (project.timeline.subtitles ?? []).filter(
					(cue, index) => (cue.id ?? String(index)) !== subtitleId && String(index) !== subtitleId,
				);
			} else if (command.type === "timeline.subtitle-preset.set") {
				project.timeline.subtitlePreset = command.preset as never;
			} else if (command.type === "timeline.track.update") {
				const track = project.timeline.tracks.find((candidate) => candidate.id === command.trackId);
				if (track) {
					if (typeof command.muted === "boolean") track.muted = command.muted;
					if (typeof command.hidden === "boolean") track.hidden = command.hidden;
				}
			}
		}
		return structuredClone(project);
	});
	const importAssets = vi.fn(async () => undefined);
	const importProjectAssets = vi.fn(async (_cwd: string, files: Array<{ name: string; mimeType: string }>) => ({
		project,
		assetNodeId: "",
		assets: files.map((file, index) => ({
			id: `uploaded-${index + 1}`,
			kind: file.mimeType.startsWith("audio/") ? "audio" : file.mimeType.startsWith("image/") ? "image" : "video",
			name: file.name,
			mimeType: file.mimeType,
			createdAt: "2026-01-01T00:00:00.000Z",
		})),
	}));
	const renderTimeline = vi.fn(async (_cwd: string, options: { onProgress?: (value: number) => void }) => {
		options.onProgress?.(0.5);
		options.onProgress?.(1);
		return { outputPath: "/out/final.mp4" } as never;
	});
	const undo = vi.fn(async () => undefined);
	const redo = vi.fn(async () => undefined);
	const notifyError = vi.fn();
	const runtime = {
		workspace: {
			load: vi.fn(async () => project),
			subscribe: vi.fn(() => () => undefined),
			dispatch,
			undo,
			redo,
		},
		generation: { importAssets, importProjectAssets },
		assetPreviewResolver: { resolveAll: vi.fn(async () => new Map()) },
		renderTimeline,
		notifyError,
	} as unknown as ContentCreationPluginRuntime;
	return { runtime, project, dispatch, importAssets, importProjectAssets, renderTimeline, notifyError };
}

describe("VideoEditorWorkbench", () => {
	afterEach(() => {
		cleanup();
		localStorage.clear();
	});

	it("renders the three-part header with toggle groups, node badge and save pill", () => {
		const { runtime } = createRuntime();
		const { container } = render(
			<VideoEditorWorkbench runtime={runtime} cwd="C:/project" project={createProject()} onClose={vi.fn()} />,
		);

		expect(screen.getByTestId("video-editor-workbench").className).toContain("otv-ve-overlay");
		expect(container.querySelector(".otv-ve-header-left")).toBeTruthy();
		expect(container.querySelector(".otv-ve-header-center")).toBeTruthy();
		expect(container.querySelector(".otv-ve-header-right")).toBeTruthy();
		expect(container.querySelector(".otv-ve-header-left .otv-ve-header-sep")).toBeTruthy();
		expect(container.querySelector(".otv-ve-node-badge")?.textContent).toContain("雨夜短剧项目");
		expect(container.querySelector(".otv-ve-save-pill")?.getAttribute("data-saving")).toBe("false");
		expect(container.querySelector(".otv-ve-save-pill")?.textContent).toContain("studio.editor.saved");

		const aspectGroup = container.querySelector(
			'.otv-ve-header-center .otv-ve-seg-group[aria-label="studio.editor.aspect"]',
		) as HTMLElement;
		const resolutionGroup = container.querySelector(
			'.otv-ve-header-center .otv-ve-seg-group[aria-label="studio.editor.resolutionGroup"]',
		) as HTMLElement;
		expect(aspectGroup).toBeTruthy();
		expect(resolutionGroup).toBeTruthy();
		const aspectButtons = within(aspectGroup).getAllByRole("button");
		expect(aspectButtons.map((button) => button.textContent)).toEqual(["16:9", "9:16", "1:1", "4:3"]);
		for (const button of aspectButtons) expect(button.className).toContain("otv-editor-toggle");
		expect(within(aspectGroup).getByText("16:9").getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(within(aspectGroup).getByText("9:16"));
		expect(within(aspectGroup).getByText("9:16").getAttribute("aria-pressed")).toBe("true");
		expect(within(aspectGroup).getByText("16:9").getAttribute("aria-pressed")).toBe("false");

		const resolutionButtons = within(resolutionGroup).getAllByRole("button");
		expect(resolutionButtons.map((button) => button.textContent)).toEqual(["720P", "1080P"]);
		for (const button of resolutionButtons) expect(button.className).toContain("otv-editor-toggle");
		fireEvent.click(within(resolutionGroup).getByText("1080P"));
		expect(within(resolutionGroup).getByText("1080P").getAttribute("aria-pressed")).toBe("true");
		expect(within(resolutionGroup).getByText("720P").getAttribute("aria-pressed")).toBe("false");
	});

	it("switches the three bin tabs and renders media cards and subtitle cue cards", async () => {
		const { runtime, dispatch } = createRuntime();
		const { container } = render(
			<VideoEditorWorkbench runtime={runtime} cwd="C:/project" project={createProject()} onClose={vi.fn()} />,
		);

		expect(container.querySelector(".otv-ve-bin .otv-ve-bin-tabs")).toBeTruthy();
		expect(container.querySelectorAll(".otv-ve-media-card")).toHaveLength(2);
		const addButton = screen.getByTestId("editor-media-add-asset-1");
		fireEvent.click(addButton);
		await waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
		const commands = (dispatch.mock.calls[0] as unknown as [string, Array<{ type: string; clip: { assetId: string } }>])[1];
		expect(commands[0]).toMatchObject({ type: "timeline.clip.add", clip: { assetId: "asset-1" } });

		fireEvent.click(screen.getByTestId("editor-bin-tab-assets"));
		expect(screen.getByTestId("editor-bin-tab-assets").getAttribute("aria-selected")).toBe("true");
		expect(screen.getByTestId("editor-upload-btn")).toBeTruthy();
		const input = screen.getByTestId("editor-upload-input") as HTMLInputElement;
		expect(input.getAttribute("accept")).toBe("video/*,image/*,audio/*");
		expect(input.multiple).toBe(true);

		fireEvent.click(screen.getByTestId("editor-bin-tab-subtitles"));
		expect(screen.getByTestId("editor-add-subtitle")).toBeTruthy();
		fireEvent.click(screen.getByTestId("editor-add-subtitle"));
		await waitFor(() =>
			expect(dispatch).toHaveBeenCalledWith(
				"C:/project",
				[expect.objectContaining({ type: "timeline.subtitle.add" })],
			),
		);
		await waitFor(() => {
			const cues = container.querySelectorAll(".otv-ve-sub-list .otv-ve-sub-cue-card");
			expect(cues).toHaveLength(1);
			expect(cues[0]?.textContent).toContain("studio.editor.tl.addSubtitleText");
		});
	});

	it("uploads local files as project assets and adds them to the timeline without creating canvas nodes", async () => {
		const { runtime, importAssets, importProjectAssets, dispatch } = createRuntime();
		render(
			<VideoEditorWorkbench runtime={runtime} cwd="C:/project" project={createProject()} onClose={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("editor-bin-tab-assets"));
		const input = screen.getByTestId("editor-upload-input") as HTMLInputElement;
		const file = new File([new Uint8Array([1, 2, 3])], "clip.mp4", { type: "video/mp4" });
		fireEvent.change(input, { target: { files: [file] } });
		await waitFor(() => expect(importProjectAssets).toHaveBeenCalledOnce());
		expect(importAssets).not.toHaveBeenCalled();
		const [cwd, files] = importProjectAssets.mock.calls[0] as unknown as [string, Array<{ name: string }>];
		expect(cwd).toBe("C:/project");
		expect(files[0]?.name).toBe("clip.mp4");
		await waitFor(() => expect(dispatch).toHaveBeenCalled());
		const commands = (dispatch.mock.calls[0] as unknown as [string, Array<{ type: string }>])[1];
		expect(commands.some((command) => command.type === "node.add")).toBe(false);
		expect(commands[0]).toMatchObject({ type: "timeline.clip.add" });
	});

	it("opens ExportModal from render-export-btn and previews the rendered result in the lightbox", async () => {
		const { runtime } = createRuntime();
		const onClose = vi.fn();
		render(
			<VideoEditorWorkbench runtime={runtime} cwd="C:/project" project={createProject()} onClose={onClose} />,
		);

		expect(screen.queryByTestId("media-lightbox")).toBeNull();
		expect(screen.queryByText("studio.editor.previewResult")).toBeNull();
		fireEvent.click(screen.getByTestId("render-export-btn"));
		expect(screen.getByTestId("export-modal")).toBeTruthy();

		fireEvent.click(screen.getByTestId("export-modal-confirm"));
		await waitFor(() => expect(screen.getByTestId("export-modal-complete")).toBeTruthy());
		const previewButton = await screen.findByRole("button", { name: "studio.editor.previewResult" });
		fireEvent.click(previewButton);
		await waitFor(() => expect(screen.getByTestId("media-lightbox")).toBeTruthy());
		expect(screen.getByTestId("media-lightbox").textContent).toContain("studio.editor.previewResult");

		fireEvent.click(screen.getByTestId("close-video-editor-btn"));
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("shows a cancel button during export and recovers with a localized cancelled message", async () => {
		const { runtime, notifyError } = createRuntime();
		let signalSeen: AbortSignal | undefined;
		(runtime as unknown as { renderTimeline: unknown }).renderTimeline = vi.fn(
			(
				_cwd: string,
				options: { signal?: AbortSignal; onProgress?: (value: number) => void },
			) =>
				new Promise((_resolve, reject) => {
					signalSeen = options.signal;
					options.signal?.addEventListener("abort", () => {
						reject(new DOMException("Aborted", "AbortError"));
					});
				}),
		);
		render(
			<VideoEditorWorkbench runtime={runtime} cwd="C:/project" project={createProject()} onClose={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("render-export-btn"));
		fireEvent.click(screen.getByTestId("export-modal-confirm"));
		const cancelButton = await screen.findByTestId("editor-export-cancel");
		expect(signalSeen).toBeTruthy();
		fireEvent.click(cancelButton);
		expect(signalSeen?.aborted).toBe(true);
		await waitFor(() =>
			expect(screen.getByTestId("editor-message").textContent).toBe("studio.editor.exportCancelled"),
		);
		expect(notifyError).not.toHaveBeenCalled();
		expect(screen.queryByTestId("editor-export-cancel")).toBeNull();
	});

	it("migrates legacy localStorage editor subtitles into the project once and removes the old key", async () => {
		const project = createProject();
		project.projectId = "legacy-editor-project";
		const { runtime, dispatch } = createRuntime(project);
		localStorage.setItem(
			"astravia.content.editorSubtitles.legacy-editor-project",
			JSON.stringify({
				srtText: "",
				editedCues: [{ startMs: 1000, endMs: 3000, text: "Legacy cue" }],
				subtitlePreset: "cinema",
			}),
		);
		render(
			<VideoEditorWorkbench runtime={runtime} cwd="C:/project" project={project} onClose={vi.fn()} />,
		);
		await waitFor(() =>
			expect(dispatch).toHaveBeenCalledWith(
				"C:/project",
				expect.arrayContaining([
					expect.objectContaining({ type: "timeline.subtitles.replace" }),
					expect.objectContaining({ type: "timeline.subtitle-preset.set", preset: "cinema" }),
				]),
			),
		);
		await waitFor(() =>
			expect(localStorage.getItem("astravia.content.editorSubtitles.legacy-editor-project")).toBeNull(),
		);
	});

	it("persists subtitle preset changes through the project command instead of localStorage", async () => {
		const { runtime, dispatch } = createRuntime();
		render(
			<VideoEditorWorkbench runtime={runtime} cwd="C:/project" project={createProject()} onClose={vi.fn()} />,
		);
		fireEvent.click(screen.getByTestId("editor-bin-tab-subtitles"));
		fireEvent.click(screen.getByTestId("editor-add-subtitle"));
		await waitFor(() => expect(dispatch).toHaveBeenCalled());
		// The subtitle inspector becomes visible after adding a cue.
		const presetButton = await screen.findByTestId("subtitle-preset-cinema");
		fireEvent.click(presetButton);
		await waitFor(() =>
			expect(dispatch).toHaveBeenCalledWith(
				"C:/project",
				[expect.objectContaining({ type: "timeline.subtitle-preset.set", preset: "cinema" })],
			),
		);
	});
});
