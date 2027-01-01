import { NodeResizer, NodeToolbar, Position, useStore, type Node, type NodeProps } from "@xyflow/react";
import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import { type DragEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getContentNodeDefinition } from "./definitions";
import { contentFlowNodeDataEqual } from "./content-node-data-equal";
import type {
	AssetKind,
	CanvasPosition,
	ContentAsset,
	ContentNodeData,
	ContentNodeInputBinding,
	ContentNodeKind,
	ContentNodeStatus,
	ContentStage3DNodeData,
	GenerationJob,
} from "../project/types";
import type {
	ContentModelDescriptor,
	ImportedContentAsset,
	ImportedContentReference,
} from "../generation/types";
import {
	findImageEditModel,
	type ContentImageEditRegion,
	type ContentImageEditRequest,
} from "../image-edit/image-edit-document";
import { useContentCanvasSelectionCount } from "../canvas/ContentCanvasSelectionContext";
import {
	useContentCanvasConnectOrigin,
	useContentCanvasConnecting,
	useContentCanvasPendingConnects,
} from "../canvas/ContentCanvasConnectingContext";
import { ContentNodeHeader } from "./ContentNodeHeader";
import { useNearViewport } from "./use-near-viewport";
import {
	ContentNodeHandle,
	getContentNodePortChannel,
	type ContentNodePortCompat,
} from "./ContentNodeHandle";
import { areContentNodeKindsConnectable } from "./connections";
import { ContentNodeSurface, GENERATION_ERROR_KEYS, MODE_LABEL_KEYS } from "./ContentNodeSurface";
import { resolveScriptSourceText } from "./script-generation";
import { MediaLightbox } from "../canvas/MediaLightbox";
import type { ConnectedContentAsset } from "./material-assets";
import type { ContentAssetReferenceCandidate } from "./reference-candidates";
import type { ContentKeyframeReference, ContentKeyframeSlotId } from "./keyframe-sources";
import { resolveContentPrompt, type ConnectedPromptSource } from "./prompt-sources";
import { isContentNodeEmpty } from "./geometry";
import { collectDroppedMediaFiles, dataTransferHasFiles, importDroppedMediaFiles } from "./dropped-media";
import { getContentNodeFileDropBehavior } from "./drop-behaviors";
import type { ContentStoryEntity } from "../agent/entity-extraction";

export interface ContentFlowNodeData extends Record<string, unknown> {
	kind: ContentNodeKind;
	name: string;
	/** Ordinal recovered from legacy auto names like "image-generator 1". */
	nameOrdinal?: number;
	nodeData: ContentNodeData;
	assets: readonly ContentAsset[];
	connectedAssets: readonly ConnectedContentAsset[];
	connectedPrompts: readonly ConnectedPromptSource[];
	mentionAssets: readonly ContentAssetReferenceCandidate[];
	keyframeReferences: readonly ContentKeyframeReference[];
	assetUrl?: string;
	assetKind?: AssetKind;
	status: ContentNodeStatus;
	job?: GenerationJob;
	locked: boolean;
	models: readonly ContentModelDescriptor[];
	referenceAssets: readonly { binding: ContentNodeInputBinding; asset: ContentAsset }[];
	/** Project story entities surfaced on the director card (from `project.entities`). */
	entities?: readonly ContentStoryEntity[];
	branchLabel?: string;
	onSelectNode?: () => void;
	onDelete: () => void;
	onDuplicate: () => void;
	onBranchNode?: () => void;
	onPortClick?: (side: "left" | "right", point: { x: number; y: number }) => void;
	onToggleLock: () => void;
	onRename: (name: string) => Promise<void>;
	onUpdate: (data: ContentNodeData) => Promise<void>;
	onResize: (position: CanvasPosition, width: number, height: number) => void;
	onAssetNaturalSize?: (width: number, height: number) => void;
	manualSize?: boolean;
	onAutoResizeHeight?: (height: number) => void;
	onRunNode: () => Promise<void>;
	onCancelJob?: (jobId: string) => void | Promise<void>;
	onCancelNodeAction?: () => void;
	onRunImageEdit: (edit: ContentImageEditRequest) => Promise<void>;
	onImportAssets: (files: readonly ImportedContentAsset[]) => Promise<void>;
	onImportReferences: (files: readonly ImportedContentReference[], slotId?: string) => Promise<void>;
	onSetKeyframeSource: (
		slotId: ContentKeyframeSlotId,
		assetId: string,
		sourceNodeId?: string,
	) => Promise<void>;
	onClearKeyframeSource: (slotId: ContentKeyframeSlotId) => Promise<void>;
	onAddToTimeline?: () => Promise<void>;
	onOpenNodeWorkbench?: (
		target: "editor" | "director3d" | "remake",
		options?: { initialTab?: "scene" | "actors" | "cameras" | "props" | "light" | "snapshots" },
	) => void;
	onDirectorAction?: (
		action: "breakdown" | "characters",
		prompt: string,
		options: { aspectRatio?: string; quality?: string; autoBuild?: boolean; modelKey?: string },
	) => Promise<void>;
	onScriptAction?: (
		action: "generate" | "characters",
		prompt: string,
		options?: { modelKey?: string },
	) => Promise<void>;
	onSpawnAudioToVideo?: () => Promise<void>;
	stage3d?: ContentStage3DNodeData;
	generationTakes?: readonly { assetId: string; createdAt: string }[];
	onRequestPromptFocus?: () => void;
	onStage3DAction?: (action: "syncCameras" | "modelingCode") => void;
	onStage3DAIBuild?: (prompt: string) => Promise<void> | void;
	editorSummary?: {
		visualCount: number;
		audioCount: number;
		clipCount: number;
		subtitleCount: number;
		aspectRatio: string;
		resolution: string;
	};
	onEditorAction?: (action: "open" | "quickCompose" | "mixCut" | "subtitleMode" | "batchDrama") => void;
}

export type ContentFlowNode = Node<ContentFlowNodeData, "contentNode">;

function areContentNodeCardPropsEqual(
	previous: NodeProps<ContentFlowNode>,
	next: NodeProps<ContentFlowNode>,
) {
	return (
		contentFlowNodeDataEqual(previous.data, next.data) &&
		previous.selected === next.selected &&
		previous.dragging === next.dragging
	);
}

const DEFERRED_SELECTION_SELECTOR =
	"button, a[href], [role='button'], [role='menuitem'], [role='checkbox'], [role='switch'], [role='tab'], summary";

const STAGE3D_PRESET_NAME_KEYS: Record<string, string> = {
	"neon-street": "studio.d3d.preset.neonStreet",
	"ancient-pavilion": "studio.d3d.preset.pavilion",
	"interior-dialogue": "studio.d3d.preset.interior",
};

export function Stage3DCardBody({
	data,
	onOpen,
}: {
	data: ContentFlowNodeData;
	onOpen: () => void;
}) {
	const { t } = useTranslation();
	const stage = data.stage3d;
	const actorCount = stage?.actors?.length ?? 0;
	const cameraCount = stage?.cameras?.length ?? 0;
	const propCount = stage?.props?.length ?? 0;
	const hasModel = Object.keys(stage?.modelAssets ?? {}).length > 0;
	const connectedPrompts = data.connectedPrompts ?? [];
	const referenceAssets = data.referenceAssets ?? [];
	const hasInputs = connectedPrompts.length > 0 || referenceAssets.length > 0;
	const presetNameKey = stage?.presetId ? STAGE3D_PRESET_NAME_KEYS[stage.presetId] : undefined;
	const presetName = t(presetNameKey ?? "node.kind.stage3d");
	return (
		// The wrapper sits outside the node frame and has no own styles; here the
		// surface plays that role, so `display: contents` keeps its children as flex items.
		<div className="cc-stage3d-wrap" style={{ display: "contents" }}>
			{hasInputs ? (
				<div className="cc-node-inputs-strip nodrag nopan nowheel">
					{connectedPrompts.length > 0 ? (
						<span className="cc-node-input-chip" title={connectedPrompts[0]?.prompt ?? ""}>
							<span className="icon-[lucide--file-text] block size-3" aria-hidden="true" />
							<span>{t("node.stage3d.sceneBrief")}</span>
						</span>
					) : null}
					{referenceAssets.slice(0, 4).map(({ asset }) => (
						<span key={asset.id} className="cc-node-input-chip" title={asset.name}>
							{asset.previewUrl ? (
								<img src={asset.previewUrl} alt={asset.name} className="cc-node-input-thumb" />
							) : (
								<span className="icon-[lucide--image] block size-3" aria-hidden="true" />
							)}
							<span>{asset.name}</span>
						</span>
					))}
				</div>
			) : null}
			<div
				className="cc-stage3d-card-stage"
				onDoubleClick={(event) => {
					event.stopPropagation();
					onOpen();
				}}
				title={t("studio.d3d.openHint")}
			>
				{stage?.snapshotUrl ? (
					<img src={stage.snapshotUrl} alt={data.name} className="cc-stage3d-card-thumb" draggable={false} />
				) : (
					<div className="cc-stage3d-iso-placeholder">
						<svg viewBox="0 0 120 84" className="cc-stage3d-iso-svg" aria-hidden="true">
							<polygon points="60,12 104,32 60,52 16,32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
							<polygon points="16,32 60,52 60,74 16,54" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.6" strokeLinejoin="round" />
							<polygon points="104,32 60,52 60,74 104,54" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.4" strokeLinejoin="round" />
							<circle cx="48" cy="30" r="4.5" fill="currentColor" />
							<circle cx="72" cy="33" r="4.5" fill="currentColor" opacity="0.7" />
							<path d="M84,22 L96,17 L96,27 Z" fill="currentColor" opacity="0.85" />
						</svg>
						<span className="cc-stage3d-iso-caption">{t("studio.d3d.stageCaption")}</span>
					</div>
				)}
				<div className="cc-stage3d-hud-badge">
					<span className="icon-[lucide--box] block size-[11px]" aria-hidden="true" />
					<span>{presetName}</span>
				</div>
				<div className="cc-stage3d-preset-badge">
					<span className="icon-[lucide--sun] block size-[11px]" aria-hidden="true" />
					<span>{stage?.lightMood ? t(`studio.d3d.mood.${stage.lightMood}`) : t("studio.d3d.mood.neon")}</span>
				</div>
			</div>
			<div className="cc-stage3d-stats-row nodrag nopan nowheel">
				<span>{t("studio.d3d.stats", { actors: actorCount, cameras: cameraCount, props: propCount })}</span>
				<span className={hasModel ? "cc-badge cc-badge-accent" : "cc-badge"}>
					<span className="icon-[lucide--sparkles] block size-[10px]" aria-hidden="true" />
					<span>{hasModel ? t("studio.d3d.glbReady") : presetName}</span>
				</span>
			</div>
			<div className="cc-stage3d-primary-row nodrag nopan nowheel">
				<Button
					type="button"
					variant="primary"
					size="sm"
					className="cc-stage3d-open-btn nodrag"
					data-testid="open-director-3d-btn"
					onClick={onOpen}
				>
					<span className="icon-[lucide--armchair] block size-[13px]" aria-hidden="true" />
					<span>{t("studio.d3d.openEditor")}</span>
				</Button>
			</div>
			<div className="cc-stage3d-secondary-row nodrag nopan nowheel">
				<Button
					type="button"
					variant="secondary"
					size="xs"
					className="cc-stage3d-mini-btn nodrag"
					onClick={() => data.onStage3DAction?.("syncCameras")}
				>
					<span className="icon-[lucide--git-fork] block size-3" aria-hidden="true" />
					<span>{t("studio.d3d.syncCameras")}</span>
				</Button>
				<Button
					type="button"
					variant="secondary"
					size="xs"
					className="cc-stage3d-mini-btn nodrag"
					onClick={() => data.onStage3DAction?.("modelingCode")}
				>
					<span className="icon-[lucide--code] block size-3" aria-hidden="true" />
					<span>{t("studio.d3d.modelCode")}</span>
				</Button>
			</div>
		</div>
	);
}

function EditorCardBody({
	data,
	onAssetNaturalSize,
}: {
	data: ContentFlowNodeData;
	onAssetNaturalSize?: (width: number, height: number) => void;
}) {
	const { t } = useTranslation();
	const [previewFailed, setPreviewFailed] = useState(false);
	const [previewRetry, setPreviewRetry] = useState(0);
	const [previewPlaying, setPreviewPlaying] = useState(false);
	const videoRef = useRef<HTMLVideoElement>(null);
	const [previewStageRef, previewNear] = useNearViewport<HTMLDivElement>();
	useEffect(() => {
		setPreviewFailed(false);
		setPreviewRetry(0);
		setPreviewPlaying(false);
	}, [data.assetUrl]);
	const togglePreviewPlayback = () => {
		const video = videoRef.current;
		if (!video) return;
		if (video.paused) {
			void video.play().catch(() => setPreviewPlaying(false));
			return;
		}
		video.pause();
	};
	const previewSrc = data.assetUrl
		? previewRetry > 0 && !data.assetUrl.startsWith("data:") && !data.assetUrl.startsWith("blob:")
			? `${data.assetUrl}${data.assetUrl.includes("?") ? "&" : "?"}retry=${previewRetry}`
			: data.assetUrl
		: undefined;
	const summary = data.editorSummary ?? {
		visualCount: 0,
		audioCount: 0,
		clipCount: 0,
		subtitleCount: 0,
		aspectRatio: "16:9",
		resolution: "720P",
	};
	const openEditor = () => data.onEditorAction?.("open");
	const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
	const isBusy = data.status === "running" || data.status === "queued";
	const hasRenderableClips = summary.clipCount > 0 || summary.visualCount > 0;
	const isEmptyTotals = summary.visualCount === 0 && summary.audioCount === 0 && summary.clipCount === 0;
	const trackSummary = isEmptyTotals
		? t("studio.editor.emptyHint")
		: t("studio.editor.cardStats", {
				visuals: summary.visualCount,
				audio: summary.audioCount,
				subtitles: summary.subtitleCount,
			});
	return (
		<div
			ref={previewStageRef}
			className="cc-media-stage cc-video-stage h-full w-full"
			onDoubleClick={(event) => {
				event.stopPropagation();
				openEditor();
			}}
		>
			{previewSrc && !previewFailed && previewNear ? (
				data.assetKind === "image" ? (
					<img
						key={previewSrc}
						className="cc-editor-preview-media"
						src={previewSrc}
						alt={data.name}
						draggable={false}
						onLoad={(event) => {
							const { naturalWidth, naturalHeight } = event.currentTarget;
							if (naturalWidth > 0 && naturalHeight > 0) onAssetNaturalSize?.(naturalWidth, naturalHeight);
						}}
						onError={() => setPreviewFailed(true)}
					/>
				) : (
					<video
						ref={videoRef}
						key={previewSrc}
						className="cc-editor-preview-media"
						src={previewSrc}
						playsInline
						preload="metadata"
						draggable={false}
						onLoadedMetadata={(event) => {
							const video = event.currentTarget;
							if (video.videoWidth > 0 && video.videoHeight > 0) {
								onAssetNaturalSize?.(video.videoWidth, video.videoHeight);
							}
						}}
						onClick={(event) => {
							event.stopPropagation();
							togglePreviewPlayback();
						}}
						onPlay={() => setPreviewPlaying(true)}
						onPause={() => setPreviewPlaying(false)}
						onEnded={() => setPreviewPlaying(false)}
						onError={() => setPreviewFailed(true)}
					/>
				)
			) : null}
			{previewSrc && previewFailed ? (
				<div className="cc-recoverable-media" role="alert" data-testid="editor-preview-error">
					<span className="icon-[lucide--alert-triangle] block size-5" aria-hidden="true" />
					<span>{t("node.media.loadFailed")}</span>
					<button
						type="button"
						className="cc-recoverable-media-btn nodrag"
						data-testid="editor-preview-retry"
						onClick={(event) => {
							event.stopPropagation();
							setPreviewFailed(false);
							setPreviewRetry((count) => count + 1);
						}}
					>
						{t("node.media.retry")}
					</button>
				</div>
			) : null}
			{!previewSrc ? (
				<div className="cc-editor-empty">
					<div className="cc-editor-empty-head">
						<div className="cc-editor-empty-icon">
							<span className="icon-[lucide--clapperboard] block size-5" aria-hidden="true" />
						</div>
						<div className="cc-editor-empty-summary">
							<div>
								{t("studio.editor.nodeName")} · {summary.aspectRatio} · {summary.resolution}
							</div>
							<div>{trackSummary}</div>
						</div>
					</div>
					<div className="cc-editor-templates nodrag">
						<Button
							type="button"
							variant="secondary"
							size="xs"
							className="cc-editor-tpl-pill nodrag"
							onClick={(event) => {
								stop(event);
								data.onEditorAction?.("mixCut");
							}}
						>
							<span className="icon-[lucide--film] block size-[11px]" aria-hidden="true" />
							{t("studio.editor.action.mixCut")}
						</Button>
						<Button
							type="button"
							variant="secondary"
							size="xs"
							className="cc-editor-tpl-pill nodrag"
							onClick={(event) => {
								stop(event);
								data.onEditorAction?.("subtitleMode");
							}}
						>
							<span className="icon-[lucide--captions] block size-[11px]" aria-hidden="true" />
							{t("studio.editor.action.subtitleMode")}
						</Button>
						<Button
							type="button"
							variant="secondary"
							size="xs"
							className="cc-editor-tpl-pill nodrag"
							onClick={(event) => {
								stop(event);
								data.onEditorAction?.("batchDrama");
							}}
						>
							<span className="icon-[lucide--sparkles] block size-[11px]" aria-hidden="true" />
							{t("studio.editor.action.batchDrama")}
						</Button>
					</div>
					<div className="cc-editor-card-actions nodrag">
						<Button
							type="button"
							variant="primary"
							size="sm"
							className="nodrag"
							data-testid="open-video-editor-btn"
							onClick={(event) => {
								stop(event);
								openEditor();
							}}
						>
							<span className="icon-[lucide--monitor-play] block size-3.5" aria-hidden="true" />
							<span>{t("studio.editor.action.open")}</span>
						</Button>
						{hasRenderableClips ? (
							<Button
								type="button"
								variant="secondary"
								size="sm"
								className="nodrag"
								disabled={isBusy}
								onClick={(event) => {
									stop(event);
									data.onEditorAction?.("quickCompose");
								}}
							>
								{isBusy ? (
									<span className="icon-[lucide--loader-circle] block size-3 animate-spin" aria-hidden="true" />
								) : null}
								<span>{t("studio.editor.action.quickCompose")}</span>
							</Button>
						) : null}
					</div>
				</div>
			) : null}
			{previewSrc ? (
				<div
					className="cc-video-hud nodrag"
					onClick={(event) => event.stopPropagation()}
					onDoubleClick={(event) => event.stopPropagation()}
				>
					{data.assetKind !== "image" ? (
						<button
							type="button"
							className="cc-video-hud-btn"
							title={t(previewPlaying ? "action.pause" : "action.play")}
							aria-label={t(previewPlaying ? "action.pause" : "action.play")}
							onClick={togglePreviewPlayback}
						>
							<span className={previewPlaying ? "icon-[lucide--pause] block size-3.5" : "icon-[lucide--play] block size-3.5"} aria-hidden="true" />
						</button>
					) : null}
					<span className="cc-video-hud-time cc-editor-hud-label">{t("studio.editor.hudReady")}</span>
					<div className="cc-editor-hud-group">
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							className="cc-video-hud-btn nodrag"
							disabled={isBusy || !hasRenderableClips}
							title={
								hasRenderableClips
									? t("studio.editor.rerenderHint")
									: t("studio.editor.noClipsHint")
							}
							aria-label={t("studio.editor.rerender")}
							onClick={() => data.onEditorAction?.("quickCompose")}
						>
							<span
								className={`${isBusy ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--refresh-cw]"} block size-3`}
								aria-hidden="true"
							/>
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="xs"
							className="cc-editor-hud-action nodrag"
							data-testid="open-video-editor-btn"
							onClick={openEditor}
						>
							<span className="icon-[lucide--monitor-play] block size-3" aria-hidden="true" />
							<span>{t("studio.editor.action.open")}</span>
						</Button>
					</div>
				</div>
			) : null}
		</div>
	);
}

function DirectorCardBody({ data }: { data: ContentFlowNodeData }) {
	const { t } = useTranslation();
	const prompt = data.nodeData.prompt ?? "";
	const autoBuild = data.nodeData.autoCreateWorkflow !== false;
	const connectedPrompts = data.connectedPrompts ?? [];
	const referenceAssets = data.referenceAssets ?? [];
	const entities = data.entities ?? [];
	const hasInputs = connectedPrompts.length > 0 || referenceAssets.length > 0;
	const isBusy = data.status === "running" || data.status === "queued";
	const [extracting, setExtracting] = useState(false);
	const [breakingDown, setBreakingDown] = useState(false);
	const connectedText = connectedPrompts.map((source) => source.prompt).filter(Boolean).join("\n\n");
	const effectivePrompt = prompt.trim() || data.nodeData.outputText?.trim() || connectedText;
	// Keep the extracted text order: prompt -> outputText -> input text.
	const canExtract = Boolean(effectivePrompt);
	const runBreakdown = async () => {
		if (breakingDown) return;
		setBreakingDown(true);
		try {
			await data.onDirectorAction?.("breakdown", effectivePrompt, {
				autoBuild,
				...(data.nodeData.modelKey ? { modelKey: data.nodeData.modelKey } : {}),
			});
		} catch {
			// The panel reports the failure; keep the card's local spinner from rejecting.
		} finally {
			setBreakingDown(false);
		}
	};
	const runExtract = async () => {
		if (!canExtract || extracting) return;
		setExtracting(true);
		try {
			await data.onDirectorAction?.("characters", effectivePrompt, {});
		} catch {
			// The panel reports the failure; keep the card's local spinner from rejecting.
		} finally {
			setExtracting(false);
		}
	};
	return (
		<>
			<textarea
				className="cc-node-clean-textarea nodrag nowheel"
				rows={3}
				value={prompt}
				onChange={(event) =>
					void data.onUpdate({
						...data.nodeData,
						prompt: event.target.value,
						outputText: undefined,
						promptOptimization: undefined,
					})
				}
				placeholder={t("node.director.placeholder")}
			/>
			<label
				className="nodrag"
				style={{ display: "inline-flex", alignItems: "center", gap: "var(--od-space-6)", fontSize: "var(--od-text-xs)", cursor: "pointer" }}
			>
				<input
					type="checkbox"
					checked={autoBuild}
					onChange={(event) => void data.onUpdate({ ...data.nodeData, autoCreateWorkflow: event.target.checked })}
				/>
					<span className="cc-muted">{t("node.director.autoWorkflow")}</span>
			</label>
			{hasInputs ? (
				<div className="cc-node-inputs-strip nodrag nopan nowheel">
					{connectedPrompts.length > 0 ? (
						<span className="cc-node-input-chip" title={connectedPrompts.map((source) => source.prompt).filter(Boolean).join("\n\n")}>
							<span className="icon-[lucide--file-text] block size-3" aria-hidden="true" />
							<span>{t("node.director.textBrief")}</span>
						</span>
					) : null}
					{referenceAssets.map(({ asset }) => (
						<span key={asset.id} className="cc-node-input-chip" title={asset.name}>
							{asset.previewUrl ? (
								<img src={asset.previewUrl} alt={asset.name} className="cc-node-input-thumb" />
							) : (
								<span className="icon-[lucide--image] block size-3" aria-hidden="true" />
							)}
							<span>{asset.name}</span>
						</span>
					))}
				</div>
			) : null}
			{entities.length > 0 ? (
				<div style={{ display: "flex", alignItems: "center", gap: "var(--od-space-4)", flexWrap: "wrap" }}>
					{entities.slice(0, 6).map((entity) => (
						<span key={entity.id} className="cc-node-entity-tag" title={entity.description}>
							{entity.name}
						</span>
					))}
				</div>
			) : null}
			<div className="cc-node-footer-actions nodrag nopan nowheel">
				<Button
					type="button"
					variant="primary"
					size="sm"
					className="nodrag"
					style={{ flex: "1 1 0", height: 32, fontSize: "var(--od-text-sm)" }}
					disabled={breakingDown || isBusy}
					onClick={() => void runBreakdown()}
				>
					{isBusy || breakingDown ? (
						<span className="icon-[lucide--loader-circle] block size-3 animate-spin" aria-hidden="true" />
					) : null}
					<span>{t("node.director.buildWorkflow")}</span>
				</Button>
				<Button
					type="button"
					variant="secondary"
					size="sm"
					className="nodrag"
					disabled={!canExtract || extracting}
					title={t("node.director.extractHint")}
					style={{ flex: "0 0 auto", height: 32, fontSize: "var(--od-text-sm)" }}
					onClick={() => void runExtract()}
				>
					{extracting ? (
						<span className="icon-[lucide--loader-circle] block size-3 animate-spin" aria-hidden="true" />
					) : null}
					<span>{t("node.director.extractCharacters")}</span>
				</Button>
			</div>
		</>
	);
}

const SCRIPT_STARTER_KEYS = {
	script: "node.script.starter.script",
	character: "node.script.starter.character",
	drama: "node.script.starter.drama",
} as const;

const SCRIPT_TRY_ROWS: readonly {
	key: "script" | "character" | "drama";
	labelKey: string;
	icon: string;
}[] = [
	{ key: "script", labelKey: "node.script.try.script", icon: "icon-[lucide--sparkles]" },
	{ key: "character", labelKey: "node.script.try.character", icon: "icon-[lucide--user]" },
	{ key: "drama", labelKey: "node.script.try.drama", icon: "icon-[lucide--film]" },
];

function ScriptCardBody({ data }: { data: ContentFlowNodeData }) {
	const { t } = useTranslation();
	const shots = data.nodeData.scriptShots ?? [];
	const prompt = data.nodeData.prompt ?? "";
	const promptTrim = prompt.trim();
	const outputTrim = data.nodeData.outputText?.trim() ?? "";
	const sourceText = resolveScriptSourceText(data.nodeData);
	const showEmptyTry = isContentNodeEmpty("script", data.nodeData);
	const [extracting, setExtracting] = useState(false);
	const [generating, setGenerating] = useState(false);
	const entities = data.entities ?? [];
	const isBusy = data.status === "running" || data.status === "queued";
	const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();

	const applyStarter = (starterKey: string) => {
		void data.onUpdate({ ...data.nodeData, prompt: t(starterKey) });
	};

	const addShot = () => {
		const nextIndex = shots.length + 1;
		const shot = {
			id: `shot-${Date.now().toString(36)}-${nextIndex}`,
			index: nextIndex,
			title: t("node.script.shot.defaultTitle", { index: nextIndex }),
			scene: t("node.script.shot.defaultScene"),
			camera: "Medium Close-Up",
			visualPrompt: "",
			dialogue: "",
			durationSec: 5,
		};
		void data.onUpdate({ ...data.nodeData, scriptShots: [...shots, shot] });
	};

	const generateScriptText = async () => {
		if (!promptTrim) {
			applyStarter(SCRIPT_STARTER_KEYS.script);
			return;
		}
		if (!sourceText || generating || isBusy) return;
		if (!data.onScriptAction) {
			data.onRequestPromptFocus?.();
			return;
		}
		setGenerating(true);
		try {
			await data.onScriptAction("generate", promptTrim, {
				...(data.nodeData.modelKey ? { modelKey: data.nodeData.modelKey } : {}),
			});
		} catch {
			// The panel reports the failure; keep the card's local spinner from rejecting.
		} finally {
			setGenerating(false);
		}
	};

	const extractEntities = async () => {
		if (!sourceText || extracting) return;
		setExtracting(true);
		try {
			if (data.onScriptAction) {
				await data.onScriptAction("characters", sourceText, {
					...(data.nodeData.modelKey ? { modelKey: data.nodeData.modelKey } : {}),
				});
			} else {
				await data.onDirectorAction?.("characters", sourceText, {});
			}
		} catch {
			// The panel reports the failure; keep the card's local spinner from rejecting.
		} finally {
			setExtracting(false);
		}
	};

	return (
		<>
			{shots.length > 0 ? (
				<div
					className="nodrag nowheel"
					style={{
						display: "flex",
						flexDirection: "column",
						gap: "var(--od-space-6)",
						maxHeight: 224,
						overflowY: "auto",
					}}
				>
					{shots.map((shot) => (
						<div key={shot.id} className="cc-shot-mini">
							<div
								style={{
									display: "flex",
									alignItems: "center",
									justifyContent: "space-between",
									gap: "var(--od-space-6)",
									minWidth: 0,
								}}
							>
								<span
									style={{
										fontSize: "var(--od-text-xs)",
										fontWeight: 600,
										whiteSpace: "nowrap",
										overflow: "hidden",
										textOverflow: "ellipsis",
									}}
									title={`#${shot.index} ${shot.title}`}
								>
									#{shot.index} {shot.title}
								</span>
								<span style={{ fontSize: "var(--od-text-xs)", flexShrink: 0, color: "var(--cc-text-3)" }}>
									{shot.durationSec}s
								</span>
							</div>
							<span
								style={{
									fontSize: "var(--od-text-xs)",
									color: "var(--cc-text-3)",
									display: "-webkit-box",
									WebkitLineClamp: 2,
									WebkitBoxOrient: "vertical",
									overflow: "hidden",
								}}
							>
								{shot.scene || shot.visualPrompt}
							</span>
							{shot.dialogue ? (
								<span style={{ fontSize: "var(--od-text-xs)", color: "var(--cc-text-3)" }}>
									“{shot.dialogue}”
								</span>
							) : null}
						</div>
					))}
				</div>
			) : showEmptyTry ? (
				<div className="cc-media-empty cc-media-empty-rich cc-script-empty-rich" style={{ minHeight: 236 }}>
					<div className="cc-empty-stage-center">
						<span className="cc-empty-stage-glyph" aria-hidden="true">
							<span className="icon-[lucide--align-left] block size-11" />
						</span>
					</div>
					<div className="cc-empty-try-section nodrag">
						<span className="cc-empty-try-kicker">{t("node.empty.try.kicker")}</span>
						<div className="cc-empty-try-list">
							{SCRIPT_TRY_ROWS.map((row) => (
								<button
									key={row.key}
									type="button"
									className="cc-empty-try-row"
									onClick={(event) => {
										stop(event);
										applyStarter(SCRIPT_STARTER_KEYS[row.key]);
									}}
								>
									<span className={`${row.icon} block size-3.5 shrink-0`} aria-hidden="true" />
									<span className="cc-empty-try-label">{t(row.labelKey)}</span>
									<span className="cc-empty-try-arrow icon-[lucide--chevron-right] block size-3" aria-hidden="true" />
								</button>
							))}
						</div>
						{entities.length > 0 ? (
							<div
								style={{
									display: "flex",
									alignItems: "center",
									gap: "var(--od-space-4)",
									flexWrap: "wrap",
									width: "100%",
									minWidth: 0,
								}}
							>
								{entities.slice(0, 6).map((entity) => (
									<span key={entity.id} className="cc-node-entity-tag" title={entity.description}>
										{entity.name}
									</span>
								))}
							</div>
						) : null}
					</div>
				</div>
			) : (
				<>
					<textarea
						className="cc-node-clean-textarea nodrag nowheel"
						rows={4}
						value={prompt}
						onChange={(event) => void data.onUpdate({ ...data.nodeData, prompt: event.target.value, outputText: undefined })}
						placeholder={t("node.script.placeholder")}
					/>
					{outputTrim && outputTrim !== promptTrim ? (
						<div className="cc-node-output-note nodrag nowheel" data-testid="script-output-note">
							{data.nodeData.outputText}
						</div>
					) : null}
					<div className="cc-empty-try-list nodrag">
						<button
							type="button"
							className="cc-empty-try-row"
							disabled={generating || isBusy}
							onClick={(event) => {
								stop(event);
								void generateScriptText();
							}}
						>
							<span
								className={`${generating ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--sparkles]"} block size-3.5 shrink-0`}
								aria-hidden="true"
							/>
							<span className="cc-empty-try-label">{t("node.script.try.generate")}</span>
							<span className="cc-empty-try-arrow icon-[lucide--chevron-right] block size-3" aria-hidden="true" />
						</button>
						<button
							type="button"
							className="cc-empty-try-row"
							onClick={(event) => {
								stop(event);
								addShot();
							}}
						>
							<span className="icon-[lucide--plus] block size-3.5 shrink-0" aria-hidden="true" />
							<span className="cc-empty-try-label">{t("node.script.try.addShot")}</span>
							<span className="cc-empty-try-arrow icon-[lucide--chevron-right] block size-3" aria-hidden="true" />
						</button>
						<button
							type="button"
							className="cc-empty-try-row"
							disabled={!sourceText || extracting}
							onClick={(event) => {
								stop(event);
								void extractEntities();
							}}
						>
							<span
								className={`${extracting ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--user]"} block size-3.5 shrink-0`}
								aria-hidden="true"
							/>
							<span className="cc-empty-try-label">{t("node.script.try.extract")}</span>
							<span className="cc-empty-try-arrow icon-[lucide--chevron-right] block size-3" aria-hidden="true" />
						</button>
					</div>
				</>
			)}
			{!showEmptyTry && entities.length > 0 ? (
				<div style={{ display: "flex", alignItems: "center", gap: "var(--od-space-4)", flexWrap: "wrap" }}>
					{entities.slice(0, 6).map((entity) => (
						<span key={entity.id} className="cc-node-entity-tag" title={entity.description}>
							{entity.name}
						</span>
					))}
				</div>
			) : null}
			{shots.length > 0 ? (
				<div className="cc-node-footer-actions nodrag">
					<Button type="button" variant="secondary" size="sm" onClick={addShot} style={{ flex: "1 1 0", height: 32, fontSize: "var(--od-text-sm)" }}>
						<span className="icon-[lucide--plus] block size-3" aria-hidden="true" />
						<span>{t("node.script.addShotCount", { count: shots.length })}</span>
					</Button>
					<Button
						type="button"
						variant="secondary"
						size="sm"
						disabled={!sourceText || extracting}
						onClick={() => void extractEntities()}
						style={{ flex: "0 0 auto", height: 32, fontSize: "var(--od-text-sm)" }}
					>
						<span
							className={`${extracting ? "icon-[lucide--loader-circle] animate-spin" : "icon-[lucide--users]"} block size-3`}
							aria-hidden="true"
						/>
						<span>{t("node.script.extract")}</span>
					</Button>
				</div>
			) : null}
		</>
	);
}

function imageOutputAsset(data: ContentFlowNodeData): ContentAsset | undefined {
	const ids = [data.nodeData.assetId, ...(data.nodeData.assetIds ?? [])].filter(
		(id): id is string => typeof id === "string" && id.length > 0,
	);
	for (const id of ids) {
		const found = data.assets.find((asset) => asset.id === id);
		if (found) return found;
	}
	return undefined;
}

/** Clears the floating eyebrow (26px + 10px gap) so the toolbar never overlaps it. */
const QUICK_TOOLBAR_OFFSET = 44;
const MEDIA_FRAMELESS_KINDS = new Set<ContentNodeKind>(["image-generator", "video-generator", "editor"]);

export const ContentNodeCard = memo(function ContentNodeCard({ id, data, dragging, selected }: NodeProps<ContentFlowNode>) {
	const { t } = useTranslation();
	const selectionCount = useContentCanvasSelectionCount();
	const connecting = useContentCanvasConnecting();
	const connectOrigin = useContentCanvasConnectOrigin();
	const pendingConnects = useContentCanvasPendingConnects();
	const hoverLeaveTimerRef = useRef<number | null>(null);
	const dragDepthRef = useRef(0);
	const surfaceRef = useRef<HTMLDivElement | null>(null);
	const lastDirectorHeightRef = useRef<number | null>(null);
	const [hovered, setHovered] = useState(false);
	const [dropActive, setDropActive] = useState(false);
	const [importingDrop, setImportingDrop] = useState(false);
	const [previewOpen, setPreviewOpen] = useState(false);
	useEffect(() => {
		setPreviewOpen(false);
	}, [data.assetUrl, data.assetKind]);
	const [imageEditActive, setImageEditActive] = useState(false);
	const [imageEditRegions, setImageEditRegions] = useState<ContentImageEditRegion[]>([]);
	const definition = getContentNodeDefinition(data.kind);
	const promptEmpty = data.kind === "prompt" && isContentNodeEmpty("prompt", data.nodeData);
	const scriptShots = data.nodeData.scriptShots ?? [];
	const scriptEmpty = data.kind === "script" && isContentNodeEmpty("script", data.nodeData);
	const audioEmpty = data.kind === "audio-generator" && !data.assetUrl;
	const autoHeightContent =
		data.kind === "director" ||
		data.kind === "script" ||
		(data.kind === "prompt" && promptEmpty) ||
		(data.kind === "audio-generator" && audioEmpty);
	const mediaFrameless = MEDIA_FRAMELESS_KINDS.has(data.kind) || promptEmpty || scriptEmpty || audioEmpty;
	const wideNode = data.kind === "director" || data.kind === "stage3d" || (data.kind === "script" && !scriptEmpty);
	const imageModel =
		data.models.find(
			(model) =>
				model.outputKind === "image" &&
				(!data.nodeData.providerId || model.providerId === data.nodeData.providerId) &&
				(!data.nodeData.modelId || model.modelId === data.nodeData.modelId),
		) ?? data.models.find((model) => model.outputKind === "image");
	const imageUpscaleAvailable = Boolean(
		imageModel?.modes?.some((mode) => String(mode.id) === "upscale" || String(mode.id) === "image-upscale"),
	);
	const jobErrorMessage = data.job?.errorCode
		? t(GENERATION_ERROR_KEYS[data.job.errorCode as keyof typeof GENERATION_ERROR_KEYS])
		: data.job?.error ??
			((data.kind === "director" || data.kind === "script") && data.status === "failed"
				? data.nodeData.errorMessage
				: undefined);
	const fileDropBehavior = getContentNodeFileDropBehavior(data.kind);
	const baseTitle = data.name || `${t(`node.kind.${data.kind}`)}${data.nameOrdinal ? ` ${data.nameOrdinal}` : ""}`;
	const title = data.branchLabel ? `${data.branchLabel} · ${baseTitle}` : baseTitle;
	const singleSelection = selected && selectionCount === 1;
	const showQuickToolbar = !connecting && (singleSelection || (hovered && selectionCount === 0));
	// The action bar sits above the card and clamps into the viewport.
	// The selectors only track the viewport while the toolbar can actually be visible; otherwise
	// every pan/zoom frame would re-render every node card in the canvas.
	const toolbarOffset = useStore((state) => {
		if (!showQuickToolbar) return null;
		const [, y, zoom] = state.transform;
		const node = state.nodeLookup.get(id);
		if (!node) return null;
		const top = node.internals.positionAbsolute.y * zoom + y;
		if (top + (node.measured.height ?? 0) * zoom < 0 || top > state.height) return null;
		return Math.min(28 * zoom + 8, top - 44);
	});
	const toolbarShift = useStore((state) => {
		if (!showQuickToolbar) return null;
		const node = state.nodeLookup.get(id);
		if (!node) return null;
		const [x, y, zoom] = state.transform;
		const left = node.internals.positionAbsolute.x * zoom + x;
		const width = (node.measured.width ?? 0) * zoom;
		if (left + width < 0 || left > state.width) return null;
		const top = node.internals.positionAbsolute.y * zoom + y;
		const idealOffset = 28 * zoom + 8;
		const clampedOffset = Math.min(idealOffset, top - 44);
		const overlapsEyebrow = clampedOffset < idealOffset - 2;
		const center = left + width / 2;
		const inset = 86;
		const desiredX = overlapsEyebrow ? left + width - inset : center;
		return Math.max(inset, Math.min(state.width - inset, desiredX)) - center;
	});
	const portCompatClass = (direction: "target" | "source"): ContentNodePortCompat => {
		if (!connectOrigin || connectOrigin.nodeId === id) return null;
		if (connectOrigin.handleType === direction) return "incompatible";
		const sourceNode = connectOrigin.nodeKind;
		if (direction === "target" && connectOrigin.handleType === "source") {
			return areContentNodeKindsConnectable(sourceNode, data.kind) ? "compatible" : "incompatible";
		}
		if (direction === "source" && connectOrigin.handleType === "target") {
			return areContentNodeKindsConnectable(data.kind, sourceNode) ? "compatible" : "incompatible";
		}
		return null;
	};
	const leftPending = pendingConnects.pendingSourceNodeId === id;
	const rightPending = pendingConnects.downstreamNodeId === id;
	const rejectedInput =
		data.status === "failed" &&
		data.job?.errorCode === "content-rejected" &&
		(data.kind === "image-generator" || data.kind === "video-generator");
	const isResizable = !data.locked && (definition.category === "generation" || definition.category === "resource");
	const imageEditModel = data.kind === "image-generator" && data.assetUrl
		? findImageEditModel(data.models, data.nodeData.providerId, data.nodeData.modelId)
		: undefined;
	const inputLabel = definition.inputs.map((port) => t(port.labelKey)).join(", ");
	const outputLabel = definition.outputs.map((port) => t(port.labelKey)).join(", ");
	const requiresPrompt = data.kind === "image-generator" || data.kind === "video-generator" || data.kind === "audio-generator";
	const hasRunPrompt = !requiresPrompt || Boolean(resolveContentPrompt(data.connectedPrompts, data.nodeData).trim());
	const scriptRunPrompt =
		data.nodeData.prompt?.trim() ||
		data.connectedPrompts.map((source) => source.prompt.trim()).filter(Boolean).join("\n\n");
	const canRunScript = Boolean(scriptRunPrompt);
	const directorPrompt = data.nodeData.prompt?.trim() ?? "";
	const directorRunPrompt =
		directorPrompt ||
		data.nodeData.outputText?.trim() ||
		(data.connectedPrompts ?? []).map((source) => source.prompt).filter(Boolean).join("\n\n");
	const canRunDirector = Boolean(directorRunPrompt);
	const surfaceData = useMemo(
		() =>
			data.kind === "image-generator" || data.kind === "video-generator" || data.kind === "audio-generator"
				? { ...data.nodeData, prompt: resolveContentPrompt(data.connectedPrompts, data.nodeData) }
				: data.nodeData,
		[data.connectedPrompts, data.kind, data.nodeData],
	);
	const surfaceReferenceAssets = useMemo(
		() => data.referenceAssets.map(({ asset }) => asset),
		[data.referenceAssets],
	);
	const applyImageEdit = useCallback(
		(regions: ContentImageEditRegion[]) => {
			setImageEditRegions(regions);
			setImageEditActive(false);
			if (imageEditModel && data.nodeData.assetId) {
				void data.onRunImageEdit({
					sourceAssetId: data.nodeData.assetId,
					regions,
					providerId: imageEditModel.providerId,
					modelId: imageEditModel.modelId,
				});
			}
		},
		[data.nodeData.assetId, data.onRunImageEdit, imageEditModel],
	);
	const closeImageEdit = useCallback(() => setImageEditActive(false), []);
	const openMediaPreview = useCallback(() => setPreviewOpen(true), []);
	const applyPromptSuggestion = useCallback(
		(suggestion: string) => {
			void data.onUpdate({ ...data.nodeData, prompt: suggestion, promptOptimization: undefined });
		},
		[data.nodeData, data.onUpdate],
	);
	const applyMode = useCallback(
		(modeId: string) => {
			void data.onUpdate({ ...data.nodeData, modeId });
		},
		[data.nodeData, data.onUpdate],
	);

	useEffect(
		() => () => {
			if (hoverLeaveTimerRef.current !== null) window.clearTimeout(hoverLeaveTimerRef.current);
		},
		[],
	);

	const autoResizeHeightRef = useRef(data.onAutoResizeHeight);
	autoResizeHeightRef.current = data.onAutoResizeHeight;
	const autoHeightSignature = autoHeightContent
		? [
				data.kind,
				data.status,
				data.name ?? "",
				data.nodeData.prompt ?? "",
				data.nodeData.outputText ?? "",
				data.nodeData.errorMessage ?? "",
				(data.entities ?? []).map((entity) => entity.name).join("|"),
				scriptShots
					.map((shot) => [shot.title, shot.scene, shot.visualPrompt, shot.dialogue].join("~"))
					.join("|"),
				scriptEmpty ? "1" : "0",
				promptEmpty ? "1" : "0",
				audioEmpty ? "1" : "0",
			].join("\u0000")
		: "";
	useEffect(() => {
		if (!autoHeightContent || data.manualSize || !autoResizeHeightRef.current) {
			return;
		}
		const surface = surfaceRef.current;
		if (!surface) return;
		const frame = window.requestAnimationFrame(() => {
			const style = window.getComputedStyle(surface);
			const border =
				(Number.parseFloat(style.borderTopWidth) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0);
			const padding =
				(Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
			const gap = Number.parseFloat(style.rowGap || style.gap) || 0;
			const children = Array.from(surface.children).filter((child) => {
				const position = window.getComputedStyle(child).position;
				return position !== "absolute" && position !== "fixed";
			});
			if (children.length === 0) return;
			let contentHeight = 0;
			for (const child of children) {
				const height = (child as HTMLElement).offsetHeight;
				if (height <= 0) return; // jsdom / hidden surface: wait for real layout
				contentHeight += height;
			}
			const minimumContentHeight =
				data.kind === "script" && scriptEmpty
					? 248
					: (data.kind === "prompt" && promptEmpty) || (data.kind === "audio-generator" && audioEmpty)
						? 244
						: 0;
			const measured = Math.max(
				minimumContentHeight,
				Math.ceil(border + padding + contentHeight + gap * Math.max(0, children.length - 1)),
			);
			if (measured < 120 || measured === lastDirectorHeightRef.current) return;
			lastDirectorHeightRef.current = measured;
			autoResizeHeightRef.current?.(measured);
		});
		return () => window.cancelAnimationFrame(frame);
		// Only content geometry changes need a new measurement; hover/selection renders do not.
	}, [autoHeightContent, autoHeightSignature, data.manualSize]);

	const keepQuickToolbar = () => {
		if (hoverLeaveTimerRef.current !== null) window.clearTimeout(hoverLeaveTimerRef.current);
		hoverLeaveTimerRef.current = null;
		setHovered(true);
	};
	const scheduleQuickToolbarClose = () => {
		if (hoverLeaveTimerRef.current !== null) window.clearTimeout(hoverLeaveTimerRef.current);
		hoverLeaveTimerRef.current = window.setTimeout(() => setHovered(false), 120);
	};
	const acceptsFileDrop = (event: DragEvent<HTMLDivElement>) =>
		Boolean(fileDropBehavior) && dataTransferHasFiles(event.dataTransfer);
	const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
		if (!acceptsFileDrop(event)) return;
		event.preventDefault();
		event.stopPropagation();
		dragDepthRef.current += 1;
		setDropActive(true);
	};
	const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
		if (!acceptsFileDrop(event)) return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = "copy";
	};
	const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
		if (!fileDropBehavior) return;
		event.preventDefault();
		event.stopPropagation();
		dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
		if (dragDepthRef.current === 0) setDropActive(false);
	};
	const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
		if (fileDropBehavior?.action !== "append-assets") return;
		event.preventDefault();
		event.stopPropagation();
		dragDepthRef.current = 0;
		setDropActive(false);
		setImportingDrop(true);
		try {
			const files = await collectDroppedMediaFiles(event.dataTransfer);
			await importDroppedMediaFiles(files, data.onImportAssets);
		} finally {
			setImportingDrop(false);
		}
	};

	const outputAsset = imageOutputAsset(data);
	const formatEyebrowDuration = (seconds: number) => {
		if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
		if (seconds < 1) return `${seconds.toFixed(1)}s`;
		const total = Math.floor(seconds);
		return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
	};
	const audioModeLabel =
		data.kind === "audio-generator"
			? t(MODE_LABEL_KEYS[data.nodeData.modeId ?? "text-to-speech"] ?? "node.audio.mode.tts")
			: undefined;
	const audioVoiceLabel =
		data.kind === "audio-generator" &&
		(data.nodeData.modeId ?? "text-to-speech") === "text-to-speech" &&
		data.nodeData.voice
			? t(`option.voice.${data.nodeData.voice}`)
			: undefined;
	const eyebrowRight =
		outputAsset?.width && outputAsset?.height
			? `${outputAsset.width} × ${outputAsset.height}`
			: data.kind === "video-generator" && outputAsset?.width && outputAsset?.height
				? `${outputAsset.width} × ${outputAsset.height}`
				: data.kind === "video-generator" && outputAsset?.duration
					? formatEyebrowDuration(outputAsset.duration)
							: data.kind === "director" && (data.nodeData.scriptShots?.length ?? 0) > 0
								? t("node.director.shotCount", { count: data.nodeData.scriptShots?.length ?? 0 })
								: data.kind === "script" && scriptShots.length > 0
									? t("node.script.shotCount", { count: scriptShots.length })
						: data.kind === "audio-generator"
							? [audioModeLabel, audioVoiceLabel].filter(Boolean).join(" · ")
							: data.kind === "editor" && (data.editorSummary?.clipCount ?? 0) > 0 && data.editorSummary
								? `${data.editorSummary.aspectRatio} · ${data.editorSummary.resolution}`
								: undefined;
	const statusClass =
		data.status === "running"
			? " running"
			: data.status === "queued"
				? " queued"
				: data.status === "failed"
					? " error"
					: "";
	return (
		<div
			className={`cc-node group relative h-full w-full overflow-visible${wideNode ? " wide" : ""}${mediaFrameless ? " cc-node-frameless" : ""}${selected ? " selected" : ""}${statusClass}`}
			onPointerDownCapture={(event) => {
				// React Flow ignores pointerdown inside `.nodrag` areas (textareas, buttons), so
				// clicking a prompt/script body would never show the quick toolbar or dock.
				if (selected || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
				const target = event.target instanceof Element ? event.target : null;
				if (target?.closest(".react-flow__handle, .react-flow__resize-control")) return;
				// Selecting on pointerdown renders the parameter dock; if it appears under the
				// pointer it swallows pointerup/click and empty-card actions never run. Defer
				// selection for clickable controls until the click capture phase instead.
				if (target?.closest(DEFERRED_SELECTION_SELECTOR)) return;
				data.onSelectNode?.();
			}}
			onClickCapture={(event) => {
				if (selected || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
				const target = event.target instanceof Element ? event.target : null;
				if (!target?.closest(DEFERRED_SELECTION_SELECTOR)) return;
				if (target.closest(".react-flow__handle, .react-flow__resize-control")) return;
				data.onSelectNode?.();
			}}
			onMouseEnter={keepQuickToolbar}
			onMouseLeave={scheduleQuickToolbarClose}
		>
			<ContentNodeHeader
				kind={data.kind}
				title={title}
				status={data.status}
				locked={data.locked}
				active={hovered || selected}
				onToggleLock={data.onToggleLock}
				eyebrowRight={eyebrowRight}
			/>
			<NodeResizer
				isVisible={singleSelection && isResizable}
				minWidth={220}
				minHeight={150}
				keepAspectRatio={false}
				onResizeEnd={(_, size) => data.onResize({ x: size.x, y: size.y }, size.width, size.height)}
			/>
			{showQuickToolbar ? (
				<NodeToolbar
					isVisible
					position={Position.Top}
					offset={toolbarOffset ?? QUICK_TOOLBAR_OFFSET}
					style={{ translate: `${toolbarShift ?? 0}px 0` }}
				>
					<div
					className="cc-node-actions text-popover-foreground"
					role="group"
					aria-label={t("node.actions.label")}
					data-hovered={hovered ? "true" : "false"}
					onClick={(event) => event.stopPropagation()}
					onDoubleClick={(event) => event.stopPropagation()}
					onMouseEnter={keepQuickToolbar}
					onMouseLeave={scheduleQuickToolbarClose}
				>
					{data.assetUrl && (data.assetKind === "image" || data.assetKind === "video") ? (
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							className="nodrag"
							onClick={() => setPreviewOpen(true)}
							title={t("mediaLightbox.open")}
							aria-label={t("mediaLightbox.open")}
						>
							<span className="icon-[lucide--maximize-2] block size-4 shrink-0" aria-hidden="true" />
						</Button>
					) : null}
					{(() => {
						const busy = data.status === "running" || data.status === "queued";
						const isGenerator =
							data.kind === "image-generator" ||
							data.kind === "video-generator" ||
							data.kind === "audio-generator";
						if (busy && isGenerator && data.job?.id && data.onCancelJob) {
							return (
								<Button
									type="button"
									size="icon-xs"
									variant="ghost"
									className="nodrag"
									onClick={() => void data.onCancelJob?.(data.job!.id)}
									title={t("action.stopGenerating")}
									aria-label={t("action.stopGenerating")}
									data-testid="node-stop-generating"
								>
									<span className="icon-[lucide--square] block size-4 shrink-0" aria-hidden="true" />
								</Button>
							);
						}
						if (busy && (data.kind === "script" || data.kind === "director") && data.onCancelNodeAction) {
							return (
								<Button
									type="button"
									size="icon-xs"
									variant="ghost"
									className="nodrag"
									onClick={() => data.onCancelNodeAction?.()}
									title={t("action.stopGenerating")}
									aria-label={t("action.stopGenerating")}
									data-testid={data.kind === "script" ? "node-script-stop-button" : "node-director-stop-button"}
								>
									<span className="icon-[lucide--square] block size-4 shrink-0" aria-hidden="true" />
								</Button>
							);
						}
						let disabled = busy;
						let title = t("action.runNode");
						let onClick: (() => void) | undefined;
						if (isGenerator) {
							disabled = disabled || !hasRunPrompt;
							if (data.status === "queued") title = t("node.status.queued");
							else if (!hasRunPrompt) title = t("node.run.promptRequired");
							onClick = () => void data.onRunNode();
						} else if (data.kind === "script") {
							disabled = disabled || !canRunScript || !data.onScriptAction;
							if (data.status === "queued") title = t("node.status.queued");
							else if (!canRunScript) title = t("node.run.promptRequired");
							onClick = () =>
								void data
									.onScriptAction?.("generate", scriptRunPrompt, {
										...(data.nodeData.modelKey ? { modelKey: data.nodeData.modelKey } : {}),
									})
									?.catch(() => undefined);
						} else if (data.kind === "director") {
							disabled = disabled || !canRunDirector;
							if (data.status === "queued") title = t("node.status.queued");
							else if (!canRunDirector) title = t("node.run.promptRequired");
							onClick = () =>
								void data
									.onDirectorAction?.("breakdown", directorRunPrompt, {
										autoBuild: data.nodeData.autoCreateWorkflow !== false,
										...(data.nodeData.modelKey ? { modelKey: data.nodeData.modelKey } : {}),
									})
									?.catch(() => undefined);
						} else if (data.kind === "editor") {
							const canCompose =
								(data.editorSummary?.clipCount ?? 0) > 0 || (data.editorSummary?.visualCount ?? 0) > 0;
							disabled = disabled || !canCompose || !data.onEditorAction;
							title = canCompose ? t("action.runNode") : t("studio.editor.noClipsHint");
							onClick = () => data.onEditorAction?.("quickCompose");
						} else if (data.kind === "stage3d") {
							disabled = disabled || !data.onOpenNodeWorkbench;
							title = t("studio.d3d.openEditor");
							onClick = () => data.onOpenNodeWorkbench?.("director3d");
						} else {
							disabled = true;
							title = t("action.runNotApplicable");
						}
						return (
							<Button
								type="button"
								size="icon-xs"
								variant="ghost"
								className="nodrag"
								disabled={disabled}
								onClick={onClick}
								title={title}
								aria-label={t("action.runNode")}
								data-testid="node-run-button"
							>
								<span className="icon-[lucide--play] block size-4 shrink-0" aria-hidden="true" />
							</Button>
						);
					})()}
					{data.onBranchNode ? (
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							className="nodrag"
							onClick={data.onBranchNode}
							title={t("action.branchNode")}
							aria-label={t("action.branchNode")}
							data-testid="node-branch-button"
						>
							<span className="icon-[lucide--git-branch] block size-4 shrink-0" aria-hidden="true" />
						</Button>
					) : null}
					<Button
						type="button"
						size="icon-xs"
						variant="ghost"
						className="nodrag"
						onClick={data.onToggleLock}
						title={t(data.locked ? "action.unlockNode" : "action.lockNode")}
						aria-label={t(data.locked ? "action.unlockNode" : "action.lockNode")}
					>
						{data.locked ? (
							<span className="icon-[lucide--lock-open] block size-4 shrink-0" aria-hidden="true" />
						) : (
							<span className="icon-[lucide--lock] block size-4 shrink-0" aria-hidden="true" />
						)}
					</Button>
					<Button
						type="button"
						size="icon-xs"
						variant="ghost"
						className="nodrag"
						onClick={data.onDuplicate}
						title={t("action.duplicateNode")}
						aria-label={t("action.duplicateNode")}
					>
						<span className="icon-[lucide--copy] block size-4 shrink-0" aria-hidden="true" />
					</Button>
					<Button
						type="button"
						size="icon-xs"
						variant="ghost"
						className="nodrag"
						disabled={data.locked}
						onClick={data.onDelete}
						title={data.locked ? t("action.lockedNodeDeleteHint") : t("action.deleteNode")}
						aria-label={t(data.locked ? "action.lockedNodeDeleteHint" : "action.deleteNode")}
					>
						<span className="icon-[lucide--trash-2] block size-4 shrink-0" aria-hidden="true" />
					</Button>
					</div>
				</NodeToolbar>
			) : null}
			<div
				ref={surfaceRef}
				className={`cc-node-surface${mediaFrameless ? " frameless" : ""} relative z-0 h-full w-full overflow-hidden text-card-foreground ${data.locked ? "opacity-90" : ""}`}
				onDragEnter={handleDragEnter}
				onDragOver={handleDragOver}
				onDragLeave={handleDragLeave}
				onDrop={(event) => void handleDrop(event)}
				onDoubleClick={(event) => {
					if (data.kind === "prompt") {
					event.stopPropagation();
					data.onRequestPromptFocus?.();
					return;
				}
				if (data.kind === "stage3d") {
					event.stopPropagation();
					data.onOpenNodeWorkbench?.("director3d");
				}
				}}
			>
				{data.kind === "stage3d" ? (
					<Stage3DCardBody data={data} onOpen={() => data.onOpenNodeWorkbench?.("director3d")} />
				) : data.kind === "editor" ? (
					<EditorCardBody data={data} onAssetNaturalSize={data.onAssetNaturalSize} />
				) : data.kind === "director" ? (
					<DirectorCardBody data={data} />
				) : data.kind === "script" ? (
					<ScriptCardBody data={data} />
				) : (
				<ContentNodeSurface
					kind={data.kind}
					status={data.status}
					data={surfaceData}
					descriptionKey={definition.descriptionKey}
					assets={data.assets}
					referenceAssets={surfaceReferenceAssets}
					assetUrl={data.assetUrl}
					assetKind={data.assetKind}
					job={data.job}
					imageEditActive={imageEditActive}
					imageEditRegions={imageEditRegions}
					onApplyImageEdit={applyImageEdit}
					onCloseImageEdit={closeImageEdit}
					onOpenMediaPreview={openMediaPreview}
					onApplyPromptSuggestion={applyPromptSuggestion}
					onApplyMode={applyMode}
					onSpawnAudioToVideo={data.onSpawnAudioToVideo ? () => void data.onSpawnAudioToVideo!() : undefined}
					imageUpscaleAvailable={imageUpscaleAvailable}
					onAssetNaturalSize={data.onAssetNaturalSize}
				/>
				)}
				{data.kind === "director" && (data.status === "running" || data.status === "queued") ? (
					<div
						className="cc-node-generation-overlay pointer-events-none absolute inset-0 z-10 flex items-center justify-center backdrop-blur-[2px]"
						aria-label={t("action.generating")}
					>
						<span className="icon-[lucide--loader-circle] block size-5 animate-spin text-primary" aria-hidden="true" />
					</div>
				) : null}
				{importingDrop ? (
				<span className="cc-node-uploading-badge" data-testid="node-uploading-badge">
					<span className="icon-[lucide--loader-circle] block size-3 animate-spin" aria-hidden="true" />
					<span>{t("assetNode.importing")}</span>
				</span>
			) : null}
			{fileDropBehavior?.action === "append-assets" && dropActive ? (
					<div className="pointer-events-none absolute inset-1 z-30 grid place-items-center rounded-lg border border-dashed border-primary/55 bg-background/90 text-center backdrop-blur-sm">
						<div className="flex flex-col items-center gap-2 px-4 text-xs font-medium text-foreground">
							<span className="icon-[lucide--file-down] block size-6 text-primary" aria-hidden="true" />
							<span>{t("assetNode.drop")}</span>
						</div>
					</div>
				) : null}
			</div>
			{data.status === "failed" && jobErrorMessage ? (
				<div className="cc-node-error-strip nodrag nopan" role="alert" data-testid="node-error-strip" title={jobErrorMessage}>
					<span className="cc-node-error-icon icon-[lucide--alert-triangle] block size-3.5 shrink-0" aria-hidden="true" />
					<span className="cc-node-error-summary">{jobErrorMessage}</span>
					{rejectedInput || !data.locked ? (
						<div className="cc-node-error-actions">
							{rejectedInput ? (
								<Button
									type="button"
									size="xs"
									variant="secondary"
									data-testid="node-edit-rejected-input"
									onClick={(event) => {
										event.stopPropagation();
										data.onRequestPromptFocus?.();
									}}
								>
									{t("node.error.editRejectedInput")}
								</Button>
							) : null}
							{!data.locked ? (
								<button
									type="button"
									className="cc-node-error-retry"
									onClick={(event) => {
										event.stopPropagation();
										void data.onRunNode();
									}}
								>
									{t("node.media.retry")}
								</button>
							) : null}
						</div>
					) : null}
				</div>
			) : null}
			{definition.inputs.length > 0 ? (
			<ContentNodeHandle
				label={inputLabel}
				side="left"
				type="target"
				channel={getContentNodePortChannel(data.kind, "left")}
					active={hovered || selected}
					selected={selected}
					compat={portCompatClass("target")}
					pending={leftPending}
					onActionClick={data.onPortClick ? (point) => data.onPortClick?.("left", point) : undefined}
				/>
			) : null}
			{previewOpen && data.assetUrl && (data.assetKind === "image" || data.assetKind === "video") ? (
				<MediaLightbox
					url={data.assetUrl}
					kind={data.assetKind}
					title={title}
					onClose={() => setPreviewOpen(false)}
				/>
			) : null}
			{definition.outputs.length > 0 ? (
			<ContentNodeHandle
				label={outputLabel}
				side="right"
				type="source"
				channel={getContentNodePortChannel(data.kind, "right")}
					active={hovered || selected}
					selected={selected}
					compat={portCompatClass("source")}
					pending={rightPending}
					onActionClick={data.onPortClick ? (point) => data.onPortClick?.("right", point) : undefined}
				/>
			) : null}
		</div>
	);
}, areContentNodeCardPropsEqual);
