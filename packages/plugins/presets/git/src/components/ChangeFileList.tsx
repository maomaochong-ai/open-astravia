import type { MouseEvent, ReactNode } from "react";
import { useRef, useState } from "react";
import type { ListMode } from "../git/fileTree";
import type { ChangeEntry } from "../git/types";
import type { MenuPoint } from "./ChangeMenu";
import { FileRow } from "./FileRow";
import { FileRows, useFileRows } from "./FileRows";

/**
 * The files of one change set, flat or as a directory tree.
 *
 * Plain click replaces the selection, ctrl/cmd toggles one row, shift extends
 * from the last clicked row over the rows on screen. Selection is lifted to the
 * parent. Clicking a directory folds it; its context menu acts on every file in it.
 */
export function ChangeFileList({
	entries,
	mode,
	selectedPaths,
	activePath = null,
	onSelectionChange,
	renderMenu,
	renderMeta,
	renderActions,
}: {
	entries: readonly ChangeEntry[];
	mode: ListMode;
	selectedPaths: readonly string[];
	/** The file whose diff is on screen, marked on its row. */
	activePath?: string | null;
	/** `added` is the path that was just brought into the selection, if any. */
	onSelectionChange: (paths: string[], added: string | null) => void;
	/** Context-menu body for the right-clicked paths; omit to disable the menu. */
	renderMenu?: (paths: string[], close: () => void, point?: MenuPoint) => ReactNode;
	/** What each row says at its end: line counts, or a tag. */
	renderMeta?: (entry: ChangeEntry) => ReactNode;
	/** Buttons on a file or directory row while it is hovered or focused. */
	renderActions?: (paths: string[]) => ReactNode;
}): JSX.Element {
	const { rows, toggleDir } = useFileRows(entries, mode);
	// Anchor for shift-range selection: the row of the last unmodified click.
	const anchorRef = useRef<string | null>(null);
	const [menu, setMenu] = useState<{ x: number; y: number; paths: string[] } | null>(null);

	// 右键作用于「右键那一行」：它已在多选内就对整个多选生效，否则只针对它自己。
	const menuPaths = (path: string): string[] => (selectedPaths.includes(path) ? [...selectedPaths] : [path]);
	const openMenu = (paths: string[], event: MouseEvent): void => {
		if (!renderMenu) return;
		event.preventDefault();
		setMenu({ x: event.clientX, y: event.clientY, paths });
	};

	const handleClick = (path: string, event: MouseEvent): void => {
		const additive = event.ctrlKey || event.metaKey;
		if (event.shiftKey && anchorRef.current) {
			// 收起的目录里的文件看不见，不能悄悄选进来。
			const visible = rows.flatMap((row) => (row.type === "file" ? [row.file.path] : []));
			const from = visible.indexOf(anchorRef.current);
			const to = visible.indexOf(path);
			if (from >= 0 && to >= 0) {
				const [lo, hi] = from <= to ? [from, to] : [to, from];
				onSelectionChange(visible.slice(lo, hi + 1), path);
				return;
			}
		}
		if (additive) {
			anchorRef.current = path;
			const selected = selectedPaths.includes(path);
			onSelectionChange(
				selected ? selectedPaths.filter((item) => item !== path) : [...selectedPaths, path],
				selected ? null : path,
			);
			return;
		}
		anchorRef.current = path;
		onSelectionChange([path], path);
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-1">
			<FileRows
				rows={rows}
				mode={mode}
				activePath={activePath}
				onToggleDir={toggleDir}
				onDirContextMenu={(files, event) =>
					openMenu(
						files.map((file) => file.path),
						event,
					)
				}
				renderDirAction={renderActions && ((files) => renderActions(files.map((file) => file.path)))}
				renderFile={(entry, depth) => (
					<FileRow
						key={entry.path}
						path={entry.path}
						origPath={entry.origPath}
						depth={depth}
						active={entry.path === activePath}
						// 只选中一个时它就是右侧那个文件，标记一次就够；多选才需要看出选了哪些。
						selected={selectedPaths.length > 1 && selectedPaths.includes(entry.path)}
						meta={renderMeta?.(entry)}
						action={renderActions?.([entry.path])}
						onClick={(event) => handleClick(entry.path, event)}
						onContextMenu={(event) => openMenu(menuPaths(entry.path), event)}
					/>
				)}
			/>
			{menu && renderMenu?.(menu.paths, () => setMenu(null), { x: menu.x, y: menu.y })}
		</div>
	);
}
