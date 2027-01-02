import type { ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { createConnectedTabOutlineGeometry } from "./connected-tab-outline";

export type ActivityTabItem<K extends string = string> = {
	key: K;
	label: string;
	icon: ReactNode;
	badge?: number;
	removable?: boolean;
};

const TAB_GAP = 6;
const ROW_PADDING = 24;

/**
 * 宿主同款 Activity TabBar：
 * - 激活标签与下方面板同色，左右是向外展开的凹形连接角，由一条 SVG 轮廓同时填充与描边；
 * - 宽度不够时按宿主规则把放不下的标签收进「+」菜单，优先保证当前标签可见；
 * - 可关闭标签带宿主同款关闭按钮。
 */
export function ActivityTabs<K extends string>({
	items,
	value,
	onChange,
	onRemove,
	removeLabel,
	onOverflowChange,
	label,
}: {
	items: readonly ActivityTabItem<K>[];
	value: K;
	onChange: (key: K) => void;
	onRemove?: (key: K) => void;
	removeLabel?: string;
	onOverflowChange?: (keys: K[]) => void;
	label: string;
}) {
	const stripRef = useRef<HTMLDivElement | null>(null);
	const measureRef = useRef<HTMLDivElement | null>(null);
	const activeRef = useRef<HTMLButtonElement | null>(null);
	const [tabWidth, setTabWidth] = useState(0);
	const [overflowKeys, setOverflowKeys] = useState<K[]>([]);

	const itemKeys = items.map((item) => item.key).join("\u0000");

	const recompute = useCallback(() => {
		const strip = stripRef.current;
		const measure = measureRef.current;
		if (!strip || !measure) return;
		if (strip.clientWidth <= 0) {
			setOverflowKeys((prev) => (prev.length === 0 ? prev : []));
			return;
		}
		const avail = Math.max(0, strip.clientWidth - ROW_PADDING + TAB_GAP);
		const widths = new Map<string, number>();
		for (const node of Array.from(measure.children) as HTMLElement[]) {
			const key = node.dataset.tabkey;
			if (key) widths.set(key, node.offsetWidth);
		}
		const keys = itemKeys ? itemKeys.split("\u0000") : [];
		if ([...widths.values()].every((width) => width <= 0)) {
			setOverflowKeys((prev) => (prev.length === 0 ? prev : []));
			return;
		}
		const visible = new Set<string>();
		let used = 0;
		const take = (key: string): void => {
			const width = widths.get(key) ?? 0;
			used += width + TAB_GAP;
			visible.add(key);
		};
		if (keys.includes(value)) take(value);
		for (const key of keys) {
			if (visible.has(key)) continue;
			const width = widths.get(key) ?? 0;
			if (used + width + TAB_GAP <= avail) take(key);
			else break;
		}
		const next = keys.filter((key) => !visible.has(key)) as K[];
		setOverflowKeys((prev) => (prev.length === next.length && prev.every((key, i) => key === next[i]) ? prev : next));
	}, [itemKeys, value]);

	useLayoutEffect(() => {
		recompute();
	}, [recompute]);

	useEffect(() => {
		const strip = stripRef.current;
		if (!strip) return;
		recompute();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(recompute);
		observer.observe(strip);
		return () => observer.disconnect();
	}, [recompute]);

	useEffect(() => {
		onOverflowChange?.(overflowKeys);
	}, [overflowKeys, onOverflowChange]);

	useLayoutEffect(() => {
		const element = activeRef.current;
		if (!element) return;
		const update = (): void => {
			const next = element.offsetWidth;
			setTabWidth((current) => (current === next ? current : next));
		};
		update();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	}, [value, items.length, overflowKeys.length]);

	const geometry = tabWidth > 0 ? createConnectedTabOutlineGeometry(tabWidth) : null;
	const visibleItems = items.filter((item) => !overflowKeys.includes(item.key));

	const tabContent = (item: ActivityTabItem<K>, active: boolean): ReactNode => (
		<>
			{active && geometry ? (
				<span className="host-panel__tab-indicator" aria-hidden="true">
					<svg
						viewBox={`0 0 ${geometry.width} ${geometry.height}`}
						style={{
							width: geometry.width,
							height: geometry.height,
							left: -geometry.offsetX,
						}}
						shapeRendering="geometricPrecision"
					>
						<path className="host-panel__tab-fill" d={geometry.fillPath} />
						<path
							className="host-panel__tab-outline"
							d={geometry.outlinePath}
							strokeLinecap="square"
							strokeLinejoin="round"
							strokeWidth="1"
							vectorEffect="non-scaling-stroke"
						/>
					</svg>
				</span>
			) : null}
			<span className="host-panel__tab-inner">
				<span className="host-panel__tab-icon" aria-hidden="true">
					{item.icon}
				</span>
				<span className="host-panel__tab-label">{item.label}</span>
				{item.badge && item.badge > 0 ? (
					<span className="host-panel__tab-badge">{item.badge > 99 ? "99+" : item.badge}</span>
				) : null}
			</span>
		</>
	);

	return (
		<>
			<div ref={stripRef} className="host-panel__tabs" role="tablist" aria-label={label}>
				{visibleItems.map((item) => {
					const active = item.key === value;
					const canRemove = Boolean(item.removable && onRemove && removeLabel);
					return (
						<div
							key={item.key}
							className={active ? "host-panel__tab-wrap is-active" : "host-panel__tab-wrap"}
							data-tabkey={item.key}
						>
							<button
								ref={active ? activeRef : undefined}
								type="button"
								role="tab"
								aria-selected={active}
								className={
									active
										? canRemove
											? "host-panel__tab is-active is-removable"
											: "host-panel__tab is-active"
										: canRemove
											? "host-panel__tab is-removable"
											: "host-panel__tab"
								}
								onClick={() => onChange(item.key)}
							>
								{tabContent(item, active)}
							</button>
							{canRemove ? (
								<button
									type="button"
									title={removeLabel}
									aria-label={`${removeLabel}: ${item.label}`}
									className="host-panel__tab-close"
									onClick={(event) => {
										event.stopPropagation();
										onRemove?.(item.key);
									}}
								>
									<X size={14} aria-hidden="true" />
								</button>
							) : null}
						</div>
					);
				})}
			</div>
			<div ref={measureRef} className="host-panel__tabs-measure" aria-hidden="true">
				{items.map((item) => {
					const canRemove = Boolean(item.removable && onRemove && removeLabel);
					return (
						<span
							key={item.key}
							data-tabkey={item.key}
							className={canRemove ? "host-panel__tab is-removable" : "host-panel__tab"}
						>
							<span className="host-panel__tab-inner">
								<span className="host-panel__tab-icon" aria-hidden="true">
									{item.icon}
								</span>
								<span className="host-panel__tab-label">{item.label}</span>
								{item.badge && item.badge > 0 ? (
									<span className="host-panel__tab-badge">{item.badge > 99 ? "99+" : item.badge}</span>
								) : null}
							</span>
						</span>
					);
				})}
			</div>
		</>
	);
}
