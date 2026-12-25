import { type PluginMediaErrorCode, useTranslation } from "@astravia-org/plugin-sdk";
import { Spin } from "@astravia-org/ui";
import { memo, useEffect, useState } from "react";
import type {
	ContentAsset,
	ContentNodeData,
	ContentNodeKind,
	ContentNodeStatus,
	GenerationJob,
} from "../project/types";
import { ImageEditWorkspace } from "../image-edit/ImageEditWorkspace";
import type { ContentImageEditRegion } from "../image-edit/image-edit-document";
import { ContentAssetNodeSurface } from "./ContentAssetNodeSurface";
import { ContentAssetKindIcon } from "./ContentAssetKindIcon";
import { ContentAudioPlayer } from "./ContentAudioPlayer";
import { useNearViewport } from "./use-near-viewport";
import { ContentVideoPreview } from "./ContentVideoPreview";
import { contentPromptOriginalTextFromData } from "./prompt-document";

interface ContentNodeSurfaceProps {
	kind: ContentNodeKind;
	status: ContentNodeStatus;
	data: ContentNodeData;
	descriptionKey: string;
	assetUrl?: string;
	assetKind?: "image" | "video" | "audio";
	assets?: readonly ContentAsset[];
	referenceAssets?: readonly ContentAsset[];
	job?: GenerationJob;
	imageEditActive?: boolean;
	imageEditRegions?: readonly ContentImageEditRegion[];
	onApplyImageEdit?: (regions: ContentImageEditRegion[]) => void;
	onCloseImageEdit?: () => void;
	onOpenMediaPreview?: () => void;
	onApplyPromptSuggestion?: (suggestion: string) => void;
	onApplyMode?: (modeId: string) => void;
	onSpawnAudioToVideo?: () => void;
	imageUpscaleAvailable?: boolean;
	/** Reports the measured natural size of the rendered image so auto-sized nodes can refit. */
	onAssetNaturalSize?: (width: number, height: number) => void;
}

/**
 * Fluid type/spacing relative to the node shell (container-type: size).
 * Base ≈ 400px-wide media card; clamps keep small/large resizes readable.
 */
const surfaceTextStyle = {
	fontSize: "clamp(var(--od-text-sm), 3.2cqw, var(--od-text-md))",
	lineHeight: 1.6,
} as const;

const captionTextStyle = {
	fontSize: "clamp(var(--od-text-xs), 2.8cqw, var(--od-text-sm))",
	lineHeight: 1.4,
} as const;

export const GENERATION_ERROR_KEYS: Record<PluginMediaErrorCode, string> = {
	unauthenticated: "job.error.unauthenticated",
	"provider-unavailable": "job.error.providerUnavailable",
	"operation-unsupported": "job.error.operationUnsupported",
	"invalid-request": "job.error.invalidRequest",
	"not-entitled": "job.error.notEntitled",
	"quota-exhausted": "job.error.quotaExhausted",
	"content-rejected": "job.error.contentRejected",
	"provider-timeout": "job.error.providerTimeout",
	"provider-failed": "job.error.providerFailed",
	cancelled: "job.error.cancelled",
};

type EmptyKind = "image" | "video" | "audio" | "prompt";


const EMPTY_GLYPHS: Record<EmptyKind, string> = {
	image: "icon-[lucide--image]",
	video: "icon-[lucide--play]",
	audio: "icon-[lucide--audio-lines]",
	prompt: "icon-[lucide--file-text]",
};

interface ModeRow {
	modeId: string;
	labelKey: string;
	icon: string;
}

const IMAGE_MODE_ROWS: readonly ModeRow[] = [
	{ modeId: "image-to-image", labelKey: "node.image.mode.imageToImage", icon: "icon-[lucide--images]" },
	{ modeId: "upscale", labelKey: "node.image.mode.upscale", icon: "icon-[lucide--sparkles]" },
];

const PROMPT_TRY_ROWS: readonly { key: string; icon: string; starterKey?: string }[] = [
	{ key: "node.empty.try.prompt.write", icon: "icon-[lucide--pen-line]" },
	{ key: "node.empty.try.prompt.video", icon: "icon-[lucide--film]", starterKey: "node.empty.starter.video" },
	{ key: "node.empty.try.prompt.reverse", icon: "icon-[lucide--image]", starterKey: "node.empty.starter.reverse" },
	{ key: "node.empty.try.prompt.music", icon: "icon-[lucide--music]", starterKey: "node.empty.starter.music" },
];

const AUDIO_MODE_ROWS: readonly ModeRow[] = [
	{ modeId: "text-to-speech", labelKey: "node.audio.mode.tts", icon: "icon-[lucide--mic]" },
	{ modeId: "text-to-music", labelKey: "node.audio.mode.music", icon: "icon-[lucide--music]" },
	{ modeId: "text-to-sfx", labelKey: "node.audio.mode.sfx", icon: "icon-[lucide--audio-lines]" },
];

const VIDEO_MODE_ROWS: readonly ModeRow[] = [
	{ modeId: "first-last-frame", labelKey: "node.video.mode.firstLast", icon: "icon-[lucide--film]" },
	{ modeId: "image-to-video", labelKey: "node.video.mode.firstFrame", icon: "icon-[lucide--image]" },
	{ modeId: "reference-to-video", labelKey: "node.video.mode.reference", icon: "icon-[lucide--sparkles]" },
];

export const MODE_LABEL_KEYS: Record<string, string> = {
	"text-to-speech": "node.audio.mode.tts",
	"text-to-music": "node.audio.mode.music",
	"text-to-sfx": "node.audio.mode.sfx",
	"first-last-frame": "node.video.mode.firstLast",
	"image-to-video": "node.video.mode.firstFrame",
	"reference-to-video": "node.video.mode.reference",
	"text-to-video": "node.video.mode.textToVideo",
	"video-to-video": "node.video.mode.videoToVideo",
};

function PromptEmpty({
	onPick,
}: {
	onPick: (row: (typeof PROMPT_TRY_ROWS)[number]) => void;
}) {
	const { t } = useTranslation();
	return (
		<div
			className="otv-media-empty otv-media-empty-rich otv-text-empty-rich otv-node-prompt-empty"
			style={{ minHeight: 244 }}
		>
			<div className="otv-empty-stage-center">
				<span className="otv-empty-stage-glyph" aria-hidden="true">
					<span className="icon-[lucide--align-left] block size-11" />
				</span>
			</div>
			<div className="otv-empty-try-section nodrag">
				<span className="otv-empty-try-kicker">{t("node.empty.try.kicker")}</span>
				<div className="otv-empty-try-list">
					{PROMPT_TRY_ROWS.map((row) => (
						<button
							key={row.key}
							type="button"
							className="otv-empty-try-row"
							onClick={(event) => {
								event.stopPropagation();
								onPick(row);
							}}
						>
							<span className={`${row.icon} block size-3.5 shrink-0`} aria-hidden="true" />
							<span className="otv-empty-try-label">{t(row.key)}</span>
							<span className="otv-empty-try-arrow icon-[lucide--chevron-right] block size-3" aria-hidden="true" />
						</button>
					))}
				</div>
			</div>
		</div>
	);
}

function ModeEmpty({
	rows,
	activeModeId,
	glyph,
	onApplyMode,
	className,
	spawnLabelKey,
	spawnIcon,
	onSpawn,
	promptText,
	minHeight,
}: {
	rows: readonly ModeRow[];
	activeModeId: string | undefined;
	glyph: string;
	onApplyMode?: (modeId: string) => void;
	className?: string;
	spawnLabelKey?: string;
	spawnIcon?: string;
	onSpawn?: () => void;
	promptText?: string;
	minHeight?: number;
}) {
	const { t } = useTranslation();
	return (
		<div
			className={`otv-media-empty otv-media-empty-rich${className ? ` ${className}` : ""}`}
			style={minHeight ? { minHeight } : undefined}
		>
			<div className="otv-empty-stage-center">
				<span className="otv-empty-stage-glyph" aria-hidden="true">
					<span className={`${glyph} block`} style={{ width: "clamp(28px, 18cqmin, 50px)", height: "clamp(28px, 18cqmin, 50px)" }} />
				</span>
				{promptText ? (
					<div className="otv-media-empty-prompt" data-has-prompt="true">
						{promptText}
					</div>
				) : null}
			</div>
			<div className="otv-empty-try-section nodrag">
				<span className="otv-empty-try-kicker">{t("node.empty.try.kicker")}</span>
				<div className="otv-empty-try-list">
					{rows.map((row) => (
						<button
							key={row.modeId}
							type="button"
							className="otv-empty-try-row"
							data-active={activeModeId === row.modeId ? "true" : "false"}
							onClick={(event) => {
								event.stopPropagation();
								onApplyMode?.(row.modeId);
							}}
						>
							<span className={`${row.icon} block size-3.5 shrink-0`} aria-hidden="true" />
							<span className="otv-empty-try-label">{t(row.labelKey)}</span>
							<span className="otv-empty-try-arrow icon-[lucide--chevron-right] block size-3" aria-hidden="true" />
						</button>
					))}
					{onSpawn ? (
						<button
							type="button"
							className="otv-empty-try-row"
							onClick={(event) => {
								event.stopPropagation();
								onSpawn();
							}}
						>
							<span className={`${spawnIcon ?? "icon-[lucide--film]"} block size-3.5 shrink-0`} aria-hidden="true" />
							<span className="otv-empty-try-label">{t(spawnLabelKey ?? "node.audio.mode.toVideo")}</span>
							<span className="otv-empty-try-arrow icon-[lucide--chevron-right] block size-3" aria-hidden="true" />
						</button>
					) : null}
				</div>
			</div>
		</div>
	);
}

function retryImageUrl(url: string, retry: number): string {
	if (!retry || url.startsWith("data:") || url.startsWith("blob:")) return url;
	return `${url}${url.includes("?") ? "&" : "?"}retry=${retry}`;
}

export const ContentNodeSurface = memo(function ContentNodeSurface({
	kind,
	status,
	data,
	descriptionKey,
	assetUrl,
	assetKind,
	assets = [],
	referenceAssets = [],
	job,
	imageEditActive = false,
	imageEditRegions = [],
	onApplyImageEdit,
	onCloseImageEdit,
	onOpenMediaPreview,
	onApplyPromptSuggestion,
	onApplyMode,
	onAssetNaturalSize,
	onSpawnAudioToVideo,
	imageUpscaleAvailable = false,
}: ContentNodeSurfaceProps) {
	const { t } = useTranslation();
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const [retryCount, setRetryCount] = useState(0);
	const [mediaStageRef, mediaNear] = useNearViewport<HTMLDivElement>();
	const promptText = kind === "prompt" ? contentPromptOriginalTextFromData(data) : "";
	const optimizationText = kind === "prompt" ? (data.promptOptimization?.text.trim() ?? "") : "";
	// Mirrors upstream TextNode: only treat the optimized copy as a separate output note when it differs.
	const showOptimizationNote = Boolean(
		optimizationText && optimizationText !== promptText.trim() && !promptText.includes(optimizationText),
	);
	const [promptDraft, setPromptDraft] = useState(promptText);
	const [promptEditing, setPromptEditing] = useState(false);
	useEffect(() => {
		setFailedSrc(null);
		setRetryCount(0);
	}, [assetUrl]);
	useEffect(() => {
		setPromptDraft(promptText);
	}, [promptText]);
	const isMedia = kind === "image-generator" || kind === "video-generator" || kind === "audio-generator";
	const isBusy = status === "running" || status === "queued";
	const emptyText = kind === "prompt" ? t("node.prompt.doubleClickToEdit") : t(descriptionKey);
	const generationOverlay = isBusy ? (
		<div
			className="otv-node-generation-overlay pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center backdrop-blur-[2px]"
			style={{ gap: "clamp(8px, 2.5cqmin, 14px)" }}
			aria-label={t("action.generating")}
		>
			<div className="absolute inset-0 animate-[content-creation-shimmer_1.5s_linear_infinite] bg-[linear-gradient(110deg,transparent_25%,color-mix(in_srgb,var(--primary)_12%,transparent)_45%,transparent_65%)] bg-[length:220%_100%]" />
			<Spin size="md" className="relative text-primary" label={t("action.generating")} />
			<span
				className="relative rounded-md border border-border/60 bg-popover/90 px-2 py-1 font-medium text-popover-foreground shadow-sm"
				style={captionTextStyle}
			>
				{t("job.progress", { progress: Math.round((job?.progress ?? 0) * 100) })}
			</span>
		</div>
	) : null;

	if (kind === "asset") return <ContentAssetNodeSurface assets={assets} />;
	if (kind === "prompt") {
		const showEmpty = !promptText && !promptEditing;
		if (showEmpty) {
			return (
				<PromptEmpty
					onPick={(row) => {
						const starter = row.starterKey ? t(row.starterKey) : "";
						setPromptDraft(starter);
						setPromptEditing(true);
						if (starter) onApplyPromptSuggestion?.(starter);
					}}
				/>
			);
		}
		return (
			<div
				className="flex h-full w-full flex-col justify-between [container-type:size]"
				style={{ gap: "var(--od-space-14)" }}
			>
				{showOptimizationNote ? (
					<div className="otv-node-output-note nodrag nowheel" data-testid="prompt-optimization-note">
						<span className="icon-[lucide--sparkles] mr-1 inline-block size-3 align-middle" aria-hidden="true" />
						{t("node.prompt.optimized")}
						{data.promptOptimization?.text}
					</div>
				) : null}
				<textarea
					className="otv-node-clean-textarea nodrag nowheel min-h-0 flex-1"
					rows={5}
					value={promptDraft}
					autoFocus={promptEditing}
					placeholder={t("node.prompt.empty")}
					onClick={(event) => event.stopPropagation()}
					onChange={(event) => setPromptDraft(event.target.value)}
					onBlur={() => {
						if (promptDraft !== promptText) onApplyPromptSuggestion?.(promptDraft);
						if (!promptDraft.trim() && !promptText) setPromptEditing(false);
					}}
				/>
				{referenceAssets.length > 0 ? (
					<div
						className="otv-node-inputs-strip min-w-0"
						style={{ borderTop: "1px solid var(--otv-border-subtle)", paddingTop: "var(--od-space-8)" }}
					>
						{referenceAssets.slice(0, 2).map((asset) => (
							<span key={asset.id} className="otv-node-input-chip">
								<ContentAssetKindIcon kind={asset.kind} className="size-3 shrink-0" />
								<span>{asset.name}</span>
							</span>
						))}
						<span style={{ fontSize: "var(--od-text-xs)", color: "var(--otv-description)" }}>
							{t("node.prompt.references", { count: referenceAssets.length })}
						</span>
					</div>
				) : null}
			</div>
		);
	}

	if (isMedia) {
		const emptyKind: EmptyKind =
			kind === "image-generator" ? "image" : kind === "video-generator" ? "video" : "audio";
		const resolvedRetryUrl = assetUrl ? retryImageUrl(assetUrl, retryCount) : undefined;
		const imageFailed = Boolean(resolvedRetryUrl && failedSrc === resolvedRetryUrl);
		const canPreview = Boolean(assetUrl && (assetKind === "image" || assetKind === "video"));
		if (kind === "audio-generator" && !assetUrl) {
			return (
				<>
					<ModeEmpty
						rows={AUDIO_MODE_ROWS}
						activeModeId={data.modeId}
						glyph={EMPTY_GLYPHS.audio}
						onApplyMode={onApplyMode}
						className="otv-audio-empty otv-audio-empty-rich"
						spawnLabelKey="node.audio.mode.toVideo"
						spawnIcon="icon-[lucide--film]"
						onSpawn={onSpawnAudioToVideo}
						promptText={data.prompt?.trim() || undefined}
						minHeight={244}
					/>
					{generationOverlay}
				</>
			);
		}
		return (
			<div
				ref={mediaStageRef}
				className={`otv-media-stage relative h-full w-full [container-type:size]${kind === "video-generator" ? " otv-video-stage" : ""}`}
				onDoubleClick={(event) => {
					if (!canPreview || !onOpenMediaPreview) return;
					event.stopPropagation();
					onOpenMediaPreview();
				}}
			>
				{assetUrl && assetKind === "audio" ? (
					<div className="grid h-full w-full place-items-center">
						<ContentAudioPlayer
							src={assetUrl}
							title={t("node.generatedPreview")}
							durationHint={assets.find((asset) => asset.id === data.assetId)?.duration}
						/>
					</div>
				) : assetUrl && assetKind === "video" ? (
					mediaNear ? <ContentVideoPreview src={assetUrl} onNaturalSize={onAssetNaturalSize} /> : null
				) : assetUrl ? (
					mediaNear ? (
					imageEditActive && onApplyImageEdit && onCloseImageEdit ? (
						<ImageEditWorkspace
							imageUrl={assetUrl}
							regions={imageEditRegions}
							onApply={onApplyImageEdit}
							onClose={onCloseImageEdit}
						/>
					) : (
						<div className="otv-original-preview relative h-full w-full">
							<img
								key={`${assetUrl}:${retryCount}`}
								className="block h-full w-full border-0 bg-background object-contain"
								src={resolvedRetryUrl}
								alt={t("node.generatedPreview")}
								loading="lazy"
								decoding="async"
								draggable={false}
								onLoad={(event) => {
									const { naturalWidth, naturalHeight } = event.currentTarget;
									if (naturalWidth > 0 && naturalHeight > 0) onAssetNaturalSize?.(naturalWidth, naturalHeight);
								}}
								style={imageFailed ? { visibility: "hidden" } : undefined}
								onError={() => {
									if (resolvedRetryUrl) setFailedSrc(resolvedRetryUrl);
								}}
							/>
							{imageFailed ? (
								<div className="otv-recoverable-media" role="alert">
									<span>{t("node.media.loadFailed")}</span>
									<button
										type="button"
										className="otv-recoverable-media-btn nodrag"
										onClick={(event) => {
											event.stopPropagation();
											setFailedSrc(null);
											setRetryCount((count) => count + 1);
										}}
									>
										{t("node.media.retry")}
									</button>
								</div>
							) : null}
						</div>
					)
					) : null
				) : kind === "image-generator" ? (
					<ModeEmpty
						rows={IMAGE_MODE_ROWS.filter((row) => row.modeId !== "upscale" || imageUpscaleAvailable)}
						activeModeId={data.modeId}
						glyph={EMPTY_GLYPHS[emptyKind]}
						onApplyMode={onApplyMode}
					/>
				) : (
					<ModeEmpty
						rows={VIDEO_MODE_ROWS}
						activeModeId={data.modeId}
						glyph={EMPTY_GLYPHS[emptyKind]}
						onApplyMode={onApplyMode}
					/>
				)}
				{generationOverlay}
			</div>
		);
	}

	return (
		<div className="flex h-full w-full flex-col [container-type:size]">
			<p className="m-0 line-clamp-6 whitespace-pre-wrap text-foreground/85" style={surfaceTextStyle}>
				{data.prompt?.trim() || emptyText}
			</p>
		</div>
	);
});
