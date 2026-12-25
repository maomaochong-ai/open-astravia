import { useTranslation } from "@astravia-org/plugin-sdk";
import { type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import { getPluginPortalTarget } from "./plugin-portal";
import { useDialogFocus } from "./use-dialog-focus";
import {
	DEFAULT_CONTENT_CANVAS_KEYBINDINGS,
	type ContentCanvasKeybindings,
} from "./canvas-keybindings";

function CanvasInfoDialog({
	title,
	onClose,
	children,
}: {
	title: string;
	onClose: () => void;
	children: ReactNode;
}) {
	const translate = useTranslation().t;
	const dialogRef = useDialogFocus<HTMLDivElement>();
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			onClose();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onClose]);

	const dialog = (
		<div
			className="otv-modal-backdrop pointer-events-auto fixed inset-0 z-[100] grid place-items-center bg-black/45 p-4"
			data-testid="canvas-info-backdrop"
			onPointerDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				ref={dialogRef}
				tabIndex={-1}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				className="otv-popover otv-canvas-info-dialog flex max-h-[min(560px,calc(100vh-48px))] w-[min(440px,calc(100vw-32px))] flex-col gap-3 overflow-y-auto"
				data-testid="canvas-info-dialog"
			>
				<div className="otv-canvas-info-dialog-head">
					<h2>{title}</h2>
					<button
						type="button"
						className="otv-rail-icon-btn"
						aria-label={translate("canvas.drawer.close")}
						title={translate("canvas.drawer.close")}
						onClick={onClose}
					>
						<span className="icon-[lucide--x] block size-4" aria-hidden="true" />
					</button>
				</div>
				{children}
			</div>
		</div>
	);
	const target = getPluginPortalTarget();
	return target ? createPortal(dialog, target) : dialog;
}

function useT() {
	return useTranslation().t;
}

export function ShortcutsDialog({
	onClose,
	bindings = DEFAULT_CONTENT_CANVAS_KEYBINDINGS,
}: {
	onClose: () => void;
	bindings?: Readonly<ContentCanvasKeybindings>;
}) {
	const translate = useT();
	const groups: readonly { titleKey: string; items: readonly { keys: string; labelKey: string }[] }[] = [
		{
			titleKey: "canvas.shortcut.group.edit",
			items: [
				{ keys: bindings.undo, labelKey: "canvas.shortcut.undo" },
				{ keys: `${bindings.redo} / ${bindings.redoAlternative}`, labelKey: "canvas.shortcut.redo" },
				{ keys: bindings.copySelection, labelKey: "canvas.shortcut.copy" },
				{ keys: bindings.pasteSelection, labelKey: "canvas.shortcut.paste" },
				{ keys: bindings.duplicateSelection, labelKey: "canvas.shortcut.duplicate" },
				{ keys: `${bindings.deleteSelection} / ${bindings.deleteSelectionAlternative}`, labelKey: "canvas.shortcut.delete" },
				{ keys: bindings.selectAll, labelKey: "canvas.shortcut.selectAll" },
			],
		},
		{
			titleKey: "canvas.shortcut.group.view",
			items: [
				{ keys: bindings.fitView, labelKey: "canvas.shortcut.fitView" },
				{ keys: bindings.zoomReset, labelKey: "canvas.shortcut.zoomReset" },
				{ keys: bindings.zoomIn, labelKey: "canvas.shortcut.zoomIn" },
				{ keys: bindings.zoomOut, labelKey: "canvas.shortcut.zoomOut" },
			],
		},
		{
			titleKey: "canvas.shortcut.group.tools",
			items: [
				{ keys: bindings.selectTool, labelKey: "canvas.shortcut.selectTool" },
				{ keys: bindings.panTool, labelKey: "canvas.shortcut.panTool" },
				{ keys: bindings.autoLayout, labelKey: "canvas.shortcut.autoLayout" },
			],
		},
		{
			titleKey: "canvas.shortcut.group.pointer",
			items: [
				{ keys: "Space + Drag", labelKey: "canvas.shortcut.spacePan" },
				{ keys: "Wheel / Pinch", labelKey: "canvas.shortcut.wheelZoom" },
				{ keys: "Middle Drag", labelKey: "canvas.shortcut.middlePan" },
				{ keys: "Right Click", labelKey: "canvas.shortcut.contextMenu" },
			],
		},
	];
	return (
		<CanvasInfoDialog title={translate("canvas.dialog.shortcuts.title")} onClose={onClose}>
			<div className="otv-drawer-stack">
				{groups.map((group) => (
					<div key={group.titleKey} className="otv-drawer-stack-xs">
						<h3 className="otv-shortcut-group-title">{translate(group.titleKey)}</h3>
						<ul className="otv-shortcut-list">
							{group.items.map((item) => (
								<li key={item.labelKey} className="flex items-center justify-between gap-4">
									<span className="text-[var(--otv-text-2)]">{translate(item.labelKey)}</span>
									<kbd className="otv-shortcut-kbd">{item.keys}</kbd>
								</li>
							))}
						</ul>
					</div>
				))}
			</div>
		</CanvasInfoDialog>
	);
}

export function HelpDialog({ onClose }: { onClose: () => void }) {
	const translate = useT();
	const sections: readonly { titleKey: string; bodyKey: string }[] = [
		{ titleKey: "canvas.dialog.help.basics.title", bodyKey: "canvas.dialog.help.basics.body" },
		{ titleKey: "canvas.dialog.help.tools.title", bodyKey: "canvas.dialog.help.tools.body" },
		{ titleKey: "canvas.dialog.help.tips.title", bodyKey: "canvas.dialog.help.tips.body" },
	];
	return (
		<CanvasInfoDialog title={translate("canvas.dialog.help.title")} onClose={onClose}>
			<div className="otv-drawer-stack">
				{sections.map((section) => (
					<div key={section.titleKey} className="otv-drawer-stack-xs">
						<h3 className="otv-shortcut-group-title">{translate(section.titleKey)}</h3>
						<p className="otv-drawer-hint">{translate(section.bodyKey)}</p>
					</div>
				))}
			</div>
		</CanvasInfoDialog>
	);
}
