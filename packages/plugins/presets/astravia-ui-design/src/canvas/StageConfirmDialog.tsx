import {
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@astravia-org/ui";

interface StageConfirmDialogProps {
	title: string;
	description: string;
	confirmLabel: string;
	cancelLabel: string;
	/** 危险动作用红色确认按钮。 */
	danger?: boolean;
	onConfirm(): void;
	onCancel(): void;
}

/**
 * 压在舞台浮层上的二次确认框。
 *
 * 必须是一层真正的模态 Dialog，不能只是 z-index 更高的 fixed 层：舞台打开时 Radix 给
 * body 设了 `pointer-events: none`，挂在 body 下的普通节点看得见却点不到，点击还会被
 * 当成「点在舞台外面」。嵌套 Dialog 会登记为最上层，点击、Esc 与焦点都归它。
 */
export function StageConfirmDialog({
	title,
	description,
	confirmLabel,
	cancelLabel,
	danger,
	onConfirm,
	onCancel,
}: StageConfirmDialogProps) {
	return (
		// portal 里的 React 事件仍会冒泡到画布根，它的 setPointerCapture 会抢走 click。
		<div
			style={{ display: "contents" }}
			onPointerDown={(event) => event.stopPropagation()}
			onPointerMove={(event) => event.stopPropagation()}
			onPointerUp={(event) => event.stopPropagation()}
			onClick={(event) => event.stopPropagation()}
			onWheel={(event) => event.stopPropagation()}
			onContextMenu={(event) => event.stopPropagation()}
		>
			<Dialog
				open
				onOpenChange={(open) => {
					if (!open) onCancel();
				}}
			>
				<DialogContent role="alertdialog" showCloseButton={false}>
					<DialogHeader>
						<DialogTitle>{title}</DialogTitle>
						<DialogDescription>{description}</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<DialogClose asChild>
							<Button type="button" variant="field">
								{cancelLabel}
							</Button>
						</DialogClose>
						<Button type="button" variant={danger ? "destructive" : "primary"} onClick={onConfirm}>
							{confirmLabel}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
