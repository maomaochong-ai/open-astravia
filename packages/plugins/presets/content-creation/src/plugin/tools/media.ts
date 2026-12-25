import type { PluginCommandApi, PluginFsApi, PluginNetworkApi } from "@astravia-org/plugin-sdk";
import { validateContentMedia, type ContentMediaValidationInput } from "../../media/media-validation";
import {
	ReferenceAnalysisError,
	analyzeReferenceSource,
} from "../../media/reference-analysis";
import { ReferenceBreakdownError } from "../../remake/reference-breakdown";
import { resolveContentPath } from "../../shared/path";
import { FfmpegRuntimeError, runFfmpegCompose } from "../../timeline/ffmpeg-runtime";
import {
	buildAssFromCues,
	buildSrtFromCues,
	timelineClipWindow,
	type ContentSubtitleCue,
} from "../../timeline/timeline-captions";
import type { TimelineClip } from "../../project/types";

function normalizeReviewPath(value: string): string {
	return value.replace(/\\/g, "/").replace(/\/+/g, "/");
}

function hasParentSegment(value: string): boolean {
	return normalizeReviewPath(value).split("/").includes("..");
}

function isInsideRoot(root: string, target: string): boolean {
	const normalizedRoot = normalizeReviewPath(root).replace(/\/$/, "");
	const normalizedTarget = normalizeReviewPath(target);
	return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(`${normalizedRoot}/`);
}

function resolveExportSource(
	cwd: string,
	sourcePath: string,
): { ok: true; path: string } | { ok: false; error: { ok: false; retryable: boolean; code: string; error: string } } {
	const trimmed = sourcePath.trim();
	const absolute = trimmed.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\");
	if (!trimmed || hasParentSegment(trimmed)) {
		return {
			ok: false,
			error: {
				ok: false,
				retryable: true,
				code: "export-source-outside-workspace",
				error: "export source must not contain parent traversal segments",
			},
		};
	}
	const resolved = resolveContentPath(cwd, trimmed);
	if (!isInsideRoot(cwd, resolved)) {
		return {
			ok: false,
			error: {
				ok: false,
				retryable: true,
				code: "export-source-outside-workspace",
				error: "export source must stay inside the workspace directory",
			},
		};
	}
	const relative = normalizeReviewPath(trimmed);
	if (
		!absolute &&
		(relative === "content-creation.json" ||
			relative.startsWith(".content-canvases/") ||
			relative.includes("/.content-canvases/"))
	) {
		return {
			ok: false,
			error: {
				ok: false,
				retryable: true,
				code: "export-source-not-deliverable",
				error: "project metadata files are not deliverable outputs",
			},
		};
	}
	return { ok: true, path: resolved };
}

function resolveExportTarget(
	cwd: string,
	outputPath: string,
): { ok: true; path: string } | { ok: false; error: { ok: false; retryable: boolean; code: string; error: string } } {
	const trimmed = outputPath.trim();
	const absolute = trimmed.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\");
	if (!trimmed || hasParentSegment(trimmed)) {
		return {
			ok: false,
			error: {
				ok: false,
				retryable: true,
				code: "export-target-invalid",
				error: "export target must not contain parent traversal segments",
			},
		};
	}
	const resolved = resolveContentPath(cwd, trimmed);
	if (!absolute && !isInsideRoot(cwd, resolved)) {
		return {
			ok: false,
			error: {
				ok: false,
				retryable: true,
				code: "export-target-outside-workspace",
				error: "relative export targets must stay inside the workspace directory",
			},
		};
	}
	return { ok: true, path: resolved };
}

export const CONTENT_MEDIA_OPERATION_DESCRIPTION = `
Validate media descriptors, build timeline captions, analyze reference media, and compose finished videos with the host FFmpeg command.
Use validate_media before importing or generating with assets; build_srt/build_ass turn cues into ready-to-write subtitle text; analyze_reference inspects a workspace-local path or downloads an http(s) URL and returns image dimensions or video duration/frame size/shot windows; export_file copies a workspace deliverable to a delivery path without allowing parent traversal or reads outside the workspace; compose_video concatenates clips, adds audio and burns captions when the host has granted the declared command.
`.trim();

const mediaSchema = {
	type: "object",
	properties: {
		kind: { type: "string", enum: ["image", "video", "audio"] },
		mimeType: { type: "string" },
		sizeBytes: { type: "number" },
		width: { type: "number" },
		height: { type: "number" },
		durationSeconds: { type: "number" },
	},
	required: ["kind", "mimeType"],
	additionalProperties: false,
} as const;

const cueSchema = {
	type: "object",
	properties: {
		startMs: { type: "number" },
		endMs: { type: "number" },
		text: { type: "string" },
		speaker: { type: "string" },
	},
	required: ["startMs", "endMs", "text"],
	additionalProperties: false,
} as const;

export const CONTENT_MEDIA_INPUT_SCHEMA = {
	oneOf: [
		{
			type: "object",
			properties: {
				action: { const: "validate_media" },
				media: mediaSchema,
				path: { type: "string" },
			},
			required: ["action", "media"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "build_srt" },
				cues: { type: "array", items: cueSchema, minItems: 1 },
			},
			required: ["action", "cues"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "build_ass" },
				cues: { type: "array", items: cueSchema, minItems: 1 },
				width: { type: "number" },
				height: { type: "number" },
				fontSize: { type: "number" },
			},
			required: ["action", "cues"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "timeline_windows" },
				clips: {
					type: "array",
					items: {
						type: "object",
						properties: {
							id: { type: "string" },
							start: { type: "number" },
							duration: { type: "number" },
							speed: { type: "number" },
							assetId: { type: "string" },
							sourceNodeId: { type: "string" },
						},
						required: ["start", "duration"],
						additionalProperties: true,
					},
				},
			},
			required: ["action", "clips"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "compose_video" },
				cwd: { type: "string", minLength: 1 },
				outputPath: { type: "string", minLength: 1 },
				videoPaths: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
				audioPath: { type: "string" },
				cues: { type: "array", items: cueSchema, minItems: 1 },
				width: { type: "number" },
				height: { type: "number" },
				fontSize: { type: "number" },
				fontName: { type: "string" },
				crf: { type: "number" },
				preset: { type: "string" },
				timeoutMs: { type: "number" },
			},
			required: ["action", "cwd", "outputPath", "videoPaths"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "analyze_reference" },
				url: { type: "string", minLength: 1 },
				path: { type: "string", minLength: 1 },
				cwd: { type: "string", minLength: 1 },
				sceneThreshold: { type: "number" },
				maxShots: { type: "number" },
				timeoutMs: { type: "number" },
			},
			required: ["action"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "export_file" },
				cwd: { type: "string", minLength: 1 },
				sourcePath: { type: "string", minLength: 1 },
				outputPath: { type: "string", minLength: 1 },
			},
			required: ["action", "cwd", "sourcePath", "outputPath"],
			additionalProperties: false,
		},
	],
} as const;

export type MediaInput = {
	action: "validate_media";
	media: ContentMediaValidationInput;
	path?: string;
} | {
	action: "build_srt" | "build_ass";
	cues: ContentSubtitleCue[];
	width?: number;
	height?: number;
	fontSize?: number;
} | {
	action: "timeline_windows";
	clips: TimelineClip[];
} | {
	action: "compose_video";
	cwd: string;
	outputPath: string;
	videoPaths: string[];
	audioPath?: string;
	cues?: ContentSubtitleCue[];
	width?: number;
	height?: number;
	fontSize?: number;
	fontName?: string;
	crf?: number;
	preset?: string;
	timeoutMs?: number;
} | {
	action: "analyze_reference";
	url?: string;
	path?: string;
	cwd?: string;
	sceneThreshold?: number;
	maxShots?: number;
	timeoutMs?: number;
} | {
	action: "export_file";
	cwd: string;
	sourcePath: string;
	outputPath: string;
};

export interface ContentMediaRuntimePorts {
	command: Pick<PluginCommandApi, "spawn">;
	fs: PluginFsApi;
	network?: Pick<PluginNetworkApi, "request">;
	cwd?: string;
}

export async function executeContentMedia(input: MediaInput, ports?: ContentMediaRuntimePorts) {
	switch (input.action) {
		case "validate_media": {
			const issues = validateContentMedia(input.media, undefined, input.path);
			return { ok: issues.every((issue) => issue.severity !== "error"), issues };
		}
		case "build_srt":
			return { ok: true, srt: buildSrtFromCues(input.cues) };
		case "build_ass":
			return {
				ok: true,
				ass: buildAssFromCues(input.cues, {
					width: input.width,
					height: input.height,
					fontSize: input.fontSize,
				}),
			};
		case "timeline_windows":
			return {
				ok: true,
				windows: input.clips.map((clip) => ({ clipId: clip.id, ...timelineClipWindow(clip) })),
			};
		case "compose_video": {
			if (!ports?.command || !ports.fs) {
				return {
					ok: false,
					retryable: false,
					code: "ffmpeg-runtime-unavailable",
					error: "The host command capability is not available in this context.",
				};
			}
			try {
				return await runFfmpegCompose(ports, input);
			} catch (error) {
				if (error instanceof FfmpegRuntimeError) {
					return { ok: false, retryable: false, code: error.code, error: error.message, details: error.details };
				}
				return {
					ok: false,
					retryable: true,
					code: "ffmpeg-command-failed",
					error: error instanceof Error ? error.message : String(error),
				};
			}
		}
		case "export_file": {
			if (!ports?.fs) {
				return { ok: false, retryable: false, code: "export-runtime-unavailable", error: "The host filesystem capability is not available in this context." };
			}
			try {
				const sourceCheck = resolveExportSource(input.cwd, input.sourcePath);
				if (!sourceCheck.ok) return sourceCheck.error;
				const targetCheck = resolveExportTarget(input.cwd, input.outputPath);
				if (!targetCheck.ok) return targetCheck.error;
				if (!(await ports.fs.stat(sourceCheck.path))) {
					return { ok: false, retryable: true, code: "export-source-missing", error: `export source not found: ${input.sourcePath}` };
				}
				const binary = await ports.fs.readBinaryFile(sourceCheck.path);
				const target = targetCheck.path;
				const slash = Math.max(target.lastIndexOf("/"), target.lastIndexOf("\\"));
				if (slash > 0) await ports.fs.createDirectory(target.slice(0, slash)).catch(() => undefined);
				await ports.fs.writeFile(target, binary.data, "base64");
				return { ok: true, status: "exported", outputPath: target, bytes: binary.size };
			} catch (error) {
				return { ok: false, retryable: true, code: "export-file-failed", error: error instanceof Error ? error.message : String(error) };
			}
		}
		case "analyze_reference": {
			if (!ports?.fs) {
				return {
					ok: false,
					retryable: false,
					code: "reference-runtime-unavailable",
					error: "The host filesystem capability is not available in this context.",
				};
			}
			const cwd = input.cwd?.trim() || ports.cwd;
			if (!cwd) {
				return {
					ok: false,
					retryable: true,
					code: "reference-cwd-required",
					error: "analyze_reference requires cwd or an active session working directory.",
				};
			}
			try {
				const analysis = await analyzeReferenceSource(
					{
						...(input.url === undefined ? {} : { url: input.url }),
						...(input.path === undefined ? {} : { path: input.path }),
						cwd,
						...(input.sceneThreshold === undefined ? {} : { sceneThreshold: input.sceneThreshold }),
						...(input.maxShots === undefined ? {} : { maxShots: input.maxShots }),
						...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
					},
					ports,
				);
				return { ok: true, ...analysis };
			} catch (error) {
				if (error instanceof ReferenceAnalysisError || error instanceof ReferenceBreakdownError) {
					return {
						ok: false,
						retryable: false,
						code: error.code,
						error: error.message,
						...(error.details ? { details: error.details } : {}),
					};
				}
				return {
					ok: false,
					retryable: true,
					code: "reference-analysis-failed",
					error: error instanceof Error ? error.message : String(error),
				};
			}
		}
	}
}
