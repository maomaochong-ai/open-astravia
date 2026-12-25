import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ContentProjectDocument } from "../project/types";
import type { ContentSubtitleCue } from "./timeline-captions";
import type { SubtitlePresetId, SubtitleStyleInput } from "./editor-filters";

export interface EditorPreviewMonitorProps {
	project: ContentProjectDocument;
	previewUrls: ReadonlyMap<string, string>;
	playhead: number;
	duration: number;
	playing: boolean;
	onTogglePlay: () => void;
	onSeek: (time: number) => void;
	fps: number;
	stageLabel: string;
	aspectValue?: number;
	resolutionLabel?: string;
	subtitleCues?: readonly ContentSubtitleCue[];
	subtitlePreset?: SubtitlePresetId;
	subtitleStyle?: SubtitleStyleInput;
	previewFilter?: string;
	subtitlesVisible?: boolean;
}

function clampTime(value: number, max: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(max, value));
}

export function formatEditorTimecode(seconds: number, fps: number): string {
	const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
	const safeFps = Number.isFinite(fps) && fps > 0 ? Math.round(fps) : 30;
	const totalFrames = Math.round(safeSeconds * safeFps);
	const frames = totalFrames % safeFps;
	const totalWholeSeconds = Math.floor(totalFrames / safeFps);
	const secs = totalWholeSeconds % 60;
	const minutes = Math.floor(totalWholeSeconds / 60);
	return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

function retryUrl(url: string, retry: number): string {
	if (!retry || url.startsWith("data:") || url.startsWith("blob:")) return url;
	return `${url}${url.includes("?") ? "&" : "?"}retry=${retry}`;
}

/**
 * Preview monitor ported to upstream `.otv-ve-monitor` / `.otv-ve-stage-*` / `.otv-ve-transport` structure.
 */
export function EditorPreviewMonitor({
	project,
	previewUrls,
	playhead,
	duration,
	playing,
	onTogglePlay,
	onSeek,
	fps,
	stageLabel,
	aspectValue,
	resolutionLabel,
	subtitleCues = [],
	subtitlePreset = "classic",
	subtitleStyle,
	previewFilter = "none",
	subtitlesVisible = true,
}: EditorPreviewMonitorProps) {
	const { t } = useTranslation();
	const monitorRef = useRef<HTMLDivElement | null>(null);
	const videoRef = useRef<HTMLVideoElement | null>(null);
	const [muted, setMuted] = useState(false);
	const [failedUrl, setFailedUrl] = useState<string | null>(null);
	const [retryCount, setRetryCount] = useState(0);
	const [fullscreenSupported, setFullscreenSupported] = useState(false);
	const [isFullscreen, setIsFullscreen] = useState(false);

	const activeEntry = useMemo(() => {
		const videoClips = project.timeline.tracks
			.filter((track) => track.kind === "video")
			.flatMap((track) => track.clips);
		const current = videoClips.find((clip) => {
			const speed = clip.speed > 0 ? clip.speed : 1;
			const length = clip.duration / speed;
			return playhead >= clip.start && playhead < clip.start + length;
		});
		return current ?? videoClips[0] ?? null;
	}, [playhead, project.timeline.tracks]);

	const activeAsset = activeEntry?.assetId
		? project.assets.find((asset) => asset.id === activeEntry.assetId)
		: undefined;
	const rawUrl = activeEntry?.assetId ? previewUrls.get(activeEntry.assetId) : undefined;
	const resolvedUrl = rawUrl ? retryUrl(rawUrl, retryCount) : undefined;
	const failed = Boolean(resolvedUrl && failedUrl === resolvedUrl);

	useEffect(() => {
		setFailedUrl(null);
		setRetryCount(0);
	}, [rawUrl]);

	useEffect(() => {
		setFullscreenSupported(typeof document !== "undefined" && Boolean(document.fullscreenEnabled));
		const onChange = () => {
			setIsFullscreen(Boolean(monitorRef.current && document.fullscreenElement === monitorRef.current));
		};
		document.addEventListener("fullscreenchange", onChange);
		return () => document.removeEventListener("fullscreenchange", onChange);
	}, []);

	useEffect(() => {
		const video = videoRef.current;
		if (!video) return;
		try {
			if (Math.abs((video.currentTime ?? 0) - playhead) > 0.04) {
				video.currentTime = playhead;
			}
		} catch {
			// jsdom and restricted environments may reject seeks.
		}
	}, [playhead, resolvedUrl]);

	useEffect(() => {
		const video = videoRef.current;
		if (!video) return;
		video.muted = muted;
		try {
			if (playing) {
				const result = video.play?.();
				if (result && typeof result.catch === "function") result.catch(() => undefined);
			} else {
				video.pause?.();
			}
		} catch {
			// jsdom media methods are best-effort.
		}
	}, [muted, playing, resolvedUrl]);

	const stepFrame = 1 / Math.max(1, fps);
	const activeCue = subtitlesVisible
		? subtitleCues.find((cue) => playhead * 1000 >= cue.startMs && playhead * 1000 < cue.endMs)
		: undefined;
	const safeDuration = Math.max(duration, 0);
	const badge = `${stageLabel}${resolutionLabel ? ` · ${resolutionLabel}` : ""}`;

	const toggleFullscreen = () => {
		if (!fullscreenSupported) return;
		try {
			if (document.fullscreenElement) {
				void document.exitFullscreen?.();
			} else {
				const result = monitorRef.current?.requestFullscreen?.();
				if (result && typeof result.catch === "function") result.catch(() => undefined);
			}
		} catch {
			// ignore fullscreen failures
		}
	};

	return (
		<div className="otv-ve-monitor" ref={monitorRef} data-testid="editor-preview-monitor">
			<div
				className="otv-ve-stage-viewport"
				onClick={() => onTogglePlay()}
				role="presentation"
			>
				<div className="otv-ve-stage-bounds">
					<div
						className="otv-ve-stage-frame"
						data-testid="editor-preview-frame"
						data-preview-frame={stageLabel}
						style={{ ["--ve-aspect" as string]: `${aspectValue ?? 16 / 9}` }}
					>
						{resolvedUrl && activeAsset ? (
							activeAsset.kind === "audio" ? (
								<div className="otv-ve-stage-layer">
									<div className="otv-ve-stage-empty">
										<span className="icon-[lucide--audio-lines] block size-8" aria-hidden="true" />
										<span>{activeAsset.name}</span>
									</div>
									<audio className="otv-ve-hidden-audio" src={resolvedUrl} muted={muted} preload="metadata" />
								</div>
							) : activeAsset.kind === "image" ? (
								<div className="otv-ve-stage-layer">
									<img
										key={resolvedUrl}
										src={resolvedUrl}
										alt={activeAsset.name}
										style={{ filter: previewFilter }}
										draggable={false}
										onError={() => setFailedUrl(resolvedUrl)}
									/>
								</div>
							) : (
								<div className="otv-ve-stage-layer">
									<video
										key={resolvedUrl}
										ref={videoRef}
										src={resolvedUrl}
										playsInline
										muted={muted}
										preload="metadata"
										style={{ filter: previewFilter }}
										aria-label={t("timeline.preview")}
										onError={() => setFailedUrl(resolvedUrl)}
									/>
								</div>
							)
						) : (
							<div className="otv-ve-stage-empty">
								<span className="icon-[lucide--play] block size-9" aria-hidden="true" />
								<p className="m-0">{t("preview.placeholder")}</p>
							</div>
						)}

						{failed ? (
							<div className="otv-ve-stage-empty" role="alert" data-testid="preview-error">
								<span className="icon-[lucide--alert-triangle] block size-8" aria-hidden="true" />
								<span>{t("node.media.loadFailed")}</span>
								<button
									type="button"
									className="otv-ve-header-btn"
									data-testid="preview-retry"
									onClick={(event) => {
										event.stopPropagation();
										setFailedUrl(null);
										setRetryCount((count) => count + 1);
									}}
								>
									{t("node.media.retry")}
								</button>
							</div>
						) : null}

						{activeCue && !failed ? (
							<div className="otv-ve-subtitle-overlay">
								<div
									className={`otv-ve-subtitle-cue style-${activeCue.style ?? subtitlePreset}`}
									data-testid="preview-subtitle-cue"
									style={{
										...(subtitleStyle
											? {
													color: subtitleStyle.color,
													textShadow: `0 0 0.12em ${subtitleStyle.outlineColor}`,
												}
											: {}),
									}}
								>
									{activeCue.text}
								</div>
							</div>
						) : null}

						<span className="otv-ve-stage-badge">{badge}</span>
					</div>
				</div>
			</div>

			<div className="otv-ve-transport">
				<div className="otv-ve-transport-group">
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("studio.editor.transport.start")}
						title={t("studio.editor.transport.start")}
						data-testid="preview-jump-start"
						onClick={() => onSeek(0)}
					>
						<span className="icon-[lucide--skip-back] block size-4" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("studio.editor.transport.stepBack")}
						title={t("studio.editor.transport.stepBack")}
						data-testid="preview-step-back"
						onClick={() => onSeek(clampTime(playhead - stepFrame, safeDuration))}
					>
						<span className="icon-[lucide--chevron-left] block size-4" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t(playing ? "action.pause" : "action.play")}
						title={t(playing ? "action.pause" : "action.play")}
						data-testid="preview-play-toggle"
						onClick={() => onTogglePlay()}
					>
						<span
							className={`${playing ? "icon-[lucide--pause]" : "icon-[lucide--play]"} block size-4`}
							aria-hidden="true"
						/>
					</button>
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("studio.editor.transport.stepForward")}
						title={t("studio.editor.transport.stepForward")}
						data-testid="preview-step-forward"
						onClick={() => onSeek(clampTime(playhead + stepFrame, safeDuration))}
					>
						<span className="icon-[lucide--chevron-right] block size-4" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t("studio.editor.transport.end")}
						title={t("studio.editor.transport.end")}
						data-testid="preview-jump-end"
						onClick={() => onSeek(safeDuration)}
					>
						<span className="icon-[lucide--skip-forward] block size-4" aria-hidden="true" />
					</button>
					<span className="otv-ve-timecode">
						<span className="otv-ve-timecode-now" data-testid="preview-timecode-now">
							{formatEditorTimecode(playhead, fps)}
						</span>
						<span className="otv-ve-timecode-sep">/</span>
						<span className="otv-ve-timecode-total" data-testid="preview-timecode-total">
							{formatEditorTimecode(duration, fps)}
						</span>
					</span>
				</div>
				<div className="otv-ve-transport-group">
					<button
						type="button"
						className="otv-ve-header-btn otv-ve-header-btn-icon"
						aria-label={t(muted ? "action.unmute" : "action.mute")}
						title={t(muted ? "action.unmute" : "action.mute")}
						aria-pressed={muted}
						data-testid="preview-mute"
						onClick={(event) => {
							event.stopPropagation();
							setMuted((value) => !value);
						}}
					>
						<span
							className={`${muted ? "icon-[lucide--volume-x]" : "icon-[lucide--volume-2]"} block size-4`}
							aria-hidden="true"
						/>
					</button>
					{fullscreenSupported ? (
						<button
							type="button"
							className="otv-ve-header-btn otv-ve-header-btn-icon"
							aria-label={t(isFullscreen ? "studio.editor.fullscreen.exit" : "action.fullscreen")}
							title={t(isFullscreen ? "studio.editor.fullscreen.exit" : "action.fullscreen")}
							data-testid="preview-fullscreen"
							onClick={(event) => {
								event.stopPropagation();
								toggleFullscreen();
							}}
						>
							<span
								className={`${isFullscreen ? "icon-[lucide--minimize]" : "icon-[lucide--maximize]"} block size-4`}
								aria-hidden="true"
							/>
						</button>
					) : null}
				</div>
			</div>
		</div>
	);
}
