import type { PluginCommandApi, PluginFsApi, PluginStorageApi } from "@astravia-org/plugin-sdk";
import { joinContentPath, resolveContentPath } from "../shared/path";
import { runLongContentProcess } from "../shared/process";
import type { ContentAsset, ContentProjectDocument, TimelineClip } from "../project/types";
import { buildAssFromCues, type ContentSubtitleCue } from "./timeline-captions";

export interface TimelineRenderSourceClip {
	readonly clip: TimelineClip;
	readonly asset: ContentAsset;
	readonly path: string;
	readonly startSec: number;
	readonly durationSec: number;
	readonly sourceInSec: number;
	readonly speed: number;
}

export interface TimelineRenderRequest {
	readonly cwd: string;
	readonly project: ContentProjectDocument;
	readonly outputPath: string;
	readonly width?: number;
	readonly height?: number;
	readonly crf?: number;
	readonly preset?: string;
	readonly subtitleCues?: readonly ContentSubtitleCue[];
	readonly fps?: number;
	readonly includeVideoAudio?: boolean;
	readonly subtitleStyle?: {
		readonly fontSize?: number;
		readonly fontName?: string;
		readonly color?: string;
		readonly outlineColor?: string;
		readonly alignment?: "top" | "middle" | "bottom";
	};
	readonly timeoutMs?: number;
	readonly onProgress?: (progress: number) => void;
	readonly signal?: AbortSignal;
}

export interface TimelineRenderPlan {
	readonly args: readonly string[];
	readonly width: number;
	readonly height: number;
	readonly durationSec: number;
	readonly videoClipIds: readonly string[];
	readonly audioClipIds: readonly string[];
	readonly includesVideoAudio: boolean;
}

export interface TimelineRenderResult {
	readonly ok: true;
	readonly outputPath: string;
	readonly size: number;
	readonly width: number;
	readonly height: number;
	readonly durationSec: number;
	readonly exitCode: number | null;
	readonly output: string;
	readonly videoClipIds: readonly string[];
	readonly audioClipIds: readonly string[];
}

export type TimelineRenderErrorCode =
	| "timeline-empty"
	| "timeline-asset-missing"
	| "timeline-asset-invalid"
	| "timeline-output-invalid"
	| "ffmpeg-command-failed"
	| "ffmpeg-output-missing";

export class TimelineRenderError extends Error {
	constructor(
		message: string,
		readonly code: TimelineRenderErrorCode,
		readonly details?: Record<string, unknown>,
	) {
		super(message);
	}
}

export interface TimelineRenderPorts {
	readonly command: Pick<PluginCommandApi, "spawn">;
	readonly fs: PluginFsApi;
	readonly storage: Pick<PluginStorageApi, "readBlob">;
}

function clampSpeed(speed: number): number {
	return Number.isFinite(speed) && speed > 0 ? Math.min(8, Math.max(0.25, speed)) : 1;
}

function timelineClipStart(clip: TimelineClip): number {
	return Math.max(0, Number.isFinite(clip.start) ? clip.start : 0);
}

function timelineClipSourceDuration(clip: TimelineClip): number {
	return Math.max(0, Number.isFinite(clip.duration) ? clip.duration : 0);
}

export function timelineRenderDuration(project: ContentProjectDocument): number {
	let duration = 0;
	for (const track of project.timeline.tracks) {
		for (const clip of track.clips) {
			const start = timelineClipStart(clip);
			const length = timelineClipSourceDuration(clip) / clampSpeed(clip.speed);
			duration = Math.max(duration, start + length);
		}
	}
	return Math.round(duration * 1000) / 1000;
}

export function listTimelineRenderEntries(project: ContentProjectDocument): {
	video: Array<{ clip: TimelineClip; trackId: string }>;
	audio: Array<{ clip: TimelineClip; trackId: string }>;
} {
	const collect = (kind: "video" | "audio") =>
		project.timeline.tracks
			.filter((track) => track.kind === kind)
			.flatMap((track) => track.clips.map((clip) => ({ clip, trackId: track.id })))
			.sort(
				(left, right) =>
					timelineClipStart(left.clip) - timelineClipStart(right.clip) ||
					left.clip.id.localeCompare(right.clip.id),
			);
	return { video: collect("video"), audio: collect("audio") };
}

function escapeSubtitleFilterPath(filePath: string): string {
	return filePath
		.replace(/\\/g, "/")
		.replace(/:/g, "\\:")
		.replace(/'/g, "\\'")
		.replace(/,/g, "\\,")
		.replace(/\[/g, "\\[")
		.replace(/\]/g, "\\]")
		.replace(/;/g, "\\;");
}

function atempoChain(speed: number): string[] {
	let remaining = speed;
	const filters: string[] = [];
	while (remaining > 2) {
		filters.push("atempo=2");
		remaining /= 2;
	}
	while (remaining < 0.5) {
		filters.push("atempo=0.5");
		remaining /= 0.5;
	}
	if (Math.abs(remaining - 1) > 0.001) filters.push(`atempo=${Number(remaining.toFixed(4))}`);
	return filters;
}

function cleanNumber(value: number): string {
	return String(Number(value.toFixed(3)));
}

export function buildTimelineFfmpegPlan(input: {
	readonly outputPath: string;
	readonly width: number;
	readonly height: number;
	readonly durationSec: number;
	readonly videoClips: readonly TimelineRenderSourceClip[];
	readonly audioClips: readonly TimelineRenderSourceClip[];
	readonly subtitleFile?: string;
	readonly crf?: number;
	readonly preset?: string;
	readonly fps?: number;
	readonly includeVideoAudio?: boolean;
}): TimelineRenderPlan {
	if (input.videoClips.length === 0) {
		throw new TimelineRenderError("timeline has no video clips", "timeline-empty");
	}
	if (!input.outputPath.trim()) {
		throw new TimelineRenderError("outputPath is required", "timeline-output-invalid");
	}
	const args: string[] = ["-y"];
	const filters: string[] = [];
	let inputIndex = 0;
	const videoInputIndices: number[] = [];
	for (const source of input.videoClips) {
		args.push("-i", source.path);
		videoInputIndices.push(inputIndex++);
	}
	const audioInputIndices: number[] = [];
	for (const source of input.audioClips) {
		args.push("-i", source.path);
		audioInputIndices.push(inputIndex++);
	}
	const fps = Number.isFinite(input.fps) && (input.fps ?? 0) > 0 ? Math.round(input.fps!) : 30;
	args.push("-f", "lavfi", "-i", `color=c=black:s=${input.width}x${input.height}:d=${cleanNumber(input.durationSec)}:r=${fps}`);
	const baseIndex = inputIndex++;
	const videoLabels: string[] = [];
	input.videoClips.forEach((source, index) => {
		const speed = clampSpeed(source.speed);
		const label = `v${index}`;
		const startSec = timelineClipStart(source.clip);
		const sourceDuration = timelineClipSourceDuration(source.clip);
		const sourceIn = Math.max(0, Number.isFinite(source.clip.sourceIn) ? source.clip.sourceIn : 0);
		const grade: string[] = [];
		if (source.clip.brightness !== undefined) grade.push(`brightness=${cleanNumber(source.clip.brightness)}`);
		if (source.clip.contrast !== undefined) grade.push(`contrast=${cleanNumber(source.clip.contrast)}`);
		if (source.clip.saturation !== undefined) grade.push(`saturation=${cleanNumber(source.clip.saturation)}`);
		const gradeFilter = grade.length > 0 ? `,eq=${grade.join(":")}` : "";
		const transition = source.clip.transition ?? "none";
		const transitionDuration = cleanNumber(Math.max(0.05, source.clip.transitionDuration ?? 0.5));
		const transitionFilter =
			transition === "none"
				? ""
				: transition === "wipe"
					? `,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*clip((T-${cleanNumber(startSec)})/${transitionDuration},0,1)'`
					: transition === "dissolve"
						? `,format=rgba,fade=t=in:st=${cleanNumber(startSec)}:d=${transitionDuration}:alpha=1`
						: `,fade=t=in:st=${cleanNumber(startSec)}:d=${transitionDuration}`;
		filters.push(
			`[${videoInputIndices[index]}:v]trim=start=${cleanNumber(sourceIn)}:duration=${cleanNumber(sourceDuration)},setpts=(PTS-STARTPTS)/${cleanNumber(speed)}+${cleanNumber(startSec)}/TB${gradeFilter}${transitionFilter},scale=${input.width}:${input.height}:force_original_aspect_ratio=decrease,pad=${input.width}:${input.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}[${label}]`,
		);
		videoLabels.push(label);
	});
	let currentVideo = `[${baseIndex}:v]`;
	videoLabels.forEach((label, index) => {
		const next = `ov${index}`;
		filters.push(`${currentVideo}[${label}]overlay=eof_action=pass:shortest=0[${next}]`);
		currentVideo = `[${next}]`;
	});
	if (input.subtitleFile) {
		filters.push(`${currentVideo}subtitles=filename='${escapeSubtitleFilterPath(input.subtitleFile)}'[vout]`);
	} else {
		filters.push(`${currentVideo}null[vout]`);
	}

	const audioLabels: string[] = [];
	const includeVideoAudio = input.includeVideoAudio !== false;
	if (includeVideoAudio) {
		input.videoClips.forEach((source, index) => {
			if (source.asset.kind !== "video" || source.clip.muted) return;
			const speed = clampSpeed(source.speed);
			const label = `va${index}`;
			const startMs = Math.max(0, Math.round(timelineClipStart(source.clip) * 1000));
			const sourceDuration = timelineClipSourceDuration(source.clip);
			const sourceIn = Math.max(0, Number.isFinite(source.clip.sourceIn) ? source.clip.sourceIn : 0);
			const tempo = atempoChain(speed);
			const tempoFilter = tempo.length > 0 ? `${tempo.join(",")},` : "";
			const volume = Math.min(4, Math.max(0, source.clip.volume ?? 1));
			filters.push(`[${videoInputIndices[index]}:a]atrim=start=${cleanNumber(sourceIn)}:duration=${cleanNumber(sourceDuration)},asetpts=PTS-STARTPTS,${tempoFilter}volume=${cleanNumber(volume)},adelay=${startMs}:all=1[${label}]`);
			audioLabels.push(label);
		});
	}
	input.audioClips.forEach((source, index) => {
		const speed = clampSpeed(source.speed);
		const label = `a${index}`;
		const startMs = Math.max(0, Math.round(timelineClipStart(source.clip) * 1000));
		const sourceDuration = timelineClipSourceDuration(source.clip);
		const sourceIn = Math.max(0, Number.isFinite(source.clip.sourceIn) ? source.clip.sourceIn : 0);
		const tempo = atempoChain(speed);
		const tempoFilter = tempo.length > 0 ? `${tempo.join(",")},` : "";
		const volume = source.clip.muted ? 0 : Math.min(4, Math.max(0, source.clip.volume ?? 1));
		filters.push(
			`[${audioInputIndices[index]}:a]atrim=start=${cleanNumber(sourceIn)}:duration=${cleanNumber(sourceDuration)},asetpts=PTS-STARTPTS,${tempoFilter}volume=${cleanNumber(volume)},adelay=${startMs}:all=1[${label}]`,
		);
		audioLabels.push(label);
	});
	let hasAudio = false;
	if (audioLabels.length === 1) {
		filters.push(`[${audioLabels[0]}]anull[aout]`);
		hasAudio = true;
	} else if (audioLabels.length > 1) {
		filters.push(
			`${audioLabels.map((label) => `[${label}]`).join("")}amix=inputs=${audioLabels.length}:duration=longest:normalize=0[aout]`,
		);
		hasAudio = true;
	}

	args.push("-filter_complex", filters.join(";"), "-map", "[vout]");
	if (hasAudio) args.push("-map", "[aout]");
	const crf = Number.isFinite(input.crf) ? Math.min(51, Math.max(0, Number(input.crf))) : 20;
	args.push("-c:v", "libx264", "-preset", input.preset ?? "medium", "-crf", String(crf), "-pix_fmt", "yuv420p");
	if (hasAudio) args.push("-c:a", "aac", "-b:a", "192k");
	args.push("-t", cleanNumber(input.durationSec));
	if (/\.(mp4|mov|m4v)$/i.test(input.outputPath)) args.push("-movflags", "+faststart");
	args.push(input.outputPath);

	return {
		args,
		width: input.width,
		height: input.height,
		durationSec: input.durationSec,
		videoClipIds: input.videoClips.map((source) => source.clip.id),
		audioClipIds: input.audioClips.map((source) => source.clip.id),
		includesVideoAudio: includeVideoAudio && input.videoClips.some((source) => source.asset.kind === "video" && !source.clip.muted),
	};
}

export function parseFfmpegProgress(output: string, durationSec: number): number | null {
	if (!Number.isFinite(durationSec) || durationSec <= 0) return null;
	const matches = [...output.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
	const last = matches.at(-1);
	if (!last) return null;
	const seconds = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
	if (!Number.isFinite(seconds)) return null;
	return Math.min(1, Math.max(0, seconds / durationSec));
}

function extensionForMimeType(mimeType: string): string {
	const extension = mimeType.split("/")[1]?.split(";")[0]?.trim().toLowerCase();
	switch (extension) {
		case "jpeg": return "jpg";
		case "quicktime": return "mov";
		case "x-matroska": return "mkv";
		case "mpeg": return "mp3";
		case "mp4": return "mp4";
		case "m4a": return "m4a";
		case "wav": return "wav";
		case "webm": return "webm";
		case "png": return "png";
		default: return extension?.replace(/[^a-z0-9]/g, "") || "bin";
	}
}

export async function renderTimelineToFfmpeg(
	ports: TimelineRenderPorts,
	request: TimelineRenderRequest,
): Promise<TimelineRenderResult> {
	const cwd = request.cwd?.trim();
	if (!cwd) throw new TimelineRenderError("cwd is required", "timeline-output-invalid");
	if (!request.outputPath.trim()) throw new TimelineRenderError("outputPath is required", "timeline-output-invalid");
	const entries = listTimelineRenderEntries(request.project);
	if (entries.video.length === 0) throw new TimelineRenderError("timeline has no video clips", "timeline-empty");

	if (request.signal?.aborted) throw new DOMException("Aborted", "AbortError");
	const token = (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).slice(0, 12);
	const tempFiles: string[] = [];
	let outputResolvedPath: string | undefined;
	const materialize = async (asset: ContentAsset): Promise<string> => {
		if (asset.filePath?.trim()) {
			const resolved = resolveContentPath(cwd, asset.filePath);
			if (!(await ports.fs.stat(resolved))) {
				throw new TimelineRenderError(`timeline asset file not found: ${asset.filePath}`, "timeline-asset-missing", {
					assetId: asset.id,
				});
			}
			return resolved;
		}
		if (asset.blobId) {
			const blob = await ports.storage.readBlob(asset.blobId);
			if (!blob) {
				throw new TimelineRenderError(`timeline asset blob not found: ${asset.blobId}`, "timeline-asset-missing", {
					assetId: asset.id,
				});
			}
			const extension = extensionForMimeType(blob.mimeType || asset.mimeType);
			const relativePath = `.content-render/${token}-${asset.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.${extension}`;
			const resolved = joinContentPath(cwd, relativePath);
			await ports.fs.createDirectory(joinContentPath(cwd, ".content-render")).catch(() => undefined);
			await ports.fs.writeFile(resolved, blob.data, "base64");
			tempFiles.push(resolved);
			return relativePath;
		}
		throw new TimelineRenderError(`timeline asset has no file source: ${asset.id}`, "timeline-asset-invalid", {
			assetId: asset.id,
		});
	};

	const assetById = new Map(request.project.assets.map((asset) => [asset.id, asset]));
	const resolveClip = async (entry: { clip: TimelineClip }): Promise<TimelineRenderSourceClip> => {
		const asset = entry.clip.assetId ? assetById.get(entry.clip.assetId) : undefined;
		if (!asset) {
			throw new TimelineRenderError(`timeline clip references a missing asset: ${entry.clip.id}`, "timeline-asset-missing", {
				clipId: entry.clip.id,
			});
		}
		return {
			clip: entry.clip,
			asset,
			path: await materialize(asset),
			startSec: timelineClipStart(entry.clip),
			durationSec: timelineClipSourceDuration(entry.clip),
			sourceInSec: Math.max(0, Number.isFinite(entry.clip.sourceIn) ? entry.clip.sourceIn : 0),
			speed: clampSpeed(entry.clip.speed),
		};
	};

	try {
		if (request.signal?.aborted) throw new DOMException("Aborted", "AbortError");
		const videoClips: TimelineRenderSourceClip[] = [];
		for (const entry of entries.video) videoClips.push(await resolveClip(entry));
		const audioClips: TimelineRenderSourceClip[] = [];
		for (const entry of entries.audio) audioClips.push(await resolveClip(entry));
		const firstAsset = videoClips[0]?.asset;
		const width = Math.max(2, Math.round((request.width ?? firstAsset?.width ?? 1080) / 2) * 2);
		const height = Math.max(2, Math.round((request.height ?? firstAsset?.height ?? 1920) / 2) * 2);
		const durationSec = timelineRenderDuration(request.project);
		if (durationSec <= 0) throw new TimelineRenderError("timeline duration is empty", "timeline-empty");

		let subtitleFile: string | undefined;
		if (request.subtitleCues && request.subtitleCues.length > 0) {
			const subtitleName = `content-timeline-captions-${token}.ass`;
			const subtitlePath = joinContentPath(cwd, subtitleName);
			await ports.fs.writeFile(
				subtitlePath,
				buildAssFromCues(request.subtitleCues, {
					width,
					height,
					...(request.subtitleStyle?.fontSize ? { fontSize: request.subtitleStyle.fontSize } : {}),
					...(request.subtitleStyle?.fontName ? { fontName: request.subtitleStyle.fontName } : {}),
					...(request.subtitleStyle?.color ? { color: request.subtitleStyle.color } : {}),
					...(request.subtitleStyle?.outlineColor ? { outlineColor: request.subtitleStyle.outlineColor } : {}),
					...(request.subtitleStyle?.alignment ? { alignment: request.subtitleStyle.alignment } : {}),
				}),
			);
			tempFiles.push(subtitlePath);
			subtitleFile = subtitleName;
		}

		let plan = buildTimelineFfmpegPlan({
			outputPath: request.outputPath,
			width,
			height,
			durationSec,
			videoClips,
			audioClips,
			...(subtitleFile ? { subtitleFile } : {}),
			...(request.crf !== undefined ? { crf: request.crf } : {}),
			...(request.preset ? { preset: request.preset } : {}),
			...(request.fps !== undefined ? { fps: request.fps } : {}),
			...(request.includeVideoAudio !== undefined ? { includeVideoAudio: request.includeVideoAudio } : {}),
		});
		const outputResolved = resolveContentPath(cwd, request.outputPath);
		outputResolvedPath = outputResolved;
		const outputDirectory = outputResolved.replace(/[/\\][^/\\]+$/, "");
		if (outputDirectory && outputDirectory !== outputResolved) {
			await ports.fs.createDirectory(outputDirectory).catch(() => undefined);
		}
		let lastProgress = -1;
		const reportProgress = (output: string) => {
			if (!request.onProgress) return;
			const progress = parseFfmpegProgress(output, durationSec);
			if (progress === null || progress <= lastProgress) return;
			lastProgress = progress;
			request.onProgress(progress);
		};
		let process = await runLongContentProcess(ports.command, "ffmpeg", plan.args, {
			cwd,
			timeoutMs: request.timeoutMs,
			...(request.onProgress ? { onOutput: reportProgress } : {}),
			...(request.signal ? { signal: request.signal } : {}),
		});
		if (process.exitCode !== 0 && plan.includesVideoAudio && /matches no streams|does not contain any stream|Stream specifier/i.test(process.output)) {
			plan = buildTimelineFfmpegPlan({
				outputPath: request.outputPath,
				width,
				height,
				durationSec,
				videoClips,
				audioClips,
				...(subtitleFile ? { subtitleFile } : {}),
				...(request.crf !== undefined ? { crf: request.crf } : {}),
				...(request.preset ? { preset: request.preset } : {}),
				...(request.fps !== undefined ? { fps: request.fps } : {}),
				includeVideoAudio: false,
			});
			lastProgress = -1;
			process = await runLongContentProcess(ports.command, "ffmpeg", plan.args, {
				cwd,
				timeoutMs: request.timeoutMs,
				...(request.onProgress ? { onOutput: reportProgress } : {}),
				...(request.signal ? { signal: request.signal } : {}),
			});
		}
		if (process.exitCode !== 0) {
			throw new TimelineRenderError("ffmpeg exited with an error", "ffmpeg-command-failed", {
				exitCode: process.exitCode,
				output: process.output.slice(-4000),
			});
		}
		const outputStat = await ports.fs.stat(outputResolved);
		if (!outputStat) {
			throw new TimelineRenderError("ffmpeg finished without producing the output file", "ffmpeg-output-missing", {
				outputPath: request.outputPath,
			});
		}
		return {
			ok: true,
			outputPath: request.outputPath,
			size: outputStat.size,
			width,
			height,
			durationSec,
			exitCode: process.exitCode,
			output: process.output.slice(-4000),
			videoClipIds: plan.videoClipIds,
			audioClipIds: plan.audioClipIds,
		};
	} catch (error) {
		if (error instanceof DOMException && error.name === "AbortError") {
			if (outputResolvedPath) await ports.fs.delete(outputResolvedPath).catch(() => undefined);
		}
		throw error;
	} finally {
		for (const tempFile of tempFiles) {
			await ports.fs.delete(tempFile).catch(() => undefined);
		}
	}
}
