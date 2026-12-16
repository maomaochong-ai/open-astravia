import { cn } from "@shared/lib/utils";
import { useCallback, useRef } from "react";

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

export function SettingsContent({
	children,
	overlay,
	rootClassName,
	fill = false,
}: SettingsContentProps): JSX.Element {
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const topFadeRef = useRef<HTMLDivElement | null>(null);
	const sync = useCallback(() => {
		const fade = topFadeRef.current;
		if (!fade) return;
		const next = (scrollRef.current?.scrollTop ?? 0) > 0 ? "true" : "false";
		if (fade.dataset.scrolled !== next) fade.dataset.scrolled = next;
	}, []);

	return (
		// 外层只负责定位：悬浮层按这条内容列居中，而不是按整个窗口。
		<div className="relative flex min-h-0 min-w-0 flex-1">
			<div
				ref={scrollRef}
				onScroll={fill ? undefined : sync}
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
			{/* 用独立渐变叠层代替滚动容器上的 mask-image，避免 Chromium 每帧分配全视口离屏蒙版层，
			    并用 DOM data 属性切换显隐，滚动过程零 React 重渲染。 */}
			{!fill ? (
				<div
					ref={topFadeRef}
					aria-hidden="true"
					data-settings-top-fade=""
					data-scrolled="false"
					className="pointer-events-none absolute inset-x-0 top-0 z-[5] h-[88px] bg-gradient-to-b from-background via-background/70 to-transparent opacity-0 transition-opacity duration-150 data-[scrolled=true]:opacity-100"
				/>
			) : null}
			{overlay ? (
				<div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center bg-gradient-to-t from-background via-background/85 to-transparent pt-16 pb-5">
					<div className="pointer-events-auto flex items-center gap-2">{overlay}</div>
				</div>
			) : null}
		</div>
	);
}
