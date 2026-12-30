import type { JSX } from "react";
import { ContextMenuView, type ContextMenuNode } from "../shared/ContextMenuView";

export interface SessionContextMenuViewLabels {
	pin: string;
	rename: string;
	openInFolder: string;
	copySessionId?: string;
	archive?: string;
	delete: string;
}

export interface SessionContextMenuViewProps {
	/** True when the session is currently archived; shows only copy id, unarchive and delete. */
	archived?: boolean;
	canDelete: boolean;
	/**
	 * False when the session's project has no counterpart on this computer (a remote
	 * project): there is nothing for the system file manager to show. Defaults to true.
	 */
	canOpenInFolder?: boolean;
	canRename: boolean;
	labels: SessionContextMenuViewLabels;
	/** 挂在「重命名」之后的附加节点，例如标签二级菜单。 */
	extraItems?: readonly ContextMenuNode[];
	onClose: () => void;
	/** Shown together with `labels.copySessionId`, for archived sessions too. */
	onCopySessionId?: () => void;
	onDelete: () => void;
	onOpenInFolder: () => void;
	onRename: () => void;
	onToggleArchive?: () => void;
	onTogglePin: () => void;
	x: number;
	y: number;
}

export function SessionContextMenuView({
	archived = false,
	canDelete,
	canOpenInFolder = true,
	canRename,
	labels,
	extraItems,
	onClose,
	onCopySessionId,
	onDelete,
	onOpenInFolder,
	onRename,
	onToggleArchive,
	onTogglePin,
	x,
	y,
}: SessionContextMenuViewProps): JSX.Element {
	const items: ContextMenuNode[] = [];
	const copySessionIdItems: ContextMenuNode[] =
		onCopySessionId && labels.copySessionId
			? [
					{
						kind: "item",
						id: "copy-session-id",
						label: labels.copySessionId,
						iconClassName: "icon-[solar--copy-linear]",
						onSelect: onCopySessionId,
					},
				]
			: [];
	if (archived) {
		items.push(...copySessionIdItems);
		if (onToggleArchive && labels.archive) {
			items.push({
				kind: "item",
				id: "archive",
				label: labels.archive,
				iconClassName: "icon-[solar--archive-up-linear]",
				onSelect: onToggleArchive,
			});
		}
		if (canDelete) {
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

	items.push({
		kind: "item",
		id: "pin",
		label: labels.pin,
		iconClassName: "icon-[solar--pin-linear]",
		onSelect: onTogglePin,
	});
	if (canRename) {
		items.push({
			kind: "item",
			id: "rename",
			label: labels.rename,
			iconClassName: "icon-[solar--pen-2-linear]",
			onSelect: onRename,
		});
	}
	if (extraItems && extraItems.length > 0) items.push(...extraItems);
	if (canOpenInFolder) {
		items.push({
			kind: "item",
			id: "open-in-folder",
			label: labels.openInFolder,
			iconClassName: "icon-[solar--folder-open-linear]",
			onSelect: onOpenInFolder,
		});
	}
	items.push(...copySessionIdItems);
	if (onToggleArchive && labels.archive) {
		items.push({
			kind: "item",
			id: "archive",
			label: labels.archive,
			iconClassName: "icon-[solar--archive-down-linear]",
			onSelect: onToggleArchive,
		});
	}
	if (canDelete) {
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
