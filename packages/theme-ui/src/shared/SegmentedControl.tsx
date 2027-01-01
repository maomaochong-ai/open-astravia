import { type JSX, useLayoutEffect, useRef, useState } from "react";

function cn(...parts: Array<string | false | null | undefined>): string {
	return parts.filter(Boolean).join(" ");
}

export interface SegmentedControlItem<T extends string> {
	key: T;
	label: string;
	icon?: string;
	/** 可选未读小红点（>0 显示）。表达「有待处理的新内容」，与 count 的语义不同。 */
	badge?: number;
	/**
	 * 可选计数（0 不显示）：跟在标题后面的灰字数字，用于「这一栏里有多少条」这类中性的量，
	 * 例如变更数、任务数。需要告警语气时用 badge。
	 */
	count?: number;
}

export interface SegmentedControlProps<T extends string> {
	items: SegmentedControlItem<T>[];
	value: T;
	onChange: (value: T) => void;
	className?: string;
	/** 容器尺寸正在变化时设为 true，指示器直接跟到位、不做滑动，避免抖动 */
	suppressLayoutAnimation?: boolean;
	/** 各分段等分并铺满容器宽度（用于悬浮面板等固定宽度容器）。 */
	fill?: boolean;
}

interface IndicatorBox {
	readonly left: number;
	readonly width: number;
	/** 第一次量到位置时不滑动，否则指示器会从左边飞进来。 */
	readonly animate: boolean;
}

/**
 * 选中块是一枚绝对定位的胶囊，切换时只量一次选中按钮的位置，滑动交给 CSS transition
 * （transform 和 width），不走 JS 动画库的布局测量。
 */
export function SegmentedControl<T extends string>({
	items,
	value,
	onChange,
	className,
	suppressLayoutAnimation = false,
	fill = false,
}: SegmentedControlProps<T>): JSX.Element {
	const buttons = useRef(new Map<T, HTMLButtonElement>());
	const [box, setBox] = useState<IndicatorBox | null>(null);
	// 只在影响按钮宽度的内容变了才重新量；items 每次渲染都是新数组。
	const itemsKey = items
		.map((item) => [item.key, item.label, item.icon ?? "", item.count ?? 0, item.badge ?? 0].join("\u0000"))
		.join("\u0001");

	useLayoutEffect(() => {
		const place = (animate: boolean): void => {
			const active = buttons.current.get(value);
			if (!active) {
				setBox(null);
				return;
			}
			const next = { left: active.offsetLeft, width: active.offsetWidth };
			setBox((current) =>
				current && current.left === next.left && current.width === next.width
					? current
					: { ...next, animate: animate && current !== null },
			);
		};
		place(true);
		const container = buttons.current.get(value)?.parentElement;
		if (!container || typeof ResizeObserver === "undefined") return;
		// 标签文字或容器宽度变了：直接跟到位，不滑动。
		const observer = new ResizeObserver(() => place(false));
		observer.observe(container);
		return () => observer.disconnect();
		// biome-ignore lint/correctness/useExhaustiveDependencies: itemsKey stands for the items' widths.
	}, [value, itemsKey]);

	return (
		<div
			className={cn(
				"relative rounded-[8px] bg-black/[0.06] p-[2px] dark:bg-white/[0.08]",
				fill ? "flex w-full" : "inline-flex shrink-0",
				className,
			)}
		>
			{box && box.width > 0 ? (
				<span
					aria-hidden
					data-segment-indicator
					className={cn(
						"pointer-events-none absolute bottom-[2px] left-0 top-[2px] rounded-[6px] bg-background shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_0.5px_rgba(0,0,0,0.04)] ring-[0.5px] ring-inset ring-primary/30 dark:bg-white/[0.12] dark:shadow-[0_1px_2px_rgba(0,0,0,0.2)]",
						box.animate &&
							!suppressLayoutAnimation &&
							"transition-[transform,width] duration-200 ease-[cubic-bezier(0.22,0.61,0.36,1)] motion-reduce:transition-none",
					)}
					style={{ width: box.width, transform: `translateX(${box.left}px)` }}
				/>
			) : null}
			{items.map(({ key, label, icon, badge, count }) => {
				const active = value === key;
				return (
					<button
						key={key}
						ref={(element) => {
							if (element) buttons.current.set(key, element);
							else buttons.current.delete(key);
						}}
						type="button"
						onClick={() => onChange(key)}
						className={cn(
							"group relative flex items-center justify-center gap-1 whitespace-nowrap rounded-[6px] px-2.5 py-[3px] text-[11px] font-medium leading-[16px] transition-colors duration-150 select-none",
							fill ? "min-w-0 flex-1 basis-0" : "shrink-0",
							active ? "text-foreground" : "text-muted-foreground hover:text-foreground/70",
						)}
					>
						<span className="relative z-10 flex items-center gap-1 transition-transform duration-100 group-active:scale-[0.93] motion-reduce:transition-none">
							{icon && <span className={cn(icon, "h-3 w-3")} />}
							{label}
							{count && count > 0 ? (
								<span className="text-[10px] font-medium tabular-nums text-muted-foreground">{count}</span>
							) : null}
							{badge && badge > 0 ? (
								<span className="ml-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-semibold leading-none text-white">
									{badge > 99 ? "99+" : badge}
								</span>
							) : null}
						</span>
					</button>
				);
			})}
		</div>
	);
}
