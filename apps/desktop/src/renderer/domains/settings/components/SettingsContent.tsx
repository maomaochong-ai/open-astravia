import { cn } from "@shared/lib/utils";
import { useCallback, useRef, useState } from "react";

export interface SettingsContentProps {
	children: React.ReactNode;
	/** 贴在内容列底部、随视图占位而不是随窗口定位的悬浮层。 */
	overlay?: React.ReactNode;
	rootClassName?: string;
	/**
	 * 内容自己占满并管理滚动（内嵌的插件工作区视图就是这种整页 surface）。
	 * 缺省由设置内容区滚动，与其它设置页一致。
	 */
	fill?: boolean;
}

/**
 * 沉浸式页头下滚上去的内容要压淡，页头里的按钮组才看得清，但不能整块消失。
 * 页头约占顶部 52px：越往上一路压到接近透明，48px 处留一点可读的残影，88px 恢复实心；
 * 只在真的滚动后启用，静止时首屏内容（已经从页头之下开始）不会无故被淡掉。
 */
const SCROLLED_MASK = "linear-gradient(to bottom, transparent 0, rgb(0 0 0 / 0.35) 48px, black 88px)";

export function SettingsContent({
	children,
	overlay,
	rootClassName,
	fill = false,
}: SettingsContentProps): JSX.Element {
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const [scrolled, setScrolled] = useState(false);
	const sync = useCallback(() => {
		const next = (scrollRef.current?.scrollTop ?? 0) > 0;
		setScrolled((prev) => (prev === next ? prev : next));
	}, []);

	return (
		// 外层只负责定位：悬浮层按这条内容列居中，而不是按整个窗口。
		<div className="relative flex min-h-0 min-w-0 flex-1">
			<div
				ref={scrollRef}
				onScroll={fill ? undefined : sync}
				style={scrolled ? { maskImage: SCROLLED_MASK, WebkitMaskImage: SCROLLED_MASK } : undefined}
				className={cn(
					"no-scrollbar flex min-h-0 min-w-0 flex-1 flex-col bg-background",
					fill ? "overflow-hidden" : "overflow-y-auto",
					// 沉浸式页头下，内容自己让出页头高度；插件整页视图自己管滚动，不参与。
					!fill && "settings-scroll-surface",
					rootClassName,
				)}
			>
				{children}
			</div>
			{overlay ? (
				<div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center bg-gradient-to-t from-background via-background/85 to-transparent pb-5 pt-16">
					<div className="pointer-events-auto flex items-center gap-2">{overlay}</div>
				</div>
			) : null}
		</div>
	);
}
