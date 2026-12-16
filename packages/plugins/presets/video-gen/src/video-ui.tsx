import type {
	CardDescriptor,
	PluginCardProps,
	PluginContext,
	PluginPendingToolCall,
	PluginPreviewFileRef,
} from "@astravia-org/plugin-sdk";
import { useActiveConversation, usePromptAttachment, useTranslation } from "@astravia-org/plugin-sdk";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PluginVideoRef, VideoRepository } from "./video-repository";

export const VIDEO_PREVIEW_CARD_TYPE = "video-gen:preview";

interface VideoCardPayload {
	videos?: PluginVideoRef[];
	editingVideoId?: string;
}

let pluginCtx: PluginContext | null = null;
let videoRepository: VideoRepository | null = null;
const lineageCache = new Map<string, PluginVideoRef[]>();

export function setVideoUiRuntime(ctx: PluginContext, repository: VideoRepository): void {
	pluginCtx = ctx;
	videoRepository = repository;
}

function extensionForMime(mimeType: string | undefined): string {
	const subtype = (mimeType ?? "video/mp4").split("/")[1]?.split(";")[0]?.trim().toLowerCase();
	if (subtype === "quicktime") return "mov";
	if (subtype === "webm") return "webm";
	if (subtype === "ogg") return "ogv";
	return subtype || "mp4";
}

function toPreviewRef(ref: PluginVideoRef): PluginPreviewFileRef {
	return {
		url: ref.url,
		name: `${ref.id}.${extensionForMime(ref.mimeType)}`,
		...(ref.mimeType ? { mimeType: ref.mimeType } : {}),
	};
}

function previewVideo(ref: PluginVideoRef, group?: PluginVideoRef[]): void {
	const refs = group && group.length > 0 ? group : [ref];
	pluginCtx?.ui.previewFile(toPreviewRef(ref), refs.map(toPreviewRef));
}

async function downloadVideo(ref: PluginVideoRef): Promise<void> {
	const response = await fetch(ref.url);
	const blob = await response.blob();
	const objectUrl = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = objectUrl;
	anchor.download = `${ref.id}.${extensionForMime(ref.mimeType)}`;
	document.body.append(anchor);
	anchor.click();
	anchor.remove();
	URL.revokeObjectURL(objectUrl);
}

async function copyVideoLink(ref: PluginVideoRef): Promise<void> {
	if (!navigator.clipboard?.writeText) throw new Error("Clipboard is unavailable");
	await navigator.clipboard.writeText(ref.url);
}

function useLineage(videoId: string | undefined): PluginVideoRef[] {
	const [lineage, setLineage] = useState<PluginVideoRef[]>(() =>
		videoId ? (lineageCache.get(videoId) ?? []) : [],
	);
	const { isStreaming } = useActiveConversation();
	useEffect(() => {
		if (!videoId || !videoRepository) {
			setLineage([]);
			return;
		}
		const cached = lineageCache.get(videoId);
		if (cached) setLineage(cached);
		let cancelled = false;
		void videoRepository
			.lineage(videoId)
			.then((refs) => {
				const next = refs.length > 0 ? refs : [];
				lineageCache.set(videoId, next);
				if (!cancelled) setLineage(next);
			})
			.catch(() => {
				if (!cancelled && !cached) setLineage([]);
			});
		return () => {
			cancelled = true;
		};
	}, [videoId, isStreaming]);
	return lineage;
}

function cachedRootId(sourceVideoId: string): string | undefined {
	return lineageCache.get(sourceVideoId)?.[0]?.rootId;
}

// ─── Icons ───

const stroke = {
	fill: "none",
	stroke: "currentColor",
	strokeWidth: 1.7,
	strokeLinecap: "round",
	strokeLinejoin: "round",
} as const;

function IconVideo({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" {...stroke} className={className}>
			<rect x="3" y="5" width="18" height="14" rx="3" />
			<path d="M10 9.5v5l4.5-2.5Z" />
		</svg>
	);
}

function IconEdit({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" {...stroke} className={className}>
			<path d="M12 20h9" />
			<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
		</svg>
	);
}

function IconDownload({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" {...stroke} className={className}>
			<path d="M12 3v12" />
			<path d="M7 11l5 5 5-5" />
			<path d="M5 21h14" />
		</svg>
	);
}

function IconCopy({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" {...stroke} className={className}>
			<rect x="9" y="9" width="12" height="12" rx="2.5" />
			<path d="M6 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V6" />
		</svg>
	);
}

function IconCheck({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" {...stroke} className={className}>
			<path d="M4 12.5l5 5L20 6.5" />
		</svg>
	);
}

function IconRefresh({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" {...stroke} className={className}>
			<path d="M21 12a9 9 0 1 1-2.64-6.36" />
			<path d="M21 3v5h-5" />
		</svg>
	);
}

function IconChevron({ className, dir }: { className?: string; dir: "left" | "right" }) {
	return (
		<svg viewBox="0 0 24 24" {...stroke} className={className}>
			<path d={dir === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
		</svg>
	);
}

// ─── Shared UI ───

const subtleBorder = "color-mix(in srgb, var(--foreground) 10%, transparent)";

function IconButton({
	icon,
	title,
	onClick,
}: {
	icon: ReactNode;
	title: string;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			title={title}
			aria-label={title}
			onClick={onClick}
			className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-lg text-white/90 backdrop-blur-md transition-colors hover:text-white"
			style={{ background: "color-mix(in srgb, black 42%, transparent)" }}
			onMouseEnter={(e) => {
				e.currentTarget.style.background = "color-mix(in srgb, black 58%, transparent)";
			}}
			onMouseLeave={(e) => {
				e.currentTarget.style.background = "color-mix(in srgb, black 42%, transparent)";
			}}
		>
			<span className="h-3.5 w-3.5">{icon}</span>
		</button>
	);
}

const SKELETON_BLOBS: { left: string; top: string; w: string; h: string; rotate: number; color: string }[] = [
	{ left: "-15%", top: "-20%", w: "75%", h: "75%", rotate: -8, color: "var(--primary)" },
	{ left: "55%", top: "-15%", w: "70%", h: "70%", rotate: 12, color: "var(--accent)" },
	{ left: "-10%", top: "55%", w: "70%", h: "75%", rotate: 18, color: "var(--ring)" },
	{ left: "45%", top: "50%", w: "75%", h: "70%", rotate: -14, color: "var(--chart-2)" },
	{ left: "25%", top: "20%", w: "55%", h: "60%", rotate: 6, color: "var(--chart-4)" },
];

export function VideoGenerationSkeleton({
	className = "aspect-video w-full max-w-[360px]",
}: {
	className?: string;
}) {
	const { t } = useTranslation();
	return (
		<div
			className={`videogen-fade-in relative shrink-0 overflow-hidden rounded-2xl border ${className}`}
			style={{ borderColor: subtleBorder, background: "var(--background)" }}
		>
			<div className="absolute inset-0 flex items-center justify-center">
				<div className="videogen-blob-spin relative aspect-square w-[180%]" style={{ filter: "blur(26px) saturate(120%)" }}>
					{SKELETON_BLOBS.map((b, i) => (
						<div
							key={i}
							className="absolute"
							style={{ left: b.left, top: b.top, width: b.w, height: b.h, transform: `rotate(${b.rotate}deg)` }}
						>
							<div
								className="videogen-blob-ripple h-full w-full rounded-full"
								style={{
									background: b.color,
									animationDuration: `${5 + i * 1.3}s`,
									animationDelay: `${i * -1.7}s`,
								}}
							/>
						</div>
					))}
				</div>
			</div>
			<div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5">
				<div className="videogen-pulse text-white" style={{ filter: "drop-shadow(0 1px 3px rgba(0,0,0,0.35))" }}>
					<span className="icon-[solar--video-frame-play-horizontal-linear] block h-9 w-9" />
				</div>
				<span className="text-[11px] font-medium tracking-wide text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.4)" }}>
					{t("ui.videoSkeleton.processing")}
				</span>
			</div>
		</div>
	);
}

// ─── Swiper ───

const SWIPER_ITEM = "h-56";

export function VideoSwiperItem({
	ref,
	group,
	attached,
	onEdit,
}: {
	ref: PluginVideoRef;
	group: PluginVideoRef[];
	attached: boolean;
	onEdit: (ref: PluginVideoRef) => void;
}) {
	const [hover, setHover] = useState(false);
	const [copied, setCopied] = useState(false);
	const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const { t } = useTranslation();
	useEffect(() => () => {
		if (copiedTimer.current) clearTimeout(copiedTimer.current);
	}, []);

	const onCopy = (): void => {
		void copyVideoLink(ref)
			.then(() => {
				setCopied(true);
				if (copiedTimer.current) clearTimeout(copiedTimer.current);
				copiedTimer.current = setTimeout(() => setCopied(false), 1600);
			})
			.catch((error: unknown) => {
				pluginCtx?.ui.notify({ message: t("ui.copy.failed"), error });
			});
	};

	return (
		<div
			onPointerEnter={() => setHover(true)}
			onPointerLeave={() => setHover(false)}
			className={`relative shrink-0 overflow-hidden rounded-xl ${attached ? "border-2" : "border"}`}
			style={{
				borderColor: attached ? "var(--primary)" : subtleBorder,
				boxShadow: attached ? "0 0 0 3px color-mix(in srgb, var(--primary) 28%, transparent)" : undefined,
			}}
		>
			<button
				type="button"
				title={t("ui.action.preview")}
				aria-label={t("ui.action.preview")}
				onClick={() => previewVideo(ref, group)}
				className="relative block cursor-zoom-in bg-black"
			>
				<video
					src={ref.url}
					muted
					playsInline
					preload="metadata"
					aria-label={t("ui.alt.generatedVideo")}
					className={`pointer-events-none block w-auto max-w-[320px] bg-black object-contain ${SWIPER_ITEM}`}
				/>
				<span
					aria-hidden
					className="pointer-events-none absolute inset-0 flex items-center justify-center text-white/90"
					style={{ filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.55))" }}
				>
					<span className="icon-[solar--play-circle-bold] block h-9 w-9" />
				</span>
			</button>
			<div
				className="absolute right-1.5 top-1.5 z-10 flex items-center gap-1.5"
				style={{ opacity: hover ? 1 : 0, pointerEvents: hover ? "auto" : "none", transition: "opacity 150ms" }}
			>
				<IconButton icon={<IconEdit className="h-3.5 w-3.5" />} title={t("ui.action.edit")} onClick={() => onEdit(ref)} />
				<IconButton
					icon={copied ? <IconCheck className="h-3.5 w-3.5" /> : <IconCopy className="h-3.5 w-3.5" />}
					title={copied ? t("ui.copy.done") : t("ui.action.copy")}
					onClick={onCopy}
				/>
				<IconButton
					icon={<IconDownload className="h-3.5 w-3.5" />}
					title={t("ui.action.download")}
					onClick={() => void downloadVideo(ref)}
				/>
			</div>
		</div>
	);
}

export function VideoSwiper({
	versions,
	leadingSkeleton,
	attachedId,
	onEdit,
}: {
	versions: PluginVideoRef[];
	leadingSkeleton: boolean;
	attachedId: string | null;
	onEdit: (ref: PluginVideoRef) => void;
}) {
	const ordered = useMemo(() => [...versions].reverse(), [versions]);
	const scrollRef = useRef<HTMLDivElement>(null);
	const [canPrev, setCanPrev] = useState(false);
	const [canNext, setCanNext] = useState(false);

	const measure = (): void => {
		const el = scrollRef.current;
		if (!el) return;
		setCanPrev(el.scrollLeft > 1);
		setCanNext(el.scrollLeft < el.scrollWidth - el.clientWidth - 1);
	};

	useEffect(() => {
		measure();
		scrollRef.current?.scrollTo?.({ left: 0, behavior: "smooth" });
	}, [ordered.length, leadingSkeleton]);

	useEffect(() => {
		const onResize = (): void => measure();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const scrollByView = (dir: -1 | 1): void => {
		const el = scrollRef.current;
		el?.scrollBy?.({ left: dir * el.clientWidth, behavior: "smooth" });
	};

	const [hover, setHover] = useState(false);
	return (
		<div className="relative" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
			<div
				ref={scrollRef}
				onScroll={measure}
				className="videogen-swiper flex gap-2 overflow-x-auto scroll-smooth"
			>
				{leadingSkeleton && <VideoGenerationSkeleton className={`aspect-video ${SWIPER_ITEM}`} />}
				{ordered.map((ref) => (
					<VideoSwiperItem
						key={ref.id}
						ref={ref}
						group={ordered}
						attached={ref.id === attachedId}
						onEdit={onEdit}
					/>
				))}
			</div>
			{canPrev && (
				<>
					<EdgeFade dir="left" />
					<ArrowButton dir="left" visible={hover} onClick={() => scrollByView(-1)} />
				</>
			)}
			{canNext && (
				<>
					<EdgeFade dir="right" />
					<ArrowButton dir="right" visible={hover} onClick={() => scrollByView(1)} />
				</>
			)}
		</div>
	);
}

function EdgeFade({ dir }: { dir: "left" | "right" }) {
	return (
		<div
			aria-hidden
			className={`pointer-events-none absolute inset-y-0 z-[5] w-12 ${dir === "left" ? "left-0" : "right-0"}`}
			style={{
				background: `linear-gradient(to ${dir === "left" ? "right" : "left"}, var(--background), transparent)`,
			}}
		/>
	);
}

function ArrowButton({ dir, visible, onClick }: { dir: "left" | "right"; visible: boolean; onClick: () => void }) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			onClick={onClick}
			title={dir === "left" ? t("ui.swiper.prev") : t("ui.swiper.next")}
			aria-label={dir === "left" ? t("ui.swiper.prev") : t("ui.swiper.next")}
			className={`absolute top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-white/90 backdrop-blur-md transition-all hover:text-white ${dir === "left" ? "left-0" : "right-0"}`}
			style={{
				background: "color-mix(in srgb, black 48%, transparent)",
				opacity: visible ? 1 : 0,
				pointerEvents: visible ? "auto" : "none",
			}}
		>
			<IconChevron dir={dir} className="h-4 w-4" />
		</button>
	);
}

// ─── Message card ───

export function VideoPreviewCard({ descriptor, pending }: PluginCardProps) {
	const { t } = useTranslation();
	const payload = (descriptor.payload ?? {}) as VideoCardPayload;
	const refs = payload.videos;
	const editingVideoId = payload.editingVideoId;
	const baseId = editingVideoId ?? refs?.[0]?.id;
	const lineage = useLineage(baseId);
	const attachedId = usePromptAttachment()?.id ?? null;
	const versions = lineage.length > 0 ? lineage : (refs ?? []);

	const onEdit = (ref: PluginVideoRef): void => {
		pluginCtx?.ui.setPromptAttachment(
			ref.id === attachedId
				? null
				: {
						id: ref.id,
						label: t("ui.action.edit"),
						icon: "icon-[solar--video-frame-play-horizontal-linear]",
						instructions: [
							`The user selected video id ${ref.id} for editing. ` +
								`Call generate_video with sourceVideoId="${ref.id}" and the user's requested change. ` +
								"Do not call generate_video without that source video and do not answer with text only.",
						],
					},
		);
	};

	if (pending && editingVideoId) {
		return (
			<div className="flex flex-col gap-2 py-1">
				<VideoSwiper versions={versions} leadingSkeleton attachedId={attachedId} onEdit={onEdit} />
			</div>
		);
	}
	if (pending) {
		return (
			<div className="py-1">
				<VideoGenerationSkeleton />
			</div>
		);
	}
	if (versions.length === 0) return null;

	return (
		<div className="flex flex-col gap-2 py-1">
			<VideoSwiper versions={versions} leadingSkeleton={false} attachedId={attachedId} onEdit={onEdit} />
		</div>
	);
}

export function pendingVideoPreviewCard(toolCall: PluginPendingToolCall): CardDescriptor | null {
	if (toolCall.toolName !== "generate_video") return null;
	if (typeof toolCall.args.sourceVideoId === "string") {
		const sourceId = toolCall.args.sourceVideoId;
		const key = cachedRootId(sourceId);
		return {
			type: VIDEO_PREVIEW_CARD_TYPE,
			...(key ? { key } : {}),
			payload: { editingVideoId: sourceId },
		};
	}
	return { type: VIDEO_PREVIEW_CARD_TYPE, payload: {} };
}

// ─── Activity tab: 生视频历史 ───

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function sessionIdFromPath(sessionPath: string | null): string | undefined {
	return sessionPath?.match(UUID_RE)?.[0];
}

const STACK_VISIBLE = 4;
const ITEM_MAX = 96;
const GRID_GAP = 8;
const MIN_COLS = 4;

function useGridMetrics(): { ref: React.RefObject<HTMLDivElement | null>; cols: number; item: number } {
	const ref = useRef<HTMLDivElement>(null);
	const [m, setM] = useState({ cols: MIN_COLS, item: ITEM_MAX });
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const compute = (): void => {
			const w = el.clientWidth;
			if (!w) return;
			const cols = Math.max(MIN_COLS, Math.floor((w + GRID_GAP) / (ITEM_MAX + GRID_GAP)));
			const item = (w - GRID_GAP * (cols - 1)) / cols;
			setM((prev) => (prev.cols === cols && Math.abs(prev.item - item) < 0.5 ? prev : { cols, item }));
		};
		compute();
		const ro = new ResizeObserver(compute);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	return { ref, ...m };
}

function VideoThumb({
	videoRef,
	group,
	size,
	overlap,
	offset,
	attached,
}: {
	videoRef: PluginVideoRef;
	group: PluginVideoRef[];
	size: number;
	overlap: number;
	offset: number;
	attached: boolean;
}) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			title={t("ui.action.preview")}
			aria-label={t("ui.action.preview")}
			onClick={() => previewVideo(videoRef, group)}
			className="videogen-fade-in relative shrink-0 cursor-zoom-in overflow-hidden rounded-lg border transition-transform hover:-translate-y-0.5"
			style={{
				height: size,
				width: size,
				marginLeft: offset > 0 ? -overlap : 0,
				zIndex: 10 - offset,
				borderColor: attached ? "var(--primary)" : subtleBorder,
				boxShadow: attached
					? "0 0 0 2px color-mix(in srgb, var(--primary) 32%, transparent)"
					: "0 1px 4px color-mix(in srgb, black 22%, transparent)",
				background: "var(--background)",
			}}
		>
			<video
				src={videoRef.url}
				muted
				playsInline
				preload="metadata"
				aria-label={t("ui.alt.generatedVideo")}
				className="pointer-events-none h-full w-full object-cover"
			/>
			<span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center text-white/90">
				<span className="icon-[solar--play-circle-bold] block h-5 w-5" />
			</span>
		</button>
	);
}

function PlusTile({
	videoRef,
	group,
	n,
	size,
	overlap,
	onClick,
}: {
	videoRef: PluginVideoRef;
	group: PluginVideoRef[];
	n: number;
	size: number;
	overlap: number;
	onClick: () => void;
}) {
	const { t } = useTranslation();
	return (
		<div
			className="videogen-fade-in relative shrink-0 overflow-hidden rounded-lg border transition-transform hover:-translate-y-0.5"
			style={{
				height: size,
				width: size,
				marginLeft: -overlap,
				zIndex: 1,
				borderColor: subtleBorder,
				boxShadow: "0 1px 4px color-mix(in srgb, black 22%, transparent)",
				background: "var(--background)",
			}}
		>
			<button
				type="button"
				title={t("ui.action.preview")}
				aria-label={t("ui.action.preview")}
				onClick={() => previewVideo(videoRef, group)}
				className="absolute inset-0 block h-full w-full cursor-zoom-in"
			>
				<video
					src={videoRef.url}
					muted
					playsInline
					preload="metadata"
					className="pointer-events-none h-full w-full object-cover"
				/>
			</button>
			<button
				type="button"
				title={t("ui.action.expandAll")}
				aria-label={t("ui.action.expandAll")}
				onClick={onClick}
				className="absolute inset-0 flex items-center justify-center text-[13px] font-semibold text-white backdrop-blur-[1px]"
				style={{ background: "color-mix(in srgb, black 52%, transparent)" }}
			>
				+{n}
			</button>
		</div>
	);
}

function GridItem({
	videoRef,
	group,
	attached,
}: {
	videoRef: PluginVideoRef;
	group: PluginVideoRef[];
	attached: boolean;
}) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			title={t("ui.action.preview")}
			aria-label={t("ui.action.preview")}
			onClick={() => previewVideo(videoRef, group)}
			className={`videogen-fade-in relative aspect-square cursor-zoom-in overflow-hidden rounded-lg ${attached ? "border-2" : "border"}`}
			style={{
				borderColor: attached ? "var(--primary)" : subtleBorder,
				boxShadow: attached ? "0 0 0 2px color-mix(in srgb, var(--primary) 28%, transparent)" : undefined,
				background: "var(--background)",
			}}
		>
			<video
				src={videoRef.url}
				muted
				playsInline
				preload="metadata"
				aria-label={t("ui.alt.generatedVideo")}
				className="pointer-events-none h-full w-full object-cover"
			/>
			<span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center text-white/90">
				<span className="icon-[solar--play-circle-bold] block h-6 w-6" />
			</span>
		</button>
	);
}

export function VideoStackedGroup({
	versions,
	label,
	attachedId,
}: {
	versions: PluginVideoRef[];
	label: string;
	attachedId: string | null;
}) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	const ordered = useMemo(() => [...versions].reverse(), [versions]);
	const hasMore = ordered.length > STACK_VISIBLE;
	const visible = hasMore ? ordered.slice(0, STACK_VISIBLE) : ordered;
	const extra = ordered.length - STACK_VISIBLE;
	const { ref, cols, item } = useGridMetrics();
	const overlap = hasMore ? Math.round(item * 0.34) : 0;

	return (
		<div ref={ref} className="flex flex-col gap-1.5">
			<div className="flex items-center justify-between px-0.5">
				<span className="text-[11px] font-medium" style={{ color: "var(--muted-foreground)" }}>
					{label}
				</span>
				<button
					type="button"
					onClick={() => setExpanded((e) => !e)}
					className="text-[11px] transition-colors hover:text-foreground"
					style={{ color: "var(--muted-foreground)" }}
				>
					{expanded ? t("ui.stack.collapse") : t("ui.stack.count", { count: ordered.length })}
				</button>
			</div>
			{expanded ? (
				<div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: GRID_GAP }}>
					{ordered.map((ref) => (
						<GridItem key={ref.id} videoRef={ref} group={ordered} attached={ref.id === attachedId} />
					))}
				</div>
			) : (
				<div className="flex items-center pt-0.5" style={{ gap: hasMore ? 0 : GRID_GAP }}>
					{visible.map((ref, i) => (
						<VideoThumb
							key={ref.id}
							videoRef={ref}
							group={ordered}
							size={item}
							overlap={overlap}
							offset={i}
							attached={ref.id === attachedId}
						/>
					))}
					{hasMore && (
						<PlusTile
							videoRef={ordered[STACK_VISIBLE]!}
							group={ordered}
							n={extra}
							size={item}
							overlap={overlap}
							onClick={() => setExpanded(true)}
						/>
					)}
				</div>
			)}
		</div>
	);
}

export function VideoHistoryPanel() {
	const { t } = useTranslation();
	const { sessionPath, isStreaming } = useActiveConversation();
	const sessionId = useMemo(() => sessionIdFromPath(sessionPath), [sessionPath]);
	const attachedId = usePromptAttachment()?.id ?? null;
	const [lineages, setLineages] = useState<PluginVideoRef[][]>([]);
	const reqId = useRef(0);

	const refetch = useCallback(() => {
		if (!sessionId || !videoRepository) {
			setLineages([]);
			return;
		}
		const my = ++reqId.current;
		void videoRepository
			.sessionLineages(sessionId)
			.then((result) => {
				if (my === reqId.current) setLineages(result);
			})
			.catch(() => {
				if (my === reqId.current) setLineages([]);
			});
	}, [sessionId]);

	useEffect(() => {
		refetch();
	}, [refetch]);

	const wasStreaming = useRef(isStreaming);
	useEffect(() => {
		if (wasStreaming.current && !isStreaming) refetch();
		wasStreaming.current = isStreaming;
	}, [isStreaming, refetch]);

	return (
		<div className="flex h-full flex-col overflow-hidden">
			<div className="flex items-center justify-between border-b px-3 py-2" style={{ borderColor: subtleBorder }}>
				<span className="text-[12px] font-semibold text-foreground/80">
					{t("history.title")}
					{lineages.length > 0 ? t("history.groupCount", { count: lineages.length }) : ""}
				</span>
				<button
					type="button"
					title={t("ui.action.refresh")}
					aria-label={t("ui.action.refresh")}
					onClick={() => refetch()}
					className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground"
				>
					<IconRefresh className="h-3.5 w-3.5" />
				</button>
			</div>
			{lineages.length === 0 ? (
				<div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
					<div className="videogen-pulse" style={{ color: "var(--muted-foreground)" }}>
						<IconVideo className="h-10 w-10" />
					</div>
					<p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
						{sessionId ? t("history.empty.hasSession") : t("history.empty.noSession")}
					</p>
				</div>
			) : (
				<div className="flex flex-1 flex-col gap-4 overflow-y-auto p-3">
					{lineages.map((versions, i) => (
						<VideoStackedGroup
							key={versions[0]?.id ?? i}
							versions={versions}
							label={t("history.groupLabel", { index: lineages.length - i })}
							attachedId={attachedId}
						/>
					))}
				</div>
			)}
		</div>
	);
}
