import type { JSX, ReactNode } from "react";
import { cn } from "@astravia-org/ui/utils";
import { isMac } from "../utils/platform";

export interface SidebarTopBarClassNames {
	actions?: string;
	brand?: string;
	clawButton?: string;
	collapseButton?: string;
}

export interface SidebarTopBarLabels {
	clawConnected?: string;
	hide: string;
}

export interface SidebarTopBarProps {
	actions?: ReactNode;
	/** Optional host-provided brand icon; omit for text-only brand. */
	brandIcon?: ReactNode;
	/** Host-provided brand trailing content (e.g. connected SidebarUpdateButton). */
	brandTrailing?: ReactNode;
	className?: string;
	classNames?: SidebarTopBarClassNames;
	floating: boolean;
	imOnline?: boolean;
	labels: SidebarTopBarLabels;
	onCollapse?: () => void;
	onOpenClawSettings?: () => void;
}

export function SidebarTopBar({
	actions,
	brandIcon,
	brandTrailing,
	className,
	classNames,
	floating,
	imOnline,
	labels,
	onCollapse,
	onOpenClawSettings,
}: SidebarTopBarProps): JSX.Element {
	return (
		<div
			className={cn(
				"flex h-11 min-w-0 shrink-0 items-center justify-between gap-1",
				// macOS：内容整体上提 2px，与红绿灯的视觉中线对齐（同 PageHeaderFrame）。
				isMac && "relative top-[-2px]",
				!floating && "drag-region",
				className,
			)}
			style={{ paddingLeft: isMac ? "calc(78px / var(--ui-zoom, 1))" : 16, paddingRight: 6 }}
		>
			{/* brand 只占内容宽；Mac 常为空，避免 flex-1 吃掉 actions 的测量空间 */}
			{isMac ? (
				<div className={cn("flex min-w-0 shrink items-center overflow-hidden", classNames?.brand)}>
					{brandTrailing}
				</div>
			) : (
				<div className={cn("flex min-w-0 shrink items-center gap-2 overflow-hidden", classNames?.brand)}>
					{brandIcon}
					<span className="truncate text-[13px] font-semibold text-foreground">Astravia</span>
					{brandTrailing}
				</div>
			)}
			{/*
			 * flex-1：actions 始终吃掉剩余宽度，宿主放进来的自适应按钮才能随侧栏拉宽恢复完整文案。
			 */}
			<div
				className={cn("flex min-w-0 flex-1 items-center justify-end gap-1", classNames?.actions)}
				data-titlebar-anchor=""
			>
				{actions}
				{imOnline && (
					<button
						type="button"
						onClick={onOpenClawSettings}
						title={labels.clawConnected}
						className={cn(
							"no-drag relative flex h-5 shrink-0 items-center gap-1 rounded-full bg-secondary px-1.5 text-[10px] font-medium text-secondary-foreground transition-colors hover:bg-secondary/80",
							classNames?.clawButton,
						)}
					>
						{/* 在线是常驻状态：用静态圆点，不要 animate-ping（无限动画会让空闲窗口持续重绘）。 */}
						<span className="inline-flex h-1 w-1 shrink-0 rounded-full bg-secondary-foreground" />
						Claw
					</button>
				)}
				{onCollapse && (
					<button
						type="button"
						onClick={onCollapse}
						title={labels.hide}
						className={cn(
							"no-drag flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
							classNames?.collapseButton,
						)}
					>
						<span className="icon-[solar--sidebar-minimalistic-linear] h-4 w-4" />
					</button>
				)}
			</div>
		</div>
	);
}
