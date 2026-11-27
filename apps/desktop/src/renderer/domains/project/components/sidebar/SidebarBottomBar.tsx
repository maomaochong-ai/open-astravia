import { cn } from "@shared/lib/utils";
import { SettingsMenu } from "./settings-menu/SettingsMenu";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

interface SidebarBottomBarProps {
	className?: string;
	classNames?: {
		settings?: string;
	};
}

/**
 * 侧栏底栏：左侧工作空间图标组，右侧设置入口。
 *
 * 只留这两个入口——消息中心、更新提示都收进设置展开列表，底栏才不会在窄侧栏里被挤成两行
 * （见 ADR-0193）。更新入口仍由设置菜单内部承担，不再单独占一格。
 */
export function SidebarBottomBar({ className, classNames }: SidebarBottomBarProps): JSX.Element {
	return (
		<div className={cn("flex min-w-0 items-center gap-1 px-1.5 py-1.5", className)}>
			<WorkspaceSwitcher />
			<div className={cn("ml-auto shrink-0", classNames?.settings)}>
				<SettingsMenu />
			</div>
		</div>
	);
}
