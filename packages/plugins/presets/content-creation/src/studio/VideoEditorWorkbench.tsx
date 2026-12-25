import { useTranslation } from "@astravia-org/plugin-sdk";
import { type ExportAspect, type ExportModalValues, ExportModal, type ExportResolution } from "./ExportModal";
import { loadExportPreferences, saveExportPreferences } from "./export-preferences";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import type { ContentProjectCommand } from "../project/commands";
import type {
	ContentProjectDocument,
	TimelineClip,
	TimelineSubtitleCue,
	TimelineSubtitlePreset,
} from "../project/types";
import type { ContentSubtitleCue } from "../timeline/timeline-captions";
import { TimelineWorkspace, type EditorSelection } from "../timeline/TimelineWorkspace";
import { EditorInspector } from "./EditorInspector";
import {
	getPreviewCssFilter,
	resolveSubtitleStyle,
	type SubtitlePresetId,
} from "../timeline/editor-filters";
import { MediaLightbox } from "../canvas/MediaLightbox";
import { createImportedMediaFile } from "../node/imported-media-file";

type EditorTab = "canvas" | "assets" | "subtitles";
type EditorAspect = "16:9" | "9:16" | "1:1" | "4:3";

function inferEditorAspect(project: ContentProjectDocument): EditorAspect {
	for (const track of project.timeline.tracks) {
		if (track.kind !== "video") continue;
		for (const clip of track.clips) {
			const asset = clip.assetId ? project.assets.find((candidate) => candidate.id === clip.assetId) : undefined;
			if (asset?.width && asset?.height && asset.width > 0 && asset.height > 0) {
				return closestAspect(asset.width / asset.height);
			}
		}
	}
	for (const node of project.graph.nodes) {
		const value = node.data.aspectRatio;
		if (value === "16:9" || value === "9:16" || value === "1:1" || value === "4:3") return value;
	}
	return "16:9";
}

function closestAspect(ratio: number): EditorAspect {
	const candidates: ReadonlyArray<[EditorAspect, number]> = [
		["16:9", 16 / 9],
		["9:16", 9 / 16],
		["1:1", 1],
		["4:3", 4 / 3],
	];
	let best: EditorAspect = "16:9";
	let bestDelta = Number.POSITIVE_INFINITY;
	for (const [aspect, value] of candidates) {
		const delta = Math.abs(Math.log(ratio / value));
		if (delta < bestDelta) {
			bestDelta = delta;
			best = aspect;
		}
	}
	return best;
}

type StoredEditorSubtitles = {
	srtText: string;
	editedCues: ContentSubtitleCue[] | null;
	subtitlePreset: SubtitlePresetId;
};

function subtitleStorageKey(projectId: string): string {
	return `astravia.content.editorSubtitles.${projectId}`;
}

function loadStoredSubtitles(projectId: string): StoredEditorSubtitles | null {
	try {
		const raw = localStorage.getItem(subtitleStorageKey(projectId));
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<StoredEditorSubtitles> | null;
		if (!parsed || typeof parsed !== "object") return null;
		return {
			srtText: typeof parsed.srtText === "string" ? parsed.srtText : "",
			editedCues: Array.isArray(parsed.editedCues) ? (parsed.editedCues as ContentSubtitleCue[]) : null,
			subtitlePreset:
				parsed.subtitlePreset === "cinema" || parsed.subtitlePreset === "vivid" ? parsed.subtitlePreset : "classic",
		};
	} catch {
		return null;
	}
}

export function VideoEditorWorkbench({
	runtime,
	cwd,
	project,
	initialTab = "canvas",
	onClose,
}: {
	runtime: ContentCreationPluginRuntime;
	cwd: string | null;
	project: ContentProjectDocument;
	initialTab?: EditorTab;
	onClose: () => void;
}) {
	const { t, locale } = useTranslation();
	const [currentProject, setCurrentProject] = useState(project);
	const [tab, setTab] = useState<EditorTab>(initialTab);
	const [message, setMessage] = useState<string | null>(null);
	const [exporting, setExporting] = useState(false);
	const [exportModalOpen, setExportModalOpen] = useState(false);
	const [exportProgress, setExportProgress] = useState<number | null>(null);
	const [exportResult, setExportResult] = useState<string | null>(null);
	const [selection, setSelection] = useState<EditorSelection>(null);
	const selectedClipId = selection?.kind === "clip" ? selection.id : null;
	const cues = currentProject.timeline.subtitles ?? [];
	const subtitlePreset: SubtitlePresetId = currentProject.timeline.subtitlePreset ?? "classic";
	const [exportSettings, setExportSettings] = useState<{
		aspect: EditorAspect;
		resolution: "720p" | "1080p";
		fps: number;
		keepOriginalAudio: boolean;
		subtitles: boolean;
	}>(() => {
		const prefs = loadExportPreferences();
		return {
			aspect: prefs.aspect ?? inferEditorAspect(project),
			resolution: prefs.resolution ?? "720p",
			fps: prefs.fps ?? 30,
			keepOriginalAudio: prefs.keepOriginalAudio ?? true,
			subtitles: prefs.subtitles ?? true,
		};
	});
	const {
		aspect: editorAspect,
		resolution: exportResolution,
		fps,
		keepOriginalAudio,
		subtitles: exportSubtitles,
	} = exportSettings;
	const updateExportSettings = (patch: Partial<typeof exportSettings>) => {
		setExportSettings((previous) => ({ ...previous, ...patch }));
	};
	const setEditorAspect = (aspect: EditorAspect) => updateExportSettings({ aspect });
	const setExportResolution = (resolution: "720p" | "1080p") => updateExportSettings({ resolution });
	const setFps = (fps: number) => updateExportSettings({ fps });
	const setKeepOriginalAudio = (value: boolean) => updateExportSettings({ keepOriginalAudio: value });
	const setExportSubtitles = (value: boolean) => updateExportSettings({ subtitles: value });
	const [settingsOpen, setSettingsOpen] = useState(false);
	const aspectTouchedRef = useRef(false);
	const [subtitleStyle, setSubtitleStyle] = useState({ fontSize: 48, fontName: "Arial", color: "#ffffff", outlineColor: "#000000", alignment: "bottom" as "top" | "middle" | "bottom" });
	const resolvedSubtitleStyle = resolveSubtitleStyle(subtitleStyle, subtitlePreset);
	const [previewOpen, setPreviewOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [timelineHeight, setTimelineHeight] = useState<number>(() => {
		try {
			const raw = localStorage.getItem("astravia.content.editorTimelineHeight");
			const value = raw ? Number(raw) : Number.NaN;
			return Number.isFinite(value) && value >= 220 ? Math.round(value) : 296;
		} catch {
			return 296;
		}
	});
	const [resizing, setResizing] = useState(false);
	const centerRef = useRef<HTMLDivElement | null>(null);
	const resizeRef = useRef<{ startY: number; startHeight: number } | null>(null);
	const uploadInputRef = useRef<HTMLInputElement | null>(null);
	const exportAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		setCurrentProject(project);
	}, [project]);

	useEffect(() => {
		saveExportPreferences({
			aspect: editorAspect,
			resolution: exportResolution,
			fps,
			keepOriginalAudio,
			subtitles: exportSubtitles,
		});
	}, [editorAspect, exportResolution, fps, keepOriginalAudio, exportSubtitles]);
	useEffect(() => {
		if (!aspectTouchedRef.current) setEditorAspect(inferEditorAspect(currentProject));
	}, [currentProject]);
	useEffect(() => {
		setTab(initialTab);
	}, [initialTab]);
	useEffect(() => {
		if (!cwd) return;
		let active = true;
		const refresh = () => {
			void runtime.workspace.load(cwd).then((loaded) => {
				if (active) setCurrentProject(loaded);
			});
		};
		const unsubscribe = runtime.workspace.subscribe(cwd, refresh);
		refresh();
		return () => {
			active = false;
			unsubscribe();
		};
	}, [cwd, runtime]);

	useEffect(() => {
		if (!resizing) return;
		const onMove = (event: PointerEvent) => {
			const start = resizeRef.current;
			if (!start) return;
			const containerHeight = centerRef.current?.clientHeight ?? 600;
			const maxHeight = Math.max(220, Math.round(containerHeight * 0.6));
			const next = Math.max(220, Math.min(maxHeight, start.startHeight - (event.clientY - start.startY)));
			setTimelineHeight(Math.round(next));
		};
		const onUp = () => {
			resizeRef.current = null;
			setResizing(false);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onUp);
		return () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onUp);
		};
	}, [resizing]);

	useEffect(() => {
		try {
			localStorage.setItem("astravia.content.editorTimelineHeight", String(timelineHeight));
		} catch {
			// ignore storage failures
		}
	}, [timelineHeight]);

	useEffect(
		() => () => {
			exportAbortRef.current?.abort();
		},
		[],
	);

	const assets = useMemo(
		() => currentProject.assets.filter((asset) => asset.kind === "video" || asset.kind === "image" || asset.kind === "audio"),
		[currentProject.assets],
	);
	const clips = useMemo(
		() => currentProject.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ clip, track }))),
		[currentProject.timeline.tracks],
	);
	const selectedClip = clips.find(({ clip }) => clip.id === selectedClipId)?.clip ?? null;
	const previewFilter = getPreviewCssFilter(selectedClip);

	const replaceSubtitleCues = (next: readonly ContentSubtitleCue[]) => {
		void dispatchCommands([
			{ type: "timeline.subtitles.replace", subtitles: next as TimelineSubtitleCue[] },
		]);
	};

	const setSubtitlePreset = (preset: SubtitlePresetId) => {
		void dispatchCommands([
			{ type: "timeline.subtitle-preset.set", preset: preset as TimelineSubtitlePreset },
		]);
	};

	const addSubtitleCue = () => {
		const lastEnd = cues.reduce((maximum, cue) => Math.max(maximum, cue.endMs), 0);
		const startMs = Math.round(lastEnd);
		const subtitle: TimelineSubtitleCue = {
			startMs,
			endMs: startMs + 2000,
			text: t("studio.editor.tl.addSubtitleText"),
		};
		void dispatchCommands([{ type: "timeline.subtitle.add", subtitle }]);
		setSelection({ kind: "subtitle", id: String(cues.length) });
	};

	const deleteSubtitleCue = (index: number) => {
		const cue = cues[index];
		void dispatchCommands([{ type: "timeline.subtitle.delete", subtitleId: cue?.id ?? String(index) }]);
		setSelection((previous) => {
			if (previous?.kind !== "subtitle") return previous;
			const selectedIndex = Number(previous.id);
			if (selectedIndex === index) return null;
			if (selectedIndex > index) return { kind: "subtitle", id: String(selectedIndex - 1) };
			return previous;
		});
	};

	// Legacy localStorage editor subtitles are merged into the project once, then removed.
	useEffect(() => {
		if (!cwd) return;
		const projectId = currentProject.projectId;
		const legacy = loadStoredSubtitles(projectId);
		if (!legacy) return;
		const commands: ContentProjectCommand[] = [];
		if (
			currentProject.timeline.subtitles === undefined &&
			legacy.editedCues &&
			legacy.editedCues.length > 0
		) {
			commands.push({
				type: "timeline.subtitles.replace",
				subtitles: legacy.editedCues as TimelineSubtitleCue[],
			});
		}
		if (currentProject.timeline.subtitlePreset === undefined && legacy.subtitlePreset !== "classic") {
			commands.push({
				type: "timeline.subtitle-preset.set",
				preset: legacy.subtitlePreset as TimelineSubtitlePreset,
			});
		}
		if (commands.length > 0) {
			void dispatchCommands(commands).then(() => {
				try {
					localStorage.removeItem(subtitleStorageKey(projectId));
				} catch {
					// ignore storage failures
				}
			});
		} else {
			try {
				localStorage.removeItem(subtitleStorageKey(projectId));
			} catch {
				// ignore storage failures
			}
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [cwd, currentProject.projectId, currentProject.timeline.subtitles, currentProject.timeline.subtitlePreset]);

	const dispatchCommands = async (commands: readonly ContentProjectCommand[], successMessage?: string) => {
		if (!cwd) return;
		setSaving(true);
		try {
			const updated = await runtime.workspace.dispatch(cwd, commands);
			if (updated && typeof updated === "object" && "timeline" in updated && "revision" in updated) {
				setCurrentProject(updated);
			}
			if (successMessage) setMessage(successMessage);
		} catch (error) {
			runtime.notifyError(t("editor.addFailed"), error);
			setMessage(t("editor.addFailed"));
		} finally {
			setSaving(false);
		}
	};

	const addAssetToTimeline = async (assetId: string) => {
		const asset = currentProject.assets.find((candidate) => candidate.id === assetId);
		if (!asset) return;
		const track =
			currentProject.timeline.tracks.find((candidate) => candidate.kind === asset.kind) ??
			currentProject.timeline.tracks.find((candidate) => candidate.id === "video-1");
		if (!track) {
			setMessage(t("editor.noTrack"));
			return;
		}
		const end = track.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration / clip.speed), 0);
		await dispatchCommands(
			[
				{
					type: "timeline.clip.add",
					clip: {
						trackId: track.id,
						assetId: asset.id,
						start: end,
						duration: asset.duration ?? 5,
						sourceIn: 0,
						speed: 1,
					},
				},
			],
			t("editor.added", { name: asset.name }),
		);
	};

	const addAllToTimeline = async () => {
		const existing = new Set(clips.map(({ clip }) => clip.assetId).filter(Boolean));
		const videoTrack = currentProject.timeline.tracks.find((track) => track.id === "video-1");
		const audioTrack = currentProject.timeline.tracks.find((track) => track.id === "audio-1");
		let videoEnd = videoTrack?.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration / clip.speed), 0) ?? 0;
		let audioEnd = audioTrack?.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration / clip.speed), 0) ?? 0;
		const commands = assets
			.filter((asset) => !existing.has(asset.id))
			.map((asset) => {
				const isAudio = asset.kind === "audio";
				const command: ContentProjectCommand = {
					type: "timeline.clip.add",
					clip: {
						trackId: isAudio ? "audio-1" : "video-1",
						assetId: asset.id,
						start: isAudio ? audioEnd : videoEnd,
						duration: asset.duration ?? 5,
						sourceIn: 0,
						speed: 1,
					},
				};
				if (isAudio) audioEnd += asset.duration ?? 5;
				else videoEnd += asset.duration ?? 5;
				return command;
			});
		if (commands.length === 0) return;
		await dispatchCommands(commands, t("studio.editor.addAllDone", { count: commands.length }));
	};

	const updateClip = (clipId: string, patch: Partial<TimelineClip>) => {
		void dispatchCommands([{ type: "timeline.clip.update", clipId, ...patch } as ContentProjectCommand]);
	};

	const splitClipFor = async (clipId: string, atSeconds?: number) => {
		const entry = clips.find(({ clip }) => clip.id === clipId);
		if (!entry) return;
		const clip = entry.clip;
		const offset = atSeconds ?? clip.duration / 2;
		if (!Number.isFinite(offset) || offset <= 0 || offset >= clip.duration) {
			setMessage(t("studio.editor.splitInvalid"));
			return;
		}
		const speed = clip.speed > 0 ? clip.speed : 1;
		await dispatchCommands(
			[
				{ type: "timeline.clip.trim", clipId: clip.id, sourceIn: clip.sourceIn, duration: offset },
				{
					type: "timeline.clip.add",
					clip: {
						trackId: clip.trackId,
						assetId: clip.assetId,
						sourceNodeId: clip.sourceNodeId,
						start: clip.start + offset / speed,
						duration: clip.duration - offset,
						sourceIn: clip.sourceIn + offset,
						speed,
					},
				},
			],
			t("studio.editor.clipSplit"),
		);
	};

	const duplicateClipFor = async (clipId: string) => {
		const entry = clips.find(({ clip }) => clip.id === clipId);
		if (!entry) return;
		const clip = entry.clip;
		const speed = clip.speed > 0 ? clip.speed : 1;
		await dispatchCommands(
			[
				{
					type: "timeline.clip.add",
					clip: {
						trackId: clip.trackId,
						assetId: clip.assetId,
						sourceNodeId: clip.sourceNodeId,
						start: clip.start + clip.duration / speed,
						duration: clip.duration,
						sourceIn: clip.sourceIn,
						speed,
					},
				},
			],
			t("studio.editor.clipDuplicated"),
		);
	};

	const deleteClipFor = async (clipId: string) => {
		await dispatchCommands([{ type: "timeline.clip.delete", clipId }], t("studio.editor.clipDeleted"));
		setSelection(null);
	};

	const closeVideoGaps = async () => {
		const track = currentProject.timeline.tracks.find((candidate) => candidate.id === "video-1");
		if (!track) return;
		const sorted = [...track.clips].sort((left, right) => left.start - right.start);
		let cursor = 0;
		const commands: ContentProjectCommand[] = [];
		for (const clip of sorted) {
			if (Math.abs(clip.start - cursor) > 0.001) {
				commands.push({ type: "timeline.clip.move", clipId: clip.id, trackId: track.id, start: cursor });
			}
			cursor += clip.duration / clip.speed;
		}
		if (commands.length > 0) await dispatchCommands(commands, t("studio.editor.gapsClosed"));
	};

	const handleUploadFiles = async (fileList: FileList | null) => {
		if (!fileList || fileList.length === 0) return;
		if (!cwd) {
			setMessage(t("studio.editor.uploadFailed"));
			return;
		}
		setUploading(true);
		try {
			const imported = await Promise.all(Array.from(fileList, (file) => createImportedMediaFile(file)));
			const result = await runtime.generation.importProjectAssets(cwd, imported);
			const snapshot = result?.project ?? (await runtime.workspace.load(cwd));
			const trackEnd = new Map<string, number>();
			for (const track of snapshot.timeline.tracks) {
				trackEnd.set(track.id, track.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration / (clip.speed > 0 ? clip.speed : 1)), 0));
			}
			const commands: ContentProjectCommand[] = [];
			for (const asset of result?.assets ?? []) {
				const track =
					snapshot.timeline.tracks.find((candidate) => candidate.kind === asset.kind) ??
					snapshot.timeline.tracks.find((candidate) => candidate.id === "video-1");
				if (!track) continue;
				const duration = asset.duration ?? 5;
				commands.push({
					type: "timeline.clip.add",
					clip: {
						trackId: track.id,
						assetId: asset.id,
						start: trackEnd.get(track.id) ?? 0,
						duration,
						sourceIn: 0,
						speed: 1,
					},
				});
				trackEnd.set(track.id, (trackEnd.get(track.id) ?? 0) + duration);
			}
			if (commands.length > 0) await dispatchCommands(commands);
			setMessage(t("studio.editor.uploaded", { count: imported.length }));
		} catch (error) {
			runtime.notifyError(t("studio.editor.uploadFailed"), error);
			setMessage(t("studio.editor.uploadFailed"));
		} finally {
			setUploading(false);
		}
	};

	const exportWithSubtitles = async (overrides?: Partial<ExportModalValues>): Promise<boolean> => {
		if (!cwd || exporting) return false;
		const aspect = overrides?.aspect ?? editorAspect;
		const resolution = overrides?.resolution ?? exportResolution;
		const outFps = overrides?.fps ?? fps;
		const withAudio = overrides?.keepOriginalAudio ?? keepOriginalAudio;
		const withSubtitles = overrides?.subtitles ?? exportSubtitles;
		setExporting(true);
		setExportProgress(0);
		const controller = new AbortController();
		exportAbortRef.current = controller;
		try {
			const longEdge = resolution === "1080p" ? 1920 : 1280;
			const shortEdge = resolution === "1080p" ? 1080 : 720;
			const width = aspect === "16:9" ? longEdge : aspect === "9:16" ? shortEdge : aspect === "4:3" ? (resolution === "1080p" ? 1440 : 960) : shortEdge;
			const height = aspect === "16:9" ? shortEdge : aspect === "9:16" ? longEdge : aspect === "4:3" ? shortEdge : shortEdge;
			const result = await runtime.renderTimeline(cwd, {
				width,
				height,
				fps: outFps,
				includeVideoAudio: withAudio,
				subtitleStyle: resolvedSubtitleStyle,
				signal: controller.signal,
				onProgress: (nextProgress: number) => setExportProgress(nextProgress),
				...(withSubtitles && cues.length > 0 ? { subtitleCues: cues } : {}),
			});
			setExportResult(result.outputPath);
			setMessage(t("studio.editor.composeSaved", { path: result.outputPath }));
			return true;
		} catch (error) {
			if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
				setMessage(t("studio.editor.exportCancelled"));
				return false;
			}
			runtime.notifyError(t("timeline.export.failed"), error);
			setMessage(t("timeline.export.failed"));
			return false;
		} finally {
			if (exportAbortRef.current === controller) exportAbortRef.current = null;
			setExporting(false);
			setExportProgress(null);
		}
	};

	const backLabelRaw = t("studio.nav.backToCanvas");
	const backLabel =
		!backLabelRaw || backLabelRaw === "studio.nav.backToCanvas" || backLabelRaw.includes("{{")
			? locale.toLowerCase().startsWith("zh")
				? "返回画布"
				: "Back to canvas"
			: backLabelRaw;

	const projectTitleRaw = currentProject.workflow.title?.trim() ?? "";
	// Workflow titles can be untouched placeholders ("Untitled content workflow" / "{{title}}").
	const projectTitle =
		!projectTitleRaw ||
		/\{\{\s*[\w.-]+\s*\}\}/.test(projectTitleRaw) ||
		/^untitled(?: content)? workflow$/i.test(projectTitleRaw) ||
		projectTitleRaw === "未命名工作流"
			? t("editor.title")
			: projectTitleRaw;

	return (
		<div
			className="otv-ve-overlay"
			role="dialog"
			aria-modal="true"
			aria-label={t("editor.title")}
			data-testid="video-editor-workbench"
		>
			<header className="otv-ve-header">
				<div className="otv-ve-header-left">
					<button
						type="button"
						className="otv-ve-header-btn"
						data-testid="close-video-editor-btn"
						onClick={onClose}
					>
						<span className="icon-[lucide--arrow-left] block size-3.5" aria-hidden="true" />
						<span>{backLabel}</span>
					</button>
					<span className="otv-ve-header-sep" aria-hidden="true" />
					<div className="otv-ve-node-badge" title={projectTitle}>
						<span className="icon-[lucide--clapperboard] block size-3.5" aria-hidden="true" />
						<span>{projectTitle}</span>
					</div>
				</div>
				<div className="otv-ve-header-center">
					<div className="otv-ve-seg-group" role="group" aria-label={t("studio.editor.aspect")}>
						{(["16:9", "9:16", "1:1", "4:3"] as const).map((ratio) => (
							<button
								key={ratio}
								type="button"
								className="otv-editor-toggle"
								aria-pressed={editorAspect === ratio}
								onClick={() => {
									aspectTouchedRef.current = true;
									setEditorAspect(ratio);
								}}
							>
								{ratio}
							</button>
						))}
					</div>
					<div className="otv-ve-seg-group" role="group" aria-label={t("studio.editor.resolutionGroup")}>
						{(["720p", "1080p"] as const).map((resolution) => (
							<button
								key={resolution}
								type="button"
								className="otv-editor-toggle"
								aria-pressed={exportResolution === resolution}
								onClick={() => setExportResolution(resolution)}
							>
								{resolution === "720p" ? "720P" : "1080P"}
							</button>
						))}
					</div>
				</div>
				<div className="otv-ve-header-right">
					<span
						role="status"
						className="otv-ve-save-pill"
						data-saving={saving || exporting}
						data-testid="editor-save-pill"
					>
						<span
							className={`${saving || exporting ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--check]"} block size-3`}
							aria-hidden="true"
						/>
						<span>{t(saving || exporting ? "studio.editor.saving" : "studio.editor.saved")}</span>
					</span>
					{exportResult ? (
						<button type="button" className="otv-ve-header-btn" onClick={() => setPreviewOpen(true)}>
							<span className="icon-[lucide--play] block size-3.5" aria-hidden="true" />
							<span>{t("studio.editor.previewResult")}</span>
						</button>
					) : null}
					<button
						type="button"
						aria-pressed={settingsOpen}
						className="otv-ve-header-btn"
						onClick={() => setSettingsOpen((value) => !value)}
					>
						{t("studio.editor.projectSettings")}
					</button>
					{exporting ? (
						<button
							type="button"
							className="otv-ve-header-btn otv-ve-export-cancel"
							data-testid="editor-export-cancel"
							onClick={() => exportAbortRef.current?.abort()}
						>
							<span className="icon-[lucide--x] block size-3.5" aria-hidden="true" />
							<span>{t("studio.editor.cancelExport")}</span>
						</button>
					) : null}
					<button
						type="button"
						disabled={exporting}
						className="otv-ve-export-btn"
						data-testid="render-export-btn"
						onClick={() => {
							setExportResult(null);
							setExportModalOpen(true);
						}}
					>
						<span className="icon-[lucide--download] block size-3.5" aria-hidden="true" />
						<span>{exporting ? t("timeline.export.exporting") : t("studio.editor.export")}</span>
					</button>
				</div>
			</header>
			{message ? (
				<div className="otv-ve-header-message" role="status" data-testid="editor-message">
					{message}
				</div>
			) : null}
			{exporting && exportProgress !== null ? (
				<div
					className="otv-ve-render-progress"
					role="progressbar"
					aria-label={t("timeline.export.exporting")}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={Math.round(exportProgress * 100)}
				>
					<div
						className="otv-ve-render-progress-bar"
						style={{ width: `${Math.round(exportProgress * 100)}%` }}
					/>
				</div>
			) : null}
			{settingsOpen ? (
				<div className="otv-ve-export-settings">
					<label className="otv-ve-field">
						<span>{t("studio.editor.settings.fps")}</span>
						<select className="otv-ve-input" value={fps} onChange={(event) => setFps(Number(event.target.value))}>
							<option value={24}>24</option>
							<option value={25}>25</option>
							<option value={30}>30</option>
							<option value={60}>60</option>
						</select>
					</label>
					<label className="otv-ve-field">
						<span>{t("studio.editor.settings.resolution")}</span>
						<select
							className="otv-ve-input"
							value={exportResolution}
							onChange={(event) => setExportResolution(event.target.value === "1080p" ? "1080p" : "720p")}
						>
							<option value="720p">720P</option>
							<option value="1080p">1080P</option>
						</select>
					</label>
					<label className="otv-ve-field">
						<span>{t("studio.editor.subtitle.fontSize")}</span>
						<input
							className="otv-ve-input"
							type="number"
							min={16}
							max={120}
							value={subtitleStyle.fontSize}
							onChange={(event) => setSubtitleStyle({ ...subtitleStyle, fontSize: Number(event.target.value) || 48 })}
						/>
					</label>
					<label className="otv-ve-field">
						<span>{t("studio.editor.subtitle.color")}</span>
						<input
							className="otv-ve-input"
							type="color"
							value={subtitleStyle.color}
							onChange={(event) => setSubtitleStyle({ ...subtitleStyle, color: event.target.value })}
						/>
					</label>
					<label className="otv-ve-field">
						<span>{t("studio.editor.subtitle.outline")}</span>
						<input
							className="otv-ve-input"
							type="color"
							value={subtitleStyle.outlineColor}
							onChange={(event) => setSubtitleStyle({ ...subtitleStyle, outlineColor: event.target.value })}
						/>
					</label>
					<label className="otv-ve-field">
						<span>{t("studio.editor.subtitle.alignment")}</span>
						<select
							className="otv-ve-input"
							value={subtitleStyle.alignment}
							onChange={(event) =>
								setSubtitleStyle({ ...subtitleStyle, alignment: event.target.value as "top" | "middle" | "bottom" })
							}
						>
							<option value="top">{t("studio.editor.subtitle.alignTop")}</option>
							<option value="middle">{t("studio.editor.subtitle.alignMiddle")}</option>
							<option value="bottom">{t("studio.editor.subtitle.alignBottom")}</option>
						</select>
					</label>
					<span className="otv-ve-field-note">{t("studio.editor.settings.hint")}</span>
				</div>
			) : null}
			<div className="otv-ve-main">
				<aside className="otv-ve-bin" aria-label={t("studio.editor.binLabel")}>
					<div className="otv-ve-bin-tabs">
						<div className="otv-ve-bin-tablist" role="tablist" aria-label={t("studio.editor.binLabel")}>
							{(
								[
									["canvas", "editor.tab.canvas", "icon-[lucide--layers]"],
									["assets", "editor.tab.assets", "icon-[lucide--images]"],
									["subtitles", "studio.editor.tab.subtitles", "icon-[lucide--captions]"],
								] as const
							).map(([id, labelKey, icon]) => (
								<button
									key={id}
									type="button"
									role="tab"
									className="otv-editor-toggle"
									aria-selected={tab === id}
									aria-pressed={tab === id}
									data-testid={`editor-bin-tab-${id}`}
									onClick={() => setTab(id)}
								>
									<span className={`${icon} block size-3.5`} aria-hidden="true" />
									<span>{t(labelKey)}</span>
								</button>
							))}
						</div>
						<div className="otv-ve-bin-panel" role="tabpanel">
							{tab === "canvas" ? (
								<div className="otv-ve-bin-actions">
									<div className="otv-ve-bin-actions-row">
										<button
											type="button"
											className="otv-ve-header-btn otv-ve-full-btn"
											onClick={() => void addAllToTimeline()}
										>
											{t("studio.editor.addAll")}
										</button>
										<button
											type="button"
											className="otv-ve-header-btn otv-ve-full-btn"
											onClick={() => void closeVideoGaps()}
										>
											{t("studio.editor.closeGaps")}
										</button>
									</div>
								</div>
							) : null}
							{tab === "assets" ? (
								<div className="otv-ve-bin-actions">
									<button
										type="button"
										className="otv-editor-toggle otv-ve-full-btn"
										disabled={uploading}
										data-testid="editor-upload-btn"
										onClick={() => uploadInputRef.current?.click()}
									>
										<span className="icon-[lucide--upload] block size-3.5" aria-hidden="true" />
										<span>{uploading ? t("studio.editor.uploading") : t("studio.editor.uploadAssets")}</span>
									</button>
									<input
										ref={uploadInputRef}
										type="file"
										className="otv-ve-hidden-input"
										accept="video/*,image/*,audio/*"
										multiple
										data-testid="editor-upload-input"
										onChange={(event) => {
											const files = event.currentTarget.files;
											void handleUploadFiles(files);
											event.currentTarget.value = "";
										}}
									/>
								</div>
							) : null}
							<div className="otv-ve-bin-scroll">
								{tab === "subtitles" ? (
									<div className="flex min-h-0 flex-col gap-2">
										<div className="otv-ve-bin-actions-row">
											<button
												type="button"
												className="otv-ve-header-btn"
												data-testid="editor-add-subtitle"
												onClick={addSubtitleCue}
											>
												<span className="icon-[lucide--plus] block size-3.5" aria-hidden="true" />
												{t("studio.editor.tl.addSubtitle")}
											</button>
											<span className="text-[11px] text-muted-foreground">
												{t("studio.editor.subtitleCount", { count: cues.length })}
											</span>
										</div>
										{cues.length === 0 ? (
											<div className="otv-ve-bin-empty">
												<span className="icon-[lucide--captions] block size-5" aria-hidden="true" />
												<span>{t("studio.editor.subtitleEmpty")}</span>
											</div>
										) : (
											<ul className="otv-ve-sub-list m-0 list-none p-0" data-testid="editor-subtitle-list">
												{cues.map((cue, index) => {
													const selected = selection?.kind === "subtitle" && selection.id === String(index);
													return (
														<li
															key={index}
															className={`otv-ve-sub-cue-card${selected ? " is-selected" : ""}`}
															data-testid={`editor-subtitle-cue-${index}`}
															role="button"
															tabIndex={0}
															onClick={() => setSelection({ kind: "subtitle", id: String(index) })}
															onKeyDown={(event) => {
																if (event.key === "Enter" || event.key === " ") {
																	event.preventDefault();
																	setSelection({ kind: "subtitle", id: String(index) });
																}
															}}
														>
															<div className="otv-ve-sub-cue-head">
																<span className="otv-ve-sub-cue-time">
																	{(cue.startMs / 1000).toFixed(1)}s - {(cue.endMs / 1000).toFixed(1)}s
																</span>
																<button
																	type="button"
																	className="otv-ve-header-btn otv-ve-header-btn-icon"
																	aria-label={t("studio.editor.subtitle.delete")}
																	title={t("studio.editor.subtitle.delete")}
																	data-testid={`editor-subtitle-delete-${index}`}
																	onClick={(event) => {
																		event.stopPropagation();
																		deleteSubtitleCue(index);
																	}}
																>
																	<span className="icon-[lucide--trash-2] block size-3.5" aria-hidden="true" />
																</button>
															</div>
															<p className="otv-ve-sub-cue-text">{cue.text}</p>
														</li>
													);
												})}
											</ul>
										)}
									</div>
								) : assets.length === 0 ? (
									<div className="otv-ve-bin-empty">
										<span className="icon-[lucide--image] block size-5" aria-hidden="true" />
										<span>{t("editor.empty")}</span>
									</div>
								) : (
									<div className="otv-ve-media-list">
										{assets.map((asset) => (
											<div key={asset.id} className="otv-ve-media-card" data-testid={`editor-media-card-${asset.id}`}>
												<div className="otv-ve-media-thumb">
													{asset.previewUrl && asset.kind === "image" ? (
														<img src={asset.previewUrl} alt={asset.name} loading="lazy" />
													) : asset.previewUrl && asset.kind === "video" ? (
														<video src={asset.previewUrl} muted playsInline preload="metadata" />
													) : (
														<span
															className={`${
																asset.kind === "audio"
																	? "icon-[lucide--audio-lines]"
																	: asset.kind === "image"
																		? "icon-[lucide--image]"
																		: "icon-[lucide--film]"
															} block size-4`}
															aria-hidden="true"
														/>
													)}
												</div>
												<div className="otv-ve-media-meta">
													<div className="otv-ve-media-name-row">
														<span className="otv-ve-media-name">{asset.name}</span>
													</div>
													<span className="otv-ve-media-sub">
														{t(`studio.assets.filter.${asset.kind}`)}
														{asset.duration ? ` · ${asset.duration.toFixed(1)}s` : ""}
													</span>
												</div>
												<button
													type="button"
													className="otv-editor-toggle"
													aria-label={`${t("editor.add")} ${asset.name}`}
													title={t("editor.add")}
													data-testid={`editor-media-add-${asset.id}`}
													onClick={() => void addAssetToTimeline(asset.id)}
												>
													<span className="icon-[lucide--plus] block size-3.5" aria-hidden="true" />
												</button>
											</div>
										))}
									</div>
								)}
							</div>
						</div>
					</div>
				</aside>
				<div className="otv-ve-center" ref={centerRef}>
					<TimelineWorkspace
						project={currentProject}
						runtime={runtime}
						cwd={cwd}
						selectedClipId={selectedClipId ?? undefined}
						onSelectClip={(clipId) => setSelection({ kind: "clip", id: clipId })}
						selection={selection}
						onSelectionChange={(next) => setSelection(next)}
						subtitleCues={cues}
						onSubtitleCuesChange={replaceSubtitleCues}
						aspectRatio={editorAspect}
						showExport={false}
						fps={fps}
						resolutionLabel={exportResolution === "720p" ? "720P" : "1080P"}
						subtitlePreset={subtitlePreset}
						subtitleStyle={resolvedSubtitleStyle}
						previewFilter={previewFilter}
						timelineHeight={timelineHeight}
						onTimelineResizeStart={(event) => {
							event.preventDefault();
							resizeRef.current = { startY: event.clientY, startHeight: timelineHeight };
							setResizing(true);
						}}
					/>
				</div>
				<aside className="otv-ve-right">
					<EditorInspector
						project={currentProject}
						selection={selection}
						cues={cues}
						onCuesChange={replaceSubtitleCues}
						onSelectSubtitle={(index) => setSelection({ kind: "subtitle", id: String(index) })}
						onClearSelection={() => setSelection(null)}
						subtitlePreset={subtitlePreset}
						onSubtitlePresetChange={setSubtitlePreset}
						onClipUpdate={updateClip}
						onSplitClip={(clipId, atSeconds) => void splitClipFor(clipId, atSeconds)}
						onDuplicateClip={(clipId) => void duplicateClipFor(clipId)}
						onDeleteClip={(clipId) => void deleteClipFor(clipId)}
						keepOriginalAudio={keepOriginalAudio}
						exportSubtitles={exportSubtitles}
						fps={fps}
						resolution={exportResolution}
						aspect={editorAspect}
						onExportSettingsChange={(patch) => {
							if (patch.keepOriginalAudio !== undefined) setKeepOriginalAudio(patch.keepOriginalAudio);
							if (patch.exportSubtitles !== undefined) setExportSubtitles(patch.exportSubtitles);
							if (patch.fps !== undefined) setFps(patch.fps);
							if (patch.resolution !== undefined) setExportResolution(patch.resolution);
							if (patch.aspect !== undefined) {
								aspectTouchedRef.current = true;
								setEditorAspect(patch.aspect as EditorAspect);
							}
							saveExportPreferences({
								...(patch.keepOriginalAudio !== undefined ? { keepOriginalAudio: patch.keepOriginalAudio } : {}),
								...(patch.exportSubtitles !== undefined ? { subtitles: patch.exportSubtitles } : {}),
								...(patch.fps !== undefined ? { fps: patch.fps } : {}),
								...(patch.resolution !== undefined ? { resolution: patch.resolution } : {}),
								...(patch.aspect !== undefined ? { aspect: patch.aspect as EditorAspect } : {}),
							});
						}}
						subtitleStyle={subtitleStyle}
						onSubtitleStyleChange={(style) => setSubtitleStyle({ ...style, fontName: subtitleStyle.fontName })}
					/>
				</aside>
			</div>
			{exportModalOpen ? (
				<ExportModal
					aspect={editorAspect as ExportAspect}
					resolution={exportResolution as ExportResolution}
					fps={fps}
					keepOriginalAudio={keepOriginalAudio}
					subtitles={exportSubtitles}
					exporting={exporting}
					progress={exportProgress}
					result={exportResult}
					subtitleCount={cues.length}
					onChange={(values) => updateExportSettings(values)}
					onCancelExport={() => exportAbortRef.current?.abort()}
					onExport={(values) => {
						updateExportSettings(values);
						setExportResult(null);
						void exportWithSubtitles(values).then((ok) => {
							if (!ok) setExportModalOpen(false);
						});
					}}
					onClose={() => {
						setExportModalOpen(false);
						setExportResult(null);
					}}
				/>
			) : null}
			{previewOpen && exportResult ? (
				<MediaLightbox
					url={exportResult}
					kind="video"
					title={t("studio.editor.previewResult")}
					onClose={() => setPreviewOpen(false)}
				/>
			) : null}
		</div>
	);
}
