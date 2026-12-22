import * as React from "react";
import type { ButtonGroupShape, ButtonGroupVariant } from "./button-group";
import {
	TOOLTIP_ARROW_HEIGHT,
	TOOLTIP_ARROW_WIDTH,
	type TooltipOutline,
	type TooltipSide,
	tooltipOutline,
} from "./tooltip-outline";
import { cn } from "./utils";

/**
 * 气泡：`Tooltip`（悬停）和 `PopoverBubbleContent`（点击）共用的外观——圆角矩形加一个指向触发器的小尖角。
 * 外观参数与 `ButtonGroup` 同一套（`shape` / `variant` / `blur`）。
 *
 * 外观（`variant`）：
 * - `glass`（默认）：与 `ButtonGroup` 同一个约定——深色是玻璃：半透明底、一层只落在形状外面的投影，
 *   加按钮组那组内阴影（上沿亮线、下沿淡线、内辉光）；浅色画出来与 `flat` 相同（浅色上的玻璃不好看）。
 * - `flat`：实色底，不加投影、高光和模糊。
 * - `ghost`：不画底也不画尖角，只有内容，适合贴在已知纯色背景上的轻量标注。
 * 浅色下 `glass` / `flat` 都有一圈极淡的细边：白底气泡压在浅色页面上，没有它分不出边界。
 * 背景模糊只对深色的 `glass` 生效，由 `blur` 开启，默认关：气泡出现得频繁，模糊的合成开销不划算；
 * 关掉时底色更实，保证文字压在内容上仍然清楚。`shape` 默认是 `square`（圆角矩形），`pill` 是胶囊。
 *
 * 正文和尖角是同一条路径（见 `tooltip-outline`）：分成两块画的话，尖角拿不到背景模糊（父元素的 backdrop-filter
 * 把它关在里面），还会被正文的投影压暗，看起来像缺了一块。同理，淡入淡出只加在各图层上，不加在外壳上：
 * 外壳透明度一变，里面的背景模糊在动画期间就失效，气泡会先清晰再突然变糊。
 *
 * 尖角位置：气泡里放一个看不见的 Radix Arrow，借它拿到 Radix 算出的「触发器中心」，再把画出来的尖角放到那里。
 * 气泡居中时尖角就在正中；被窗口边缘推开时尖角仍指向触发器。Radix 也会因为它把尖角高度算进 `sideOffset`，
 * 所以 `sideOffset` 是触发器到尖端的距离。
 */

export type BubbleShape = ButtonGroupShape;
export type BubbleVariant = ButtonGroupVariant;

export interface BubbleLookProps {
	/** 外观：`square` 圆角矩形（默认）或 `pill` 胶囊。 */
	shape?: BubbleShape;
	/** 外观：`glass` 玻璃（默认，浅色下是扁平）、`flat` 扁平、`ghost` 幽灵（无底）。 */
	variant?: BubbleVariant;
	/** 是否加背景模糊，默认关（省一层 GPU 合成），只对深色的 `glass` 生效；开了底色更透。 */
	blur?: boolean;
	/**
	 * 深色 `glass` 底色的不透明度（0–1），默认无模糊 0.82、有模糊 0.3。压在大段文字上、内容又多的气泡可以调高，
	 * 保留玻璃的投影和内阴影，只让底下的内容透得少一些。浅色与 `flat` 本来就是实色，不受影响。
	 */
	surfaceOpacity?: number;
}

const SQUARE_RADIUS = 14;

/** 外壳：只缩放不淡入（理由见文件头）。变换原点各个 Radix 组件的变量名不同，由调用方补。 */
export const BUBBLE_SHELL_CLASS =
	"group no-drag relative z-50 text-popover-foreground outline-hidden duration-100 data-open:animate-in data-open:zoom-in-95";
export const BUBBLE_SHELL_EXIT_CLASS = "data-closed:animate-out data-closed:zoom-out-95";
/** 各图层与内容的淡入。 */
export const BUBBLE_FADE_CLASS = "group-data-open:animate-in group-data-open:fade-in-0 duration-100";
/**
 * 淡出停在终点：Radix 只给外壳补 `animation-fill-mode: forwards`，里面各层的淡出一结束就弹回不透明，
 * 一直亮到外壳动画结束卸载，几层结束时刻又不一样，关闭时会闪好几下。
 */
export const BUBBLE_FADE_EXIT_CLASS =
	"group-data-closed:animate-out group-data-closed:fade-out-0 group-data-closed:fill-mode-forwards";

type ArrowComponent = React.ComponentType<{ asChild?: boolean; width?: number; height?: number; children?: React.ReactNode }>;

/** 看不见的 Radix Arrow，只用来拿到尖角该落的位置，并让 Radix 把尖角高度算进间距。 */
export function BubbleArrowAnchor({ arrow: Arrow }: { arrow: ArrowComponent }) {
	return (
		<Arrow asChild width={TOOLTIP_ARROW_WIDTH} height={TOOLTIP_ARROW_HEIGHT}>
			<span
				aria-hidden
				data-slot="bubble-arrow"
				style={{ display: "block", width: TOOLTIP_ARROW_WIDTH, height: TOOLTIP_ARROW_HEIGHT, visibility: "hidden" }}
			/>
		</Arrow>
	);
}

interface Placement {
	readonly width: number;
	readonly height: number;
	readonly side: TooltipSide;
	readonly arrowAt?: number;
}

/** Radix 定位好之后才给尖角外层写 left / top；写之前当作居中。 */
function arrowPosition(host: HTMLElement, side: TooltipSide): number | undefined {
	const anchor = host.querySelector<HTMLElement>("[data-slot=bubble-arrow]");
	const wrapper = anchor?.parentElement;
	if (!anchor || !wrapper || wrapper === host) return undefined;
	if (side === "top" || side === "bottom") {
		return wrapper.style.left ? wrapper.offsetLeft + anchor.offsetWidth / 2 : undefined;
	}
	return wrapper.style.top ? wrapper.offsetTop + anchor.offsetHeight / 2 : undefined;
}

/** 量出正文尺寸、Radix 实际放置的方向（翻转后会变）和尖角位置，算出外形。 */
function useOutline(host: HTMLElement | null, radius: (height: number) => number): TooltipOutline | null {
	const [placement, setPlacement] = React.useState<Placement | null>(null);
	React.useLayoutEffect(() => {
		if (!host) return;
		const measure = () => {
			const side = (host.dataset.side as TooltipSide | undefined) ?? "top";
			const next: Placement = {
				width: host.offsetWidth,
				height: host.offsetHeight,
				side,
				arrowAt: arrowPosition(host, side),
			};
			setPlacement((prev) =>
				prev &&
				prev.width === next.width &&
				prev.height === next.height &&
				prev.side === next.side &&
				prev.arrowAt === next.arrowAt
					? prev
					: next,
			);
		};
		measure();
		const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		resize?.observe(host);
		// 翻转改 data-side，重新定位改尖角外层的 style。
		const placed = new MutationObserver(measure);
		placed.observe(host, { attributes: true, subtree: true, attributeFilter: ["data-side", "style"] });
		return () => {
			resize?.disconnect();
			placed.disconnect();
		};
	}, [host]);
	if (!placement) return null;
	return tooltipOutline(placement, radius(placement.height), placement.side, placement.arrowAt);
}

/** 画在内容下面的几层：投影、底（含背景模糊）、内阴影、细边。都按同一条路径画，不接收指针。 */
export function BubbleBackdrop({
	host,
	shape,
	variant,
	blur,
	surfaceOpacity,
	fadeOut,
}: {
	host: HTMLElement | null;
	shape: BubbleShape;
	variant: Exclude<BubbleVariant, "ghost">;
	blur: boolean;
	surfaceOpacity?: number;
	fadeOut: boolean;
}) {
	const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const outline = useOutline(host, (height) => (shape === "pill" ? height / 2 : SQUARE_RADIUS));
	if (!outline) return null;
	const { left, top, width, height, path } = outline;
	const layer = cn("pointer-events-none absolute", BUBBLE_FADE_CLASS, fadeOut && BUBBLE_FADE_EXIT_CLASS);
	const box: React.CSSProperties = { left, top, width, height };
	const glass = variant === "glass";
	return (
		<>
			{glass ? (
				// 投影只留在形状外面：玻璃是半透明的，投影落在里面会把它压脏，尖角也会被压得看不见。浅色不加。
				<svg aria-hidden data-slot="bubble-shadow" className={cn(layer, "hidden dark:block")} style={box} overflow="visible">
					<filter id={`${id}-shadow`} x="-100%" y="-100%" width="300%" height="300%">
						<feGaussianBlur in="SourceAlpha" stdDeviation="10" />
						<feOffset dy="6" />
						<feComposite in2="SourceAlpha" operator="out" />
					</filter>
					<path d={path} className="fill-black/40" filter={`url(#${id}-shadow)`} />
				</svg>
			) : null}
			<span
				aria-hidden
				data-slot="bubble-surface"
				className={cn(
					layer,
					"bg-popover",
					glass &&
						(blur
							? "dark:bg-[color-mix(in_srgb,var(--popover)_var(--bubble-surface-mix,30%),transparent)] dark:backdrop-blur-sm dark:backdrop-saturate-150"
							: "dark:bg-[color-mix(in_srgb,var(--popover)_var(--bubble-surface-mix,82%),transparent)]"),
				)}
				style={{
					...box,
					clipPath: `path('${path}')`,
					...(surfaceOpacity === undefined
						? null
						: { "--bubble-surface-mix": `${Math.round(Math.min(1, Math.max(0, surfaceOpacity)) * 100)}%` }),
				}}
			/>
			{glass ? (
				// 与 ButtonGroup 深色玻璃同一组内阴影（上沿亮线、下沿淡线、一圈内辉光），但从整条轮廓算出来：
				// box-shadow 只能沿矩形走，尖角上没有，轮廓就在尖角根部断开。浅色和按钮组一样不加。
				<svg aria-hidden data-slot="bubble-sheen" className={cn(layer, "hidden dark:block")} style={box}>
					<filter id={`${id}-sheen`} x="0" y="0" width="100%" height="100%">
						<feOffset in="SourceAlpha" dy="1" result="down" />
						<feComposite in="SourceAlpha" in2="down" operator="out" result="topEdge" />
						<feOffset in="SourceAlpha" dy="-1" result="up" />
						<feComposite in="SourceAlpha" in2="up" operator="out" result="bottomEdge" />
						<feGaussianBlur in="SourceAlpha" stdDeviation="6" result="soft" />
						<feComposite in="SourceAlpha" in2="soft" operator="arithmetic" k2="1" k3="-1" result="rim" />
						<feFlood floodColor="#fff" floodOpacity="0.12" />
						<feComposite in2="topEdge" operator="in" result="top" />
						<feFlood floodColor="#fff" floodOpacity="0.05" />
						<feComposite in2="bottomEdge" operator="in" result="bottom" />
						<feFlood floodColor="#fff" floodOpacity="0.03" />
						<feComposite in2="rim" operator="in" result="glow" />
						<feMerge>
							<feMergeNode in="glow" />
							<feMergeNode in="bottom" />
							<feMergeNode in="top" />
						</feMerge>
					</filter>
					<path d={path} filter={`url(#${id}-sheen)`} />
				</svg>
			) : null}
			{/* 浅色的细边：线宽 2、裁在形状里，只留里面那 1px，尖角上也有。深色靠内阴影，不加。 */}
			<svg aria-hidden data-slot="bubble-hairline" className={cn(layer, "dark:hidden")} style={box}>
				<clipPath id={`${id}-inside`}>
					<path d={path} />
				</clipPath>
				<path d={path} fill="none" strokeWidth={2} clipPath={`url(#${id}-inside)`} className="stroke-black/[0.08]" />
			</svg>
		</>
	);
}
