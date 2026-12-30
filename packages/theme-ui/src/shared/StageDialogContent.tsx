import { Dialog } from "radix-ui";
import { cn } from "@astravia-org/ui/utils";
import {
	type ComponentProps,
	type PointerEvent,
	type ReactNode,
	type SyntheticEvent,
	useRef,
} from "react";

type ContentProps = ComponentProps<typeof Dialog.Content>;

export interface StageDialogContentProps {
	/**
	 * The main content. Its own area keeps clicks to itself; put `data-stage-backdrop` on a layout
	 * container such as a card grid to make the gaps between its children close the stage too.
	 */
	artwork: ReactNode;
	/** Caption column beside the artwork; leave it out to let the artwork stand alone. */
	children?: ReactNode;
	/**
	 * Icon entries placed immediately left of the close button (settings, share…).
	 * The stage owns their size and spacing so two plugins cannot drift apart.
	 */
	headerActions?: ReactNode;
	/**
	 * Accessible name of the round close button in the top-right corner of the window.
	 * Leave it out when the caption column already offers a way to close.
	 */
	closeLabel?: string;
	/**
	 * Whether clicking the backdrop closes the stage. Set false when the stage requires
	 * an explicit action, such as a launch tip that only leaves through its own buttons.
	 */
	dismissOnBackdrop?: boolean;
	/**
	 * 无障碍标题与说明。
	 *
	 * 必须由舞台自己渲染：插件从自己 bundle 里拿到的 `Dialog.Title` 是另一份 radix 实例，
	 * Context 不通，插在舞台里会直接抛 `DialogTitle must be used within Dialog`，整块槽位被
	 * 错误边界吞掉（表现就是「点了没反应」）。调用方只给字符串，标题与说明只影响读屏。
	 */
	title?: string;
	description?: string;
	/**
	 * Call `preventDefault()` to keep focus off the first control when the stage opens.
	 * Focus then lands on the stage itself, so it never stays on the opener outside the modal.
	 */
	onOpenAutoFocus?: ContentProps["onOpenAutoFocus"];
	/** Needed when the dialog is opened without a `Dialog.Trigger`, so focus can return to the opener. */
	onCloseAutoFocus?: ContentProps["onCloseAutoFocus"];
	/** 取消自动聚焦，把首焦点留给打开它的触发器（悬停卡片里弹舞台时必须取消，否则触发器的 blur 会立刻把卡关掉）。 */
	preventAutoFocus?: boolean;
	/**
	 * 把画布与说明列包进一块悬浮面板（圆角、投影、面板底色）。
	 * 纯展示型舞台（画廊）不需要；需要被人「在上面做选择」的舞台（改写、挑风格）必须要有，
	 * 否则内容直接铺在模糊背景上，读不出边界。
	 */
	floatingSurface?: boolean;
}

/** True when the event landed on empty stage space inside the artwork, not on anything the artwork draws. */
function isOnBackdrop(event: SyntheticEvent<HTMLElement>): boolean {
	const { currentTarget, target } = event;
	// Events of dialogs opened from the artwork bubble through React but live outside this DOM subtree.
	if (!(target instanceof HTMLElement) || !currentTarget.contains(target)) return false;
	return target === currentTarget || target.hasAttribute("data-stage-backdrop");
}

/**
 * Full-window stage for one piece of artwork: no card, just a blurred backdrop that closes on click.
 * Render it inside a Dialog root, and give it a Dialog title and description (visually hidden is fine).
 */
export function StageDialogContent({
	artwork,
	children,
	headerActions,
	closeLabel,
	dismissOnBackdrop = true,
	title,
	description,
	onOpenAutoFocus,
	onCloseAutoFocus,
	preventAutoFocus = false,
	floatingSurface = false,
}: StageDialogContentProps) {
	const contentRef = useRef<HTMLDivElement>(null);
	const backdropRef = useRef<HTMLButtonElement>(null);
	// A drag that starts on a card and ends in a gap also clicks the gap, so the press has to start there too.
	const pressedBackdrop = useRef(false);
	return (
		<Dialog.Portal>
			<Dialog.Overlay
				data-slot="stage-dialog-overlay"
				className="no-drag fixed inset-0 z-50 bg-background/80 backdrop-blur-md"
			/>
			<Dialog.Content
				data-slot="dialog-stage"
				ref={contentRef}
				// 另一层模态浮层（下拉、选择框等）后挂载时，Radix 会把本层的 Content 置为
				// pointer-events: none，整张舞台看得见却点不动；舞台铺满窗口，指针事件始终归它。
				style={{ pointerEvents: "auto" }}
				onOpenAutoFocus={(event) => {
					// 调用方要求「不抢焦点」时直接放弃自动聚焦，也不回填 contentRef：
					// 从悬停卡片里弹舞台时，一旦把焦点搬进舞台，触发器的 blur 会当场把卡关掉。
					if (preventAutoFocus) {
						event.preventDefault();
						onOpenAutoFocus?.(event);
						return;
					}
					onOpenAutoFocus?.(event);
					// Radix skips its own container fallback once the event is cancelled. 只有焦点
					// 没落在舞台里时才补回容器：调用方往往已经把首焦点放到自己的输入框上了
					// （问答批注一打开就能打字），再把焦点抢回容器，用户点进去才发现要重新点一次。
					const content = contentRef.current;
					if (event.defaultPrevented && !content?.contains(document.activeElement))
						content?.focus({ preventScroll: true });
				}}
				onCloseAutoFocus={onCloseAutoFocus}
				className="no-drag fixed inset-0 z-50 overflow-y-auto outline-none"
			>
				{dismissOnBackdrop ? (
					<Dialog.Close asChild>
						<button
							ref={backdropRef}
							type="button"
							tabIndex={-1}
							aria-hidden="true"
							className="fixed inset-0 z-0 cursor-default"
						/>
					</Dialog.Close>
				) : null}
				{/* 读屏需要的标题/说明：视觉上不占位，语义上必须有。 */}
				{title ? <Dialog.Title className="sr-only">{title}</Dialog.Title> : null}
				{description ? <Dialog.Description className="sr-only">{description}</Dialog.Description> : null}
				<div className="pointer-events-none relative z-10 flex min-h-full items-center justify-center px-8 py-10">
					<div
						className={cn(
							"flex max-w-full flex-wrap items-start justify-center gap-x-10 gap-y-6",
							floatingSurface &&
								"pointer-events-auto rounded-2xl border border-border/60 bg-popover/95 p-5 shadow-[0_16px_40px_-12px_rgb(0_0_0/0.24)] backdrop-blur-xl",
						)}
					>
						<div
							className="pointer-events-auto min-w-0 max-w-full"
							onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
								pressedBackdrop.current = isOnBackdrop(event);
							}}
							onClick={(event) => {
								if (pressedBackdrop.current && isOnBackdrop(event)) backdropRef.current?.click();
								pressedBackdrop.current = false;
							}}
						>
							{artwork}
						</div>
						{children ? (
							<div className="pointer-events-auto flex w-[240px] max-w-full flex-col pt-1">{children}</div>
						) : null}
					</div>
				</div>
				{/* 48px from the top: clears the Windows caption buttons in the same corner. */}
				{headerActions || closeLabel ? (
					<div className="fixed top-12 right-6 z-20 flex items-center gap-2">
						{headerActions}
						{closeLabel ? (
							<Dialog.Close asChild>
								<button
									type="button"
									title={closeLabel}
									aria-label={closeLabel}
									// 浅色舞台本身就亮，白底加投影只剩一团灰影；浅色用实色灰底，深色仍是白底黑叉。
									className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-foreground outline-none transition-[transform,background-color] hover:scale-105 hover:bg-accent active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:bg-white dark:text-black dark:shadow-md dark:hover:bg-white"
								>
									<span aria-hidden className="icon-[mdi--close] h-5 w-5" />
								</button>
							</Dialog.Close>
						) : null}
					</div>
				) : null}
			</Dialog.Content>
		</Dialog.Portal>
	);
}

/** 舞台自带的 Dialog 根：`StageDialogContent` 的焦点回调要透传下去，否则调用方无法把首焦点留给提问框。 */
export interface StageDialogProps extends StageDialogContentProps {
	open: boolean;
	/** 关闭请求：点背景、按 Esc、点右上角关闭都走这里。 */
	onOpenChange: (open: boolean) => void;
}

/**
 * 自带 Dialog 根的全窗舞台。
 *
 * 为什么必须有这个组件：`StageDialogContent` 用的是 theme-ui 自己那份 radix，而插件从共享
 * 作用域拿到的 `Dialog` 是另一份实例——两份 Context 不通，插件里写
 * `<Dialog><StageDialogContent/></Dialog>` 会直接抛
 * `DialogPortal must be used within Dialog`，整个槽位被错误边界吞掉（表现就是「按钮点了没反应」）。
 *
 * 把 Root 收进舞台内部，调用方只描述「开没开 / 怎么关」，模块边界就只剩一个组件，实例对不上也无所谓。
 */
export function StageDialog({ open, onOpenChange, ...content }: StageDialogProps) {
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<StageDialogContent {...content} />
		</Dialog.Root>
	);
}
