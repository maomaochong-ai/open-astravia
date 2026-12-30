import type { FsEntry } from "@shared/store/atoms";
import type {
	FileExplorerCreatingEntry,
	FileExplorerDragEntry,
	FileExplorerSelectOptions,
} from "@astravia-org/theme-ui/file-explorer";
import { FILES_TOOLBAR_INSET } from "@astravia-org/theme-ui/file-explorer/FilesPanelView";
import { FileTreeView } from "@astravia-org/theme-ui/file-explorer/FileTreeView";
import type { KeyboardEvent } from "react";
import { useFileTreeViewModel } from "../hooks/useFileTreeViewModel";

interface FileTreeProps {
	rootDir: string;
	cache: Map<string, FsEntry[]>;
	expandedDirs: Set<string>;
	loadingDirs: Set<string>;
	selectedPaths: ReadonlySet<string>;
	focusedPath: string | null;
	revealNonce?: number;
	creatingEntry: FileExplorerCreatingEntry | null;
	onToggleDir: (path: string) => void;
	onSelectEntry: (entry: FsEntry, options: FileExplorerSelectOptions) => void;
	onSelectPaths: (paths: readonly string[]) => void;
	onBackgroundClick: () => void;
	onRename: (oldPath: string, newName: string) => Promise<void>;
	/** Inline rename validation (platform rules + name collision); null means acceptable. */
	validateRenameName?: (oldPath: string, newName: string) => string | null;
	onFileMove: (srcPaths: readonly string[], destDir: string) => void;
	onExternalDrop: (files: readonly File[], destDir: string) => void;
	onNativeDragStart: (paths: readonly string[]) => void;
	onPrefetchNativeDragIcons?: (entries: readonly FileExplorerDragEntry[]) => void;
	onContextMenu: (entry: FsEntry, x: number, y: number) => void;
	onRootContextMenu: (x: number, y: number) => void;
	onCreateSubmit: (name: string) => void;
	onCreateCancel: () => void;
	onTreeKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}

export function FileTree(props: FileTreeProps): JSX.Element {
	const model = useFileTreeViewModel(props);
	return <FileTreeView {...model} bottomInset={FILES_TOOLBAR_INSET} />;
}
