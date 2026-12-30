import {
	type CSSProperties,
	type HTMLAttributes,
	type JSX,
	type ReactNode,
	useCallback,
	useEffect,
	useState,
} from "react";

/** Default fade height (px) at the bottom edge when more content is below. */
const DEFAULT_FADE_SIZE = 28;
/** With `bottomInset`, how far (px) above the overlay the content starts to dim. */
const INSET_LEAD = 32;

export interface ScrollFadeProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
	children: ReactNode;
	/** Callback ref for the scroll element (e.g. Virtuoso customScrollParent). */
	onScrollRef?: (el: HTMLDivElement | null) => void;
	/** Fade height in px. Default 28. */
	fadeSize?: number;
	/**
	 * Height (px) of an overlay (e.g. glass buttons) covering the bottom edge. Content dims before reaching it and
	 * stays faint behind it, so labels on the overlay remain readable. Replaces `fadeSize` at the bottom. Vertical only.
	 */
	bottomInset?: number;
	/** Which edges fade while there is more content beyond them. Default `"bottom"`. */
	edges?: "bottom" | "both";
	/** Scroll direction. `"x"` fades the right edge, and the left one with `edges="both"`. Default `"y"`. */
	axis?: "x" | "y";
	/** Width (px) of a strip along the right edge that never fades, e.g. the scrollbar. Vertical only. */
	opaqueRight?: number;
}

/**
 * Scroll container that fades an edge (via mask-image) while more content lies beyond it —
 * a scroll affordance without showing a scrollbar. The top edge only fades with `edges="both"`.
 */
export function ScrollFade({
	children,
	className,
	fadeSize = DEFAULT_FADE_SIZE,
	bottomInset = 0,
	edges = "bottom",
	axis = "y",
	opaqueRight = 0,
	onScrollRef,
	style,
	...rest
}: ScrollFadeProps): JSX.Element {
	const [el, setEl] = useState<HTMLDivElement | null>(null);
	const [canScrollMore, setCanScrollMore] = useState(false);
	const [canScrollBack, setCanScrollBack] = useState(false);

	const setRef = useCallback(
		(node: HTMLDivElement | null) => {
			setEl(node);
			onScrollRef?.(node);
		},
		[onScrollRef],
	);

	useEffect(() => {
		if (!el) {
			setCanScrollMore(false);
			setCanScrollBack(false);
			return;
		}

		const sync = () => {
			const more =
				axis === "x"
					? el.scrollWidth - el.scrollLeft - el.clientWidth > 1
					: el.scrollHeight - el.scrollTop - el.clientHeight > 1;
			setCanScrollMore((prev) => (prev === more ? prev : more));
			const back = (axis === "x" ? el.scrollLeft : el.scrollTop) > 1;
			setCanScrollBack((prev) => (prev === back ? prev : back));
		};

		// 与 QuickScrollOverlay 同款合帧：高频 DOM 变动下每帧至多一次布局读取。
		let frame: number | null = null;
		const scheduleSync = () => {
			if (frame !== null) return;
			frame = requestAnimationFrame(() => {
				frame = null;
				sync();
			});
		};

		sync();
		el.addEventListener("scroll", scheduleSync, { passive: true });

		const ro = new ResizeObserver(scheduleSync);
		const observeChildren = () => {
			ro.disconnect();
			ro.observe(el);
			for (const child of el.children) {
				ro.observe(child);
			}
		};
		observeChildren();

		// 深层变动由子节点 ResizeObserver 覆盖，childList 只为重建子节点观察列表。
		const mo = new MutationObserver(() => {
			observeChildren();
			scheduleSync();
		});
		mo.observe(el, { childList: true });

		return () => {
			if (frame !== null) cancelAnimationFrame(frame);
			el.removeEventListener("scroll", scheduleSync);
			ro.disconnect();
			mo.disconnect();
		};
	}, [el, axis]);

	const fadeTop = edges === "both" && canScrollBack;
	// 不能只靠浮层自己的背景模糊：半透明窗口里模糊的结果同样半透明，盖不住底下清晰的文字，所以由内容自己淡下去。
	const endFade =
		axis === "y" && bottomInset > 0
			? `black calc(100% - ${bottomInset + INSET_LEAD}px), rgb(0 0 0 / 0.22) calc(100% - ${bottomInset - 6}px), rgb(0 0 0 / 0.1) calc(100% - 6px), transparent 100%`
			: `black calc(100% - ${fadeSize}px), transparent 100%`;
	const fade =
		canScrollMore || fadeTop
			? `linear-gradient(to ${axis === "x" ? "right" : "bottom"}, ${fadeTop ? `transparent 0%, black ${fadeSize}px` : "black 0%"}, ${
					canScrollMore ? endFade : "black 100%"
				})`
			: undefined;

	// 遮罩会连滚动条一起淡出；多叠一层只盖右缘的实底（mask 层默认相加）把它补回来。
	const maskImage =
		fade && axis === "y" && opaqueRight > 0
			? `${fade}, linear-gradient(to left, black ${opaqueRight}px, transparent ${opaqueRight}px)`
			: fade;

	const mergedStyle: CSSProperties = {
		...style,
		...(maskImage
			? {
					WebkitMaskImage: maskImage,
					maskImage,
				}
			: undefined),
	};

	return (
		<div ref={setRef} data-scroll-fade="" className={className} style={mergedStyle} {...rest}>
			{children}
		</div>
	);
}
