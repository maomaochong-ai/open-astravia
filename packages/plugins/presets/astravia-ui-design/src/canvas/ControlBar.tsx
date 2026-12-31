import { useTranslation } from "@astravia-org/plugin-sdk";
import { Tooltip } from "@astravia-org/ui";
import { memo, type ReactNode, useMemo, useSyncExternalStore } from "react";
import type { DockDensity } from "./responsive";
import { NotesVisibilitySwitch } from "./NotesVisibilitySwitch";
import { TOOL_PANEL_TRANSITION } from "./ToolPanel";

/** 工具按钮的边长与间距（px）。 */
const DOCK_ICON = 34;
const DOCK_GAP = 6;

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
	/** 竖排贴在画布右侧（独立模式）；缺省横排在底部居中。 */
	vertical?: boolean;
	/** 画布变窄（竖排时是变矮）时的档位（见 responsive.ts）；缺省 full。 */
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
			/** 右上角角标数字（备注待处理数）。absolute 定位，不影响 dock 宽度。 */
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
	eye: (
		<svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" strokeLinejoin="round" />
			<circle cx="12" cy="12" r="2.75" />
		</svg>
	),
	eyeOff: (
		<svg viewBox="0 0 24 24" className="size-4 opacity-55" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			<path
				d="M9.9 5.8A8.6 8.6 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 01-2.7 3.4M6.3 7.3A16.4 16.4 0 002.5 12S6 18.5 12 18.5a9 9 0 004.4-1.2M10 10a2.75 2.75 0 003.9 3.9M4 4l16 16"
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
	narrow,
}: {
	/** 竖排时只有一个按钮宽，字要小一号。 */
	narrow: boolean;
	zoom: { get(): number; subscribe(listener: () => void): () => void };
}) {
	const zoom = useSyncExternalStore(zoomSource.subscribe, zoomSource.get);
	return (
		<span className={`inline-block text-center tabular-nums ${narrow ? "text-[10px]" : "min-w-[3.2em] text-xs"}`}>
			{Math.round(zoom * 100)}%
		</span>
	);
});

/**
 * 画布的工具栏，底部居中横排，或贴右侧竖排（选择 / 托手 / 画框 / 备注 / 设计体系 / 缩放）。
 * 导出渲染图不在这里：它不依赖选中集，入口在顶栏。
 */
export const ControlBar = memo(function ControlBar({
	tool,
	zoom: zoomSource,
	designSystemsActive,
	pendingNotes,
	notesVisible,
	onToggleNotes,
	lift = 0,
	vertical = false,
	density = "full",
	history,
	onToolChange,
	onZoomDelta,
	onZoomReset,
	onDesignSystems,
}: ControlBarProps) {
	const { t } = useTranslation();
	// 窄档：按钮略小、间距收紧。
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
			// 竖排只有一个按钮宽，横向拨动的开关塞不下：换成眼睛图标，睁 / 闭就是显示 / 隐藏。
			vertical
				? {
						type: "item",
						key: "notes-visibility",
						label: t(notesVisible ? "notes.visibility.hide" : "notes.visibility.show"),
						active: false,
						onClick: onToggleNotes,
						content: notesVisible ? icons.eye : icons.eyeOff,
					}
				: { type: "notes-switch", key: "notes-switch" },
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
				wide: !vertical,
				onClick: onZoomReset,
				content: <ZoomValue zoom={zoomSource} narrow={vertical} />,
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
		vertical,
		history,
		designSystemsActive,
		pendingNotes,
		notesVisible,
		onToggleNotes,
		onDesignSystems,
		onToolChange,
		onZoomDelta,
		onZoomReset,
		t,
		tool,
		zoomSource,
	]);

	const tooltipSide = vertical ? "left" : "top";

	return (
		// 底部居中，或右侧垂直居中；z-40 与顶部按钮组同层，压过沉浸式渐变遮罩。
		<div
			data-astravia-design-dock={vertical ? "right" : "bottom"}
			className={`pointer-events-none absolute z-40 flex ${vertical ? "top-1/2 right-3" : "bottom-3 left-1/2"}`}
			// 再窄（矮）也不超出视口：横排两侧各留 12px，竖排上下让出标题区。
			style={
				vertical
					? { transform: "translateY(-50%)", maxHeight: "calc(100% - 120px)" }
					: {
							transform: `translate(-50%, ${-lift}px)`,
							transition: TOOL_PANEL_TRANSITION,
							maxWidth: "calc(100% - 24px)",
						}
			}
		>
			{/* 不透明底、不加 backdrop-blur：底下是一直在平移缩放、还有活体 iframe 在动的画布，
			    背景模糊每帧都得重读背后像素再做一遍高斯，画布上的其他浮层同理。 */}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: swallow canvas gestures under the bar */}
			<div
				data-astravia-design-scrollable={density === "tight" ? "" : undefined}
				className={`pointer-events-auto relative flex items-center rounded-full bg-popover shadow-md ${
					vertical ? "min-h-0 flex-col px-1 py-1.5" : "min-w-0 px-1.5 py-1"
				} ${
					// 最窄档放不下就滚动，不再超出视口。
					density === "tight" ? `${vertical ? "overflow-y-auto" : "overflow-x-auto"} [scrollbar-width:none]` : ""
				}`}
				style={{ gap }}
				// 托手/空格态下画布根节点会在 pointerdown 时 setPointerCapture 接管平移，
				// 指针捕获会把 click 改派给画布根，工具栏按钮就永远点不动了（切不回选择工具）。
				onPointerDown={(event) => event.stopPropagation()}
				onPointerMove={(event) => event.stopPropagation()}
				onPointerUp={(event) => event.stopPropagation()}
			>
				{slots.map((slot) => {
					if (slot.type === "divider") {
						return (
							<span
								key={slot.key}
								className={`shrink-0 bg-border ${vertical ? "h-px" : "w-px"}`}
								style={{ [vertical ? "width" : "height"]: iconSize * 0.55 }}
								aria-hidden
							/>
						);
					}

					if (slot.type === "notes-switch") {
						return (
							<NotesVisibilitySwitch
								key={slot.key}
								visible={notesVisible}
								onToggle={onToggleNotes}
								// 与左邻的备注工具拼成一颗胶囊：同底色、贴在一起（抵掉 dock 的 gap）。
								joinedActive={tool === "note"}
								size={iconSize}
								style={{ marginLeft: -gap }}
							/>
						);
					}

					return (
						<Tooltip key={slot.key} content={slot.label} side={tooltipSide}>
							<button
								type="button"
								aria-label={slot.label}
								aria-pressed={slot.active}
								disabled={slot.disabled}
								onClick={slot.onClick}
								className={`relative flex shrink-0 items-center justify-center rounded-full border border-transparent outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 ${
									slot.active ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground hover:bg-accent"
								} ${slot.disabled ? "pointer-events-none opacity-40" : ""} ${slot.wide ? "px-2.5" : ""} ${
									slot.key === "note" && !vertical ? "rounded-r-none" : ""
								}`}
								style={{
									width: slot.wide ? undefined : iconSize,
									minWidth: slot.wide ? iconSize + 12 : undefined,
									height: iconSize,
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
						</Tooltip>
					);
				})}
			</div>
		</div>
	);
});
