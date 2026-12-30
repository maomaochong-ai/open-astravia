import { GlassButton } from "@astravia-org/ui/glass-button";
import { cn } from "@astravia-org/ui/utils";
import { type CSSProperties, type JSX, type ReactNode, useEffect, useState } from "react";

/** Content must overflow at least this much before rails appear. */
const MIN_OVERFLOW = 240;
/** Distance from an edge that counts as "at edge" (hide that side's button). */
const EDGE_THRESHOLD = 8;
/** Gap (px) between a button and the list edge (or the overlay covering it). */
const EDGE_GAP = 4;

export interface QuickScrollLabels {
	bottom: string;
	top: string;
}

export interface QuickScrollOverlayProps {
	/** Height (px) covered by an overlay at the bottom. The bottom button floats above it. */
	bottomInset?: number;
	children: ReactNode;
	className?: string;
	labels: QuickScrollLabels;
	scrollElement: HTMLElement | null;
	style?: CSSProperties;
}

interface QuickScrollVisibility {
	showBottom: boolean;
	showTop: boolean;
}

const HIDDEN: QuickScrollVisibility = { showBottom: false, showTop: false };

/**
 * Small floating buttons that jump to the top / bottom of a scroll list.
 * They take no layout space, and each shows only while the list is hovered (or the button is
 * focused) and there is more content on its side.
 */
export function QuickScrollOverlay({
	bottomInset = 0,
	children,
	className,
	labels,
	scrollElement,
	style,
}: QuickScrollOverlayProps): JSX.Element {
	const [visibility, setVisibility] = useState<QuickScrollVisibility>(HIDDEN);

	useEffect(() => {
		if (!scrollElement) {
			setVisibility(HIDDEN);
			return;
		}

		const sync = () => {
			const maxScrollTop = scrollElement.scrollHeight - scrollElement.clientHeight;
			const enabled = maxScrollTop > MIN_OVERFLOW;
			const next: QuickScrollVisibility = {
				showBottom: enabled && maxScrollTop - scrollElement.scrollTop > EDGE_THRESHOLD,
				showTop: enabled && scrollElement.scrollTop > EDGE_THRESHOLD,
			};
			setVisibility((current) =>
				current.showBottom === next.showBottom && current.showTop === next.showTop ? current : next,
			);
		};

		// 观察者回调合帧：DOM 高频变动（虚拟列表换页、折叠动画）时每帧至多读一次布局，
		// 避免「回调强制 layout → 又触发观察者」的自激循环。
		let frame: number | null = null;
		const scheduleSync = () => {
			if (frame !== null) return;
			frame = requestAnimationFrame(() => {
				frame = null;
				sync();
			});
		};

		sync();
		scrollElement.addEventListener("scroll", scheduleSync, { passive: true });

		const resizeObserver = new ResizeObserver(scheduleSync);
		const observeChildren = () => {
			resizeObserver.disconnect();
			resizeObserver.observe(scrollElement);
			for (const child of scrollElement.children) {
				resizeObserver.observe(child);
			}
		};
		// 只监听直接子节点增删；深层内容的尺寸变化由子节点上的 ResizeObserver 覆盖，
		// 不再用 subtree 监听把整棵列表的每次行级变动都变成回调。
		const mutationObserver = new MutationObserver(() => {
			observeChildren();
			scheduleSync();
		});

		observeChildren();
		mutationObserver.observe(scrollElement, { childList: true });
		window.addEventListener("resize", scheduleSync);

		return () => {
			if (frame !== null) cancelAnimationFrame(frame);
			mutationObserver.disconnect();
			resizeObserver.disconnect();
			scrollElement.removeEventListener("scroll", scheduleSync);
			window.removeEventListener("resize", scheduleSync);
		};
	}, [scrollElement]);

	const scrollTo = (top: number) => {
		if (!scrollElement) return;
		const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		scrollElement.scrollTo({ behavior: reduceMotion ? "auto" : "smooth", top });
	};

	return (
		<div
			className={cn("group/quick-scroll relative flex min-h-0 flex-col overflow-hidden", className)}
			style={style}
		>
			<QuickScrollButton
				edge="top"
				label={labels.top}
				offset={EDGE_GAP}
				visible={visibility.showTop}
				onClick={() => scrollTo(0)}
			/>
			<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
			<QuickScrollButton
				edge="bottom"
				label={labels.bottom}
				offset={bottomInset > 0 ? bottomInset : EDGE_GAP}
				visible={visibility.showBottom}
				onClick={() => scrollTo(scrollElement?.scrollHeight ?? 0)}
			/>
		</div>
	);
}

interface QuickScrollButtonProps {
	edge: "bottom" | "top";
	label: string;
	/** Distance (px) from that edge of the list. */
	offset: number;
	onClick: () => void;
	visible: boolean;
}

function QuickScrollButton({ edge, label, offset, onClick, visible }: QuickScrollButtonProps): JSX.Element {
	return (
		<GlassButton
			aria-label={label}
			data-quick-scroll=""
			blur={false}
			className={cn(
				"absolute left-1/2 z-10 h-5 w-8 -translate-x-1/2 text-muted-foreground hover:text-foreground",
				// 没有玻璃亮边时靠一圈细边和列表分开；macOS 深色有亮边，不再描边。非 mac 深色的细边在应用的 styles.css 里补。
				"border-[0.5px] border-foreground/15 dark:border-transparent",
				"[--quick-scroll-fill:var(--background)] dark:[--quick-scroll-fill:color-mix(in_srgb,var(--foreground)_12%,var(--background))]",
				"opacity-0 transition-opacity duration-150 disabled:opacity-0",
				"group-hover/quick-scroll:enabled:opacity-100 focus-visible:opacity-100",
			)}
			disabled={!visible}
			icon={
				<span
					aria-hidden="true"
					className={cn(
						"h-3 w-3",
						edge === "top" ? "icon-[solar--alt-arrow-up-linear]" : "icon-[solar--alt-arrow-down-linear]",
					)}
				/>
			}
			// 实色底：它压在列表文字上，半透明会和文字叠在一起。玻璃的亮边与投影只在 macOS 深色下有，
			// 由 GlassButton 与应用的平台样式决定，其余情况就是一块实心。
			style={{
				[edge]: offset,
				backgroundColor: "var(--quick-scroll-fill)",
			}}
			onClick={onClick}
		/>
	);
}
