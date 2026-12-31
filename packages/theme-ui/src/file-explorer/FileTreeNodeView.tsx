import { cn } from "@astravia-org/ui/utils";
import { useEffect, useRef, useState, type JSX } from "react";
import { useImeCompositionGuard } from "../shared/useImeCompositionGuard";
import { FILE_TREE_NODE_DROP_CLASS, isDragLeavingElement } from "./drag-target";
import { getFileIcon } from "./fileIcons";
	import { detectFileTreeDropKind, parseInternalDragPaths, readDroppedFilePaths } from "./drop-payload";
	import { useFileIconThemeId } from "../shared/FileIconThemeContext";
import { beginNativeFileDrag } from "./nativeFileDrag";
import type {
	FileExplorerDragEntry,
	FileExplorerEntry,
	FileExplorerNodeDecoration,
	FileExplorerSelectOptions,
} from "./types";

const DECORATION_COLORS = {
	foreground: "text-foreground",
	muted: "text-muted-foreground",
	accent: "text-primary",
	success: "text-emerald-400",
	warning: "text-amber-400",
	error: "text-destructive",
} as const;

export interface FileTreeNodeViewProps {
	/** DOM id referenced by the tree's `aria-activedescendant`; rows themselves are not focusable. */
	rowId?: string;
	entry: FileExplorerEntry;
	depth: number;
	isExpanded: boolean;
	isLoading: boolean;
	isSelected: boolean;
	isRenaming: boolean;
	/**
	 * Tree-owned rename draft. When set, the input is controlled and a remount
	 * (virtual list recycling) restores the draft instead of resetting to `entry.name`.
	 */
	renameValue?: string;
	/** Inline validation message for the open rename input; non-null keeps the input open. */
	renameError?: string | null;
	onRenameValueChange?: (value: string) => void;
	decoration?: FileExplorerNodeDecoration | null;
	/** Entries included in the active multi-select when dragging this row. */
	dragEntries?: readonly FileExplorerDragEntry[];
	onToggleDir: (path: string) => void;
	onSelectEntry: (entry: FileExplorerEntry, options: FileExplorerSelectOptions) => void;
	onContextMenu: (entry: FileExplorerEntry, x: number, y: number) => void;
	onRenameSubmit: (oldPath: string, newName: string) => void;
	onRenameCancel: () => void;
	/** Called when path(s) are dropped onto this directory node. */
	onFileMove: (srcPaths: readonly string[], destDir: string) => void;
	onExternalDrop: (files: readonly File[], destDir: string) => void;
	onNativeDragStart: (paths: readonly string[]) => void;
	/** Project root, used to tell an in-project path drop from an external one. */
	rootDir?: string;
	/** Warm app file-type drag icons before dragstart (pointerdown). */
	onPrefetchNativeDragIcons?: (entries: readonly FileExplorerDragEntry[]) => void;
}

function pathDirname(path: string): string {
	const slash = path.lastIndexOf("/");
	const backslash = path.lastIndexOf("\\");
	const idx = Math.max(slash, backslash);
	if (idx < 0) return "";
	if (idx === 0) return path[0] ?? "";
	if (idx === 2 && /^[A-Za-z]:[\\/]/.test(path)) return path.slice(0, 3);
	return path.slice(0, idx);
}

function isSubPath(path: string, parent: string): boolean {
	const normalize = (v: string): string => v.replace(/\\/g, "/").replace(/\/+$/, "");
	const p = normalize(path);
	const base = normalize(parent);
	if (!base) return false;
	return p === base || p.startsWith(`${base}/`);
}

/**
 * After a recycled rename row remounts, focus is idle if it fell back to the body or
 * sits on the tree chrome; a focus the user moved elsewhere (editor, dialog) is left alone.
 */
function shouldReclaimRenameFocus(input: HTMLInputElement): boolean {
	const doc = input.ownerDocument;
	const active = doc.activeElement;
	if (!active || active === doc.body) return true;
	if (active === input) return false;
	const tree = input.closest('[role="tree"]');
	return tree !== null && tree.contains(active);
}

/**
 * Single file-tree row: chevron, icon, name / rename input, drag-drop.
 */
export function FileTreeNodeView({
	rowId,
	entry,
	depth,
	isExpanded,
	isLoading,
	isSelected,
	isRenaming,
	renameValue: draftValue,
	renameError,
	onRenameValueChange,
	decoration,
	dragEntries,
	onToggleDir,
	onSelectEntry,
	onContextMenu,
	onRenameSubmit,
	onRenameCancel,
	onFileMove,
	onExternalDrop,
	onNativeDragStart,
	rootDir,
	onPrefetchNativeDragIcons,
}: FileTreeNodeViewProps): JSX.Element {
	const [dragOver, setDragOver] = useState(false);
	const [localRenameValue, setLocalRenameValue] = useState(entry.name);
	const renameValue = draftValue ?? localRenameValue;
	const inputRef = useRef<HTMLInputElement>(null);
	const ime = useImeCompositionGuard();
	const iconThemeId = useFileIconThemeId();
	const icon = getFileIcon(entry.name, entry.isDirectory, isExpanded, iconThemeId);

	const hasDraftRef = useRef(draftValue !== undefined);
	hasDraftRef.current = draftValue !== undefined;

	useEffect(() => {
		const input = inputRef.current;
		if (!isRenaming || !input) return;
		if (hasDraftRef.current) {
			// Remounted mid-rename (row scrolled back into the virtual window): keep the draft and
			// only take focus back if nothing else claimed it while the row was unmounted.
			if (shouldReclaimRenameFocus(input)) input.focus({ preventScroll: true });
			return;
		}
		input.focus();
		const dotIdx = entry.name.lastIndexOf(".");
		const end = entry.isDirectory || dotIdx <= 0 ? entry.name.length : dotIdx;
		input.setSelectionRange(0, end);
		setLocalRenameValue(entry.name);
	}, [isRenaming, entry.name, entry.isDirectory]);

	function setRenameValue(value: string): void {
		setLocalRenameValue(value);
		onRenameValueChange?.(value);
	}

	function handleClick(e: React.MouseEvent) {
		const toggle = e.ctrlKey || e.metaKey;
		const range = e.shiftKey && !toggle;
		const activate = !toggle && !range;
		onSelectEntry(entry, { toggle, range, activate });
		if (activate && entry.isDirectory) {
			onToggleDir(entry.path);
		}
	}

	function handleContextMenu(e: React.MouseEvent) {
		e.preventDefault();
		e.stopPropagation();
		onContextMenu(entry, e.clientX, e.clientY);
	}

	function handleRenameSubmit() {
		const trimmed = renameValue.trim();
		if (trimmed && trimmed !== entry.name) {
			onRenameSubmit(entry.path, trimmed);
		} else {
			onRenameCancel();
		}
	}

	/**
	 * 失焦提交；但已经提示过错误时改为放弃——否则用户点到别处会反复重提同一个非法名，
	 * 输入框又会抢回焦点。
	 */
	function handleRenameBlur() {
		if (renameError) {
			onRenameCancel();
			return;
		}
		handleRenameSubmit();
	}

function handleRenameKeyDown(e: React.KeyboardEvent) {
	// 中文等组合输入的回车用于确认候选词，不能当作提交；Escape 也交还给输入法取消候选。
	// 这里用「此刻是否真的在组合输入」，不带 shouldIgnoreKey 的 80ms 上屏窗口：
	// 打完中文立刻回车是改名最常见的动作，那个窗口会把这一下吃掉，表现就是回车没反应。
	if (ime.isComposing(e)) return;
	if (e.key === "Enter") {
		e.preventDefault();
		// 行嵌在树容器里：不拦截冒泡的话，宿主的树级 Enter（激活/折叠焦点行）
		// 会对同一次按键再动作一次。重命名目录时那一下正好把目录折起来，
		// 看起来就是「回车没改成名」。
		e.stopPropagation();
		handleRenameSubmit();
	} else if (e.key === "Escape") {
		e.stopPropagation();
		onRenameCancel();
	}
}

	function resolveDragEntries(): FileExplorerDragEntry[] {
		if (dragEntries && dragEntries.length > 0) return [...dragEntries];
		return [{ path: entry.path, name: entry.name, isDirectory: entry.isDirectory }];
	}

	function handlePointerDown(): void {
		onPrefetchNativeDragIcons?.(resolveDragEntries());
	}

	function handleDragStart(e: React.DragEvent) {
		const paths = resolveDragEntries().map((item) => item.path);
		// Electron native drag cancels the HTML drag; in-window drops arrive as Files.
		beginNativeFileDrag(e, paths, onNativeDragStart);
	}

	function handleDragOver(e: React.DragEvent) {
		// 非目录行不接落点，也不能把事件放给树根——否则拖到文件名上松手会被当成「拖到项目根」。
		const kind = detectFileTreeDropKind(e);
		if (!entry.isDirectory || kind === null) {
			e.stopPropagation();
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		e.dataTransfer.dropEffect = kind === "internal" ? "move" : "copy";
		setDragOver(true);
	}

	function handleDragLeave(e: React.DragEvent) {
		// Icon / label children fire leave when the pointer crosses them.
		if (!isDragLeavingElement(e)) return;
		setDragOver(false);
	}

	function handleDrop(e: React.DragEvent) {
		setDragOver(false);
		// 落点永远由本行决定：冒泡到树根会让「拖到文件名上」变成移动到项目根目录。
		e.preventDefault();
		e.stopPropagation();
		if (!entry.isDirectory) return;
		const paths = readDroppedFilePaths(e.dataTransfer);
		const moved = paths.filter((srcPath) => {
			if (rootDir && !isSubPath(srcPath, rootDir)) return false;
			if (isSubPath(entry.path, srcPath)) return false;
			const srcParent = pathDirname(srcPath);
			return srcParent !== entry.path;
		});
		if (moved.length > 0) {
			onFileMove(moved, entry.path);
			return;
		}
		const files = Array.from(e.dataTransfer.files);
		if (files.length > 0) onExternalDrop(files, entry.path);
	}

	return (
		<>
			<div
				id={rowId}
				role="treeitem"
				aria-selected={isSelected}
				data-file-path={entry.path}
				draggable={!isRenaming}
				onClick={handleClick}
				onContextMenu={handleContextMenu}
				onPointerDown={handlePointerDown}
				onDragStart={handleDragStart}
				onDragOver={handleDragOver}
				onDragLeave={handleDragLeave}
				onDrop={handleDrop}
				className={cn(
					// 左侧留白与右侧滚动条槽（10px）等宽，底色左右边距才对称。
					"ml-2.5 flex items-center gap-1.5 rounded-md px-1.5 py-[3px] text-[12px] cursor-default select-none transition-colors",
					isSelected && !isRenaming ? "bg-accent text-foreground" : "text-foreground hover:bg-accent/50",
					dragOver && FILE_TREE_NODE_DROP_CLASS,
				)}
				style={{ paddingLeft: `${depth * 16 + 6}px` }}
				title={decoration?.tooltip ? `${entry.path}\n${decoration.tooltip}` : entry.path}
				aria-description={decoration?.tooltip}
			>
				{entry.isDirectory ? (
					<span
						className={cn(
							"h-3 w-3 shrink-0 transition-transform",
							isLoading
								? "icon-[solar--refresh-linear] animate-spin text-muted-foreground"
								: isExpanded
									? "icon-[solar--alt-arrow-down-linear]"
									: "icon-[solar--alt-arrow-right-linear]",
						)}
					/>
				) : (
					<span className="h-3 w-3 shrink-0" />
				)}

				{decoration?.icon ? (
					<span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">{decoration.icon}</span>
				) : (
					<span
						className={cn(
							icon,
							"h-3.5 w-3.5 shrink-0",
							entry.isDirectory ? "text-primary" : "text-muted-foreground",
						)}
					/>
				)}

				{isRenaming ? (
					/*
					 * 非受控：值由浏览器自己维护，React 只在挂载时给一次默认值（父层草稿，
					 * 用于虚拟列表把行回收再挂回来时恢复内容）。
					 *
					 * 受控写法在这里会移动光标——每敲一个字符都要走「父层 setState → 重渲染 →
					 * React 把 value 写回 DOM」，只要哪一帧的 value 落后于 DOM（另一处状态先
					 * 更新、渲染被调度到下一帧），浏览器就会把光标推到末尾：表现为在中间打字
					 * 字符跳到结尾、退格也跳。输入框自己的内容只有用户能改，不需要 React 接管。
					 */
					<input
						ref={inputRef}
						type="text"
						defaultValue={draftValue ?? entry.name}
						onChange={(e) => setRenameValue(e.target.value)}
						onBlur={handleRenameBlur}
						onKeyDown={handleRenameKeyDown}
						onCompositionStart={ime.onCompositionStart}
						onCompositionEnd={ime.onCompositionEnd}
						aria-invalid={renameError ? true : undefined}
						className={cn(
							"min-w-0 flex-1 rounded border bg-background px-1 py-0 text-[12px] text-foreground outline-none",
							renameError ? "border-destructive" : "border-primary",
						)}
						onClick={(e) => e.stopPropagation()}
					/>
				) : (
					<>
						<span className={cn("min-w-0 flex-1 truncate", decoration?.color && DECORATION_COLORS[decoration.color], decoration?.faded && "opacity-60", decoration?.strikethrough && "line-through")}>{entry.name}</span>
						{decoration?.badge ? (
							<span className={cn("max-w-8 shrink-0 truncate rounded-full bg-accent px-1.5 text-[10px]", decoration?.color ? DECORATION_COLORS[decoration.color] : "text-muted-foreground")}>
								{decoration.badge}
							</span>
						) : null}
					</>
				)}
			</div>
			{isRenaming && renameError ? (
				<p
					className="truncate text-[10px] text-destructive"
					title={renameError}
					style={{ paddingLeft: `${depth * 16 + 24}px` }}
				>
					{renameError}
				</p>
			) : null}
		</>
	);
}
