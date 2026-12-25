import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { joinContentPath, resolveContentPath } from "../shared/path";
import { runLongContentProcess } from "../shared/process";
import { buildAssFromCues, normalizeContentCues, type ContentSubtitleCue } from "./timeline-captions";

export interface FfmpegComposeRequest {
	readonly cwd: string;
	readonly outputPath: string;
	readonly videoPaths: readonly string[];
	readonly audioPath?: string;
	readonly cues?: readonly ContentSubtitleCue[];
	readonly width?: number;
	readonly height?: number;
	readonly fontSize?: number;
	readonly fontName?: string;
	readonly crf?: number;
	readonly preset?: string;
	readonly timeoutMs?: number;
}

export interface FfmpegTempFiles {
	readonly concatFile?: string;
	readonly subtitleFile?: string;
}

export interface FfmpegComposePlan {
	readonly args: readonly string[];
	readonly usesConcat: boolean;
	readonly burnsSubtitles: boolean;
	readonly reencodesVideo: boolean;
}

export interface FfmpegComposeResult {
	readonly ok: true;
	readonly outputPath: string;
	readonly exitCode: number | null;
	readonly output: string;
	readonly size?: number;
	readonly plan: FfmpegComposePlan;
}

export type FfmpegRuntimeErrorCode =
	| "ffmpeg-input-invalid"
	| "ffmpeg-input-not-found"
	| "ffmpeg-command-failed"
	| "ffmpeg-output-missing";

export class FfmpegRuntimeError extends Error {
	constructor(
		message: string,
		readonly code: FfmpegRuntimeErrorCode,
		readonly details?: Record<string, unknown>,
	) {
		super(message);
	}
}

export interface FfmpegRuntimePorts {
	readonly command: Pick<PluginCommandApi, "spawn">;
	readonly fs: PluginFsApi;
}

function escapeConcatPath(filePath: string): string {
	return filePath.replace(/'/g, "'\\''");
}

function escapeFilterPath(filePath: string): string {
	return filePath
		.replace(/\\/g, "/")
		.replace(/:/g, "\\:")
		.replace(/'/g, "\\'")
		.replace(/,/g, "\\,")
		.replace(/\[/g, "\\[")
		.replace(/\]/g, "\\]")
		.replace(/;/g, "\\;");
}

/**
 * Build FFmpeg arguments for a concatenated video with optional audio and burned captions.
 * Pure planning: the host executes the returned command.
 */
export function buildFfmpegComposePlan(
	request: Pick<
		FfmpegComposeRequest,
		"outputPath" | "videoPaths" | "audioPath" | "width" | "height" | "crf" | "preset"
	> & { cues?: readonly ContentSubtitleCue[] },
	temp: FfmpegTempFiles = {},
): FfmpegComposePlan {
	if (request.videoPaths.length === 0) {
		throw new FfmpegRuntimeError("at least one video input is required", "ffmpeg-input-invalid");
	}
	if (!request.outputPath.trim()) {
		throw new FfmpegRuntimeError("outputPath is required", "ffmpeg-input-invalid");
	}
	const usesConcat = request.videoPaths.length > 1;
	if (usesConcat && !temp.concatFile) {
		throw new FfmpegRuntimeError("concat temp file is required for multiple video inputs", "ffmpeg-input-invalid");
	}
	const normalizedCues = request.cues ? normalizeContentCues(request.cues) : [];
	const burnsSubtitles = normalizedCues.length > 0;
	if (burnsSubtitles && !temp.subtitleFile) {
		throw new FfmpegRuntimeError("subtitle temp file is required when burning captions", "ffmpeg-input-invalid");
	}
	const args: string[] = ["-y"];
	if (usesConcat) {
		args.push("-f", "concat", "-safe", "0", "-i", temp.concatFile!);
	} else {
		args.push("-i", request.videoPaths[0]!);
	}
	if (request.audioPath) args.push("-i", request.audioPath);

	const filters: string[] = [];
	if (burnsSubtitles) filters.push(`subtitles=filename='${escapeFilterPath(temp.subtitleFile!)}'`);
	if (request.width && request.height && request.width > 0 && request.height > 0) {
		filters.push(`scale=${Math.round(request.width)}:${Math.round(request.height)}`);
	}
	const reencodesVideo = filters.length > 0;
	if (filters.length > 0) args.push("-vf", filters.join(","));

	if (request.audioPath) args.push("-map", "0:v:0", "-map", "1:a:0", "-shortest");
	if (reencodesVideo) {
		const crf = Number.isFinite(request.crf) ? Math.min(51, Math.max(0, Number(request.crf))) : 20;
		args.push("-c:v", "libx264", "-preset", request.preset ?? "medium", "-crf", String(crf), "-pix_fmt", "yuv420p");
	} else {
		args.push("-c:v", "copy");
	}
	if (request.audioPath) args.push("-c:a", "aac", "-b:a", "192k");
	if (/\.(mp4|mov|m4v)$/i.test(request.outputPath)) args.push("-movflags", "+faststart");
	args.push(request.outputPath);

	return { args, usesConcat, burnsSubtitles, reencodesVideo };
}

export async function runFfmpegCompose(
	ports: FfmpegRuntimePorts,
	request: FfmpegComposeRequest,
): Promise<FfmpegComposeResult> {
	const cwd = request.cwd?.trim();
	if (!cwd) throw new FfmpegRuntimeError("cwd is required", "ffmpeg-input-invalid");
	if (request.videoPaths.length === 0) {
		throw new FfmpegRuntimeError("at least one video input is required", "ffmpeg-input-invalid");
	}
	if (!request.outputPath.trim()) {
		throw new FfmpegRuntimeError("outputPath is required", "ffmpeg-input-invalid");
	}
	for (const input of [...request.videoPaths, ...(request.audioPath ? [request.audioPath] : [])]) {
		const resolved = resolveContentPath(cwd, input);
		if (!(await ports.fs.stat(resolved))) {
			throw new FfmpegRuntimeError(`media input not found: ${input}`, "ffmpeg-input-not-found", { input });
		}
	}

	const token = (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)
		.slice(0, 12);
	const concatFile = request.videoPaths.length > 1 ? `content-concat-${token}.txt` : undefined;
	const normalizedCues = request.cues ? normalizeContentCues(request.cues) : [];
	const subtitleFile = normalizedCues.length > 0 ? `content-captions-${token}.ass` : undefined;
	const plan = buildFfmpegComposePlan(request, { concatFile, subtitleFile });
	const outputResolved = resolveContentPath(cwd, request.outputPath);
	const tempFiles: string[] = [];

	try {
		const outputDirectory = outputResolved.replace(/[/\\][^/\\]+$/, "");
		if (outputDirectory && outputDirectory !== outputResolved) {
			await ports.fs.createDirectory(outputDirectory).catch(() => undefined);
		}
		if (concatFile) {
			const concatPath = joinContentPath(cwd, concatFile);
			await ports.fs.writeFile(
				concatPath,
				`${request.videoPaths.map((videoPath) => `file '${escapeConcatPath(videoPath)}'`).join("\n")}\n`,
			);
			tempFiles.push(concatPath);
		}
		if (subtitleFile) {
			const subtitlePath = joinContentPath(cwd, subtitleFile);
			await ports.fs.writeFile(
				subtitlePath,
				buildAssFromCues(normalizedCues, {
					width: request.width,
					height: request.height,
					fontSize: request.fontSize,
					fontName: request.fontName,
				}),
			);
			tempFiles.push(subtitlePath);
		}

		const process = await runLongContentProcess(ports.command, "ffmpeg", plan.args, {
			cwd,
			timeoutMs: request.timeoutMs,
		});
		if (process.exitCode !== 0) {
			throw new FfmpegRuntimeError("ffmpeg exited with an error", "ffmpeg-command-failed", {
				exitCode: process.exitCode,
				output: process.output.slice(-4000),
			});
		}
		const outputStat = await ports.fs.stat(outputResolved);
		if (!outputStat) {
			throw new FfmpegRuntimeError("ffmpeg finished without producing the output file", "ffmpeg-output-missing", {
				outputPath: request.outputPath,
			});
		}
		return {
			ok: true,
			outputPath: request.outputPath,
			exitCode: process.exitCode,
			output: process.output.slice(-4000),
			size: outputStat.size,
			plan,
		};
	} finally {
		for (const tempFile of tempFiles) {
			await ports.fs.delete(tempFile).catch(() => undefined);
		}
	}
}
