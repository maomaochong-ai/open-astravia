import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { NodeKindIcon } from "../node/NodeKindIcon";
import type {
	AssetKind,
	ContentAsset,
	ContentNode,
	ContentNodeKind,
	ContentProjectDocument,
	TimelineSubtitleCue,
} from "../project/types";
import { MediaLightbox } from "./MediaLightbox";
import { StoryboardAudioStage } from "./StoryboardAudioStage";
import {
	buildMediaBrowserItems,
	filterAndSortMediaItems,
	formatAudioClock,
	formatVideoDuration,
	type ImageCategoryFilter,
	type MediaBrowserItem,
	type MediaSortDirection,
	type MediaSortMode,
	type VideoCategoryFilter,
} from "./storyboard-items";

export interface StoryboardViewProps {
	nodes: readonly ContentNode[];
	assets?: readonly ContentAsset[];
	assetPreviewUrls: ReadonlyMap<string, string>;
	assetKinds?: ReadonlyMap<string, AssetKind>;
	onFocusNode?: (nodeId: string) => void;
	onBackToCanvas?: () => void;
	onOpenInteractive?: () => void;
	onAddNode?: (kind: ContentNodeKind) => void;
	onUploadAssets?: (files: readonly File[]) => Promise<void>;
	onRenameNode?: (nodeId: string, name: string) => void | Promise<void>;
	onDuplicateNode?: (nodeId: string) => void;
	onDeleteNode?: (nodeId: string) => void;
	timeline?: ContentProjectDocument["timeline"];
	subtitleCues?: readonly TimelineSubtitleCue[];
	projectTitle?: string;
	aspectRatio?: string;
	onRenderStoryboard?: (options?: { withSubtitles?: boolean }) => Promise<void>;
	onApplyConsistency?: (patch: { aspectRatio?: string; providerId?: string; modelId?: string }) => Promise<void>;
}

const SORT_OPTIONS: readonly MediaSortMode[] = ["order", "newest", "name"];

/**
 * Project media browser with an overview of every generated / uploaded media item
 * and a master-detail preview for the selected item.
 */
export function StoryboardView({
	nodes,
	assets = [],
	assetPreviewUrls,
	assetKinds,
	onFocusNode,
	onBackToCanvas,
	onOpenInteractive,
	onAddNode,
	onUploadAssets,
	onRenameNode,
	onDuplicateNode,
	onDeleteNode,
	timeline,
	subtitleCues,
	aspectRatio,
	onRenderStoryboard,
	onApplyConsistency,
}: StoryboardViewProps) {
	const { t, locale } = useTranslation();
	const isZh = locale.toLowerCase().startsWith("zh");
	const fileInputRef = useRef<HTMLInputElement>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [history, setHistory] = useState<Array<string | null>>([null]);
	const [historyIndex, setHistoryIndex] = useState(0);
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [inspectOpen, setInspectOpen] = useState(false);
	const [includeSubtitles, setIncludeSubtitles] = useState(true);
	const [renderingFinal, setRenderingFinal] = useState(false);
	const [consistencyAspect, setConsistencyAspect] = useState(aspectRatio?.trim() || "16:9");
	const [consistencyModelKey, setConsistencyModelKey] = useState("");
	const [consistencyMessage, setConsistencyMessage] = useState<string | null>(null);
	useEffect(() => {
		setConsistencyAspect(aspectRatio?.trim() || "16:9");
	}, [aspectRatio]);
	const [imageFilter, setImageFilter] = useState<ImageCategoryFilter>("all");
	const [videoFilter, setVideoFilter] = useState<VideoCategoryFilter>("all");
	const [sortBy, setSortBy] = useState<MediaSortMode>("order");
	const [sortDirection, setSortDirection] = useState<MediaSortDirection>("asc");
	const [audioExpanded, setAudioExpanded] = useState(true);
	const [imagesExpanded, setImagesExpanded] = useState(true);
	const [videosExpanded, setVideosExpanded] = useState(true);
	const [addMenuOpen, setAddMenuOpen] = useState(false);
	const [sortMenuOpen, setSortMenuOpen] = useState(false);
	const [moreMenuOpen, setMoreMenuOpen] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const [uploading, setUploading] = useState(false);
	const [lightbox, setLightbox] = useState<{ url: string; kind: "image" | "video"; title: string } | null>(null);

	const items = useMemo(
		() => buildMediaBrowserItems({ nodes, assets, assetPreviewUrls, assetKinds }),
		[assetKinds, assetPreviewUrls, assets, nodes],
	);
	const filtered = useMemo(
		() =>
			filterAndSortMediaItems(items, {
				query: searchQuery,
				sortBy,
				sortDirection,
				imageFilter,
				videoFilter,
			}),
		[imageFilter, items, searchQuery, sortBy, sortDirection, videoFilter],
	);

	const selectedItem = useMemo(
		() => (selectedId ? items.find((item) => item.id === selectedId) ?? null : null),
		[items, selectedId],
	);

	useEffect(() => {
		setTitleDraft(selectedItem?.title ?? "");
	}, [selectedItem?.id, selectedItem?.title]);

	const nodeItemCounts = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of items) {
			if (!item.nodeId) continue;
			counts.set(item.nodeId, (counts.get(item.nodeId) ?? 0) + 1);
		}
		return counts;
	}, [items]);

	const consistencyChips = useMemo(() => {
		const chips = new Set<string>();
		for (const node of nodes) {
			const model = node.data.modelId?.trim();
			if (model) chips.add(model);
			const ratio = node.data.aspectRatio?.trim();
			if (ratio) chips.add(ratio);
		}
		for (const asset of assets) {
			const name = asset.name.trim();
			if (name) chips.add(name);
		}
		return Array.from(chips).slice(0, 6);
	}, [assets, nodes]);
	const modelOptions = useMemo(() => {
		const seen = new Map<string, { providerId?: string; modelId: string }>();
		for (const node of nodes) {
			if (node.kind !== "image-generator" && node.kind !== "video-generator" && node.kind !== "audio-generator") {
				continue;
			}
			const modelId = node.data.modelId?.trim();
			if (!modelId) continue;
			const providerId = node.data.providerId?.trim() || undefined;
			const key = `${providerId ?? ""}::${modelId}`;
			if (!seen.has(key)) seen.set(key, { providerId, modelId });
		}
		return Array.from(seen.entries()).map(([key, value]) => ({ key, ...value }));
	}, [nodes]);


	const videoClips = useMemo(
		() =>
			(timeline?.tracks ?? [])
				.filter((track) => track.kind === "video")
				.flatMap((track) => track.clips.map((clip) => ({ ...clip, trackId: track.id }))),
		[timeline],
	);
	const audioClips = useMemo(
		() =>
			(timeline?.tracks ?? [])
				.filter((track) => track.kind === "audio")
				.flatMap((track) => track.clips.map((clip) => ({ ...clip, trackId: track.id }))),
		[timeline],
	);
	const timelineCues = useMemo(
		() => subtitleCues ?? timeline?.subtitles ?? [],
		[subtitleCues, timeline],
	);
	const inspectStats = useMemo(() => {
		const generatorKinds = new Set<ContentNodeKind>(["image-generator", "video-generator", "audio-generator"]);
		const generatorNodes = nodes.filter((node) => generatorKinds.has(node.kind));
		const mediaNodeIds = new Set(
			items.filter((item) => item.previewUrl && item.nodeId).map((item) => item.nodeId!),
		);
		const failedNodes = nodes.filter((node) => node.status === "failed");
		const idleWithoutMediaAll = generatorNodes.filter(
			(node) =>
				(node.status === "idle" || node.status === "failed") && !mediaNodeIds.has(node.id),
		);
		const timelineVideoAssetIds = new Set(
			videoClips.map((clip) => clip.assetId).filter((assetId): assetId is string => Boolean(assetId)),
		);
		const unusedVideosAll = items.filter(
			(item) =>
				item.kind === "video" &&
				Boolean(item.previewUrl) &&
				Boolean(item.assetId) &&
				!timelineVideoAssetIds.has(item.assetId!),
		);
		return {
			generatorCount: generatorNodes.length,
			mediaCount: items.filter((item) => Boolean(item.previewUrl)).length,
			failedCount: failedNodes.length,
			clipCount: videoClips.length + audioClips.length,
			subtitleCount: timelineCues.length,
			idleWithoutMedia: idleWithoutMediaAll.slice(0, 5),
			failedNodes: failedNodes.slice(0, 5),
			unusedVideos: unusedVideosAll.slice(0, 5),
			ready:
				idleWithoutMediaAll.length === 0 && failedNodes.length === 0 && unusedVideosAll.length === 0,
		};
	}, [audioClips.length, items, nodes, timelineCues.length, videoClips]);

	const canGoBack = historyIndex > 0;
	const canGoForward = historyIndex < history.length - 1;

	const itemTitle = (item: MediaBrowserItem) => {
		if (item.title) return item.title;
		if (item.nodeKind) return t(`node.kind.${item.nodeKind}`);
		return item.id;
	};

	const cardTestId = (item: MediaBrowserItem) => {
		if (item.nodeId) {
			if ((nodeItemCounts.get(item.nodeId) ?? 0) > 1) return `${item.nodeId}-${item.assetId ?? item.id}`;
			return item.nodeId;
		}
		return item.assetId ?? item.id;
	};

	const navigateSelection = (nextId: string | null) => {
		if (nextId === selectedId) return;
		const nextHistory = history.slice(0, historyIndex + 1);
		nextHistory.push(nextId);
		setHistory(nextHistory);
		setHistoryIndex(nextHistory.length - 1);
		setSelectedId(nextId);
		setAddMenuOpen(false);
		setSortMenuOpen(false);
		setMoreMenuOpen(false);
	};

	const goBack = () => {
		if (!canGoBack) return;
		const next = historyIndex - 1;
		setHistoryIndex(next);
		setSelectedId(history[next] ?? null);
	};

	const goForward = () => {
		if (!canGoForward) return;
		const next = historyIndex + 1;
		setHistoryIndex(next);
		setSelectedId(history[next] ?? null);
	};

	useEffect(() => {
		if (!selectedItem) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing) return;
			const target = event.target as HTMLElement | null;
			if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
				return;
			}
			if (document.querySelector(".otv-lightbox-backdrop, .otv-modal-backdrop, .otv-popover")) return;
			event.preventDefault();
			navigateSelection(null);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	});

	const commitTitle = () => {
		if (!selectedItem) return;
		const trimmed = titleDraft.trim();
		if (!trimmed) {
			setTitleDraft(selectedItem.title);
			return;
		}
		if (trimmed === selectedItem.title) return;
		if (selectedItem.nodeId && onRenameNode) {
			void onRenameNode(selectedItem.nodeId, trimmed);
		}
	};

	const handleUploadFiles = async (files: FileList | null) => {
		if (!files || files.length === 0 || !onUploadAssets) return;
		setUploading(true);
		try {
			await onUploadAssets(Array.from(files));
		} finally {
			setUploading(false);
		}
	};

	const renderStatusIcon = (item: MediaBrowserItem) => {
		if (item.status === "running" || item.status === "queued") {
			return <span className="icon-[lucide--loader-circle] block size-3 animate-spin" aria-hidden="true" />;
		}
		return null;
	};

	const renderAudioSection = (compact: boolean) => (
		<section className="otv-sb-section" aria-label={t("canvas.storyboard.audio")}>
			<div className="otv-sb-section-head">
				<div className="otv-sb-section-left">
					<span className="otv-sb-section-title">
						<span>{t("canvas.storyboard.audio")}</span>
						<span className="otv-sb-section-count">{filtered.audio.length}</span>
					</span>
				</div>
				<button
					type="button"
					className="otv-rail-icon-btn"
					aria-expanded={audioExpanded}
					aria-label={audioExpanded ? t("canvas.storyboard.collapseAudio") : t("canvas.storyboard.expandAudio")}
					onClick={() => setAudioExpanded((value) => !value)}
				>
					<span className={audioExpanded ? "icon-[lucide--chevron-down] block size-3.5" : "icon-[lucide--chevron-up] block size-3.5"} aria-hidden="true" />
				</button>
			</div>
			{audioExpanded ? (
				filtered.audio.length === 0 ? (
					<div className="otv-sb-empty-section">
						{searchQuery.trim() ? t("canvas.storyboard.noMatchingAudio") : t("canvas.storyboard.noAudio")}
					</div>
				) : (
					<div className="otv-sb-audio-list">
						{filtered.audio.map((item) => {
							const active = selectedItem?.id === item.id;
							return (
								<div key={item.id} className={`otv-sb-audio-row${compact ? "" : " has-chat-action"}${active ? " active" : ""}`}>
									<button
										type="button"
										className="otv-sb-audio-row-hit"
										onClick={() => navigateSelection(item.id)}
									>
										<span className="otv-sb-audio-row-main">
											{renderStatusIcon(item) ?? (
												<span className="icon-[lucide--music] block size-3.5 text-[var(--otv-text-3)]" aria-hidden="true" />
											)}
											<span className="otv-sb-audio-row-title" title={itemTitle(item)}>{itemTitle(item)}</span>
										</span>
										<span className="otv-sb-audio-row-dur">{formatAudioClock(item.durationSec)}</span>
									</button>
								</div>
							);
						})}
					</div>
				)
			) : null}
		</section>
	);

	const renderImagesSection = (compact: boolean) => (
		<section className="otv-sb-section" aria-label={t("canvas.storyboard.images")}>
			<div className="otv-sb-section-head">
				<div className="otv-sb-section-left">
					<span className="otv-sb-section-title">
						<span>{t("canvas.storyboard.images")}</span>
						<span className="otv-sb-section-count">{filtered.images.length}</span>
					</span>
					<div className="otv-sb-filter-pills" role="group" aria-label={t("canvas.storyboard.imageFilters")}>
						{(["all", "character", "scene", "item", "other"] as const).map((filter) => (
							<button
								key={filter}
								type="button"
								className={`otv-sb-filter-pill${imageFilter === filter ? " active" : ""}`}
								onClick={() => setImageFilter(filter)}
							>
								{filter === "all"
									? t("canvas.storyboard.filter.all")
									: t(`canvas.storyboard.imageCategory.${filter}`)}
							</button>
						))}
					</div>
				</div>
				<button
					type="button"
					className="otv-rail-icon-btn"
					aria-expanded={imagesExpanded}
					aria-label={imagesExpanded ? t("canvas.storyboard.collapseImages") : t("canvas.storyboard.expandImages")}
					onClick={() => setImagesExpanded((value) => !value)}
				>
					<span className={imagesExpanded ? "icon-[lucide--chevron-down] block size-3.5" : "icon-[lucide--chevron-up] block size-3.5"} aria-hidden="true" />
				</button>
			</div>
			{imagesExpanded ? (
				filtered.images.length === 0 ? (
					<div className="otv-sb-empty-section">
						{searchQuery.trim() || imageFilter !== "all"
							? t("canvas.storyboard.noMatchingImages")
							: t("canvas.storyboard.noImages")}
					</div>
				) : (
					<div className={`otv-sb-image-grid${compact ? " compact" : ""}`}>
						{filtered.images.map((item) => {
							const active = selectedItem?.id === item.id;
							const title = itemTitle(item);
							return (
								<div key={item.id} className={`otv-sb-tile${active ? " active" : ""}`}>
									<button
										type="button"
										className="otv-sb-tile-hit"
										data-testid={`storyboard-card-${cardTestId(item)}`}
										onClick={() => navigateSelection(item.id)}
									>
										<div className="otv-sb-thumb-box">
											{item.previewUrl ? (
												<img src={item.previewUrl} alt={title} loading="lazy" draggable={false} />
											) : renderStatusIcon(item) ?? (
												<span className="icon-[lucide--image] block size-5 text-[var(--otv-text-3)]" aria-hidden="true" />
											)}
											{item.nodeKind ? (
												<span className="otv-sb-media-pill-tl">
													<NodeKindIcon kind={item.nodeKind} className="size-3" />
												</span>
											) : null}
										</div>
										<span className="otv-sb-tile-title" title={title}>{title}</span>
									</button>
								</div>
							);
						})}
					</div>
				)
			) : null}
		</section>
	);

	const renderVideosSection = (compact: boolean) => (
		<section className="otv-sb-section" aria-label={t("canvas.storyboard.videos")}>
			<div className="otv-sb-section-head">
				<div className="otv-sb-section-left">
					<span className="otv-sb-section-title">
						<span>{t("canvas.storyboard.videos")}</span>
						<span className="otv-sb-section-count">{filtered.videos.length}</span>
					</span>
					<div className="otv-sb-filter-pills" role="group" aria-label={t("canvas.storyboard.videoFilters")}>
						{(["all", "clip", "final"] as const).map((filter) => (
							<button
								key={filter}
								type="button"
								className={`otv-sb-filter-pill${videoFilter === filter ? " active" : ""}`}
								onClick={() => setVideoFilter(filter)}
							>
								{filter === "all"
									? t("canvas.storyboard.filter.all")
									: filter === "clip"
										? t("canvas.storyboard.filter.clips")
										: t("canvas.storyboard.filter.final")}
							</button>
						))}
					</div>
				</div>
				<button
					type="button"
					className="otv-rail-icon-btn"
					aria-expanded={videosExpanded}
					aria-label={videosExpanded ? t("canvas.storyboard.collapseVideos") : t("canvas.storyboard.expandVideos")}
					onClick={() => setVideosExpanded((value) => !value)}
				>
					<span className={videosExpanded ? "icon-[lucide--chevron-down] block size-3.5" : "icon-[lucide--chevron-up] block size-3.5"} aria-hidden="true" />
				</button>
			</div>
			{videosExpanded ? (
				filtered.videos.length === 0 ? (
					<div className="otv-sb-empty-section">
						{searchQuery.trim() || videoFilter !== "all"
							? t("canvas.storyboard.noMatchingVideos")
							: t("canvas.storyboard.noVideos")}
					</div>
				) : (
					<div className={`otv-sb-video-grid${compact ? " compact" : ""}`}>
						{filtered.videos.map((item) => {
							const active = selectedItem?.id === item.id;
							const title = itemTitle(item);
							const durationLabel = formatVideoDuration(item.durationSec, isZh);
							return (
								<div key={item.id} className={`otv-sb-video-card${active ? " active" : ""}`}>
									<button
										type="button"
										className="otv-sb-tile-hit"
										data-testid={`storyboard-card-${cardTestId(item)}`}
										onClick={() => navigateSelection(item.id)}
									>
										<div className="otv-sb-video-thumb-box">
											{item.previewUrl ? (
												<>
													<video src={item.previewUrl} muted playsInline preload="metadata" />
													<span className="otv-sb-play-badge" aria-hidden="true">
														<span className="icon-[lucide--play] block size-3.5" />
													</span>
												</>
											) : renderStatusIcon(item) ?? (
												<span className="icon-[lucide--film] block size-5 text-[var(--otv-text-3)]" aria-hidden="true" />
											)}
											{item.videoCategory === "final" ? (
												<span className="otv-sb-media-pill-tl">{t("canvas.storyboard.filter.final")}</span>
											) : null}
											{durationLabel ? (
												<span className="otv-sb-media-pill-tr">{durationLabel}</span>
											) : null}
											<span className="otv-sb-media-pill-bl">
												{t("node.kind.video-generator")}
												{item.resolutionLabel ? ` · ${item.resolutionLabel}` : ""}
											</span>
										</div>
										<span className="otv-sb-tile-title" title={title}>{title}</span>
									</button>
								</div>
							);
						})}
					</div>
				)
			) : null}
		</section>
	);

	const backButton = (
		<div className="otv-sb-footer-actions">
			<button
				type="button"
				className="otv-sb-back-pill"
				data-testid="storyboard-back-to-canvas"
				onClick={() => onBackToCanvas?.()}
			>
				<span className="icon-[lucide--arrow-left] block size-3.5" aria-hidden="true" />
				<span>{t("canvas.storyboard.backToCanvas")}</span>
			</button>
			{onOpenInteractive ? (
				<button
					type="button"
					className="otv-sb-back-pill"
					data-testid="storyboard-open-interactive-btn"
					onClick={() => onOpenInteractive()}
				>
					<span className="icon-[lucide--git-branch] block size-3.5" aria-hidden="true" />
					<span>{t("canvas.view.interactive")}</span>
				</button>
			) : null}
		</div>
	);

	const selectedTitle = selectedItem ? itemTitle(selectedItem) : "";
	const selectedSubtitle = selectedItem
		? [
				selectedItem.model,
				selectedItem.resolutionLabel,
				selectedItem.kind === "audio"
					? formatAudioClock(selectedItem.durationSec)
					: formatVideoDuration(selectedItem.durationSec, isZh),
			]
				.filter((part): part is string => Boolean(part))
				.join(" · ")
		: "";
	const selectedBusy = selectedItem?.status === "running" || selectedItem?.status === "queued";
	const selectedQueued = selectedItem?.status === "queued";
	const currentAspect = aspectRatio?.trim() || "16:9";
	const aspectChanged = consistencyAspect !== currentAspect;
	const selectedConsistencyModel = modelOptions.find((option) => option.key === consistencyModelKey);
	const canApplyConsistency =
		Boolean(onApplyConsistency) && (aspectChanged || Boolean(selectedConsistencyModel));
	const canRenderStoryboard = Boolean(onRenderStoryboard) && videoClips.length > 0;
	const applyConsistency = async () => {
		if (!onApplyConsistency || !canApplyConsistency) return;
		try {
			await onApplyConsistency({
				...(aspectChanged ? { aspectRatio: consistencyAspect } : {}),
				...(selectedConsistencyModel
					? {
							providerId: selectedConsistencyModel.providerId,
							modelId: selectedConsistencyModel.modelId,
						}
					: {}),
			});
			setConsistencyMessage(t("canvas.storyboard.consistencyApplied"));
		} catch {
			setConsistencyMessage(null);
		}
	};
	const renderStoryboard = async () => {
		if (!onRenderStoryboard || renderingFinal || !canRenderStoryboard) return;
		setRenderingFinal(true);
		try {
			await onRenderStoryboard({ withSubtitles: includeSubtitles });
		} finally {
			setRenderingFinal(false);
		}
	};

	return (
		<div className="otv-storyboard" data-testid="storyboard-view">
			<input
				ref={fileInputRef}
				type="file"
				multiple
				accept="image/*,video/*,audio/*"
				className="hidden"
				onChange={(event) => {
					void handleUploadFiles(event.target.files);
					event.target.value = "";
				}}
			/>
			<header className="otv-sb-topbar">
				<div className="otv-sb-topbar-left">
					<button
						type="button"
						className="otv-rail-icon-btn"
						disabled={!canGoBack}
						title={t("canvas.storyboard.back")}
						aria-label={t("canvas.storyboard.back")}
						onClick={goBack}
					>
						<span className="icon-[lucide--chevron-left] block size-4" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-rail-icon-btn"
						disabled={!canGoForward}
						title={t("canvas.storyboard.forward")}
						aria-label={t("canvas.storyboard.forward")}
						onClick={goForward}
					>
						<span className="icon-[lucide--chevron-right] block size-4" aria-hidden="true" />
					</button>
					<h2 className="otv-sb-topbar-title">{t("canvas.storyboard.title")}</h2>
				</div>
				<div className="otv-sb-topbar-right">
					{searchOpen || searchQuery ? (
						<div className="otv-sb-search-box">
							<span className="icon-[lucide--search] block size-3.5 shrink-0 text-[var(--otv-text-3)]" aria-hidden="true" />
							<input
								ref={searchInputRef}
								type="text"
								className="otv-sb-search-input"
								value={searchQuery}
								onChange={(event) => setSearchQuery(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Escape") {
										setSearchQuery("");
										setSearchOpen(false);
									}
								}}
								placeholder={t("canvas.storyboard.searchPlaceholder")}
								aria-label={t("canvas.storyboard.searchMedia")}
							/>
							<button
								type="button"
								className="otv-rail-icon-btn"
								aria-label={t("canvas.storyboard.clearSearch")}
								onClick={() => {
									setSearchQuery("");
									setSearchOpen(false);
								}}
							>
								<span className="icon-[lucide--x] block size-3" aria-hidden="true" />
							</button>
						</div>
					) : (
						<button
							type="button"
							className="otv-rail-icon-btn"
							title={t("canvas.storyboard.searchMedia")}
							aria-label={t("canvas.storyboard.searchMedia")}
							onClick={() => {
								setSearchOpen(true);
								window.setTimeout(() => searchInputRef.current?.focus(), 20);
							}}
						>
							<span className="icon-[lucide--search] block size-3.5" aria-hidden="true" />
						</button>
					)}
					<button
						type="button"
						className="otv-rail-icon-btn"
						title={t("canvas.storyboard.inspectTitle")}
						aria-label={t("canvas.storyboard.inspectTitle")}
						aria-expanded={inspectOpen}
						data-testid="storyboard-inspect-toggle"
						onClick={() => setInspectOpen((value) => !value)}
					>
						<span className="icon-[lucide--scan-search] block size-3.5" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="otv-rail-icon-btn"
						title={t("canvas.storyboard.sort")}
						aria-label={t("canvas.storyboard.sort")}
						aria-expanded={sortMenuOpen}
						onClick={() => {
							setSortMenuOpen((value) => !value);
							setAddMenuOpen(false);
						}}
					>
						<span className="icon-[lucide--arrow-up-down] block size-3.5" aria-hidden="true" />
					</button>
					{sortMenuOpen ? (
						<div
							className="otv-popover otv-sb-popover-menu"
							data-testid="storyboard-sort-menu"
							style={{ position: "absolute", top: 40, right: 12, zIndex: 40 }}
						>
							{SORT_OPTIONS.map((option) => (
								<button
									key={option}
									type="button"
									className="otv-sb-menu-item"
									data-testid={`storyboard-sort-${option}`}
									onClick={() => {
										setSortBy(option);
										setSortDirection(option === "newest" ? "desc" : "asc");
										setSortMenuOpen(false);
									}}
								>
									<span>{t(`canvas.storyboard.sort.${option}`)}</span>
									{sortBy === option ? <span className="icon-[lucide--check] block size-3.5" aria-hidden="true" /> : null}
								</button>
							))}
							<button
								type="button"
								className="otv-sb-menu-item"
								data-testid="storyboard-sort-direction"
								onClick={() => setSortDirection((value) => (value === "asc" ? "desc" : "asc"))}
							>
								<span className="otv-sb-menu-item-main">
									<span
										className={
											sortDirection === "asc"
												? "icon-[lucide--arrow-up] block size-3.5"
												: "icon-[lucide--arrow-down] block size-3.5"
										}
										aria-hidden="true"
									/>
									<span>
										{t(
											sortDirection === "asc"
												? "canvas.storyboard.sort.ascending"
												: "canvas.storyboard.sort.descending",
										)}
									</span>
								</span>
							</button>
						</div>
					) : null}
					{onAddNode || onUploadAssets ? (
						<button
							type="button"
							className="otv-rail-icon-btn"
							title={t("canvas.storyboard.createOrUpload")}
							aria-label={t("canvas.storyboard.createOrUpload")}
							aria-expanded={addMenuOpen}
							onClick={() => {
								setAddMenuOpen((value) => !value);
								setSortMenuOpen(false);
							}}
						>
							<span className={uploading ? "icon-[lucide--loader-circle] block size-3.5 animate-spin" : "icon-[lucide--plus] block size-3.5"} aria-hidden="true" />
						</button>
					) : null}
					{addMenuOpen ? (
						<div className="otv-popover otv-sb-popover-menu" style={{ position: "absolute", top: 40, right: 12, zIndex: 40 }}>
							{onUploadAssets ? (
								<button
									type="button"
									className="otv-sb-menu-item"
									onClick={() => {
										setAddMenuOpen(false);
										fileInputRef.current?.click();
									}}
								>
									<span className="otv-sb-menu-item-main">
										<span className="icon-[lucide--upload] block size-3.5" aria-hidden="true" />
										<span>{t("canvas.storyboard.upload")}</span>
									</span>
								</button>
							) : null}
							{onAddNode ? (
								<>
									<button
										type="button"
										className="otv-sb-menu-item"
										onClick={() => {
											setAddMenuOpen(false);
											onAddNode("image-generator");
										}}
									>
										<span className="otv-sb-menu-item-main">
											<span className="icon-[lucide--image] block size-3.5" aria-hidden="true" />
											<span>{t("canvas.storyboard.newImageNode")}</span>
										</span>
									</button>
									<button
										type="button"
										className="otv-sb-menu-item"
										onClick={() => {
											setAddMenuOpen(false);
											onAddNode("video-generator");
										}}
									>
										<span className="otv-sb-menu-item-main">
											<span className="icon-[lucide--video] block size-3.5" aria-hidden="true" />
											<span>{t("canvas.storyboard.newVideoNode")}</span>
										</span>
									</button>
									<button
										type="button"
										className="otv-sb-menu-item"
										onClick={() => {
											setAddMenuOpen(false);
											onAddNode("audio-generator");
										}}
									>
										<span className="otv-sb-menu-item-main">
											<span className="icon-[lucide--mic] block size-3.5" aria-hidden="true" />
											<span>{t("canvas.storyboard.newAudioNode")}</span>
										</span>
									</button>
								</>
							) : null}
						</div>
					) : null}
				</div>
			</header>

			{selectedItem === null ? (
				<div className="otv-sb-overview-wrap">
					<div className="otv-sb-overview">
						<aside className="otv-sb-overview-audio">{renderAudioSection(false)}</aside>
						<main className="otv-sb-overview-media">
							{renderImagesSection(false)}
							{renderVideosSection(false)}
						</main>
						<div className="otv-sb-overview-footer">{backButton}</div>
					</div>
					{inspectOpen ? (
						<aside className="otv-sb-inspect" data-testid="storyboard-inspect-panel">
							<div className="otv-sb-inspect-head">
								<h3 className="otv-sb-inspect-title">{t("canvas.storyboard.inspectTitle")}</h3>
								<button
									type="button"
									className="otv-rail-icon-btn"
									aria-label={t("canvas.storyboard.closePreview")}
									onClick={() => setInspectOpen(false)}
								>
									<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
								</button>
							</div>
							<div className="otv-sb-inspect-stats">
								<span className="otv-sb-inspect-stat">
									{t("canvas.storyboard.inspectGenerators")} {inspectStats.generatorCount}
								</span>
								<span className="otv-sb-inspect-stat">
									{t("canvas.storyboard.inspectWithMedia")} {inspectStats.mediaCount}
								</span>
								<span className="otv-sb-inspect-stat">
									{t("canvas.storyboard.inspectFailed")} {inspectStats.failedCount}
								</span>
								<span className="otv-sb-inspect-stat">
									{t("canvas.storyboard.inspectClips")} {inspectStats.clipCount}
								</span>
								<span className="otv-sb-inspect-stat">
									{t("canvas.storyboard.inspectSubtitles")} {inspectStats.subtitleCount}
								</span>
							</div>
							{inspectStats.ready ? (
								<p className="otv-sb-inspect-ready" data-testid="storyboard-inspect-ready">
									{t("canvas.storyboard.inspectReady")}
								</p>
							) : (
								<div className="otv-sb-inspect-pending">
									<div className="otv-sb-inspect-head">
										<h4>{t("canvas.storyboard.inspectPending")}</h4>
									</div>
									{inspectStats.idleWithoutMedia.length > 0 ? (
										<div className="otv-sb-inspect-group">
											<span className="otv-sb-consistency-label">
												{t("canvas.storyboard.inspectEmptyGenerators")}
											</span>
											{inspectStats.idleWithoutMedia.map((node) => (
												<div key={node.id} className="otv-sb-inspect-item">
													<span className="otv-sb-inspect-item-title">
														{node.name?.trim() || t(`node.kind.${node.kind}`)}
													</span>
													{onFocusNode ? (
														<button
															type="button"
															className="otv-sb-back-pill"
															onClick={() => onFocusNode(node.id)}
														>
															{t("canvas.storyboard.inspectLocate")}
														</button>
													) : null}
												</div>
											))}
										</div>
									) : null}
									{inspectStats.failedNodes.length > 0 ? (
										<div className="otv-sb-inspect-group">
											<span className="otv-sb-consistency-label">
												{t("canvas.storyboard.inspectFailedNodes")}
											</span>
											{inspectStats.failedNodes.map((node) => (
												<div key={node.id} className="otv-sb-inspect-item">
													<span className="otv-sb-inspect-item-title">
														{node.name?.trim() || t(`node.kind.${node.kind}`)}
														<span className="otv-sb-inspect-item-meta">
															{t("canvas.storyboard.statusFailed")}
														</span>
													</span>
													{onFocusNode ? (
														<button
															type="button"
															className="otv-sb-back-pill"
															onClick={() => onFocusNode(node.id)}
														>
															{t("canvas.storyboard.inspectLocate")}
														</button>
													) : null}
												</div>
											))}
										</div>
									) : null}
									{inspectStats.unusedVideos.length > 0 ? (
										<div className="otv-sb-inspect-group">
											<span className="otv-sb-consistency-label">
												{t("canvas.storyboard.inspectUnusedVideos")}
											</span>
											{inspectStats.unusedVideos.map((item) => (
												<div key={item.id} className="otv-sb-inspect-item">
													<span className="otv-sb-inspect-item-title" title={itemTitle(item)}>
														{itemTitle(item)}
													</span>
													<button
														type="button"
														className="otv-sb-back-pill"
														onClick={() => navigateSelection(item.id)}
													>
														{t("canvas.storyboard.inspectOpen")}
													</button>
												</div>
											))}
										</div>
									) : null}
								</div>
							)}
							<section className="otv-sb-inspect-section">
								<div className="otv-sb-inspect-head">
									<h4 className="otv-sb-inspect-title">{t("canvas.storyboard.consistencyTitle")}</h4>
									{consistencyMessage ? (
										<span className="otv-sb-inspect-meta" data-testid="storyboard-consistency-message">
											{consistencyMessage}
										</span>
									) : null}
								</div>
								{consistencyChips.length > 0 ? (
									<div className="otv-sb-inspect-chips">
										{consistencyChips.map((chip) => (
											<span key={chip} className="otv-sb-inspect-chip" title={chip}>{chip}</span>
										))}
									</div>
								) : (
									<p className="otv-sb-inspect-meta">{t("canvas.storyboard.consistencyEmpty")}</p>
								)}
								<div className="otv-sb-consistency-form">
									<div className="otv-sb-consistency-field">
										<span className="otv-sb-consistency-label">{t("canvas.storyboard.consistencyAspect")}</span>
										<div className="otv-sb-filter-pills" role="group" aria-label={t("canvas.storyboard.consistencyAspect")}>
											{["16:9", "9:16", "1:1", "4:3"].map((ratio) => (
												<button
													key={ratio}
													type="button"
													className={`otv-sb-filter-pill${consistencyAspect === ratio ? " active" : ""}`}
													aria-pressed={consistencyAspect === ratio}
													onClick={() => setConsistencyAspect(ratio)}
												>
													{ratio}
												</button>
											))}
										</div>
									</div>
									<label className="otv-sb-consistency-field">
										<span className="otv-sb-consistency-label">{t("canvas.storyboard.consistencyModel")}</span>
										<select
											className="otv-sb-consistency-select"
											data-testid="storyboard-consistency-model"
											aria-label={t("canvas.storyboard.consistencyModel")}
											value={consistencyModelKey}
											onChange={(event) => setConsistencyModelKey(event.target.value)}
										>
											<option value="">{t("canvas.storyboard.consistencyKeepModel")}</option>
											{modelOptions.map((option) => (
												<option key={option.key} value={option.key}>
													{option.modelId}
												</option>
											))}
										</select>
									</label>
									<button
										type="button"
										className="otv-sb-inspect-action"
										data-testid="storyboard-apply-consistency"
										disabled={!canApplyConsistency}
										onClick={() => void applyConsistency()}
									>
										<span className="icon-[lucide--lock] block size-3.5" aria-hidden="true" />
										{t("canvas.storyboard.consistencyApply")}
									</button>
								</div>
							</section>
							<div className="otv-sb-inspect-actions">
								<button
									type="button"
									className={`otv-sb-inspect-toggle${includeSubtitles ? " active" : ""}`}
									aria-pressed={includeSubtitles}
									data-testid="storyboard-include-subtitles"
									onClick={() => setIncludeSubtitles((value) => !value)}
								>
									<span className="icon-[lucide--captions] block size-3.5" aria-hidden="true" />
									{t("canvas.storyboard.includeSubtitles")}
								</button>
								<button
									type="button"
									className="otv-sb-inspect-action"
									data-testid="storyboard-render-final"
									disabled={!canRenderStoryboard || renderingFinal}
									onClick={() => void renderStoryboard()}
								>
									<span
										className={
											renderingFinal
												? "icon-[lucide--loader-circle] block size-3.5 animate-spin"
												: "icon-[lucide--clapperboard] block size-3.5"
										}
										aria-hidden="true"
									/>
									{t(renderingFinal ? "canvas.storyboard.rendering" : "canvas.storyboard.renderFinal")}
								</button>
							</div>
						</aside>
					) : null}
				</div>
			) : (
				<div className="otv-sb-split">
					<aside className="otv-sb-rail">
						<div className="otv-sb-rail-scroll">
							{renderAudioSection(true)}
							{renderImagesSection(true)}
							{renderVideosSection(true)}
						</div>
						<div className="otv-sb-rail-footer">{backButton}</div>
					</aside>
					<main className="otv-sb-detail">
						<div className="otv-sb-detail-header">
							<div className="otv-sb-detail-title-wrap">
								{selectedItem.nodeId && onRenameNode ? (
									<input
										type="text"
										className="otv-sb-detail-title-input"
										data-testid="storyboard-title-input"
										value={titleDraft}
										onChange={(event) => setTitleDraft(event.target.value)}
										onBlur={commitTitle}
										onKeyDown={(event) => {
											if (event.key === "Enter") event.currentTarget.blur();
											if (event.key === "Escape") {
												setTitleDraft(selectedItem.title);
												event.currentTarget.blur();
											}
										}}
										aria-label={t("canvas.storyboard.nodeTitle")}
									/>
								) : (
									<span className="otv-sb-detail-title-text" title={selectedTitle}>{selectedTitle}</span>
								)}
								{selectedSubtitle ? (
									<span className="otv-sb-detail-subtitle" data-testid="storyboard-detail-subtitle">
										{selectedSubtitle}
									</span>
								) : null}
							</div>
							<div className="otv-sb-detail-actions">
								{selectedItem.nodeId && onFocusNode ? (
									<button
										type="button"
										className="otv-rail-icon-btn"
										title={t("canvas.storyboard.locate")}
										aria-label={t("canvas.storyboard.locate")}
										onClick={() => onFocusNode(selectedItem.nodeId!)}
									>
										<span className="icon-[lucide--crosshair] block size-4" aria-hidden="true" />
									</button>
								) : null}
								{selectedItem.previewUrl && selectedItem.kind !== "audio" ? (
									<button
										type="button"
										className="otv-rail-icon-btn"
										title={t("canvas.storyboard.expandPreview")}
										aria-label={t("canvas.storyboard.expandPreview")}
										onClick={() =>
											setLightbox({
												url: selectedItem.previewUrl,
												kind: selectedItem.kind === "video" ? "video" : "image",
												title: selectedTitle,
											})
										}
									>
										<span className="icon-[lucide--zoom-in] block size-4" aria-hidden="true" />
									</button>
								) : null}
								{selectedItem.previewUrl ? (
									<a
										href={selectedItem.previewUrl}
										download={selectedTitle}
										className="otv-rail-icon-btn"
										title={t("canvas.storyboard.download")}
										aria-label={t("canvas.storyboard.download")}
									>
										<span className="icon-[lucide--download] block size-4" aria-hidden="true" />
									</a>
								) : null}
								<button
									type="button"
									className="otv-rail-icon-btn"
									title={t("canvas.storyboard.moreActions")}
									aria-label={t("canvas.storyboard.moreActions")}
									aria-expanded={moreMenuOpen}
									data-testid="storyboard-more-btn"
									onClick={() => setMoreMenuOpen((value) => !value)}
								>
									<span className="icon-[lucide--more-horizontal] block size-4" aria-hidden="true" />
								</button>
								{moreMenuOpen ? (
									<div
										className="otv-popover otv-sb-popover-menu"
										data-testid="storyboard-more-menu"
										style={{ position: "absolute", top: 36, right: 0, zIndex: 40 }}
									>
										{selectedItem.nodeId && onFocusNode ? (
											<button
												type="button"
												className="otv-sb-menu-item"
												onClick={() => {
													setMoreMenuOpen(false);
													onFocusNode(selectedItem.nodeId!);
												}}
											>
												<span className="otv-sb-menu-item-main">
													<span className="icon-[lucide--crosshair] block size-3.5" aria-hidden="true" />
													<span>{t("canvas.storyboard.menu.locate")}</span>
												</span>
											</button>
										) : null}
										{selectedItem.previewUrl ? (
											<a
												href={selectedItem.previewUrl}
												download={selectedTitle}
												className="otv-sb-menu-item"
												onClick={() => setMoreMenuOpen(false)}
											>
												<span className="otv-sb-menu-item-main">
													<span className="icon-[lucide--download] block size-3.5" aria-hidden="true" />
													<span>{t("canvas.storyboard.menu.download")}</span>
												</span>
											</a>
										) : null}
										{selectedItem.nodeId && onDuplicateNode ? (
											<button
												type="button"
												className="otv-sb-menu-item"
												onClick={() => {
													setMoreMenuOpen(false);
													onDuplicateNode(selectedItem.nodeId!);
												}}
											>
												<span className="otv-sb-menu-item-main">
													<span className="icon-[lucide--copy] block size-3.5" aria-hidden="true" />
													<span>{t("canvas.storyboard.menu.duplicate")}</span>
												</span>
											</button>
										) : null}
										{selectedItem.nodeId && onDeleteNode ? (
											<button
												type="button"
												className="otv-sb-menu-item danger"
												onClick={() => {
													setMoreMenuOpen(false);
													onDeleteNode(selectedItem.nodeId!);
													navigateSelection(null);
												}}
											>
												<span className="otv-sb-menu-item-main">
													<span className="icon-[lucide--trash-2] block size-3.5" aria-hidden="true" />
													<span>{t("canvas.storyboard.menu.delete")}</span>
												</span>
											</button>
										) : null}
									</div>
								) : null}
								<button
									type="button"
									className="otv-rail-icon-btn"
									title={t("canvas.storyboard.closePreview")}
									aria-label={t("canvas.storyboard.closePreview")}
									onClick={() => navigateSelection(null)}
								>
									<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
								</button>
							</div>
						</div>
						<div className="otv-sb-detail-body">
							<div className="otv-sb-preview-stage">
								{selectedItem.kind === "audio" ? (
									<StoryboardAudioStage
										audioUrl={selectedItem.previewUrl}
										title={selectedTitle}
										durationHint={selectedItem.durationSec}
										status={selectedItem.status}
									/>
								) : (
									<div className="otv-sb-visual-stage">
										{selectedItem.kind === "video" ? (
											selectedItem.previewUrl ? (
												<video src={selectedItem.previewUrl} controls playsInline className="otv-sb-visual-video" />
											) : (
												<div className="otv-sb-visual-empty">
													<span
														className={
															selectedBusy
																? "icon-[lucide--loader-circle] block size-6 animate-spin text-[var(--otv-text-3)]"
																: selectedQueued
																	? "icon-[lucide--clock] block size-6 text-[var(--otv-text-3)]"
																	: "icon-[lucide--film] block size-6 text-[var(--otv-text-3)]"
														}
														aria-hidden="true"
													/>
													<span>
														{selectedQueued
															? t("canvas.storyboard.queued")
															: selectedBusy
																? t("canvas.storyboard.generating")
																: t("canvas.storyboard.emptyVideo")}
													</span>
												</div>
											)
										) : selectedItem.previewUrl ? (
											<img
												src={selectedItem.previewUrl}
												alt={selectedTitle}
												className="otv-sb-visual-img"
												onClick={() =>
													setLightbox({ url: selectedItem.previewUrl, kind: "image", title: selectedTitle })
												}
											/>
										) : (
											<div className="otv-sb-visual-empty">
												<span
													className={
														selectedBusy
															? "icon-[lucide--loader-circle] block size-6 animate-spin text-[var(--otv-text-3)]"
															: selectedQueued
																? "icon-[lucide--clock] block size-6 text-[var(--otv-text-3)]"
																: "icon-[lucide--image] block size-6 text-[var(--otv-text-3)]"
													}
													aria-hidden="true"
												/>
												<span>
													{selectedQueued
														? t("canvas.storyboard.queued")
														: selectedBusy
															? t("canvas.storyboard.generating")
															: t("canvas.storyboard.emptyImage")}
												</span>
											</div>
										)}
										{selectedBusy && selectedItem.previewUrl ? (
											<div className="otv-sb-generating-overlay" role="status">
												{selectedQueued ? (
													<>
														<span className="icon-[lucide--clock] block size-3" aria-hidden="true" />
														<span>{t("canvas.storyboard.queued")}</span>
													</>
												) : (
													<>
														<span className="icon-[lucide--loader-circle] block size-3 animate-spin" aria-hidden="true" />
														<span>{t("canvas.storyboard.generating")}</span>
													</>
												)}
											</div>
										) : null}
									</div>
								)}
							</div>
							{selectedItem.status === "failed" ? (
								<div className="otv-sb-status-banner" role="alert">
									{t("canvas.storyboard.statusFailed")}
								</div>
							) : null}
						</div>
					</main>
				</div>
			)}
			{lightbox ? (
				<MediaLightbox url={lightbox.url} kind={lightbox.kind} title={lightbox.title} onClose={() => setLightbox(null)} />
			) : null}
		</div>
	);
}
