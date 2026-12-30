import type { JSX, ReactNode } from "react";
import { ScrollFade } from "../shared/ScrollFade";
import { QuickScrollOverlay, type QuickScrollLabels } from "./QuickScrollOverlay";

/** 渐隐高度：盖过浮在两端的「回到顶部」「去底部」按钮，按钮后面的文字才会淡下去。 */
const EDGE_FADE_SIZE = 40;

export interface ProjectsPanelViewProps {
	archivedSection?: ReactNode;
	bottomInset?: number;
	defaultSection: ReactNode;
	/** Host-resolved empty state (i18n). */
	emptyState: ReactNode;
	menus: ReactNode;
	/** Projects and the default conversation share this single scroll container. */
	onScrollRef: (el: HTMLDivElement | null) => void;
	scrollElement: HTMLElement | null;
	projectsSection: ReactNode;
	quickScrollLabels: QuickScrollLabels;
	showDefaultRegion: boolean;
	showEmpty: boolean;
	showProjectsRegion: boolean;
}

export function ProjectsPanelView({
	archivedSection,
	bottomInset = 0,
	defaultSection,
	emptyState,
	menus,
	onScrollRef,
	scrollElement,
	projectsSection,
	quickScrollLabels,
	showDefaultRegion,
	showEmpty,
	showProjectsRegion,
}: ProjectsPanelViewProps): JSX.Element {
	const insetStyle = bottomInset > 0 ? { paddingBottom: bottomInset } : undefined;
	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden px-1.5 py-0.5">
			{showEmpty ? (
				<div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto no-scrollbar" style={insetStyle}>
					{emptyState}
				</div>
			) : (
				<QuickScrollOverlay
					bottomInset={bottomInset}
					labels={quickScrollLabels}
					scrollElement={scrollElement}
					className="min-h-0 flex-1"
				>
					<ScrollFade
						data-sidebar-selection-scroll="true"
						onScrollRef={onScrollRef}
						edges="both"
						fadeSize={EDGE_FADE_SIZE}
						bottomInset={bottomInset}
						style={insetStyle}
						className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto no-scrollbar"
					>
						{showProjectsRegion && <div data-tour="sidebar-projects">{projectsSection}</div>}
						{showDefaultRegion && <div data-tour="sidebar-conversations">{defaultSection}</div>}
						{archivedSection}
					</ScrollFade>
				</QuickScrollOverlay>
			)}

			{menus}
		</div>
	);
}
