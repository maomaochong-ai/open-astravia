import { useTranslation } from "@astravia-org/plugin-sdk";
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";

interface NodeCanvasContextMenuProps {
	left: number;
	top: number;
	locked: boolean;
	onDuplicate: () => void;
	onBranchNode?: () => void;
	onToggleLock: () => void;
	onDelete: () => void;
	onClose?: () => void;
}

function ContextAction({
	label,
	icon,
	danger,
	disabled,
	title,
	testId,
	onSelect,
}: {
	label: string;
	icon: ReactNode;
	danger?: boolean;
	disabled?: boolean;
	title?: string;
	testId?: string;
	onSelect: () => void;
}) {
	return (
		<button
			type="button"
			role="menuitem"
			className={`cc-ctx-item${danger ? " danger" : ""}`}
			disabled={disabled}
			title={title}
			data-testid={testId}
			onClick={onSelect}
		>
			<span className="cc-ctx-item-main">
				<span className="cc-ctx-item-icon [&>*]:size-3.5">{icon}</span>
				<span>{label}</span>
			</span>
		</button>
	);
}

function useContextMenuKeyboard(menuRef: React.RefObject<HTMLDivElement | null>, onClose?: () => void) {
	useEffect(() => {
		menuRef.current?.focus();
	}, [menuRef]);
	useEffect(() => {
		if (!onClose) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target;
			if (target instanceof Node && menuRef.current?.contains(target)) return;
			onClose();
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		return () => window.removeEventListener("pointerdown", onPointerDown, true);
	}, [onClose]);
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const items = Array.from(
			event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'),
		);
		if (event.key === "Escape") {
			event.preventDefault();
			onClose?.();
			return;
		}
		if (items.length === 0) return;
		const current = items.indexOf(document.activeElement as HTMLButtonElement);
		let next = current;
		if (event.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
		else if (event.key === "ArrowUp") next = current <= 0 ? items.length - 1 : current - 1;
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = items.length - 1;
		else return;
		event.preventDefault();
		items[next]?.focus();
	};
	return onKeyDown;
}

export function NodeCanvasContextMenu({
	left,
	top,
	locked,
	onDuplicate,
	onBranchNode,
	onToggleLock,
	onDelete,
	onClose,
}: NodeCanvasContextMenuProps) {
	const { t } = useTranslation();
	const menuRef = useRef<HTMLDivElement>(null);
	const onKeyDown = useContextMenuKeyboard(menuRef, onClose);
	return (
		<div
			ref={menuRef}
			role="menu"
			tabIndex={-1}
			className="cc-ctx-menu nodrag nowheel"
			style={{ left, top }}
			data-testid="canvas-context-menu"
			onKeyDown={onKeyDown}
			onContextMenu={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
			onPointerDown={(event) => event.stopPropagation()}
		>
			<ContextAction
				label={t("action.duplicateNode")}
				icon={<span className="icon-[lucide--copy] block size-4 shrink-0" aria-hidden="true" />}
				testId="context-action-duplicate"
				onSelect={onDuplicate}
			/>
			{onBranchNode ? (
				<ContextAction
					label={t("action.branchNode")}
					icon={<span className="icon-[lucide--git-branch] block size-4 shrink-0" aria-hidden="true" />}
					testId="context-action-branch"
					onSelect={onBranchNode}
				/>
			) : null}
			<ContextAction
				label={t(locked ? "action.unlockNode" : "action.lockNode")}
				icon={
					locked ? (
						<span className="icon-[lucide--lock-open] block size-4 shrink-0" aria-hidden="true" />
					) : (
						<span className="icon-[lucide--lock] block size-4 shrink-0" aria-hidden="true" />
					)
				}
				onSelect={onToggleLock}
			/>
			<ContextAction
				label={t("action.deleteNode")}
				danger
				disabled={locked}
				title={locked ? t("action.lockedNodeDeleteHint") : undefined}
				testId="context-action-delete"
				icon={<span className="icon-[lucide--trash-2] block size-4 shrink-0" aria-hidden="true" />}
				onSelect={onDelete}
			/>
		</div>
	);
}

interface EdgeCanvasContextMenuProps {
	left: number;
	top: number;
	onDelete: () => void;
	onClose?: () => void;
}

export function EdgeCanvasContextMenu({ left, top, onDelete, onClose }: EdgeCanvasContextMenuProps) {
	const { t } = useTranslation();
	const menuRef = useRef<HTMLDivElement>(null);
	const onKeyDown = useContextMenuKeyboard(menuRef, onClose);
	return (
		<div
			ref={menuRef}
			role="menu"
			tabIndex={-1}
			className="cc-ctx-menu nodrag nowheel"
			style={{ left, top }}
			data-testid="canvas-context-menu"
			onKeyDown={onKeyDown}
			onContextMenu={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
			onPointerDown={(event) => event.stopPropagation()}
		>
			<ContextAction
				label={t("action.deleteConnection")}
				icon={<span className="icon-[lucide--trash-2] block size-4 shrink-0" aria-hidden="true" />}
				onSelect={onDelete}
			/>
		</div>
	);
}
