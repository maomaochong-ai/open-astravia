import type { MouseEvent, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import type { ListMode, ListRow } from "../git/fileTree";
import { listRows } from "../git/fileTree";
import { DirRow } from "./FileRow";

/** Rows of a file list plus which directories are folded; `rows` is also the order for range selection. */
export function useFileRows<T extends { path: string }>(files: readonly T[], mode: ListMode): { rows: ListRow<T>[]; toggleDir: (path: string) => void } {
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
	const rows = useMemo(() => listRows(files, mode, collapsed), [files, mode, collapsed]);
	const toggleDir = useCallback((path: string) => {
		setCollapsed((prev) => {
			const next = new Set(prev);
			if (!next.delete(path)) next.add(path);
			return next;
		});
	}, []);
	return { rows, toggleDir };
}

/** Draws the rows of {@link useFileRows}; the caller draws the files, directories look the same everywhere. */
export function FileRows<T extends { path: string }>({
	rows,
	mode,
	activePath,
	onToggleDir,
	onDirContextMenu,
	renderDirAction,
	renderFile,
}: {
	rows: readonly ListRow<T>[];
	mode: ListMode;
	activePath: string | null;
	onToggleDir: (path: string) => void;
	onDirContextMenu?: (files: readonly T[], event: MouseEvent) => void;
	/** Buttons on a directory row, for every file in it. */
	renderDirAction?: (files: readonly T[]) => ReactNode;
	/** `depth` is undefined in a flat list, where a row spells out its directory instead. */
	renderFile: (file: T, depth: number | undefined) => ReactNode;
}): JSX.Element {
	return (
		<>
			{rows.map((row) =>
				row.type === "file" ? (
					renderFile(row.file, mode === "tree" ? row.depth : undefined)
				) : (
					<DirRow
						key={row.path}
						path={row.path}
						label={row.label}
						depth={row.depth}
						collapsed={row.collapsed}
						// 当前文件收在里面看不见时，由目录行替它标出位置。
						active={row.collapsed && row.files.some((file) => file.path === activePath)}
						action={renderDirAction?.(row.files)}
						onClick={() => onToggleDir(row.path)}
						onContextMenu={onDirContextMenu && ((event) => onDirContextMenu(row.files, event))}
					/>
				),
			)}
		</>
	);
}
