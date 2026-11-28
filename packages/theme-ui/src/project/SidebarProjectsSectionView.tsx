import { cn } from "@astravia-org/ui/utils";
import type { JSX, ReactNode } from "react";

export interface SidebarProjectsSectionViewProps {
	className?: string;
	classNames?: {
		list?: string;
		toolbar?: string;
	};
	filterSelect: ReactNode;
	/** 排序/分组等视图设置入口；与「新建项目」并排放在标题行右侧。 */
	viewMenu?: ReactNode;
	addProjectMenu: ReactNode;
	panel: ReactNode;
}

export function SidebarProjectsSectionView({
	className,
	classNames,
	filterSelect,
	viewMenu,
	addProjectMenu,
	panel,
}: SidebarProjectsSectionViewProps): JSX.Element {
	return (
		<div className={cn("flex min-h-0 flex-1 flex-col", className)}>
			{/* Inline z-index keeps the dropdown above the project list below. */}
			<div
				className={cn("group flex items-center justify-between pb-1 pl-2 pr-3 pt-1", classNames?.toolbar)}
				style={{ position: "relative", zIndex: 20 }}
			>
				{filterSelect}
				<div className="flex shrink-0 items-center gap-1">
					{/* 视图设置平时不占视觉：与参照实现一样，鼠标进入标题行或键盘聚焦时才出现；
					    菜单展开时按钮失焦但仍要保持可见，否则点开菜单后它自己消失。 */}
					<div className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 has-[[aria-expanded='true']]:opacity-100 [&:has([aria-expanded='true'])]:opacity-100">
						{viewMenu}
					</div>
					{addProjectMenu}
				</div>
			</div>
			{panel}
		</div>
	);
}
