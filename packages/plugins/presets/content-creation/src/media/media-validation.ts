import type { AssetKind, ContentProjectDocument } from "../project/types";

export type ContentMediaValidationSeverity = "error" | "warning";

export interface ContentMediaValidationIssue {
	readonly code: string;
	readonly path: string;
	readonly severity: ContentMediaValidationSeverity;
	readonly message: string;
}

export interface ContentMediaValidationLimits {
	readonly maxBytes: Readonly<Record<AssetKind, number>>;
	readonly maxDurationSeconds: number;
	readonly maxDimension: number;
}

export const CONTENT_MEDIA_LIMITS: ContentMediaValidationLimits = {
	maxBytes: { image: 32 * 1024 * 1024, video: 512 * 1024 * 1024, audio: 64 * 1024 * 1024 },
	maxDurationSeconds: 600,
	maxDimension: 16384,
};

const MIME_PREFIXES: Readonly<Record<AssetKind, readonly string[]>> = {
	image: ["image/"],
	video: ["video/"],
	audio: ["audio/"],
};

const MIME_ALLOWLIST: Readonly<Record<AssetKind, RegExp>> = {
	image: /^image\/(png|jpeg|webp|gif|avif|bmp)$/i,
	video: /^video\/(mp4|webm|quicktime|x-matroska)$/i,
	audio: /^audio\/(mpeg|mp3|wav|x-wav|ogg|opus|aac|m4a|flac)$/i,
};

export interface ContentMediaValidationInput {
	readonly kind: AssetKind;
	readonly mimeType: string;
	readonly sizeBytes?: number;
	readonly width?: number;
	readonly height?: number;
	readonly durationSeconds?: number;
}

function isPositiveFinite(value: number | undefined): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function validateContentMedia(
	input: ContentMediaValidationInput,
	limits: ContentMediaValidationLimits = CONTENT_MEDIA_LIMITS,
	path = "asset",
): ContentMediaValidationIssue[] {
	const issues: ContentMediaValidationIssue[] = [];
	const mime = input.mimeType.trim().toLowerCase();
	if (!MIME_PREFIXES[input.kind].some((prefix) => mime.startsWith(prefix))) {
		issues.push({
			code: "media-kind-mismatch",
			path: `${path}.mimeType`,
			severity: "error",
			message: `${input.mimeType} does not match asset kind ${input.kind}`,
		});
		return issues;
	}
	if (!MIME_ALLOWLIST[input.kind].test(mime)) {
		issues.push({
			code: "media-mime-unsupported",
			path: `${path}.mimeType`,
			severity: "error",
			message: `unsupported ${input.kind} MIME type: ${input.mimeType}`,
		});
	}
	if (input.sizeBytes !== undefined) {
		if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
			issues.push({
				code: "media-size-invalid",
				path: `${path}.sizeBytes`,
				severity: "error",
				message: "media size must be a positive number",
			});
		} else if (input.sizeBytes > limits.maxBytes[input.kind]) {
			issues.push({
				code: "media-size-limit",
				path: `${path}.sizeBytes`,
				severity: "error",
				message: `${input.kind} exceeds the ${limits.maxBytes[input.kind]} byte limit`,
			});
		}
	}
	if (input.kind !== "audio") {
		const hasWidth = input.width !== undefined;
		const hasHeight = input.height !== undefined;
		if (hasWidth !== hasHeight) {
			issues.push({
				code: "media-dimensions-incomplete",
				path,
				severity: "error",
				message: "width and height must be provided together",
			});
		}
		for (const [field, value] of [["width", input.width], ["height", input.height]] as const) {
			if (value === undefined) continue;
			if (!isPositiveFinite(value) || !Number.isInteger(value) || value > limits.maxDimension) {
				issues.push({
					code: "media-dimension-invalid",
					path: `${path}.${field}`,
					severity: "error",
					message: `${field} must be an integer between 1 and ${limits.maxDimension}`,
				});
			}
		}
	}
	if (input.durationSeconds !== undefined) {
		if (!isPositiveFinite(input.durationSeconds)) {
			issues.push({
				code: "media-duration-invalid",
				path: `${path}.durationSeconds`,
				severity: "error",
				message: "duration must be a positive number",
			});
		} else if (input.durationSeconds > limits.maxDurationSeconds) {
			issues.push({
				code: "media-duration-limit",
				path: `${path}.durationSeconds`,
				severity: "error",
				message: `duration exceeds ${limits.maxDurationSeconds} seconds`,
			});
		}
	}
	return issues;
}

/** 检查项目中素材与节点/时间线引用的健康状态，供 inspect 和运行前诊断使用。 */
export function inspectContentProjectMediaHealth(
	project: ContentProjectDocument,
	limits: ContentMediaValidationLimits = CONTENT_MEDIA_LIMITS,
): ContentMediaValidationIssue[] {
	const issues: ContentMediaValidationIssue[] = [];
	const assetById = new Map(project.assets.map((asset) => [asset.id, asset]));
	for (const [index, asset] of project.assets.entries()) {
		issues.push(
			...validateContentMedia(
				{
					kind: asset.kind,
					mimeType: asset.mimeType,
					width: asset.width,
					height: asset.height,
					durationSeconds: asset.duration,
				},
				limits,
				`assets[${index}]`,
			),
		);
	}
	for (const [nodeIndex, node] of project.graph.nodes.entries()) {
		const referenced = [
			...(node.data.assetId ? [node.data.assetId] : []),
			...(node.data.assetIds ?? []),
			...(node.data.inputs ?? []).map((input) => input.assetId),
		];
		for (const assetId of referenced) {
			if (!assetById.has(assetId)) {
				issues.push({
					code: "asset-reference-missing",
					path: `graph.nodes[${nodeIndex}]`,
					severity: "error",
					message: `node references missing asset ${assetId}`,
				});
			}
		}
	}
	for (const [trackIndex, track] of project.timeline.tracks.entries()) {
		for (const [clipIndex, clip] of track.clips.entries()) {
			if (!clip.assetId && !clip.sourceNodeId) {
				issues.push({
					code: "timeline-clip-source-missing",
					path: `timeline.tracks[${trackIndex}].clips[${clipIndex}]`,
					severity: "warning",
					message: "timeline clip has no source asset or node",
				});
			} else if (clip.assetId && !assetById.has(clip.assetId)) {
				issues.push({
					code: "timeline-asset-missing",
					path: `timeline.tracks[${trackIndex}].clips[${clipIndex}]`,
					severity: "error",
					message: `timeline clip references missing asset ${clip.assetId}`,
				});
			}
		}
	}
	return issues;
}
