import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { resolveContentPath } from "../shared/path";
import { runLongContentProcess } from "../shared/process";
import { parseSrtCues, type ContentSubtitleCue } from "../timeline/timeline-captions";

export interface ReferenceShotLine {
	readonly startSec: number;
	readonly endSec: number;
	readonly text: string;
	readonly speaker?: string;
}

export interface ReferenceShot {
	readonly index: number;
	readonly startSec: number;
	readonly endSec: number;
	readonly durationSec: number;
	readonly lines?: readonly ReferenceShotLine[];
}

export interface ReferenceBreakdown {
	readonly videoPath: string;
	readonly durationSec: number;
	readonly width?: number;
	readonly height?: number;
	readonly sceneThreshold: number;
	readonly shots: readonly ReferenceShot[];
}

export interface ReferenceBreakdownOptions {
	readonly videoPath: string;
	readonly sceneThreshold?: number;
	readonly maxShots?: number;
	readonly timeoutMs?: number;
	readonly subtitlePath?: string;
	/** Clip start offset in seconds; scene detection and shot timestamps are relative to this point. */
	readonly startSec?: number;
}

export class ReferenceBreakdownError extends Error {
	constructor(
		message: string,
		readonly code:
			| "reference-not-found"
			| "reference-invalid"
			| "reference-command-failed"
			| "reference-duration-missing",
		readonly details?: Record<string, unknown>,
	) {
		super(message);
	}
}

export interface ReferenceBreakdownPorts {
	readonly command: Pick<PluginCommandApi, "spawn">;
	readonly fs: PluginFsApi;
}

export function buildReferenceSceneDetectArgs(videoPath: string, sceneThreshold: number, startSec = 0): string[] {
	const threshold = Math.min(0.95, Math.max(0.05, Number.isFinite(sceneThreshold) ? sceneThreshold : 0.3));
	const args = ["-hide_banner"];
	if (Number.isFinite(startSec) && startSec > 0) args.push("-ss", String(startSec));
	args.push("-i", videoPath, "-vf", `select='gt(scene,${threshold})',showinfo`, "-an", "-f", "null", "-");
	return args;
}

function parseTimestamp(hours: string, minutes: string, seconds: string): number {
	return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

export function attachSubtitleCuesToShots(
	shots: readonly ReferenceShot[],
	cues: readonly ContentSubtitleCue[],
): ReferenceShot[] {
	if (cues.length === 0) return [...shots];
	return shots.map((shot, shotIndex) => {
		const isLastShot = shotIndex === shots.length - 1;
		const lines: ReferenceShotLine[] = [];
		for (const cue of cues) {
			const midpointSec = (cue.startMs + cue.endMs) / 2000;
			if (midpointSec < shot.startSec || midpointSec >= shot.endSec && !(isLastShot && midpointSec === shot.endSec)) continue;
			const startSec = Math.max(shot.startSec, cue.startMs / 1000);
			const endSec = Math.min(shot.endSec, cue.endMs / 1000);
			if (endSec <= startSec) continue;
			lines.push({
				startSec: Number(startSec.toFixed(3)),
				endSec: Number(endSec.toFixed(3)),
				text: cue.text,
				...(cue.speaker ? { speaker: cue.speaker } : {}),
			});
		}
		return lines.length > 0 ? { ...shot, lines } : shot;
	});
}

export function parseReferenceBreakdown(
	output: string,
	options: {
		videoPath: string;
		sceneThreshold?: number;
		maxShots?: number;
		subtitleCues?: readonly ContentSubtitleCue[];
		startSec?: number;
	},
): ReferenceBreakdown {
	const sceneThreshold = Math.min(0.95, Math.max(0.05, options.sceneThreshold ?? 0.3));
	const startSec = Math.max(0, Number.isFinite(options.startSec) ? options.startSec! : 0);
	const durationMatch = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(output);
	if (!durationMatch) {
		throw new ReferenceBreakdownError("reference video duration was not found in FFmpeg output", "reference-duration-missing");
	}
	const fullDurationSec = parseTimestamp(durationMatch[1]!, durationMatch[2]!, durationMatch[3]!);
	// `-ss` makes scene-detect timestamps clip-relative, so the effective duration is the remaining clip.
	const durationSec = Math.max(0, fullDurationSec - startSec);
	if (!Number.isFinite(durationSec) || durationSec <= 0) {
		throw new ReferenceBreakdownError("reference video has an invalid duration", "reference-invalid");
	}
	const dimensionMatch = /Video:.*?(\d{2,5})x(\d{2,5})/i.exec(output);
	const width = dimensionMatch ? Number(dimensionMatch[1]) : undefined;
	const height = dimensionMatch ? Number(dimensionMatch[2]) : undefined;
	const cutTimes = [...output.matchAll(/pts_time:([\d.]+)/g)]
		.map((match) => Number(match[1]))
		.filter((time) => Number.isFinite(time) && time > 0.05 && time < durationSec - 0.05)
		.sort((left, right) => left - right)
		.filter((time, index, all) => index === 0 || Math.abs(time - all[index - 1]!) > 0.05);

	const boundaries = [0, ...cutTimes, durationSec];
	const maxShots = Math.max(1, Math.floor(options.maxShots ?? 80));
	const shots: ReferenceShot[] = [];
	for (let index = 0; index < boundaries.length - 1 && shots.length < maxShots; index += 1) {
		const startSec = boundaries[index]!;
		const endSec = index === maxShots - 1 || index === boundaries.length - 2 ? durationSec : boundaries[index + 1]!;
		const shotDuration = Math.max(0, endSec - startSec);
		if (shotDuration <= 0) continue;
		shots.push({
			index: shots.length + 1,
			startSec: Number(startSec.toFixed(3)),
			endSec: Number(endSec.toFixed(3)),
			durationSec: Number(shotDuration.toFixed(3)),
		});
	}
	if (shots.length === 0) {
		shots.push({
			index: 1,
			startSec: 0,
			endSec: Number(durationSec.toFixed(3)),
			durationSec: Number(durationSec.toFixed(3)),
		});
	}
	const shotsWithLines = attachSubtitleCuesToShots(shots, shiftCues(options.subtitleCues ?? [], startSec));
	return {
		videoPath: options.videoPath,
		durationSec: Number(durationSec.toFixed(3)),
		...(width && height ? { width, height } : {}),
		sceneThreshold,
		shots: shotsWithLines,
	};
}

function shiftCues(cues: readonly ContentSubtitleCue[], startSec: number): ContentSubtitleCue[] {
	if (startSec <= 0) return [...cues];
	return cues.map((cue) => ({
		...cue,
		startMs: cue.startMs - startSec * 1000,
		endMs: cue.endMs - startSec * 1000,
	}));
}

export async function runReferenceBreakdown(
	ports: ReferenceBreakdownPorts,
	cwd: string,
	options: ReferenceBreakdownOptions,
): Promise<ReferenceBreakdown> {
	const videoPath = options.videoPath?.trim();
	if (!videoPath) throw new ReferenceBreakdownError("videoPath is required", "reference-invalid");
	const resolved = resolveContentPath(cwd, videoPath);
	if (!(await ports.fs.stat(resolved))) {
		throw new ReferenceBreakdownError(`reference video not found: ${videoPath}`, "reference-not-found", {
			videoPath,
		});
	}
	const sceneThreshold = Math.min(0.95, Math.max(0.05, options.sceneThreshold ?? 0.3));
	const process = await runLongContentProcess(
		ports.command,
		"ffmpeg",
		buildReferenceSceneDetectArgs(videoPath, sceneThreshold, options.startSec ?? 0),
		{ cwd, timeoutMs: options.timeoutMs ?? 10 * 60 * 1000 },
	);
	if (process.exitCode !== 0) {
		throw new ReferenceBreakdownError("reference breakdown command failed", "reference-command-failed", {
			exitCode: process.exitCode,
			output: process.output.slice(-4000),
		});
	}
	let subtitleCues: ContentSubtitleCue[] = [];
	if (options.subtitlePath?.trim()) {
		const subtitleFile = await ports.fs.readFile(resolveContentPath(cwd, options.subtitlePath));
		subtitleCues = parseSrtCues(subtitleFile.content);
	}
	return parseReferenceBreakdown(process.output, {
		videoPath,
		sceneThreshold,
		maxShots: options.maxShots,
		subtitleCues,
		startSec: options.startSec ?? 0,
	});
}
