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
 * 设置入口与上游一致：一个按钮，点击直达设置页（不再是展开浮层）。站内信移到对话区
 * 顶栏的通知按钮，更新入口由侧栏更新卡片承担，底栏因此只有这两格。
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
