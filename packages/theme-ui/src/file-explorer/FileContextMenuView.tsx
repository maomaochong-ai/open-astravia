import type { JSX, ReactNode } from "react";
import { ContextMenuView, type ContextMenuNode } from "../shared/ContextMenuView";

export interface FileContextMenuViewLabels {
	newFile: string;
	newFolder: string;
	openInFolder: string;
	copy: string;
	paste: string;
	copyPath: string;
	copyName: string;
	openInNewTab?: string;
	rename: string;
	delete: string;
}

export interface FileContextMenuViewProps {
	x: number;
	y: number;
	labels: FileContextMenuViewLabels;
	onClose: () => void;
	onCreateFile: () => void;
	onCreateFolder: () => void;
	onOpenInFolder: () => void;
	onCopy: () => void;
	onPaste: () => void;
	onCopyPath: () => void;
	onCopyName: () => void;
	onOpenInNewTab?: () => void;
	onRename: () => void;
	onDelete: () => void;
	/** Entry row menu (copy/rename/delete…). False for blank/root background. */
	showEntryActions: boolean;
	canPaste: boolean;
	canRename: boolean;
	/**
	 * False when the entry has no counterpart on this computer (a file in a remote project):
	 * there is nothing for the system file manager to show. Defaults to true.
	 */
	canOpenInFolder?: boolean;
	pluginActions?: readonly FileContextMenuPluginAction[];
}

export interface FileContextMenuPluginAction {
	id: string;
	label: string;
	icon?: ReactNode;
	onSelect: () => void;
}

/**
 * File tree context menu shell. Host wires IPC / rename atom / i18n.
 *
 * Background (root) menu: new file/folder, open root, paste.
 * Entry menu: + copy / path / name / rename / delete / plugins.
 */
export function FileContextMenuView({
	x,
	y,
	labels,
	onClose,
	onCreateFile,
	onCreateFolder,
	onOpenInFolder,
	canOpenInFolder = true,
	onCopy,
	onPaste,
	onCopyPath,
	onCopyName,
	onOpenInNewTab,
	onRename,
	onDelete,
	showEntryActions,
	canPaste,
	canRename,
	pluginActions = [],
}: FileContextMenuViewProps): JSX.Element {
	const items: ContextMenuNode[] = [
		{
			kind: "item",
			id: "new-file",
			label: labels.newFile,
			iconClassName: "icon-[solar--document-add-linear]",
			onSelect: onCreateFile,
		},
		{
			kind: "item",
			id: "new-folder",
			label: labels.newFolder,
			iconClassName: "icon-[solar--add-folder-linear]",
			onSelect: onCreateFolder,
		},
		{ kind: "separator", id: "create" },
	];
	if (canOpenInFolder) {
		items.push({
			kind: "item",
			id: "open-in-folder",
			label: labels.openInFolder,
			iconClassName: "icon-[solar--folder-open-linear]",
			onSelect: onOpenInFolder,
		});
	}
	if (showEntryActions) {
		items.push({
			kind: "item",
			id: "copy",
			label: labels.copy,
			iconClassName: "icon-[solar--copy-linear]",
			onSelect: onCopy,
		});
	}
	items.push({
		kind: "item",
		id: "paste",
		label: labels.paste,
		iconClassName: "icon-[solar--clipboard-linear]",
		disabled: !canPaste,
		onSelect: onPaste,
	});
	if (showEntryActions) {
		if (onOpenInNewTab && labels.openInNewTab) {
			items.push({
				kind: "item",
				id: "open-in-new-tab",
				label: labels.openInNewTab,
				iconClassName: "icon-[solar--maximize-square-2-linear]",
				onSelect: onOpenInNewTab,
			});
		}
		items.push(
			{
				kind: "item",
				id: "copy-path",
				label: labels.copyPath,
				iconClassName: "icon-[solar--link-linear]",
				onSelect: onCopyPath,
			},
			{
				kind: "item",
				id: "copy-name",
				label: labels.copyName,
				iconClassName: "icon-[solar--text-linear]",
				onSelect: onCopyName,
			},
		);
	}
	if (pluginActions.length > 0 || showEntryActions) items.push({ kind: "separator", id: "entry" });
	for (const action of pluginActions) {
		items.push({
			kind: "item",
			id: `plugin-${action.id}`,
			label: action.label,
			icon: action.icon ?? undefined,
			iconClassName: action.icon ? undefined : "icon-[solar--magic-stick-3-linear]",
			onSelect: action.onSelect,
		});
	}
	if (pluginActions.length > 0 && showEntryActions) items.push({ kind: "separator", id: "plugins" });
	if (showEntryActions) {
		if (canRename) {
			items.push({
				kind: "item",
				id: "rename",
				label: labels.rename,
				iconClassName: "icon-[solar--pen-2-linear]",
				onSelect: onRename,
			});
		}
		items.push({
			kind: "item",
			id: "delete",
			label: labels.delete,
			iconClassName: "icon-[solar--trash-bin-trash-linear]",
			danger: true,
			onSelect: onDelete,
		});
	}
	return <ContextMenuView items={items} onClose={onClose} x={x} y={y} />;
}
