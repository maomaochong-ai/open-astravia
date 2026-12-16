import { useEffect, useState } from "react";
import { formatUiZoomPercent, UI_ZOOM_STEPS, uiZoomStepIndex } from "../../../shared/ui-zoom";

const HUD_VISIBLE_MS = 1200;
/** 与 `duration-200` 淡出动画一致；淡出后彻底卸载，不把 fixed 浮层常驻在合成树里。 */
const HUD_FADE_MS = 200;

/**
 * 快捷键缩放时在右上角短暂提示当前档位。只响应快捷键（主进程单独的通道），
 * 设置页滑块拖动自带数值显示，不重复弹。
 */
export function UiZoomHud(): JSX.Element | null {
	const [factor, setFactor] = useState<number | null>(null);
	const [visible, setVisible] = useState(false);

	useEffect(() => {
		let hideTimer: ReturnType<typeof setTimeout> | undefined;
		let unmountTimer: ReturnType<typeof setTimeout> | undefined;
		const off = window.astravia.uiZoom.onShortcutZoom((value) => {
			setFactor(value);
			setVisible(true);
			clearTimeout(hideTimer);
			clearTimeout(unmountTimer);
			hideTimer = setTimeout(() => {
				setVisible(false);
				unmountTimer = setTimeout(() => setFactor(null), HUD_FADE_MS);
			}, HUD_VISIBLE_MS);
		});
		return () => {
			clearTimeout(hideTimer);
			clearTimeout(unmountTimer);
			off();
		};
	}, []);

	if (factor === null) return null;
	const activeIndex = uiZoomStepIndex(factor);
	return (
		<div
			role="status"
			aria-live="polite"
			data-visible={visible}
			className="frosted-surface pointer-events-none fixed right-4 top-4 z-[200] flex flex-col items-center gap-1.5 rounded-xl border border-border/60 bg-popover/95 px-4 py-2.5 text-popover-foreground shadow-lg backdrop-blur-xl transition-opacity duration-200 data-[visible=false]:opacity-0"
		>
			<span className="text-lg font-semibold tabular-nums leading-none">{formatUiZoomPercent(factor)}</span>
			<span className="flex items-center gap-1" aria-hidden="true">
				{UI_ZOOM_STEPS.map((step, index) => (
					<span
						key={step}
						className={`h-1 rounded-full transition-[width,background-color] ${index === activeIndex ? "w-4 bg-primary" : "w-1 bg-muted-foreground/40"}`}
					/>
				))}
			</span>
		</div>
	);
}
