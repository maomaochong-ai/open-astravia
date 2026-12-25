import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useState } from "react";
import type { ContentProjectDocument, TimelineClip } from "../project/types";
import type { EditorSelection } from "../timeline/TimelineWorkspace";
import type { ContentSubtitleCue } from "../timeline/timeline-captions";
import {
	activeFilterPreset,
	FILTER_PRESETS,
	getPreviewCssFilter,
	SUBTITLE_PRESET_IDS,
	type SubtitlePresetId,
	type SubtitleStyleInput,
} from "../timeline/editor-filters";

export interface EditorExportSettingsPatch {
	keepOriginalAudio?: boolean;
	exportSubtitles?: boolean;
	fps?: number;
	resolution?: "720p" | "1080p";
	aspect?: string;
}

export interface EditorInspectorProps {
	project: ContentProjectDocument;
	selection: EditorSelection;
	cues: readonly ContentSubtitleCue[];
	onCuesChange: (cues: ContentSubtitleCue[]) => void;
	onSelectSubtitle?: (index: number) => void;
	onClearSelection?: () => void;
	subtitlePreset: SubtitlePresetId;
	onSubtitlePresetChange: (preset: SubtitlePresetId) => void;
	onClipUpdate: (clipId: string, patch: Partial<TimelineClip>) => void;
	onSplitClip: (clipId: string, atSeconds?: number) => void;
	onDuplicateClip: (clipId: string) => void;
	onDeleteClip: (clipId: string) => void;
	keepOriginalAudio: boolean;
	exportSubtitles: boolean;
	fps: number;
	resolution: "720p" | "1080p";
	aspect: string;
	onExportSettingsChange: (patch: EditorExportSettingsPatch) => void;
	subtitleStyle: SubtitleStyleInput;
	onSubtitleStyleChange: (style: SubtitleStyleInput) => void;
}

const SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;
const ASPECT_OPTIONS = ["16:9", "9:16", "1:1", "4:3"] as const;
const RESOLUTION_OPTIONS = ["720p", "1080p"] as const;
const FPS_OPTIONS = [24, 25, 30, 60] as const;

type AudioRole = "vo" | "bgm" | "sfx";

function audioRoleFromTrack(trackId: string): AudioRole {
	return trackId === "audio-1" ? "vo" : "bgm";
}

function trackIdForAudioRole(role: AudioRole): string {
	return role === "vo" ? "audio-1" : "audio-2";
}

function formatNumber(value: number): string {
	return Number.isFinite(value) ? String(Number(value.toFixed(2))) : "0";
}

/**
 * Four-branch editor inspector (subtitle / audio / video / project) using upstream `.otv-ve-inspector*` classes.
 */
export function EditorInspector({
	project,
	selection,
	cues,
	onCuesChange,
	onSelectSubtitle,
	onClearSelection,
	subtitlePreset,
	onSubtitlePresetChange,
	onClipUpdate,
	onSplitClip,
	onDuplicateClip,
	onDeleteClip,
	keepOriginalAudio,
	exportSubtitles,
	fps,
	resolution,
	aspect,
	onExportSettingsChange,
	subtitleStyle,
	onSubtitleStyleChange,
}: EditorInspectorProps) {
	const { t } = useTranslation();
	const [splitAt, setSplitAt] = useState("1");

	const locatedClip = useMemo(() => {
		if (selection?.kind !== "clip") return null;
		for (const track of project.timeline.tracks) {
			const clip = track.clips.find((candidate) => candidate.id === selection.id);
			if (clip) return { clip, track };
		}
		return null;
	}, [project.timeline.tracks, selection]);

	useEffect(() => {
		setSplitAt("1");
	}, [selection?.kind, selection?.id]);

	const selectedClip = locatedClip?.clip ?? null;
	const selectedTrack = locatedClip?.track ?? null;
	const selectedCueIndex =
		selection?.kind === "subtitle" && Number.isInteger(Number(selection.id)) ? Number(selection.id) : -1;
	const selectedCue = selectedCueIndex >= 0 ? cues[selectedCueIndex] : undefined;
	const clipAsset = selectedClip?.assetId
		? project.assets.find((asset) => asset.id === selectedClip.assetId)
		: undefined;
	const clipIsAudio = selectedTrack?.kind === "audio" || clipAsset?.kind === "audio";

	// ---------- Subtitle inspector ----------
	if (selectedCue && selectedCueIndex >= 0) {
		const activeSubtitleStyle = selectedCue.style ?? subtitlePreset;
		const updateCue = (patch: Partial<ContentSubtitleCue>) => {
			onCuesChange(cues.map((cue, index) => (index === selectedCueIndex ? { ...cue, ...patch } : cue)));
		};
		return (
			<div className="otv-ve-inspector" data-testid="inspector-subtitle">
				<div className="otv-ve-inspector-head">
					<span className="otv-ve-inspector-title">
						<span className="icon-[lucide--captions] block size-4" aria-hidden="true" />
						<span className="otv-ve-inspector-title-text">{t("studio.editor.inspector.subtitle")}</span>
					</span>
				</div>
				<div className="otv-ve-inspector-body">
					<label className="otv-ve-field">
						<span>{t("studio.editor.subtitle.content")}</span>
						<textarea
							className="otv-ve-textarea"
							data-testid="inspector-subtitle-text"
							value={selectedCue.text}
							onChange={(event) => updateCue({ text: event.target.value })}
						/>
					</label>
					<div className="otv-ve-field">
						<span>{t("studio.editor.subtitle.style")}</span>
						<div className="otv-ve-pill-grid is-cols-3">
							{SUBTITLE_PRESET_IDS.map((preset) => (
								<button
									key={preset}
									type="button"
									className="otv-editor-toggle"
									aria-pressed={activeSubtitleStyle === preset}
									data-testid={`subtitle-preset-${preset}`}
									onClick={() => {
										onSubtitlePresetChange(preset);
										updateCue({ style: preset });
									}}
								>
									{t(`studio.editor.subtitle.preset.${preset}`)}
								</button>
							))}
						</div>
						<button
							type="button"
							className="otv-ve-header-btn"
							data-testid="subtitle-apply-all"
							onClick={() => {
								onSubtitlePresetChange(activeSubtitleStyle);
								onCuesChange(cues.map((cue) => ({ ...cue, style: activeSubtitleStyle })));
							}}
						>
							{t("studio.editor.subtitle.applyAll")}
						</button>
					</div>
					<details className="otv-ve-disclosure" data-testid="disclosure-subtitle-timing">
						<summary className="otv-ve-disclosure-summary">
							<span className="otv-ve-disclosure-title">{t("studio.editor.subtitle.timing")}</span>
							<span className="otv-ve-disclosure-value">
								{(selectedCue.startMs / 1000).toFixed(1)}s – {(selectedCue.endMs / 1000).toFixed(1)}s
							</span>
						</summary>
						<div className="otv-ve-disclosure-body">
							<div className="otv-ve-field-grid">
								<label className="otv-ve-field">
									<span>{t("studio.editor.clip.start")}</span>
									<input
										type="number"
										step={0.1}
										className="otv-ve-input"
										data-testid="inspector-subtitle-start"
										value={formatNumber(selectedCue.startMs / 1000)}
										onChange={(event) => {
											const nextStart = Math.max(0, Math.round(Number(event.target.value) * 1000));
											updateCue({
												startMs: Math.min(nextStart, Math.max(0, selectedCue.endMs - 100)),
											});
										}}
									/>
								</label>
								<label className="otv-ve-field">
									<span>{t("studio.editor.subtitle.end")}</span>
									<input
										type="number"
										step={0.1}
										className="otv-ve-input"
										data-testid="inspector-subtitle-end"
										value={formatNumber(selectedCue.endMs / 1000)}
										onChange={(event) => {
											const nextEnd = Math.round(Number(event.target.value) * 1000);
											updateCue({ endMs: Math.max(selectedCue.startMs + 100, nextEnd) });
										}}
									/>
								</label>
							</div>
						</div>
					</details>
				</div>
				<div className="otv-ve-inspector-footer">
					<button
						type="button"
						className="otv-ve-header-btn"
						data-testid="inspector-subtitle-duplicate"
						onClick={() => {
							const duration = Math.max(200, selectedCue.endMs - selectedCue.startMs);
							const next = [
								...cues,
								{ ...selectedCue, startMs: selectedCue.endMs, endMs: selectedCue.endMs + duration },
							];
							onCuesChange(next);
							onSelectSubtitle?.(next.length - 1);
						}}
					>
						{t("studio.editor.subtitle.duplicate")}
					</button>
					<button
						type="button"
						className="otv-ve-header-btn"
						data-testid="inspector-subtitle-delete"
						onClick={() => {
							onCuesChange(cues.filter((_, index) => index !== selectedCueIndex));
							onClearSelection?.();
						}}
					>
						{t("studio.editor.subtitle.delete")}
					</button>
				</div>
			</div>
		);
	}

	// ---------- Audio / Video clip inspector ----------
	if (selectedClip && selectedTrack) {
		const speed = selectedClip.speed > 0 ? selectedClip.speed : 1;
		const volumePercent = Math.min(200, Math.round((selectedClip.volume ?? 1) * 100));
		const sourceOut = (selectedClip.sourceIn ?? 0) + selectedClip.duration;
		const activePreset = activeFilterPreset(selectedClip);
		const videoInspector = (
			<>
				<label className="otv-ve-field">
					<span>{t("studio.editor.clip.label")}</span>
					<input
						className="otv-ve-input"
						data-testid="inspector-clip-label"
						readOnly
						value={clipAsset?.name ?? t("timeline.clip.untitled")}
					/>
				</label>
				<div className="otv-ve-field-grid">
					<label className="otv-ve-field">
						<span>{t("studio.editor.clip.start")}</span>
						<input
							type="number"
							step={0.1}
							className="otv-ve-input"
							data-testid="inspector-clip-start"
							value={formatNumber(selectedClip.start)}
							onChange={(event) =>
								onClipUpdate(selectedClip.id, { start: Math.max(0, Number(event.target.value) || 0) })
							}
						/>
					</label>
					<label className="otv-ve-field">
						<span>{t("studio.editor.clip.duration")}</span>
						<input
							type="number"
							step={0.1}
							className="otv-ve-input"
							data-testid="inspector-clip-duration"
							value={formatNumber(selectedClip.duration)}
							onChange={(event) =>
								onClipUpdate(selectedClip.id, { duration: Math.max(0.1, Number(event.target.value) || 0.1) })
							}
						/>
					</label>
					<label className="otv-ve-field">
						<span>{t("studio.editor.clip.sourceIn")}</span>
						<input
							type="number"
							step={0.1}
							className="otv-ve-input"
							data-testid="inspector-clip-source-in"
							value={formatNumber(selectedClip.sourceIn ?? 0)}
							onChange={(event) =>
								onClipUpdate(selectedClip.id, { sourceIn: Math.max(0, Number(event.target.value) || 0) })
							}
						/>
					</label>
					<label className="otv-ve-field">
						<span>{t("studio.editor.clip.sourceOut")}</span>
						<input
							type="number"
							step={0.1}
							className="otv-ve-input"
							data-testid="inspector-clip-source-out"
							value={formatNumber(sourceOut)}
							readOnly
						/>
					</label>
				</div>
				<div className="otv-ve-field">
					<span>{t("studio.editor.clip.speedPresets")}</span>
					<div className="otv-ve-pill-grid is-cols-4">
						{SPEED_PRESETS.map((preset) => (
							<button
								key={preset}
								type="button"
								className="otv-editor-toggle"
								aria-pressed={Math.abs(selectedClip.speed - preset) < 0.001}
								data-testid={`inspector-speed-${preset}`}
								onClick={() => onClipUpdate(selectedClip.id, { speed: preset })}
							>
								{preset}×
							</button>
						))}
					</div>
				</div>
				{videoInspectorFilters(
					selectedClip,
					activePreset,
					onClipUpdate,
					t,
				)}
				<details className="otv-ve-disclosure" data-testid="disclosure-color-grade">
					<summary className="otv-ve-disclosure-summary">
						<span className="otv-ve-disclosure-title">{t("studio.editor.clip.colorGrade")}</span>
					</summary>
					<div className="otv-ve-disclosure-body">
						<div className="otv-ve-color-sliders">
							<label className="otv-ve-slider-row">
								<span>{t("studio.editor.clip.brightness")}</span>
								<input
									type="range"
									min={-100}
									max={100}
									step={1}
									value={Math.round((selectedClip.brightness ?? 0) * 100)}
									data-testid="inspector-brightness"
									onChange={(event) =>
										onClipUpdate(selectedClip.id, { brightness: Number(event.target.value) / 100 })
									}
								/>
							</label>
							<label className="otv-ve-slider-row">
								<span>{t("studio.editor.clip.contrast")}</span>
								<input
									type="range"
									min={20}
									max={200}
									step={1}
									value={Math.round((selectedClip.contrast ?? 1) * 100)}
									data-testid="inspector-contrast"
									onChange={(event) =>
										onClipUpdate(selectedClip.id, { contrast: Number(event.target.value) / 100 })
									}
								/>
							</label>
							<label className="otv-ve-slider-row">
								<span>{t("studio.editor.clip.saturation")}</span>
								<input
									type="range"
									min={0}
									max={300}
									step={1}
									value={Math.round((selectedClip.saturation ?? 1) * 100)}
									data-testid="inspector-saturation"
									onChange={(event) =>
										onClipUpdate(selectedClip.id, { saturation: Number(event.target.value) / 100 })
									}
								/>
							</label>
						</div>
					</div>
				</details>
			</>
		);
		return (
			<div
				className="otv-ve-inspector"
				data-testid={clipIsAudio ? "inspector-audio" : "inspector-video"}
			>
				<div className="otv-ve-inspector-head">
					<span className="otv-ve-inspector-title">
						<span
							className={`${clipIsAudio ? "icon-[lucide--audio-lines]" : "icon-[lucide--film]"} block size-4`}
							aria-hidden="true"
						/>
						<span className="otv-ve-inspector-title-text">
							{t(clipIsAudio ? "studio.editor.inspector.audio" : "studio.editor.inspector.video")}
						</span>
					</span>
					<span className="otv-ve-clip-badge">{formatNumber(selectedClip.duration / speed)}s</span>
				</div>
				<div className="otv-ve-inspector-body">
					{clipIsAudio ? (
						<>
							<label className="otv-ve-field">
								<span>{t("studio.editor.clip.label")}</span>
								<input
									className="otv-ve-input"
									data-testid="inspector-clip-label"
									readOnly
									value={clipAsset?.name ?? t("timeline.clip.untitled")}
								/>
							</label>
							<div className="otv-ve-field">
								<span>{t("studio.editor.clip.trackRole")}</span>
								<div className="otv-ve-pill-grid is-cols-3">
									{(["vo", "bgm", "sfx"] as const).map((role) => (
										<button
											key={role}
											type="button"
											className="otv-editor-toggle"
											aria-pressed={audioRoleFromTrack(selectedClip.trackId) === role}
											data-testid={`inspector-track-role-${role}`}
											onClick={() => onClipUpdate(selectedClip.id, { trackId: trackIdForAudioRole(role) })}
										>
											{t(
												role === "vo"
													? "studio.editor.audio.voiceover"
													: role === "bgm"
														? "studio.editor.audio.bgm"
														: "studio.editor.audio.sfx",
											)}
										</button>
									))}
								</div>
							</div>
						</>
					) : null}
					<div className="otv-ve-field">
						<span>
							{t("studio.editor.clip.volumePercent", { value: volumePercent })}
						</span>
						<div className="otv-ve-slider-with-btn">
							<input
								type="range"
								className="otv-ve-slider-grow"
								min={0}
								max={200}
								step={5}
								value={volumePercent}
								data-testid="inspector-clip-volume"
								onChange={(event) =>
									onClipUpdate(selectedClip.id, { volume: Number(event.target.value) / 100 })
								}
							/>
						</div>
						<label className="otv-ve-toggle-row">
							<span className="otv-ve-toggle-label-group">
								<input
									type="checkbox"
									checked={Boolean(selectedClip.muted)}
									data-testid="inspector-clip-muted"
									onChange={(event) => onClipUpdate(selectedClip.id, { muted: event.target.checked })}
								/>
								<span>{t("studio.editor.clip.muted")}</span>
							</span>
						</label>
					</div>
					{clipIsAudio ? (
						<>
							<div className="otv-ve-field-grid">
								<label className="otv-ve-field">
									<span>{t("studio.editor.clip.start")}</span>
									<input
										type="number"
										step={0.1}
										className="otv-ve-input"
										data-testid="inspector-clip-start"
										value={formatNumber(selectedClip.start)}
										onChange={(event) =>
											onClipUpdate(selectedClip.id, {
												start: Math.max(0, Number(event.target.value) || 0),
											})
										}
									/>
								</label>
								<label className="otv-ve-field">
									<span>{t("studio.editor.clip.duration")}</span>
									<input
										type="number"
										step={0.1}
										className="otv-ve-input"
										data-testid="inspector-clip-duration"
										value={formatNumber(selectedClip.duration)}
										onChange={(event) =>
											onClipUpdate(selectedClip.id, {
												duration: Math.max(0.1, Number(event.target.value) || 0.1),
											})
										}
									/>
								</label>
								<label className="otv-ve-field">
									<span>{t("studio.editor.clip.sourceIn")}</span>
									<input
										type="number"
										step={0.1}
										className="otv-ve-input"
										data-testid="inspector-clip-source-in"
										value={formatNumber(selectedClip.sourceIn ?? 0)}
										onChange={(event) =>
											onClipUpdate(selectedClip.id, {
												sourceIn: Math.max(0, Number(event.target.value) || 0),
											})
										}
									/>
								</label>
							</div>
							<div className="otv-ve-field">
								<span>{t("studio.editor.clip.speedPresets")}</span>
								<div className="otv-ve-pill-grid is-cols-4">
									{SPEED_PRESETS.map((preset) => (
										<button
											key={preset}
											type="button"
											className="otv-editor-toggle"
											aria-pressed={Math.abs(selectedClip.speed - preset) < 0.001}
											data-testid={`inspector-speed-${preset}`}
											onClick={() => onClipUpdate(selectedClip.id, { speed: preset })}
										>
											{preset}×
										</button>
									))}
								</div>
							</div>
						</>
					) : (
						<>
							{videoInspector}
							<div className="otv-ve-field-grid">
								<label className="otv-ve-field">
									<span>{t("studio.editor.clip.transition")}</span>
									<select
										className="otv-ve-input"
										data-testid="inspector-clip-transition"
										value={selectedClip.transition ?? "none"}
										onChange={(event) =>
											onClipUpdate(selectedClip.id, {
												transition: event.target.value as TimelineClip["transition"],
											})
										}
									>
										<option value="none">{t("studio.editor.transition.none")}</option>
										<option value="fade">{t("studio.editor.transition.fade")}</option>
										<option value="dissolve">{t("studio.editor.transition.dissolve")}</option>
										<option value="wipe">{t("studio.editor.transition.wipe")}</option>
									</select>
								</label>
								<label className="otv-ve-field">
									<span>{t("studio.editor.clip.transitionDuration")}</span>
									<input
										type="number"
										min={0.1}
										max={5}
										step={0.1}
										className="otv-ve-input"
										data-testid="inspector-clip-transition-duration"
										value={formatNumber(selectedClip.transitionDuration ?? 0.5)}
										onChange={(event) =>
											onClipUpdate(selectedClip.id, {
												transitionDuration: Math.max(0.1, Number(event.target.value) || 0.5),
											})
										}
									/>
								</label>
							</div>
						</>
					)}
					<details className="otv-ve-disclosure" data-testid="disclosure-clip-advanced">
						<summary className="otv-ve-disclosure-summary">
							<span className="otv-ve-disclosure-title">{t("studio.editor.clip.advanced")}</span>
						</summary>
						<div className="otv-ve-disclosure-body">
							{clipIsAudio ? (
								<div className="otv-ve-field-grid">
									<label className="otv-ve-field">
										<span>{t("studio.editor.clip.start")}</span>
										<input
											type="number"
											step={0.1}
											className="otv-ve-input"
											value={formatNumber(selectedClip.start)}
											onChange={(event) =>
												onClipUpdate(selectedClip.id, {
													start: Math.max(0, Number(event.target.value) || 0),
												})
											}
										/>
									</label>
									<label className="otv-ve-field">
										<span>{t("studio.editor.clip.sourceIn")}</span>
										<input
											type="number"
											step={0.1}
											className="otv-ve-input"
											value={formatNumber(selectedClip.sourceIn ?? 0)}
											onChange={(event) =>
												onClipUpdate(selectedClip.id, {
													sourceIn: Math.max(0, Number(event.target.value) || 0),
												})
											}
										/>
									</label>
								</div>
							) : null}
							<label className="otv-ve-field">
								<span>{t("studio.editor.clip.exactSplit")}</span>
								<div className="otv-ve-slider-with-btn">
									<input
										type="number"
										step={0.1}
										className="otv-ve-input otv-ve-slider-grow"
										data-testid="inspector-split-at"
										value={splitAt}
										onChange={(event) => setSplitAt(event.target.value)}
									/>
									<button
										type="button"
										className="otv-ve-header-btn"
										data-testid="inspector-split-at-btn"
										onClick={() => {
											const value = Number(splitAt);
											onSplitClip(
												selectedClip.id,
												Number.isFinite(value) && value > 0 ? value : selectedClip.duration / 2,
											);
										}}
									>
										{t("studio.editor.clip.split")}
									</button>
								</div>
							</label>
						</div>
					</details>
				</div>
				<div className="otv-ve-inspector-footer">
					<button
						type="button"
						className="otv-ve-header-btn"
						data-testid="inspector-clip-split"
						onClick={() => {
							const value = Number(splitAt);
							onSplitClip(
								selectedClip.id,
								Number.isFinite(value) && value > 0 ? value : selectedClip.duration / 2,
							);
						}}
					>
						{t("studio.editor.clip.split")}
					</button>
					<button
						type="button"
						className="otv-ve-header-btn"
						data-testid="inspector-clip-duplicate"
						onClick={() => onDuplicateClip(selectedClip.id)}
					>
						{t("studio.editor.clip.duplicate")}
					</button>
					<button
						type="button"
						className="otv-ve-header-btn"
						data-testid="inspector-clip-delete"
						onClick={() => {
							onDeleteClip(selectedClip.id);
							onClearSelection?.();
						}}
					>
						{t("studio.editor.clip.delete")}
					</button>
				</div>
			</div>
		);
	}

	// ---------- Project inspector ----------
	const videoClips = project.timeline.tracks
		.filter((track) => track.kind === "video")
		.reduce((sum, track) => sum + track.clips.length, 0);
	const audioClips = project.timeline.tracks
		.filter((track) => track.kind === "audio")
		.reduce((sum, track) => sum + track.clips.length, 0);
	const totalDuration = project.timeline.tracks.reduce(
		(maximum, track) =>
			track.clips.reduce((trackMax, clip) => {
				const speed = clip.speed > 0 ? clip.speed : 1;
				return Math.max(trackMax, clip.start + clip.duration / speed);
			}, maximum),
		0,
	);
	return (
		<div className="otv-ve-inspector" data-testid="inspector-project">
			<div className="otv-ve-inspector-head">
				<span className="otv-ve-inspector-title">
					<span className="icon-[lucide--settings-2] block size-4" aria-hidden="true" />
					<span className="otv-ve-inspector-title-text">{t("studio.editor.projectSettings")}</span>
				</span>
			</div>
			<div className="otv-ve-inspector-body">
				<div className="otv-ve-status-strip" data-testid="inspector-project-summary">
					<span className="otv-ve-status-text">
						{t("studio.editor.projectCounts", {
							visuals: videoClips,
							audio: audioClips,
							subtitles: cues.length,
							duration: totalDuration.toFixed(1),
						})}
					</span>
				</div>
				<div className="otv-ve-toggle-list">
					<label className="otv-ve-toggle-row">
						<span className="otv-ve-toggle-label-group">
							<input
								type="checkbox"
								checked={keepOriginalAudio}
								data-testid="inspector-keep-audio"
								onChange={(event) => onExportSettingsChange({ keepOriginalAudio: event.target.checked })}
							/>
							<span>{t("studio.editor.keepOriginalAudio")}</span>
						</span>
					</label>
					<label className="otv-ve-toggle-row">
						<span className="otv-ve-toggle-label-group">
							<input
								type="checkbox"
								checked={exportSubtitles}
								data-testid="inspector-export-subtitles"
								onChange={(event) => onExportSettingsChange({ exportSubtitles: event.target.checked })}
							/>
							<span>{t("studio.editor.exportSubtitles")}</span>
						</span>
					</label>
				</div>
				<div className="otv-ve-field">
					<span>{t("studio.editor.aspect")}</span>
					<div className="otv-ve-pill-grid is-cols-4">
						{ASPECT_OPTIONS.map((ratio) => (
							<button
								key={ratio}
								type="button"
								className="otv-editor-toggle"
								aria-pressed={aspect === ratio}
								data-testid={`inspector-aspect-${ratio}`}
								onClick={() => onExportSettingsChange({ aspect: ratio })}
							>
								{ratio}
							</button>
						))}
					</div>
				</div>
				<div className="otv-ve-field-grid">
					<div className="otv-ve-field">
						<span>{t("studio.editor.resolutionGroup")}</span>
						<div className="otv-ve-pill-grid is-cols-2">
							{RESOLUTION_OPTIONS.map((value) => (
								<button
									key={value}
									type="button"
									className="otv-editor-toggle"
									aria-pressed={resolution === value}
									data-testid={`inspector-resolution-${value}`}
									onClick={() => onExportSettingsChange({ resolution: value })}
								>
									{value === "720p" ? "720P" : "1080P"}
								</button>
							))}
						</div>
					</div>
					<div className="otv-ve-field">
						<span>{t("studio.editor.settings.fps")}</span>
						<div className="otv-ve-pill-grid is-cols-4">
							{FPS_OPTIONS.map((value) => (
								<button
									key={value}
									type="button"
									className="otv-editor-toggle"
									aria-pressed={fps === value}
									data-testid={`inspector-fps-${value}`}
									onClick={() => onExportSettingsChange({ fps: value })}
								>
									{value}
								</button>
							))}
						</div>
					</div>
				</div>
				<details className="otv-ve-disclosure" data-testid="disclosure-export-params">
					<summary className="otv-ve-disclosure-summary">
						<span className="otv-ve-disclosure-title">{t("studio.editor.exportParamsTitle")}</span>
						<span className="otv-ve-disclosure-value">
							{aspect} · {resolution === "720p" ? "720P" : "1080P"} · {fps} fps
						</span>
					</summary>
					<div className="otv-ve-disclosure-body">
						<div className="otv-ve-field-note">{t("studio.editor.settings.hint")}</div>
						<div className="otv-ve-field">
							<span>{t("studio.editor.subtitle.style")}</span>
							<div className="otv-ve-field-grid">
								<label className="otv-ve-field">
									<span>{t("studio.editor.subtitle.fontSize")}</span>
									<input
										type="number"
										min={16}
										max={120}
										className="otv-ve-input"
										data-testid="inspector-subtitle-fontSize"
										value={subtitleStyle.fontSize}
										onChange={(event) =>
											onSubtitleStyleChange({
												...subtitleStyle,
												fontSize: Math.max(16, Math.min(120, Number(event.target.value) || 48)),
											})
										}
									/>
								</label>
								<label className="otv-ve-field">
									<span>{t("studio.editor.subtitle.color")}</span>
									<input
										type="color"
										className="otv-ve-input"
										data-testid="inspector-subtitle-color"
										value={subtitleStyle.color}
										onChange={(event) =>
											onSubtitleStyleChange({ ...subtitleStyle, color: event.target.value })
										}
									/>
								</label>
								<label className="otv-ve-field">
									<span>{t("studio.editor.subtitle.outline")}</span>
									<input
										type="color"
										className="otv-ve-input"
										data-testid="inspector-subtitle-outline"
										value={subtitleStyle.outlineColor}
										onChange={(event) =>
											onSubtitleStyleChange({ ...subtitleStyle, outlineColor: event.target.value })
										}
									/>
								</label>
								<label className="otv-ve-field">
									<span>{t("studio.editor.subtitle.alignment")}</span>
									<select
										className="otv-ve-input"
										data-testid="inspector-subtitle-alignment"
										value={subtitleStyle.alignment}
										onChange={(event) =>
											onSubtitleStyleChange({
												...subtitleStyle,
												alignment: event.target.value as SubtitleStyleInput["alignment"],
											})
										}
									>
										<option value="top">{t("studio.editor.subtitle.alignTop")}</option>
										<option value="middle">{t("studio.editor.subtitle.alignMiddle")}</option>
										<option value="bottom">{t("studio.editor.subtitle.alignBottom")}</option>
									</select>
								</label>
							</div>
						</div>
					</div>
				</details>
				<p className="otv-ve-inspector-hint">{t("studio.editor.inspectorHint")}</p>
			</div>
		</div>
	);
}

function videoInspectorFilters(
	clip: TimelineClip,
	activePreset: ReturnType<typeof activeFilterPreset>,
	onClipUpdate: (clipId: string, patch: Partial<TimelineClip>) => void,
	t: (key: string) => string,
) {
	return (
		<div className="otv-ve-field">
			<span>{t("studio.editor.clip.filters")}</span>
			<div className="otv-ve-filter-grid">
				{FILTER_PRESETS.map((preset) => (
					<button
						key={preset.id}
						type="button"
						className={`otv-ve-filter-tile${activePreset === preset.id ? " is-active" : ""}`}
						aria-pressed={activePreset === preset.id}
						data-testid={`inspector-filter-${preset.id}`}
						onClick={() =>
							onClipUpdate(clip.id, {
								brightness: preset.brightness,
								contrast: preset.contrast,
								saturation: preset.saturation,
							})
						}
					>
						<span className="otv-ve-filter-swatch">
							<span
								className="otv-ve-filter-grad"
								style={{ filter: getPreviewCssFilter(preset) }}
							/>
						</span>
						<span className="otv-ve-filter-name">{t(`studio.editor.filter.${preset.id}`)}</span>
					</button>
				))}
			</div>
		</div>
	);
}
