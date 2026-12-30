import { ButtonGroup } from "@astravia-org/ui/button-group";
import type { JSX, ReactNode } from "react";

/** 悬浮工具条占用的高度；文件树末尾留出同样的空白，滚到底时最后一行不会被压住。 */
export const FILES_TOOLBAR_INSET = 56;

export interface FilesPanelViewLabels {
	selectProject: string;
	/** 悬浮工具条的无障碍名称。 */
	toolbar: string;
}

export interface FilesPanelViewProps {
	/** Null when no project root — empty state. */
	rootDir: string | null;
	labels: FilesPanelViewLabels;
	/** Host clear-artifacts ButtonGroupItem (optional). */
	clearArtifactsButton?: ReactNode;
	/** Host refresh ButtonGroupItem. */
	refreshButton: ReactNode;
	/** Plugin-contributed toolbar actions. */
	toolbarActions?: ReactNode;
	/** Loading spinner for root. */
	loadingRoot: boolean;
	/** FileTree (or spinner already handled). */
	tree: ReactNode;
	/** Context menu overlay. */
	contextMenu: ReactNode;
	/** Delete confirm overlay. */
	deleteDialog: ReactNode;
	transferDialog: ReactNode;
	/** Error toast text. */
	errorToast: string | null;
}

/**
 * Files panel chrome: header + tree slot + overlays.
 */
export function FilesPanelView({
	rootDir,
	labels,
	clearArtifactsButton,
	refreshButton,
	toolbarActions,
	loadingRoot,
	tree,
	contextMenu,
	deleteDialog,
	transferDialog,
	errorToast,
}: FilesPanelViewProps): JSX.Element {
	if (!rootDir) {
		return (
			<div className="flex flex-col items-center gap-2.5 px-4 py-10 text-center">
				<span className="icon-[solar--folder-with-files-linear] h-8 w-8 text-muted-foreground" />
				<p className="text-[11px] text-foreground">{labels.selectProject}</p>
			</div>
		);
	}

	return (
		<div className="group/files relative flex h-full min-h-0 flex-col">
			{/* 菜单或弹窗打开时指针会离开面板，靠 data-state 保持显示，否则弹层会失去锚点。 */}
			<div className="pointer-events-none absolute inset-x-1.5 bottom-3 z-20 flex justify-center opacity-0 transition-opacity duration-150 group-hover/files:opacity-100 has-[:focus-visible]:opacity-100 has-[[data-state=open]]:opacity-100">
				<div className="flex max-w-full rounded-full bg-popover shadow-sm group-hover/files:pointer-events-auto has-[[data-state=open]]:pointer-events-auto">
					<ButtonGroup
						blur={false}
						aria-label={labels.toolbar}
						className="no-scrollbar max-w-full overflow-x-auto"
					>
						{clearArtifactsButton}
						{toolbarActions}
						{refreshButton}
					</ButtonGroup>
				</div>
			</div>

			{/* Tree owns its own scroll + marquee; keep this a height-constrained flex child. */}
			<div className="min-h-0 flex-1 overflow-hidden">
				{loadingRoot ? (
					<div className="flex h-full items-center justify-center py-8">
						<span className="icon-[solar--refresh-linear] h-5 w-5 animate-spin text-muted-foreground" />
					</div>
				) : (
					tree
				)}
			</div>

			{contextMenu}
			{deleteDialog}
			{transferDialog}

			{errorToast && (
				<div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-destructive px-3 py-1.5 text-[12px] text-white shadow-lg">
					{errorToast}
				</div>
			)}
		</div>
	);
}
