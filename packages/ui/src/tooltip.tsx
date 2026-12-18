import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { cn } from "./utils";

/**
 * 轻提示：鼠标停留（或键盘聚焦）时在触发器旁浮出一行说明。
 *
 * 内容通过 Portal 挂到文档末尾，因此不会被祖先的 `overflow: hidden` 裁掉，也不受
 * 侧栏 / 活动面板的层叠上下文挤压——这正是「圈内绝对定位的提示看不见」那类问题的解。
 * 只读提示，不承接交互：内容默认 `pointer-events-none`，鼠标移过去不会闪。
 */
function TooltipProvider({
	delayDuration = 200,
	...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
	return <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} {...props} />;
}

function Tooltip({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
	return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

function TooltipTrigger({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
	return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

interface TooltipContentProps extends React.ComponentProps<typeof TooltipPrimitive.Content> {
	/** 挂载到哪个容器；默认渲染到 body。 */
	portalContainer?: React.ComponentProps<typeof TooltipPrimitive.Portal>["container"];
}

function TooltipContent({ className, sideOffset = 8, portalContainer, ...props }: TooltipContentProps) {
	return (
		<TooltipPrimitive.Portal container={portalContainer}>
			<TooltipPrimitive.Content
				data-slot="tooltip-content"
				sideOffset={sideOffset}
				className={cn(
					"pointer-events-none z-50 max-w-64 whitespace-pre-line rounded-xl border-0 px-3 py-1.5 text-[12px] leading-[1.45] text-popover-foreground backdrop-blur-xl backdrop-saturate-150",
					"bg-[color-mix(in_srgb,var(--popover)_90%,transparent)]",
					"shadow-[inset_0_1px_0_rgb(255_255_255/0.12),inset_0_-1px_0_rgb(255_255_255/0.04),0_8px_24px_-6px_rgb(0_0_0/0.28)]",
					"data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95",
					"data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
					className,
				)}
				{...props}
			/>
		</TooltipPrimitive.Portal>
	);
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
