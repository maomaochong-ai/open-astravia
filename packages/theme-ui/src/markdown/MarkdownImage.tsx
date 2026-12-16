import { Button } from "@astravia-org/ui/button";
import { cn } from "@astravia-org/ui";
import { memo, useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";
import { useMarkdownHost } from "./host";
import { useImageActions } from "./image-actions";
import type { MarkdownLabels } from "./rich-labels";
import { defaultRichContentLabels } from "./rich-labels";
import { useRichVisibility } from "./use-rich-visibility";

/**
 * `document` is a preview of a file the user wrote: images may take the width of the text
 * column. `inline` is a chat transcript, where a tall screenshot must not own the message.
 */
export type MarkdownImageLayout = "inline" | "document";

/**
 * Below this many CSS pixels an image reads as a badge or icon rather than a figure, so it
 * keeps its natural size instead of being stretched. A document's screenshots are far wider
 * than this at any sane pane width; shields.io badges are not.
 */
const MIN_FILL_WIDTH = 320;
/**
 * An image is treated as a figure when it is at least this share of its row. A wide
 * screenshot always is; four badges sharing a row are not, so the badge line stays a badge
 * line instead of four stretched blocks.
 */
const FILL_WIDTH_RATIO = 0.45;
/**
 * Taller than this (height ÷ width) a picture is a phone screenshot or a poster: stretching
 * it to the column width makes it several screens tall, so it keeps a capped height instead
 * and the pane never has to scroll an image that cannot be read in one view.
 */
const PORTRAIT_RATIO = 1.15;
/** 媒体行共享高度时按 flex gap-3 计入图片之间的间距。 */
const MEDIA_ROW_GAP_PX = 12;
/** 同一行的多张图共享高度，上限比单张竖图略低，避免侧边栏里撑出长滚。 */
const MAX_SHARED_ROW_HEIGHT_RATIO = 0.62;
const MEDIA_ROW_REMEASURE_EVENT = "astravia:md-media-row-remeasure";

type ImageFit = "natural" | "fill" | "portrait" | "row";

export const MarkdownImage = memo(function MarkdownImage({
	src = "",
	alt = "",
	title,
	labels,
	layout = "inline",
}: {
	src?: string;
	alt?: string;
	title?: string;
	labels: MarkdownLabels;
	layout?: MarkdownImageLayout;
}) {
	const host = useMarkdownHost();
	const rich = labels.rich ?? defaultRichContentLabels;
	const { ref, active } = useRichVisibility();
	const [attempt, setAttempt] = useState(0);
	const [result, setResult] = useState<{ source: string; url: string }>();
	const [failed, setFailed] = useState(false);
	const [fit, setFit] = useState<ImageFit>("natural");
	const imageRef = useRef<HTMLImageElement>(null);
	const document = layout === "document";
	const figure = !document || fit !== "natural";
	// Chat keeps its actions on every image. In a document only a figure gets them: a badge
	// is furniture on the line, and the row of buttons under it was what broke a centred
	// badge line into stacked lines — whether or not the badge happened to be a link.
	const showControls = Boolean(host && !failed) && figure;
	const url = result?.source === src ? result.url : undefined;
	const { action, setAction, run, busy } = useImageActions(host, url, src);
	useEffect(() => {
		if (!active || !src) return;
		let cancelled = false;
		setFailed(false);
		setAction(null);
		const request = host ? host.resolveImage(src) : Promise.resolve(src);
		void request.then((url) => { if (!cancelled) setResult({ source: src, url }); }, () => { if (!cancelled) setFailed(true); });
		return () => { cancelled = true; };
	}, [active, host, src, attempt]);
	const measureImage = useCallback(
		(image: HTMLImageElement) => {
			if (!document) return;
			const width = image.naturalWidth;
			const height = image.naturalHeight;
			if (!width || !height) return;
			const row = image.closest("[data-md-media-row]");
			const rowWidth = row instanceof HTMLElement ? row.clientWidth : image.parentElement?.clientWidth ?? 0;
			// 判断是不是图版用固定下限：原先混入 rowWidth 比例后，拖宽同一行时阈值跟着涨，
			// 本来在行里的第二张图会被踢出 figures，只剩一张铺满、另一张保持自然尺寸。
			const rowImages =
				row instanceof HTMLElement ? Array.from(row.querySelectorAll<HTMLImageElement>("img")) : [];
			const figures = rowImages.filter(
				(candidate) =>
					candidate.naturalWidth >= MIN_FILL_WIDTH &&
					candidate.naturalHeight > 0,
			);
			if (row instanceof HTMLElement && figures.length >= 2 && rowWidth > 0) {
				const ratioSum = figures.reduce(
					(sum, candidate) => sum + candidate.naturalWidth / candidate.naturalHeight,
					0,
				);
				const available = Math.max(0, rowWidth - MEDIA_ROW_GAP_PX * (figures.length - 1));
				const maxHeight = typeof window === "undefined" ? 0 : window.innerHeight * MAX_SHARED_ROW_HEIGHT_RATIO;
				const sharedHeight = Math.floor(Math.min(available / ratioSum, maxHeight));
				if (sharedHeight > 0) {
					const value = `${sharedHeight}px`;
					const changed = row.style.getPropertyValue("--md-media-row-height") !== value;
					row.style.setProperty("--md-media-row-height", value);
					setFit("row");
					if (changed) {
						for (const candidate of rowImages) {
							if (candidate !== image) candidate.dispatchEvent(new Event(MEDIA_ROW_REMEASURE_EVENT));
						}
					}
					return;
				}
			}
			if (row instanceof HTMLElement) {
				row.style.removeProperty("--md-media-row-height");
			}
			if (height / width > PORTRAIT_RATIO) {
				setFit("portrait");
				return;
			}
			setFit(width >= Math.max(MIN_FILL_WIDTH, rowWidth * FILL_WIDTH_RATIO) ? "fill" : "natural");
		},
		[document],
	);
	const measure = (event: SyntheticEvent<HTMLImageElement>) => measureImage(event.currentTarget);
	useEffect(() => {
		const image = imageRef.current;
		if (!image || !document) return;
		const remeasure = () => measureImage(image);
		image.addEventListener(MEDIA_ROW_REMEASURE_EVENT, remeasure);
		// 拖拽活动面板或树宽时行宽连续变化：跟随行宽重算共享高度，插图才会一直铺满同一行。
		const row = image.closest("[data-md-media-row]");
		let observer: ResizeObserver | undefined;
		if (row instanceof HTMLElement && typeof ResizeObserver !== "undefined") {
			observer = new ResizeObserver(() => measureImage(image));
			observer.observe(row);
		}
		return () => {
			image.removeEventListener(MEDIA_ROW_REMEASURE_EVENT, remeasure);
			observer?.disconnect();
		};
	}, [document, measureImage, url]);
	return <span ref={ref} className={cn(
		"flex max-w-full flex-col gap-1",
		!document && "my-2 inline-flex align-top",
		document && (fit === "fill" || fit === "row") && "my-3 min-w-0",
		document && fit === "fill" && "flex-[1_1_0]",
		document && fit === "row" && "w-fit",
		document && fit !== "fill" && fit !== "row" && "my-0.5 w-fit",
	)}>
		{failed ? <span role="status">{rich.imageFailed ?? rich.failed} {alt}</span> : url ? (
			<img
				key={`${url}:${attempt}`}
				ref={imageRef}
				src={url}
				alt={alt}
				title={title}
				loading="lazy"
				decoding="async"
				referrerPolicy="no-referrer"
				className={cn(
					"rounded object-contain",
					!document && "max-h-96 max-w-full",
					document && fit === "fill" && "h-auto w-full",
					document && fit === "row" && "h-[var(--md-media-row-height)] w-auto max-w-full",
					document && fit === "portrait" && "h-auto w-auto max-h-[70vh] max-w-full",
					document && fit === "natural" && "h-auto w-auto max-w-full",
				)}
				onLoad={measure}
				onError={() => setFailed(true)}
			/>
		) : <span className={document ? undefined : "min-h-16"} aria-busy="true">{alt}</span>}
		{showControls && <span className="flex flex-wrap items-center gap-1">
			{failed && <Button variant="ghost" size="sm" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setFailed(false); setAttempt((value) => value + 1); }}>{rich.retry ?? "Retry"}</Button>}
			{url && !failed && <>
				<Button variant="ghost" size="sm" onClick={(event) => { event.preventDefault(); event.stopPropagation(); host?.openImage(url, alt); }}>{rich.enlarge ?? "Enlarge"}</Button>
				<Button variant="ghost" size="sm" disabled={busy} onClick={(event) => { event.preventDefault(); event.stopPropagation(); void run("copy"); }}>{action === "copied" ? labels.copied : labels.copy}</Button>
				<Button variant="ghost" size="sm" disabled={busy} onClick={(event) => { event.preventDefault(); event.stopPropagation(); void run("save"); }}>{rich.save ?? "Save"}</Button>
			</>}
		</span>}
		{action === "failed" && <span role="status">{rich.actionFailed ?? rich.failed}</span>}
	</span>;
});
