import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	memo,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { BOTTOM_PANEL_TRANSITION } from "./BottomPanel";
import type { DockDensity } from "./responsive";
import { NotesVisibilitySwitch } from "./NotesVisibilitySwitch";
import { DOCK_GAP, DOCK_ICON, dockMagnifyScale, dockTransition, usePrefersReducedMotion } from "./dock-magnify";

export type CanvasTool = "select" | "hand" | "frame" | "note";

interface ControlBarProps {
	tool: CanvasTool;
	/**
	 * 缩放读数的来源：一个「当前值 + 订阅」的二元组，而不是一个数。
	 *
	 * 缩放途中视口只走 DOM，画布整棵树刻意不重渲染（见 use-viewport）；百分比要是靠 prop
	 * 下发，就只能等落定后才更新——捏合时它僵在原地、松手才跳一下。改成订阅之后，跟着每个
	 * tick 重渲染的只有这一条工具栏。
	 */
	zoom: { get(): number; subscribe(listener: () => void): () => void };
	/** 设计体系 Dialog 开着时高亮按钮。 */
	designSystemsActive: boolean;
	/** 待处理备注数，挂在备注工具按钮的右上角；0 不显示。 */
	pendingNotes: number;
	/** 备注气泡在不在画布上；开关紧贴备注工具，两者合成一组。 */
	notesVisible: boolean;
	onToggleNotes(): void;
	/** 撤销 / 重做：不传则不显示这一组。label 是栈顶那一步的名字（「调整尺寸」），用来写进提示。 */
	history?: {
		canUndo: boolean;
		canRedo: boolean;
		undoLabel: string | null;
		redoLabel: string | null;
		onUndo(): void;
		onRedo(): void;
	};
	/** 画布变窄时的档位（见 responsive.ts）；缺省 full。 */
	density?: DockDensity;
	/** 底部面板伸起时工具栏被顶高的距离（px）；0 = 在原位。 */
	lift?: number;
	onToolChange(tool: CanvasTool): void;
	onZoomDelta(direction: 1 | -1): void;
	onZoomReset(): void;
	onDesignSystems(): void;
}

type DockSlot =
	| { type: "divider"; key: string }
	| { type: "notes-switch"; key: string }
	| {
			type: "item";
			key: string;
			label: string;
			active: boolean;
			/** 非等宽项（缩放百分比）：撑开宽度而不是锁死成方块。 */
			wide?: boolean;
			/** 右上角角标数字（备注待处理数）。absolute 定位，不影响 dock 宽度与中心点缓存。 */
			badge?: number;
			/** 不可用：灰显且点不动（撤销栈为空）。 */
			disabled?: boolean;
			onClick(): void;
			content: ReactNode;
	  };

const icons = {
	select: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M4 3l7 17 2.5-7.5L21 10 4 3z" strokeLinejoin="round" />
		</svg>
	),
	hand: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path
				d="M8 12V6.5a1.5 1.5 0 013 0V11m0-5.5v-1a1.5 1.5 0 013 0V11m0-4.5a1.5 1.5 0 013 0V13m-9-1.5v-1a1.5 1.5 0 00-3 0V15a6 6 0 006 6h1a6 6 0 006-6v-2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	),
	frame: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M6 2v20M18 2v20M2 6h20M2 18h20" strokeLinecap="round" />
		</svg>
	),
	note: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path
				d="M21 11.5a8.5 8.5 0 01-8.5 8.5H4l1.6-3.2A8.5 8.5 0 1121 11.5z"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	),
	swatches: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M7 3h4v14a2 2 0 11-4 0V3z" strokeLinejoin="round" />
			<path d="M11 8l3.5-3.5a1 1 0 011.4 0l2.1 2.1a1 1 0 010 1.4L11 15" strokeLinejoin="round" />
			<path d="M13 21h7a1 1 0 001-1v-3a1 1 0 00-1-1h-3" strokeLinejoin="round" />
			<circle cx="9" cy="17" r="0.5" fill="currentColor" />
		</svg>
	),
	undo: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M9 14L4 9l5-5" strokeLinecap="round" strokeLinejoin="round" />
			<path d="M4 9h10.5a5.5 5.5 0 010 11H11" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	),
	redo: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M15 14l5-5-5-5" strokeLinecap="round" strokeLinejoin="round" />
			<path d="M20 9H9.5a5.5 5.5 0 000 11H13" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	),
	minus: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M5 12h14" strokeLinecap="round" />
		</svg>
	),
	plus: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M12 5v14M5 12h14" strokeLinecap="round" />
		</svg>
	),
};

/**
 * 缩放百分比读数：独立订阅 zoomSource，缩放途中的每个 tick 只重渲染这一个 span，
 * 不让整条 ControlBar（所有按钮和 SVG）跟着反复重渲染。
 */
const ZoomValue = memo(function ZoomValue({
	zoom: zoomSource,
}: {
	zoom: { get(): number; subscribe(listener: () => void): () => void };
}) {
	const zoom = useSyncExternalStore(zoomSource.subscribe, zoomSource.get);
	return <span className="inline-block min-w-[3.2em] text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>;
});

/**
 * 画布底部居中固定的工具栏（选择 / 托手 / 画框 / 备注 / 设计体系 / 缩放）。
 * 导出渲染图不在这里：它不依赖选中集，入口在顶栏。
 * 视觉与动效对齐 content-creation 画布的 dock：图标方块 + 光标处放大 + 峰值项浮标签。
 */
export const ControlBar = memo(function ControlBar({
	tool,
	zoom: zoomSource,
	designSystemsActive,
	pendingNotes,
	notesVisible,
	onToggleNotes,
	lift = 0,
	density = "full",
	history,
	onToolChange,
	onZoomDelta,
	onZoomReset,
	onDesignSystems,
}: ControlBarProps) {
	const { t } = useTranslation();
	const dockRef = useRef<HTMLDivElement>(null);
	const slotRefs = useRef<(HTMLElement | null)[]>([]);
	/** 放大只走 transform，布局宽度不变，所以中心点与 dock 左边界测一次即可缓存。 */
	const centersRef = useRef<number[] | null>(null);
	const dockLeftRef = useRef<number | null>(null);
	const hoverRafRef = useRef<number>(0);
	const pendingClientXRef = useRef<number>(0);
	const [scales, setScales] = useState<number[]>([]);
	const reducedMotion = usePrefersReducedMotion();
	// 窄档：按钮略小、间距收紧，并关掉放大（放大要靠空余宽度往两边顶）。
	const compact = density !== "full";
	const iconSize = compact ? 30 : DOCK_ICON;
	const gap = compact ? 3 : DOCK_GAP;

	const slots = useMemo<DockSlot[]>(() => {
		const items: DockSlot[] = [
			...(history
				? ([
						{
							type: "item",
							key: "undo",
							label: history.undoLabel ? t("undo.tip.undo", { action: history.undoLabel }) : t("controlbar.undo"),
							active: false,
							disabled: !history.canUndo,
							onClick: history.onUndo,
							content: icons.undo,
						},
						{
							type: "item",
							key: "redo",
							label: history.redoLabel ? t("undo.tip.redo", { action: history.redoLabel }) : t("controlbar.redo"),
							active: false,
							disabled: !history.canRedo,
							onClick: history.onRedo,
							content: icons.redo,
						},
						{ type: "divider", key: "divider-history" },
					] satisfies DockSlot[])
				: []),
			{
				type: "item",
				key: "select",
				label: t("controlbar.select"),
				active: tool === "select",
				onClick: () => onToolChange("select"),
				content: icons.select,
			},
			{
				type: "item",
				key: "hand",
				label: t("controlbar.hand"),
				active: tool === "hand",
				onClick: () => onToolChange("hand"),
				content: icons.hand,
			},
			{
				type: "item",
				key: "frame",
				label: t("controlbar.frame"),
				active: tool === "frame",
				onClick: () => onToolChange("frame"),
				content: icons.frame,
			},
			{
				type: "item",
				key: "note",
				label: t("controlbar.note"),
				active: tool === "note",
				badge: pendingNotes,
				// 再点一次退回选择工具：备注面板跟着工具态开合，这就是关掉它的方式。
				onClick: () => onToolChange(tool === "note" ? "select" : "note"),
				content: icons.note,
			},
			{ type: "notes-switch", key: "notes-switch" },
			{
				type: "item",
				key: "design-systems",
				label: t("controlbar.designSystems"),
				active: designSystemsActive,
				onClick: onDesignSystems,
				content: icons.swatches,
			},
			{ type: "divider", key: "divider-zoom" },
			{
				type: "item",
				key: "zoom-out",
				label: t("controlbar.zoomOut"),
				active: false,
				onClick: () => onZoomDelta(-1),
				content: icons.minus,
			},
			{
				type: "item",
				key: "zoom-value",
				label: t("controlbar.zoomReset"),
				active: false,
				wide: true,
				onClick: onZoomReset,
				content: <ZoomValue zoom={zoomSource} />,
			},
			{
				type: "item",
				key: "zoom-in",
				label: t("controlbar.zoomIn"),
				active: false,
				onClick: () => onZoomDelta(1),
				content: icons.plus,
			},
		];
		// 窄档收掉缩放加减：捏合 / 滚轮 / 快捷键都能缩放，百分比按钮还能一键回 100%。
		return compact ? items.filter((slot) => slot.key !== "zoom-out" && slot.key !== "zoom-in") : items;
	}, [
		compact,
		history,
		designSystemsActive,
		pendingNotes,
		onDesignSystems,
		onToolChange,
		onZoomDelta,
		onZoomReset,
		t,
		tool,
		zoomSource,
	]);

	const slotsRef = useRef(slots);
	slotsRef.current = slots;

	/** 条目增删会挪动中心点，缓存作废；ZoomValue 固定最小宽度，缩放读数变化不再作废。 */
	// biome-ignore lint/correctness/useExhaustiveDependencies: 只在布局宽度可能变化时作废缓存
	useEffect(() => {
		centersRef.current = null;
		dockLeftRef.current = null;
	}, [slots.length, compact]);

	useEffect(
		() => () => {
			if (hoverRafRef.current !== 0) cancelAnimationFrame(hoverRafRef.current);
		},
		[],
	);

	const resetMagnify = () => {
		if (hoverRafRef.current !== 0) {
			cancelAnimationFrame(hoverRafRef.current);
			hoverRafRef.current = 0;
		}
		dockLeftRef.current = null;
		setScales((current) => (current.length === 0 ? current : []));
	};

	const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (reducedMotion || compact) return;
		const dock = dockRef.current;
		if (!dock) return;
		pendingClientXRef.current = event.clientX;
		if (hoverRafRef.current !== 0) return;
		hoverRafRef.current = requestAnimationFrame(() => {
			hoverRafRef.current = 0;
			const currentDock = dockRef.current;
			if (!currentDock) return;
			const centers = (centersRef.current ??= slotRefs.current.map((element) =>
				element ? element.offsetLeft + element.offsetWidth / 2 : Number.POSITIVE_INFINITY,
			));
			const dockLeft = (dockLeftRef.current ??= currentDock.getBoundingClientRect().left);
			const x = pendingClientXRef.current - dockLeft;
			const currentSlots = slotsRef.current;
			setScales(
				centers.map((center, index) => (currentSlots[index]?.type !== "item" ? 1 : dockMagnifyScale(Math.abs(x - center)))),
			);
		});
	};

	const peakIndex = useMemo(() => {
		let best = -1;
		let bestScale = 1.04;
		scales.forEach((scale, index) => {
			if (slots[index]?.type !== "item") return;
			if (scale > bestScale) {
				bestScale = scale;
				best = index;
			}
		});
		return best;
	}, [scales, slots]);

	const peakSlot = peakIndex >= 0 ? slots[peakIndex] : undefined;
	const peakLabel = peakSlot?.type === "item" ? peakSlot.label : null;

	return (
		// 底部居中；z-40 与顶部按钮组同层，压过沉浸式渐变遮罩。
		// 外层不吃指针：放大溢出与浮标签留的空白区不能挡住画布手势。
		<div
			className="pointer-events-none absolute bottom-3 left-1/2 z-40"
			// maxWidth：再窄也不超出视口两侧各 12px 的边距。
			style={{
				transform: `translate(-50%, ${-lift}px)`,
				transition: BOTTOM_PANEL_TRANSITION,
				maxWidth: "calc(100% - 24px)",
			}}
		>
			{/* 放大只用 transform（origin-bottom），图标向上溢出 dock，chrome 本身不变高 */}
			<div className={`relative inline-flex max-w-full flex-col items-center pt-9 ${density === "tight" ? "" : "overflow-visible"}`}>
				{peakLabel ? (
					<div
						className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-border/70 bg-popover/95 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-popover-foreground shadow-sm"
						style={{ left: centersRef.current?.[peakIndex] }}
					>
						{peakLabel}
					</div>
				) : null}
				{/* 不透明底、不加 backdrop-blur：底下是一直在平移缩放、还有活体 iframe 在动的画布，
				    背景模糊每帧都得重读背后像素再做一遍高斯，画布上的其他浮层同理。 */}
				{/* biome-ignore lint/a11y/noStaticElementInteractions: swallow canvas gestures under the bar */}
				<div
					ref={dockRef}
					data-astravia-design-scrollable={density === "tight" ? "" : undefined}
					className={`pointer-events-auto relative inline-flex max-w-full items-end rounded-full border border-border/80 bg-popover px-1.5 py-1 shadow-md ${
						// 最窄档放不下就横向滚动，不再超出视口；此时已关闭放大，不需要溢出。
						density === "tight" ? "overflow-x-auto [scrollbar-width:none]" : "overflow-visible"
					}`}
					style={{ gap }}
					// 托手/空格态下画布根节点会在 pointerdown 时 setPointerCapture 接管平移，
					// 指针捕获会把 click 改派给画布根，工具栏按钮就永远点不动了（切不回选择工具）。
					onPointerDown={(event) => event.stopPropagation()}
					onPointerMove={(event) => {
						event.stopPropagation();
						handlePointerMove(event);
					}}
					onPointerUp={(event) => event.stopPropagation()}
					onPointerLeave={resetMagnify}
				>
					{slots.map((slot, index) => {
						if (slot.type === "divider") {
							return (
								<span
									key={slot.key}
									ref={(element) => {
										slotRefs.current[index] = element;
									}}
									className="w-px shrink-0 self-center bg-border"
									style={{ height: iconSize * 0.55 }}
									aria-hidden
								/>
							);
						}

						if (slot.type === "notes-switch") {
							return (
								<NotesVisibilitySwitch
									key={slot.key}
									ref={(element) => {
										slotRefs.current[index] = element;
									}}
									visible={notesVisible}
									onToggle={onToggleNotes}
									// 与左邻的备注工具拼成一颗胶囊：同底色、同缩放、贴在一起（抵掉 dock 的 gap）。
									joinedActive={tool === "note"}
									scale={scales[index - 1] ?? 1}
									transition={dockTransition(reducedMotion)}
									size={iconSize}
									style={{ marginLeft: -gap }}
								/>
							);
						}

						const scale = scales[index] ?? 1;
						return (
							<button
								key={slot.key}
								ref={(element) => {
									slotRefs.current[index] = element;
								}}
								type="button"
								title={slot.label}
								aria-label={slot.label}
								aria-pressed={slot.active}
								disabled={slot.disabled}
								onClick={slot.onClick}
								className={`relative z-[1] flex shrink-0 origin-bottom items-center justify-center rounded-full border border-transparent outline-none will-change-transform focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 ${
									slot.active
										? "bg-primary text-primary-foreground"
										: "bg-secondary text-foreground hover:bg-accent"
								} ${slot.disabled ? "pointer-events-none opacity-40" : ""} ${slot.wide ? "px-2.5" : ""} ${slot.key === "note" ? "rounded-r-none" : ""} ${scale > 1.02 ? "z-[2]" : ""}`}
								style={{
									width: slot.wide ? undefined : iconSize,
									minWidth: slot.wide ? iconSize + 12 : undefined,
									height: iconSize,
									transform: `scale(${scale})`,
									transition: dockTransition(reducedMotion),
								}}
							>
								{slot.content}
								{slot.badge !== undefined && slot.badge > 0 ? (
									<span
										className="absolute -right-1 -top-1 flex min-w-[14px] items-center justify-center rounded-full px-[3px] text-[9px] font-semibold leading-[14px] tabular-nums text-white"
										style={{ background: "#2563eb", boxShadow: "0 1px 3px -1px rgba(0,0,0,.4)" }}
									>
										{slot.badge > 99 ? "99+" : slot.badge}
									</span>
								) : null}
							</button>
						);
					})}
				</div>
			</div>
		</div>
	);
});
