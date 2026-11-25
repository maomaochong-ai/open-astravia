import type { ComponentPropsWithoutRef, JSX, ReactNode } from "react";
import { cn } from "@astravia-org/ui/utils";

export interface AppFrameProps extends ComponentPropsWithoutRef<"div"> {
	children: ReactNode;
	contentClassName?: string;
	decoration?: ReactNode;
	overlay?: ReactNode;
}

export function AppFrame({
	children,
	className,
	contentClassName,
	decoration,
	overlay,
	...props
}: AppFrameProps): JSX.Element {
	return (
		<div
			// overflow-clip 而不是 hidden：hidden 仍允许程序化 focus / scrollIntoView 把外框滚起来，
			// 一滚就会连带抬高侧边栏、窗口底部露出空白；滚动只该属于内部视口。
			className={cn("relative isolate flex h-screen w-screen flex-col overflow-clip bg-background", className)}
			{...props}
		>
			{decoration}
			<div
				className={cn("relative z-10 flex min-h-0 flex-1 overflow-visible p-2", contentClassName)}
				data-theme-layout="app.frameContent"
			>
				{children}
			</div>
			{overlay}
		</div>
	);
}
