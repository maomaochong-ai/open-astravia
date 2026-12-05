import { Dialog } from "radix-ui";
import { type ComponentProps, type ReactNode, useRef } from "react";

type ContentProps = ComponentProps<typeof Dialog.Content>;

export interface StageDialogContentProps {
	artwork: ReactNode;
	/** Caption column beside the artwork; leave it out to let the artwork stand alone. */
	children?: ReactNode;
	/**
	 * Accessible name of the round close button in the top-right corner of the window.
	 * Leave it out when the caption column already offers a way to close.
	 */
	closeLabel?: string;
	/**
	 * Call `preventDefault()` to keep focus off the first control when the stage opens.
	 * Focus then lands on the stage itself, so it never stays on the opener outside the modal.
	 */
	onOpenAutoFocus?: ContentProps["onOpenAutoFocus"];
	/** Needed when the dialog is opened without a `Dialog.Trigger`, so focus can return to the opener. */
	onCloseAutoFocus?: ContentProps["onCloseAutoFocus"];
}

/**
 * Full-window stage for one piece of artwork: no card, just a blurred backdrop that closes on click.
 * Render it inside a Dialog root, and give it a Dialog title and description (visually hidden is fine).
 */
export function StageDialogContent({
	artwork,
	children,
	closeLabel,
	onOpenAutoFocus,
	onCloseAutoFocus,
}: StageDialogContentProps) {
	const contentRef = useRef<HTMLDivElement>(null);
	return (
		<Dialog.Portal>
			<Dialog.Overlay
				data-slot="dialog-overlay"
				className="no-drag fixed inset-0 z-50 bg-background/80 backdrop-blur-md"
			/>
			<Dialog.Content
				data-slot="dialog-stage"
				ref={contentRef}
				onOpenAutoFocus={(event) => {
					onOpenAutoFocus?.(event);
					// Radix skips its own container fallback once the event is cancelled.
					if (event.defaultPrevented) contentRef.current?.focus({ preventScroll: true });
				}}
				onCloseAutoFocus={onCloseAutoFocus}
				className="no-drag fixed inset-0 z-50 overflow-y-auto outline-none"
			>
				<Dialog.Close asChild>
					<button type="button" tabIndex={-1} aria-hidden="true" className="fixed inset-0 cursor-default" />
				</Dialog.Close>
				<div className="pointer-events-none relative flex min-h-full items-center justify-center px-8 py-10">
					<div className="flex max-w-full flex-wrap items-start justify-center gap-x-10 gap-y-6">
						<div className="pointer-events-auto min-w-0 max-w-full">{artwork}</div>
						{children ? (
							<div className="pointer-events-auto flex w-[240px] max-w-full flex-col pt-1">{children}</div>
						) : null}
					</div>
				</div>
				{/* 48px from the top: clears the Windows caption buttons in the same corner. */}
				{closeLabel ? (
					<Dialog.Close asChild>
						<button
							type="button"
							title={closeLabel}
							aria-label={closeLabel}
							// 浅色舞台本身就亮，白底加投影只剩一团灰影；浅色用实色灰底，深色仍是白底黑叉。
							className="fixed top-12 right-6 flex h-9 w-9 items-center justify-center rounded-full bg-muted text-foreground outline-none transition-[transform,background-color] hover:scale-105 hover:bg-accent active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:bg-white dark:text-black dark:shadow-md dark:hover:bg-white"
						>
							<span aria-hidden className="icon-[mdi--close] h-5 w-5" />
						</button>
					</Dialog.Close>
				) : null}
			</Dialog.Content>
		</Dialog.Portal>
	);
}
