import { useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import type { ContentProjectCommand } from "../project/commands";
import type { ContentProjectDocument, TimelineClip, TimelineTrack } from "../project/types";
import { listTimelineRenderEntries } from "./timeline-render";
import type { ContentSubtitleCue } from "./timeline-captions";
import { EditorPreviewMonitor } from "./EditorPreviewMonitor";
import type { SubtitlePresetId, SubtitleStyleInput } from "./editor-filters";

const MIN_TIMELINE_DURATION = 30;
const SNAP_THRESHOLD_SEC = 0.18;
const TRACK_HEADER_WIDTH = 184;
const MIN_ZOOM = 20;
const MAX_ZOOM = 240;
const DEFAULT_ZOOM = 80;

export type EditorSelection = { kind: "clip" | "subtitle"; id: string } | null;

function clipTimelineLength(clip: TimelineClip): number {
	const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
	return Math.max(0, clip.duration) / speed;
}

function timelineDuration(project: ContentProjectDocument): number {
	const clipEnd = project.timeline.tracks.reduce(
		(maximum, track) =>
			track.clips.reduce((trackMaximum, clip) => Math.max(trackMaximum, clip.start + clipTimelineLength(clip)), maximum),
		0,
	);
	return Math.max(MIN_TIMELINE_DURATION, Math.ceil(clipEnd / 5) * 5);
}

function clipTitle(project: ContentProjectDocument, clip: TimelineClip, fallback: string): string {
	const asset = clip.assetId ? project.assets.find((candidate) => candidate.id === clip.assetId) : undefined;
	if (asset?.name) return asset.name;
	const source = project.graph.nodes.find((node) => node.id === clip.sourceNodeId);
	return source?.name?.trim() || fallback;
}

function parseAspectRatio(value: string | undefined): { width: number; height: number; label: string } | null {
	if (!value) return null;
	const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/);
	if (!match) return null;
	const width = Number(match[1]);
	const height = Number(match[2]);
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
	return { width, height, label: value.trim().replace("/", ":") };
}

function resolveStageAspectRatio(
	requested: string | undefined,
	asset: { width?: number; height?: number } | undefined,
): { width: number; height: number; label: string } {
	const parsed = parseAspectRatio(requested);
	if (parsed) return parsed;
	if (asset?.width && asset?.height && asset.width > 0 && asset.height > 0) {
		return { width: asset.width, height: asset.height, label: `${asset.width}:${asset.height}` };
	}
	return { width: 16, height: 9, label: "16:9" };
}

function waveformBars(seed: string): number[] {
	let hash = 2166136261;
	for (let index = 0; index < seed.length; index += 1) {
		hash ^= seed.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return Array.from({ length: 28 }, (_, index) => {
		hash = Math.imul(hash ^ (index + 17), 2246822519);
		return 20 + (Math.abs(hash) % 80);
	});
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName.toLowerCase();
	return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
}


interface StoredTrackFlags {
	readonly muted: ReadonlySet<string>;
	readonly hidden: ReadonlySet<string>;
}

function trackStorageKey(projectId: string | undefined): string {
	return `astravia.content.editorTracks.${projectId || "global"}`;
}

function readStoredTrackFlags(projectId: string | undefined): StoredTrackFlags {
	const muted = new Set<string>();
	const hidden = new Set<string>();
	if (typeof localStorage === "undefined") return { muted, hidden };
	try {
		const raw = localStorage.getItem(trackStorageKey(projectId));
		if (!raw) return { muted, hidden };
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { muted, hidden };
		for (const [trackId, value] of Object.entries(parsed as Record<string, unknown>)) {
			if (!value || typeof value !== "object" || Array.isArray(value)) continue;
			const flags = value as { hidden?: unknown; muted?: unknown };
			if (flags.hidden === true) hidden.add(trackId);
			if (flags.muted === true) muted.add(trackId);
		}
	} catch {
		// Ignore malformed or unavailable storage and fall back to defaults.
	}
	return { muted, hidden };
}


interface DragState {
	readonly clipId: string;
	readonly mode: "move" | "trim-start" | "trim-end";
	readonly pointerStartX: number;
	readonly zoom: number;
	readonly original: { start: number; duration: number; sourceIn: number; speed: number };
	readonly preview: { start: number; duration: number; sourceIn: number };
}

interface SubtitleDragState {
	readonly index: number;
	readonly mode: "move" | "trim-start" | "trim-end";
	readonly pointerStartX: number;
	readonly zoom: number;
	readonly original: ContentSubtitleCue;
	readonly preview: ContentSubtitleCue;
}

export interface TimelineWorkspaceProps {
	project: ContentProjectDocument;
	runtime?: ContentCreationPluginRuntime;
	cwd?: string | null;
	onSelectClip?: (clipId: string) => void;
	selectedClipId?: string | null;
	subtitleCues?: readonly ContentSubtitleCue[];
	onSubtitleCuesChange?: (cues: ContentSubtitleCue[]) => void;
	aspectRatio?: string;
	showExport?: boolean;
	selection?: EditorSelection;
	onSelectionChange?: (selection: EditorSelection) => void;
	fps?: number;
	resolutionLabel?: string;
	subtitlePreset?: SubtitlePresetId;
	subtitleStyle?: SubtitleStyleInput;
	previewFilter?: string;
	timelineHeight?: number;
	onTimelineResizeStart?: (event: ReactPointerEvent) => void;
}

export function TimelineWorkspace({
	project,
	runtime,
	cwd,
	onSelectClip,
	selectedClipId,
	subtitleCues,
	onSubtitleCuesChange,
	aspectRatio,
	showExport = true,
	selection: selectionProp,
	onSelectionChange,
	fps = 30,
	resolutionLabel,
	subtitlePreset = "classic",
	subtitleStyle,
	previewFilter = "none",
	timelineHeight = 296,
	onTimelineResizeStart,
}: TimelineWorkspaceProps) {
	const { t } = useTranslation();
	const duration = useMemo(() => timelineDuration(project), [project]);
	const timelineEntries = useMemo(() => listTimelineRenderEntries(project), [project]);
	const [playhead, setPlayhead] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [previewUrls, setPreviewUrls] = useState<ReadonlyMap<string, string>>(new Map());
	const [exporting, setExporting] = useState(false);
	const [exportProgress, setExportProgress] = useState(0);
	const [exportStatus, setExportStatus] = useState<string | null>(null);
	const [exportError, setExportError] = useState<string | null>(null);
	const [internalSelection, setInternalSelection] = useState<EditorSelection>(
		selectedClipId ? { kind: "clip", id: selectedClipId } : null,
	);
	const [dragState, setDragState] = useState<DragState | null>(null);
	const [subtitleDrag, setSubtitleDrag] = useState<SubtitleDragState | null>(null);
	const [snapGuide, setSnapGuide] = useState<number | null>(null);
	const [snapEnabled, setSnapEnabled] = useState(true);
	const [zoom, setZoom] = useState(DEFAULT_ZOOM);
	const trackMuted = useMemo(
		() => new Set(project.timeline.tracks.filter((track) => track.muted === true).map((track) => track.id)),
		[project.timeline.tracks],
	);
	const hasProjectPersistence = Boolean(runtime && cwd);
	const persistedSubtitleHidden = project.timeline.subtitleTrackHidden === true;
	const [localSubtitleHidden, setLocalSubtitleHidden] = useState(false);
	const subtitleHidden = hasProjectPersistence ? persistedSubtitleHidden : localSubtitleHidden;
	const trackHidden = useMemo(() => {
		const hidden = new Set(project.timeline.tracks.filter((track) => track.hidden === true).map((track) => track.id));
		if (subtitleHidden) hidden.add("subtitle-track");
		return hidden;
	}, [project.timeline.tracks, subtitleHidden]);
	const projectTracksKey = project.projectId ?? "global";
	const legacyTrackMigrationRef = useRef<string | null>(null);
	const dragRef = useRef<DragState | null>(null);
	const subtitleDragRef = useRef<SubtitleDragState | null>(null);
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const rulerLaneRef = useRef<HTMLDivElement | null>(null);

	const selection = selectionProp !== undefined ? selectionProp : internalSelection;
	const activeSelectedClipId = selection?.kind === "clip" ? selection.id : null;
	const activeSelectedSubtitleIndex =
		selection?.kind === "subtitle" && Number.isInteger(Number(selection.id)) ? Number(selection.id) : -1;

	// Compatibility prop: sync external selectedClipId changes while selection stays uncontrolled.
	useEffect(() => {
		if (selectionProp !== undefined) return;
		setInternalSelection(selectedClipId ? { kind: "clip", id: selectedClipId } : null);
	}, [selectedClipId, selectionProp]);

	const setSelection = useCallback(
		(next: EditorSelection) => {
			setInternalSelection(next);
			if (next?.kind === "clip") onSelectClip?.(next.id);
			onSelectionChange?.(next);
		},
		[onSelectClip, onSelectionChange],
	);

	useEffect(() => {
		let active = true;
		if (!runtime) {
			setPreviewUrls(new Map());
			return () => {
				active = false;
			};
		}
		const projectCwd = cwd ?? project.cwd;
		if (!projectCwd) {
			return () => {
				active = false;
			};
		}
		void runtime.assetPreviewResolver.resolveAll(projectCwd, project.assets).then((urls) => {
			if (active) setPreviewUrls(urls);
		});
		return () => {
			active = false;
		};
	}, [cwd, project.assets, project.cwd, runtime]);

	const activeVideoEntry =
		timelineEntries.video.find(({ clip }) => {
			const start = Math.max(0, clip.start);
			const length = clipTimelineLength(clip);
			return playhead >= start && playhead < start + length;
		}) ?? timelineEntries.video[0];
	const activePreviewAsset = activeVideoEntry?.clip.assetId
		? project.assets.find((asset) => asset.id === activeVideoEntry.clip.assetId)
		: undefined;
	const stageRatio = useMemo(
		() =>
			resolveStageAspectRatio(
				aspectRatio,
				activePreviewAsset ?? project.assets.find((asset) => asset.kind === "video" || asset.kind === "image"),
			),
		[activePreviewAsset, aspectRatio, project.assets],
	);

	const commitCommands = useCallback(
		(commands: readonly ContentProjectCommand[]) => {
			if (!runtime || !cwd || commands.length === 0) return;
			void runtime.workspace.dispatch(cwd, commands).catch((error) => {
				runtime.notifyError(t("timeline.export.failed"), error);
			});
		},
		[cwd, runtime, t],
	);


	const commitClipUpdate = useCallback(
		(command: ContentProjectCommand) => commitCommands([command]),
		[commitCommands],
	);

	// Legacy localStorage track flags are merged into the project once, then the old key is removed.
	useEffect(() => {
		if (legacyTrackMigrationRef.current === projectTracksKey) return;
		legacyTrackMigrationRef.current = projectTracksKey;
		const stored = readStoredTrackFlags(project.projectId);
		try {
			localStorage.removeItem(trackStorageKey(project.projectId));
		} catch {
			// ignore storage failures
		}
		if (stored.muted.size === 0 && stored.hidden.size === 0) return;
		const commands: ContentProjectCommand[] = [];
		for (const track of project.timeline.tracks) {
			const patch: { muted?: boolean; hidden?: boolean } = {};
			if (track.muted === undefined && stored.muted.has(track.id)) patch.muted = true;
			if (track.hidden === undefined && stored.hidden.has(track.id)) patch.hidden = true;
			if (Object.keys(patch).length > 0) {
				commands.push({ type: "timeline.track.update", trackId: track.id, ...patch });
			}
		}
		if (commands.length > 0) commitCommands(commands);
	}, [commitCommands, project.projectId, project.timeline.tracks, projectTracksKey]);

	const snapPoints = useMemo(() => {
		const points = new Set<number>([0, playhead]);
		for (const track of project.timeline.tracks) {
			for (const clip of track.clips) {
				if (clip.id === dragState?.clipId) continue;
				points.add(clip.start);
				points.add(clip.start + clipTimelineLength(clip));
			}
		}
		for (const [index, cue] of (subtitleCues ?? []).entries()) {
			if (subtitleDrag?.index === index) continue;
			points.add(cue.startMs / 1000);
			points.add(cue.endMs / 1000);
		}
		return [...points];
	}, [dragState?.clipId, playhead, project.timeline.tracks, subtitleCues, subtitleDrag?.index]);

	useEffect(() => {
		if (!dragState) return;
		const onPointerMove = (event: PointerEvent) => {
			const current = dragRef.current;
			if (!current) return;
			const deltaSec = (event.clientX - current.pointerStartX) / Math.max(1, current.zoom);
			const speed = current.original.speed > 0 ? current.original.speed : 1;
			let next = { ...current.preview };
			let snapped: number | null = null;
			const snap = (value: number): number => {
				if (!snapEnabled) return value;
				let nearest: number | null = null;
				let distance = SNAP_THRESHOLD_SEC;
				for (const point of snapPoints) {
					const gap = Math.abs(value - point);
					if (gap < distance) {
						distance = gap;
						nearest = point;
					}
				}
				if (nearest !== null) snapped = nearest;
				return nearest ?? value;
			};
			if (current.mode === "move") {
				next.start = Math.max(0, snap(current.original.start + deltaSec));
			} else if (current.mode === "trim-start") {
				const rawStart = Math.max(0, current.original.start + deltaSec);
				const boundary = snap(rawStart);
				const clamped = Math.min(
					current.original.start + current.original.duration / speed - 0.1,
					Math.max(0, boundary),
				);
				const delta = clamped - current.original.start;
				next.start = clamped;
				next.sourceIn = Math.max(0, current.original.sourceIn + delta * speed);
				next.duration = Math.max(0.1, current.original.duration - delta * speed);
			} else {
				const end = current.original.start + current.original.duration / speed + deltaSec;
				const boundary = snap(end);
				next.duration = Math.max(0.1, (boundary - current.original.start) * speed);
			}
			setSnapGuide(snapped);
			const updated = { ...current, preview: next };
			dragRef.current = updated;
			setDragState(updated);
		};
		const onPointerUp = () => {
			const current = dragRef.current;
			dragRef.current = null;
			setDragState(null);
			setSnapGuide(null);
			if (!current) return;
			const { original, preview } = current;
			if (
				Math.abs(preview.start - original.start) < 0.001 &&
				Math.abs(preview.duration - original.duration) < 0.001 &&
				Math.abs(preview.sourceIn - original.sourceIn) < 0.001
			) {
				return;
			}
			commitClipUpdate({
				type: "timeline.clip.update",
				clipId: current.clipId,
				start: preview.start,
				duration: preview.duration,
				sourceIn: preview.sourceIn,
			});
		};
		window.addEventListener("pointermove", onPointerMove);
		window.addEventListener("pointerup", onPointerUp);
		return () => {
			window.removeEventListener("pointermove", onPointerMove);
			window.removeEventListener("pointerup", onPointerUp);
		};
	}, [commitClipUpdate, dragState, snapEnabled, snapPoints]);

	useEffect(() => {
		if (!subtitleDrag || !subtitleCues || !onSubtitleCuesChange) return;
		const onPointerMove = (event: PointerEvent) => {
			const current = subtitleDragRef.current;
			if (!current) return;
			const deltaMs = ((event.clientX - current.pointerStartX) / Math.max(1, current.zoom)) * 1000;
			let snapped: number | null = null;
			const snapMs = (valueMs: number): number => {
				if (!snapEnabled) return Math.round(valueMs);
				const valueSec = valueMs / 1000;
				let nearest: number | null = null;
				let distance = SNAP_THRESHOLD_SEC;
				for (const point of snapPoints) {
					const gap = Math.abs(valueSec - point);
					if (gap < distance) {
						distance = gap;
						nearest = point;
					}
				}
				if (nearest === null) return Math.round(valueMs);
				snapped = nearest;
				return Math.round(nearest * 1000);
			};
			let preview = { ...current.preview };
			if (current.mode === "move") {
				const length = Math.max(200, current.original.endMs - current.original.startMs);
				const startMs = Math.max(0, snapMs(current.original.startMs + deltaMs));
				preview = { ...current.original, startMs, endMs: startMs + length };
			} else if (current.mode === "trim-start") {
				const startMs = clamp(
					snapMs(current.original.startMs + deltaMs),
					0,
					current.original.endMs - 200,
				);
				preview = { ...current.original, startMs };
			} else {
				const endMs = Math.max(
					current.original.startMs + 200,
					snapMs(current.original.endMs + deltaMs),
				);
				preview = { ...current.original, endMs };
			}
			setSnapGuide(snapped);
			const updated = { ...current, preview };
			subtitleDragRef.current = updated;
			setSubtitleDrag(updated);
		};
		const onPointerUp = () => {
			const current = subtitleDragRef.current;
			subtitleDragRef.current = null;
			setSubtitleDrag(null);
			setSnapGuide(null);
			if (!current) return;
			const next = subtitleCues.map((cue, index) => (index === current.index ? current.preview : cue));
			onSubtitleCuesChange(next);
		};
		window.addEventListener("pointermove", onPointerMove);
		window.addEventListener("pointerup", onPointerUp);
		return () => {
			window.removeEventListener("pointermove", onPointerMove);
			window.removeEventListener("pointerup", onPointerUp);
		};
	}, [onSubtitleCuesChange, snapEnabled, snapPoints, subtitleCues, subtitleDrag]);

	const startDrag = (
		event: ReactPointerEvent,
		clip: TimelineClip,
		mode: DragState["mode"],
	) => {
		if (!runtime || !cwd) return;
		event.preventDefault();
		event.stopPropagation();
		setSelection({ kind: "clip", id: clip.id });
		const state: DragState = {
			clipId: clip.id,
			mode,
			pointerStartX: event.clientX,
			zoom,
			original: { start: clip.start, duration: clip.duration, sourceIn: clip.sourceIn, speed: clip.speed },
			preview: { start: clip.start, duration: clip.duration, sourceIn: clip.sourceIn },
		};
		dragRef.current = state;
		setDragState(state);
	};

	const startSubtitleDrag = (
		event: ReactPointerEvent,
		index: number,
		cue: ContentSubtitleCue,
		mode: SubtitleDragState["mode"],
	) => {
		if (!onSubtitleCuesChange) return;
		event.preventDefault();
		event.stopPropagation();
		setSelection({ kind: "subtitle", id: String(index) });
		const state: SubtitleDragState = {
			index,
			mode,
			pointerStartX: event.clientX,
			zoom,
			original: { ...cue },
			preview: { ...cue },
		};
		subtitleDragRef.current = state;
		setSubtitleDrag(state);
	};

	const splitClipAtPlayhead = useCallback(() => {
		const clipId = activeSelectedClipId;
		if (!clipId || !Number.isFinite(playhead)) return;
		const track = project.timeline.tracks.find((candidate) =>
			candidate.clips.some((clip) => clip.id === clipId),
		);
		const clip = track?.clips.find((candidate) => candidate.id === clipId);
		if (!clip) return;
		const speed = clip.speed > 0 ? clip.speed : 1;
		const sourceOffset = Math.max(0, (playhead - clip.start) * speed);
		if (playhead <= clip.start || sourceOffset >= clip.duration - 0.01) return;
		commitCommands([
			{ type: "timeline.clip.trim", clipId: clip.id, sourceIn: clip.sourceIn, duration: sourceOffset },
			{
				type: "timeline.clip.add",
				clip: {
					trackId: clip.trackId,
					assetId: clip.assetId,
					sourceNodeId: clip.sourceNodeId,
					start: playhead,
					duration: clip.duration - sourceOffset,
					sourceIn: clip.sourceIn + sourceOffset,
					speed,
				},
			},
		]);
	}, [activeSelectedClipId, commitCommands, playhead, project.timeline.tracks]);

	const duplicateSelectedClip = useCallback(() => {
		const clipId = activeSelectedClipId;
		if (clipId) {
			for (const track of project.timeline.tracks) {
				const clip = track.clips.find((candidate) => candidate.id === clipId);
				if (!clip) continue;
				commitCommands([
					{
						type: "timeline.clip.add",
						clip: {
							trackId: clip.trackId,
							assetId: clip.assetId,
							sourceNodeId: clip.sourceNodeId,
							start: clip.start + clipTimelineLength(clip),
							duration: clip.duration,
							sourceIn: clip.sourceIn,
							speed: clip.speed,
						},
					},
				]);
				return;
			}
			return;
		}
		if (activeSelectedSubtitleIndex < 0 || !subtitleCues || !onSubtitleCuesChange) return;
		const source = subtitleCues[activeSelectedSubtitleIndex];
		if (!source) return;
		const duration = Math.max(200, source.endMs - source.startMs);
		const next = [
			...subtitleCues,
			{ ...source, startMs: source.endMs, endMs: source.endMs + duration },
		];
		onSubtitleCuesChange(next);
		setSelection({ kind: "subtitle", id: String(next.length - 1) });
	}, [
		activeSelectedClipId,
		activeSelectedSubtitleIndex,
		commitCommands,
		onSubtitleCuesChange,
		project.timeline.tracks,
		setSelection,
		subtitleCues,
	]);

	const deleteSelectedClip = useCallback(() => {
		if (activeSelectedClipId) {
			commitCommands([{ type: "timeline.clip.delete", clipId: activeSelectedClipId }]);
			setSelection(null);
			return;
		}
		if (activeSelectedSubtitleIndex < 0 || !subtitleCues || !onSubtitleCuesChange) return;
		onSubtitleCuesChange(subtitleCues.filter((_, index) => index !== activeSelectedSubtitleIndex));
		setSelection(null);
	}, [
		activeSelectedClipId,
		activeSelectedSubtitleIndex,
		commitCommands,
		onSubtitleCuesChange,
		setSelection,
		subtitleCues,
	]);

	const closeVideoGaps = useCallback(() => {
		const track = project.timeline.tracks.find((candidate) => candidate.kind === "video");
		if (!track) return;
		const sorted = [...track.clips].sort((left, right) => left.start - right.start);
		let cursor = 0;
		const commands: ContentProjectCommand[] = [];
		for (const clip of sorted) {
			if (Math.abs(clip.start - cursor) > 0.001) {
				commands.push({ type: "timeline.clip.move", clipId: clip.id, trackId: track.id, start: cursor });
			}
			cursor += clipTimelineLength(clip);
		}
		commitCommands(commands);
	}, [commitCommands, project.timeline.tracks]);

	const addSubtitleAtPlayhead = useCallback(() => {
		if (!subtitleCues || !onSubtitleCuesChange) return;
		const next = [
			...subtitleCues,
			{
				startMs: Math.round(playhead * 1000),
				endMs: Math.round((playhead + 2) * 1000),
				text: t("studio.editor.tl.addSubtitleText"),
			},
		];
		onSubtitleCuesChange(next);
		setSelection({ kind: "subtitle", id: String(next.length - 1) });
	}, [onSubtitleCuesChange, playhead, setSelection, subtitleCues, t]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
			if (event.key.toLowerCase() !== "s" || isEditableTarget(event.target)) return;
			if (!activeSelectedClipId) return;
			event.preventDefault();
			splitClipAtPlayhead();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [activeSelectedClipId, splitClipAtPlayhead]);

	const updateTrackFlag = (track: TimelineTrack | string, flag: "muted" | "hidden") => {
		if (typeof track === "string") {
			const next = !subtitleHidden;
			if (hasProjectPersistence) {
				commitCommands([{ type: "timeline.subtitle-track.set", hidden: next }]);
			} else {
				setLocalSubtitleHidden(next);
			}
			return;
		}
		const next = !Boolean(track[flag]);
		commitCommands([{ type: "timeline.track.update", trackId: track.id, [flag]: next }]);
	};

	useEffect(() => {
		if (!playing) return;
		const timer = window.setInterval(() => {
			setPlayhead((current) => {
				const next = current + 0.1;
				if (next >= duration) {
					setPlaying(false);
					return 0;
				}
				return next;
			});
		}, 100);
		return () => window.clearInterval(timer);
	}, [duration, playing]);

	const exportTimeline = async () => {
		if (!runtime || exporting) return;
		if (!cwd) {
			setExportError(t("timeline.export.failed"));
			return;
		}
		if (timelineEntries.video.length === 0) {
			setExportError(t("timeline.export.empty"));
			return;
		}
		setExporting(true);
		setExportProgress(0);
		setExportError(null);
		setExportStatus(t("timeline.export.exporting"));
		try {
			const result = await runtime.renderTimeline(cwd, {
				onProgress: (progress) => setExportProgress(Math.max(0, Math.min(1, progress))),
			});
			setExportStatus(t("timeline.export.saved", { path: result.outputPath }));
		} catch (error) {
			const message = t("timeline.export.failed");
			setExportError(message);
			setExportStatus(null);
			runtime.notifyError(message, error);
		} finally {
			setExporting(false);
		}
	};

	const timelineWidth = Math.max(duration * zoom, 320);
	const ticks = useMemo(() => {
		const majorStep = zoom < 40 ? 10 : zoom < 70 ? 5 : zoom < 130 ? 2 : 1;
		const result: Array<{ time: number; major: boolean }> = [];
		for (let time = 0; time <= duration + 0.0001; time += majorStep / 2) {
			const rounded = Number(time.toFixed(3));
			const isMajor = Math.abs(rounded / majorStep - Math.round(rounded / majorStep)) < 0.001;
			result.push({ time: rounded, major: isMajor });
		}
		return result;
	}, [duration, zoom]);

	const zoomPercent = Math.round((zoom / DEFAULT_ZOOM) * 100);

	const seekFromRuler = (clientX: number, lane: HTMLElement) => {
		if (!Number.isFinite(clientX)) return;
		const rect = lane.getBoundingClientRect();
		const x = rect.width > 0 ? clientX - rect.left : clientX;
		const next = clamp(x / zoom, 0, duration);
		if (Number.isFinite(next)) setPlayhead(next);
	};

	const scrubPlayhead = (event: ReactPointerEvent) => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const lane = rulerLaneRef.current ?? (event.currentTarget as HTMLElement);
		seekFromRuler(event.clientX, lane);
		const onMove = (moveEvent: PointerEvent) => seekFromRuler(moveEvent.clientX, lane);
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onUp);
	};

	const startPlayheadDrag = (event: ReactPointerEvent) => scrubPlayhead(event);

	const startLaneScrub = (event: ReactPointerEvent) => {
		if (event.button !== 0 || event.target !== event.currentTarget) return;
		event.preventDefault();
		setSelection(null);
		const lane = event.currentTarget as HTMLElement;
		seekFromRuler(event.clientX, lane);
		const onMove = (moveEvent: PointerEvent) => seekFromRuler(moveEvent.clientX, lane);
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onUp);
	};

	const renderClip = (track: TimelineTrack, clip: TimelineClip) => {
		const isDragging = dragState?.clipId === clip.id;
		const active = dragState && isDragging ? dragState.preview : null;
		const start = active?.start ?? clip.start;
		const length = clipTimelineLength({ ...clip, duration: active?.duration ?? clip.duration });
		const selected = activeSelectedClipId === clip.id;
		const asset = clip.assetId ? project.assets.find((candidate) => candidate.id === clip.assetId) : undefined;
		const previewUrl = clip.assetId ? previewUrls.get(clip.assetId) : undefined;
		const isAudio = asset?.kind === "audio" || track.kind === "audio";
		const muted = Boolean(clip.muted) || trackMuted.has(track.id);
		const hasFilter =
			Math.abs(clip.brightness ?? 0) > 0.001 ||
			Math.abs((clip.contrast ?? 1) - 1) > 0.001 ||
			Math.abs((clip.saturation ?? 1) - 1) > 0.001;
		const style = { left: `${start * zoom}px`, width: `${Math.max(18, length * zoom)}px` };
		const commonProps = {
			style,
			title: `${start.toFixed(1)}s – ${(start + length).toFixed(1)}s`,
			"data-testid": `timeline-clip-${clip.id}`,
			"data-selected": selected || undefined,
		};
		if (isAudio) {
			const bars = waveformBars(clip.id);
			const isBgm = track.id !== "audio-1";
			return (
				<div
					key={clip.id}
					{...commonProps}
					className={`otv-ve-clip otv-ve-clip-audio${isBgm ? " is-bgm" : ""}${selected ? " is-selected" : ""}${muted ? " is-muted" : ""}${previewUrl ? "" : " is-missing"}`}
					onClick={(event) => {
						event.stopPropagation();
						setSelection({ kind: "clip", id: clip.id });
					}}
					onPointerDown={(event) => startDrag(event, clip, "move")}
				>
					<div className="otv-ve-clip-body">
						<div className="otv-ve-audio-head">
							<span className="otv-ve-clip-tag">
								{isBgm ? t("studio.editor.audio.bgm") : t("studio.editor.audio.voiceover")}
							</span>
							<span className="otv-ve-clip-title">{clipTitle(project, clip, t("timeline.clip.untitled"))}</span>
							<span className="otv-ve-clip-badge">{Math.round((clip.volume ?? 1) * 100)}%</span>
						</div>
						<svg
							className="otv-ve-waveform-svg"
							viewBox="0 0 100 12"
							preserveAspectRatio="none"
							aria-hidden="true"
						>
							{bars.map((height, index) => (
								<rect
									key={index}
									x={(index / bars.length) * 100}
									y={12 - (height / 100) * 12}
									width={100 / bars.length - 0.4}
									height={(height / 100) * 12}
									fill="currentColor"
								/>
							))}
						</svg>
					</div>
					<div
						className="otv-ve-trim-handle is-left"
						role="separator"
						aria-label={t("timeline.clip.trimStart")}
						onPointerDown={(event) => startDrag(event, clip, "trim-start")}
					/>
					<div
						className="otv-ve-trim-handle is-right"
						role="separator"
						aria-label={t("timeline.clip.trimEnd")}
						onPointerDown={(event) => startDrag(event, clip, "trim-end")}
					/>
				</div>
			);
		}
		return (
			<div
				key={clip.id}
				{...commonProps}
				className={`otv-ve-clip otv-ve-clip-video${selected ? " is-selected" : ""}${muted ? " is-muted" : ""}`}
				onClick={(event) => {
					event.stopPropagation();
					setSelection({ kind: "clip", id: clip.id });
				}}
				onPointerDown={(event) => startDrag(event, clip, "move")}
			>
				{previewUrl && asset?.kind === "image" ? (
					<div className="otv-ve-clip-thumb">
						<img src={previewUrl} alt="" draggable={false} />
					</div>
				) : previewUrl && asset?.kind === "video" ? (
					<div className="otv-ve-clip-thumb">
						<video src={previewUrl} muted preload="metadata" />
					</div>
				) : null}
				<div className="otv-ve-clip-body">
					<div className="otv-ve-clip-info">
						<span className="otv-ve-clip-title">{clipTitle(project, clip, t("timeline.clip.untitled"))}</span>
						<div className="otv-ve-clip-badges">
							<span className="otv-ve-clip-badge">{length.toFixed(1)}s</span>
							{clip.speed !== 1 ? (
								<span className="otv-ve-clip-badge is-accent">{clip.speed}×</span>
							) : null}
							{hasFilter ? (
								<span className="otv-ve-clip-badge is-filter">{t("studio.editor.clip.filters")}</span>
							) : null}
							{clip.muted ? <span className="otv-ve-clip-badge">{t("action.mute")}</span> : null}
						</div>
					</div>
				</div>
				{clip.transition && clip.transition !== "none" ? (
					<span className="otv-ve-clip-trans-chip">{t(`studio.editor.transition.${clip.transition}`)}</span>
				) : null}
				<div
					className="otv-ve-trim-handle is-left"
					role="separator"
					aria-label={t("timeline.clip.trimStart")}
					onPointerDown={(event) => startDrag(event, clip, "trim-start")}
				/>
				<div
					className="otv-ve-trim-handle is-right"
					role="separator"
					aria-label={t("timeline.clip.trimEnd")}
					onPointerDown={(event) => startDrag(event, clip, "trim-end")}
				/>
			</div>
		);
	};

	const videoTracks = project.timeline.tracks.filter((track) => track.kind === "video");
	const audioTracks = project.timeline.tracks.filter((track) => track.kind === "audio");

	return (
		<div className="otv-ve-timeline-shell">
			<EditorPreviewMonitor
				project={project}
				previewUrls={previewUrls}
				playhead={playhead}
				duration={duration}
				playing={playing}
				onTogglePlay={() => setPlaying((value) => !value)}
				onSeek={(time) => setPlayhead(clamp(time, 0, duration))}
				fps={fps}
				stageLabel={stageRatio.label}
				aspectValue={stageRatio.width / stageRatio.height}
				resolutionLabel={resolutionLabel}
				subtitleCues={subtitleCues}
				subtitlePreset={subtitlePreset}
				subtitleStyle={subtitleStyle}
				previewFilter={previewFilter}
				subtitlesVisible={!trackHidden.has("subtitle-track")}
			/>
			<section
				className="otv-ve-bottom"
				style={{ height: timelineHeight, maxHeight: "none" }}
				aria-label={t("studio.editor.timelineLabel")}
			>
				<div
					className="otv-ve-resize-handle"
					role="separator"
					aria-orientation="horizontal"
					aria-label={t("studio.editor.timelineResize")}
					onPointerDown={onTimelineResizeStart}
				/>
				<div className="otv-ve-timeline">
			<div className="otv-ve-tl-toolbar">
				<div className="otv-ve-tl-tools">
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("studio.editor.tl.split")}
						title={t("studio.editor.tl.split")}
						data-testid="tl-split"
						disabled={!activeSelectedClipId}
						onClick={() => splitClipAtPlayhead()}
					>
						<span className="icon-[lucide--scissors] block size-3.5" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("studio.editor.tl.duplicate")}
						title={t("studio.editor.tl.duplicate")}
						data-testid="tl-duplicate"
						disabled={!activeSelectedClipId && activeSelectedSubtitleIndex < 0}
						onClick={() => duplicateSelectedClip()}
					>
						<span className="icon-[lucide--copy] block size-3.5" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("studio.editor.tl.delete")}
						title={t("studio.editor.tl.delete")}
						data-testid="tl-delete"
						disabled={!activeSelectedClipId && activeSelectedSubtitleIndex < 0}
						onClick={() => deleteSelectedClip()}
					>
						<span className="icon-[lucide--trash-2] block size-3.5" aria-hidden="true" />
					</button>
					<span className="otv-ve-tl-divider" aria-hidden="true" />
					<button
						type="button"
						className="otv-ve-header-btn"
						data-testid="tl-close-gaps"
						onClick={() => closeVideoGaps()}
					>
						{t("studio.editor.closeGaps")}
					</button>
					{subtitleCues && onSubtitleCuesChange ? (
						<button
							type="button"
							className="otv-ve-header-btn otv-ve-header-btn-icon"
							aria-label={t("studio.editor.tl.addSubtitle")}
							title={t("studio.editor.tl.addSubtitle")}
							data-testid="tl-add-subtitle"
							onClick={() => addSubtitleAtPlayhead()}
						>
							<span className="icon-[lucide--captions] block size-3.5" aria-hidden="true" />
						</button>
					) : null}
					<span className="otv-ve-tl-divider" aria-hidden="true" />
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("action.undo")}
						title={t("action.undo")}
						data-testid="tl-undo"
						onClick={() => void runtime?.workspace.undo(cwd ?? null)}
					>
						<span className="icon-[lucide--undo-2] block size-3.5" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("action.redo")}
						title={t("action.redo")}
						data-testid="tl-redo"
						onClick={() => void runtime?.workspace.redo(cwd ?? null)}
					>
						<span className="icon-[lucide--redo-2] block size-3.5" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-editor-toggle"
						aria-pressed={snapEnabled}
						data-testid="tl-snap"
						onClick={() => setSnapEnabled((value) => !value)}
					>
						<span className="icon-[lucide--magnet] block size-3.5" aria-hidden="true" />
						<span>{t("studio.editor.tl.snap")}</span>
					</button>
				</div>
				<div className="otv-ve-tl-tools">
					{showExport ? (
						<>
							<button
								type="button"
								className="otv-ve-header-btn"
								disabled={exporting || timelineEntries.video.length === 0 || !runtime}
								onClick={() => void exportTimeline()}
							>
								{exporting
									? `${t("timeline.export.exporting")} ${Math.round(exportProgress * 100)}%`
									: t("timeline.export")}
							</button>
							{exportStatus ? <span className="otv-ve-clip-badge">{exportStatus}</span> : null}
							{exportError ? <span className="otv-ve-clip-badge text-destructive">{exportError}</span> : null}
						</>
					) : null}
					<div className="otv-ve-zoom-box">
						<button
							type="button"
							className="otv-ve-header-btn otv-ve-header-btn-icon"
							aria-label={t("studio.editor.tl.zoomOut")}
							title={t("studio.editor.tl.zoomOut")}
							data-testid="tl-zoom-out"
							onClick={() => setZoom((value) => clamp(value - 20, MIN_ZOOM, MAX_ZOOM))}
						>
							<span className="icon-[lucide--minus] block size-3.5" aria-hidden="true" />
						</button>
						<input
							type="range"
							className="otv-ve-zoom-slider"
							aria-label={t("studio.editor.tl.zoomLabel")}
							min={MIN_ZOOM}
							max={MAX_ZOOM}
							step={10}
							value={zoom}
							data-testid="tl-zoom-slider"
							onChange={(event) => setZoom(Number(event.target.value))}
						/>
						<button
							type="button"
							className="otv-ve-header-btn otv-ve-header-btn-icon"
							aria-label={t("studio.editor.tl.zoomIn")}
							title={t("studio.editor.tl.zoomIn")}
							data-testid="tl-zoom-in"
							onClick={() => setZoom((value) => clamp(value + 20, MIN_ZOOM, MAX_ZOOM))}
						>
							<span className="icon-[lucide--plus] block size-3.5" aria-hidden="true" />
						</button>
						<span className="otv-ve-zoom-label" data-testid="tl-zoom-label">
							{zoomPercent}%
						</span>
						<button
							type="button"
							className="otv-ve-header-btn"
							data-testid="tl-fit"
							onClick={() => {
								const width = scrollRef.current?.clientWidth ?? 800;
								const available = Math.max(320, width - TRACK_HEADER_WIDTH);
								setZoom(clamp(Math.floor(available / Math.max(1, duration)), MIN_ZOOM, MAX_ZOOM));
							}}
						>
							{t("studio.editor.tl.fit")}
						</button>
					</div>
				</div>
			</div>
			<div
				ref={scrollRef}
				className="otv-ve-tl-scroll"
				onWheel={(event) => {
					if (!event.ctrlKey && !event.metaKey) return;
					event.preventDefault();
					setZoom((value) => clamp(value + (event.deltaY < 0 ? 10 : -10), MIN_ZOOM, MAX_ZOOM));
				}}
			>
				<div className="otv-ve-tl-grid" style={{ width: TRACK_HEADER_WIDTH + timelineWidth }}>
					<div className="otv-ve-tl-row is-ruler">
						<div className="otv-ve-track-header is-ruler">
							<span className="otv-ve-track-title">{t("timeline.playhead")}</span>
							<span className="otv-ve-clip-badge">{playhead.toFixed(1)}s</span>
						</div>
						<div
							ref={rulerLaneRef}
							className="otv-ve-ruler-lane"
							data-testid="tl-ruler"
							style={{ width: timelineWidth }}
							onPointerDown={scrubPlayhead}
						>
							{ticks.map((tick) =>
								tick.major ? (
									<div
										key={tick.time}
										className="otv-ve-ruler-tick"
										style={{ left: `${tick.time * zoom}px` }}
									>
										{tick.time}s
									</div>
								) : (
									<div
										key={tick.time}
										className="otv-ve-ruler-subtick"
										style={{ left: `${tick.time * zoom}px` }}
									/>
								),
							)}
							<div
								className="otv-ve-playhead-head"
								data-testid="tl-playhead-head"
								style={{ left: `${playhead * zoom}px` }}
								onPointerDown={startPlayheadDrag}
							/>
						</div>
					</div>
					{videoTracks.map((track) => (
						<div className="otv-ve-tl-row is-video" key={track.id}>
							<div className="otv-ve-track-header">
								<span className="otv-ve-track-title">
									<span className="icon-[lucide--film] block size-3.5" aria-hidden="true" />
									V1 · {t("track.role.video")}
								</span>
								<span className="otv-ve-track-actions">
									<span className="otv-ve-clip-badge">{track.clips.length}</span>
									<button
										type="button"
										className="otv-ve-header-btn otv-ve-header-btn-icon"
										aria-label={t("studio.editor.track.visibility")}
										title={t("studio.editor.track.visibility")}
										aria-pressed={!trackHidden.has(track.id)}
										data-testid={`track-visible-${track.id}`}
										onClick={() => updateTrackFlag(track, "hidden")}
									>
										<span
											className={`${trackHidden.has(track.id) ? "icon-[lucide--eye-off]" : "icon-[lucide--eye]"} block size-3.5`}
											aria-hidden="true"
										/>
									</button>
									<button
										type="button"
										className="otv-ve-header-btn otv-ve-header-btn-icon"
										aria-label={t("studio.editor.track.mute")}
										title={t("studio.editor.track.mute")}
										aria-pressed={trackMuted.has(track.id)}
										data-testid={`track-mute-${track.id}`}
										onClick={() => updateTrackFlag(track, "muted")}
									>
										<span
											className={`${trackMuted.has(track.id) ? "icon-[lucide--volume-x]" : "icon-[lucide--volume-2]"} block size-3.5`}
											aria-hidden="true"
										/>
									</button>
								</span>
							</div>
							<div
								className="otv-ve-track-lane is-video"
								data-timeline-track={track.id}
								style={{ width: timelineWidth }}
								onPointerDown={startLaneScrub}
							>
								{track.clips.map((clip) => renderClip(track, clip))}
							</div>
						</div>
					))}
					{subtitleCues && onSubtitleCuesChange ? (
						<div className="otv-ve-tl-row is-subtitle">
							<div className="otv-ve-track-header">
								<span className="otv-ve-track-title">
									<span className="icon-[lucide--captions] block size-3.5" aria-hidden="true" />
									T1 · {t("track.role.subtitles")}
								</span>
								<span className="otv-ve-track-actions">
									<span className="otv-ve-clip-badge">{subtitleCues.length}</span>
									<button
										type="button"
										className="otv-ve-header-btn otv-ve-header-btn-icon"
										aria-label={t("studio.editor.track.visibility")}
										title={t("studio.editor.track.visibility")}
										aria-pressed={!trackHidden.has("subtitle-track")}
										data-testid="track-visible-subtitle-track"
										onClick={() => updateTrackFlag("subtitle-track", "hidden")}
									>
										<span
											className={`${trackHidden.has("subtitle-track") ? "icon-[lucide--eye-off]" : "icon-[lucide--eye]"} block size-3.5`}
											aria-hidden="true"
										/>
									</button>
									<button
										type="button"
										className="otv-ve-header-btn otv-ve-header-btn-icon"
										aria-label={t("studio.editor.track.addSubtitle")}
										title={t("studio.editor.track.addSubtitle")}
										data-testid="track-add-subtitle"
										onClick={() => addSubtitleAtPlayhead()}
									>
										<span className="icon-[lucide--plus] block size-3.5" aria-hidden="true" />
									</button>
								</span>
							</div>
							<div
								className="otv-ve-track-lane is-subtitle"
								data-timeline-track="subtitle-track"
								style={{ width: timelineWidth }}
								onPointerDown={startLaneScrub}
							>
								{subtitleCues.map((cue, index) => {
									const active = subtitleDrag?.index === index ? subtitleDrag.preview : cue;
									const startSec = active.startMs / 1000;
									const endSec = Math.max(startSec + 0.2, active.endMs / 1000);
									const selected = selection?.kind === "subtitle" && selection.id === String(index);
									return (
										<div
											key={index}
											className={`otv-ve-clip otv-ve-clip-subtitle${selected ? " is-selected" : ""}`}
											style={{
												left: `${startSec * zoom}px`,
												width: `${Math.max(18, (endSec - startSec) * zoom)}px`,
											}}
											title={`${startSec.toFixed(1)}s - ${endSec.toFixed(1)}s · ${active.text}`}
											data-testid={`timeline-subtitle-${index}`}
											data-selected={selected || undefined}
											onClick={(event) => {
												event.stopPropagation();
												setSelection({ kind: "subtitle", id: String(index) });
											}}
											onPointerDown={(event) => startSubtitleDrag(event, index, cue, "move")}
										>
											<div className="otv-ve-clip-body">
												<span className="otv-ve-clip-title">{active.text}</span>
											</div>
											<div
												className="otv-ve-trim-handle is-left"
												role="separator"
												aria-label={t("timeline.clip.trimStart")}
												onPointerDown={(event) => startSubtitleDrag(event, index, cue, "trim-start")}
											/>
											<div
												className="otv-ve-trim-handle is-right"
												role="separator"
												aria-label={t("timeline.clip.trimEnd")}
												onPointerDown={(event) => startSubtitleDrag(event, index, cue, "trim-end")}
											/>
										</div>
									);
								})}
							</div>
						</div>
					) : null}
					{audioTracks.map((track) => (
						<div className="otv-ve-tl-row is-audio" key={track.id}>
							<div className="otv-ve-track-header">
								<span className="otv-ve-track-title">
									<span className="icon-[lucide--audio-lines] block size-3.5" aria-hidden="true" />
									{track.id === "audio-2"
										? `A2 · ${t("track.role.bgm")}`
										: `A1 · ${t("track.role.voiceover")}`}
								</span>
								<span className="otv-ve-track-actions">
									<span className="otv-ve-clip-badge">{track.clips.length}</span>
									<button
										type="button"
										className="otv-ve-header-btn otv-ve-header-btn-icon"
										aria-label={t("studio.editor.track.visibility")}
										title={t("studio.editor.track.visibility")}
										aria-pressed={!trackHidden.has(track.id)}
										data-testid={`track-visible-${track.id}`}
										onClick={() => updateTrackFlag(track, "hidden")}
									>
										<span
											className={`${trackHidden.has(track.id) ? "icon-[lucide--eye-off]" : "icon-[lucide--eye]"} block size-3.5`}
											aria-hidden="true"
										/>
									</button>
									<button
										type="button"
										className="otv-ve-header-btn otv-ve-header-btn-icon"
										aria-label={t("studio.editor.track.mute")}
										title={t("studio.editor.track.mute")}
										aria-pressed={trackMuted.has(track.id)}
										data-testid={`track-mute-${track.id}`}
										onClick={() => updateTrackFlag(track, "muted")}
									>
										<span
											className={`${trackMuted.has(track.id) ? "icon-[lucide--volume-x]" : "icon-[lucide--volume-2]"} block size-3.5`}
											aria-hidden="true"
										/>
									</button>
								</span>
							</div>
							<div
								className="otv-ve-track-lane"
								data-timeline-track={track.id}
								style={{ width: timelineWidth }}
								onPointerDown={startLaneScrub}
							>
								{track.clips.map((clip) => renderClip(track, clip))}
							</div>
						</div>
					))}
					{snapGuide !== null ? (
						<div
							className="otv-ve-playhead-line"
							style={{ left: TRACK_HEADER_WIDTH + snapGuide * zoom, opacity: 0.5 }}
							aria-hidden="true"
						/>
					) : null}
					<div
						className="otv-ve-playhead-line"
						data-testid="tl-playhead-line"
						style={{ left: TRACK_HEADER_WIDTH + playhead * zoom }}
					/>
				</div>
			</div>
				</div>
			</section>
		</div>
	);
}
