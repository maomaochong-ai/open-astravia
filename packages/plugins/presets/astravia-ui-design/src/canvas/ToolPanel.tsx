import { memo, type ReactNode, useEffect, useState } from "react";

/** 从底部伸起时高度固定：工具栏抬升的距离据此推算，两边的动画才能同步。 */
const BOTTOM_PANEL_HEIGHT = 196;
/** 面板与它上面的工具栏之间留的间距。 */
const BOTTOM_PANEL_GAP = 8;
/** 面板开着时底部工具栏要抬高多少。 */
export const BOTTOM_PANEL_LIFT = BOTTOM_PANEL_HEIGHT + BOTTOM_PANEL_GAP;
/** 从右侧滑出时的宽度，够放两列预设卡片。 */
const SIDE_PANEL_WIDTH = 272;
/** 右侧竖排工具栏占的宽度（12 边距 + 42 栏宽）加间距，右侧各面板都贴在它左边。 */
export const SIDE_PANEL_OFFSET = 62;
/** 右侧面板开着时从画布右边占走的总宽度（工具栏 + 面板）。 */
export const SIDE_PANEL_INSET = SIDE_PANEL_OFFSET + SIDE_PANEL_WIDTH;
/** 右上角按钮组的高度，右侧面板从它下面开始。 */
const SIDE_PANEL_TOP = 56;
/** 收起过渡时长（与 TOOL_PANEL_TRANSITION 的 transform 时长一致），收完后卸载子节点。 */
const TOOL_PANEL_CLOSE_MS = 360;

/** 工具栏跟面板用同一条缓动，一起升降才不会错开。 */
export const TOOL_PANEL_TRANSITION = "transform 360ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease";

interface ToolPanelProps {
	open: boolean;
	/** 跟着工具栏走：工具栏在底部就从底部伸起，竖排在右侧就从右侧滑出。 */
	side: "bottom" | "right";
	/** 顶部被查看模式横幅占掉的高度（px），只影响右侧面板。 */
	offsetTop?: number;
	label: string;
	children: ReactNode;
}

/**
 * 画布工具的通用扩展面板：某个工具需要一块比浮层更大的操作区时，从工具栏那一侧展开。
 * 底部：伸起一块通栏圆角面板，工具栏同时被它顶高（见 ControlBar 的 lift）。
 * 右侧：从工具栏底下滑到它左边，工具栏不动，刚点过的按钮还在光标下。
 * 以后各工具的扩展面板都挂在这里，这个壳只管位置、动效和不吃画布手势。
 *
 * 不裁剪溢出：底部面板里的下拉菜单要朝上伸出面板之外（卡片行自己有横向滚动）。
 *
 * 初始关闭时不挂载子节点；打开后再收起时保留到 360ms 收起动画结束再卸载，兼顾动效与零空闲开销。
 */
export const ToolPanel = memo(function ToolPanel({ open, side, offsetTop = 0, label, children }: ToolPanelProps) {
	const [mounted, setMounted] = useState(open);

	useEffect(() => {
		if (open) {
			setMounted(true);
			return;
		}
		if (!mounted) return;
		const timer = window.setTimeout(() => setMounted(false), TOOL_PANEL_CLOSE_MS);
		return () => window.clearTimeout(timer);
	}, [open, mounted]);

	return (
		<section
			aria-label={label}
			aria-hidden={!open}
			inert={!open}
			data-astravia-design-tool-panel={side}
			data-astravia-design-scrollable=""
			className={`pointer-events-auto absolute bottom-3 z-30 rounded-2xl bg-popover shadow-lg ${side === "bottom" ? "right-3 left-3" : ""}`}
			style={{
				...(side === "bottom"
					? { height: BOTTOM_PANEL_HEIGHT, transform: open ? "translateY(0)" : "translateY(calc(100% + 24px))" }
					: {
							right: SIDE_PANEL_OFFSET,
							top: SIDE_PANEL_TOP + offsetTop,
							width: SIDE_PANEL_WIDTH,
							transform: open ? "translateX(0)" : `translateX(calc(100% + ${SIDE_PANEL_OFFSET + 12}px))`,
						}),
				opacity: open ? 1 : 0,
				transition: TOOL_PANEL_TRANSITION,
				// 收起后的位置在视口外，pointer-events 交给 inert 管；这里不再多加一层。
			}}
			// 同底部工具栏：不截断的话画布根会在 pointerdown 时捕获指针，面板里的按钮点不动。
			onPointerDown={(event) => event.stopPropagation()}
			onPointerMove={(event) => event.stopPropagation()}
			onPointerUp={(event) => event.stopPropagation()}
			onWheel={(event) => event.stopPropagation()}
		>
			{open || mounted ? children : null}
		</section>
	);
});
