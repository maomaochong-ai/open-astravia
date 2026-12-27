import * as React from "react";
import { HoverCard as HoverCardPrimitive } from "radix-ui";
import {
	BUBBLE_FADE_CLASS,
	BUBBLE_FADE_EXIT_CLASS,
	BUBBLE_SHELL_CLASS,
	BUBBLE_SHELL_EXIT_CLASS,
	BubbleArrowAnchor,
	BubbleBackdrop,
	type BubbleLookProps,
	type BubbleShape,
	type BubbleVariant,
} from "./bubble";
import { cn } from "./utils";

/**
 * 通用悬停提示：气泡外观（圆角矩形加指向触发器的小尖角，参数与 `ButtonGroup` 同一套，见 `bubble`）。
 * 点击弹出的同款浮层用 `PopoverBubbleContent`。
 *
 * 用法：`<Tooltip content="优化提示词"><button … /></Tooltip>`；`children` 是触发器，可以是另一个 Radix 触发器（`asChild` 合并事件）。
 * 提示里放可点的入口时，`content` 写成函数拿到 `close`，点完入口收起提示。
 *
 * 位置：默认从上方弹出，上方放不下时自动翻到下方（`side` 可改首选方向），尖角跟着翻到另一条边。
 * `sideOffset` 是触发器到尖端的距离。
 *
 * 交互：
 * - 按下触发器立刻收起（不播淡出），并在指针离开触发器前不再弹出：点按钮是要打开别的东西，提示这时冒出来只会闪一下。
 *   Radix 的延时打开计时器不随受控 `open` 取消，所以打开请求要在这里再过一道。
 * - 不随键盘焦点弹出：舞台、对话框关闭时焦点会还给触发器，那时弹出同样是闪一下。
 * - 指针离开触发器后稍等再收，指针能移进气泡里（看完长内容、点里面的入口）；停在气泡上就一直不收。
 */

export type TooltipShape = BubbleShape;
export type TooltipVariant = BubbleVariant;

export interface TooltipApi {
	/** 收起提示，例如点了提示里的入口之后。 */
	close: () => void;
}

export interface TooltipProps
	extends Omit<React.ComponentProps<typeof HoverCardPrimitive.Content>, "content" | "children" | "asChild" | "ref">,
		BubbleLookProps {
	/** 提示内容；函数形式能拿到 `close`。为空（`null` / `undefined` / `false` / `""`）时只渲染触发器。 */
	content: React.ReactNode | ((api: TooltipApi) => React.ReactNode);
	/** 触发器：单个可接收 ref 与事件的元素。 */
	children: React.ReactElement;
	/** 悬停多久后弹出，毫秒，默认 400。 */
	delay?: number;
	/** 暂时不弹（例如触发器自己的浮层正开着）；已弹出的会收起。触发器不会因此重新挂载。 */
	disabled?: boolean;
}

function Tooltip({
	content,
	children,
	shape = "square",
	variant = "glass",
	blur = false,
	surfaceOpacity,
	delay = 400,
	disabled = false,
	side = "top",
	sideOffset = 6,
	collisionPadding = 8,
	className,
	...props
}: TooltipProps) {
	const [open, setOpen] = React.useState(false);
	const [pressed, setPressed] = React.useState(false);
	const [host, setHost] = React.useState<HTMLDivElement | null>(null);
	const pointer = React.useRef({ over: false, pressed: false });
	// 禁用期间收起的提示，解除禁用后不该自己冒回来。
	React.useEffect(() => {
		if (disabled) setOpen(false);
	}, [disabled]);
	const empty = content === null || content === undefined || content === false || content === "";
	if (empty) return children;
	const drawn = variant !== "ghost";
	return (
		<HoverCardPrimitive.Root
			open={open && !disabled}
			onOpenChange={(next) => {
				if (next && (disabled || !pointer.current.over || pointer.current.pressed)) return;
				setOpen(next);
			}}
			openDelay={delay}
			closeDelay={150}
		>
			<HoverCardPrimitive.Trigger
				asChild
				onPointerEnter={() => {
					pointer.current.over = true;
				}}
				onPointerLeave={() => {
					pointer.current = { over: false, pressed: false };
					setPressed(false);
				}}
				onPointerDown={() => {
					pointer.current.pressed = true;
					setPressed(true);
					setOpen(false);
				}}
			>
				{children}
			</HoverCardPrimitive.Trigger>
			<HoverCardPrimitive.Portal>
				<HoverCardPrimitive.Content
					ref={setHost}
					data-slot="tooltip"
					data-variant={variant}
					data-shape={shape}
					side={side}
					sideOffset={sideOffset}
					collisionPadding={collisionPadding}
					className={cn(
						BUBBLE_SHELL_CLASS,
						"flex max-w-64 origin-(--radix-hover-card-content-transform-origin) px-2.5 py-1.5 text-[12px] leading-4",
						!pressed && BUBBLE_SHELL_EXIT_CLASS,
						className,
					)}
					{...props}
				>
					{drawn ? (
						<>
							<BubbleBackdrop host={host} shape={shape} variant={variant} blur={blur} surfaceOpacity={surfaceOpacity} fadeOut={!pressed} />
							<BubbleArrowAnchor arrow={HoverCardPrimitive.Arrow} />
						</>
					) : null}
					<div
						className={cn(
							"relative flex min-w-0 items-center gap-1.5",
							BUBBLE_FADE_CLASS,
							!pressed && BUBBLE_FADE_EXIT_CLASS,
						)}
					>
						{typeof content === "function" ? content({ close: () => setOpen(false) }) : content}
					</div>
				</HoverCardPrimitive.Content>
			</HoverCardPrimitive.Portal>
		</HoverCardPrimitive.Root>
	);
}

export { Tooltip };
