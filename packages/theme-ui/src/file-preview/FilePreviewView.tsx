import { cn } from "@astravia-org/ui/utils";
import { type JSX, type ReactNode, useCallback, useState } from "react";
import type { FilePreviewContext, FilePreviewItem } from "./types";

export interface FilePreviewViewLabels {
	showTree: string;
	hideTree: string;
	/** 「在文件树中定位」按钮文案；不传则不渲染该按钮。 */
	locate?: string;
	download: string;
	refresh: string;
	close: string;
}

export interface FilePreviewViewProps {
	ctx: FilePreviewContext;
	labels: FilePreviewViewLabels;
	onClose: () => void;
	onToggleSidebar?: () => void;
	sidebarCollapsed?: boolean;
	onDownload?: (item: FilePreviewItem) => void;
	onLocate?: (item: FilePreviewItem) => void;
	/** Host builds body; refreshNonce increments on toolbar refresh. */
	renderBody: (item: FilePreviewItem, refreshNonce: number) => ReactNode;
}

/**
 * Inline file preview chrome: header toolbar + body via renderBody.
 * Keyboard shortcuts are owned by the host (ShortcutScopeStack), not this view.
 */
export function FilePreviewView({
	ctx,
	labels,
	onClose,
	onToggleSidebar,
	sidebarCollapsed,
	onDownload,
	onLocate,
	renderBody,
}: FilePreviewViewProps): JSX.Element | null {
	const index = ctx.index;
	const item = ctx.items[index] ?? null;
	const [refreshNonce, setRefreshNonce] = useState(0);
	const refresh = useCallback(() => setRefreshNonce((n) => n + 1), []);

	if (!item) return null;

	return (
		<div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
			<Header
				item={item}
				labels={labels}
				onClose={onClose}
				onRefresh={refresh}
				onToggleSidebar={onToggleSidebar}
				sidebarCollapsed={sidebarCollapsed}
				onDownload={onDownload}
				onLocate={onLocate}
			/>
			{renderBody(item, refreshNonce)}
		</div>
	);
}

function Header({
	item,
	labels,
	onClose,
	onRefresh,
	onToggleSidebar,
	sidebarCollapsed,
	onDownload,
	onLocate,
}: {
	item: FilePreviewItem;
	labels: FilePreviewViewLabels;
	onClose: () => void;
	onRefresh: () => void;
	onToggleSidebar?: () => void;
	sidebarCollapsed?: boolean;
	onDownload?: (item: FilePreviewItem) => void;
	onLocate?: (item: FilePreviewItem) => void;
}): JSX.Element {
	const downloadable = !!item.url;
	return (
		<div className="flex shrink-0 items-center gap-1.5 border-b border-border/40 py-1.5 pl-2 pr-3">
			{onToggleSidebar && (
				<HeaderButton
					icon="icon-[solar--sidebar-minimalistic-linear]"
					title={sidebarCollapsed ? labels.showTree : labels.hideTree}
					onClick={onToggleSidebar}
				/>
			)}
			<h2 className="-ml-0.5 min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
				{item.name}
			</h2>
			{onLocate && item.path && labels.locate && (
				<HeaderButton icon="icon-[solar--gps-linear]" title={labels.locate} onClick={() => onLocate(item)} />
			)}
			{downloadable && onDownload && (
				<HeaderButton icon="icon-[solar--download-minimalistic-linear]" title={labels.download} onClick={() => onDownload(item)} />
			)}
			<HeaderButton icon="icon-[solar--refresh-linear]" title={labels.refresh} onClick={onRefresh} />
			<HeaderButton icon="icon-[mdi--close]" title={labels.close} onClick={onClose} />
		</div>
	);
}

function HeaderButton({
	icon,
	title,
	onClick,
}: {
	icon: string;
	title: string;
	onClick: () => void;
}): JSX.Element {
	return (
		<button
			type="button"
			onClick={onClick}
			title={title}
			className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
		>
			<span className={cn(icon, "size-[18px]")} />
		</button>
	);
}
