import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import {
	BUBBLE_FADE_CLASS,
	BUBBLE_FADE_EXIT_CLASS,
	BUBBLE_SHELL_CLASS,
	BUBBLE_SHELL_EXIT_CLASS,
	BubbleArrowAnchor,
	BubbleBackdrop,
	type BubbleLookProps,
} from "./bubble";
import { cn, FLOATING_SURFACE_CLASS } from "./utils";

function Popover({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Root>) {
	return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
	return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

interface PopoverContentProps extends React.ComponentProps<typeof PopoverPrimitive.Content> {
	/**
	 * 挂载到哪个容器。放在抽屉/对话框里时传它们的元素，气泡就不会被渲染到 body
	 * 而脱离父级滚动边界（与 `DropdownMenuContent` 的 `portalContainer` 同一语义）。
	 */
	portalContainer?: React.ComponentProps<typeof PopoverPrimitive.Portal>["container"];
}

function PopoverContent({
	className,
	align = "center",
	sideOffset = 4,
	portalContainer,
	...props
}: PopoverContentProps) {
	return (
		<PopoverPrimitive.Portal container={portalContainer}>
			<PopoverPrimitive.Content
				data-slot="popover-content"
				align={align}
				sideOffset={sideOffset}
				className={cn(
					FLOATING_SURFACE_CLASS,
					"no-drag z-50 flex w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-2.5 p-2.5 text-sm outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
					className,
				)}
				{...props}
			/>
		</PopoverPrimitive.Portal>
	);
}

export interface PopoverBubbleContentProps
	extends Omit<React.ComponentProps<typeof PopoverPrimitive.Content>, "ref" | "asChild">,
		BubbleLookProps {}

/**
 * 点击弹出的气泡：与 `Tooltip` 同一套外观（圆角矩形加指向触发器的小尖角，见 `bubble`），用来代替 `PopoverContent`
 * 那块无尖角的面板。默认从上方弹出、上方放不下翻到下方；`sideOffset` 是触发器到尖端的距离。
 * 只管外观，不加内边距与宽度，由调用方给 `className`。
 */
function PopoverBubbleContent({
	className,
	children,
	shape = "square",
	variant = "glass",
	blur = false,
	surfaceOpacity,
	side = "top",
	align = "center",
	sideOffset = 6,
	collisionPadding = 8,
	...props
}: PopoverBubbleContentProps) {
	const [host, setHost] = React.useState<HTMLDivElement | null>(null);
	const drawn = variant !== "ghost";
	return (
		<PopoverPrimitive.Portal>
			<PopoverPrimitive.Content
				ref={setHost}
				data-slot="popover-bubble"
				data-variant={variant}
				data-shape={shape}
				side={side}
				align={align}
				sideOffset={sideOffset}
				collisionPadding={collisionPadding}
				className={cn(
					BUBBLE_SHELL_CLASS,
					BUBBLE_SHELL_EXIT_CLASS,
					"origin-(--radix-popover-content-transform-origin) text-sm",
					className,
				)}
				{...props}
			>
				{drawn ? (
					<>
						<BubbleBackdrop host={host} shape={shape} variant={variant} blur={blur} surfaceOpacity={surfaceOpacity} fadeOut />
						<BubbleArrowAnchor arrow={PopoverPrimitive.Arrow} />
					</>
				) : null}
				<div className={cn("relative", BUBBLE_FADE_CLASS, BUBBLE_FADE_EXIT_CLASS)}>{children}</div>
			</PopoverPrimitive.Content>
		</PopoverPrimitive.Portal>
	);
}

function PopoverAnchor({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
	return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

function PopoverArrow({ className, ...props }: React.ComponentProps<typeof PopoverPrimitive.Arrow>) {
	return (
		<PopoverPrimitive.Arrow
			data-slot="popover-arrow"
			width={14}
			height={8}
			className={cn("fill-popover drop-shadow-sm", className)}
			{...props}
		/>
	);
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div data-slot="popover-header" className={cn("flex flex-col gap-0.5 text-sm", className)} {...props} />
	);
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
	return <div data-slot="popover-title" className={cn("font-medium", className)} {...props} />;
}

function PopoverDescription({ className, ...props }: React.ComponentProps<"p">) {
	return <p data-slot="popover-description" className={cn("text-muted-foreground", className)} {...props} />;
}

export {
	Popover,
	PopoverAnchor,
	PopoverArrow,
	PopoverBubbleContent,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
};
