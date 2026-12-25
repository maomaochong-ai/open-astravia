import type { ContentProjectDocument, TimelineClip } from "../project/types";
import type { SubtitlePresetId } from "./editor-filters";

export interface ContentSubtitleCue {
	readonly startMs: number;
	readonly endMs: number;
	readonly text: string;
	readonly speaker?: string;
	readonly style?: SubtitlePresetId;
}

export interface ContentSubtitleShot {
	readonly startSec: number;
	readonly durationSec: number;
	readonly text: string;
	readonly speaker?: string;
}

/** Format milliseconds as SRT timestamp: HH:MM:SS,mmm. */
export function formatSrtTimestamp(milliseconds: number): string {
	const total = Math.max(0, Math.round(milliseconds));
	const hours = Math.floor(total / 3_600_000);
	const minutes = Math.floor((total % 3_600_000) / 60_000);
	const seconds = Math.floor((total % 60_000) / 1000);
	const millis = total % 1000;
	const pad = (value: number, width = 2) => String(value).padStart(width, "0");
	return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

function parseSrtTime(hours: string, minutes: string, seconds: string, millis: string): number {
	return Number(hours) * 3_600_000 + Number(minutes) * 60_000 + Number(seconds) * 1000 + Number(millis);
}

/** Parse an SRT subtitle document into normalized cues. */
export function parseSrtCues(srt: string): ContentSubtitleCue[] {
	const text = srt.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
	if (!text) return [];
	const cues: ContentSubtitleCue[] = [];
	for (const block of text.split(/\n{2,}/)) {
		const lines = block.split("\n").map((line) => line.trim());
		const timeIndex = lines.findIndex((line) => line.includes("-->"));
		if (timeIndex < 0) continue;
		const match = /(\d+):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{3})/.exec(lines[timeIndex] ?? "");
		if (!match) continue;
		const startMs = parseSrtTime(match[1]!, match[2]!, match[3]!, match[4]!);
		const endMs = parseSrtTime(match[5]!, match[6]!, match[7]!, match[8]!);
		const content = lines.slice(timeIndex + 1).join("\n").trim();
		if (!content) continue;
		const speakerMatch = /^([^:：\n]{1,20})[:：]\s*(.+)$/s.exec(content);
		const speaker = speakerMatch?.[1]?.trim();
		const cueText = speakerMatch?.[2]?.trim() || content;
		cues.push({
			startMs,
			endMs,
			text: cueText,
			...(speaker ? { speaker } : {}),
		});
	}
	return normalizeContentCues(cues);
}

function formatAssTimestamp(milliseconds: number): string {
	const totalArcs = Math.max(0, Math.round(milliseconds / 10));
	const hours = Math.floor(totalArcs / 360_000);
	const minutes = Math.floor((totalArcs % 360_000) / 6000);
	const seconds = Math.floor((totalArcs % 6000) / 100);
	const centis = totalArcs % 100;
	const pad = (value: number, width = 2) => String(value).padStart(width, "0");
	return `${hours}:${pad(minutes)}:${pad(seconds)}.${pad(centis)}`;
}

/** Clamp, sort and drop malformed/overlapping cues so generated subtitles stay playable. */
export function normalizeContentCues(cues: readonly ContentSubtitleCue[]): ContentSubtitleCue[] {
	const valid = cues
		.filter((cue) => cue.text.trim() !== "" && Number.isFinite(cue.startMs) && Number.isFinite(cue.endMs))
		.map((cue) => ({
			...cue,
			startMs: Math.max(0, Math.round(cue.startMs)),
			endMs: Math.max(0, Math.round(cue.endMs)),
			text: cue.text.trim(),
		}))
		.filter((cue) => cue.endMs > cue.startMs)
		.sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
	const normalized: ContentSubtitleCue[] = [];
	for (const cue of valid) {
		const previous = normalized.at(-1);
		const startMs = previous ? Math.max(cue.startMs, previous.endMs) : cue.startMs;
		if (cue.endMs <= startMs) continue;
		normalized.push({ ...cue, startMs });
	}
	return normalized;
}

export function buildSrtFromCues(cues: readonly ContentSubtitleCue[]): string {
	const normalized = normalizeContentCues(cues);
	if (normalized.length === 0) return "";
	return normalized
		.map((cue, index) => {
			const label = cue.speaker ? `${cue.speaker}: ${cue.text}` : cue.text;
			return `${index + 1}\n${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}\n${label}\n`;
		})
		.join("\n");
}

export function buildSrtFromShots(shots: readonly ContentSubtitleShot[], offsetSec = 0): string {
	const offsetMs = offsetSec * 1000;
	const cues: ContentSubtitleCue[] = [];
	let cursorMs = offsetMs;
	for (const shot of shots) {
		const durationMs = Math.max(0, shot.durationSec * 1000);
		const startMs = Math.max(cursorMs, offsetMs + shot.startSec * 1000);
		const endMs = startMs + durationMs;
		if (shot.text.trim()) cues.push({ ...shot, startMs, endMs });
		cursorMs = endMs;
	}
	return buildSrtFromCues(cues);
}

/** ASS 字幕文件，供 FFmpeg subtitles 滤镜烧录。 */
export function buildAssFromCues(
	cues: readonly ContentSubtitleCue[],
	options: {
		width?: number;
		height?: number;
		fontSize?: number;
		fontName?: string;
		color?: string;
		outlineColor?: string;
		alignment?: "top" | "middle" | "bottom";
	} = {},
): string {
	const { width = 1080, height = 1920, fontSize = 48, fontName = "Arial", color, outlineColor, alignment = "bottom" } = options;
	const assColor = (hex: string | undefined, fallback: string): string => {
		if (!hex) return fallback;
		const clean = hex.replace("#", "").trim();
		if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
		return `&H00${clean.slice(4, 6)}${clean.slice(2, 4)}${clean.slice(0, 2)}`.toUpperCase();
	};
	const alignmentCode = alignment === "top" ? 8 : alignment === "middle" ? 5 : 2;
	const header = [
		"[Script Info]",
		"ScriptType: v4.00+",
		`PlayResX: ${width}`,
		`PlayResY: ${height}`,
		"",
		"[V4+ Styles]",
		"Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
		`Style: Default,${fontName},${fontSize},${assColor(color, "&H00FFFFFF")},&H000000FF,${assColor(outlineColor, "&H00000000")},&H64000000,0,0,0,0,100,100,0,0,1,2,0,${alignmentCode},40,40,80,1`,
		"",
		"[Events]",
		"Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
	].join("\n");
	const events = normalizeContentCues(cues).map((cue) => {
		const text = (cue.speaker ? `${cue.speaker}: ${cue.text}` : cue.text).replace(/\r?\n/g, "\\N");
		return `Dialogue: 0,${formatAssTimestamp(cue.startMs)},${formatAssTimestamp(cue.endMs)},Default,,0,0,0,,${text}`;
	});
	return `${header}\n${events.join("\n")}\n`;
}

/** Map a timeline video/audio clip to its absolute playback window (speed and sourceIn respected). */
export function timelineClipWindow(clip: TimelineClip): { startSec: number; endSec: number } {
	const startSec = Math.max(0, clip.start);
	const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
	const duration = Math.max(0, clip.duration / speed);
	return { startSec, endSec: startSec + duration };
}

/** Build an ordered list of clip windows for a project timeline track. */
export function timelineTrackWindows(project: ContentProjectDocument, trackKind: "video" | "audio") {
	return project.timeline.tracks
		.filter((track) => track.kind === trackKind)
		.flatMap((track) =>
			track.clips.map((clip) => ({
				trackId: track.id,
				clipId: clip.id,
				assetId: clip.assetId,
				sourceNodeId: clip.sourceNodeId,
				...timelineClipWindow(clip),
			})),
		)
		.sort((left, right) => left.startSec - right.startSec || left.endSec - right.endSec);
}
