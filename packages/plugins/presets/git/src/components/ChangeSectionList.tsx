import type { ReactNode } from "react";
import type { ListMode } from "../git/fileTree";
import type { ChangeEntry } from "../git/types";
import { ChangeFileList } from "./ChangeFileList";
import type { MenuPoint } from "./ChangeMenu";
import { ChevronIcon } from "./icons";
import { SplitHandle } from "./SplitHandle";

/** Floor for a section body, so a one-file section is still usable when squeezed. */
const MIN_BODY = 48;
/** Header row height (h-7). */
const HEADER = 28;
/** Smallest height an expanded section may be dragged to: header plus a usable body. */
export const SECTION_MIN_HEIGHT = MIN_BODY + HEADER;

/**
 * One labelled, collapsible section of the change list (conflicts / staged /
 * unstaged) over its files. Each section owns its own selection, so batch actions
 * always address a single, unambiguous side.
 */
export function ChangeSectionList({
	title,
	entries,
	mode,
	collapsed,
	onToggleCollapsed,
	selectedPaths,
	activePath,
	onSelectionChange,
	renderMenu,
	renderMeta,
	renderActions,
	actions,
	tone,
	weight,
	onResize,
	onResizeStart,
	resizeTitle,
}: {
	title: string;
	entries: readonly ChangeEntry[];
	mode: ListMode;
	collapsed: boolean;
	onToggleCollapsed: () => void;
	selectedPaths: readonly string[];
	activePath: string | null;
	onSelectionChange: (paths: string[], added: string | null) => void;
	/** Context-menu body for the right-clicked paths in this section. */
	renderMenu?: (paths: string[], close: () => void, point?: MenuPoint) => ReactNode;
	renderMeta: (entry: ChangeEntry) => ReactNode;
	/** Buttons on a file or directory row, for the paths it stands for. */
	renderActions: (paths: string[]) => ReactNode;
	/** Buttons on everything in the section, always in view. */
	actions?: ReactNode;
	tone?: "danger";
	/** Share of the height left for all expanded sections. */
	weight: number;
	/** Present when the section below can be resized against this one. */
	onResize?: (deltaY: number) => void;
	onResizeStart?: () => void;
	/** Hover hint for the resize handle. */
	resizeTitle?: string;
}): JSX.Element | null {
	if (entries.length === 0) return null;

	return (
		// Expanded sections share all the space left above the commit box, split in
		// proportion to their weights; the list scrolls internally once
		// its share is too small. A collapsed section keeps only its header.
		<div
			className={`relative flex flex-col ${collapsed ? "shrink-0" : "min-h-0"}`}
			style={collapsed ? undefined : { flex: `${weight} 1 0`, minHeight: MIN_BODY }}
		>
			<div className="flex h-7 shrink-0 items-center gap-1 pl-3 pr-3">
				<button
					type="button"
					onClick={onToggleCollapsed}
					aria-expanded={!collapsed}
					className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
				>
					<ChevronIcon className={`h-3 w-3 shrink-0 transition-transform ${collapsed ? "-rotate-90" : ""}`} />
					<span className={`truncate ${tone === "danger" ? "text-orange-500" : ""}`}>{title}</span>
				</button>
				{actions && <span className="flex shrink-0 items-center">{actions}</span>}
				<span className="min-w-[18px] shrink-0 rounded-full bg-accent px-1.5 text-center text-[11px] leading-[18px] tabular-nums text-muted-foreground">
					{entries.length}
				</span>
			</div>
			{!collapsed && (
				<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
					<ChangeFileList
						entries={entries}
						mode={mode}
						selectedPaths={selectedPaths}
						activePath={activePath}
						onSelectionChange={onSelectionChange}
						renderMenu={renderMenu}
						renderMeta={renderMeta}
						renderActions={renderActions}
					/>
				</div>
			)}
			{/* 分区间可上下拉伸：把下方分区的可视高度调大，不必靠折叠整个分区。 */}
			{!collapsed && onResize && (
				<SplitHandle orientation="horizontal" onDrag={onResize} onDragStart={onResizeStart} title={resizeTitle} />
			)}
		</div>
	);
}
